import {VenueOperationError} from "./venue-errors";
import {STANDARD_CAPACITY,capacityLimit,capacityMessage,type CapacityPolicy} from "./room-object-budget";
/** R7/R8 local prototype. No renderer, framework, storage or service dependencies. */
import { validateSpaceFeatures } from "./space-feature-rules";

export type Room = {
  roomId: string;
  name: string;
  width: number;
  depth: number;
  height: number;
  source: "SYNTHETIC" | "USER_UNVERIFIED";
  sourceDetail: string;
  templateVersionId: "synthetic-room-v1";
  coordinateSystem: "Y_UP_METERS";
  origin: "NORTHWEST_FLOOR";
};
export type ObjectKind =
  | "圆桌"
  | "长桌"
  | "U 型"
  | "课桌式"
  | "剧院式"
  | "舞台"
  | "大屏"
  | "讲台"
  | "贵宾沙发"
  | "音控台"
  | "摄像机位"
  | "签到台";
export type TableConfiguration = {
  width: number; depth: number; seatsA: number; seatsB: number;
  numberPrefix: string; numberStart: number;
};
export type RoomEntity = {
  tableConfiguration?: TableConfiguration;
  kind: ObjectKind;
  name: string;
  x: number;
  z: number;
  rotationY: number;
  width: number;
  depth: number;
  height: number;
  templateVersionId: string;
  source: "SYNTHETIC";
  locked: boolean;
  seats: {
    slot?: string;
    code?: string;
    seatId: string;
    anchorId: string;
    x: number;
    z: number;
    locked: boolean;
  }[];
};
export type RoomAssignment = {
  personId: string;
  seatId: string;
  locked: boolean;
};
export type SpaceFeatureKind =
  | "ZONE"
  | "ENTRANCE"
  | "COLUMN"
  | "NO_PLACEMENT"
  | "CHANNEL"
  | "EMERGENCY_EXIT";
