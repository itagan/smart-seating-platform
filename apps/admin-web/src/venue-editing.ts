import {VenueOperationError} from "./venue-errors";
import {STANDARD_CAPACITY,type CapacityPolicy} from "./room-object-budget";
import { configuredEntity, tableConfiguration, seatCode, seatSlot } from "./table-configuration";
/** Venue editor math and fenced commands. No UI, DOM, renderer or persistence. */
import {
  activeActivity,
  replaceActiveScene,
  type TemplateWorkspace,
} from "./template-core";
import {
  commitObject,
  previewObject,
  bounded,
  createObject,
  type ObjectCommand,
} from "./room-objects";
import type { RoomState, RoomObject, ObjectKind } from "./room-core";
import { guardActivityGeometry } from "./activity-core";
export type Point = { x: number; z: number };
export type Matrix = {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
};
export type Viewport = Point & { width: number; depth: number };
export type VenueEdit = {
  activityId: string;
  workspaceRevision: number;
  command: ObjectCommand;
};
export type Placement = { token: string; repeat?: boolean } & (
  | { type: "create"; kind: ObjectKind }
  | { type: "copy"; entityId: string }
);
export function screenPoint(
  m: Matrix,
  clientX: number,
  clientY: number,
): Point {
  const determinant = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12)
    throw Error("画布暂不可定位，请重新适应全场");
  const x = clientX - m.e,
    y = clientY - m.f;
  return {
    x: (m.d * x - m.c * y) / determinant,
    z: (-m.b * x + m.a * y) / determinant,
  };
}
export function fitViewport(width: number, depth: number): Viewport {
  const pad = Math.max(width, depth) * 0.04;
  return { x: -pad, z: -pad, width: width + 2 * pad, depth: depth + 2 * pad };
}
export function zoomViewport(
  v: Viewport,
  fit: Viewport,
  anchor: Point,
  factor: number,
): Viewport {
  const zoom = Math.max(0.25, Math.min(8, (fit.width / v.width) * factor));
  const width = fit.width / zoom,
    depth = fit.depth / zoom;
  return {
    x: anchor.x - ((anchor.x - v.x) * width) / v.width,
    z: anchor.z - ((anchor.z - v.z) * depth) / v.depth,
    width,
    depth,
  };
}
export function panViewport(start: Viewport, from: Point, to: Point): Viewport {
  return { ...start, x: start.x + (from.x - to.x), z: start.z + (from.z - to.z) };
}
export function focusViewport(fit: Viewport, o: Pick<RoomObject,"minX"|"maxX"|"minZ"|"maxZ">): Viewport {
  const zoom = Math.max(
    0.25,
    Math.min(
      8,
      Math.min(
        fit.width / (o.maxX - o.minX + 1.6),
        fit.depth / (o.maxZ - o.minZ + 1.6),
      ),
    ),
  );
  const width = fit.width / zoom,
    depth = fit.depth / zoom;
  return {
    x: (o.minX + o.maxX - width) / 2,
    z: (o.minZ + o.maxZ - depth) / 2,
    width,
    depth,
  };
}
export const roundPosition = (n: number) => Math.round(n * 1000) / 1000;
export function normalizeAngle(n: number) {
  const value =
    ((((n + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
  return ((Math.round(((value * 180) / Math.PI) * 10) / 10) * Math.PI) / 180;
}
export function transformFromPointer(
  o: RoomObject,
  from: Point,
  to: Point,
  rotate = false,
): Omit<Extract<ObjectCommand, { type: "TransformObject" }>, "baseRevision"> {
  const e = o.entity!;
  return {
    type: "TransformObject",
    entityId: o.entityId,
    name: e.name,
    x: rotate ? e.x : roundPosition(e.x + to.x - from.x),
    z: rotate ? e.z : roundPosition(e.z + to.z - from.z),
    rotationY: rotate
      ? normalizeAngle(
          e.rotationY -
            Math.atan2(to.z - e.z, to.x - e.x) +
            Math.atan2(from.z - e.z, from.x - e.x),
        )
      : e.rotationY,
  };
}
export function changedTransform(o: RoomObject, c: ObjectCommand) {
  if (c.type === "BatchTransformObject")
    return c.moves.some(m => {
      const current = m.entityId === o.entityId ? o.entity : undefined;
      return !current ||
        Math.abs(current.x - m.x) > 1e-9 ||
        Math.abs(current.z - m.z) > 1e-9 ||
        Math.abs(Math.atan2(Math.sin(current.rotationY - m.rotationY), Math.cos(current.rotationY - m.rotationY))) > 1e-9 ||
        current.name !== m.name;
    });
  if (c.type === "ArrangeObjects" || c.type === "CreateVenueLayout") return true;
  if (c.type === "ConfigureTable" && o.entity) return JSON.stringify(tableConfiguration(o.entity)) !== JSON.stringify(c.configuration);
  return (
    c.type !== "TransformObject" ||
    !o.entity ||
    Math.abs(o.entity.x - c.x) > 1e-9 ||
    Math.abs(o.entity.z - c.z) > 1e-9 ||
    Math.abs(
      Math.atan2(
        Math.sin(o.entity.rotationY - c.rotationY),
        Math.cos(o.entity.rotationY - c.rotationY),
      ),
    ) > 1e-9 ||
    o.entity.name !== c.name
  );
}
/** Visual projection only, including out-of-bounds positions. Never a validated business state. */
export function projectEdit(
  state: RoomState,
  c: ObjectCommand,
): readonly RoomObject[] {
  if (c.type === "CreateObject") return [...state.objects, c.object];
  if (c.type === "PasteObjects")
    return [...state.objects, ...c.items.map((i) => bounded(i.newId, i.entity))];
  if (c.type === "CreateVenueLayout") return [...state.objects, ...c.objects];
  if (c.type === "BatchTransformObject") {
    const moves = new Map(c.moves.map(m => [m.entityId, m]));
    return state.objects.map(o => {
      const m = moves.get(o.entityId);
      return !m || !o.entity ? o : bounded(o.entityId, { ...o.entity, x: m.x, z: m.z, rotationY: m.rotationY, name: m.name });
    });
  }
  if (c.type === "ArrangeObjects") {
    const original = state.objects.find(o => o.entityId === c.entityId);
    if (!original?.entity) return state.objects;
    const source = original.entity, count = c.rows * c.columns;
    const result = state.objects.map(o => o === original
      ? bounded(o.entityId, { ...source, x: c.x, z: c.z }) : o);
    let nextId = 0;
    for (let row = 0; row < c.rows; row++) for (let column = 0; column < c.columns; column++) {
      if (!row && !column) continue;
      const id = c.newIds[nextId++];
      result.push(bounded(id, {
        ...source, name: `${source.name.slice(0, 68)} R${row + 1}C${column + 1}`,
        x: c.x + column * c.spacingX, z: c.z + row * c.spacingZ, locked: false,
        seats: source.seats.map(s => ({ ...s, seatId: `${id}:${s.anchorId}`, locked: false })),
      }));
    }
    return result;
  }
  if (c.type === "BatchDeleteObjects") {
    const ids = new Set(c.entityIds);
    return state.objects.filter((o) => !ids.has(o.entityId));
  }
  const original = state.objects.find((o) => o.entityId === c.entityId);
  if (!original?.entity) return state.objects;
  if (c.type === "TransformObject")
    return state.objects.map((o) =>
      o === original
        ? bounded(o.entityId, {
            ...original.entity!,
            x: c.x,
            z: c.z,
            rotationY: c.rotationY,
            name: c.name,
          })
        : o,
    );
  if (c.type === "CopyObject") {
    const e = original.entity;
    return [
      ...state.objects,
      bounded(c.newId, {
        ...e,
        name: `${e.name.slice(0, 70)} 副本`,
        x: c.x,
        z: c.z,
        locked: false,
        seats: e.seats.map((s) => ({
          ...s,
          seatId: `${c.newId}:${s.anchorId}`,
          locked: false,
        })),
      }),
    ];
  }
  if (c.type === "ConfigureTable") return state.objects.map(o => o === original
    ? bounded(o.entityId, configuredEntity(o.entityId, o.entity!, c.configuration, slot => c.newAnchorIds[slot])) : o);
  return state.objects.filter((o) => o.entityId !== c.entityId);
}
export function placeCommand(
  state: RoomState,
  p: Placement,
  point: Point,
): ObjectCommand {
  const x = roundPosition(point.x),
    z = roundPosition(point.z);
  return p.type === "create"
    ? {
        type: "CreateObject",
        baseRevision: state.revision,
        object: createObject(p.kind, p.token, x, z),
      }
    : {
        type: "CopyObject",
        baseRevision: state.revision,
        entityId: p.entityId,
        newId: p.token,
        x,
        z,
      };
}
export function editFence(
  w: TemplateWorkspace,
  command: ObjectCommand,
): VenueEdit {
  return { activityId: w.activeId, workspaceRevision: w.revision, command };
}
export function isEditStale(w: TemplateWorkspace, c: VenueEdit) {
  return (
    w.activeId !== c.activityId ||
    w.revision !== c.workspaceRevision ||
    activeActivity(w).scene.revision !== c.command.baseRevision
  );
}
export function previewVenueEdit(
  w: TemplateWorkspace,
  c: VenueEdit,
  policy:CapacityPolicy=STANDARD_CAPACITY,
): RoomState {
  if (isEditStale(w, c)) throw new VenueOperationError("活动或场景修订已变化，请重新预览","STALE");
  const a = activeActivity(w),
    next = previewObject(a.scene, c.command,policy);
  guardActivityGeometry(a, { ...a, scene: next });
  return next;
}
export function commitVenueEdit(
  w: TemplateWorkspace,
  c: VenueEdit,
  canEdit: boolean,
  policy:CapacityPolicy=STANDARD_CAPACITY,
): TemplateWorkspace {
  if (!canEdit) throw new VenueOperationError("当前演示角色只读","READ_ONLY");
  previewVenueEdit(w, c,policy);
  const s = activeActivity(w).scene;
  if (c.command.type === "TransformObject" || c.command.type === "ConfigureTable") {
    const id = c.command.entityId;
    const original = s.objects.find((o) => o.entityId === id);
    if (original && !changedTransform(original, c.command)) return w;
  }
  return replaceActiveScene(w, commitObject(s, c.command, canEdit,policy));
}

/** Impact inspection deliberately does not commit or project a blocked deletion. */
export function tableSeatImpact(w: TemplateWorkspace, c: Extract<ObjectCommand, { type: "ConfigureTable" }>) {
  const a = activeActivity(w), o = a.scene.objects.find(o => o.entityId === c.entityId);
  if (!o?.entity) throw Error("桌组不存在");
  const next = configuredEntity(o.entityId, o.entity, c.configuration, slot => c.newAnchorIds[slot]);
  const describe = (s: typeof next.seats[number], i: number) => {
    const assignment = a.scene.assignments.find(a => a.seatId === s.seatId);
    return { seatId: s.seatId, label: seatCode(s, i), slot: seatSlot(next, s),
      reasons: [assignment ? `已分配 ${assignment.personId}${assignment.locked ? '（锁定安排）' : ''}` : '',
        s.locked ? '锁定席位' : '', a.operations?.policies[s.seatId] ? '禁用/保留配置引用' : ''].filter(Boolean) };
  };
  return { name: o.entity.name, entityId: o.entityId,
    before: tableConfiguration(o.entity), after: c.configuration,
    layoutLocked: o.entity.locked,
    ruleReferenced: !!a.operations?.rules.vipEntityIds.includes(o.entityId),
    added: next.seats.filter(s => !o.entity!.seats.some(n => n.seatId === s.seatId)).map(describe),
    retained: next.seats.filter(s => o.entity!.seats.some(n => n.seatId === s.seatId)).map(describe),
    removed: o.entity.seats.map(describe).filter(s => !next.seats.some(n => n.seatId === s.seatId)),
  };
}
