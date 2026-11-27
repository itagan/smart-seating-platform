import type {
  AssignmentItem,
  PersonSummary,
  SeatLookupMatch,
  SeatStateItem,
  VenueEntity,
  VenueFeature,
  VenueSceneDocument,
} from "../types/seating";

export type ProjectedSeatStatus = "locked" | "disabled" | "occupied" | "available";

export type ProjectedSeat = Readonly<{
  seatId: string;
  anchorId: string;
  slot: string;
  code: string;
  entityId: string;
  entityName: string;
  entityKind: VenueEntity["kind"];
  zoneId: string | null;
  zoneName: string | null;
  /** 世界平面坐标（米），按会场原点及右手法向旋转计算。 */
  x: number;
  z: number;
  locked: boolean;
  disabled: boolean;
  person: PersonSummary | null;
  status: ProjectedSeatStatus;
}>;

export type ZoneOccupancySummary = Readonly<{
  featureId: string;
  name: string;
  totalSeats: number;
  occupiedSeats: number;
  availableSeats: number;
  lockedSeats: number;
  disabledSeats: number;
}>;

export type SeatingProjection = Readonly<{
  seats: readonly ProjectedSeat[];
  seatById: ReadonlyMap<string, ProjectedSeat>;
  seatByPersonId: ReadonlyMap<string, ProjectedSeat>;
  zones: readonly ZoneOccupancySummary[];
  totals: Readonly<{
    totalSeats: number;
    occupiedSeats: number;
    availableSeats: number;
    lockedSeats: number;
    disabledSeats: number;
    unassignedPeopleCount: number;
  }>;
  unassignedPeople: readonly PersonSummary[];
}>;

export type EntranceGuide = Readonly<{
  entranceName: string;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  distanceMeters: number;
}>;

/** 自适应米制网格步长，避免大型场馆缩放时屏幕网格过密产生摩尔纹。 */
export function gridStep(worldPerPixel: number): number {
  const value = Math.max(0.001, worldPerPixel) * 24;
  const power = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 5, 10].find(n => n * power >= value) || 10) * power;
}

/** 按会场跨度计算允许的最大缩放倍数（8×–48×），保障万席场馆可从全场直达单席。 */
export function maxZoomForRoom(width: number, depth: number): number {
  const span = Math.max(width, depth);
  if (span <= 30) return 8;
  return Math.min(48, Math.max(8, Math.ceil(span / 4)));
}

/**
 * 判断点 (x, z) 是否落入平层矩形分区范围内。
 */
function pointInFeature(x: number, z: number, feature: VenueFeature): boolean {
  const halfW = feature.width / 2;
  const halfD = feature.depth / 2;
  return x >= feature.x - halfW - 1e-6 &&
    x <= feature.x + halfW + 1e-6 &&
    z >= feature.z - halfD - 1e-6 &&
    z <= feature.z + halfD + 1e-6;
}

/**
 * 将场景文档、人员名录、分配关系及席位状态合成为只读 H5 渲染投影。
 * 全程基于稳定 entityId / seatId / personId 关联，不依赖数组下标或桌号文本。
 */
export function buildSeatingProjection(
  document: VenueSceneDocument,
  people: readonly PersonSummary[],
  assignments: readonly AssignmentItem[],
  seatStates: readonly SeatStateItem[],
): SeatingProjection {
  const personById = new Map(people.map(person => [person.personId, person]));
  const assignmentBySeatId = new Map(assignments.map(item => [item.seatId, item]));
  const stateBySeatId = new Map(seatStates.map(item => [item.seatId, item]));
  const zoneFeatures = document.features.filter(feature => feature.kind === "ZONE");

  const seats: ProjectedSeat[] = [];
  const seatById = new Map<string, ProjectedSeat>();
  const seatByPersonId = new Map<string, ProjectedSeat>();
  const zoneMap = new Map<
    string,
    { featureId: string; name: string; total: number; occupied: number; available: number; locked: number; disabled: number }
  >(
    zoneFeatures.map(zone => [
      zone.featureId,
      { featureId: zone.featureId, name: zone.name, total: 0, occupied: 0, available: 0, locked: 0, disabled: 0 },
    ]),
  );

  let occupiedSeats = 0;
  let availableSeats = 0;
  let lockedSeats = 0;
  let disabledSeats = 0;

  for (const entity of document.entities) {
    if (!entity.anchors.length) continue;
    const cos = Math.cos(entity.rotationY);
    const sin = Math.sin(entity.rotationY);
    for (const anchor of entity.anchors) {
      const worldX = entity.x + cos * anchor.x + sin * anchor.z;
      const worldZ = entity.z - sin * anchor.x + cos * anchor.z;
      const assignment = assignmentBySeatId.get(anchor.seatId);
      const seatState = stateBySeatId.get(anchor.seatId);
      const locked = Boolean(entity.locked || anchor.locked || seatState?.locked || assignment?.locked);
      const disabled = Boolean(seatState?.disabled);
      const person = assignment ? (personById.get(assignment.personId) ?? null) : null;
      const zone = zoneFeatures.find(item => pointInFeature(worldX, worldZ, item)) ?? null;
      const status: ProjectedSeatStatus = disabled
        ? "disabled"
        : locked
          ? "locked"
          : person
            ? "occupied"
            : "available";

      if (disabled) disabledSeats += 1;
      else if (person) occupiedSeats += 1;
      else availableSeats += 1;
      if (locked) lockedSeats += 1;

      if (zone) {
        const entry = zoneMap.get(zone.featureId)!;
        entry.total += 1;
        if (disabled) entry.disabled += 1;
        else if (person) entry.occupied += 1;
        else entry.available += 1;
        if (locked) entry.locked += 1;
      }

      const projected: ProjectedSeat = {
        seatId: anchor.seatId,
        anchorId: anchor.anchorId,
        slot: anchor.slot,
        code: anchor.code,
        entityId: entity.entityId,
        entityName: entity.name,
        entityKind: entity.kind,
        zoneId: zone?.featureId ?? null,
        zoneName: zone?.name ?? null,
        x: worldX,
        z: worldZ,
        locked,
        disabled,
        person,
        status,
      };
      seats.push(projected);
      seatById.set(projected.seatId, projected);
      if (person) {
        seatByPersonId.set(person.personId, projected);
      }
    }
  }

  const unassignedPeople = people.filter(person => !seatByPersonId.has(person.personId));
  const zones: ZoneOccupancySummary[] = zoneFeatures.map(zone => {
    const entry = zoneMap.get(zone.featureId)!;
    return {
      featureId: entry.featureId,
      name: entry.name,
      totalSeats: entry.total,
      occupiedSeats: entry.occupied,
      availableSeats: entry.available,
      lockedSeats: entry.locked,
      disabledSeats: entry.disabled,
    };
  });

  return {
    seats,
    seatById,
    seatByPersonId,
    zones,
    totals: {
      totalSeats: seats.length,
      occupiedSeats,
      availableSeats,
      lockedSeats,
      disabledSeats,
      unassignedPeopleCount: unassignedPeople.length,
    },
    unassignedPeople,
  };
}

