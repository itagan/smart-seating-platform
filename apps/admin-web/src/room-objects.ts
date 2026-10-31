import { configuredEntity, tableSlots, seatSlot } from "./table-configuration";
import { makeDefinition, type Kind } from "./domain";
import {
  previewRoom,
  geometrySnapshot,
  trackOverrides,
  protectGeometry,
  type RoomObject,
  type RoomState,
  type RoomEntity,
  type ObjectKind,
  type TableConfiguration,
} from "./room-core";
export const objectKinds: ObjectKind[] = [
  "圆桌",
  "长桌",
  "U 型",
  "课桌式",
  "剧院式",
  "舞台",
  "大屏",
  "讲台",
];
export type ObjectCommand = { baseRevision: number } & (
  | { type: "CreateObject"; object: RoomObject }
  | {
      type: "TransformObject";
      entityId: string;
      x: number;
      z: number;
      rotationY: number;
      name: string;
    }
  | {
      type: "CopyObject";
      entityId: string;
      newId: string;
      x: number;
      z: number;
    }
  | { type: "ConfigureTable"; entityId: string; configuration: TableConfiguration; newAnchorIds: Record<string, string> }
  | { type: "DeleteObject"; entityId: string }
);
export function worldPoint(e: RoomEntity, x: number, z: number) {
  return {
    x: e.x + x * Math.cos(e.rotationY) + z * Math.sin(e.rotationY),
    z: e.z - x * Math.sin(e.rotationY) + z * Math.cos(e.rotationY),
  };
}
export function bounded(entityId: string, entity: RoomEntity): RoomObject {
  const points = [
    ...[-1, 1].flatMap((x) =>
      [-1, 1].map((z) =>
        worldPoint(entity, (x * entity.width) / 2, (z * entity.depth) / 2),
      ),
    ),
    ...entity.seats.flatMap((s) =>
      [-0.25, 0.25].flatMap((x) =>
        [-0.25, 0.25].map((z) => worldPoint(entity, s.x + x, s.z + z)),
      ),
    ),
  ];
  return {
    entityId,
    entity,
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
    minZ: Math.min(...points.map((p) => p.z)),
    maxZ: Math.max(...points.map((p) => p.z)),
    topY: Math.max(entity.height, entity.seats.length ? 0.9 : 0),
  };
}
/** R8 engineering synthetic meter presets. Reuses parameter shapes, never calibrates legacy scene coordinates. */
export function createObject(
  kind: ObjectKind,
  id: string,
  x = 5,
  z = 5,
): RoomObject {
  if (!objectKinds.includes(kind)) throw Error("不支持的对象类型");
  const isTable = objectKinds.indexOf(kind) < 5;
  const d = isTable ? makeDefinition(kind as Kind) : null;
  const sizes =
    kind === "舞台"
      ? [6, 2, 0.4]
      : kind === "大屏"
        ? [4, 0.3, 2.5]
        : kind === "讲台"
          ? [0.8, 0.6, 1.2]
          : [d!.width, d!.depth, 0.75];
  return bounded(id, {
    kind,
    name: `${kind} ${id.slice(0, 6)}`,
    x,
    z,
    rotationY: 0,
    width: sizes[0],
    depth: sizes[1],
    height: kind === "剧院式" ? 0.9 : sizes[2],
    templateVersionId: `synthetic-${kind}-v1`,
    source: "SYNTHETIC",
    locked: false,
    seats: d
      ? d.anchors.map((a) => ({
          seatId: `${id}:${a.id}`,
          anchorId: a.id,
          locked: false,
          x: a.x,
          z: a.y,
        }))
      : [],
  });
}
export function validateObjects(
  state: RoomState,
  objects: readonly RoomObject[],
) {
  if (!state.room) throw Error("请先确认创建房间");
  if (objects.length > 200) throw Error("本轮原型最多200个对象");
  if (new Set(objects.map((o) => o.entityId)).size !== objects.length)
    throw Error("对象身份重复");
  for (const o of objects) {
    const e = o.entity;
    if (!e) continue;
    if (
      !o.entityId ||
      !objectKinds.includes(e.kind) ||
      !e.name.trim() ||
      e.name.length > 80 ||
      e.source !== "SYNTHETIC" ||
      ![e.x, e.z, e.rotationY, e.width, e.depth, e.height].every(
        Number.isFinite,
      ) ||
      e.width <= 0 ||
      e.depth <= 0 ||
      e.height <= 0 ||
      Math.abs(e.rotationY) > Math.PI
    )
      throw Error("对象名称、来源或位置角度不合法");
    const preset = createObject(e.kind, o.entityId, e.x, e.z).entity!;
    if (e.tableConfiguration) {
      tableSlots(e.kind, e.tableConfiguration);
      const expected = configuredEntity(o.entityId, e, e.tableConfiguration, () => "");
      if (e.templateVersionId !== preset.templateVersionId || e.height !== preset.height ||
        e.width !== expected.width || e.depth !== expected.depth ||
        new Set(e.seats.map(s => s.anchorId)).size !== e.seats.length ||
        new Set(e.seats.map(s => seatSlot(e, s))).size !== e.seats.length ||
        e.seats.length !== expected.seats.length || e.seats.some((s, i) => {
          const n = expected.seats[i];
          return !n || s.seatId !== `${o.entityId}:${s.anchorId}` ||
            s.slot !== n.slot || s.code !== n.code || s.x !== n.x || s.z !== n.z;
        }))
        throw Error("桌型配置与尺寸/锚点/编号不一致");
    } else if (
      e.templateVersionId !== preset.templateVersionId ||
      e.width !== preset.width ||
      e.depth !== preset.depth ||
      e.height !== preset.height ||
      e.seats.length !== preset.seats.length ||
      e.seats.some(
        (s, i) =>
          s.slot !== undefined || s.code !== undefined ||
          s.anchorId !== preset.seats[i]?.anchorId ||
          s.seatId !== `${o.entityId}:${s.anchorId}` ||
          s.x !== preset.seats[i]?.x ||
          s.z !== preset.seats[i]?.z,
      )
    )
      throw Error("本轮只支持固定合成参数预设");
    if (e.seats.some((s) => !s.seatId || ![s.x, s.z].every(Number.isFinite)))
      throw Error("席位锚点不合法");
  }
  protectGeometry(state, objects);
  previewRoom(
    { ...state, objects },
    { type: "ConfigureRoom", baseRevision: state.revision, room: state.room },
  );
}
export function previewObject(state: RoomState, c: ObjectCommand): RoomState {
  if (c.baseRevision !== state.revision)
    throw Error("对象输入修订已过期，请按当前修订重新预览");
  let objects = structuredClone(state.objects) as RoomObject[];
  if (c.type === "CreateObject") {
    const known = [
      ...state.objects,
      ...state.history.flatMap((h) => h.objects),
    ].flatMap((o) => [
      o.entityId,
      ...(o.entity?.seats.map((s) => s.seatId) || []),
    ]);
    if (
      state.usedEntityIds.includes(c.object.entityId) ||
      known.includes(c.object.entityId)
    )
      throw Error("对象身份已使用，不能复用");
    if (!c.object.entity) throw Error("缺少对象参数");
    if (
      c.object.entity.seats.some(
        (s) =>
          known.includes(s.seatId) ||
          s.seatId !== `${c.object.entityId}:${s.anchorId}`,
      )
    )
      throw Error("席位身份已使用或来源不合法");
    objects.push(bounded(c.object.entityId, structuredClone(c.object.entity)));
  } else {
    const o = objects.find((o) => o.entityId === c.entityId);
    if (!o?.entity) throw Error("对象不存在或不可编辑");
    const e = o.entity;
    if (c.type === "DeleteObject") objects = objects.filter((n) => n !== o);
    else if (c.type === "TransformObject")
      objects = objects.map((n) =>
        n === o
          ? bounded(o.entityId, {
              ...e,
              x: c.x,
              z: c.z,
              rotationY: c.rotationY,
              name: c.name,
            })
          : n,
      );
    else if (c.type === "ConfigureTable") {
      const known = new Set([...(state.usedSeatIds || []), ...state.objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || []),
        ...state.history.flatMap(h => h.objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || []))]);
      const entity = configuredEntity(o.entityId, e, c.configuration, slot => {
        const anchor = c.newAnchorIds[slot];
        if (!anchor || known.has(`${o.entityId}:${anchor}`)) throw Error("新增席位须使用未用过的锚点身份");
        return anchor;
      });
      objects = objects.map(n => n === o ? bounded(o.entityId, entity) : n);
    } else {
      if (
        state.usedEntityIds.includes(c.newId) ||
        [...state.objects, ...state.history.flatMap((h) => h.objects)].some(
          (n) => n.entityId === c.newId,
        )
      )
        throw Error("复制对象身份已使用");
      objects.push(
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
      );
    }
  }
  validateObjects(state, objects);
  return { ...state, objects };
}
export function commitObject(
  state: RoomState,
  c: ObjectCommand,
  canEdit: boolean,
): RoomState {
  if (!canEdit) throw Error("当前演示角色只读");
  let next = previewObject(state, c);
  if (c.type === "CopyObject") {
    const copied = next.objects.find((o) => o.entityId === c.newId)!.entity!;
    const source = state.bindings.find(
      (b) =>
        b.scope === "TABLE" &&
        b.keys.some((key) => b.itemIds[key] === c.entityId),
    );
    if (source) {
      const key = source.keys[0],
        binding = structuredClone(source);
      binding.id = `table:${c.newId}`;
      binding.itemIds = { [key]: c.newId };
      binding.placement = { x: c.x, z: c.z };
      binding.overrides.items = {
        [key]: { name: copied.name, rotationY: copied.rotationY, ...(copied.tableConfiguration ? { tableConfiguration: structuredClone(copied.tableConfiguration) } : {}) },
      };
      next = { ...next, bindings: [...next.bindings, binding] };
    }
  }
  return trackOverrides(state, {
    ...next,
    revision: state.revision + 1,
    usedEntityIds: [
      ...new Set([
        ...state.usedEntityIds,
        ...next.objects.map((o) => o.entityId),
      ]),
    ],
    usedSeatIds: [...new Set([...(state.usedSeatIds || []), ...state.objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || []), ...next.objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || [])])],
    history: [...state.history, geometrySnapshot(state)],
  });
}
/** Explicit local test fixture only; cannot overwrite user objects or import legacy people. */
export function protectedExample(
  state: RoomState,
  canEdit: boolean,
): RoomState {
  if (
    !canEdit ||
    !state.room ||
    state.objects.length ||
    state.assignments.length
  )
    throw Error("仅可在可编辑的空房间载入保护样例");
  const o = createObject("圆桌", crypto.randomUUID());
  o.entity!.seats[0].locked = true;
  const next = commitObject(
    state,
    { type: "CreateObject", baseRevision: state.revision, object: o },
    true,
  );
  return {
    ...next,
    assignments: [
      {
        personId: "r8-demo-person",
        seatId: o.entity!.seats[0].seatId,
        locked: true,
      },
    ],
  };
}

export function bodyParts(e: RoomEntity) {
  if (e.kind === "圆桌" || e.kind === "剧院式") return [];
  if (e.kind === "U 型")
    return [
      { x: -1.2, z: 0, width: 0.25, depth: 1.2 },
      { x: 1.2, z: 0, width: 0.25, depth: 1.2 },
      { x: 0, z: 0.475, width: 2.65, depth: 0.25 },
    ];
  if (e.kind === "课桌式")
    return [
      { x: 0, z: -0.45, width: e.width, depth: 0.3 },
      { x: 0, z: 0.45, width: e.width, depth: 0.3 },
    ];
  return [{ x: 0, z: 0, width: e.width, depth: e.depth }];
}
