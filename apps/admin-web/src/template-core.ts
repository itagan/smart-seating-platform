import { configuredEntity, tableConfiguration, configurationLabel, seatCode } from "./table-configuration";
/** R9 session-only configuration. No renderer, framework, storage or service dependencies. */
import {
  emptyRoomState,
  geometrySnapshot,
  type RoomConfig,
  type ItemConfig,
  type RoomState,
  type TemplateBinding,
} from "./room-core";
import { createObject, bounded, validateObjects } from "./room-objects";
import { validateSpaceFeatures } from "./space-features";
export type TemplateItem = ItemConfig & { key: string };
export type TemplateVersion = {
  templateId: string;
  versionId: string;
  version: number;
  kind: "VENUE" | "TABLE";
  name: string;
  room: RoomConfig | null;
  items: readonly TemplateItem[];
};
import { guardActivityGeometry, type ActivityOperations } from "./activity-core";
export type LocalActivity = { id: string; name: string; scene: RoomState; operations?: ActivityOperations };
export type TemplateWorkspace = {
  revision: number;
  templates: readonly TemplateVersion[];
  activities: readonly LocalActivity[];
  activeId: string;
};
export const emptyTemplateWorkspace = (): TemplateWorkspace => ({
  revision: 0,
  templates: [],
  activities: [
    { id: "initial-activity", name: "原型活动 A", scene: emptyRoomState() },
  ],
  activeId: "initial-activity",
});
export const activeActivity = (w: TemplateWorkspace) => {
  const a = w.activities.find((a) => a.id === w.activeId);
  if (!a) throw Error("当前活动不存在");
  return a;
};
export function replaceActiveScene(
  w: TemplateWorkspace,
  scene: RoomState,
): TemplateWorkspace {
  if (
    scene.room &&
    activeActivity(w).scene.room &&
    scene.room.roomId !== activeActivity(w).scene.room!.roomId
  )
    throw Error("活动房间身份已变化");
  if (scene.revision !== activeActivity(w).scene.revision + 1)
    throw Error("场景输入修订已变化");
  guardActivityGeometry(activeActivity(w), { ...activeActivity(w), scene });
  return {
    ...w,
    revision: w.revision + 1,
    activities: w.activities.map((a) =>
      a.id === w.activeId ? { ...a, scene } : a,
    ),
  };
}
export function switchActivity(
  w: TemplateWorkspace,
  id: string,
): TemplateWorkspace {
  if (!w.activities.some((a) => a.id === id)) throw Error("活动不存在");
  return { ...w, revision: w.revision + 1, activeId: id };
}
/** Explicit local test data; never substitutes for the R10 participant workflow. */
export function protectTemplateInstance(
  w: TemplateWorkspace,
  bindingId: string,
  canEdit: boolean,
): TemplateWorkspace {
  if (!canEdit) throw Error("当前演示角色只读");
  const scene = clone(activeActivity(w).scene),
    binding = scene.bindings.find((b) => b.id === bindingId);
  if (scene.assignments.length || !binding)
    throw Error("仅可在无分配的模板实例载入保护样例");
  const object = scene.objects.find(
    (o) =>
      binding.keys.some((key) => binding.itemIds[key] === o.entityId) &&
      o.entity?.seats.length,
  );
  if (!object?.entity) throw Error("该来源没有可用席位");
  const seat = object.entity.seats[0];
  seat.locked = true;
  scene.assignments = [
    {
      personId: `r9-demo-person:${w.activeId}`,
      seatId: seat.seatId,
      locked: true,
    },
  ];
  scene.revision++;
  return replaceActiveScene(w, scene);
}
type Fence = {
  activityId: string;
  baseRevision: number;
  baseSceneRevision: number;
};
export type TemplateCommand = Fence &
  (
    | {
        type: "SaveTemplate";
        templateId: string;
        versionId: string;
        expectedVersion: number;
        kind: "VENUE" | "TABLE";
        name: string;
        entityId?: string;
      }
    | {
        type: "CreateActivity";
        versionId: string;
        activityIdNew: string;
        roomId: string;
        entityIds: Record<string, string>;
        name: string;
      }
    | {
        type: "PlaceTable";
        versionId: string;
        entityId: string;
        x: number;
        z: number;
      }
    | {
        type: "UpgradeTemplate";
        bindingId: string;
        versionId: string;
        entityIds: Record<string, string>;
      }
    | { type: "ResetOverrides"; bindingId: string }
  );
