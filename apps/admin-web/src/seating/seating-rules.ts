import type { DraftState } from '../venue/venue-draft-api';
import { isAutoAssignable } from './seating-projection';
import type { ProjectedSeat, SeatingProjection } from './seating-projection';
import type {
  PersonSummary,
  RuleCondition,
  RuleHitSummary,
  RulePersonSelector,
  RuleSetV1,
  RuleValidationIssue,
  SeatingRule,
} from './seating-types';

/**
 * 轻量分座规则配置（预留与独立 Solver 规则 DSL 对齐的只读契约字段）：
 * - tableDepartmentBindings: 指定桌台（稳定 entityId）优先承接的部门；
 * - vipFrontTableCount: VIP 优先安排在最前排 N 张桌内（按桌中心 Z 坐标升序）；
 * - clusterByDepartment: 同部门优先聚拢至同一桌台；
 * - avoidPairs: 同桌避让的部门组合。
 */
export type SeatingRuleConfig = Readonly<{
  tableDepartmentBindings: Readonly<Record<string, string>>;
  vipFrontTableCount: number;
  clusterByDepartment: boolean;
  avoidPairs: readonly { deptA: string; deptB: string }[];
}>;

export type RuleAssignmentPlan = Readonly<{
  personId: string;
  seatId: string;
  reason: string;
}>;

export type RuleConflictItem = Readonly<{
  entityId: string;
  entityName: string;
  message: string;
}>;

export function createDefaultRuleConfig(): SeatingRuleConfig {
  return {
    tableDepartmentBindings: {},
    vipFrontTableCount: 2,
    clusterByDepartment: true,
    avoidPairs: [],
  };
}

const RULE_STORAGE_PREFIX = 'venue-seating-rules:';

/**
 * 按方案 ID 读取本地持久化的分座规则配置；无记录或结构损坏时安全回退默认规则。
 */
