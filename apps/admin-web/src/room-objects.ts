import {VenueOperationError} from "./venue-errors";
import {STANDARD_CAPACITY,capacityLimit,capacityMessage,type CapacityPolicy} from "./room-object-budget";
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
import { featureBounds, intersects } from "./space-feature-rules";
import { runSpaceChecks } from "./space-features";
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
      type: "CreateVenueLayout";
      layoutId: string;
      layoutKind: "BOARDROOM" | "U_SHAPE" | "CLASSROOM" | "THEATER" | "BANQUET" | "WORKSHOP";
      density: "COMPACT" | "BALANCED" | "SPACIOUS";
      targetAttendance: number;
      unitSeatCount?: number;
      workshopTableKind?: "长桌" | "课桌式";
      targetFeatureId?: string;
      direction: "AUTO" | "NORTH" | "EAST" | "SOUTH" | "WEST";
      reusedEquipmentIds: string[];
      objects: RoomObject[];
    }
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
  | {
      type: "PasteObjects";
      items: { sourceId: string; newId: string; entity: RoomEntity }[];
    }
  | { type: "ConfigureTable"; entityId: string; configuration: TableConfiguration; newAnchorIds: Record<string, string> }
  | { type: "DeleteObject"; entityId: string }
  | { type: "BatchDeleteObjects"; entityIds: string[] }
  | {
      type: "BatchTransformObject";
      moves: {
        entityId: string;
        x: number;
        z: number;
        rotationY: number;
        name: string;
      }[];
    }
  | {
      type: "ArrangeObjects";
      entityId: string;
      x: number;
      z: number;
      rows: number;
      columns: number;
      spacingX: number;
      spacingZ: number;
      newIds: string[];
    }
);
export type TransformMove = Extract<
  ObjectCommand,
  { type: "BatchTransformObject" }
