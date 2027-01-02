import {
  adjustGroupCount as adjustCount,
  countSeatBlocks,
  findGroupAvoidanceConflicts,
} from '@itagan/venue-seating';
import type { DraftState } from '../venue/venue-draft-api';
import { isAutoAssignable, type ProjectedSeat, type SeatingProjection } from './seating-projection';
import { enabledTrialRules, isVip, matchesSelector, orderedTablesFromProjection, resolveZoneEntityIds } from './rule-matching';
import type { RuleAssignmentPlan } from './seating-rules';
import type { PersonSummary, RuleSetV1, SeatingRule } from './seating-types';

/**
 * 未排或偏好未满足的结构化原因。界面按类别筛选并据 ID 定位，
 * 禁止从中文提示反推原因；类别只记录本次候选能够证明的事实。
 *
 * - ELIGIBILITY：名单状态（缺席、取消）不参与自动分座。
 * - FIXED_SEAT_UNAVAILABLE：固定席已禁用、锁定、被占用或已不存在。
 * - SCOPE_DISJOINT：该人命中的硬规则范围没有交集。
 * - SCOPE_FULL：范围存在，但其中所有席位都被禁用、锁定、占用或保留。
 * - NO_VACANCY：没有规则约束，但全场已无可分配空席。
 * - CONTENTION：范围内尚有席位，但已被本次候选中的其他人占用，且本轮搜索无法腾挪。
 * - SAME_TABLE：同桌避让或严格同桌条件阻断了范围内全部桌台。
 * - BATCH_LIMIT / CAPACITY_FULL：批量上限或候选已用尽空席。
 * - PREFERENCE：已入座，但软偏好未满足。
 */
export type TrialIssueCategory = 'ELIGIBILITY' | 'FIXED_SEAT_UNAVAILABLE' | 'SCOPE_DISJOINT' | 'SCOPE_FULL'
  | 'NO_VACANCY' | 'CONTENTION' | 'SAME_TABLE' | 'BATCH_LIMIT' | 'CAPACITY_FULL' | 'PREFERENCE';

export type TrialIssue = Readonly<{
  person: PersonSummary;
  reason: string;
  /** 兼容既有“单规则定位”：取最直接相关的一条。 */
  ruleId?: string;
  category: TrialIssueCategory;
  /** 与原因相关的全部规则，含争用对手人员所属的规则。 */
  ruleIds: readonly string[];
  /** 可核对的桌台实体 ID，不是显示名。 */
  tableIds: readonly string[];
  seatIds: readonly string[];
  /** 本轮候选里占着其可选席位的人员，仅 CONTENTION 提供。 */
  competitorIds: readonly string[];
  /** 范围内各类不可用席位数量，仅 SCOPE_FULL 提供。 */
  seatBlocks?: Readonly<{disabled:number; locked:number; occupied:number; reserved:number}>;
}>;

/** 构造结构化原因，缺省字段统一为空数组，避免界面反复判空。 */
function issue(person:PersonSummary, category:TrialIssueCategory, reason:string,
    extra:Partial<Omit<TrialIssue,'person'|'reason'|'category'>> = {}):TrialIssue {
  return {ruleIds:[],tableIds:[],seatIds:[],competitorIds:[],...extra,person,category,reason};
}

export type RuleTrial = Readonly<{
  pairs: readonly RuleAssignmentPlan[];
  unseated: readonly TrialIssue[];
  relaxed: readonly TrialIssue[];
  timedOut: boolean;
  /** 仅在按分区局部重排时返回本次被清空待重排的原入座人员 ID，供采纳前校验无人员遗落。 */
  clearedPersonIds?: readonly string[];
}>;

type Table = { id:string; order:number; seats:ProjectedSeat[]; departments:Map<string,number> };
type Place = { table:Table; seat:ProjectedSeat };
type Domain = { person:PersonSummary; tables:Table[]; capacity:number; fixed?:string; rules:SeatingRule[] };
type Settings = { clearUnlocked?:boolean; clearEntityIds?:ReadonlySet<string>; limit?:number; timeoutMs?:number };

/** 名单状态是系统资格，快捷策略和规则候选给出一致的修复提示。 */
export function eligibilityIssue(person:PersonSummary) {
  if (isAutoAssignable(person)) return '';
  return person.status.trim().toUpperCase() === 'ABSENT'
    ? '已标记缺席，请核对参会状态。' : '已取消参会，请核对参会状态。';
}

