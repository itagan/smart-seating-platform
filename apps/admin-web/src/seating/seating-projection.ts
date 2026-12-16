import type { VenueEntity } from '../venue/venue-draft-api';
import type { PersonSummary, PlanState } from './seating-types';

/**
 * 各自动分座入口共享名单资格，避免规则试排把快捷补排跳过的缺席人员重新排入。
 * 未提供状态的旧名单继续可用，已锁定人员不进入自动分座池。
 */
export function isAutoAssignable(person: PersonSummary) {
  return !['CANCELLED','ABSENT'].includes(person.status.trim().toUpperCase());
}

export type SeatVisualStatus = 'available' | 'assigned' | 'locked' | 'disabled';

/**
 * 投影后的席位视图：结合 v2 场景几何坐标与服务端人席状态，
 * 保持稳定 seatId / entityId / personId 引用，不因渲染下标或编号改写身份。
 */
export type ProjectedSeat = Readonly<{
  seatId: string;
  anchorId: string;
  code: string;
  entityId: string;
  entityName: string;
  entityKind: VenueEntity['kind'];
  x: number;
  z: number;
  locked: boolean;
  disabled: boolean;
  person: PersonSummary | null;
  status: SeatVisualStatus;
}>;

export type SeatingCounts = Readonly<{
  totalSeats: number;
  availableSeats: number;
  assignedSeats: number;
  lockedSeats: number;
  disabledSeats: number;
  totalPeople: number;
  assignedPeople: number;
  unassignedPeople: number;
}>;

export type SeatingProjection = Readonly<{
  seats: readonly ProjectedSeat[];
  seatsById: ReadonlyMap<string, ProjectedSeat>;
  seatByPersonId: ReadonlyMap<string, ProjectedSeat>;
  unassignedPeople: readonly PersonSummary[];
  assignedPeople: readonly PersonSummary[];
  counts: SeatingCounts;
}>;

/**
 * 将排座方案状态投影为 2D/列表共用的只读视图模型。
 */
export function projectSeatingState(plan: PlanState): SeatingProjection {
  const peopleById = new Map(plan.people.map(person => [person.personId, person]));
  const assignmentBySeatId = new Map(plan.assignments.map(item => [item.seatId, item]));
  const stateBySeatId = new Map(plan.seatStates.map(item => [item.seatId, item]));

  const seats: ProjectedSeat[] = [];
  const seatsById = new Map<string, ProjectedSeat>();
  const seatByPersonId = new Map<string, ProjectedSeat>();

  let availableSeats = 0;
  let assignedSeats = 0;
  let lockedSeats = 0;
  let disabledSeats = 0;

  for (const entity of plan.document.entities) {
    const cos = Math.cos(entity.rotationY);
    const sin = Math.sin(entity.rotationY);
    for (const anchor of entity.anchors) {
      const assignment = assignmentBySeatId.get(anchor.seatId);
      const seatState = stateBySeatId.get(anchor.seatId);
      // 锚点只提供建方案时的默认值。解锁后显式 false 必须生效，仍尊重独立的人员锁。
      const locked = Boolean((seatState?.locked ?? anchor.locked) || assignment?.locked);
      const disabled = Boolean(seatState?.disabled);
      const person = assignment ? (peopleById.get(assignment.personId) ?? null) : null;
      const status: SeatVisualStatus = disabled
        ? 'disabled'
        : person
          ? (locked ? 'locked' : 'assigned')
          : (locked ? 'locked' : 'available');

      const x = entity.x + cos * anchor.x + sin * anchor.z;
      const z = entity.z - sin * anchor.x + cos * anchor.z;

      const projected: ProjectedSeat = {
        seatId: anchor.seatId,
        anchorId: anchor.anchorId,
        code: anchor.code,
        entityId: entity.entityId,
        entityName: entity.name,
        entityKind: entity.kind,
        x,
        z,
        locked,
        disabled,
        person,
        status,
      };
      seats.push(projected);
      seatsById.set(projected.seatId, projected);
      if (person) seatByPersonId.set(person.personId, projected);

      if (disabled) disabledSeats += 1;
      else if (person) assignedSeats += 1;
      else if (!locked) availableSeats += 1;
      if (locked) lockedSeats += 1;
    }
  }

  const unassignedPeople: PersonSummary[] = [];
  const assignedPeople: PersonSummary[] = [];
  for (const person of plan.people) {
    if (seatByPersonId.has(person.personId)) assignedPeople.push(person);
    else unassignedPeople.push(person);
  }

  return {
    seats,
    seatsById,
    seatByPersonId,
    unassignedPeople,
    assignedPeople,
    counts: {
      totalSeats: seats.length,
      availableSeats,
      assignedSeats,
      lockedSeats,
      disabledSeats,
      totalPeople: plan.people.length,
      assignedPeople: assignedPeople.length,
      unassignedPeople: unassignedPeople.length,
    },
  };
}

