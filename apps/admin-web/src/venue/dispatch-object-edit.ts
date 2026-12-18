import type { useVenueDraft } from './useVenueDraft';
import { fitsVenueRoom } from './venue-footprint';

type Draft = ReturnType<typeof useVenueDraft>;
type Intent = {
  draftId: string;
  revision: number;
  ids: readonly string[];
  dx: number;
  dz: number;
  degrees: number;
};

/**
 * 手势增量以米、顺时针角度表达。只在当前确认修订上计算一次业务位姿。
 * 对整批做前置检查，锁定、过期或越界时不拆分提交。最终裁决仍由服务端负责。
 */
export async function dispatchObjectEdit(session: Draft, intent: Intent) {
  const { draftId, revision, ids, dx, dz, degrees } = intent;
  const draft = session.state.value;
  if (
    !draft ||
    draft.draftId !== draftId ||
    draft.revision !== revision ||
    session.lockedNavigation.value ||
    !session.event.value?.canEdit
  )
    return '草稿已变化或不可编辑';
  const requested = new Set(ids);
  const entities = draft.document.entities.filter((e) =>
    requested.has(e.entityId),
  );
  if (
    !ids.length ||
    requested.size !== ids.length ||
    entities.length !== ids.length ||
    session.selectedIds.value.length !== ids.length ||
    session.selectedIds.value.some((id) => !requested.has(id))
  )
    return '选择已变化';
  if (![dx, dz, degrees].every(Number.isFinite) || Math.abs(degrees) > 180)
    return '变换参数无效';
  if (!dx && !dz && !degrees) return;
  const poses = entities.map((e) => {
    const yaw = e.rotationY - (degrees * Math.PI) / 180;
    return {
      name: e.name,
      x: e.x + dx,
      z: e.z + dz,
      rotationY:
        yaw > Math.PI
          ? yaw - 2 * Math.PI
          : yaw < -Math.PI
            ? yaw + 2 * Math.PI
            : yaw,
    };
  });
  for (const [i, e] of entities.entries()) {
    const pose = poses[i];
    if (e.locked) return '选中物品包含锁定对象';
    if (
      !fitsVenueRoom(
        draft.document.room,
        e,
        e.anchors,
        pose.x,
        pose.z,
        pose.rotationY,
      )
    )
      return '桌椅超出房间，已取消整次调整';
  }
  if (ids.length === 1) await session.commitGesture(ids[0], revision, poses[0]);
  else
    await session.commitBatchGesture(
      { draftId, revision },
      ids,
      dx,
      dz,
      -degrees,
    );
}