export function loadPlanRules(planId?: string | null, storage?: Pick<Storage, 'getItem'>): SeatingRuleConfig {
  const fallback = createDefaultRuleConfig();
  if (!planId) return fallback;
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return fallback;
  try {
    const raw = store.getItem(`${RULE_STORAGE_PREFIX}${planId}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SeatingRuleConfig>;
    const bindings: Record<string, string> = {};
    if (parsed.tableDepartmentBindings && typeof parsed.tableDepartmentBindings === 'object') {
      for (const [k, v] of Object.entries(parsed.tableDepartmentBindings)) {
        if (typeof v === 'string' && v.trim()) bindings[k] = v;
      }
    }
    const avoidPairs = Array.isArray(parsed.avoidPairs)
      ? parsed.avoidPairs.filter(
          (item): item is { deptA: string; deptB: string } =>
            Boolean(item && typeof item.deptA === 'string' && typeof item.deptB === 'string' && item.deptA !== item.deptB),
        )
      : [];
    return {
      tableDepartmentBindings: bindings,
      vipFrontTableCount:
        typeof parsed.vipFrontTableCount === 'number' && Number.isFinite(parsed.vipFrontTableCount)
          ? Math.max(0, Math.round(parsed.vipFrontTableCount))
          : fallback.vipFrontTableCount,
      clusterByDepartment:
        typeof parsed.clusterByDepartment === 'boolean' ? parsed.clusterByDepartment : fallback.clusterByDepartment,
      avoidPairs,
    };
  } catch {
    return fallback;
  }
}

/**
 * 按方案 ID 将分座规则配置写入本地存储，避免刷新页面或切换方案后丢失规则。
 */
export function savePlanRules(
  planId: string | undefined | null,
  rules: SeatingRuleConfig,
  storage?: Pick<Storage, 'setItem'>,
): void {
  if (!planId) return;
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return;
  try {
    store.setItem(`${RULE_STORAGE_PREFIX}${planId}`, JSON.stringify(rules));
  } catch {
    // 存储空间受限时静默降级，不阻断排座主流程。
  }
}

function isVip(person: PersonSummary): boolean {
  const level = (person.vipLevel || '').toUpperCase();
  return level !== '' && level !== 'NONE' && level !== 'NORMAL' && level !== 'STANDARD';
}

function tableCenterZ(seats: readonly ProjectedSeat[]): number {
  if (!seats.length) return Number.POSITIVE_INFINITY;
  return seats.reduce((sum, seat) => sum + seat.z, 0) / seats.length;
}

function hasAvoidConflict(
  dept: string,
  tableDepts: ReadonlySet<string>,
  avoidPairs: readonly { deptA: string; deptB: string }[],
): boolean {
  if (!dept || !avoidPairs.length) return false;
  for (const pair of avoidPairs) {
    if (pair.deptA === dept && tableDepts.has(pair.deptB)) return true;
    if (pair.deptB === dept && tableDepts.has(pair.deptA)) return true;
  }
  return false;
}

/**
 * 按轻量分座规则生成确定性试排计划（不修改入参投影）：
 * 1. 先满足桌台部门绑定（仅分配绑定部门未排人员，VIP 优先）；
 * 2. 再将剩余 VIP 人员优先排入最前排 N 张桌（排除已绑定其他部门且仍有本部门待排的桌台）；
 * 3. 最后按同部门聚拢与避让规则分配剩余待排人员。
 */
export function planRuleBasedAssignments(
  projection: SeatingProjection,
  rules: SeatingRuleConfig,
  limit = 100,
): readonly RuleAssignmentPlan[] {
  const availableSeats = projection.seats.filter(seat => seat.status === 'available');
  const unassigned = projection.unassignedPeople.filter(isAutoAssignable);
  if (!availableSeats.length || !unassigned.length || limit <= 0) return [];

  // 按桌分组可用席位，并统计每桌当前已入座部门集合。
  const seatsByTable = new Map<string, ProjectedSeat[]>();
  const deptsByTable = new Map<string, Set<string>>();
  for (const seat of projection.seats) {
    const depts = deptsByTable.get(seat.entityId) ?? new Set<string>();
    if (seat.person?.department) depts.add(seat.person.department);
    deptsByTable.set(seat.entityId, depts);

    if (seat.status === 'available') {
      const list = seatsByTable.get(seat.entityId) ?? [];
      list.push(seat);
      seatsByTable.set(seat.entityId, list);
    }
  }

  // 所有含可用席位的桌台按 Z 坐标从前到后排序。
  const orderedTables = Array.from(seatsByTable.entries())
    .map(([entityId, seats]) => ({
      entityId,
      entityName: seats[0].entityName,
      centerZ: tableCenterZ(seats),
      seats: [...seats].sort((a, b) => a.z - b.z || a.x - b.x || a.code.localeCompare(b.code)),
    }))
    .sort((a, b) => a.centerZ - b.centerZ || a.entityName.localeCompare(b.entityName));

  const frontTableIds = new Set(orderedTables.slice(0, Math.max(0, rules.vipFrontTableCount)).map(t => t.entityId));
  const usedSeatIds = new Set<string>();
  const usedPersonIds = new Set<string>();
  const result: RuleAssignmentPlan[] = [];

  const assign = (person: PersonSummary, seat: ProjectedSeat, reason: string) => {
    usedSeatIds.add(seat.seatId);
    usedPersonIds.add(person.personId);
    const depts = deptsByTable.get(seat.entityId) ?? new Set<string>();
    if (person.department) depts.add(person.department);
    deptsByTable.set(seat.entityId, depts);
    result.push({ personId: person.personId, seatId: seat.seatId, reason });
  };

  // 阶段 1：优先满足桌台部门绑定。
  for (const table of orderedTables) {
    const boundDept = rules.tableDepartmentBindings[table.entityId];
    if (!boundDept) continue;
    const candidates = unassigned
      .filter(p => !usedPersonIds.has(p.personId) && p.department === boundDept)
      .sort((a, b) => Number(isVip(b)) - Number(isVip(a)) || a.name.localeCompare(b.name));
    for (const person of candidates) {
      if (result.length >= limit) return result;
      const seat = table.seats.find(s => !usedSeatIds.has(s.seatId));
      if (!seat) break;
      assign(person, seat, `桌台绑定「${boundDept}」`);
    }
  }

  // 阶段 2：剩余 VIP 优先分配至前排桌（遵守避让规则，尽量不抢占已绑定其他部门的桌）。
  const remainingVips = unassigned
    .filter(p => !usedPersonIds.has(p.personId) && isVip(p))
    .sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
  for (const person of remainingVips) {
    if (result.length >= limit) return result;
    const candidateTables = orderedTables
      .filter(t => frontTableIds.has(t.entityId) || orderedTables.every(ft => !frontTableIds.has(ft.entityId) || ft.seats.every(s => usedSeatIds.has(s.seatId))))
      .filter(t => !hasAvoidConflict(person.department, deptsByTable.get(t.entityId) ?? new Set(), rules.avoidPairs));
    const preferred = candidateTables.find(t => {
      const bound = rules.tableDepartmentBindings[t.entityId];
      const hasSeat = t.seats.some(s => !usedSeatIds.has(s.seatId));
      return hasSeat && (!bound || bound === person.department);
    }) ?? candidateTables.find(t => t.seats.some(s => !usedSeatIds.has(s.seatId)));
    const seat = preferred?.seats.find(s => !usedSeatIds.has(s.seatId));
    if (seat) assign(person, seat, 'VIP 优先前排');
  }

  // 阶段 3：其余人员按同部门聚拢与避让规则补排。
  const remainingPeople = unassigned
    .filter(p => !usedPersonIds.has(p.personId))
    .sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
  for (const person of remainingPeople) {
    if (result.length >= limit) return result;
    const availableTables = orderedTables.filter(t => t.seats.some(s => !usedSeatIds.has(s.seatId)));
    if (!availableTables.length) break;

    let chosenTable = availableTables[0];
    if (rules.clusterByDepartment && person.department) {
      const noAvoid = availableTables.filter(
        t => !hasAvoidConflict(person.department, deptsByTable.get(t.entityId) ?? new Set(), rules.avoidPairs),
      );
      const pool = noAvoid.length ? noAvoid : availableTables;
      chosenTable =
        pool.find(t => rules.tableDepartmentBindings[t.entityId] === person.department) ??
        pool.find(t => deptsByTable.get(t.entityId)?.has(person.department)) ??
        pool.find(t => !rules.tableDepartmentBindings[t.entityId]) ??
        pool[0];
    }
    const seat = chosenTable.seats.find(s => !usedSeatIds.has(s.seatId));
    if (seat) assign(person, seat, rules.clusterByDepartment ? '同部门聚拢补排' : '顺序补排');
  }

  return result;
}

/**
 * 核对当前排座结果与分座规则的冲突项，供规则面板与工作台工具栏即时提示。
 */
export function evaluateRuleConflicts(
  projection: SeatingProjection,
  rules: SeatingRuleConfig,
): readonly RuleConflictItem[] {
  const byTable = new Map<string, ProjectedSeat[]>();
  for (const seat of projection.seats) {
    const list = byTable.get(seat.entityId) ?? [];
    list.push(seat);
    byTable.set(seat.entityId, list);
  }

  // 按桌中心 Z 坐标从前到后排序，用于判断 VIP 是否落在前排 N 桌之外。
  const orderedTableIds = Array.from(byTable.entries())
    .map(([entityId, seats]) => ({
      entityId,
      entityName: seats[0]?.entityName ?? entityId,
      centerZ: tableCenterZ(seats),
    }))
    .sort((a, b) => a.centerZ - b.centerZ || a.entityName.localeCompare(b.entityName))
    .map(item => item.entityId);
  const frontTableIds = new Set(orderedTableIds.slice(0, Math.max(0, rules.vipFrontTableCount)));

  const conflicts: RuleConflictItem[] = [];
  for (const [entityId, seats] of byTable.entries()) {
    const entityName = seats[0]?.entityName ?? entityId;
    const boundDept = rules.tableDepartmentBindings[entityId];
    const seatedDepts = new Set<string>();
    let foreignCount = 0;
    let outOfFrontVipCount = 0;

    for (const seat of seats) {
      const person = seat.person;
      if (!person) continue;
      if (rules.vipFrontTableCount > 0 && !frontTableIds.has(entityId) && isVip(person)) {
        outOfFrontVipCount += 1;
      }
      const dept = person.department;
      if (!dept) continue;
      seatedDepts.add(dept);
      if (boundDept && dept !== boundDept) foreignCount += 1;
    }

    if (boundDept && foreignCount > 0) {
      conflicts.push({
        entityId,
        entityName,
        message: `${entityName} 绑定「${boundDept}」，当前已入座其他部门 ${foreignCount} 人`,
      });
    }
    if (outOfFrontVipCount > 0) {
      conflicts.push({
        entityId,
        entityName,
        message: `${entityName} 位于前 ${rules.vipFrontTableCount} 桌之外，当前入座 VIP ${outOfFrontVipCount} 人`,
      });
    }
    for (const pair of rules.avoidPairs) {
      if (seatedDepts.has(pair.deptA) && seatedDepts.has(pair.deptB)) {
        conflicts.push({
          entityId,
          entityName,
          message: `${entityName} 同时包含避让部门「${pair.deptA}」与「${pair.deptB}」`,
        });
      }
    }
  }
  return conflicts;
}

// ==================== RuleSetV1（DSL v1 独立规则编排引擎） ====================

const RULE_SET_V1_STORAGE_PREFIX = 'venue-seating-rule-set-v1:';

export function createDefaultRuleSetV1(): RuleSetV1 {
  return {
    schemaVersion: 1,
    rules: [
      {
        id: 'rule-vip-front',
        name: 'VIP 优先前排桌台',
        enabled: true,
        strength: 'SOFT',
        priorityTier: 1,
        weight: 100,
        type: 'VIP_FRONT_TABLES',
        params: { frontTableCount: 2 },
      },
      {
        id: 'rule-dept-cluster',
        name: '同部门同桌聚拢优先',
        enabled: true,
        strength: 'SOFT',
        priorityTier: 2,
        weight: 80,
        type: 'CLUSTER_BY_DEPARTMENT',
        params: { strictSameTable: false },
      },
    ],
  };
}

/**
 * 将旧版轻量规则配置无损转换为 RuleSetV1，便于统一编辑、持久化与校验。
 */
export function migrateLegacyRulesToV1(legacy: SeatingRuleConfig): RuleSetV1 {
  const rules: SeatingRule[] = [];
  let seq = 1;
  for (const [entityId, dept] of Object.entries(legacy.tableDepartmentBindings)) {
    if (!dept.trim()) continue;
    rules.push({
      id: `rule-bind-${seq++}`,
      name: `桌台绑定「${dept}」`,
      enabled: true,
      strength: 'HARD',
      priorityTier: 1,
      weight: 100,
      type: 'RESTRICT_DOMAIN',
      selector: { kind: 'DEPARTMENT', department: dept },
      params: { allowedZoneIds: [], allowedEntityIds: [entityId] },
    });
  }
  if (legacy.vipFrontTableCount > 0) {
    rules.push({
      id: 'rule-vip-front',
      name: `VIP 优先前 ${legacy.vipFrontTableCount} 桌`,
      enabled: true,
      strength: 'SOFT',
      priorityTier: 1,
      weight: 100,
      type: 'VIP_FRONT_TABLES',
      params: { frontTableCount: legacy.vipFrontTableCount },
    });
  }
  if (legacy.clusterByDepartment) {
    rules.push({
      id: 'rule-dept-cluster',
      name: '同部门同桌聚拢优先',
      enabled: true,
      strength: 'SOFT',
      priorityTier: 2,
      weight: 80,
      type: 'CLUSTER_BY_DEPARTMENT',
      params: { strictSameTable: false },
    });
  }
  for (const pair of legacy.avoidPairs) {
    rules.push({
      id: `rule-avoid-${seq++}`,
      name: `同桌避让「${pair.deptA}」与「${pair.deptB}」`,
      enabled: true,
      strength: 'HARD',
      priorityTier: 1,
      weight: 100,
      type: 'AVOID_PAIRS',
      params: { deptA: pair.deptA, deptB: pair.deptB },
    });
  }
  return { schemaVersion: 1, rules };
}

/**
 * 将 RuleSetV1 投影回旧版轻量配置结构，兼容现有工具栏摘要与旧组件。
 */
export function toLegacyRuleConfig(ruleSet: RuleSetV1): SeatingRuleConfig {
  const tableDepartmentBindings: Record<string, string> = {};
  let vipFrontTableCount = 0;
  let clusterByDepartment = false;
  const avoidPairs: { deptA: string; deptB: string }[] = [];

  for (const rule of ruleSet.rules) {
    if (!rule.enabled) continue;
    if (
      rule.type === 'RESTRICT_DOMAIN' &&
      rule.selector.kind === 'DEPARTMENT' &&
      rule.params.allowedEntityIds.length === 1 &&
      rule.params.allowedZoneIds.length === 0
    ) {
      tableDepartmentBindings[rule.params.allowedEntityIds[0]] = rule.selector.department;
    } else if (rule.type === 'VIP_FRONT_TABLES') {
      vipFrontTableCount = Math.max(vipFrontTableCount, rule.params.frontTableCount);
    } else if (rule.type === 'CLUSTER_BY_DEPARTMENT') {
      clusterByDepartment = true;
    } else if (rule.type === 'AVOID_PAIRS') {
      avoidPairs.push({ deptA: rule.params.deptA, deptB: rule.params.deptB });
    }
  }
  return {
    tableDepartmentBindings,
    vipFrontTableCount,
    clusterByDepartment,
    avoidPairs,
  };
}

export function loadPlanRuleSetV1(
  planId?: string | null,
  storage?: Pick<Storage, 'getItem'>,
  legacyPlanId?: string,
): RuleSetV1 {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (planId && store) {
    try {
      const raw = store.getItem(`${RULE_SET_V1_STORAGE_PREFIX}${planId}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<RuleSetV1>;
        if (parsed.schemaVersion === 1 && Array.isArray(parsed.rules)) {
          return { schemaVersion: 1, rules: parsed.rules };
        }
      }
    } catch {
      // 解析失败时安全回退旧版迁移或默认规则集。
    }
  }
  if (legacyPlanId && legacyPlanId !== planId) return loadPlanRuleSetV1(legacyPlanId, storage);
  const legacy = loadPlanRules(planId, storage);
  const hasLegacyCustom =
    Object.keys(legacy.tableDepartmentBindings).length > 0 || legacy.avoidPairs.length > 0;
  return hasLegacyCustom ? migrateLegacyRulesToV1(legacy) : createDefaultRuleSetV1();
}