export type SpaceFeature = {
  featureId: string;
  kind: SpaceFeatureKind;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  source: "SYNTHETIC" | "USER_UNVERIFIED";
  minimumWidth?: number;
  thresholdSource?: string;
};
export type SpaceCheckStatus = "PASS" | "FAIL" | "UNKNOWN";
export type SpaceCheckIssue = {
  checkId: "SP01" | "SP02" | "SP03" | "SP04" | "SP05" | "SP06" | "SP07";
  status: SpaceCheckStatus;
  title: string;
  detail: string;
  objectIds: string[];
  featureIds: string[];
  measured?: string;
  expected?: string;
  x?: number;
  z?: number;
};
export type SpaceCheckReport = {
  checkVersion: "space-check-lite-v1";
  baseRevision: number;
  generatedAt: string;
  sourceStatus: string;
  gridResolutionMeters: number;
  issues: readonly SpaceCheckIssue[];
};
/** Bounds-only fixtures remain readable; editable entities always carry typed geometry. */
export type RoomObject = {
  entityId: string;
  entity?: RoomEntity;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  topY: number;
};
export type RoomConfig = Omit<Room, "roomId">;
export type ItemConfig = {
  kind: ObjectKind;
  name: string;
  x: number;
  z: number;
  rotationY: number;
  presetVersionId: string;
  tableConfiguration?: TableConfiguration;
};
export type InstanceOverrides = {
  room: Partial<
    Pick<
      Room,
      "name" | "width" | "depth" | "height" | "source" | "sourceDetail"
    >
  >;
  items: Record<
    string,
    Partial<Pick<ItemConfig, "name" | "x" | "z" | "rotationY" | "tableConfiguration">> | null
  >;
};
export type TemplateBinding = {
  id: string;
  templateId: string;
  versionId: string;
  version: number;
  scope: "VENUE" | "TABLE";
  itemIds: Record<string, string>;
  keys: readonly string[];
  placement?: { x: number; z: number };
  overrides: InstanceOverrides;
};
export type RoomGeometry = {
  room: Room | null;
  objects: readonly RoomObject[];
  bindings: readonly TemplateBinding[];
  features?: readonly SpaceFeature[];
};
export type RoomState = RoomGeometry & {
  revision: number;
  assignments: readonly RoomAssignment[];
  usedEntityIds: readonly string[];
  usedSeatIds?: readonly string[];
  usedFeatureIds?: readonly string[];
  history: readonly HistorySnapshot[];
  spaceReport?: SpaceCheckReport;
};
/** 撤销历史快照：几何 + 触发该次提交的操作标签（旧快照/未标注条目缺省）。 */
export type HistorySnapshot = RoomGeometry & { historyLabel?: string };
export const geometrySnapshot = (state: RoomState, label?: string): HistorySnapshot => {
  const snapshot = structuredClone({
    room: state.room,
    objects: state.objects,
    bindings: state.bindings,
    features: state.features || [],
  });
  return label === undefined ? snapshot : { ...snapshot, historyLabel: label };
};
/** Track only explicit changed fields, retaining intent even when a later template equals the override. */
export function trackOverrides(
  previous: RoomState,
  next: RoomState,
): RoomState {
  const bindings = structuredClone(next.bindings) as TemplateBinding[];
  for (const binding of bindings) {
    if (!previous.bindings.some((b) => b.id === binding.id)) continue;
    if (binding.scope === "VENUE" && previous.room && next.room) {
      for (const key of [
        "name",
        "width",
        "depth",
        "height",
        "source",
        "sourceDetail",
      ] as const) {
        if (previous.room[key] !== next.room[key])
          Object.assign(binding.overrides.room, { [key]: next.room[key] });
      }
    }
    for (const key of binding.keys) {
      const id = binding.itemIds[key];
      const before = previous.objects.find((o) => o.entityId === id)?.entity,
        after = next.objects.find((o) => o.entityId === id)?.entity;
      if (before && !after) binding.overrides.items[key] = null;
      else if (before && after) {
        const patch = { ...binding.overrides.items[key] };
        for (const field of ["name", "x", "z", "rotationY", "tableConfiguration"] as const) {
          if (JSON.stringify(before[field]) !== JSON.stringify(after[field]))
            Object.assign(patch, { [field]: after[field] });
        }
        if (Object.keys(patch).length) binding.overrides.items[key] = patch;
      }
    }
  }
  return { ...next, bindings };
}
export type RoomCommand = {
  type: "ConfigureRoom";
  baseRevision: number;
  room: Room;
};
export const emptyRoomState = (): RoomState => ({
  revision: 0,
  room: null,
  objects: [],
  history: [],
  assignments: [],
  bindings: [],
  features: [],
  usedFeatureIds: [],
  usedEntityIds: [],
});
export function syntheticRoom(roomId: string): Room {
  return {
    roomId,
    name: "合成会议厅",
    width: 18,
    depth: 12.5,
    height: 4.5,
    source: "SYNTHETIC",
    sourceDetail: "R7 工程合成样板；尺寸为虚构参数，非实测场地",
    templateVersionId: "synthetic-room-v1",
    coordinateSystem: "Y_UP_METERS",
    origin: "NORTHWEST_FLOOR",
  };
}
export function previewRoom(state: RoomState, command: RoomCommand): Room {
  if (
    command.type !== "ConfigureRoom" ||
    command.baseRevision !== state.revision
  )
    throw Error("房间修订已变化，请保留参数并重新预览");
  const r = command.room;
  if (!r.roomId || (state.room && r.roomId !== state.room.roomId))
    throw Error("房间身份不可替换");
  if (!r.name.trim() || r.name.length > 80)
    throw Error("请输入 1–80 字的房间名称");
  if (
    ![r.width, r.depth, r.height].every(Number.isFinite) ||
    r.width < 1 ||
    r.width > 200 ||
    r.depth < 1 ||
    r.depth > 200 ||
    r.height < 1 ||
    r.height > 30
  )
    throw Error("长宽须为 1–200 米，高度须为 1–30 米的有限数字（原型范围）");
  if (
    !["SYNTHETIC", "USER_UNVERIFIED"].includes(r.source) ||
    !r.sourceDetail.trim() ||
    r.sourceDetail.length > 240
  )
    throw Error("请选择尺寸来源并填写 1–240 字的来源说明");
  if (
    r.coordinateSystem !== "Y_UP_METERS" ||
    r.origin !== "NORTHWEST_FLOOR" ||
    r.templateVersionId !== "synthetic-room-v1"
  )
    throw Error("房间坐标或样板版本不受支持");
  if (
    state.objects.some(
      (o) =>
        ![o.minX, o.maxX, o.minZ, o.maxZ, o.topY].every(Number.isFinite) ||
        o.minX < 0 ||
        o.minZ < 0 ||
        o.maxX > r.width ||
        o.maxZ > r.depth ||
        o.topY > r.height,
    )
  )
    throw Error(
      "房间调整会使已有对象超出范围；请先处理对象，不会自动删除或移动",
    );
  validateSpaceFeatures(r, state.features || []);
  if ((state.features || []).some((feature) => {
    const halfWidth = feature.width / 2,
      halfDepth = feature.depth / 2;
    return feature.x - halfWidth < -0.001 || feature.x + halfWidth > r.width + 0.001 ||
      feature.z - halfDepth < -0.001 || feature.z + halfDepth > r.depth + 0.001;
  }))
    throw Error("房间调整会使空间要素超出范围；请先处理分区、入口、柱体、禁放区或通道");
  return { ...r, name: r.name.trim(), sourceDetail: r.sourceDetail.trim() };
}
export function commitRoom(
  state: RoomState,
  command: RoomCommand,
  canEdit: boolean,
): RoomState {
  if (!canEdit) throw Error("当前演示角色只读，不能确认房间");
  const room = previewRoom(state, command);
  return trackOverrides(state, {
    ...state,
    room,
    revision: state.revision + 1,
    history: [...state.history, geometrySnapshot(state, state.room ? "修改房间尺寸" : "创建房间")],
  });
}
export function undoRoom(state: RoomState, canEdit: boolean,policy:CapacityPolicy=STANDARD_CAPACITY): RoomState {
  if (!canEdit) throw Error("当前演示角色只读，不能撤销房间");
  if (!state.history.length) throw Error("没有可撤销的房间操作");
  const previous = structuredClone(state.history.at(-1)!);
  if(previous.objects.length>capacityLimit(policy))throw Error(capacityMessage(policy));
  // Allocation is permanent within a binding, even when its version is undone.
  for (const binding of previous.bindings) {
    const current = state.bindings.find(
      (b) => b.id === binding.id && b.templateId === binding.templateId,
    );
    if (current) binding.itemIds = { ...current.itemIds, ...binding.itemIds };
  }
  if (!previous.room && state.objects.length)
    throw Error("已有对象时不能撤销建场，请先处理对象");
  // Locks are current business facts, never historical geometry to roll back.
  for (const o of previous.objects) {
    const current = state.objects.find(
      (n) => n.entityId === o.entityId,
    )?.entity;
    if (!o.entity || !current) continue;
    o.entity.locked = current.locked;
    for (const seat of o.entity.seats) {
      const now = current.seats.find((s) => s.seatId === seat.seatId);
      if (now) seat.locked = now.locked;
    }
  }
  protectGeometry(state, previous.objects);
  const next = {
    ...state,
    ...previous,
    revision: state.revision + 1,
    history: state.history.slice(0, -1),
  };
  if (next.room)
    previewRoom(next, {
      type: "ConfigureRoom",
      baseRevision: next.revision,
      room: next.room,
    });
  return next;
}
/**
 * Redo the geometry captured by a previous undo. Mirrors `undoRoom`: allocation
 * stays permanent within a binding and locks stay current business facts; the
 * caller owns invalidating the redo stack whenever a new edit commits.
 */