/**
 * 在方案态下按当前本地投影执行快速检索，兼容同名区分提示。
 */
export function searchPlanProjection(projection: SeatingProjection, rawQuery: string, limit = 50): readonly SeatLookupMatch[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];
  const nameCounts = new Map<string, number>();
  for (const seat of projection.seats) {
    if (seat.person) {
      nameCounts.set(seat.person.name, (nameCounts.get(seat.person.name) ?? 0) + 1);
    }
  }

  const results: SeatLookupMatch[] = [];
  for (const seat of projection.seats) {
    const person = seat.person;
    const matched =
      seat.code.toLowerCase().includes(query) ||
      seat.entityName.toLowerCase().includes(query) ||
      (seat.zoneName?.toLowerCase().includes(query) ?? false) ||
      (person ? (
        person.name.toLowerCase().includes(query) ||
        person.externalId.toLowerCase().includes(query) ||
        person.department.toLowerCase().includes(query)
      ) : false);
    if (!matched) continue;
    const sameNameCount = person ? (nameCounts.get(person.name) ?? 1) : 0;
    results.push({
      personId: person?.personId ?? null,
      externalId: person?.externalId ?? null,
      name: person?.name ?? null,
      department: person?.department ?? null,
      title: person?.title ?? null,
      vipLevel: person?.vipLevel ?? null,
      ambiguous: sameNameCount > 1,
      sameNameCount,
      seatId: seat.seatId,
      seatCode: seat.code,
      entityId: seat.entityId,
      entityName: seat.entityName,
      zoneId: seat.zoneId,
      zoneName: seat.zoneName,
      x: seat.x,
      z: seat.z,
    });
    if (results.length >= limit) break;
  }
  return results;
}

/**
 * 计算从最近场馆入口到目标席位的直线导览示意线（仅供现场方向指引，不代表合规净距认证）。
 */
export function nearestEntranceGuide(seat: ProjectedSeat, features: readonly VenueFeature[]): EntranceGuide | null {
  const entrances = features.filter(feature => feature.kind === "ENTRANCE");
  if (!entrances.length) return null;
  let best = entrances[0];
  let bestDist = Math.hypot(seat.x - best.x, seat.z - best.z);
  for (const entrance of entrances.slice(1)) {
    const dist = Math.hypot(seat.x - entrance.x, seat.z - entrance.z);
    if (dist < bestDist) {
      best = entrance;
      bestDist = dist;
    }
  }
  return {
    entranceName: best.name,
    fromX: best.x,
    fromZ: best.z,
    toX: seat.x,
    toZ: seat.z,
    distanceMeters: Number(bestDist.toFixed(1)),
  };
}

/**
 * 客户端交换前置检查；最终锁定与修订并发裁决仍由服务端事务负责。
 */
export function validateSwapCandidate(seatA: ProjectedSeat | undefined, seatB: ProjectedSeat | undefined): string | null {
  if (!seatA || !seatB) return "请选择两个有效席位";
  if (seatA.seatId === seatB.seatId) return "不能与同一席位自身交换";
  if (seatA.disabled || seatB.disabled) return "不可用席位不能参与换座";
  if (seatA.locked || seatB.locked) return "已锁定席位受保护，需先解锁后操作";
  if (!seatA.person && !seatB.person) return "至少一侧须为已分配席位才能发起换座或调位";
  return null;
}

/**
 * 客户端指派前置检查；禁止覆盖已占用或受锁定的席位。
 */
export function validateAssignCandidate(
  targetSeat: ProjectedSeat | undefined,
  person: PersonSummary | undefined,
  currentPersonSeat: ProjectedSeat | undefined,
): string | null {
  if (!targetSeat || !person) return "请选择有效席位与参会人员";
  if (targetSeat.disabled) return "该席位已标记不可用";
  if (targetSeat.locked) return "该席位已锁定";
  if (targetSeat.person) return "该席位已占用，请先移出或改用换座";
  if (currentPersonSeat?.locked) return `${person.name} 当前所在席位已锁定，不可直接调离`;
  return null;
}