export function savePlanRuleSetV1(
  planId: string | undefined | null,
  ruleSet: RuleSetV1,
  storage?: Pick<Storage, 'setItem'>,
): void {
  if (!planId) return;
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return;
  try {
    store.setItem(`${RULE_SET_V1_STORAGE_PREFIX}${planId}`, JSON.stringify(ruleSet));
    savePlanRules(planId, toLegacyRuleConfig(ruleSet), store);
  } catch {
    // 存储空间受限时静默降级，不阻断主流程。
  }
}

function evalCondition(person: PersonSummary, cond: RuleCondition): boolean {
  const raw = String(person[cond.field] ?? '');
  const target = cond.value.trim();
  if (!target) return true;
  if (cond.op === 'EQUALS') return raw.toLowerCase() === target.toLowerCase();
  if (cond.op === 'NOT_EQUALS') return raw.toLowerCase() !== target.toLowerCase();
  return raw.toLowerCase().includes(target.toLowerCase());
}

export function matchesSelector(person: PersonSummary, selector: RulePersonSelector): boolean {
  if (selector.kind === 'ALL') return true;
  if (selector.kind === 'VIP') return isVip(person);
  if (selector.kind === 'DEPARTMENT') return person.department === selector.department;
  if (selector.kind === 'PERSON') return person.personId === selector.personId;
  if (!selector.conditions.length) return false;
  return selector.matchMode === 'ALL'
    ? selector.conditions.every(c => evalCondition(person, c))
    : selector.conditions.some(c => evalCondition(person, c));
}

export function countSelectorMatches(
  people: readonly PersonSummary[],
  selector: RulePersonSelector,
): number {
  let count = 0;
  for (const person of people) {
    if (matchesSelector(person, selector)) count += 1;
  }
  return count;
}

export type RuleScenarioPreset = Readonly<{
  id: string;
  label: string;
  description: string;
  build: (departments: readonly string[], zoneIds: readonly string[]) => RuleSetV1;
}>;

/**
 * 开箱即用的 3 类规则场景预设，降低初次编排门槛。
 */