export function redoRoom(
  state: RoomState,
  next: RoomGeometry,
  canEdit: boolean,
  policy: CapacityPolicy = STANDARD_CAPACITY,
  label?: string,
): RoomState {
  if (!canEdit) throw Error("当前演示角色只读，不能重做");
  const restored = structuredClone(next);
  if (restored.objects.length > capacityLimit(policy))
    throw Error(capacityMessage(policy));
  for (const binding of restored.bindings) {
    const current = state.bindings.find(
      (b) => b.id === binding.id && b.templateId === binding.templateId,
    );
    if (current) binding.itemIds = { ...current.itemIds, ...binding.itemIds };
  }
  if (!restored.room && state.objects.length)
    throw Error("已有对象时不能重做撤场，请先处理对象");
  for (const o of restored.objects) {
    const current = state.objects.find(
      (n) => n.entityId === o.entityId,
    )?.entity;
    if (!o.entity || !current) continue;
    o.entity.locked = current.locked;
    for (const seat of o.entity.seats) {
      const now = current.seats.find((s) => s.seatId === seat.seatId);
      if (now) seat.locked = now.locked;
    }
  }
  protectGeometry(state, restored.objects);
  const result = {
    ...state,
    ...restored,
    revision: state.revision + 1,
    history: [...state.history, geometrySnapshot(state, label ?? "重做场景操作")],
  };
  if (result.room)
    previewRoom(result, {
      type: "ConfigureRoom",
      baseRevision: result.revision,
      room: result.room,
    });
  return result;
}
export function protectGeometry(
  state: RoomState,
  nextObjects: readonly RoomObject[],
) {
  for (const old of state.objects) {
    const next = nextObjects.find((o) => o.entityId === old.entityId);
    if (old.entity?.locked && JSON.stringify(old) !== JSON.stringify(next))
      throw new VenueOperationError(`对象已锁定：${old.entity.name}（${old.entityId}）；变更未提交。`,"LOCKED",[old.entityId]);
    const removed = old.entity?.seats.filter(s => !next?.entity?.seats.some(n => n.seatId === s.seatId)) || [];
    const blocked = removed.flatMap(s => {
      const a = state.assignments.find(a => a.seatId === s.seatId);
      const reasons = [s.locked ? "锁定席位" : "", a ? `已分配${a.personId}${a.locked ? "（锁定安排）" : ""}` : ""].filter(Boolean);
      return reasons.length ? [`${old.entity?.name} / ${s.code || s.anchorId}（${s.seatId}）：${reasons.join("、")}`] : [];
    });
    if (blocked.length) throw new VenueOperationError(`不能删除已分配或锁定席位：${blocked.join("；")}；请先处理对应安排/锁定`,"REFERENCES",[old.entityId],["seats"]);
    if (next && old.entity?.seats.some(s => s.locked && !next.entity?.seats.find(n => n.seatId === s.seatId)?.locked))
      throw new VenueOperationError("锁定席位不能删除或解除锁定","REFERENCES",[old.entityId],["seats"]);
  }
  const ids = nextObjects.flatMap(
    (o) => o.entity?.seats.map((s) => s.seatId) || [],
  );
  if (new Set(ids).size !== ids.length) throw Error("席位身份重复");
  if (
    new Set(state.assignments.map((a) => a.personId)).size !==
      state.assignments.length ||
    new Set(state.assignments.map((a) => a.seatId)).size !==
      state.assignments.length
  )
    throw Error("人员分配身份重复");
  if (state.assignments.some((a) => !ids.includes(a.seatId)))
    throw Error("操作会丢失人员分配引用");
}
export function roomCheckLabel(room: Room) {
  return room.source === "USER_UNVERIFIED"
    ? "尺寸待核验 · 物理检查未执行"
    : "合成尺寸 · 物理检查未执行";
}
