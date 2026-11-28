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
 * 轻量 2D 网格索引，仅在已确认草稿实体集合变化时重建。
 * 同时维护二维网格桶（点选命中）与 X/Z 单轴带状桶（磁吸与辅助参考线）。
 */
export type EntitySpatialGrid = Readonly<{
  cellSize: number;
  entries: readonly EntitySpatialEntry[];
  cells: ReadonlyMap<string, readonly EntitySpatialEntry[]>;
  xBuckets: ReadonlyMap<number, readonly EntitySpatialEntry[]>;
  zBuckets: ReadonlyMap<number, readonly EntitySpatialEntry[]>;
}>;

const DEFAULT_CELL_SIZE = 8;

function bucketRange(min: number, max: number, cellSize: number): [number, number] {
  return [Math.floor(min / cellSize), Math.floor(max / cellSize)];
}

function appendBucket<K>(map: Map<K, EntitySpatialEntry[]>, key: K, entry: EntitySpatialEntry) {
  const bucket = map.get(key);
  if (bucket) bucket.push(entry);
  else map.set(key, [entry]);
}

/**
 * 为已确认或静态实体列表构建 2D 空间索引。
 * 不改动实体身份与几何，纯粹用于加速点选与对齐扫描。
 */
export function buildEntitySpatialGrid(
  entities: readonly VenueEntity[],
  cellSize = DEFAULT_CELL_SIZE,
): EntitySpatialGrid {
  const safeCell = Number.isFinite(cellSize) && cellSize > 0 ? cellSize : DEFAULT_CELL_SIZE;
  const entries: EntitySpatialEntry[] = [];
  const cells = new Map<string, EntitySpatialEntry[]>();
  const xBuckets = new Map<number, EntitySpatialEntry[]>();
  const zBuckets = new Map<number, EntitySpatialEntry[]>();

  for (let i = 0; i < entities.length; i++) {
    const entity = entities[i]!;
    const bounds = footprintBounds(entity, entity.anchors, entity.x, entity.z, entity.rotationY);
    const minX = Math.min(bounds.minX, entity.x);
    const maxX = Math.max(bounds.maxX, entity.x);
    const minZ = Math.min(bounds.minZ, entity.z);
    const maxZ = Math.max(bounds.maxZ, entity.z);
    const entry: EntitySpatialEntry = { index: i, entity, bounds, minX, maxX, minZ, maxZ };
    entries.push(entry);

    const [x0, x1] = bucketRange(minX, maxX, safeCell);
    const [z0, z1] = bucketRange(minZ, maxZ, safeCell);
    for (let bx = x0; bx <= x1; bx++) {
      appendBucket(xBuckets, bx, entry);
      for (let bz = z0; bz <= z1; bz++) {
        appendBucket(cells, `${bx}:${bz}`, entry);
      }
    }
    for (let bz = z0; bz <= z1; bz++) {
      appendBucket(zBuckets, bz, entry);
    }
  }

  return { cellSize: safeCell, entries, cells, xBuckets, zBuckets };
}

/**
 * 查询与给定二维包围盒相交的候选实体，利用已记录的包络实现无损过滤。
 */
export function queryEntitySpatialGrid(
  grid: EntitySpatialGrid,
  area: RoomBounds,
  excludeIds?: ReadonlySet<string>,
): EntitySpatialEntry[] {
  const [x0, x1] = bucketRange(area.minX, area.maxX, grid.cellSize);
  const [z0, z1] = bucketRange(area.minZ, area.maxZ, grid.cellSize);
  const seen = new Set<number>();
  const result: EntitySpatialEntry[] = [];

  for (let bx = x0; bx <= x1; bx++) {
    for (let bz = z0; bz <= z1; bz++) {
      const bucket = grid.cells.get(`${bx}:${bz}`);
      if (!bucket) continue;
      for (const entry of bucket) {
        if (seen.has(entry.index)) continue;
        seen.add(entry.index);
        if (excludeIds?.has(entry.entity.entityId)) continue;
        if (entry.maxX < area.minX || entry.minX > area.maxX || entry.maxZ < area.minZ || entry.minZ > area.maxZ) {
          continue;
        }
        result.push(entry);
      }
    }
  }

  return result;
}

/**
 * 查询与单轴窗口（X 或 Z）在容差内可能产生居中或齐边匹配的静止实体，
 * 避免对千桌/万座会场的全部实体逐帧重复投影包围盒。
 */
export function queryEntityAxisWindow(
  grid: EntitySpatialGrid,
  axis: "x" | "z",
  min: number,
  max: number,
  excludeIds?: ReadonlySet<string>,
): EntitySpatialEntry[] {
  const [b0, b1] = bucketRange(min, max, grid.cellSize);
  const buckets = axis === "x" ? grid.xBuckets : grid.zBuckets;
  const seen = new Set<number>();
  const result: EntitySpatialEntry[] = [];

  for (let bucketId = b0; bucketId <= b1; bucketId++) {
    const bucket = buckets.get(bucketId);
    if (!bucket) continue;
    for (const entry of bucket) {
      if (seen.has(entry.index)) continue;
      seen.add(entry.index);
      if (excludeIds?.has(entry.entity.entityId)) continue;
      const entryMin = axis === "x" ? entry.minX : entry.minZ;
      const entryMax = axis === "x" ? entry.maxX : entry.maxZ;
      if (entryMax < min || entryMin > max) continue;
      result.push(entry);
    }
  }

  return result;
}
