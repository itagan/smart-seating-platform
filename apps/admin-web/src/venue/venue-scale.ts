/**
 * 大型会场缩放与容量边界约定。
 * 这些上限用于正式工作台在百人千人酒店宴会厅与数千至万人体育馆场景下提供合理的视图缩放与表单校验提示；
 * 服务端 `VenueSceneValidator` / `VenueBatchLayout` / `VenueMeetingLayout` 仍保持权威校验。
 */

/** 大型体育馆/会展中心单草稿建议容纳的最大物品数量（如 1000+ 桌组或看台分区块）。 */
export const VENUE_MAX_OBJECTS = 2000;

/** 房间宽、深上限（米），覆盖 400 × 400 米大型体育馆与会展场地。 */
export const VENUE_MAX_ROOM_METERS = 400;

/** 房间净高上限（米），覆盖体育馆穹顶高度。 */
export const VENUE_MAX_ROOM_HEIGHT = 60;

/** 标准会议方案生成的目标人数上限（人）。 */
export const VENUE_MAX_ATTENDANCE = 10000;

/**
 * 视口局部细节缩放上限，随场地尺寸自适应放大：
 * 小厅维持 8×（800%），百米以上体育馆提升至最高 48×（4800%）以确保拉近后仍能看清单个席位编号。
 */
export function maxZoomForRoom(width: number, depth: number): number {
  const span = Math.max(1, width, depth);
  return Math.max(8, Math.min(48, Math.ceil(span / 4)));
}

/**
 * 判断是否进入大型会场辅助导航模式：
 * 房间宽/深达到 30 米以上（中大型酒店宴会厅起步）或物体数量达到 25 件以上时，自动呈现鸟瞰小地图。
 */
export function isLargeVenueCanvas(width: number, depth: number, entityCount: number): boolean {
  return width >= 30 || depth >= 30 || entityCount >= 25;
}
