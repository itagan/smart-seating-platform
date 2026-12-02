import type { ProjectedSeat, SeatingProjection } from './seating-projection';
import type { PersonSummary } from './seating-types';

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
  return level !== '' && level !== 'NORMAL' && level !== 'STANDARD';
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
  const unassigned = [...projection.unassignedPeople];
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