>["moves"][number];
const roundArrayPosition = (n: number) => Math.round(n * 1000) / 1000;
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
  policy:CapacityPolicy=STANDARD_CAPACITY,
) {
  if (!state.room) throw Error("请先确认创建房间");
  if (objects.length > capacityLimit(policy)) throw new VenueOperationError(capacityMessage(policy),"CAPACITY");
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
      throw new VenueOperationError("对象名称、来源或位置角度不合法", "INVALID", [o.entityId], !e.name.trim() || e.name.length > 80 ? ["name"] : !Number.isFinite(e.x) ? ["x"] : !Number.isFinite(e.z) ? ["z"] : !Number.isFinite(e.rotationY) || Math.abs(e.rotationY)>Math.PI ? ["angle"] : []);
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
  const outside = objects.filter(o => o.minX < 0 || o.minZ < 0 || o.maxX > state.room!.width || o.maxZ > state.room!.depth || o.topY > state.room!.height);
  if (outside.length) throw new VenueOperationError(`物品超出范围：${outside.map(o => `${o.entity?.name || '物品'}（${o.entityId}）`).join('、')}；请在房间边界内调整，整批变更未提交。`, "BOUNDS", outside.map(o=>o.entityId), [
    ...(outside.some(o=>o.minX<0||o.maxX>state.room!.width)?['x' as const]:[]),
    ...(outside.some(o=>o.minZ<0||o.maxZ>state.room!.depth)?['z' as const]:[]),
    ...(outside.some(o=>o.topY>state.room!.height)?['height' as const]:[]),
  ]);
  previewRoom(
    { ...state, objects },
    { type: "ConfigureRoom", baseRevision: state.revision, room: state.room },
  );
}
export function previewObject(state: RoomState, c: ObjectCommand, policy:CapacityPolicy=STANDARD_CAPACITY): RoomState {
  capacityLimit(policy);
  if (c.baseRevision !== state.revision)
    throw new VenueOperationError("对象输入修订已过期，请按当前修订重新预览","STALE");
  // 写时复制：未变对象保持既有引用（渲染层 v-memo 依赖引用稳定性，200+ 对象场景
  // 的全量深拷贝会使所有字形失效重绘）。被修改对象一律经 bounded/configuredEntity
  // 重建全新实体，嵌套 seats 同步重建，确认态与历史不被共享结构突变波及。
  let objects = state.objects.slice() as RoomObject[];
  if (c.type === "CreateVenueLayout") {
    const layoutKinds = ["BOARDROOM", "U_SHAPE", "CLASSROOM", "THEATER", "BANQUET", "WORKSHOP"];
    const densities = ["COMPACT", "BALANCED", "SPACIOUS"];
    if (
      !state.room ||
      state.objects.some(o => !o.entity || !["舞台", "大屏", "讲台"].includes(o.entity.kind) || o.entity.locked || o.entity.seats.length) ||
      state.assignments.length ||
      state.bindings.length
    )
      throw new VenueOperationError("标准会议布局仅支持无桌椅、无分配、无模板绑定，且既有物品须为未锁定0席舞台/大屏/讲台", "INVALID");
    if (
      c.layoutId !== `${c.layoutKind}:${c.density}` ||
      !layoutKinds.includes(c.layoutKind) ||
      !densities.includes(c.density) ||
      !Number.isInteger(c.targetAttendance) ||
      c.targetAttendance < 2 ||
      c.targetAttendance > 2000 ||
      (c.layoutKind === "BANQUET" && ![6, 8, 10, 12].includes(c.unitSeatCount ?? -1)) ||
      (
        c.layoutKind === "WORKSHOP" &&
        ((c.workshopTableKind !== "长桌" && c.workshopTableKind !== "课桌式") ||
          ![6, 8, 10, 12].includes(c.unitSeatCount ?? -1) ||
          (c.workshopTableKind === "课桌式" && c.unitSeatCount !== 6))
      ) ||
      !["AUTO", "NORTH", "EAST", "SOUTH", "WEST"].includes(c.direction) ||
      (c.targetFeatureId !== undefined && !(state.features || []).some(f => f.featureId === c.targetFeatureId && f.kind === "ZONE")) ||
      new Set(c.reusedEquipmentIds).size !== c.reusedEquipmentIds.length ||
      !c.objects.length
    )
      throw new VenueOperationError("标准会议布局输入不合法", "INVALID");
    if (state.objects.length + c.objects.length > capacityLimit(policy))
      throw new VenueOperationError(capacityMessage(policy), "CAPACITY");
    const knownEntityIds = new Set([
      ...state.usedEntityIds,
      ...state.objects.map(o => o.entityId),
      ...state.history.flatMap(h => h.objects.map(o => o.entityId)),
    ]);
    const knownSeatIds = new Set([
      ...(state.usedSeatIds || []),
      ...state.objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || []),
      ...state.history.flatMap(h => h.objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || [])),
    ]);
    const entityIds = new Set(c.objects.map(o => o.entityId));
    const seatIds = c.objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || []);
    if (
      entityIds.size !== c.objects.length ||
      c.objects.some(o => knownEntityIds.has(o.entityId)) ||
      seatIds.length !== new Set(seatIds).size ||
      seatIds.some(id => knownSeatIds.has(id))
    )
      throw new VenueOperationError("标准会议布局对象或席位身份已使用", "INVALID", c.objects.map(o => o.entityId));
    if (c.objects.some(o => !o.entity || o.entity.seats.some(s => s.seatId !== `${o.entityId}:${s.anchorId}`)))
      throw new VenueOperationError("标准会议布局席位身份来源不合法", "INVALID", c.objects.map(o => o.entityId));
    const entities = c.objects.map(o => o.entity!);
    const tableKind = c.layoutKind === "BOARDROOM"
      ? "长桌"
      : c.layoutKind === "U_SHAPE"
        ? "U 型"
        : c.layoutKind === "CLASSROOM"
          ? "课桌式"
          : c.layoutKind === "THEATER"
            ? "剧院式"
            : c.layoutKind === "BANQUET"
              ? "圆桌"
              : c.workshopTableKind!;
    const tables = entities.filter(e => e.kind === tableKind);
    const equipment = entities.filter(e => ["舞台", "大屏", "讲台"].includes(e.kind));
    const existingEntities = state.objects.map(o => o.entity!);
    const allTables = [...existingEntities, ...entities].filter(e => e.kind === tableKind);
    const allEquipment = [...existingEntities, ...entities].filter(e => ["舞台", "大屏", "讲台"].includes(e.kind));
    const hasStage = c.objects.some(o => o.entity?.kind === "舞台") || existingEntities.some(e => e.kind === "舞台");
    const desiredEquipmentKinds = c.layoutKind === "THEATER"
      ? ["大屏", "讲台", ...(hasStage ? ["舞台"] : [])]
      : ["CLASSROOM", "BANQUET", "WORKSHOP"].includes(c.layoutKind)
        ? ["大屏", ...(hasStage ? ["舞台"] : [])]
        : ["大屏"];
    const expectedReused = state.objects
      .filter(o => desiredEquipmentKinds.includes(o.entity!.kind))
      .map(o => o.entityId);
    const seats = entities.reduce((n, e) => n + e.seats.length, 0);
    const expectedShape =
      c.layoutKind === "BOARDROOM" ? allTables.length === 1 && allEquipment.filter(e => e.kind === "大屏").length === 1 && allEquipment.length === 1 :
      c.layoutKind === "U_SHAPE" ? allTables.length === 1 && allEquipment.filter(e => e.kind === "大屏").length === 1 && allEquipment.length === 1 :
      c.layoutKind === "CLASSROOM"
        ? allTables.length > 0 && allEquipment.filter(e => e.kind === "大屏").length === 1 && allEquipment.filter(e => e.kind === "讲台").length === 0
        : c.layoutKind === "BANQUET" || c.layoutKind === "WORKSHOP"
          ? allTables.length > 0 && allTables.every(e => e.seats.length === c.unitSeatCount) && allEquipment.filter(e => e.kind === "大屏").length === 1 && allEquipment.filter(e => e.kind === "讲台").length === 0
          : allTables.length > 0 && allEquipment.filter(e => e.kind === "大屏").length === 1 && allEquipment.filter(e => e.kind === "讲台").length === 1;
    if (allEquipment.filter(e => e.kind === "舞台").length > 1)
      throw new VenueOperationError("标准会议布局最多复用或生成一个舞台", "INVALID", c.objects.map(o => o.entityId));
    const expectedSeats =
      c.layoutKind === "BOARDROOM" ? c.targetAttendance :
      c.layoutKind === "U_SHAPE" ? 8 :
      c.layoutKind === "CLASSROOM"
        ? allTables.length * 6
        : c.layoutKind === "THEATER"
          ? allTables.length * 12
          : allTables.length * (c.unitSeatCount ?? 0);
    if (
      !expectedShape ||
      entities.length !== tables.length + equipment.length ||
      existingEntities.some(e => !desiredEquipmentKinds.includes(e.kind)) ||
      c.reusedEquipmentIds.length !== expectedReused.length ||
      c.reusedEquipmentIds.some((id, index) => id !== expectedReused[index]) ||
      entities.some(e => e.locked || e.seats.some(s => s.locked)) ||
      seats !== expectedSeats ||
      seats < c.targetAttendance ||
      (c.layoutKind === "U_SHAPE" && c.targetAttendance > 8)
    )
      throw new VenueOperationError("标准会议布局对象组合、锁定状态或席位数不合法", "INVALID", c.objects.map(o => o.entityId));
    objects = [
      ...state.objects,
      ...c.objects.map(o => bounded(o.entityId, structuredClone(o.entity!))),
    ];
    const fixedCollisions = state.objects.flatMap(existing =>
      c.objects.filter(newObject => intersects(existing, newObject))
        .map(newObject => ({ existing, newObject })),
    );
    if (fixedCollisions.length)
      throw new VenueOperationError(
        `标准会议布局新增对象会占用既有${[...new Set(fixedCollisions.map(({existing}) => existing.entity?.name || existing.entityId))].join("、")}；模板不移动既有设备`,
        "INVALID",
        fixedCollisions.map(({newObject}) => newObject.entityId),
      );
    const occupiedFeatures = (state.features || []).filter(f =>
      ["COLUMN", "NO_PLACEMENT", "CHANNEL", "ENTRANCE"].includes(f.kind),
    );
    const featureCollisions = occupiedFeatures.flatMap(feature =>
      c.objects.filter(o => intersects(featureBounds(feature), o))
        .map(o => ({ feature, object: o })),
    );
    if (featureCollisions.length)
      throw new VenueOperationError(
        `标准会议布局会占用${[...new Set(featureCollisions.map(({feature}) => `${feature.name}（${feature.featureId.slice(0, 8)}）`))].join("、")}；请调整空间要素或换一档方案`,
        "INVALID",
        featureCollisions.map(({object}) => object.entityId),
      );
    const precheckFailures = runSpaceChecks({ ...state, objects })
      .issues.filter(issue =>
        issue.status === "FAIL" && ["SP01", "SP02", "SP03", "SP04"].includes(issue.checkId),
      );
    if (precheckFailures.length)
      throw new VenueOperationError(
        `标准会议布局预检失败：${precheckFailures.map(issue => `${issue.checkId} ${issue.title}`).join("；")}；请调整目标区域、朝向或密度后重新生成`,
        "INVALID",
        precheckFailures.flatMap(issue => issue.objectIds.filter(id => c.objects.some(object => object.entityId === id))),
      );
  } else if (c.type === "CreateObject") {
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
  } else if (c.type === "PasteObjects") {
    // Clipboard paste carries full entity snapshots: identities must be unused,
    // seats must be re-anchored to the new identity, and locked sources are rejected.
    if (!c.items.length) throw Error("粘贴内容为空");
    const knownIds = new Set([
      ...state.usedEntityIds,
      ...state.objects.map((o) => o.entityId),
      ...state.history.flatMap((h) => h.objects.map((o) => o.entityId)),
    ]);
    const knownSeats = new Set([
      ...(state.usedSeatIds || []),
      ...state.objects.flatMap((o) => o.entity?.seats.map((s) => s.seatId) || []),
      ...state.history.flatMap((h) => h.objects.flatMap((o) => o.entity?.seats.map((s) => s.seatId) || [])),
    ]);
    if (new Set(c.items.map((i) => i.newId)).size !== c.items.length)
      throw Error("粘贴对象身份重复");
    for (const item of c.items) {
      if (!item.entity) throw Error("缺少粘贴对象参数");
      if (knownIds.has(item.newId))
        throw Error("粘贴对象身份已使用，不能复用");
      if (item.entity.locked) throw Error("粘贴对象不能携带锁定");
      if (
        item.entity.seats.some(
          (s) =>
            knownSeats.has(s.seatId) ||
            s.seatId !== `${item.newId}:${s.anchorId}`,
        )
      )
        throw Error("粘贴席位身份已使用或来源不合法");
      knownIds.add(item.newId);
      for (const s of item.entity.seats) knownSeats.add(s.seatId);
      objects.push(bounded(item.newId, structuredClone(item.entity)));
    }
  } else if (c.type === "BatchTransformObject") {
    const moves = new Map(c.moves.map((m) => [m.entityId, m]));
    if (!c.moves.length || moves.size !== c.moves.length)
      throw Error("批量对象不能为空或重复");
    for (const id of moves.keys()) {
      if (!objects.some((n) => n.entityId === id))
        throw Error("批量对象不存在或不可编辑");
    }
    objects = objects.map((n) => {
      const m = moves.get(n.entityId);
      return !m || !n.entity
        ? n
        : bounded(n.entityId, {
            ...n.entity,
            x: m.x,
            z: m.z,
            rotationY: m.rotationY,
            name: m.name,
            seats: n.entity.seats.map((seat) => ({ ...seat })),
          });
    });
  } else if (c.type === "BatchDeleteObjects") {
    const ids = new Set(c.entityIds);
    if (!c.entityIds.length || ids.size !== c.entityIds.length)
      throw Error("批量删除对象不能为空或重复");
    if (c.entityIds.some((id) => !objects.some((n) => n.entityId === id)))
      throw Error("批量删除对象不存在或不可编辑");
    objects = objects.filter((n) => !ids.has(n.entityId));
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
              seats: e.seats.map((seat) => ({ ...seat })),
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
    } else if (c.type === "ArrangeObjects") {
      const source = objects.find((n) => n.entityId === c.entityId);
      if (!source?.entity) throw Error("阵列来源对象不存在");
      const sourceEntity = source.entity;
      if (sourceEntity.locked)
        throw Error("来源对象已锁定，请先获得授权解锁");
      if (
        !Number.isInteger(c.rows) ||
        !Number.isInteger(c.columns) ||
        c.rows < 1 ||
        c.rows > 10 ||
        c.columns < 1 ||
        c.columns > 10 ||
        ![c.x, c.z, c.spacingX, c.spacingZ].every(Number.isFinite) ||
        c.spacingX < 0.2 ||
        c.spacingZ < 0.2
      )
        throw Error("阵列须为1–10行列、0.2米以上有限间距");
      const count = c.rows * c.columns;
      if (
        c.newIds.length !== count - 1 ||
        new Set(c.newIds).size !== c.newIds.length
      )
        throw Error("阵列需要与新增对象数量一致的未重复身份");
      const known = new Set([
        ...state.usedEntityIds,
        ...state.objects.map((n) => n.entityId),
        ...state.history.flatMap((h) => h.objects.map((n) => n.entityId)),
      ]);
      if (c.newIds.some((id) => known.has(id)))
        throw Error("阵列对象身份已使用，不能复用");
      if (state.objects.length + count - 1 > capacityLimit(policy))
        throw new VenueOperationError(capacityMessage(policy),"CAPACITY");
      const cells = Array.from({ length: count }, (_, i) => ({
        row: Math.floor(i / c.columns),
        column: i % c.columns,
      }));
      objects = objects.map((n) =>
        n === source
          ? bounded(source.entityId, {
              ...sourceEntity,
              x: roundArrayPosition(c.x),
              z: roundArrayPosition(c.z),
            })
          : n,
      );
      let nextId = 0;
      for (const cell of cells.slice(1)) {
        const id = c.newIds[nextId++];
        objects.push(
          bounded(id, {
            ...sourceEntity,
            name: `${sourceEntity.name.slice(0, 68)} R${cell.row + 1}C${cell.column + 1}`,
            x: roundArrayPosition(c.x + cell.column * c.spacingX),
            z: roundArrayPosition(c.z + cell.row * c.spacingZ),
            locked: false,
            seats: sourceEntity.seats.map((s) => ({
              ...s,
              seatId: `${id}:${s.anchorId}`,
              locked: false,
            })),
          }),
        );
      }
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
  validateObjects(state, objects,policy);
  return { ...state, objects };
}
/** 撤销历史操作标签：描述该次提交做了什么，供历史面板展示。 */
function objectHistoryLabel(state: RoomState, c: ObjectCommand): string {
  const nameOf = (id: string) => state.objects.find((o) => o.entityId === id)?.entity?.name || id.slice(0, 6);
  switch (c.type) {
    case "CreateObject": return `添加 ${c.object.entity?.kind ?? "对象"}`;
    case "CreateVenueLayout": return "生成标准会议布局";
    case "TransformObject": return `修改 ${c.name}`;
    case "CopyObject": return `复制 ${nameOf(c.entityId)}`;
    case "PasteObjects": return `粘贴 ${c.items.length} 个对象`;
    case "ConfigureTable": return `配置桌型 ${nameOf(c.entityId)}`;
    case "DeleteObject": return `删除 ${nameOf(c.entityId)}`;
    case "BatchDeleteObjects": return `批量删除 ${c.entityIds.length} 个对象`;
    case "BatchTransformObject": return `批量修改 ${c.moves.length} 个对象`;
    case "ArrangeObjects": return `生成阵列 ${nameOf(c.entityId)}`;
  }
}