export const RULE_SCENARIO_PRESETS: readonly RuleScenarioPreset[] = [
  {
    id: 'protocol-vip',
    label: '礼宾前排型',
    description: 'VIP 优先前 2 桌 + 同部门尽量聚拢',
    build: (_departments, zoneIds) => ({
      schemaVersion: 1,
      rules: [
        ...(zoneIds.length
          ? [
              {
                id: 'preset-vip-zone',
                name: 'VIP 限定前排分区',
                enabled: true,
                strength: 'HARD' as const,
                priorityTier: 1,
                weight: 100,
                type: 'RESTRICT_DOMAIN' as const,
                selector: { kind: 'VIP' as const },
                params: { allowedZoneIds: [zoneIds[0]], allowedEntityIds: [] },
              },
            ]
          : []),
        {
          id: 'preset-vip-front',
          name: 'VIP 优先最前排 2 桌',
          enabled: true,
          strength: 'SOFT',
          priorityTier: 1,
          weight: 100,
          type: 'VIP_FRONT_TABLES',
          params: { frontTableCount: 2 },
        },
        {
          id: 'preset-cluster',
          name: '同部门同桌聚拢优先',
          enabled: true,
          strength: 'SOFT',
          priorityTier: 2,
          weight: 80,
          type: 'CLUSTER_BY_DEPARTMENT',
          params: { strictSameTable: false },
        },
      ],
    }),
  },
  {
    id: 'dept-cluster',
    label: '部门聚拢型',
    description: '强化同部门同桌聚拢并兼顾 VIP 前排',
    build: () => ({
      schemaVersion: 1,
      rules: [
        {
          id: 'preset-cluster-main',
          name: '同部门同桌聚拢',
          enabled: true,
          strength: 'SOFT',
          priorityTier: 1,
          weight: 120,
          type: 'CLUSTER_BY_DEPARTMENT',
          params: { strictSameTable: true },
        },
        {
          id: 'preset-vip-front-soft',
          name: 'VIP 优先前 1 桌',
          enabled: true,
          strength: 'SOFT',
          priorityTier: 2,
          weight: 60,
          type: 'VIP_FRONT_TABLES',
          params: { frontTableCount: 1 },
        },
      ],
    }),
  },
  {
    id: 'dept-isolation',
    label: '避让隔离型',
    description: '自动隔离首两个部门同桌，其余同部门聚拢',
    build: departments => ({
      schemaVersion: 1,
      rules: [
        ...(departments.length >= 2
          ? [
              {
                id: 'preset-avoid-first-two',
                name: `同桌避让「${departments[0]}」与「${departments[1]}」`,
                enabled: true,
                strength: 'HARD' as const,
                priorityTier: 1,
                weight: 100,
                type: 'AVOID_PAIRS' as const,
                params: { deptA: departments[0], deptB: departments[1] },
              },
            ]
          : []),
        {
          id: 'preset-cluster-iso',
          name: '同部门同桌聚拢优先',
          enabled: true,
          strength: 'SOFT',
          priorityTier: 2,
          weight: 80,
          type: 'CLUSTER_BY_DEPARTMENT',
          params: { strictSameTable: false },
        },
      ],
    }),
  },
];

function resolveZoneEntityIds(
  zoneIds: readonly string[],
  document?: DraftState['document'] | null,
): Set<string> {
  const result = new Set<string>();
  if (!document || !zoneIds.length) return result;
  const zoneSet = new Set(zoneIds);
  const zones = document.features.filter(f => f.kind === 'ZONE' && zoneSet.has(f.featureId));
  if (!zones.length) return result;
  for (const entity of document.entities) {
    if (!entity.anchors.length) continue;
    const inside = zones.some(
      zone =>
        entity.x >= zone.x - zone.width / 2 &&
        entity.x <= zone.x + zone.width / 2 &&
        entity.z >= zone.z - zone.depth / 2 &&
        entity.z <= zone.z + zone.depth / 2,
    );
    if (inside) result.add(entity.entityId);
  }
  return result;
}

function compareTableKey(left: string, right: string) {
  // 与服务端 String.compareTo 保持一致，同深度的前排边界在不同语言环境下也稳定。
  return left < right ? -1 : left > right ? 1 : 0;
}

function orderedTablesFromProjection(projection: SeatingProjection) {
  const byTable = new Map<string, ProjectedSeat[]>();
  for (const seat of projection.seats) {
    const list = byTable.get(seat.entityId) ?? [];
    list.push(seat);
    byTable.set(seat.entityId, list);
  }
  return Array.from(byTable.entries())
    .map(([entityId, seats]) => ({
      entityId,
      entityName: seats[0]?.entityName ?? entityId,
      centerZ: tableCenterZ(seats),
      seats,
    }))
    .sort((a, b) => a.centerZ - b.centerZ || compareTableKey(a.entityName, b.entityName) || compareTableKey(a.entityId, b.entityId));
}

function collectAllPeople(projection: SeatingProjection): PersonSummary[] {
  const map = new Map<string, PersonSummary>();
  for (const p of projection.unassignedPeople) map.set(p.personId, p);
  for (const s of projection.seats) {
    if (s.person) map.set(s.person.personId, s.person);
  }
  return Array.from(map.values());
}

/**
 * 计算规则集中每条规则在当前方案上的命中人员、命中桌台、命中席位与分区，供 2D 画布实时高亮。
 */
export function evaluateRuleHits(
  projection: SeatingProjection,
  ruleSet: RuleSetV1,
  document?: DraftState['document'] | null,
): Readonly<Record<string, RuleHitSummary>> {
  const allPeople = collectAllPeople(projection);
  const peopleById = new Map(allPeople.map(p => [p.personId, p]));
  const orderedTables = orderedTablesFromProjection(projection);
  const seatsByEntityId = new Map(orderedTables.map(t => [t.entityId, t.seats]));
  const hits: Record<string, RuleHitSummary> = {};

  for (const rule of ruleSet.rules) {
    if (rule.type === 'FIXED_SEAT') {
      const seat = projection.seatsById.get(rule.params.seatId);
      const hasPerson = peopleById.has(rule.params.personId);
      hits[rule.id] = {
        ruleId: rule.id,
        matchedPersonIds: hasPerson ? [rule.params.personId] : [],
        matchedEntityIds: seat ? [seat.entityId] : [],
        matchedSeatIds: seat ? [seat.seatId] : [],
        matchedZoneIds: [],
      };
    } else if (rule.type === 'RESTRICT_DOMAIN') {
      const matchedPeople = allPeople
        .filter(p => matchesSelector(p, rule.selector))
        .map(p => p.personId);
      const zoneEntityIds = resolveZoneEntityIds(rule.params.allowedZoneIds, document);
      const entityIds = new Set<string>([
        ...rule.params.allowedEntityIds,
        ...zoneEntityIds,
      ]);
      const matchedSeats: string[] = [];
      for (const eid of entityIds) {
        const tableSeats = seatsByEntityId.get(eid);
        if (tableSeats) {
          for (const s of tableSeats) matchedSeats.push(s.seatId);
        }
      }
      hits[rule.id] = {
        ruleId: rule.id,
        matchedPersonIds: matchedPeople,
        matchedEntityIds: Array.from(entityIds),
        matchedSeatIds: matchedSeats,
        matchedZoneIds: [...rule.params.allowedZoneIds],
      };
    } else if (rule.type === 'VIP_FRONT_TABLES') {
      const vips = allPeople.filter(isVip).map(p => p.personId);
      const front = orderedTables.slice(0, Math.max(0, rule.params.frontTableCount));
      const entityIds = front.map(t => t.entityId);
      const seatIds = front.flatMap(t => t.seats.map(s => s.seatId));
      hits[rule.id] = {
        ruleId: rule.id,
        matchedPersonIds: vips,
        matchedEntityIds: entityIds,
        matchedSeatIds: seatIds,
        matchedZoneIds: [],
      };
    } else if (rule.type === 'CLUSTER_BY_DEPARTMENT') {
      const dept = rule.params.department?.trim();
      const matchedPeople = allPeople
        .filter(p => (dept ? p.department === dept : Boolean(p.department)))
        .map(p => p.personId);
      const matchedEntities = new Set<string>();
      for (const s of projection.seats) {
        if (s.person && (dept ? s.person.department === dept : Boolean(s.person.department))) {
          matchedEntities.add(s.entityId);
        }
      }
      hits[rule.id] = {
        ruleId: rule.id,
        matchedPersonIds: matchedPeople,
        matchedEntityIds: Array.from(matchedEntities),
        matchedSeatIds: [],
        matchedZoneIds: [],
      };
    } else if (rule.type === 'AVOID_PAIRS') {
      const matchedPeople = allPeople
        .filter(p => p.department === rule.params.deptA || p.department === rule.params.deptB)
        .map(p => p.personId);
      const matchedEntities = orderedTables
        .filter(t => {
          const depts = new Set(t.seats.map(s => s.person?.department).filter(Boolean));
          return depts.has(rule.params.deptA) || depts.has(rule.params.deptB);
        })
        .map(t => t.entityId);
      hits[rule.id] = {
        ruleId: rule.id,
        matchedPersonIds: matchedPeople,
        matchedEntityIds: matchedEntities,
        matchedSeatIds: [],
        matchedZoneIds: [],
      };
    } else if (rule.type === 'RESERVED_SEAT_POLICY') {
      const matchedPeople = allPeople
        .filter(p => matchesSelector(p, rule.selector))
        .map(p => p.personId);
      const entitySet = new Set(rule.params.tableEntityIds);
      const matchedSeats = projection.seats
        .filter(s => entitySet.has(s.entityId))
        .map(s => s.seatId);
      hits[rule.id] = {
        ruleId: rule.id,
        matchedPersonIds: matchedPeople,
        matchedEntityIds: [...rule.params.tableEntityIds],
        matchedSeatIds: matchedSeats,
        matchedZoneIds: [],
      };
    }
  }
  return hits;
}

