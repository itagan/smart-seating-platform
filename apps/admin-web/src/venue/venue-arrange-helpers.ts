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

/**
 * 返回场景中与目标物品同类型的全部实体 ID 列表（保持原场景顺序）。
 */
export function findSameKindEntityIds(
  entities: readonly VenueEntity[],
  target: Pick<VenueEntity, 'kind'>,
): string[] {
  return entities.filter(item => item.kind === target.kind).map(item => item.entityId);
}
