/** Pointer lifecycle only. Projections and completion never mutate a scene. */
import type { RoomObject, RoomState } from "./room-core";
import type { ObjectCommand } from "./room-objects";
import {
  screenPoint,
  panViewport,
  transformFromPointer,
  changedTransform,
  placeCommand,
  roundPosition,
  normalizeAngle,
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
/** 吸附触发半径（屏幕像素）；框选最小位移同源，与 updateGesture 的 changed 判定一致。 */
export const SNAP_TOLERANCE_PX = 6;
export const MARQUEE_MIN_DRAG_PX = 4;
/** 把屏幕像素半径换算为世界单位；cssPixelsPerWorld 必须来自当前 CTM 缩放（含缩放与 letterbox）。 */
export function worldSnapThreshold(px: number, cssPixelsPerWorld: number) {
  if (!Number.isFinite(cssPixelsPerWorld) || cssPixelsPerWorld <= 0) return Infinity;
  return px / cssPixelsPerWorld;
}
/** Shift 约束：按主位移轴锁定另一轴（相等时视为水平）。只改投影，不改指针采样。 */
export function shiftConstraint(from: Point, to: Point): Point {
  return Math.abs(to.x - from.x) >= Math.abs(to.z - from.z)
    ? { x: to.x, z: from.z }
    : { x: from.x, z: to.z };
}
/** 旋转步进：量化到 stepDegrees 的最近倍数（弧度输入/输出）。 */
export function quantizeRotation(angle: number, stepDegrees: number) {
  const step = (stepDegrees * Math.PI) / 180;
  return Math.round(angle / step) * step;
}
/** Shift 约束下的自由轴：与 shiftConstraint 的主轴判定一致。 */
function freeAxesUnderShift(g: VenueGesture, to: Point) {
  const freeX = Math.abs(to.x - g.from.x) >= Math.abs(to.z - g.from.z);
  return { x: freeX, z: !freeX };
}
export type MarqueeMode = "contain" | "intersect";/** 框选判定：包含式（AABB 完全在框内）或相交式（AABB 与框接触即选）。可见性过滤由调用方完成。 */
export function marqueeSelect(
  objects: readonly RoomObject[],
  rect: { x: number; z: number; width: number; depth: number },
  mode: MarqueeMode,
): string[] {
  return objects
    .filter((o) =>
      mode === "contain"
        ? o.minX >= rect.x && o.maxX <= rect.x + rect.width &&
          o.minZ >= rect.z && o.maxZ <= rect.z + rect.depth
        : o.minX <= rect.x + rect.width && o.maxX >= rect.x &&
          o.minZ <= rect.z + rect.depth && o.maxZ >= rect.z)
    .map((o) => o.entityId);
}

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
  | { mode: "place"; placement: Placement; state: RoomState }
  // Ctrl/⌘＋拖动复制：副本为全新身份，从源对象位置随指针移动，松手提交（无位移不提交）。
  | { mode: "drag-copy"; source: RoomObject; state: RoomState; newId: string };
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
export function updateGesture(g: VenueGesture | null, p: PointerSample, skipSnap = false, shift = false) {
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
    // Shift 约束：移动/批量移动/复制拖动沿主位移轴锁定另一轴；旋转则按 15° 步进量化。
    const constrainedTo = shift && (g.mode === "move" || g.mode === "move-many" || g.mode === "drag-copy")
      ? shiftConstraint(g.from, to)
      : to;
    if (g.mode === "drag-copy") {
      // 副本从源对象坐标随位移移动；源无实体时回退到按下点，保证命令坐标有限。
      const baseX = g.source.entity?.x ?? g.from.x,
        baseZ = g.source.entity?.z ?? g.from.z;
      command = {
        type: "CopyObject",
        baseRevision: g.revision,
        entityId: g.source.entityId,
        newId: g.newId,
        x: Math.round((baseX + constrainedTo.x - g.from.x) * 1000) / 1000,
        z: Math.round((baseZ + constrainedTo.z - g.from.z) * 1000) / 1000,
      };
    } else if (g.mode === "move-many") {
      command = {
          type: "BatchTransformObject",
          baseRevision: g.revision,
          moves: g.objects.flatMap((o) => {
            const e = o.entity;
            return e ? [{
              entityId: o.entityId,
              name: e.name,
              x: Math.round((e.x + constrainedTo.x - g.from.x) * 1000) / 1000,
              z: Math.round((e.z + constrainedTo.z - g.from.z) * 1000) / 1000,
              rotationY: e.rotationY,
            }] : [];
          }),
        };
    } else {
      command = {
          ...transformFromPointer(g.object, g.from, constrainedTo, g.mode === "rotate"),
          baseRevision: g.revision,
        };
    }
    if (shift && g.mode === "rotate" && command.type === "TransformObject")
      command = { ...command, rotationY: normalizeAngle(quantizeRotation(command.rotationY, 15)) };
    // Snap moves (single and batch) onto alignment guides; rotation never moves.
    // Shift 约束下吸附只作用于自由轴，避免参考线推动被锁轴。
    const isSingleMove = gesture.mode === "move";
    const isBatchMove = gesture.mode === "move-many";
    const free = shift ? freeAxesUnderShift(g, to) : { x: true, z: true };
    if (g.snap && !skipSnap && isSingleMove && command.type === "TransformObject") {
      const box = gesture.object;
      const snapped = applySnap(command.x, command.z, (box.maxX - box.minX) / 2, (box.maxZ - box.minZ) / 2, g.snap);
      const dx = free.x ? snapped.x - command.x : 0,
        dz = free.z ? snapped.z - command.z : 0;
      if (dx || dz) {
        command = { ...command, x: roundPosition(command.x + dx), z: roundPosition(command.z + dz) };
        snapLines = snapped.guides.filter((guide) => (guide.axis === "x" ? dx : dz));
      }
    } else if (g.snap && !skipSnap && isBatchMove && command.type === "BatchTransformObject" && command.moves.length) {
      const minX = Math.min(...gesture.objects.map(o => o.minX)),
        maxX = Math.max(...gesture.objects.map(o => o.maxX)),
        minZ = Math.min(...gesture.objects.map(o => o.minZ)),
        maxZ = Math.max(...gesture.objects.map(o => o.maxZ));
      const probeX = minX + (constrainedTo.x - gesture.from.x),
        probeZ = minZ + (constrainedTo.z - gesture.from.z);
      const snapped = applySnap(probeX, probeZ, (maxX - minX) / 2, (maxZ - minZ) / 2, g.snap);
      const dx = free.x ? snapped.x - probeX : 0,
        dz = free.z ? snapped.z - probeZ : 0;
      if (dx || dz) {
        command = {
          ...command,
          moves: command.moves.map(m => ({
            ...m,
            x: Math.round((m.x + dx) * 1000) / 1000,
            z: Math.round((m.z + dz) * 1000) / 1000,
          })),
        };
        snapLines = snapped.guides.filter((guide) => (guide.axis === "x" ? dx : dz));
      }
    }
  }
  return { gesture, command, view, snapLines };
}
export function finishGesture(g: VenueGesture | null, p: PointerSample, skipSnap = false, shift = false) {
  // Always sample pointerup: browsers may omit/coalesce the final pointermove.
  const projection = updateGesture(g, p, skipSnap, shift);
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
            : gesture.mode === "drag-copy"
              ? command.type === "CopyObject" && (command.x !== gesture.source.entity?.x || command.z !== gesture.source.entity?.z)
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