/**
 * 对 RuleSetV1 执行全面确定性冲突与容量检查，输出可定位的诊断列表。
 */
export function evaluateRuleSetConflicts(
  projection: SeatingProjection,
  ruleSet: RuleSetV1,
  document?: DraftState['document'] | null,
): readonly RuleValidationIssue[] {
  const issues: RuleValidationIssue[] = [];
  const allPeople = collectAllPeople(projection);
  const peopleById = new Map(allPeople.map(p => [p.personId, p]));
  const orderedTables = orderedTablesFromProjection(projection);
  const enabledRules = ruleSet.rules.filter(r => r.enabled);

  // 1. 固定席重复绑定检测（一人多席 / 一席多人 / 席位禁用或被他人锁定）
  const fixedBySeat = new Map<string, string[]>();
  const fixedByPerson = new Map<string, string[]>();

  for (const rule of enabledRules) {
    if (rule.type === 'FIXED_SEAT') {
      const { personId, seatId } = rule.params;
      const person = peopleById.get(personId);
      const seat = projection.seatsById.get(seatId);
      if (!person || !seat) {
        issues.push({
          ruleId: rule.id,
          ruleName: rule.name,
          severity: 'ERROR',
          personId,
          seatId,
          entityId: seat?.entityId,
          message: `固定席规则引用了不存在的${!person ? '人员' : '席位'}`,
          suggestion: '请在右侧属性面板重新选择有效人员与席位，或禁用该规则。',
        });
        continue;
      }
      if (seat.disabled) {
        issues.push({
          ruleId: rule.id,
          ruleName: rule.name,
          severity: 'ERROR',
          personId,
          seatId,
          entityId: seat.entityId,
          message: `固定席「${seat.entityName} ${seat.code}」已被设为不可用`,
          suggestion: '请更换其他可用席位，或先在排座工作台恢复该席位可用状态。',
        });
      }
      if (seat.locked && seat.person && seat.person.personId !== personId) {
        issues.push({
          ruleId: rule.id,
          ruleName: rule.name,
          severity: 'ERROR',
          personId,
          seatId,
          entityId: seat.entityId,
          message: `固定席「${seat.entityName} ${seat.code}」已被「${seat.person.name}」锁定占用`,
          suggestion: '请先解锁该席位，或为当前人员改选其他空席。',
        });
      }
      const seatRules = fixedBySeat.get(seatId) ?? [];
      seatRules.push(person.name);
      fixedBySeat.set(seatId, seatRules);

      const personRules = fixedByPerson.get(personId) ?? [];
      personRules.push(seat.code);
      fixedByPerson.set(personId, personRules);
    } else if (rule.type === 'RESTRICT_DOMAIN') {
      const matchedPeople = allPeople.filter(p => matchesSelector(p, rule.selector));
      const zoneEntityIds = resolveZoneEntityIds(rule.params.allowedZoneIds, document);
      const allowedEntities = new Set<string>([
        ...rule.params.allowedEntityIds,
        ...zoneEntityIds,
      ]);
      const usableSeats = projection.seats.filter(
        s => !s.disabled && allowedEntities.has(s.entityId),
      );
      if (matchedPeople.length > 0 && usableSeats.length < matchedPeople.length) {
        issues.push({
          ruleId: rule.id,
          ruleName: rule.name,
          severity: rule.strength === 'HARD' ? 'ERROR' : 'WARN',
          entityId: Array.from(allowedEntities)[0],
          message: `规则「${rule.name}」命中 ${matchedPeople.length} 人，但允许域内仅 ${usableSeats.length} 个未禁用席位（缺口 ${matchedPeople.length - usableSeats.length}）`,
          suggestion: '请扩大允许的分区/桌台范围，或将该规则由硬约束调整为软约束。',
        });
      }
      // 检查当前已落座人员是否违反限定域
      for (const seat of projection.seats) {
        if (!seat.person) continue;
        if (matchesSelector(seat.person, rule.selector) && !allowedEntities.has(seat.entityId)) {
          issues.push({
            ruleId: rule.id,
            ruleName: rule.name,
            severity: rule.strength === 'HARD' ? 'ERROR' : 'WARN',
            entityId: seat.entityId,
            seatId: seat.seatId,
            personId: seat.person.personId,
            message: `${seat.entityName}（${seat.code}）中的「${seat.person.name}」不在规则「${rule.name}」允许的区域/桌台内`,
            suggestion: '点击「定位该桌」调整该人员席位，或使用「一键按规则试排」。',
          });
        }
      }
    } else if (rule.type === 'VIP_FRONT_TABLES') {
      const frontIds = new Set(
        orderedTables.slice(0, Math.max(0, rule.params.frontTableCount)).map(t => t.entityId),
      );
      for (const table of orderedTables) {
        if (frontIds.has(table.entityId)) continue;
        const outVips = table.seats.filter(s => s.person && isVip(s.person));
        if (outVips.length > 0) {
          issues.push({
            ruleId: rule.id,
            ruleName: rule.name,
            severity: rule.strength === 'HARD' ? 'ERROR' : 'WARN',
            entityId: table.entityId,
            message: `${table.entityName} 位于前 ${rule.params.frontTableCount} 桌之外，当前入座 VIP ${outVips.length} 人`,
            suggestion: '可将前排桌数适当调大，或将 VIP 换入前排桌。',
          });
        }
      }
    } else if (rule.type === 'AVOID_PAIRS') {
      for (const table of orderedTables) {
        const depts = new Set(table.seats.map(s => s.person?.department).filter(Boolean));
        if (depts.has(rule.params.deptA) && depts.has(rule.params.deptB)) {
          issues.push({
            ruleId: rule.id,
            ruleName: rule.name,
            severity: rule.strength === 'HARD' ? 'ERROR' : 'WARN',
            entityId: table.entityId,
            message: `${table.entityName} 同时包含避让部门「${rule.params.deptA}」与「${rule.params.deptB}」`,
            suggestion: '定位该桌并将其中一方部门成员调至其他空桌。',
          });
        }
      }
    } else if (rule.type === 'RESERVED_SEAT_POLICY') {
      const entitySet = new Set(rule.params.tableEntityIds);
      for (const seat of projection.seats) {
        if (!seat.person || !entitySet.has(seat.entityId)) continue;
        const eligible =
          matchesSelector(seat.person, rule.selector) &&
          (!rule.params.requireVip || isVip(seat.person));
        if (!eligible) {
          issues.push({
            ruleId: rule.id,
            ruleName: rule.name,
            severity: rule.strength === 'HARD' ? 'ERROR' : 'WARN',
            entityId: seat.entityId,
            seatId: seat.seatId,
            personId: seat.person.personId,
            message: `保留桌台 ${seat.entityName}（${seat.code}）当前入座了不符合资格的「${seat.person.name}」`,
            suggestion: '请将该席位腾空给符合资格人员，或调整保留桌台规则。',
          });
        }
      }
    }
  }

  for (const [seatId, names] of fixedBySeat.entries()) {
    if (names.length > 1) {
      const seat = projection.seatsById.get(seatId);
      issues.push({
        ruleId: 'fixed-seat-duplicate',
        ruleName: '固定席冲突',
        severity: 'ERROR',
        seatId,
        entityId: seat?.entityId,
        message: `席位 ${seat?.entityName ?? ''} ${seat?.code ?? seatId} 被重复固定给 ${names.join('、')}`,
        suggestion: '同一席位最多固定给 1 名人员，请保留其中一条规则。',
      });
    }
  }
  for (const [personId, codes] of fixedByPerson.entries()) {
    if (codes.length > 1) {
      const person = peopleById.get(personId);
      issues.push({
        ruleId: 'fixed-person-duplicate',
        ruleName: '固定席冲突',
        severity: 'ERROR',
        personId,
        message: `人员「${person?.name ?? personId}」被重复固定到多个席位（${codes.join('、')}）`,
        suggestion: '每人最多固定 1 个席位，请删除或禁用多余的固定席规则。',
      });
    }
  }

  return issues;
}

