import { enabledTrialRules, isVip } from './rule-matching';
import { isAutoAssignable, type SeatingProjection } from './seating-projection';
import { countsTowardCapacity } from './rule-capacity';
import type { PersonSummary, RuleHitSummary, RuleSetV1, SeatingRule } from './seating-types';

type Limit = {
  rule:SeatingRule;
  people:Set<string>;
  seats:Set<string>;
  scope:string;
};
export type RuleOverlap = {
  people:PersonSummary[];
  limits:{id:string;name:string;scope:string}[];
  capacity:number;
  common:number;
};

/**
 * 复用画布已解析的稳定席位集合。固定席只允许目标席位，保留席对无资格者
 * 取补集，普通限定和 VIP 前排直接取命中范围。避让和聚拢依赖其他人的落座，
 * 不能依据静态范围判定。规则文本只用于显示，不作为匹配键。
 */
export function ruleOverlaps(rules:RuleSetV1, hits:Readonly<Record<string,RuleHitSummary>>,
    people:readonly PersonSummary[], projection:SeatingProjection):RuleOverlap[] {
  const limits:Limit[] = [];
  for (const rule of enabledTrialRules(rules)) {
    if (rule.strength !== 'HARD' || rule.type === 'AVOID_PAIRS' || rule.type === 'CLUSTER_BY_DEPARTMENT') continue;
    const hit = hits[rule.id];
    if (!hit?.matchedSeatIds.length) continue;
    const names = new Map<string,string>();
    for (const id of hit.matchedSeatIds) {
      const seat = projection.seatsById.get(id);
      if (seat) names.set(seat.entityId,seat.entityName);
    }
    const fixed = rule.type === 'FIXED_SEAT' ? projection.seatsById.get(rule.params.seatId) : undefined;
    const scope = fixed ? fixed.entityName + ' · ' + fixed.code :
      (rule.type === 'RESERVED_SEAT_POLICY' ? '不可坐 ' : '允许 ') + [...names.values()].join('、');
    limits.push({rule,scope,people:new Set(hit.matchedPersonIds),seats:new Set(hit.matchedSeatIds)});
  }
  if (limits.length < 2) return [];

  // 同时受相同规则约束的人员共用一次交集计算。每人只归入一组，不重复报人数。
  const groups = new Map<string,{constraints:Limit[];members:PersonSummary[]}>();
  for (const person of people) {
    if (!isAutoAssignable(person)) continue;
    const constraints = limits.filter(limit => {
      const match = limit.people.has(person.personId);
      return limit.rule.type === 'RESERVED_SEAT_POLICY'
        ? !match || (limit.rule.params.requireVip && !isVip(person)) : match;
    });
    if (constraints.length < 2) continue;
    const key = JSON.stringify(constraints.map(item => item.rule.id));
    const group = groups.get(key) ?? {constraints,members:[]};
    group.members.push(person);
    groups.set(key,group);
  }

  const issues:RuleOverlap[] = [];
  for (const {constraints,members} of groups.values()) {
    const ids = new Set(members.map(person => person.personId));
    let common = 0, capacity = 0;
    // 先核对共同的物理席位，再扣除禁用和本组无法使用的锁定位。
    // 可重排的已占席仍算容量；不同组之间争用同一席位留给试排处理。
    // 从最小正向集合开始，尤其避免每个固定席人员都遍历全场。
    const positive = constraints.filter(item => item.rule.type !== 'RESERVED_SEAT_POLICY');
    const excluded = constraints.filter(item => item.rule.type === 'RESERVED_SEAT_POLICY');
    const smallest = positive.sort((a,b) => a.seats.size-b.seats.size)[0];
    for (const id of smallest?.seats ?? projection.seatsById.keys()) {
      if (!positive.every(item => item.seats.has(id)) || excluded.some(item => item.seats.has(id))) continue;
      const seat = projection.seatsById.get(id);
      if (!seat) continue;
      common++;
      if (countsTowardCapacity(seat,ids)) capacity++;
      if (capacity >= members.length) break;
    }
    if (capacity < members.length) issues.push({
      people:members,common,capacity,
      limits:constraints.map(({rule,scope}) => ({id:rule.id,name:rule.name,scope})),
    });
  }
  return issues;
}
