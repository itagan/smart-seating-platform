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

export type SnapGuide = {
  axis: "x" | "z";
  value: number;
  kind: "edge" | "center" | "room";
};
export type SnapInput = {
  guides: readonly SnapGuide[];
  /** Screen-pixel tolerance converted to world units by the caller. */
  threshold: number;
};

/** Collect alignment candidates from other visible objects and the room itself. */
export function computeSnapGuides(
  objects: readonly RoomObject[],
  excludeIds: readonly string[],
  room: { width: number; depth: number } | null,
): SnapGuide[] {
  const guides: SnapGuide[] = [];
  const push = (axis: "x" | "z", value: number, kind: SnapGuide["kind"]) => {
    if (!Number.isFinite(value)) return;
    const rounded = Math.round(value * 1000) / 1000;
    if (!guides.some((g) => g.axis === axis && g.value === rounded && g.kind === kind))
      guides.push({ axis, value: rounded, kind });
  };
  for (const o of objects) {
    if (!o.entity || excludeIds.includes(o.entityId)) continue;
    push("x", o.minX, "edge");
    push("x", o.maxX, "edge");
    push("x", (o.minX + o.maxX) / 2, "center");
    push("z", o.minZ, "edge");
    push("z", o.maxZ, "edge");
    push("z", (o.minZ + o.maxZ) / 2, "center");
  }
  if (room) {
    push("x", 0, "room");
    push("x", room.width / 2, "room");
    push("x", room.width, "room");
    push("z", 0, "room");
    push("z", room.depth / 2, "room");
    push("z", room.depth, "room");
  }
  return guides;
}

/**
 * Snap a moving AABB onto collected guides. Center guides align the box
 * center; edge/room guides align the nearest box edge; returns the guides it
 * locked to (empty when free).
 */
export function applySnap(
  x: number,
  z: number,
  halfWidth: number,
  halfDepth: number,
  input: SnapInput,
): { x: number; z: number; guides: SnapGuide[] } {
  const pick = (axis: "x" | "z", position: number, half: number) => {
    let best: { delta: number; snapped: number; guide: SnapGuide } | null = null;
    for (const guide of input.guides) {
      if (guide.axis !== axis) continue;
      // A guide left of the box aligns the box's min edge; right aligns max.
      const snapped = guide.kind === "center"
        ? guide.value
        : guide.value <= position
          ? guide.value + half
          : guide.value - half;
      const delta = Math.abs(snapped - position);
      if (delta <= input.threshold && (!best || delta < best.delta))
        best = { delta, snapped, guide };
    }
    return best;
  };
  const bx = pick("x", x, halfWidth),
    bz = pick("z", z, halfDepth);
  return {
    x: bx ? bx.snapped : x,
    z: bz ? bz.snapped : z,
    guides: [bx?.guide, bz?.guide].filter((g): g is SnapGuide => !!g),
  };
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
  /** Alignment guides for move gestures; absent disables snapping. */
  snap?: SnapInput;
};
export function beginGesture(
  intent: Intent,
  start: PointerSample,
  matrix: Matrix,
  view: Viewport,
  fence: Pick<VenueGesture, "activityId" | "workspaceRevision" | "revision">,
  snap?: SnapInput,
): VenueGesture {
  return {
    ...intent,
    ...fence,
    snap,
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
export function updateGesture(g: VenueGesture | null, p: PointerSample, skipSnap = false) {
  if (!g || g.start.pointerId !== p.pointerId) return null;
  const changed =
    g.changed ||
    Math.hypot(p.clientX - g.start.clientX, p.clientY - g.start.clientY) >= 4;
  const gesture = { ...g, changed };
  const to = screenPoint(g.matrix, p.clientX, p.clientY);
  let command: ObjectCommand | null = null;
  let view = g.view;
  let snapLines: readonly SnapGuide[] = [];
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
    // Snap moves (single and batch) onto alignment guides; rotation never moves.
    const isSingleMove = gesture.mode === "move";
    const isBatchMove = gesture.mode === "move-many";
    if (g.snap && !skipSnap && isSingleMove && command.type === "TransformObject") {
      const box = gesture.object;
      const snapped = applySnap(command.x, command.z, (box.maxX - box.minX) / 2, (box.maxZ - box.minZ) / 2, g.snap);
      if (snapped.x !== command.x || snapped.z !== command.z) {
        command = { ...command, x: snapped.x, z: snapped.z };
        snapLines = snapped.guides;
      }
    } else if (g.snap && !skipSnap && isBatchMove && command.type === "BatchTransformObject" && command.moves.length) {
      const minX = Math.min(...gesture.objects.map(o => o.minX)),
        maxX = Math.max(...gesture.objects.map(o => o.maxX)),
        minZ = Math.min(...gesture.objects.map(o => o.minZ)),
        maxZ = Math.max(...gesture.objects.map(o => o.maxZ));
      const snapped = applySnap(
        minX + (to.x - gesture.from.x),
        minZ + (to.z - gesture.from.z),
        (maxX - minX) / 2,
        (maxZ - minZ) / 2,
        g.snap,
      );
      const dx = snapped.x - (minX + (to.x - gesture.from.x)),
        dz = snapped.z - (minZ + (to.z - gesture.from.z));
      if (dx || dz) {
        command = {
          ...command,
          moves: command.moves.map(m => ({
            ...m,
            x: Math.round((m.x + dx) * 1000) / 1000,
            z: Math.round((m.z + dz) * 1000) / 1000,
          })),
        };
        snapLines = snapped.guides;
      }
    }
  }
  return { gesture, command, view, snapLines };
}
export function finishGesture(g: VenueGesture | null, p: PointerSample, skipSnap = false) {
  // Always sample pointerup: browsers may omit/coalesce the final pointermove.
  const projection = updateGesture(g, p, skipSnap);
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