/**
 * 基于 RuleSetV1（硬约束优先，软约束按 priorityTier/weight 排序）生成确定性试排计划。
 * 当 clearUnlocked=true 时，将当前未锁定的已排人员视为待排人员、未锁定席位视为可用空席，用于全量重排预览。
 */
export function planRuleSetAssignments(
  projection: SeatingProjection,
  ruleSet: RuleSetV1,
  document?: DraftState['document'] | null,
  limit = 100,
  clearUnlocked = false,
): readonly RuleAssignmentPlan[] {
  const unlockedReassignPeople: PersonSummary[] = [];
  if (clearUnlocked) {
    for (const seat of projection.seats) {
      if (seat.person && !seat.locked && !seat.disabled) {
        unlockedReassignPeople.push(seat.person);
      }
    }
  }
  const unassigned = [...projection.unassignedPeople, ...unlockedReassignPeople].filter(isAutoAssignable);
  if (!unassigned.length || limit <= 0) return [];

  const enabledRules = [...ruleSet.rules]
    .filter(r => r.enabled)
    .sort((a, b) => {
      if (a.strength !== b.strength) return a.strength === 'HARD' ? -1 : 1;
      if (a.priorityTier !== b.priorityTier) return a.priorityTier - b.priorityTier;
      return b.weight - a.weight;
    });

  const isSeatAvailable = (s: ProjectedSeat) =>
    s.status === 'available' || (clearUnlocked && !s.disabled && !s.locked);

  const orderedTables = orderedTablesFromProjection(projection).map(t => ({
    ...t,
    seats: t.seats
      .filter(isSeatAvailable)
      .sort((a, b) => a.z - b.z || a.x - b.x || a.code.localeCompare(b.code)),
  }));

  const usedSeatIds = new Set<string>();
  const usedPersonIds = new Set<string>();
  const deptsByTable = new Map<string, Set<string>>();
  for (const seat of projection.seats) {
    if (seat.person?.department && (!clearUnlocked || seat.locked)) {
      const set = deptsByTable.get(seat.entityId) ?? new Set<string>();
      set.add(seat.person.department);
      deptsByTable.set(seat.entityId, set);
    }
  }

  const result: RuleAssignmentPlan[] = [];
  const assign = (person: PersonSummary, seat: ProjectedSeat, reason: string) => {
    usedSeatIds.add(seat.seatId);
    usedPersonIds.add(person.personId);
    if (person.department) {
      const set = deptsByTable.get(seat.entityId) ?? new Set<string>();
      set.add(person.department);
      deptsByTable.set(seat.entityId, set);
    }
    result.push({ personId: person.personId, seatId: seat.seatId, reason });
  };

  // 收集避让对与保留席限制
  const avoidPairs = enabledRules
    .filter((r): r is Extract<SeatingRule, { type: 'AVOID_PAIRS' }> => r.type === 'AVOID_PAIRS')
    .map(r => r.params);

  const reservedPolicies = enabledRules.filter(
    (r): r is Extract<SeatingRule, { type: 'RESERVED_SEAT_POLICY' }> =>
      r.type === 'RESERVED_SEAT_POLICY',
  );

  /** 所有优先策略和最后补排共用的硬限定，区域集合只解析一次。 */
  const hardDomains = enabledRules.flatMap(rule =>
    rule.strength === 'HARD' && rule.type === 'RESTRICT_DOMAIN'
      ? [{ selector: rule.selector, allowed: new Set([...rule.params.allowedEntityIds,
          ...resolveZoneEntityIds(rule.params.allowedZoneIds, document)]) }]
      : []);
  const hardFixed = enabledRules.flatMap(rule =>
    rule.strength === 'HARD' && rule.type === 'FIXED_SEAT' ? [rule.params] : []);
  const frontLimits = enabledRules.flatMap(rule =>
    rule.strength === 'HARD' && rule.type === 'VIP_FRONT_TABLES'
      ? [new Set(orderedTables.slice(0, rule.params.frontTableCount).map(table => table.entityId))] : []);
  const strictGroups = enabledRules.flatMap(rule =>
    rule.strength === 'HARD' && rule.type === 'CLUSTER_BY_DEPARTMENT' && rule.params.strictSameTable
      ? [rule.params] : []);
  const canUseSeat = (person: PersonSummary, seat: ProjectedSeat) =>
    !usedSeatIds.has(seat.seatId) && hardFixed.every(fixed =>
      (fixed.personId === person.personId) === (fixed.seatId === seat.seatId));

  const canEnterTable = (person: PersonSummary, entityId: string): boolean => {
    if (hardDomains.some(domain => matchesSelector(person, domain.selector) && !domain.allowed.has(entityId))) return false;
    if (isVip(person) && frontLimits.some(front => !front.has(entityId))) return false;
    if (person.department && strictGroups.some(group => !group.department || group.department === person.department)) {
      for (const [table, departments] of deptsByTable) {
        if (table !== entityId && departments.has(person.department)) return false;
      }
    }
    if (hasAvoidConflict(person.department, deptsByTable.get(entityId) ?? new Set(), avoidPairs)) {
      return false;
    }
    for (const policy of reservedPolicies) {
      if (policy.params.tableEntityIds.includes(entityId)) {
        if (!matchesSelector(person, policy.selector)) return false;
        if (policy.params.requireVip && !isVip(person)) return false;
      }
    }
    return true;
  };

  // 1. 先执行 FIXED_SEAT
  for (const rule of enabledRules) {
    if (rule.type !== 'FIXED_SEAT') continue;
    if (result.length >= limit) return result;
    if (usedPersonIds.has(rule.params.personId) || usedSeatIds.has(rule.params.seatId)) continue;
    const person = unassigned.find(p => p.personId === rule.params.personId);
    const seat = projection.seatsById.get(rule.params.seatId);
    if (person && seat && isSeatAvailable(seat) && canEnterTable(person, seat.entityId) && canUseSeat(person, seat)) {
      assign(person, seat, `固定席「${rule.name}」`);
    }
  }

  // 2. 再执行 RESTRICT_DOMAIN
  for (const rule of enabledRules) {
    if (rule.type !== 'RESTRICT_DOMAIN') continue;
    const zoneEntities = resolveZoneEntityIds(rule.params.allowedZoneIds, document);
    const allowed = new Set<string>([...rule.params.allowedEntityIds, ...zoneEntities]);
    const candidates = unassigned
      .filter(p => !usedPersonIds.has(p.personId) && matchesSelector(p, rule.selector))
      .sort((a, b) => Number(isVip(b)) - Number(isVip(a)) || a.name.localeCompare(b.name));
    const tables = orderedTables.filter(t => allowed.has(t.entityId));
    for (const person of candidates) {
      if (result.length >= limit) return result;
      const table = tables.find(
        t => canEnterTable(person, t.entityId) && t.seats.some(s => canUseSeat(person, s)),
      );
      const seat = table?.seats.find(s => canUseSeat(person, s));
      if (seat) assign(person, seat, `限定域「${rule.name}」`);
    }
  }

  // 3. 执行 VIP_FRONT_TABLES
  const vipFrontRule = enabledRules.find(
    (r): r is Extract<SeatingRule, { type: 'VIP_FRONT_TABLES' }> => r.type === 'VIP_FRONT_TABLES',
  );
  if (vipFrontRule && vipFrontRule.params.frontTableCount > 0) {
    const frontIds = new Set(
      orderedTables.slice(0, vipFrontRule.params.frontTableCount).map(t => t.entityId),
    );
    const vips = unassigned
      .filter(p => !usedPersonIds.has(p.personId) && isVip(p))
      .sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
    for (const person of vips) {
      if (result.length >= limit) return result;
      const table =
        orderedTables.find(
          t =>
            frontIds.has(t.entityId) &&
            canEnterTable(person, t.entityId) &&
            t.seats.some(s => canUseSeat(person, s)),
        ) ??
        orderedTables.find(
          t => canEnterTable(person, t.entityId) && t.seats.some(s => canUseSeat(person, s)),
        );
      const seat = table?.seats.find(s => canUseSeat(person, s));
      if (seat) assign(person, seat, `VIP 前排「${vipFrontRule.name}」`);
    }
  }

  // 4. 剩余人员按同部门聚拢与避让补排
  const hasCluster = enabledRules.some(r => r.type === 'CLUSTER_BY_DEPARTMENT');
  const remaining = unassigned
    .filter(p => !usedPersonIds.has(p.personId))
    .sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
  for (const person of remaining) {
    if (result.length >= limit) return result;
    const pool = orderedTables.filter(
      t => canEnterTable(person, t.entityId) && t.seats.some(s => canUseSeat(person, s)),
    );
    if (!pool.length) continue;
    const chosen =
      (hasCluster && person.department
        ? pool.find(t => deptsByTable.get(t.entityId)?.has(person.department))
        : undefined) ?? pool[0];
    const seat = chosen.seats.find(s => canUseSeat(person, s));
    if (seat) assign(person, seat, hasCluster ? '同部门聚拢补排' : '规则补排');
  }

  return result;
}