function vipRank(vipLevel: string): number {
  const normalized = vipLevel.trim().toUpperCase();
  if (!normalized || normalized === 'NONE' || normalized === 'NORMAL') return 99;
  const match = normalized.match(/\d+/);
  if (normalized.includes('VVIP') || normalized.includes('SVIP')) return 0;
  if (match) return Number(match[0]);
  if (normalized.includes('VIP')) return 1;
  return 50;
}

export type AutoAssignStrategy = 'vip-first' | 'department-cluster';

/**
 * 基于当前投影计算快捷补排配对建议：
 * - `vip-first`：VIP 等级优先，其次部门与姓名，按前排空间顺序配对；
 * - `department-cluster`：按部门聚拢人员（部门内 VIP 优先），并按桌组顺序连续填充，便于同部门同桌就座；
 * 仅产出候选配对清单，核对后由服务端 `ApplyRuleCandidate` 整批校验和写入。
 */
export function planAutoAssignments(
  projection: SeatingProjection,
  limit = 200,
  strategy: AutoAssignStrategy = 'vip-first',
): { pairs: readonly { person: PersonSummary; seat: ProjectedSeat }[]; remainingPeople: number } {
  const candidates = projection.unassignedPeople
    .filter(isAutoAssignable)
    .slice()
    .sort((a, b) => {
      if (strategy === 'department-cluster') {
        const deptDiff = (a.department || '\uffff').localeCompare(b.department || '\uffff', 'zh-CN');
        if (deptDiff !== 0) return deptDiff;
        const rankDiff = vipRank(a.vipLevel) - vipRank(b.vipLevel);
        if (rankDiff !== 0) return rankDiff;
        return a.name.localeCompare(b.name, 'zh-CN');
      }
      const rankDiff = vipRank(a.vipLevel) - vipRank(b.vipLevel);
      if (rankDiff !== 0) return rankDiff;
      const deptDiff = a.department.localeCompare(b.department, 'zh-CN');
      if (deptDiff !== 0) return deptDiff;
      return a.name.localeCompare(b.name, 'zh-CN');
    });

  const availableSeats = projection.seats
    .filter(seat => !seat.person && !seat.locked && !seat.disabled)
    .slice()
    .sort((a, b) => {
      if (strategy === 'department-cluster' && a.entityId !== b.entityId) {
        const entityOrder = a.entityName.localeCompare(b.entityName, 'zh-CN');
        if (entityOrder !== 0) return entityOrder;
      }
      if (Math.abs(a.z - b.z) > 0.25) return a.z - b.z;
      if (Math.abs(a.x - b.x) > 0.25) return a.x - b.x;
      return a.code.localeCompare(b.code, 'zh-CN');
    });

  const count = Math.min(candidates.length, availableSeats.length, Math.max(0, limit));
  const pairs: { person: PersonSummary; seat: ProjectedSeat }[] = [];
  for (let i = 0; i < count; i += 1) {
    pairs.push({ person: candidates[i]!, seat: availableSeats[i]! });
  }
  return {
    pairs,
    remainingPeople: Math.max(0, candidates.length - count),
  };
}

/**
 * 汇总指定桌组的席位占用与锁定统计，供右侧上下文面板展示整桌状态与批量操作守卫。
 */
export function summarizeTableSeats(projection: SeatingProjection, entityId: string) {
  const tableSeats = projection.seats.filter(seat => seat.entityId === entityId);
  let assignedUnlocked = 0;
  let available = 0;
  let locked = 0;
  let disabled = 0;
  for (const seat of tableSeats) {
    if (seat.disabled) disabled += 1;
    else if (seat.locked) locked += 1;
    else if (seat.person) assignedUnlocked += 1;
    else available += 1;
  }
  return {
    total: tableSeats.length,
    available,
    assignedUnlocked,
    locked,
    disabled,
    seats: tableSeats,
  };
}

/**
 * 为指定桌组计算快捷补排配对（按席号升序），可选按部门过滤未排人员；
 * 仍遵循 VIP 优先并跳过不可用、已锁定或已占用席位。
 */
export function planTableAutoAssignments(
  projection: SeatingProjection,
  entityId: string,
  department?: string,
): readonly { person: PersonSummary; seat: ProjectedSeat }[] {
  const deptFilter = department?.trim();
  const candidates = projection.unassignedPeople
    .filter(isAutoAssignable)
    .filter(person => !deptFilter || person.department === deptFilter)
    .slice()
    .sort((a, b) => {
      const rankDiff = vipRank(a.vipLevel) - vipRank(b.vipLevel);
      if (rankDiff !== 0) return rankDiff;
      return a.name.localeCompare(b.name, 'zh-CN');
    });

  const tableAvailableSeats = projection.seats
    .filter(seat => seat.entityId === entityId && !seat.person && !seat.locked && !seat.disabled)
    .slice()
    .sort((a, b) => a.code.localeCompare(b.code, 'zh-CN'));

  const count = Math.min(candidates.length, tableAvailableSeats.length);
  const pairs: { person: PersonSummary; seat: ProjectedSeat }[] = [];
  for (let i = 0; i < count; i += 1) {
    pairs.push({ person: candidates[i]!, seat: tableAvailableSeats[i]! });
  }
  return pairs;
}

