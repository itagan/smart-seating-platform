import type { VenueEntity } from "./venue-draft-api";
import { footprintBounds, type RoomBounds } from "./venue-footprint";
import { buildEntitySpatialGrid, queryEntityAxisWindow, type EntitySpatialGrid } from "./venue-spatial-index";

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

type AxisTarget = Readonly<{
  value: number;
  kind: AlignmentGuideLine["kind"];
  label: string;
  minSpan: number;
  maxSpan: number;
}>;

type AxisResolution = Readonly<{
  delta: number;
  guide?: AlignmentGuideLine;
}>;

const roundMm = (value: number) => Math.round(value * 1000) / 1000;

/**
 * 在单一坐标轴（X 或 Z）上寻找最优对齐目标及参考线。
 *
 * - 当开启磁吸（snapEnabled）时：优先吸附到距离最近的会场中线、邻近物体中心或外缘；
 *   若邻近物体未命中则按网格步长（默认 0.5 米）对齐，保证桌距工整。
 * - 当关闭磁吸时：严格保留原始指针偏移，仅在接近对齐目标时绘制参考线。
 */
function resolveAxisAlignment(
  axis: "x" | "z",
  movingAnchors: readonly { value: number; edgeLabel: string }[],
  movingOrthoMin: number,
  movingOrthoMax: number,
  targets: readonly AxisTarget[],
  rawDelta: number,
  snapEnabled: boolean,
  gridStepMeters: number,
  snapTolerance: number,
  displayTolerance: number,
): AxisResolution {
  let bestTarget: { deltaOffset: number; target: AxisTarget; matchLabel: string } | undefined;
  let bestAbs = Infinity;

  for (const anchor of movingAnchors) {
    const movedAnchor = anchor.value + rawDelta;
    for (const target of targets) {
      const diff = target.value - movedAnchor;
      const absDiff = Math.abs(diff);
      if (absDiff < bestAbs) {
        bestAbs = absDiff;
        bestTarget = {
          deltaOffset: diff,
          target,
          matchLabel: target.kind === "room-center" ? target.label : `${anchor.edgeLabel}${target.label}`,
        };
      }
    }
  }

  let appliedDelta = rawDelta;
  if (snapEnabled) {
    if (bestTarget && bestAbs <= snapTolerance) {
      appliedDelta = roundMm(rawDelta + bestTarget.deltaOffset);
    } else if (gridStepMeters > 0) {
      const center = movingAnchors[0]!.value;
      const snappedCenter = Math.round((center + rawDelta) / gridStepMeters) * gridStepMeters;
      if (Math.abs(snappedCenter - (center + rawDelta)) <= snapTolerance * 0.7) {
        appliedDelta = roundMm(snappedCenter - center);
      }
    }
  }

  const effectiveTolerance = snapEnabled ? Math.min(displayTolerance, 0.08) : displayTolerance;
  let activeGuide: AlignmentGuideLine | undefined;
  let closestRemaining = Infinity;

  for (const anchor of movingAnchors) {
    const finalAnchor = anchor.value + appliedDelta;
    for (const target of targets) {
      const remaining = Math.abs(target.value - finalAnchor);
      if (remaining <= effectiveTolerance && remaining < closestRemaining) {
        closestRemaining = remaining;
        activeGuide = {
          axis,
          position: roundMm(target.value),
          from: roundMm(Math.min(movingOrthoMin, target.minSpan)),
          to: roundMm(Math.max(movingOrthoMax, target.maxSpan)),
          kind: target.kind,
          label: target.kind === "room-center" ? target.label : `${anchor.edgeLabel}${target.label}`,
        };
      }
    }
  }

  return { delta: appliedDelta, guide: activeGuide };
}