const ALLOWED_RULE_TYPES = new Set([
  'FIXED_SEAT',
  'RESTRICT_DOMAIN',
  'VIP_FRONT_TABLES',
  'CLUSTER_BY_DEPARTMENT',
  'AVOID_PAIRS',
  'RESERVED_SEAT_POLICY',
]);

/**
 * 解析并校验导入的 RuleSetV1 JSON 文本；不合法时抛出明确中文错误，不污染当前规则集。
 */
export function parseRuleSetV1Json(raw: string): RuleSetV1 {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('规则文件不是有效的 JSON 格式。');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('规则文件根结构必须为 JSON 对象。');
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 1 || !Array.isArray(obj.rules)) {
    throw new Error('仅支持 schemaVersion=1 且包含 rules 数组的规则集文件。');
  }
  for (const item of obj.rules) {
    if (!item || typeof item !== 'object') {
      throw new Error('存在格式错误的规则条目。');
    }
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id.trim() || typeof r.name !== 'string') {
      throw new Error('每条规则必须包含有效的 id 与 name。');
    }
    if (typeof r.type !== 'string' || !ALLOWED_RULE_TYPES.has(r.type)) {
      throw new Error(`存在不受支持的规则类型：${String(r.type ?? '')}`);
    }
    if (r.strength !== 'HARD' && r.strength !== 'SOFT') {
      throw new Error(`规则「${r.name}」的约束强度必须为 HARD 或 SOFT。`);
    }
  }
  return {
    schemaVersion: 1,
    rules: obj.rules as readonly SeatingRule[],
  };
}

/**
 * 为规则卡生成运营可读的一句话业务摘要，无需展开右侧表单即可快速核对。
 */
export function summarizeRulePlain(
  rule: SeatingRule,
  projection: SeatingProjection,
  document?: DraftState['document'] | null,
): string {
  const describeSelector = (selector: RulePersonSelector): string => {
    if (selector.kind === 'ALL') return '全体人员';
    if (selector.kind === 'VIP') return 'VIP 嘉宾';
    if (selector.kind === 'DEPARTMENT') return selector.department ? `「${selector.department}」` : '未选部门';
    if (selector.kind === 'PERSON') {
      const p =
        projection.unassignedPeople.find(item => item.personId === selector.personId) ??
        projection.seats.find(s => s.person?.personId === selector.personId)?.person;
      return p ? p.name : '未选人员';
    }
    return `复合条件（${selector.conditions.length}项·${selector.matchMode === 'ALL' ? '全满足' : '任一'}）`;
  };

  if (rule.type === 'FIXED_SEAT') {
    const person =
      projection.unassignedPeople.find(p => p.personId === rule.params.personId) ??
      projection.seats.find(s => s.person?.personId === rule.params.personId)?.person;
    const seat = projection.seatsById.get(rule.params.seatId);
    return `${person?.name ?? '未选人员'} → 固定 ${seat ? `${seat.entityName}·${seat.code}` : '未选席位'}`;
  }
  if (rule.type === 'RESTRICT_DOMAIN') {
    const zoneNames = rule.params.allowedZoneIds
      .map(id => document?.features.find(f => f.featureId === id)?.name ?? id);
    const tableNames = rule.params.allowedEntityIds
      .map(id => document?.entities.find(e => e.entityId === id)?.name ?? id);
    const targets = [...zoneNames, ...tableNames];
    return `${describeSelector(rule.selector)} → 仅限 ${targets.length ? targets.join('、') : '未选区域/桌台'}`;
  }
  if (rule.type === 'VIP_FRONT_TABLES') {
    return `VIP 嘉宾 → 优先最前排 ${rule.params.frontTableCount} 桌`;
  }
  if (rule.type === 'CLUSTER_BY_DEPARTMENT') {
    return rule.params.department
      ? `「${rule.params.department}」尽量同桌聚拢`
      : '各部门成员尽量同桌聚拢';
  }
  if (rule.type === 'AVOID_PAIRS') {
    return `「${rule.params.deptA || '未选'}」×「${rule.params.deptB || '未选'}」禁止同桌`;
  }
  const tableNames = rule.params.tableEntityIds
    .map(id => document?.entities.find(e => e.entityId === id)?.name ?? id);
  return `${describeSelector(rule.selector)} → 保留桌 ${tableNames.length ? tableNames.join('、') : '未选'}`;
}

