/** Draft-pose ghost geometry: a pure visual projection of panel inputs. Never scene state, never a candidate. */
import type { RoomObject, RoomState } from "./room-core";
import { bounded } from "./room-objects";

export type PoseDraft = {
  entityId: string;
  x: number;
  z: number;
  degrees: number;
  name: string;
};

export type GhostGuards = {
  /** 房间/要素/候选等任一操作进行中（operationBusy）。 */
  busy: boolean;
  /** 放置、拖拽、冲突意图等交互进行中（interactiveBusy）。 */
  interactive: boolean;
};

/**
 * 属性面板输入的幽灵位姿：仅当位置/朝向相对确认态有几何变化、输入有限、
 * 且无候选与手势时返回投影对象；名称变化不产生幽灵（几何反馈才有意义）。
 */
export function ghostObject(
  state: Pick<RoomState, "objects">,
  draft: PoseDraft | null,
  guards: GhostGuards,
): RoomObject | null {
  if (guards.busy || guards.interactive || !draft) return null;
  const o = state.objects.find((n) => n.entityId === draft.entityId);
  if (!o?.entity) return null;
  if (![draft.x, draft.z, draft.degrees].every(Number.isFinite)) return null;
  const rotationY = (draft.degrees * Math.PI) / 180;
  const moved =
    Math.abs(o.entity.x - draft.x) > 1e-9 ||
    Math.abs(o.entity.z - draft.z) > 1e-9 ||
    Math.abs(Math.atan2(Math.sin(o.entity.rotationY - rotationY), Math.cos(o.entity.rotationY - rotationY))) > 1e-9;
  if (!moved) return null;
  return bounded(draft.entityId, { ...o.entity, x: draft.x, z: draft.z, rotationY });
}