/** 部门计数既包含原有座次，也包含本轮候选，底层委托 `@itagan/venue-seating` 的 `adjustGroupCount`。 */

function avoids(
  rule: Extract<SeatingRule, { type: 'AVOID_PAIRS' }>,
  person: PersonSummary,
  table: Table,
) {
  if (!person.department) return false;
  return (
    findGroupAvoidanceConflicts([person.department], table.departments, [
      { id: rule.id, tagA: rule.params.deptA, tagB: rule.params.deptB },
    ]).length > 0
  );
}

/**
 * 在本次预览的独立索引上匹配，不改变投影及已确认分配。
 * 先取每个人的硬约束交集，再按可选席位数升序处理竞争；软偏好只能改变选择顺序。
 * 静态可选范围允许沿增广路径重分本次候选。涉及同桌关系时保守检查动态约束，
 * 不把一次局部搜索的失败当成全局无解。超时一律丢弃部分结果，禁止清空式采纳。
 */
export function planRuleTrial(projection:SeatingProjection, ruleSet:RuleSetV1,
    document?:DraftState['document'] | null, settings:Settings = {}): RuleTrial {
  const {clearUnlocked = false, clearEntityIds, limit = 5000, timeoutMs = 1500} = settings;
  const deadline = performance.now() + timeoutMs;
  const expired = () => performance.now() >= deadline;
  const timeout:RuleTrial = {timedOut:true,pairs:[],unseated:[],relaxed:[]};
  if (expired()) return timeout;
  const rules = enabledTrialRules(ruleSet)
    .sort((a,b) => a.priorityTier - b.priorityTier || b.weight - a.weight);
  const hard = rules.filter(r => r.strength === 'HARD');
  const preferences = rules.filter(r => r.strength === 'SOFT');
  /** 同层比较未满足的权重和，跨层只看第一处差异。展示顺序不能成为平局裁决条件。 */
  const tiers = new Map<number,SeatingRule[]>();
  for (const rule of preferences) {
    const group = tiers.get(rule.priorityTier) ?? [];
    group.push(rule);
    tiers.set(rule.priorityTier,group);
  }
  const areas = new Map<SeatingRule,Set<string>>();
  for (const rule of rules) {
    if (rule.type === 'RESTRICT_DOMAIN') {
      areas.set(rule, new Set([...rule.params.allowedEntityIds, ...resolveZoneEntityIds(rule.params.allowedZoneIds,document)]));
    }
  }
  const fixed = hard.filter(rule => rule.type === 'FIXED_SEAT');
  const reserved = new Set(fixed.map(rule => rule.params.seatId));
  const dynamic = hard.filter(rule => rule.type === 'AVOID_PAIRS'
    || (rule.type === 'CLUSTER_BY_DEPARTMENT' && rule.params.strictSameTable));
  const occupied = new Map<string,Domain>();
  const selected = new Map<string,Place>();
  const locations = new Map<string,Map<string,number>>();
  const people = [...projection.unassignedPeople];
  const unseated:TrialIssue[] = [];
  const relaxed:TrialIssue[] = [];

  /** 同一份计数同时支撑同桌避让和部门聚拢，移出后按剩余人数更新。 */
  function count(person:PersonSummary, table:Table, delta:number) {
    if (!person.department) return;
    const byTable = locations.get(person.department) ?? new Map<string,number>();
    adjustCount(byTable,table.id,delta);
    locations.set(person.department,byTable);
    adjustCount(table.departments,person.department,delta);
  }

  const clearedPersonIds: string[] = [];
  const tables = orderedTablesFromProjection(projection).map((item,order) => {
    const table:Table = {id:item.entityId,order,seats:[],departments:new Map()};
    const clearThisTable = clearUnlocked || (!clearUnlocked && !!clearEntityIds?.has(item.entityId));
    for (const seat of item.seats) {
      if (seat.person && (!clearThisTable || seat.disabled || seat.locked)) count(seat.person,table,1);
      else if (!seat.disabled && !seat.locked) {
        table.seats.push(seat);
        if (seat.person) {
          people.push(seat.person);
          if (!clearUnlocked && clearEntityIds?.has(item.entityId)) clearedPersonIds.push(seat.person.personId);
        }
      }
    }
    table.seats.sort((a,b) => a.z - b.z || a.x - b.x || a.code.localeCompare(b.code));
    return table;
  });
  const generalCapacity = new Map(tables.map(t => [t.id,t.seats.filter(s => !reserved.has(s.seatId)).length]));
  const freeCount = tables.reduce((n,t) => n + t.seats.length,0);

  /** 固定席还必须满足该人员的区域、前排与保留席资格，空交集只报告不绕行。 */
  const domains:Domain[] = [];
  for (const person of people) {
    if (expired()) return timeout;
    const reason = eligibilityIssue(person);
    if (reason) {
      unseated.push(issue(person,'ELIGIBILITY',reason));
      continue;
    }
    let pool = tables;
    let fixedSeat:string | undefined;
    const constraints:SeatingRule[] = [];
    for (const rule of hard) {
      if (rule.type === 'FIXED_SEAT' && person.personId === rule.params.personId) {
        const id = rule.params.seatId;
        pool = fixedSeat && fixedSeat !== id ? [] : pool.filter(t => t.seats.some(s => s.seatId === id));
        fixedSeat = id;
      } else if (rule.type === 'RESTRICT_DOMAIN' && matchesSelector(person,rule.selector)) {
        pool = pool.filter(t => areas.get(rule)!.has(t.id));
      } else if (rule.type === 'VIP_FRONT_TABLES' && isVip(person)) {
        pool = pool.filter(t => t.order < rule.params.frontTableCount);
      } else if (rule.type === 'RESERVED_SEAT_POLICY'
          && (!matchesSelector(person,rule.selector) || (rule.params.requireVip && !isVip(person)))) {
        pool = pool.filter(t => !rule.params.tableEntityIds.includes(t.id));
      } else continue;
      constraints.push(rule);
      if (!pool.length) break;
    }
    const capacity = fixedSeat ? pool.length : pool.reduce((n,t) => n + generalCapacity.get(t.id)!,0);
    if (!capacity) {
      const rule = constraints.at(-1);
      const names = constraints.map(item => '「' + item.name + '」').join('、');
      const ruleIds = constraints.map(item => item.id);
      if (!pool.length && fixedSeat) {
        // 固定席仍空闲却被范围排除，属于规则互相矛盾；席位本身不可用则是锁定或占用问题。
        const free = tables.some(t => t.seats.some(s => s.seatId === fixedSeat));
        unseated.push(issue(person,free ? 'SCOPE_DISJOINT' : 'FIXED_SEAT_UNAVAILABLE',free
          ? names + ' 的范围与固定席互相排斥，请调整其中一条。'
          : names + ' 指定的固定席已被禁用、锁定、占用或不存在，请核对该席位。',
        {ruleId:rule?.id,ruleIds,seatIds:[fixedSeat],tableIds:projection.seatsById.get(fixedSeat)
          ? [projection.seatsById.get(fixedSeat)!.entityId] : []}));
      } else if (!pool.length) {
        const scoped = new Set<string>();
        for (const item of constraints) areas.get(item)?.forEach(id => scoped.add(id));
        unseated.push(issue(person,'SCOPE_DISJOINT',names + ' 的允许范围没有共同桌台，请调整其中一条的范围。',
          {ruleId:rule?.id,ruleIds,tableIds:[...scoped]}));
      } else if (constraints.length) {
        const poolIds = new Set(pool.map(t => t.id));
        const seatBlocks = countSeatBlocks(
          projection.seats
            .filter(seat => poolIds.has(seat.entityId))
            .map(seat => ({
              disabled: seat.disabled,
              locked: seat.locked,
              occupied: Boolean(seat.person && !clearUnlocked),
              reserved: reserved.has(seat.seatId),
            })),
        );
        unseated.push(issue(person,'SCOPE_FULL',names + ' 范围内没有可用席位，请检查锁定、占用或扩大允许范围。',
          {ruleId:rule?.id,ruleIds,tableIds:[...poolIds],seatBlocks}));
      } else {
        unseated.push(issue(person,'NO_VACANCY','没有可用空席，请核对停用、固定席和锁定状态，或增加席位。'));
      }
      continue;
    }
    domains.push({person,tables:pool,fixed:fixedSeat,capacity,rules:constraints});
  }
  domains.sort((a,b) => Number(!!b.fixed) - Number(!!a.fixed) || a.capacity - b.capacity
    || Number(projection.seatByPersonId.has(b.person.personId)) - Number(projection.seatByPersonId.has(a.person.personId))
    || Number(isVip(b.person)) - Number(isVip(a.person))
    || a.person.department.localeCompare(b.person.department) || a.person.name.localeCompare(b.person.name)
    || a.person.personId.localeCompare(b.person.personId));

  /**
   * 严格同桌组首次落位前先比较整组可容纳性，避免首人占用仅余一席的小桌。
   * 若没有整组可用的桌台，仍逐人检查已有同桌关系，并报告未能安排的人员。
   */
  const groupSizes = new Map<string,number>();
  for (const {person} of domains) {
    if (person.department && dynamic.some(rule => rule.type === 'CLUSTER_BY_DEPARTMENT'
        && (!rule.params.department || rule.params.department === person.department))) {
      adjustCount(groupSizes,person.department,1);
    }
  }

  function blocked(person:PersonSummary, table:Table) {
    return dynamic.find(rule => {
      if (rule.type === 'AVOID_PAIRS') return avoids(rule,person,table);
      if (rule.type !== 'CLUSTER_BY_DEPARTMENT' || !person.department
          || (rule.params.department && rule.params.department !== person.department)) return false;
      const peers = locations.get(person.department);
      return peers && peers.size > Number(peers.has(table.id));
    });
  }

  /** 按层级及权重比较偏好，同等条件下优先保留原座，然后使用稳定的空间顺序。 */
  function missed(rule:SeatingRule, person:PersonSummary, table:Table, seat:ProjectedSeat) {
    switch (rule.type) {
      case 'FIXED_SEAT': return (rule.params.personId === person.personId) !== (rule.params.seatId === seat.seatId);
      case 'RESTRICT_DOMAIN': return matchesSelector(person,rule.selector) && !areas.get(rule)!.has(table.id);
      case 'VIP_FRONT_TABLES': return isVip(person) && table.order >= rule.params.frontTableCount;
      case 'AVOID_PAIRS': return avoids(rule,person,table);
      case 'RESERVED_SEAT_POLICY': return rule.params.tableEntityIds.includes(table.id)
        && (!matchesSelector(person,rule.selector) || (rule.params.requireVip && !isVip(person)));
      case 'CLUSTER_BY_DEPARTMENT': return !!person.department && (!rule.params.department || rule.params.department === person.department)
        && !!locations.get(person.department)?.size && !table.departments.has(person.department);
    }
  }

  /** 沿换位路径反向更新双向索引，始终先释放旧席，后续人员才能接替。 */
  function place(domain:Domain, next:Place) {
    const id = domain.person.personId;
    const previous = selected.get(id);
    if (previous) {
      occupied.delete(previous.seat.seatId);
      count(domain.person,previous.table,-1);
    }
    selected.set(id,next);
    occupied.set(next.seat.seatId,domain);
    count(domain.person,next.table,1);
  }

  const accepts = (d:Domain,s:ProjectedSeat) => d.fixed ? d.fixed === s.seatId : !reserved.has(s.seatId);
  const seatPreferences = preferences.some(rule => rule.type === 'FIXED_SEAT');
  // 已经证实没有空闲出口的静态候选集合只会继续满员。缓存到本轮结束，避免超额名单重复遍历。
  const saturated = new Set<Domain>();

  /**
   * 只搜索本次候选形成的交替路径，绝不移动已确认的占位。找到空席才沿路径反向更新，
   * 每个候选人至多入队一次，无递归深度风险。带跨人硬约束的路径不能独立换位。
   */
  function augment(start:Domain) {
    const queue = [start];
    const parent = new Map<Domain,Domain>();
    for (const current of queue) {
      if (expired()) return false;
      for (const table of current.tables) {
        for (const seat of table.seats) {
          if (!accepts(current,seat)) continue;
          const other = occupied.get(seat.seatId);
          if (other) {
            if (!other.fixed && !saturated.has(other) && !parent.has(other)) {
              parent.set(other,current);
              queue.push(other);
            }
            continue;
          }
          let destination:Place = {table,seat};
          let cursor = current;
          while (cursor !== start) {
            const old = selected.get(cursor.person.personId)!;
            place(cursor,destination);
            cursor = parent.get(cursor)!;
            destination = old;
          }
          place(start,destination);
          return true;
        }
      }
    }
    for (const explored of parent.keys()) saturated.add(explored);
    return false;
  }

  for (const domain of domains) {
    if (expired()) return timeout;
    const {person} = domain;
    if (selected.size >= limit || selected.size >= freeCount) {
      const byLimit = selected.size >= limit;
      unseated.push(issue(person,byLimit ? 'BATCH_LIMIT' : 'CAPACITY_FULL',byLimit
        ? '本次已达到批量上限，请分批补排。' : '可用席位已满，请增加席位或检查原分配。'));
      continue;
    }
    const original = projection.seatByPersonId.get(person.personId);
    const required = groupSizes.get(person.department) ?? 0;
    let bestFits = false;
    let best:Place | undefined;
    let blocker:SeatingRule | undefined;
    for (const table of domain.tables) {
      const conflict = blocked(person,table);
      if (conflict) {
        blocker ??= conflict;
        continue;
      }
      const fits = required <= 1 || table.seats.filter(seat =>
        !occupied.has(seat.seatId) && !reserved.has(seat.seatId)).length >= required;
      if (bestFits && !fits) continue;
      for (const seat of table.seats) {
        if (occupied.has(seat.seatId) || !accepts(domain,seat)) continue;
        let prefer = !best || seat === original;
        if (fits && !bestFits) prefer = true;
        else if (best) {
          for (const tier of tiers.values()) {
            let difference = 0;
            for (const rule of tier) {
              if (missed(rule,person,table,seat)) difference += rule.weight;
              if (missed(rule,person,best.table,best.seat)) difference -= rule.weight;
            }
            if (difference !== 0) {
              prefer = difference < 0;
              break;
            }
          }
        }
        if (prefer) {
          best = {table,seat};
          bestFits = fits;
        }
        if (!seatPreferences && original?.entityId !== table.id) break;
      }
    }
    if (best) place(domain,best);
    else if (dynamic.length || !augment(domain)) {
      const rule = blocker ?? domain.rules.at(-1);
      const tableIds = domain.tables.map(t => t.id);
      if (blocker) {
        unseated.push(issue(person,'SAME_TABLE','受「' + blocker.name + '」等同桌条件影响，本轮未找到可用席位。请调整同桌条件或扩大范围。',
          {ruleId:rule?.id,ruleIds:[blocker.id,...domain.rules.map(r => r.id)],tableIds}));
      } else {
        // 对手是此刻直接占着本人可选席位的候选人；其规则一并给出，便于判断应放宽哪一方。
        const rivals = new Set<Domain>();
        for (const table of domain.tables) {
          for (const seat of table.seats) {
            const holder = occupied.get(seat.seatId);
            if (holder && holder !== domain) rivals.add(holder);
          }
        }
        const ruleIds = new Set(domain.rules.map(r => r.id));
        for (const rival of rivals) rival.rules.forEach(r => ruleIds.add(r.id));
        unseated.push(issue(person,'CONTENTION','可选席位被其他人员占用，请扩大允许范围、增加席位或重新试排。',
          {ruleId:rule?.id,ruleIds:[...ruleIds],tableIds,competitorIds:[...rivals].map(d => d.person.personId)}));
      }
    }
  }
  const pairs:RuleAssignmentPlan[] = [];
  for (const [id,choice] of selected) {
    if (expired()) return timeout;
    const domain = occupied.get(choice.seat.seatId)!;
    // 按最终座次核对偏好，避免把同一人自己误判为同部门避让对象。
    count(domain.person,choice.table,-1);
    const unsatisfied = preferences.filter(rule => missed(rule,domain.person,choice.table,choice.seat));
    count(domain.person,choice.table,1);
    for (const rule of unsatisfied) {
      relaxed.push(issue(domain.person,'PREFERENCE','未满足偏好「' + rule.name + '」，可调整优先级或扩大范围。',
        {ruleId:rule.id,ruleIds:[rule.id]}));
    }
    pairs.push({personId:id,seatId:choice.seat.seatId,reason:unsatisfied.length ? '优先保证有座' : domain.rules[0]?.name ?? '规则补排'});
  }
  return expired()
    ? timeout
    : {
        pairs,
        unseated,
        relaxed,
        timedOut: false,
        ...(clearedPersonIds.length ? { clearedPersonIds } : {}),
      };
}