/**
 * 估算试排应用前后的规则冲突数量变化，供试排预览条直观对比效果。
 */
export function estimateTrialConflictDelta(
  projection: SeatingProjection,
  ruleSet: RuleSetV1,
  document: DraftState['document'] | null | undefined,
  planned: readonly RuleAssignmentPlan[],
  clearUnlocked = false,
): { beforeConflicts: number; afterConflicts: number } {
  const beforeConflicts = evaluateRuleSetConflicts(projection, ruleSet, document).length;
  const allPeople = collectAllPeople(projection);
  const peopleById = new Map(allPeople.map(p => [p.personId, p]));
  const plannedBySeat = new Map(planned.map(item => [item.seatId, item.personId]));
  const simulatedSeats = projection.seats.map(seat => {
    const nextPersonId = plannedBySeat.get(seat.seatId);
    if (nextPersonId) {
      const nextPerson = peopleById.get(nextPersonId) ?? null;
      return { ...seat, person: nextPerson, status: seat.locked ? 'locked' as const : 'assigned' as const };
    }
    if (clearUnlocked && !seat.locked && !seat.disabled) {
      return { ...seat, person: null, status: 'available' as const };
    }
    return seat;
  });
  const simulatedSeatsById = new Map(simulatedSeats.map(s => [s.seatId, s]));
  const simulatedProjection: SeatingProjection = {
    ...projection,
    seats: simulatedSeats,
    seatsById: simulatedSeatsById,
  };
  const afterConflicts = evaluateRuleSetConflicts(simulatedProjection, ruleSet, document).length;
  return { beforeConflicts, afterConflicts };
}

/**
 * 检查单条规则是否存在已从当前会场快照或人员名单中移除的失效引用，
 * 用于在同步新版会场草稿或导入外部规则后直观提示运营修复。
 */
export function findRuleStaleReferences(
  rule: SeatingRule,
  document?: DraftState['document'] | null,
  people?: readonly PersonSummary[],
): readonly string[] {
  if (!document) return [];
  const entityIds = new Set(document.entities.map(e => e.entityId));
  const seatIds = new Set(document.entities.flatMap(e => e.anchors.map(a => a.seatId)));
  const zoneIds = new Set(document.features.filter(f => f.kind === 'ZONE').map(f => f.featureId));
  const personIds = people?.length ? new Set(people.map(p => p.personId)) : null;
  const reasons: string[] = [];

  if (rule.type === 'FIXED_SEAT') {
    if (rule.params.seatId && !seatIds.has(rule.params.seatId)) {
      reasons.push('目标固定席位已从会场移除');
    }
    if (personIds && rule.params.personId && !personIds.has(rule.params.personId)) {
      reasons.push('指定人员已不在当前名单中');
    }
    return reasons;
  }

  if (rule.type === 'RESTRICT_DOMAIN') {
    if (rule.params.allowedZoneIds.some(id => !zoneIds.has(id))) {
      reasons.push('部分限定分区已移除');
    }
    if (rule.params.allowedEntityIds.some(id => !entityIds.has(id))) {
      reasons.push('部分限定桌台已移除');
    }
    if (personIds && rule.selector.kind === 'PERSON' && rule.selector.personId && !personIds.has(rule.selector.personId)) {
      reasons.push('指定人员已不在当前名单中');
    }
    return reasons;
  }

  if (rule.type === 'RESERVED_SEAT_POLICY') {
    if (rule.params.tableEntityIds.some(id => !entityIds.has(id))) {
      reasons.push('部分保留桌台已移除');
    }
    if (personIds && rule.selector.kind === 'PERSON' && rule.selector.personId && !personIds.has(rule.selector.personId)) {
      reasons.push('指定人员已不在当前名单中');
    }
  }
  return reasons;
}

/**
 * 将既有方案的 RuleSetV1 迁移到同步后的新版会场几何快照：
 * 保留所有有效规则与配置，自动裁剪已删除的席位/桌台/分区引用并统计受影响规则，
 * 避免切换至新版会场草稿后规则集静默丢失或残留无效 ID。
 */
export function rebaseRuleSetToDocument(
  ruleSet: RuleSetV1,
  document: DraftState['document'],
  people?: readonly PersonSummary[],
): {
  ruleSet: RuleSetV1;
  prunedCount: number;
  prunedRuleNames: readonly string[];
} {
  const entityIds = new Set(document.entities.map(e => e.entityId));
  const seatIds = new Set(document.entities.flatMap(e => e.anchors.map(a => a.seatId)));
  const zoneIds = new Set(document.features.filter(f => f.kind === 'ZONE').map(f => f.featureId));
  const personIds = people?.length ? new Set(people.map(p => p.personId)) : null;

  let prunedCount = 0;
  const prunedRuleNames: string[] = [];

  const nextRules = ruleSet.rules.map(rule => {
    let changed = false;
    if (rule.type === 'FIXED_SEAT') {
      const nextSeatId = rule.params.seatId && seatIds.has(rule.params.seatId) ? rule.params.seatId : '';
      const nextPersonId = !personIds || !rule.params.personId || personIds.has(rule.params.personId)
        ? rule.params.personId
        : '';
      if (nextSeatId !== rule.params.seatId || nextPersonId !== rule.params.personId) {
        changed = true;
        prunedCount += 1;
        prunedRuleNames.push(rule.name);
        return { ...rule, params: { personId: nextPersonId, seatId: nextSeatId } };
      }
      return rule;
    }

    if (rule.type === 'RESTRICT_DOMAIN') {
      const nextZones = rule.params.allowedZoneIds.filter(id => zoneIds.has(id));
      const nextEntities = rule.params.allowedEntityIds.filter(id => entityIds.has(id));
      const nextSelector =
        personIds && rule.selector.kind === 'PERSON' && rule.selector.personId && !personIds.has(rule.selector.personId)
          ? { ...rule.selector, personId: '' }
          : rule.selector;
      if (
        nextZones.length !== rule.params.allowedZoneIds.length
        || nextEntities.length !== rule.params.allowedEntityIds.length
        || nextSelector !== rule.selector
      ) {
        changed = true;
        prunedCount += 1;
        prunedRuleNames.push(rule.name);
        return {
          ...rule,
          selector: nextSelector,
          params: { allowedZoneIds: nextZones, allowedEntityIds: nextEntities },
        };
      }
      return rule;
    }

    if (rule.type === 'RESERVED_SEAT_POLICY') {
      const nextTables = rule.params.tableEntityIds.filter(id => entityIds.has(id));
      const nextSelector =
        personIds && rule.selector.kind === 'PERSON' && rule.selector.personId && !personIds.has(rule.selector.personId)
          ? { ...rule.selector, personId: '' }
          : rule.selector;
      if (nextTables.length !== rule.params.tableEntityIds.length || nextSelector !== rule.selector) {
        changed = true;
        prunedCount += 1;
        prunedRuleNames.push(rule.name);
        return {
          ...rule,
          selector: nextSelector,
          params: { ...rule.params, tableEntityIds: nextTables },
        };
      }
      return rule;
    }

    void changed;
    return rule;
  });

  return {
    ruleSet: {
      ...ruleSet,
      rules: nextRules,
    },
    prunedCount,
    prunedRuleNames,
  };
}
