import {
  snapBoxTranslation,
  type AlignmentGuide,
} from "@itagan/venue-engine/geometry";
import type { VenueEntity } from "./venue-draft-api";
import { footprintBounds, type RoomBounds } from "./venue-footprint";
import {
  buildEntitySpatialGrid,
  type EntitySpatialGrid,
} from "./venue-spatial-index";

/**
 * 2D 搭建辅助对齐参考线（仅用于画布视觉引导，不写入草稿或修订）。
 */
export type AlignmentGuideLine = Readonly<{
  axis: "x" | "z";
  /** 世界坐标上的对齐位置（米）。 */
  position: number;
  /** 沿正交轴线段的起止坐标（米），覆盖目标物体与被移动物体范围。 */
  from: number;
  to: number;
  kind: "room-center" | "entity-center" | "entity-edge";
  label: string;
}>;

export type DragSnapResult = Readonly<{
  dx: number;
  dz: number;
  guides: readonly AlignmentGuideLine[];
}>;

export type PointSnapResult = Readonly<{
  x: number;
  z: number;
  guides: readonly AlignmentGuideLine[];
}>;

const roundMm = (value: number) => Math.round(value * 1000) / 1000;

function movingEdgeLabel(
  axis: "x" | "z",
  edge?: "min" | "center" | "max",
): string {
  if (axis === "x") {
    if (edge === "min") return "左";
    if (edge === "max") return "右";
    return "中线";
  }
  if (edge === "min") return "前";
  if (edge === "max") return "后";
  return "中轴";
}

function targetEdgeLabel(
  axis: "x" | "z",
  edge?: "min" | "center" | "max",
  name = "",
): string {
  if (axis === "x") {
    if (edge === "min") return `齐${name}左缘`;
    if (edge === "max") return `齐${name}右缘`;
    return `对齐${name}中线`;
  }
  if (edge === "min") return `齐${name}前缘`;
  if (edge === "max") return `齐${name}后缘`;
  return `对齐${name}中轴`;
}

function toGuideLine(
  guide: AlignmentGuide,
  names: ReadonlyMap<string, string>,
): AlignmentGuideLine {
  const axis: "x" | "z" = guide.axis === "x" ? "x" : "z";
  if (guide.kind === "bounds-center") {
    return {
      axis,
      position: guide.position,
      from: guide.from,
      to: guide.to,
      kind: "room-center",
      label: axis === "x" ? "会场中线" : "会场横中线",
    };
  }
  const name = guide.targetId ? (names.get(guide.targetId) ?? "") : "";
  return {
    axis,
    position: guide.position,
    from: guide.from,
    to: guide.to,
    kind: guide.kind === "target-center" ? "entity-center" : "entity-edge",
    label:
      movingEdgeLabel(axis, guide.movingEdge) +
      targetEdgeLabel(axis, guide.targetEdge, name),
  };
}

/**
 * 为 2D 拖拽移动计算可选磁吸偏移与辅助对齐参考线。
 * 底层对齐与空间索引委托 `@itagan/venue-engine/geometry` 的 `snapBoxTranslation`。
 */
export function computeDragSnapAndGuides(params: {
  roomWidth: number;
  roomDepth: number;
  movingBounds: RoomBounds;
  movingCenter: { x: number; z: number };
  rawDx: number;
  rawDz: number;
  stationaryEntities?: readonly VenueEntity[];
  entityGrid?: EntitySpatialGrid;
  excludeIds?: ReadonlySet<string>;
  snapEnabled: boolean;
  gridStepMeters?: number;
  snapToleranceMeters?: number;
  guideToleranceMeters?: number;
}): DragSnapResult {
  const grid =
    params.entityGrid ?? buildEntitySpatialGrid(params.stationaryEntities ?? []);
  const names = new Map(
    grid.entries.map((entry) => [entry.entity.entityId, entry.entity.name]),
  );
  const res = snapBoxTranslation(
    {
      minX: params.movingBounds.minX,
      maxX: params.movingBounds.maxX,
      minY: params.movingBounds.minZ,
      maxY: params.movingBounds.maxZ,
    },
    params.rawDx,
    params.rawDz,
    grid.alignment,
    {
      snap: params.snapEnabled,
      gridStep: params.gridStepMeters ?? 0.5,
      snapTolerance: params.snapToleranceMeters ?? 0.25,
      displayTolerance: params.guideToleranceMeters ?? 0.12,
      bounds: {
        minX: 0,
        maxX: params.roomWidth,
        minY: 0,
        maxY: params.roomDepth,
      },
      excludeIds: params.excludeIds,
    },
  );
  return {
    dx: res.dx,
    dz: res.dy,
    guides: res.guides.map((g) => toGuideLine(g, names)),
  };
}

/**
 * 为 2D 悬停/单击放置或指针副本落点计算可选磁吸坐标与参考线，复用同一对齐引擎。
 */
export function computePointSnapAndGuides(params: {
  roomWidth: number;
  roomDepth: number;
  footprint: Pick<VenueEntity, "width" | "depth"> & {
    slots?: readonly { x: number; z: number }[];
  };
  rawX: number;
  rawZ: number;
  rotationY?: number;
  stationaryEntities?: readonly VenueEntity[];
  entityGrid?: EntitySpatialGrid;
  excludeIds?: ReadonlySet<string>;
  snapEnabled: boolean;
  gridStepMeters?: number;
}): PointSnapResult {
  const movingBounds = footprintBounds(
    params.footprint,
    params.footprint.slots ?? [],
    params.rawX,
    params.rawZ,
    params.rotationY ?? 0,
  );
  const result = computeDragSnapAndGuides({
    roomWidth: params.roomWidth,
    roomDepth: params.roomDepth,
    movingBounds,
    movingCenter: { x: params.rawX, z: params.rawZ },
    rawDx: 0,
    rawDz: 0,
    stationaryEntities: params.stationaryEntities,
    entityGrid: params.entityGrid,
    excludeIds: params.excludeIds,
    snapEnabled: params.snapEnabled,
    gridStepMeters: params.gridStepMeters,
  });
  return {
    x: roundMm(params.rawX + result.dx),
    z: roundMm(params.rawZ + result.dz),
    guides: result.guides,
  };
}