function collectAxisTargets(
  axis: "x" | "z",
  roomSpan: number,
  orthoRoomSpan: number,
  stationary: readonly { bounds: RoomBounds; entity: VenueEntity }[],
): AxisTarget[] {
  const targets: AxisTarget[] = [
    {
      value: roomSpan / 2,
      kind: "room-center",
      label: axis === "x" ? "水平居中" : "进深居中",
      minSpan: 0,
      maxSpan: orthoRoomSpan,
    },
  ];
  for (const item of stationary) {
    const minOrtho = axis === "x" ? item.bounds.minZ : item.bounds.minX;
    const maxOrtho = axis === "x" ? item.bounds.maxZ : item.bounds.maxX;
    const minAxis = axis === "x" ? item.bounds.minX : item.bounds.minZ;
    const maxAxis = axis === "x" ? item.bounds.maxX : item.bounds.maxZ;
    const centerAxis = axis === "x" ? item.entity.x : item.entity.z;
    targets.push(
      { value: centerAxis, kind: "entity-center", label: "中心对齐", minSpan: minOrtho, maxSpan: maxOrtho },
      { value: minAxis, kind: "entity-edge", label: "齐边", minSpan: minOrtho, maxSpan: maxOrtho },
      { value: maxAxis, kind: "entity-edge", label: "齐边", minSpan: minOrtho, maxSpan: maxOrtho },
    );
  }
  return targets;
}

/**
 * 为 2D 拖拽（移动或 Alt 复制）计算可选磁吸偏移与动态辅助参考线。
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
  const gridStep = params.gridStepMeters ?? 0.5;
  const snapTol = params.snapToleranceMeters ?? 0.25;
  const guideTol = params.guideToleranceMeters ?? 0.12;
  const searchMargin = snapTol * 2 + guideTol + 0.05;

  const grid = params.entityGrid ?? buildEntitySpatialGrid(params.stationaryEntities ?? []);

  const xAnchors = [
    { value: params.movingCenter.x, edgeLabel: "中线" },
    { value: params.movingBounds.minX, edgeLabel: "左" },
    { value: params.movingBounds.maxX, edgeLabel: "右" },
  ];
  const zAnchors = [
    { value: params.movingCenter.z, edgeLabel: "中轴" },
    { value: params.movingBounds.minZ, edgeLabel: "前" },
    { value: params.movingBounds.maxZ, edgeLabel: "后" },
  ];

  const xWindowMin = Math.min(params.movingCenter.x, params.movingBounds.minX) + params.rawDx - searchMargin;
  const xWindowMax = Math.max(params.movingCenter.x, params.movingBounds.maxX) + params.rawDx + searchMargin;
  const zWindowMin = Math.min(params.movingCenter.z, params.movingBounds.minZ) + params.rawDz - searchMargin;
  const zWindowMax = Math.max(params.movingCenter.z, params.movingBounds.maxZ) + params.rawDz + searchMargin;

  const xStationary = queryEntityAxisWindow(grid, "x", xWindowMin, xWindowMax, params.excludeIds);
  const zStationary = queryEntityAxisWindow(grid, "z", zWindowMin, zWindowMax, params.excludeIds);

  const xTargets = collectAxisTargets("x", params.roomWidth, params.roomDepth, xStationary);
  const zTargets = collectAxisTargets("z", params.roomDepth, params.roomWidth, zStationary);

  const resolvedX = resolveAxisAlignment(
    "x",
    xAnchors,
    params.movingBounds.minZ + params.rawDz,
    params.movingBounds.maxZ + params.rawDz,
    xTargets,
    params.rawDx,
    params.snapEnabled,
    gridStep,
    snapTol,
    guideTol,
  );
  const resolvedZ = resolveAxisAlignment(
    "z",
    zAnchors,
    params.movingBounds.minX + resolvedX.delta,
    params.movingBounds.maxX + resolvedX.delta,
    zTargets,
    params.rawDz,
    params.snapEnabled,
    gridStep,
    snapTol,
    guideTol,
  );

  const guides: AlignmentGuideLine[] = [];
  if (resolvedX.guide) guides.push(resolvedX.guide);
  if (resolvedZ.guide) guides.push(resolvedZ.guide);

  return { dx: resolvedX.delta, dz: resolvedZ.delta, guides };
}

/**
 * 为 2D 悬停/单击放置或指针副本落点计算可选磁吸坐标与参考线，复用同一对齐引擎。
 */
export function computePointSnapAndGuides(params: {
  roomWidth: number;
  roomDepth: number;
  footprint: Pick<VenueEntity, "width" | "depth"> & { slots?: readonly { x: number; z: number }[] };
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
