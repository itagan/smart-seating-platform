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

export type LegendFilter = "available" | "occupied" | "vip" | "locked" | "disabled" | null;

export type LegendCounts = Readonly<{
  available: number;
  occupied: number;
  vip: number;
  locked: number;
  disabled: number;
}>;

export type SeatSpatialGrid = Readonly<{
  cellSize: number;
  buckets: ReadonlyMap<string, readonly ProjectedSeat[]>;
}>;

export function isVipPerson(vipLevel?: string | null): boolean {
  return Boolean(vipLevel && vipLevel !== "NORMAL" && vipLevel !== "STANDARD");
}

export function seatMatchesLegendFilter(seat: ProjectedSeat, filter: LegendFilter): boolean {
  if (!filter) return true;
  if (filter === "disabled") return seat.disabled;
  if (filter === "locked") return !seat.disabled && seat.locked;
  if (filter === "vip") return !seat.disabled && isVipPerson(seat.person?.vipLevel);
  if (filter === "occupied") return !seat.disabled && !seat.locked && Boolean(seat.person) && !isVipPerson(seat.person?.vipLevel);
  return !seat.disabled && !seat.locked && !seat.person;
}

export function computeLegendCounts(seats: readonly ProjectedSeat[]): LegendCounts {
  let available = 0;
  let occupied = 0;
  let vip = 0;
  let locked = 0;
  let disabled = 0;
  // 按互斥优先级归类（停用 > 锁定 > VIP > 普通已排 > 空座），确保分项之和严格等于总席数。
  for (const seat of seats) {
    if (seat.disabled) {
      disabled += 1;
    } else if (seat.locked) {
      locked += 1;
    } else if (seat.person && isVipPerson(seat.person.vipLevel)) {
      vip += 1;
    } else if (seat.person) {
      occupied += 1;
    } else {
      available += 1;
    }
  }
  return { available, occupied, vip, locked, disabled };
}

/**
 * 构建二维空间网格索引，保证万席场景下单次点击/点选检索保持常数复杂度。
 */