export function commitObject(
  state: RoomState,
  c: ObjectCommand,
  canEdit: boolean,
  policy:CapacityPolicy=STANDARD_CAPACITY,
): RoomState {
  if (!canEdit) throw Error("当前演示角色只读");
  let next = previewObject(state, c,policy);
  if (c.type === "CopyObject" || c.type === "ArrangeObjects") {
    const source = state.bindings.find(
      (b) =>
        b.scope === "TABLE" &&
        b.keys.some((key) => b.itemIds[key] === c.entityId),
    );
    const newIds = c.type === "CopyObject" ? [c.newId] : c.newIds;
    for (const newId of newIds) {
      if (!source) break;
      const copied = next.objects.find((o) => o.entityId === newId)!.entity!;
      const key = source.keys[0],
        binding = structuredClone(source);
      binding.id = `table:${newId}`;
      binding.itemIds = { [key]: newId };
      binding.placement = { x: copied.x, z: copied.z };
      binding.overrides.items = {
        [key]: { name: copied.name, rotationY: copied.rotationY, ...(copied.tableConfiguration ? { tableConfiguration: structuredClone(copied.tableConfiguration) } : {}) },
      };
      next = { ...next, bindings: [...next.bindings, binding] };
    }
  }
  if (c.type === "PasteObjects") {
    // 复制桌组模板绑定：源对象仍在当前场景时随副本延续；源已被删除的快照粘贴为普通合成对象。
    for (const item of c.items) {
      const source = state.bindings.find(
        (b) =>
          b.scope === "TABLE" &&
          b.keys.some((key) => b.itemIds[key] === item.sourceId),
      );
      if (!source) continue;
      const copied = next.objects.find((o) => o.entityId === item.newId)!.entity!;
      const key = source.keys[0],
        binding = structuredClone(source);
      binding.id = `table:${item.newId}`;
      binding.itemIds = { [key]: item.newId };
      binding.placement = { x: copied.x, z: copied.z };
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
    history: [...state.history, geometrySnapshot(state, objectHistoryLabel(state, c))],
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

export function bodyParts(e: Pick<RoomEntity, "kind" | "width" | "depth">) {
  if (e.kind === "圆桌" || e.kind === "剧院式") return [];
  if (e.kind === "U 型")
    return [
      { x: -1.2, z: 0, width: 0.25, depth: 1.2 },
      { x: 1.2, z: 0, width: 0.25, depth: 1.2 },
      { x: 0, z: 0.475, width: 2.65, depth: 0.25 },
    ];
  if (e.kind === "课桌式") {
    if (e.depth < 1.0) {
      return [{ x: 0, z: 0, width: e.width, depth: Math.min(0.55, e.depth * 0.7) }];
    }
    return [
      { x: 0, z: -0.45, width: e.width, depth: 0.3 },
      { x: 0, z: 0.45, width: e.width, depth: 0.3 },
    ];
  }
  return [{ x: 0, z: 0, width: e.width, depth: e.depth }];
}
