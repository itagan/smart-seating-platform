import {
  evaluateBoxClearances,
  type BoxClearanceTarget,
} from "@itagan/venue-engine/space";
import type { FeatureKind, VenueFeature } from "./venue-features";
import type { RoomBounds } from "./venue-footprint";

export type ClearanceFeatureKind = Extract<
  FeatureKind,
  "ENTRANCE" | "EMERGENCY_EXIT" | "CHANNEL"
>;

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

export const FEATURE_CLEARANCE_THRESHOLDS: Record<
  ClearanceFeatureKind,
  number
> = {
  EMERGENCY_EXIT: 1.5,
  ENTRANCE: 1.2,
  CHANNEL: 0.6,
};

function isClearanceKind(kind: FeatureKind): kind is ClearanceFeatureKind {
  return (
    kind === "EMERGENCY_EXIT" || kind === "ENTRANCE" || kind === "CHANNEL"
  );
}

const toSpatial = (b: RoomBounds) => ({
  minX: b.minX,
  maxX: b.maxX,
  minY: b.minZ,
  maxY: b.maxZ,
});

/**
 * 计算拖拽或试放物品包围盒与入口、疏散出口、主通道之间的最小净距预警。
 * 底层几何计算委托 `@itagan/venue-engine/space` 的 `evaluateBoxClearances`。
 */
export function evaluateClearanceWarnings(
  movingBoxes: readonly RoomBounds[],
  features: readonly Pick<
    VenueFeature,
    "featureId" | "kind" | "name" | "x" | "z" | "width" | "depth"
  >[],
  room?: { width: number; depth: number },
): ClearanceWarning[] {
  if (!movingBoxes.length || !features.length) return [];
  const byId = new Map<
    string,
    Pick<
      VenueFeature,
      "featureId" | "kind" | "name" | "x" | "z" | "width" | "depth"
    >
  >();
  const targets: BoxClearanceTarget[] = [];
  for (const feature of features) {
    if (!isClearanceKind(feature.kind)) continue;
    byId.set(feature.featureId, feature);
    targets.push({
      id: feature.featureId,
      threshold: FEATURE_CLEARANCE_THRESHOLDS[feature.kind],
      box: {
        minX: feature.x - feature.width / 2,
        maxX: feature.x + feature.width / 2,
        minY: feature.z - feature.depth / 2,
        maxY: feature.z + feature.depth / 2,
      },
    });
  }
  const results = evaluateBoxClearances(
    movingBoxes.map(toSpatial),
    targets,
    room
      ? { minX: 0, maxX: room.width, minY: 0, maxY: room.depth }
      : undefined,
  );
  return results
    .map((r) => {
      const feature = byId.get(r.id)!;
      const kind = feature.kind as ClearanceFeatureKind;
      const label = r.overlapping
        ? `压占${feature.name}（建议净距 ≥${r.threshold}m）`
        : `距${feature.name} ${r.distance.toFixed(2)}m（建议 ≥${r.threshold}m）`;
      return {
        featureId: r.id,
        kind,
        name: feature.name,
        threshold: r.threshold,
        distance: r.distance,
        label,
        halo: {
          minX: r.halo.minX,
          maxX: r.halo.maxX,
          minZ: r.halo.minY,
          maxZ: r.halo.maxY,
        },
        from: { x: r.from.x, z: r.from.y },
        to: { x: r.to.x, z: r.to.y },
      };
    })
    .sort((a, b) => a.distance - b.distance);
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
 * 底层几何计算委托 `@itagan/venue-engine/space` 的 `evaluateBoxClearances`。
 */
export function evaluateNearestTableClearance(
  movingBoxes: readonly RoomBounds[],
  stationaryTables: readonly {
    entityId: string;
    name: string;
    bounds: RoomBounds;
  }[],
): TableClearanceHint | undefined {
  if (!movingBoxes.length || !stationaryTables.length) return undefined;
  const byId = new Map(stationaryTables.map((t) => [t.entityId, t.name]));
  const results = evaluateBoxClearances(
    movingBoxes.map(toSpatial),
    stationaryTables.map((t) => ({
      id: t.entityId,
      box: toSpatial(t.bounds),
      threshold: 1.5,
    })),
  );
  if (!results.length) return undefined;
  results.sort((a, b) => a.distance - b.distance);
  const best = results[0]!;
  const targetName = byId.get(best.id) ?? "";
  const severity: TableClearanceHint["severity"] =
    best.distance < 1.2 ? "tight" : "service";
  const label = best.overlapping
    ? `与${targetName}贴靠/重叠`
    : best.distance < 1.2
      ? `距${targetName} ${best.distance.toFixed(2)}m（建议 ≥1.2m 通行）`
      : `距${targetName} ${best.distance.toFixed(2)}m（建议 ≥1.5m 服务道）`;
  return {
    targetId: best.id,
    targetName,
    distance: best.distance,
    severity,
    label,
    from: { x: best.from.x, z: best.from.y },
    to: { x: best.to.x, z: best.to.y },
  };
}