export function buildSeatSpatialGrid(seats: readonly ProjectedSeat[], cellSize = 4): SeatSpatialGrid {
  const buckets = new Map<string, ProjectedSeat[]>();
  for (const seat of seats) {
    const gx = Math.floor(seat.x / cellSize);
    const gz = Math.floor(seat.z / cellSize);
    const key = `${gx}:${gz}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(seat);
  }
  return { cellSize, buckets };
}

export function pickNearestSeatFromGrid(
  grid: SeatSpatialGrid,
  worldX: number,
  worldZ: number,
  maxDistanceMeters: number,
): ProjectedSeat | null {
  const range = Math.max(1, Math.ceil(maxDistanceMeters / grid.cellSize));
  const cx = Math.floor(worldX / grid.cellSize);
  const cz = Math.floor(worldZ / grid.cellSize);
  let best: ProjectedSeat | null = null;
  let bestDist = maxDistanceMeters;
  for (let dx = -range; dx <= range; dx++) {
    for (let dz = -range; dz <= range; dz++) {
      const bucket = grid.buckets.get(`${cx + dx}:${cz + dz}`);
      if (!bucket) continue;
      for (const seat of bucket) {
        const dist = Math.hypot(seat.x - worldX, seat.z - worldZ);
        if (dist <= bestDist) {
          best = seat;
          bestDist = dist;
        }
      }
    }
  }
  return best;
}

/**
 * 发现普通参会人的同行伙伴（同桌/同组优先，其次同分区同部门同事），用于在图上高亮并支持点击对照。
 */
export function findPeerSeats(
  projection: SeatingProjection,
  targetSeat: ProjectedSeat | null,
  maxCount = 6,
): readonly ProjectedSeat[] {
  if (!targetSeat || !targetSeat.person) return [];
  const dept = targetSeat.person.department?.trim();
  const sameUnit: ProjectedSeat[] = [];
  const sameDeptZone: ProjectedSeat[] = [];
  for (const seat of projection.seats) {
    if (seat.seatId === targetSeat.seatId || !seat.person || seat.disabled) continue;
    const peerDept = seat.person.department?.trim();
    if (seat.entityId === targetSeat.entityId && (!dept || peerDept === dept)) {
      sameUnit.push(seat);
    } else if (dept && peerDept === dept && (!targetSeat.zoneId || seat.zoneId === targetSeat.zoneId)) {
      sameDeptZone.push(seat);
    }
  }
  return [...sameUnit, ...sameDeptZone].slice(0, maxCount);
}

export function stageDistanceMeters(seat: ProjectedSeat, document: VenueSceneDocument): number | null {
  const stage =
    document.entities.find(entity => entity.kind === "STAGE") ??
    document.entities.find(entity => entity.kind === "SCREEN");
  if (!stage) return null;
  return Math.round(Math.hypot(seat.x - stage.x, seat.z - stage.z));
}

export function formatSeatRoute(seat: ProjectedSeat, guide: EntranceGuide | null): string {
  const parts: string[] = [];
  if (guide) parts.push(guide.entranceName);
  if (seat.zoneName) parts.push(seat.zoneName);
  parts.push(`${seat.entityName} · ${seat.code}`);
  return parts.join(" → ");
}

export function walkMinutesEstimate(distanceMeters: number): number {
  return Math.max(1, Math.ceil(distanceMeters / 70));
}

export function parseDeepLinkHash(hash: string): { eventId?: string; seatId?: string; ticket?: string } {
  const cleaned = hash.replace(/^#/, "").trim();
  if (!cleaned) return {};
  if (cleaned.startsWith("T") || !cleaned.includes("=")) {
    return { ticket: decodeURIComponent(cleaned) };
  }
  const params = new URLSearchParams(cleaned);
  return {
    eventId: params.get("event") ?? undefined,
    seatId: params.get("seat") ?? undefined,
    ticket: params.get("ticket") ?? undefined,
  };
}

/** 自适应米制网格步长，避免大型场馆缩放时屏幕网格过密产生摩尔纹。 */
import { inside as sdkInside } from '@itagan/venue-engine/geometry';
export { gridStep } from '@itagan/venue-engine/geometry';
import { pointInVenueFeature } from '../../../shared/spatial-feature-projection';

/** 按会场跨度计算允许的最大缩放倍数（8×–48×），保障万席场馆可从全场直达单席。 */
export function maxZoomForRoom(width: number, depth: number): number {
  const span = Math.max(width, depth);
  if (span <= 30) return 8;
  return Math.min(48, Math.max(8, Math.ceil(span / 4)));
}

/**
 * 判断点 (x, z) 是否落入分区范围内（支持 REQ-020 多边形轮廓精确判定与旧矩形回退）。
 */
function pointInFeature(x: number, z: number, feature: VenueFeature): boolean {
  return pointInVenueFeature(x, z, feature, sdkInside, 1e-6);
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
      // 与桌面端保持一致：锚点/桌台锁仅作未显式覆盖时的默认态，seatState.locked=false 必须生效。
      const locked = Boolean((seatState ? seatState.locked : (entity.locked || anchor.locked)) || assignment?.locked);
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
      else if (!locked) availableSeats += 1;
      if (locked) lockedSeats += 1;

      if (zone) {
        const entry = zoneMap.get(zone.featureId)!;
        entry.total += 1;
        if (disabled) entry.disabled += 1;
        else if (person) entry.occupied += 1;
        else if (!locked) entry.available += 1;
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
export function nearestEntranceGuide(
  seat: ProjectedSeat,
  features: readonly VenueFeature[],
  entities: readonly VenueEntity[] = [],
): EntranceGuide | null {
  const entrances = features.filter(feature => feature.kind === "ENTRANCE");
  const candidates: readonly { name: string; x: number; z: number }[] = entrances.length
    ? entrances
    : entities.filter(entity => entity.kind === "RECEPTION_DESK");
  if (!candidates.length) return null;
  let best = candidates[0];
  let bestDist = Math.hypot(seat.x - best.x, seat.z - best.z);
  for (const candidate of candidates.slice(1)) {
    const dist = Math.hypot(seat.x - candidate.x, seat.z - candidate.z);
    if (dist < bestDist) {
      best = candidate;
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

/**
 * 计算席位在 3D 看台渲染中的离地抬升高度（米）。
 *
 * - 小规模圆桌宴会厅或距离舞台近的核心平面区保持 0 米平铺；
 * - 中心四面台大型场馆按距舞台中心径向抬升形成环绕看台坡度；
 * - 前置舞台大厅（纵深排布）按行距从前向后阶梯爬坡，便于 3D 舞台视角无遮挡观察。
 */
export function computeSeatElevationMeters(
  seat: ProjectedSeat,
  document: VenueSceneDocument,
): number {
  const stage =
    document.entities.find(entity => entity.kind === "STAGE") ??
    document.entities.find(entity => entity.kind === "SCREEN");
  if (!stage) return 0;

  if (seat.entityKind === "ROUND_TABLE") {
    return 0;
  }

  const centerX = document.room.width / 2;
  const centerZ = document.room.depth / 2;
  const centralStage =
    Math.abs(stage.x - centerX) <= document.room.width * 0.18 &&
    Math.abs(stage.z - centerZ) <= document.room.depth * 0.18;

  if (centralStage) {
    const radialDist = Math.hypot(seat.x - stage.x, seat.z - stage.z);
    if (radialDist <= 10) return 0;
    return Number(Math.min(8.5, (radialDist - 10) * 0.14).toFixed(2));
  }

  const rowDist = Math.abs(seat.z - stage.z);
  if (rowDist <= 8) return 0;
  return Number(Math.min(5.2, (rowDist - 8) * 0.08).toFixed(2));
}

/**
 * 在切换不同规模示范活动时选择可预测的代表性参会人席位：
 * 优先匹配指定姓名（例如跨馆一致体验“张伟”），其次选择第 3 个可用 VIP 席位，
 * 最后回退至首个已排可用席位，避免切换活动时随机跳变造成视角迷失。
 */
export function selectRepresentativeAttendeeSeat(
  projection: SeatingProjection,
  preferredName?: string | null,
): ProjectedSeat | null {
  const trimmed = preferredName?.trim();
  if (trimmed) {
    const samePersonSeat = projection.seats.find(
      seat => !seat.disabled && seat.person?.name === trimmed,
    );
    if (samePersonSeat) return samePersonSeat;
  }

  const vipSeats = projection.seats.filter(
    seat => !seat.disabled && seat.person && isVipPerson(seat.person.vipLevel),
  );
  if (vipSeats.length >= 3) return vipSeats[2];
  if (vipSeats.length > 0) return vipSeats[0];

  return projection.seats.find(seat => !seat.disabled && Boolean(seat.person)) ?? null;
}

export type TableSeatSummary = Readonly<{
  entityId: string;
  entityName: string;
  totalSeats: number;
  occupiedSeats: number;
  availableSeats: number;
  lockedSeats: number;
  disabledSeats: number;
  clearableSeats: number;
}>;

/**
 * 汇总指定桌组当前的席位状态，供 H5 席位卡片展示整桌概览与批量锁定判断。
 */
export function summarizeTableSeats(projection: SeatingProjection, entityId: string): TableSeatSummary | null {
  const tableSeats = projection.seats.filter(seat => seat.entityId === entityId);
  if (!tableSeats.length) return null;
  let occupiedSeats = 0;
  let availableSeats = 0;
  let lockedSeats = 0;
  let disabledSeats = 0;
  let clearableSeats = 0;
  for (const seat of tableSeats) {
    if (seat.disabled) {
      disabledSeats += 1;
    } else if (seat.locked) {
      lockedSeats += 1;
      if (seat.person) occupiedSeats += 1;
    } else if (seat.person) {
      occupiedSeats += 1;
      clearableSeats += 1;
    } else {
      availableSeats += 1;
    }
  }
  return {
    entityId,
    entityName: tableSeats[0].entityName,
    totalSeats: tableSeats.length,
    occupiedSeats,
    availableSeats,
    lockedSeats,
    disabledSeats,
    clearableSeats,
  };
}

/**
 * 筛选指定桌组中需要切换锁定状态的席位（自动跳过不可用席位与已处于目标态的席位）。
 */
export function findTableLockTargets(
  projection: SeatingProjection,
  entityId: string,
  locked: boolean,
): readonly ProjectedSeat[] {
  return projection.seats.filter(seat => seat.entityId === entityId && !seat.disabled && seat.locked !== locked);
}

/**
 * 点击桌体中心时选取代表席位：优先选中已排席位，其次可用空席，最后回退首个席位。
 */
export function pickRepresentativeTableSeat(
  projection: SeatingProjection,
  entityId: string,
): ProjectedSeat | null {
  const tableSeats = projection.seats.filter(seat => seat.entityId === entityId);
  if (!tableSeats.length) return null;
  return (
    tableSeats.find(seat => !seat.disabled && Boolean(seat.person)) ??
    tableSeats.find(seat => !seat.disabled && !seat.locked) ??
    tableSeats[0]
  );
}
