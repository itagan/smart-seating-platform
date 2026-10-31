import type { RoomObject } from "./room-core";
import type { ObjectCommand } from "./room-objects";
import type { VenueEdit } from "./venue-editing";

export type ThreeDragFence = {
  activityId: string;
  workspaceRevision: number;
  revision: number;
};

export type ThreeDrag = {
  pointerId: number;
  entityId: string;
  startX: number;
  startZ: number;
  grabX: number;
  grabZ: number;
  currentX: number;
  currentZ: number;
  name: string;
  rotationY: number;
  fence: ThreeDragFence;
};

export type ThreeDragContext = ThreeDragFence & {
  canEdit: boolean;
  busy: boolean;
};

export type ThreeDragResult =
  | { status: "ignored" }
  | { status: "canceled"; reason: string }
  | { status: "noop" }
  | { status: "preview"; edit: VenueEdit };

const roundTenth = (n: number) => Math.round(n * 10) / 10;

export function beginThreeDrag(input: {
  pointerId: number;
  ground: { x: number; z: number };
  object: RoomObject;
  fence: ThreeDragFence;
}): ThreeDrag {
  const entity = input.object.entity;
  if (!entity) throw Error("3D编辑对象缺少业务几何");
  return {
    pointerId: input.pointerId,
    entityId: input.object.entityId,
    startX: entity.x,
    startZ: entity.z,
    grabX: input.ground.x - entity.x,
    grabZ: input.ground.z - entity.z,
    currentX: entity.x,
    currentZ: entity.z,
    name: entity.name,
    rotationY: entity.rotationY,
    fence: { ...input.fence },
  };
}

export function updateThreeDrag(
  drag: ThreeDrag | null,
  pointerId: number,
  ground: { x: number; z: number },
) {
  if (!drag || drag.pointerId !== pointerId) return null;
  const next: ThreeDrag = {
    ...drag,
    currentX: roundTenth(ground.x - drag.grabX),
    currentZ: roundTenth(ground.z - drag.grabZ),
  };
  return { drag: next };
}

function sameFence(a: ThreeDragFence, b: ThreeDragFence) {
  return a.activityId === b.activityId &&
    a.workspaceRevision === b.workspaceRevision &&
    a.revision === b.revision;
}

function sameObject(drag: ThreeDrag, object: RoomObject) {
  const entity = object.entity;
  return !!entity &&
    object.entityId === drag.entityId &&
    entity.name === drag.name &&
    entity.x === drag.startX &&
    entity.z === drag.startZ &&
    entity.rotationY === drag.rotationY;
}

export function finishThreeDrag(
  drag: ThreeDrag | null,
  pointerId: number,
  object: RoomObject | undefined,
  fence: ThreeDragFence,
  canEdit: boolean,
  busy: boolean,
): ThreeDragResult {
  if (!drag || drag.pointerId !== pointerId) return { status: "ignored" };
  if (!canEdit) return { status: "canceled", reason: "read-only" };
  if (busy) return { status: "canceled", reason: "busy" };
  if (!sameFence(drag.fence, fence))
    return { status: "canceled", reason: "stale-fence" };
  if (!object || object.entityId !== drag.entityId)
    return { status: "canceled", reason: "missing" };
  if (!object.entity) return { status: "canceled", reason: "missing" };
  if (object.entity.locked) return { status: "canceled", reason: "locked" };
  if (!sameObject(drag, object))
    return { status: "canceled", reason: "object-changed" };
  if (drag.currentX === drag.startX && drag.currentZ === drag.startZ)
    return { status: "noop" };
  const command: ObjectCommand = {
    type: "TransformObject",
    baseRevision: drag.fence.revision,
    entityId: drag.entityId,
    x: drag.currentX,
    z: drag.currentZ,
    rotationY: drag.rotationY,
    name: drag.name,
  };
  return {
    status: "preview",
    edit: {
      activityId: drag.fence.activityId,
      workspaceRevision: drag.fence.workspaceRevision,
      command,
    },
  };
}
