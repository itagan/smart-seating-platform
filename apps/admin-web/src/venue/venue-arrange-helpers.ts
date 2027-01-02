import { fitsVenueRoom } from './venue-footprint';
import type { ObjectPose, VenueEntity, VenueRoom } from './venue-draft-api';

export type MirrorCopyPlan =
  | { ok: true; dx: number; mirrorX: number; mirrorYaw: number }
  | { ok: false; kind: 'notice' | 'error'; message: string };

/**
 * 计算单个物品水平居中到会场中线（X = roomWidth / 2）的目标位姿。
 * 保持 Z 坐标、朝向角与名称不变，坐标保留毫米精度。
 */
export function computeHorizontalCenterPose(entity: VenueEntity, roomWidth: number): ObjectPose {
  return {
    name: entity.name,
    x: Math.round((roomWidth / 2) * 1000) / 1000,
    z: entity.z,
    rotationY: entity.rotationY,
  };
}

/**
 * 计算沿会场水平中轴（X = room.width / 2）对称镜像复制的位移与镜像朝向角，
 * 在发起网络提交前统一拦截容量上限、已在中心线附近及越界情况。
 */
export function computeMirrorCopyPlan(
  entity: VenueEntity,
  room: VenueRoom,
  entityCount: number,
  maxObjects: number,
): MirrorCopyPlan {
  if (entityCount >= maxObjects) {
    return { ok: false, kind: 'error', message: `此草稿已达到 ${maxObjects} 件物品。` };
  }
  const mirrorX = Math.round((room.width - entity.x) * 1000) / 1000;
  const dx = mirrorX - entity.x;
  if (Math.abs(dx) < 0.05) {
    return { ok: false, kind: 'notice', message: '当前物品已位于会场水平中线附近，无需镜像复制。' };
  }
  const mirrorYaw = Math.abs(entity.rotationY) > 1e-4 ? -entity.rotationY : entity.rotationY;
  if (!fitsVenueRoom(room, entity, entity.anchors, mirrorX, entity.z, mirrorYaw)) {
    return { ok: false, kind: 'error', message: '对称镜像位置超出房间边界，无法复制。' };
  }
  return { ok: true, dx, mirrorX, mirrorYaw };
}

export type MultiMirrorCopyPlan =
  | { ok: true; dx: number }
  | { ok: false; kind: 'notice' | 'error'; message: string };

/**
 * 计算多选物品集合沿会场水平中轴（X = room.width / 2）整体对称镜像复制的水平位移。
 * 统一在发起提交前检查容量上限、中线重叠及每个镜像目标的房间边界。
 */
export function computeMultiMirrorCopyPlan(
  selected: readonly VenueEntity[],
  room: VenueRoom,
  entityCount: number,
  maxObjects: number,
): MultiMirrorCopyPlan {
  if (!selected.length) {
    return { ok: false, kind: 'notice', message: '请先选择要镜像复制的物品。' };
  }
  if (entityCount + selected.length > maxObjects) {
    return { ok: false, kind: 'error', message: `复制后将超过草稿 ${maxObjects} 件物品上限。` };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  for (const entity of selected) {
    const cos = Math.abs(Math.cos(entity.rotationY));
    const sin = Math.abs(Math.sin(entity.rotationY));
    const halfW = (entity.width * cos + entity.depth * sin) / 2;
    minX = Math.min(minX, entity.x - halfW);
    maxX = Math.max(maxX, entity.x + halfW);
  }
  const groupCenterX = (minX + maxX) / 2;
  const dx = Math.round((room.width - 2 * groupCenterX) * 1000) / 1000;
  if (Math.abs(dx) < 0.05) {
    return { ok: false, kind: 'notice', message: '所选物品组已围绕会场水平中线对称，无需镜像复制。' };
  }
  for (const entity of selected) {
    const nextX = Math.round((entity.x + dx) * 1000) / 1000;
    if (!fitsVenueRoom(room, entity, entity.anchors, nextX, entity.z, entity.rotationY)) {
      return { ok: false, kind: 'error', message: `「${entity.name}」的整体镜像位置超出房间边界，无法复制。` };
    }
  }
  return { ok: true, dx };
}

/**
 * 返回场景中与目标物品同类型的全部实体 ID 列表（保持原场景顺序）。
 */
export function findSameKindEntityIds(
  entities: readonly VenueEntity[],
  target: Pick<VenueEntity, 'kind'>,
): string[] {
  return entities.filter(item => item.kind === target.kind).map(item => item.entityId);
}