type Intent<T> = T extends Fence ? Omit<T, keyof Fence> : never;
export type TemplateIntent = Intent<TemplateCommand>;
export type TemplateImpact = {
  added: string[];
  removed: string[];
  changed: string[];
  adopted: string[];
  retained: string[];
  roomChanges: string[];
  seatChanges: string[];
  cleared: number;
  label: string;
};
export type TemplatePreview = {
  workspace: TemplateWorkspace;
  scene: RoomState;
  impact: TemplateImpact;
  version?: TemplateVersion;
  sceneChanged: boolean;
  newActivity: boolean;
};
const clone = <T>(x: T): T => structuredClone(x);
function freeze<T>(x: T): T {
  if (x && typeof x === "object") {
    Object.values(x).forEach((v) => freeze(v));
    Object.freeze(x);
  }
  return x;
}
function name(value: string) {
  if (!value.trim() || value.length > 80) throw Error("名称须为1–80字");
  return value.trim();
}
export function versionById(w: TemplateWorkspace, id: string) {
  const v = w.templates.find((v) => v.versionId === id);
  if (!v) throw Error("模板版本不存在");
  return v;
}
function ids(w: TemplateWorkspace) {
  return new Set(
    w.activities.flatMap((a) => [
      a.id,
      a.scene.room?.roomId || "",
      ...a.scene.usedEntityIds,
      ...a.scene.objects.map((o) => o.entityId),
      ...a.scene.history.flatMap((h) => [
        h.room?.roomId || "",
        ...h.objects.map((o) => o.entityId),
      ]),
    ]),
  );
}
function fresh(w: TemplateWorkspace, values: string[]) {
  const used = ids(w);
  if (
    values.some((id) => !id || used.has(id)) ||
    new Set(values).size !== values.length
  )
    throw Error("新实例身份重复或已使用");
}
function roomConfig(s: RoomState): RoomConfig {
  if (!s.room) throw Error("请先确认房间");
  const r = s.room;
  return {
    name: r.name,
    width: r.width,
    depth: r.depth,
    height: r.height,
    source: r.source,
    sourceDetail: r.sourceDetail,
    templateVersionId: r.templateVersionId,
    coordinateSystem: r.coordinateSystem,
    origin: r.origin,
  };
}
function itemConfig(
  o: RoomState["objects"][number],
  key: string,
): TemplateItem {
  const e = o.entity;
  if (!e) throw Error("只支持已登记参数的对象");
  return {
    key,
    kind: e.kind,
    name: e.name,
    x: e.x,
    z: e.z,
    rotationY: e.rotationY,
    presetVersionId: e.templateVersionId,
    ...(e.tableConfiguration ? { tableConfiguration: clone(e.tableConfiguration) } : {}),
  };
}
function materialize(
  item: TemplateItem,
  id: string,
  placement?: { x: number; z: number },
) {
  const object = createObject(
    item.kind,
    id,
    placement?.x ?? item.x,
    placement?.z ?? item.z,
  );
  if (item.presetVersionId !== object.entity!.templateVersionId)
    throw Error("预设来源版本不受支持");
  const entity = { ...object.entity!, name: item.name, rotationY: item.rotationY };
  // Template-local slots describe topology; new instances use fresh entity-scoped seats.
  return bounded(id, item.tableConfiguration
    ? configuredEntity(id, entity, item.tableConfiguration, slot => `template-${slot}`)
    : entity);

}
function verifyVersion(v: TemplateVersion) {
  if (
    !v.templateId ||
    !v.versionId ||
    !Number.isInteger(v.version) ||
    v.version < 1
  )
    throw Error("模板版本不合法");
  name(v.name);
  if (
    new Set(v.items.map((i) => i.key)).size !== v.items.length ||
    v.items.some((i) => !i.key)
  )
    throw Error("模板局部身份重复");
  if (
    v.kind === "TABLE" &&
    (v.room ||
      v.items.length !== 1 ||
      !["圆桌", "长桌", "U 型", "课桌式", "剧院式"].includes(v.items[0].kind))
  )
    throw Error("仅可保存五类受支持桌型");
  if (v.kind === "VENUE" && !v.room) throw Error("场馆模板缺少房间");
  const base = emptyRoomState(),
    objects = v.items.map((i) =>
      materialize(
        i,
        `validation:${i.key}`,
        v.kind === "TABLE" ? { x: 5, z: 5 } : undefined,
      ),
    );
  const room = v.room
    ? { ...v.room, roomId: "validation-room" }
    : { ...roomConfigForTable(), roomId: "validation-room" };
  validateObjects({ ...base, room, objects }, objects);
}
function roomConfigForTable() {
  return {
    name: "预设校验空间",
    width: 18,
    depth: 12.5,
    height: 4.5,
    source: "SYNTHETIC" as const,
    sourceDetail: "R9 工程合成桌型校验空间，非实测",
    templateVersionId: "synthetic-room-v1" as const,
    coordinateSystem: "Y_UP_METERS" as const,
    origin: "NORTHWEST_FLOOR" as const,
  };
}
function overrideCount(b: TemplateBinding) {
  return (
    Object.keys(b.overrides.room).length +
    Object.values(b.overrides.items).reduce(
      (n, p) => n + (p === null ? 1 : Object.keys(p).length),
      0,
    )
  );
}
export function bindingSummary(b: TemplateBinding) {
  return `${b.scope === "VENUE" ? "场馆" : "桌型"} v${b.version} · ${overrideCount(b)} 项覆盖`;
}
const labels: Record<string, string> = {
  name: "名称",
  width: "宽 X",
  depth: "进深 Z",
  height: "高 Y",
  source: "尺寸来源",
  sourceDetail: "来源说明",
  x: "X",
  z: "Z",
  rotationY: "朝向",
  tableConfiguration: "桌型/席位/编号",
};
function display(key: string, value: unknown) {
  if (value === undefined || value === null) return key === "tableConfiguration" ? "固定预设" : "无";
  if (key === "tableConfiguration") return configurationLabel(value as NonNullable<ItemConfig["tableConfiguration"]>);
  if (key === "rotationY")
    return `${Number(((Number(value) * 180) / Math.PI).toFixed(1))}°`;
  if (value === "SYNTHETIC") return "合成尺寸";
  if (value === "USER_UNVERIFIED") return "用户录入·待核验";
  return String(value);
}
function changes(
  before: object | null | undefined,
  after: object | null | undefined,
  fields: string[],
) {
  return fields
    .filter(
      (k) =>
        JSON.stringify((before as Record<string, unknown> | null)?.[k]) !==
        JSON.stringify((after as Record<string, unknown> | null)?.[k]),
    )
    .map(
      (k) =>
        `${labels[k] || k} ${display(k, (before as Record<string, unknown> | null)?.[k])} → ${display(k, (after as Record<string, unknown> | null)?.[k])}`,
    );
}
export function describeOverrides(b: TemplateBinding, scene: RoomState) {
  return [
    ...Object.entries(b.overrides.room).map(
      ([key, value]) => `房间${labels[key] || key}=${display(key, value)}`,
    ),
    ...Object.entries(b.overrides.items).map(
      ([key, patch]) =>
        `${scene.objects.find((o) => o.entityId === b.itemIds[key])?.entity?.name || "来源对象"}：${
          patch === null
            ? "已在实例删除"
            : Object.entries(patch)
                .map(([k, v]) => `${labels[k] || k}=${display(k, v)}`)
                .join(" / ")
        }`,
    ),
  ];
}
function impact(
  before: RoomState,
  after: RoomState,
  label: string,
): TemplateImpact {
  const added = after.objects
      .filter((o) => !before.objects.some((n) => n.entityId === o.entityId))
      .map((o) => o.entity?.name || o.entityId),
    removed = before.objects
      .filter((o) => !after.objects.some((n) => n.entityId === o.entityId))
      .map((o) => o.entity?.name || o.entityId);
  const changed = after.objects
    .filter((o) => {
      const old = before.objects.find((n) => n.entityId === o.entityId);
      return old && JSON.stringify(old) !== JSON.stringify(o);
    })
    .map(
      (o) =>
        `${o.entity?.name || o.entityId}：${changes(before.objects.find((n) => n.entityId === o.entityId)?.entity, o.entity, ["name", "x", "z", "rotationY", "tableConfiguration"]).join("；")}`,
    );
  const roomChanges = changes(before.room, after.room, [
    "name",
    "width",
    "depth",
    "height",
    "source",
    "sourceDetail",
  ]);
  return {
    added,
    removed,
    changed,
    adopted: after.bindings
      .filter((b) => b.scope === "VENUE")
      .flatMap((b) =>
        b.keys
          .filter(
            (key) =>
              !before.bindings
                .find((old) => old.id === b.id)
                ?.keys.includes(key) &&
              before.objects.some((o) => o.entityId === b.itemIds[key]),
          )
          .map(
            (key) =>
              before.objects.find((o) => o.entityId === b.itemIds[key])!.entity
                ?.name || b.itemIds[key],
          ),
      ),
    roomChanges,
    seatChanges: [...new Set([...before.objects.map(o => o.entityId), ...after.objects.map(o => o.entityId)])].flatMap(id => {
      const old = before.objects.find(o => o.entityId === id)?.entity, next = after.objects.find(o => o.entityId === id)?.entity;
      if (JSON.stringify(old?.seats) === JSON.stringify(next?.seats)) return [];
      const a = old?.seats || [], b = next?.seats || [];
      const describe = (s: typeof a[number], i: number) => `${seatCode(s, i)}（${s.seatId}）`;
      return [`${next?.name || old?.name}（${id}）：新增 ${b.filter(s => !a.some(n => n.seatId === s.seatId)).map(describe).join('、') || '无'}；保留 ${b.filter(s => a.some(n => n.seatId === s.seatId)).map(describe).join('、') || '无'}；移除 ${a.filter(s => !b.some(n => n.seatId === s.seatId)).map(describe).join('、') || '无'}`];
    }),
    retained: after.bindings
      .filter((b) => overrideCount(b))
      .map(
        (b) =>
          `${bindingSummary(b)}：${describeOverrides(b, after).join("；")}`,
      ),
    cleared: 0,
    label,
  };
}
function applyBinding(
  w: TemplateWorkspace,
  scene: RoomState,
  b: TemplateBinding,
  target: TemplateVersion,
  newIds: Record<string, string>,
  reset: boolean,
): RoomState {
  if (target.templateId !== b.templateId || target.kind !== b.scope)
    throw Error("所选版本与当前来源不匹配");
  const previous = versionById(w, b.versionId),
    binding = clone(b);
  if (reset) binding.overrides = { room: {}, items: {} };
  const adopted = new Set<string>();
  if (b.scope === "VENUE")
    for (const item of target.items) {
      if (b.keys.includes(item.key)) continue;
      const local = scene.objects.find(
        (o) => o.entityId === (binding.itemIds[item.key] || item.key),
      )?.entity;
      if (!local) continue;
      if (
        local.kind !== item.kind ||
        local.templateVersionId !== item.presetVersionId
      )
        throw Error("本地对象与新增来源预设不兼容");
      const id = scene.objects.find((o) => o.entity === local)!.entityId;
      binding.itemIds[item.key] = id;
      adopted.add(id);
      binding.overrides.items[item.key] = {
        name: local.name,
        x: local.x,
        z: local.z,
        rotationY: local.rotationY,
        ...(local.tableConfiguration ? { tableConfiguration: clone(local.tableConfiguration) } : {}),
      };
    }
  const freshIds = target.items
    .filter((i) => !binding.itemIds[i.key])
    .map((i) => newIds[i.key]);
  fresh(w, freshIds);
  for (const item of target.items) {
    if (!binding.itemIds[item.key])
      binding.itemIds[item.key] = newIds[item.key];
  }
  for (const old of previous.items) {
    if (
      !target.items.some((i) => i.key === old.key) &&
      binding.overrides.items[old.key] &&
      Object.keys(binding.overrides.items[old.key]!).length
    )
      throw Error("模板删除了有局部覆盖的对象，请先重置该来源覆盖后重新升级");
  }
  const managed = new Set([...b.keys.map((key) => b.itemIds[key]), ...adopted]),
    objects = scene.objects.filter((o) => !managed.has(o.entityId));
  for (const item of target.items) {
    const patch = binding.overrides.items[item.key];
    if (patch === null) continue;
    const id = binding.itemIds[item.key],
      object = materialize(item, id, b.placement),
      e = object.entity!,
      old = scene.objects.find((o) => o.entityId === id)?.entity;
    let effective = { ...e, ...patch, locked: old?.locked || false };
    const allocate = (slot: string) => {
      let anchor = `template-${slot}-r${scene.revision + 1}`;
      const used = new Set([...(scene.usedSeatIds || []), ...scene.history.flatMap(h => h.objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || []))]);
      while (used.has(`${id}:${anchor}`)) anchor += "-new";
      return anchor;
    };
    if (old && (e.kind === "圆桌" || e.kind === "长桌")) {
      // Source parameters and explicit overrides use the instance's surviving semantic slots.
      const configuration = effective.tableConfiguration || tableConfiguration(e);
      effective = configuredEntity(id, { ...old, ...effective, seats: old.seats }, configuration, allocate);
    } else if (effective.tableConfiguration) {
      effective = configuredEntity(id, effective, effective.tableConfiguration, allocate);
    }
    objects.push(bounded(id, {
      ...effective,
      seats: effective.seats.map(s => ({ ...s, locked: old?.seats.find(n => n.seatId === s.seatId)?.locked || false })),
    }));
  }
  binding.version = target.version;
  binding.versionId = target.versionId;
  binding.keys = target.items.map((i) => i.key);
  const room =
    b.scope === "VENUE"
      ? {
          ...target.room!,
          ...binding.overrides.room,
          roomId: scene.room!.roomId,
        }
      : scene.room;
  const order = new Map(scene.objects.map((o, i) => [o.entityId, i]));
  objects.sort(
    (a, b) =>
      (order.get(a.entityId) ?? Number.MAX_SAFE_INTEGER) -
      (order.get(b.entityId) ?? Number.MAX_SAFE_INTEGER),
  );
  const next = {
    ...scene,
    room,
    objects,
    bindings: scene.bindings
      .filter(
        (old) =>
          old.id === b.id ||
          !old.keys.some((key) => adopted.has(old.itemIds[key])),
      )
      .map((old) => (old.id === b.id ? binding : old)),
  };
  validateObjects({ ...scene, room }, objects);
  if (b.scope === "VENUE") validateSpaceFeatures(room!, scene.features || []);
  return next;
}
/** 撤销历史操作标签：模板提交路径的意图描述。 */
function templateHistoryLabel(command: TemplateCommand): string {
  if (command.type === "PlaceTable") return `放置模板桌组 ${command.versionId.slice(0, 6)}`;
  if (command.type === "UpgradeTemplate") return "升级模板实例";
  if (command.type === "SaveTemplate") return "保存模板版本";
  if (command.type === "ResetOverrides") return "重置模板覆盖";
  return "模板操作";
}