/**
 * 为指定分区内的可用空席生成待确认的批量补排列表（支持按部门筛选），
 * 供 QuickAssignDialog 逐一按硬规则校验后呈交确认，不直接写入分配状态。
 */
export function planZoneAutoAssignments(
  projection: SeatingProjection,
  zoneEntityIds: ReadonlySet<string>,
  department?: string,
  limit = 200,
): readonly { person: PersonSummary; seat: ProjectedSeat }[] {
  if (!zoneEntityIds.size || limit <= 0) return [];
  const deptFilter = department?.trim();
  const candidates = projection.unassignedPeople
    .filter(isAutoAssignable)
    .filter(person => !deptFilter || person.department === deptFilter)
    .slice()
    .sort((a, b) => {
      const rankDiff = vipRank(a.vipLevel) - vipRank(b.vipLevel);
      if (rankDiff !== 0) return rankDiff;
      return a.name.localeCompare(b.name, 'zh-CN');
    });

  const zoneAvailableSeats = projection.seats
    .filter(seat => zoneEntityIds.has(seat.entityId) && !seat.person && !seat.locked && !seat.disabled)
    .slice()
    .sort((a, b) => a.entityName.localeCompare(b.entityName, 'zh-CN') || a.code.localeCompare(b.code, 'zh-CN'));

  const count = Math.min(limit, candidates.length, zoneAvailableSeats.length);
  const pairs: { person: PersonSummary; seat: ProjectedSeat }[] = [];
  for (let i = 0; i < count; i += 1) {
    pairs.push({ person: candidates[i]!, seat: zoneAvailableSeats[i]! });
  }
  return pairs;
}

export type TableCardGroup = Readonly<{
  entityId: string;
  entityName: string;
  totalSeats: number;
  assignedCount: number;
  seats: readonly ProjectedSeat[];
}>;

/**
 * 将席位按桌组聚合并按席号排序，供桌签打印预览与核对使用。
 */
export function groupSeatsByTable(projection: SeatingProjection): readonly TableCardGroup[] {
  const byEntity = new Map<string, { entityName: string; seats: ProjectedSeat[] }>();
  for (const seat of projection.seats) {
    let entry = byEntity.get(seat.entityId);
    if (!entry) {
      entry = { entityName: seat.entityName, seats: [] };
      byEntity.set(seat.entityId, entry);
    }
    entry.seats.push(seat);
  }
  return Array.from(byEntity.entries()).map(([entityId, group]) => {
    const sorted = group.seats.slice().sort((a, b) => a.code.localeCompare(b.code, 'zh-CN'));
    return {
      entityId,
      entityName: group.entityName,
      totalSeats: sorted.length,
      assignedCount: sorted.filter(item => !!item.person).length,
      seats: sorted,
    };
  });
}

export type DepartmentProgress = Readonly<{
  department: string;
  total: number;
  assigned: number;
  unassigned: number;
}>;

/**
 * 统计各部门已排与未排人数（按未排人数降序），方便快速识别待安排部门。
 */
export function summarizeDepartmentProgress(
  people: readonly PersonSummary[],
  projection: SeatingProjection,
): readonly DepartmentProgress[] {
  const counts = new Map<string, { total: number; assigned: number }>();
  for (const person of people) {
    const dept = person.department.trim() || '未分部门';
    let entry = counts.get(dept);
    if (!entry) {
      entry = { total: 0, assigned: 0 };
      counts.set(dept, entry);
    }
    entry.total += 1;
    if (projection.seatByPersonId.has(person.personId)) entry.assigned += 1;
  }
  return Array.from(counts.entries())
    .map(([department, item]) => ({
      department,
      total: item.total,
      assigned: item.assigned,
      unassigned: item.total - item.assigned,
    }))
    .sort((a, b) => b.unassigned - a.unassigned || a.department.localeCompare(b.department, 'zh-CN'));
}

/**
 * 返回指定桌组内需要批量锁定或解锁的可用席位（自动跳过不可用席位及已处于目标状态的席位）。
 */
export function findTableLockTargets(
  projection: SeatingProjection,
  entityId: string,
  locked: boolean,
): readonly ProjectedSeat[] {
  return projection.seats.filter(
    seat => seat.entityId === entityId && !seat.disabled && seat.locked !== locked,
  );
}
