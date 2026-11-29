import type { FeatureKind, VenueFeature } from "./venue-features";
import type { RoomBounds } from "./venue-footprint";

export type ClearanceFeatureKind = Extract<FeatureKind, "ENTRANCE" | "EMERGENCY_EXIT" | "CHANNEL">;

export type ClearanceWarning = {
  featureId: string;
  kind: ClearanceFeatureKind;
  name: string;
  threshold: number;
  distance: number;
  label: string;
  halo: RoomBounds;
  from: { x: number; z: number };
  to: { x: number; z: number };
};

export const FEATURE_CLEARANCE_THRESHOLDS: Record<ClearanceFeatureKind, number> = {
  EMERGENCY_EXIT: 1.5,
  ENTRANCE: 1.2,
  CHANNEL: 0.6,
};

function isClearanceKind(kind: FeatureKind): kind is ClearanceFeatureKind {
  return kind === "EMERGENCY_EXIT" || kind === "ENTRANCE" || kind === "CHANNEL";
}

function closestPointPair(a: RoomBounds, b: RoomBounds) {
  const ax = a.maxX < b.minX ? a.maxX : a.minX > b.maxX ? a.minX : (Math.max(a.minX, b.minX) + Math.min(a.maxX, b.maxX)) / 2;
  const az = a.maxZ < b.minZ ? a.maxZ : a.minZ > b.maxZ ? a.minZ : (Math.max(a.minZ, b.minZ) + Math.min(a.maxZ, b.maxZ)) / 2;
  const bx = Math.min(Math.max(ax, b.minX), b.maxX);
  const bz = Math.min(Math.max(az, b.minZ), b.maxZ);
  return {
    from: { x: ax, z: az },
    to: { x: bx, z: bz },
    distance: Math.hypot(ax - bx, az - bz),
  };
}

/**
 * 计算拖拽或试放物品包围盒与入口、疏散出口、主通道之间的最小净距预警。
 * 纯函数只做只读几何提示，不阻断合法提交，也不写入任何草稿状态。
 */
export function evaluateClearanceWarnings(
  movingBoxes: readonly RoomBounds[],
  features: readonly Pick<VenueFeature, "featureId" | "kind" | "name" | "x" | "z" | "width" | "depth">[],
  room?: { width: number; depth: number },
): ClearanceWarning[] {
  if (!movingBoxes.length || !features.length) return [];
  const warnings: ClearanceWarning[] = [];
  for (const feature of features) {
    if (!isClearanceKind(feature.kind)) continue;
    const threshold = FEATURE_CLEARANCE_THRESHOLDS[feature.kind];
    const fBox: RoomBounds = {
      minX: feature.x - feature.width / 2,
      maxX: feature.x + feature.width / 2,
      minZ: feature.z - feature.depth / 2,
      maxZ: feature.z + feature.depth / 2,
    };
    let best: ReturnType<typeof closestPointPair> | undefined;
    for (const box of movingBoxes) {
      const pair = closestPointPair(box, fBox);
      if (!best || pair.distance < best.distance) best = pair;
    }
    if (!best || best.distance >= threshold - 1e-6) continue;
    const label = best.distance <= 0.01
      ? `压占${feature.name}（建议净距 ≥${threshold}m）`
      : `距${feature.name} ${best.distance.toFixed(2)}m（建议 ≥${threshold}m）`;
    const halo: RoomBounds = {
      minX: room ? Math.max(0, fBox.minX - threshold) : fBox.minX - threshold,
      maxX: room ? Math.min(room.width, fBox.maxX + threshold) : fBox.maxX + threshold,
      minZ: room ? Math.max(0, fBox.minZ - threshold) : fBox.minZ - threshold,
      maxZ: room ? Math.min(room.depth, fBox.maxZ + threshold) : fBox.maxZ + threshold,
    };
    warnings.push({
      featureId: feature.featureId,
      kind: feature.kind,
      name: feature.name,
      threshold,
      distance: Number(best.distance.toFixed(2)),
      label,
      halo,
      from: best.from,
      to: best.to,
    });
  }
  return warnings.sort((a, b) => a.distance - b.distance);
}

export type TableClearanceHint = {
  targetId: string;
  targetName: string;
  distance: number;
  severity: "tight" | "service";
  label: string;
  from: { x: number; z: number };
  to: { x: number; z: number };
};

/**
 * 计算拖拽/试放桌组与最近静止桌组之间的净距提示（1.2m 通行净距 / 1.5m 宴会服务通道）。
 * 仅作只读视觉标尺提示，不阻断合法提交。
 */
export function evaluateNearestTableClearance(
  movingBoxes: readonly RoomBounds[],
  stationaryTables: readonly { entityId: string; name: string; bounds: RoomBounds }[],
): TableClearanceHint | undefined {
  if (!movingBoxes.length || !stationaryTables.length) return undefined;
  let best: { targetId: string; targetName: string; pair: ReturnType<typeof closestPointPair> } | undefined;
  for (const table of stationaryTables) {
    for (const box of movingBoxes) {
      const pair = closestPointPair(box, table.bounds);
      if (!best || pair.distance < best.pair.distance) {
        best = { targetId: table.entityId, targetName: table.name, pair };
      }
    }
  }
  if (!best || best.pair.distance >= 1.5 - 1e-6) return undefined;
  const dist = Number(best.pair.distance.toFixed(2));
  const severity: TableClearanceHint["severity"] = dist < 1.2 ? "tight" : "service";
  const label = dist <= 0.01
    ? `与${best.targetName}贴靠/重叠`
    : dist < 1.2
      ? `距${best.targetName} ${dist.toFixed(2)}m（建议 ≥1.2m 通行）`
      : `距${best.targetName} ${dist.toFixed(2)}m（建议 ≥1.5m 服务道）`;
  return {
    targetId: best.targetId,
    targetName: best.targetName,
    distance: dist,
    severity,
    label,
    from: best.pair.from,
    to: best.pair.to,
  };
}