export function previewTemplate(
  w: TemplateWorkspace,
  c: TemplateCommand,
): TemplatePreview {
  const current = activeActivity(w),
    before = current.scene;
  if (
    c.activityId !== w.activeId ||
    c.baseRevision !== w.revision ||
    c.baseSceneRevision !== before.revision
  )
    throw Error("活动或模板输入修订已过期，请按当前修订重新预览");
  let scene = before,
    workspace = w,
    version: TemplateVersion | undefined,
    sceneChanged = false,
    newActivity = false,
    label = "";
  if (c.type === "SaveTemplate") {
    if (!before.room) throw Error("请先确认房间");
    if (
      w.templates.some(
        (v) =>
          v.kind === c.kind &&
          v.templateId !== c.templateId &&
          v.name === name(c.name),
      )
    )
      throw Error("同名模板已存在，请另取名称或保存该模板新版本");
    const family = w.templates.filter((v) => v.templateId === c.templateId),
      last = family.at(-1);
    if ((last?.version || 0) !== c.expectedVersion)
      throw Error("模板最新版本已变化");
    if (
      w.templates.some((v) => v.versionId === c.versionId) ||
      !c.versionId ||
      !c.templateId
    )
      throw Error("模板身份已使用或为空");
    if (last && last.kind !== c.kind) throw Error("不能改变模板类别");
    const source = before.bindings.find(
      (b) => b.templateId === c.templateId && b.scope === c.kind,
    );
    const objects =
      c.kind === "VENUE"
        ? before.objects
        : before.objects.filter((o) => o.entityId === c.entityId);
    if (c.kind === "TABLE" && objects.length !== 1)
      throw Error("请选择一个桌组");
    const items = objects.map((o) => {
      const key =
        c.kind === "TABLE"
          ? "table"
          : source?.keys.find((key) => source.itemIds[key] === o.entityId) ||
            o.entityId;
      const item = itemConfig(o, key);
      return c.kind === "TABLE" ? { ...item, x: 0, z: 0 } : item;
    });
    version = {
      templateId: c.templateId,
      versionId: c.versionId,
      version: (last?.version || 0) + 1,
      kind: c.kind,
      name: name(c.name),
      room: c.kind === "VENUE" ? roomConfig(before) : null,
      items,
    };
    if (
      family.some((v) =>
        v.items.some((i) =>
          items.some((n) => n.key === i.key && n.kind !== i.kind),
        ),
      )
    )
      throw Error("预设类型改变需新增对象或另存模板");
    verifyVersion(version);
    version = freeze(version);
    workspace = { ...w, templates: [...w.templates, version] };
    label = `保存${c.kind === "VENUE" ? "场馆" : "桌型"}模板 ${version.name} v${version.version}`;
  } else if (c.type === "CreateActivity") {
    if (w.activities.some((a) => a.name === name(c.name)))
      throw Error("同名活动已存在，请修改新活动名称");
    version = versionById(w, c.versionId);
    verifyVersion(version);
    if (version.kind !== "VENUE") throw Error("新活动需要场馆模板");
    fresh(w, [
      c.activityIdNew,
      c.roomId,
      ...version.items.map((i) => c.entityIds[i.key]),
    ]);
    const objects = version.items.map((i) =>
      materialize(i, c.entityIds[i.key]),
    );
    const binding: TemplateBinding = {
      id: `venue:${c.activityIdNew}`,
      templateId: version.templateId,
      versionId: version.versionId,
      version: version.version,
      scope: "VENUE",
      keys: version.items.map((i) => i.key),
      itemIds: Object.fromEntries(
        version.items.map((i) => [i.key, c.entityIds[i.key]]),
      ),
      overrides: { room: {}, items: {} },
    };
    scene = {
      ...emptyRoomState(),
      room: { ...clone(version.room!), roomId: c.roomId },
      objects,
      bindings: [binding],
      usedEntityIds: objects.map((o) => o.entityId),
    };
    validateObjects(scene, objects);
    workspace = {
      ...w,
      activeId: c.activityIdNew,
      activities: [
        ...w.activities,
        { id: c.activityIdNew, name: name(c.name), scene },
      ],
    };
    newActivity = true;
    label = `从 ${version.name} v${version.version} 新建活动 ${name(c.name)}`;
  } else if (c.type === "PlaceTable") {
    version = versionById(w, c.versionId);
    verifyVersion(version);
    if (version.kind !== "TABLE") throw Error("请选择桌型模板");
    if (!before.room) throw Error("请先确认房间");
    fresh(w, [c.entityId]);
    const item = version.items[0],
      object = materialize(item, c.entityId, { x: c.x, z: c.z }),
      binding: TemplateBinding = {
        id: `table:${c.entityId}`,
        templateId: version.templateId,
        versionId: version.versionId,
        version: version.version,
        scope: "TABLE",
        keys: [item.key],
        itemIds: { [item.key]: c.entityId },
        placement: { x: c.x, z: c.z },
        overrides: { room: {}, items: {} },
      };
    scene = {
      ...before,
      objects: [...before.objects, object],
      bindings: [...before.bindings, binding],
    };
    validateObjects(before, scene.objects);
    sceneChanged = true;
    label = `添加桌型 ${version.name} v${version.version}`;
  } else {
    const binding = before.bindings.find((b) => b.id === c.bindingId);
    if (!binding) throw Error("当前来源不存在");
    version = versionById(
      w,
      c.type === "ResetOverrides" ? binding.versionId : c.versionId,
    );
    verifyVersion(version);
    if (c.type === "UpgradeTemplate" && version.version <= binding.version)
      throw Error("请选择同一模板的较新版本");
    scene = applyBinding(
      w,
      before,
      binding,
      version,
      c.type === "UpgradeTemplate" ? c.entityIds : {},
      c.type === "ResetOverrides",
    );
    sceneChanged = true;
    label =
      c.type === "ResetOverrides"
        ? "重置当前来源覆盖"
        : `升级来源 v${binding.version} → v${version.version}`;
  }
  const result = impact(newActivity ? emptyRoomState() : before, scene, label);
  if (c.type === "SaveTemplate") {
    const last = w.templates
      .filter((v) => v.templateId === c.templateId)
      .at(-1);
    result.added = version!.items
      .filter((i) => !last?.items.some((o) => o.key === i.key))
      .map((i) => i.name);
    result.removed =
      last?.items
        .filter((i) => !version!.items.some((o) => o.key === i.key))
        .map((i) => i.name) || [];
    result.changed = version!.items.flatMap((i) => {
      const old = last?.items.find((n) => n.key === i.key);
      return old && JSON.stringify(old) !== JSON.stringify(i)
        ? [
            `${i.name}：${changes(old, i, ["name", "x", "z", "rotationY", "tableConfiguration"]).join("；")}`,
          ]
        : [];
    });
    result.roomChanges = changes(last?.room, version!.room, [
      "name",
      "width",
      "depth",
      "height",
      "source",
      "sourceDetail",
    ]);
  }
  if (c.type === "ResetOverrides")
    result.cleared = overrideCount(
      before.bindings.find((b) => b.id === c.bindingId)!,
    );
  return {
    workspace,
    scene,
    impact: result,
    version,
    sceneChanged,
    newActivity,
  };
}
export function commitTemplate(
  w: TemplateWorkspace,
  c: TemplateCommand,
  canEdit: boolean,
): TemplateWorkspace {
  if (!canEdit) throw Error("当前演示角色只读，不能确认模板操作");
  const p = previewTemplate(w, c);
  let result = p.workspace;
  if (p.newActivity)
    result = {
      ...result,
      activities: result.activities.map((a) =>
        a.id === result.activeId
          ? { ...a, scene: { ...p.scene, revision: 1 } }
          : a,
      ),
    };
  else if (p.sceneChanged) {
    const previous = activeActivity(w).scene,
      next = {
        ...p.scene,
        revision: previous.revision + 1,
        usedEntityIds: [
          ...new Set([
            ...previous.usedEntityIds,
            ...p.scene.objects.map((o) => o.entityId),
          ]),
        ],
        usedSeatIds: [...new Set([...(previous.usedSeatIds || []), ...previous.objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || []), ...p.scene.objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || [])])],
        history: [...previous.history, geometrySnapshot(previous, templateHistoryLabel(c))],
      };
    result = {
      ...result,
      activities: result.activities.map((a) =>
        a.id === w.activeId ? { ...a, scene: next } : a,
      ),
    };
  }
  for (const a of result.activities) {
    const previous = w.activities.find(p => p.id === a.id);
    if (previous && previous.scene !== a.scene) guardActivityGeometry(previous, a);
  }
  return { ...result, revision: w.revision + 1 };
}
