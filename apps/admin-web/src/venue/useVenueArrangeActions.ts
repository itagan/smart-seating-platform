import type { Ref } from 'vue';
import { computeHorizontalCenterPose, computeMirrorCopyPlan, computeMultiMirrorCopyPlan, findSameKindEntityIds } from './venue-arrange-helpers';
import type { DraftState, ObjectPose, VenueEntity, VenueRoom } from './venue-draft-api';
import { VENUE_MAX_OBJECTS } from './venue-scale';

/**
 * 选中对象几何编排操作（水平居中、沿中轴镜像复制、一键选中同类）：
 * 复用既有单件与批量提交命令链路，保持修订校验与锁定保护语义不变。
 */
export function useVenueArrangeActions(options: {
  selectedEntity: Readonly<Ref<VenueEntity | undefined>>;
  selectedObjects?: Readonly<Ref<readonly VenueEntity[]>>;
  entities: Readonly<Ref<readonly VenueEntity[]>>;
  room: Readonly<Ref<VenueRoom | undefined>>;
  state: Readonly<Ref<DraftState | undefined>>;
  canEdit: () => boolean;
  canTransform: () => boolean;
  message: Ref<string>;
  error: Ref<string>;
  selectMany: (ids: string[]) => void;
  commitGesture: (entityId: string, revision: number, pose: ObjectPose) => Promise<void>;
  commitBatchGesture: (
    ctx: { draftId: string; revision: number; copy: boolean },
    entityIds: string[],
    dx: number,
    dz: number,
  ) => Promise<void>;
}) {
  /**
   * 将当前单选可编辑物品水平居中对齐到会场中线（room.width / 2），复用现行坐标提交链路。
   */
  function centerSelectedHorizontally() {
    const entity = options.selectedEntity.value;
    if (!entity || entity.locked || !options.room.value || !options.state.value || !options.canEdit()) return;
    void options.commitGesture(
      entity.entityId,
      options.state.value.revision,
      computeHorizontalCenterPose(entity, options.room.value.width),
    );
  }

  /**
   * 沿会场水平中轴（X = width / 2）对称镜像复制单个物品；若原物品带斜向朝向，则在复制后同步镜像其朝向角，
   * 便于快速搭建左右对称辅屏、双翼鱼骨桌或对称嘉宾席。
   */
  async function mirrorSelectedHorizontally() {
    const draft = options.state.value;
    const r = options.room.value;
    if (!r || !draft || !options.canEdit() || !options.canTransform()) return;
    const multi = options.selectedObjects?.value ?? [];
    if (multi.length > 1) {
      const unlocked = multi.filter(item => !item.locked);
      if (!unlocked.length) {
        options.message.value = '所选物品均已锁定，请解锁后再镜像复制。';
        return;
      }
      const plan = computeMultiMirrorCopyPlan(unlocked, r, options.entities.value.length, VENUE_MAX_OBJECTS);
      if (!plan.ok) {
        if (plan.kind === 'notice') options.message.value = plan.message;
        else options.error.value = plan.message;
        return;
      }
      options.error.value = '';
      await options.commitBatchGesture(
        { draftId: draft.draftId, revision: draft.revision, copy: true },
        unlocked.map(item => item.entityId),
        plan.dx,
        0,
      );
      return;
    }
    const entity = options.selectedEntity.value;
    if (!entity || entity.locked) return;
    const plan = computeMirrorCopyPlan(entity, r, options.entities.value.length, VENUE_MAX_OBJECTS);
    if (!plan.ok) {
      if (plan.kind === 'notice') options.message.value = plan.message;
      else options.error.value = plan.message;
      return;
    }
    options.error.value = '';
    const sourceId = entity.entityId;
    const baseRevision = draft.revision;
    await options.commitBatchGesture({ draftId: draft.draftId, revision: baseRevision, copy: true }, [sourceId], plan.dx, 0);
    const copied = options.selectedEntity.value;
    if (
      copied
      && copied.entityId !== sourceId
      && options.state.value
      && options.state.value.revision !== baseRevision
      && Math.abs(entity.rotationY) > 1e-4
    ) {
      await options.commitGesture(copied.entityId, options.state.value.revision, {
        name: copied.name,
        x: copied.x,
        z: copied.z,
        rotationY: plan.mirrorYaw,
      });
    }
  }

  /**
   * 一键选中当前场景内与所选对象相同类型的全部实体，便于百人/千人会场批量修改与对齐。
   */
  function selectSameKindEntities() {
    const entity = options.selectedEntity.value;
    if (!entity) return;
    options.selectMany(findSameKindEntityIds(options.entities.value, entity));
  }

  return {
    centerSelectedHorizontally,
    mirrorSelectedHorizontally,
    selectSameKindEntities,
  };
}
