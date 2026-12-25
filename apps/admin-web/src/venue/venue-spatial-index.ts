import {
  createAlignmentIndex,
  type AlignmentIndex,
} from "@itagan/venue-engine/geometry";
import type { VenueEntity } from "./venue-draft-api";
import { footprintBounds, type RoomBounds } from "./venue-footprint";

/**
 * 2D 空间网格中缓存的确认实体记录，复用包围盒与坐标范围以避免高频拖拽每帧重复计算占地。
 */
export type EntitySpatialEntry = Readonly<{
  index: number;
  entity: VenueEntity;
  bounds: RoomBounds;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}>;

/**
 * 轻量 2D 网格与单轴对齐索引，完全委托 `@itagan/venue-engine/geometry` 的 `createAlignmentIndex`。
 */
export type EntitySpatialGrid = Readonly<{
  cellSize: number;
  entries: readonly EntitySpatialEntry[];
  alignment: AlignmentIndex<EntitySpatialEntry>;
}>;

const DEFAULT_CELL_SIZE = 8;

/**
 * 为已确认或静态实体列表构建 2D 空间索引。
 * 不改动实体身份与几何，纯粹用于加速点选与对齐扫描。
 */
export function buildEntitySpatialGrid(
  entities: readonly VenueEntity[],
  cellSize = DEFAULT_CELL_SIZE,
): EntitySpatialGrid {
  const safeCell =
    Number.isFinite(cellSize) && cellSize > 0 ? cellSize : DEFAULT_CELL_SIZE;
  const entries: EntitySpatialEntry[] = [];
  const indexed = entities.map((entity, index) => {
    const bounds = footprintBounds(
      entity,
      entity.anchors,
      entity.x,
      entity.z,
      entity.rotationY,
    );
    const minX = Math.min(bounds.minX, entity.x);
    const maxX = Math.max(bounds.maxX, entity.x);
    const minZ = Math.min(bounds.minZ, entity.z);
    const maxZ = Math.max(bounds.maxZ, entity.z);
    const entry: EntitySpatialEntry = {
      index,
      entity,
      bounds,
      minX,
      maxX,
      minZ,
      maxZ,
    };
    entries.push(entry);
    return {
      id: entity.entityId,
      bounds: { minX, minY: minZ, maxX, maxY: maxZ },
      value: entry,
    };
  });
  return {
    cellSize: safeCell,
    entries,
    alignment: createAlignmentIndex(indexed, safeCell),
  };
}

/**
 * 查询与给定二维包围盒相交的候选实体。
 */
export function queryEntitySpatialGrid(
  grid: EntitySpatialGrid,
  area: RoomBounds,
  excludeIds?: ReadonlySet<string>,
): EntitySpatialEntry[] {
  const hits = grid.alignment.queryRect({
    minX: area.minX,
    minY: area.minZ,
    maxX: area.maxX,
    maxY: area.maxZ,
  });
  return excludeIds?.size
    ? hits.filter((entry) => !excludeIds.has(entry.entity.entityId))
    : hits;
}

/**
 * 查询与单轴窗口（X 或 Z）在容差内可能产生居中或齐边匹配的静止实体。
 */
export function queryEntityAxisWindow(
  grid: EntitySpatialGrid,
  axis: "x" | "z",
  min: number,
  max: number,
  excludeIds?: ReadonlySet<string>,
): EntitySpatialEntry[] {
  const hits = grid.alignment.queryAxisWindow(
    axis === "x" ? "x" : "y",
    min,
    max,
  );
  const out: EntitySpatialEntry[] = [];
  for (const item of hits) {
    if (excludeIds?.has(item.id)) continue;
    out.push(item.value);
  }
  return out;
}
