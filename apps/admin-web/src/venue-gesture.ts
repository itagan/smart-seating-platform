/** Pointer lifecycle only. Projections and completion never mutate a scene. */
import type { RoomObject, RoomState } from "./room-core";
import type { ObjectCommand } from "./room-objects";
import {
  screenPoint,
  panViewport,
  transformFromPointer,
  changedTransform,
  placeCommand,
  type Matrix,
  type Point,
  type Viewport,
  type VenueEdit,
  type Placement,
} from "./venue-editing";

function batchChanged(objects: readonly RoomObject[], c: ObjectCommand) {
  if (c.type !== "BatchTransformObject") return false;
  return c.moves.some((m) => {
    const o = objects.find((n) => n.entityId === m.entityId)?.entity;
    return !o || Math.abs(o.x - m.x) > 1e-9 || Math.abs(o.z - m.z) > 1e-9 ||
      Math.abs(Math.atan2(Math.sin(o.rotationY - m.rotationY), Math.cos(o.rotationY - m.rotationY))) > 1e-9 ||
      o.name !== m.name;
  });
}

export type PointerSample = {
  pointerId: number;
  clientX: number;
  clientY: number;
};
type Intent =
  | { mode: "pan" }
  | { mode: "move" | "rotate"; object: RoomObject }
  | { mode: "move-many"; objects: readonly RoomObject[] }
  | { mode: "place"; placement: Placement; state: RoomState };
export type VenueGesture = Intent & {
  start: PointerSample;
  matrix: Matrix;
  from: Point;
  view: Viewport;
  activityId: string;
  workspaceRevision: number;
  revision: number;
  changed: boolean;
};
export function beginGesture(
  intent: Intent,
  start: PointerSample,
  matrix: Matrix,
  view: Viewport,
  fence: Pick<VenueGesture, "activityId" | "workspaceRevision" | "revision">,
): VenueGesture {
  return {
    ...intent,
    ...fence,
    start: {
      pointerId: start.pointerId,
      clientX: start.clientX,
      clientY: start.clientY,
    },
    matrix: { ...matrix },
    from: screenPoint(matrix, start.clientX, start.clientY),
    view: { ...view },
    changed: false,
  };
}
export function updateGesture(g: VenueGesture | null, p: PointerSample) {
  if (!g || g.start.pointerId !== p.pointerId) return null;
  const changed =
    g.changed ||
    Math.hypot(p.clientX - g.start.clientX, p.clientY - g.start.clientY) >= 4;
  const gesture = { ...g, changed };
  const to = screenPoint(g.matrix, p.clientX, p.clientY);
  let command: ObjectCommand | null = null;
  let view = g.view;
  if (g.mode === "place") {
    command = {
      ...placeCommand(g.state, g.placement, to),
      baseRevision: g.revision,
    };
  } else if (changed && g.mode === "pan") {
    view = panViewport(g.view, g.from, to);
  } else if (changed && g.mode !== "pan") {
    command = g.mode === "move-many"
      ? {
          type: "BatchTransformObject",
          baseRevision: g.revision,
          moves: g.objects.flatMap((o) => {
            const e = o.entity;
            return e ? [{
              entityId: o.entityId,
              name: e.name,
              x: Math.round((e.x + to.x - g.from.x) * 1000) / 1000,
              z: Math.round((e.z + to.z - g.from.z) * 1000) / 1000,
              rotationY: e.rotationY,
            }] : [];
          }),
        }
      : {
          ...transformFromPointer(g.object, g.from, to, g.mode === "rotate"),
          baseRevision: g.revision,
        };
  }
  return { gesture, command, view };
}
export function finishGesture(g: VenueGesture | null, p: PointerSample) {
  // Always sample pointerup: browsers may omit/coalesce the final pointermove.
  const projection = updateGesture(g, p);
  if (!projection) return null;
  const { gesture, command } = projection;
  let edit: VenueEdit | null = null;
  if (command && gesture.mode !== "pan") {
    const valid =
      gesture.mode === "place"
        ? !gesture.changed // Placement requires a click begun on this canvas.
        : gesture.changed && (
          gesture.mode === "move-many"
            ? batchChanged(gesture.objects, command)
            : changedTransform(gesture.object, command)
        );
    if (valid)
      edit = {
        activityId: gesture.activityId,
        workspaceRevision: gesture.workspaceRevision,
        command,
      };
  }
  return { ...projection, edit };
}
