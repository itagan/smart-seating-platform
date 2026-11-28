import type { VenueEntity } from './venue-draft-api';
import type { RoomPoint } from './venue-footprint';
import { buildEntitySpatialGrid, queryEntitySpatialGrid, type EntitySpatialGrid } from './venue-spatial-index';

/**
 * 命中只消费确认几何，不扩大占地、不产生身份。
 * 外侧容差为4个CSS像素，随真实投影换算，提供8px最小命中宽。
 */
export const HIT_RADIUS_PX = 4;
/**
 * 按两个坐标轴的越界量计算点到矩形的欧氏距离；内部点返回零。
 */
function rectangleDistance(p: RoomPoint, x: number, z: number, width: number, depth: number) {
  return Math.hypot(Math.max(0, Math.abs(p.x - x) - width / 2), Math.max(0, Math.abs(p.z - z) - depth / 2));
}
/**
 * 计算椭圆外点到轮廓的欧氏距离。
 * 不能用缩放后的圆距离近似，否则长轴端会错误扩大像素容差。
 */
function ellipseDistance(p: RoomPoint, a: number, b: number) {
  /* 利用象限对称性，统一在第一象限求最近点。 */
  const x = Math.abs(p.x), z = Math.abs(p.z), aa = a * a, bb = b * b;
  if (x * x / aa + z * z / bb <= 1) return 0;
  /*
   * 单调方程值为1时，参数对应椭圆上的最近点。
   */
  const equation = (t: number) => (a * x / (t + aa)) ** 2 + (b * z / (t + bb)) ** 2;
  /* 外点参数方程在非负区间单调递减，先扩展上界，再二分求唯一根。 */
  let low = 0, high = Math.max(a * x, b * z, 1);
  while (equation(high) > 1) high *= 2;
  for (let iteration = 0; iteration < 40; iteration++) {
    /*
     * 本轮中点只收缩参数区间，不改动输入几何。
     */
    const middle = (low + high) / 2;
    if (equation(middle) > 1) low = middle; else high = middle;
  }
  /* 将参数还原成椭圆边界上的最近点，保持房间坐标的距离单位。 */
  return Math.hypot(x - aa * x / (high + aa), z - bb * z / (high + bb));
}
/**
 * 先将房间点反转到物品局部坐标，再合并实体轮廓与真实席位圆。
 * U型内腔只接受实际几何命中，不接受邻近轮廓的外扩容差。
 */
export function venueHitDistance(entity: VenueEntity, world: RoomPoint) {
  /*
   * 使用与图形绘制相反的旋转，把房间点还原到局部轮廓；不改变原实体坐标。
   */
  const dx = world.x - entity.x, dz = world.z - entity.z, c = Math.cos(entity.rotationY), s = Math.sin(entity.rotationY);
  /*
   * 局部点与绘制轮廓使用同一米制坐标。
   */
  const p = { x: dx * c - dz * s, z: dx * s + dz * c };
  /*
   * 当前最短距离合并主体与席位轮廓；内部点统一归零。
   */
  let distance: number;
  if (entity.kind === 'ROUND_TABLE') distance = ellipseDistance(p, entity.width / 2, entity.depth / 2);
  else if (entity.kind === 'U_SHAPE') {
    /*
     * 与正式图形的三段轮廓一致，桥段朝+Z；内腔不接受外扩容差，席位自身仍可命中。
     */
    distance = Math.min(rectangleDistance(p, -1.2, 0, .25, 1.2), rectangleDistance(p, 1.2, 0, .25, 1.2), rectangleDistance(p, 0, .475, 2.65, .25));
  } else if (entity.kind === 'CLASSROOM') distance = Math.min(...[-.45, .45].map(z => rectangleDistance(p, 0, z, entity.width, .3)));
  else distance = rectangleDistance(p, 0, 0, entity.width, entity.depth);
  /*
   * 剧院式按整组占地命中，与原型一致；设备无锚点，不由命中过程补席位。
   */
  for (const seat of entity.anchors) distance = Math.min(distance, Math.max(0, Math.hypot(p.x - seat.x, p.z - seat.z) - .21));
  if (distance < 1e-9) return 0;
  if (entity.kind === 'U_SHAPE' && p.x > -1.075 && p.x < 1.075 && p.z > -.6 && p.z < .35) return Infinity;
  return distance;
}
/**
 * 将世界距离换算为CSS像素，只保留容差内的候选。
 * 优先实形、再比较距离；平局保留当前主选，最后按稳定ID排序。
 * 支持复用 2D 空间网格，在大规模会场下只检测指针容差窗口内的实体。
 */
export function pickVenueEntity(
  entities: readonly VenueEntity[],
  point: RoomPoint,
  pixelsPerWorld: number,
  selected?: string,
  grid?: EntitySpatialGrid,
) {
  if (!Number.isFinite(pixelsPerWorld) || pixelsPerWorld <= 0 || entities.length === 0) return undefined;
  const radius = HIT_RADIUS_PX / pixelsPerWorld;
  const resolvedGrid = grid ?? buildEntitySpatialGrid(entities);
  const candidates = queryEntitySpatialGrid(resolvedGrid, {
    minX: point.x - radius,
    maxX: point.x + radius,
    minZ: point.z - radius,
    maxZ: point.z + radius,
  }).map(entry => entry.entity);
  return candidates.map(entity => ({ id: entity.entityId, distance: venueHitDistance(entity, point) * pixelsPerWorld }))
    .filter(hit => hit.distance <= HIT_RADIUS_PX)
    .sort((a, b) => Number(a.distance > 0) - Number(b.distance > 0) || a.distance - b.distance ||
      Number(b.id === selected) - Number(a.id === selected) || a.id.localeCompare(b.id))[0]?.id;
}
