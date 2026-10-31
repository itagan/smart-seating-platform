<script setup lang="ts">
import {
  computed,
  reactive,
  ref,
  shallowRef,
  watch,
  onBeforeUnmount,
  onMounted,
  nextTick,
} from "vue";
import {
  IconCube,
  IconMap,
  IconArrowBackUp,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconMaximize,
  IconMinimize,
} from "@tabler/icons-vue";
import {
  syntheticRoom,
  previewRoom,
  commitRoom,
  undoRoom,
  roomCheckLabel,
  type RoomState,
  type RoomCommand,
} from "./room-core";
import { configurationLabel } from "./table-configuration";
import type { Component } from "vue";
import RoomObjectsPanel from "./RoomObjectsPanel.vue";
import SpaceFeaturesPanel from "./SpaceFeaturesPanel.vue";
import VenuePlan from "./VenuePlan.vue";
import {
  commitVenueEdit,
  previewVenueEdit,
  editFence,
  isEditStale,
  changedTransform,
  tableSeatImpact,
  type VenueEdit,
  type Placement,
  type Viewport,
} from "./venue-editing";
import TemplatePanel from "./TemplatePanel.vue";
import {
  previewTemplate,
  commitTemplate,
  switchActivity,
  activeActivity,
  protectTemplateInstance,
  type TemplateWorkspace,
  type TemplateCommand,
  type TemplatePreview,
  type TemplateIntent,
} from "./template-core";
const templateCommand = shallowRef<TemplateCommand | null>(null),
  templateProjection = shallowRef<TemplatePreview | null>(null);
const templateStale = computed(
  () =>
    templateCommand.value &&
    (templateCommand.value.baseRevision !== props.workspace.revision ||
      templateCommand.value.baseSceneRevision !== props.state.revision ||
      templateCommand.value.activityId !== props.workspace.activeId),
);
function prepareTemplate(intent: TemplateIntent) {
  error.value = "";
  try {
    if (
      pending.value ||
      objectCommand.value ||
      featureCommand.value ||
      interactiveBusy.value ||
      !props.canEdit
    )
      throw Error("请先处理已有预览或检查只读状态");
    const command = {
      ...intent,
      activityId: props.workspace.activeId,
      baseRevision: props.workspace.revision,
      baseSceneRevision: props.state.revision,
    } as TemplateCommand;
    templateProjection.value = previewTemplate(props.workspace, command);
    templateCommand.value = command;
    status.value = "模板操作预览未确认，当前活动和模板库未改变。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function confirmTemplate() {
  error.value = "";
  try {
    if (!templateCommand.value) return;
    const c = templateCommand.value,
      next = commitTemplate(props.workspace, c, props.canEdit);
    saveWorkspace(next);
    templateCommand.value = null;
    templateProjection.value = null;
    if (c.type === "CreateActivity") selectMany([]);
    if (c.type === "PlaceTable") selectMany([c.entityId]);
    status.value = `已确认会话内模板操作 · ${activeActivity(next).name} · 场景修订 ${activeActivity(next).scene.revision}`;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function protectSource(id: string) {
  error.value = "";
  try {
    if (
      pending.value ||
      objectCommand.value ||
      featureCommand.value ||
      templateCommand.value ||
      interactiveBusy.value
    )
      throw Error("请先处理预览");
    const next = protectTemplateInstance(props.workspace, id, props.canEdit);
    saveWorkspace(next);
    status.value = "已载入1个本地合成人员与锁定；仅供模板保护验证。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function cancelTemplate() {
  templateCommand.value = null;
  templateProjection.value = null;
  error.value = "";
  status.value = "已取消模板预览，模板库与活动状态未变。";
}
function repreviewTemplate() {
  if (!templateCommand.value) return;
  const c = templateCommand.value;
  if (c.activityId !== props.workspace.activeId) {
    error.value = "活动已变化，请取消并在当前活动重新操作";
    return;
  }
  prepareTemplate(
    c.type === "SaveTemplate"
      ? {
          ...c,
          expectedVersion: Math.max(
            0,
            ...props.workspace.templates
              .filter((v) => v.templateId === c.templateId)
              .map((v) => v.version),
          ),
        }
      : c,
  );
}
function changeActivity(id: string) {
  error.value = "";
  try {
    if (
      pending.value ||
      objectCommand.value ||
      featureCommand.value ||
      templateCommand.value ||
      interactiveBusy.value
    )
      throw Error("请先确认或取消预览");
    saveWorkspace(switchActivity(props.workspace, id));
    selectMany([]);
    status.value = "已切换本地活动，原活动草稿保留。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
import { protectedExample, type ObjectCommand } from "./room-objects";
import {
  commitSpaceFeature,
  previewSpaceFeature,
  runSpaceChecks,
  spaceReportStale,
  type SpaceFeatureCommand,
} from "./space-features";
const editingMode = ref("room"),
  selectedObject = ref(""),
  selectedIds = ref<string[]>([]);
const plan = ref<InstanceType<typeof VenuePlan>>(),
  placementRequest = shallowRef<Placement | null>(null),
  gestureBusy = ref(false),
  threeGestureBusy = ref(false),
  conflictIntent = shallowRef<VenueEdit | null>(null),
  objectFence = shallowRef<VenueEdit | null>(null);
const planViewport = shallowRef<Viewport|null>(null);
const room3D = shallowRef<{ cancelDrag?: () => void } | null>(null);
const operationBusy = computed(
  () =>
    !!pending.value ||
    !!objectCommand.value ||
    !!featureCommand.value ||
    !!templateCommand.value,
);
const interactiveBusy = computed(
  () =>
    !!placementRequest.value ||
    gestureBusy.value ||
    threeGestureBusy.value ||
    !!conflictIntent.value,
);
const objectCommand = shallowRef<ObjectCommand | null>(null),
  objectProjection = shallowRef<RoomState | null>(null);
const featureCommand = shallowRef<SpaceFeatureCommand | null>(null),
  featureProjection = shallowRef<RoomState | null>(null),
  selectedFeature = ref("");
const deleteImpact = ref("");
const seatImpact = shallowRef<ReturnType<typeof tableSeatImpact> | null>(null);
const operationTiming = shallowRef<{
  label: string;
  previewMs?: number;
  commitMs?: number;
  frameMs?: number;
} | null>(null);

const resetObjectDraft = ref(0), objectDraftDirty = ref(false);
const selectedSummary = computed(() => visibleObjects.value.find(o => o.entityId === selectedObject.value)?.entity);
function describeDelete(id: string) {
  const o = props.state.objects.find((o) => o.entityId === id),
    seats = o?.entity?.seats || [],
    a = props.state.assignments.filter((a) =>
      seats.some((s) => s.seatId === a.seatId),
    ),
    op = activeActivity(props.workspace).operations;
  return `${o?.entity?.name || id}：移除${seats.length}席，现有${a.length}个分配、${a.filter(x=>x.locked).length}个锁定安排、${seats.filter((s) => s.locked).length}个锁定席${o?.entity?.locked ? "、布局已锁定" : ""}${op?.rules.vipEntityIds.includes(id) ? "、VIP规则引用" : ""}${seats.some((s) => op?.policies[s.seatId]) ? "、禁用/保留配置引用" : ""}；已发布快照保持不变。`;
}
const visibleObjects = computed(
  () =>
    templateProjection.value?.scene.objects ||
    objectProjection.value?.objects ||
    props.state.objects,
);
const visibleFeatures = computed(
  () =>
    featureProjection.value?.features ||
    templateProjection.value?.scene.features ||
    objectProjection.value?.features ||
    props.state.features ||
    [],
);
const reviewObject = computed(() => {
  const c = objectCommand.value;
  if (!c) return null;
  const id =
    c.type === "CreateObject"
      ? c.object.entityId
      : c.type === "CopyObject"
        ? c.newId
        : c.type === "BatchTransformObject"
          ? ""
          : c.entityId;
  return (
    c.type === "DeleteObject" ? props.state.objects : visibleObjects.value
  ).find((o) => o.entityId === id);
});
function selectObject(id: string) {
  if (
    !pending.value &&
    !objectCommand.value &&
    !templateCommand.value &&
    !interactiveBusy.value
  ) {
    selectedObject.value = id;
    selectedIds.value = id ? [id] : [];
  }
}
function selectMany(ids: string[]) {
  if (
    !pending.value &&
    !objectCommand.value &&
    !templateCommand.value &&
    !interactiveBusy.value
  ) applySelection(ids);
}
function applySelection(ids: string[]) {
  selectedIds.value = ids;
  selectedObject.value = ids[0] || "";
}
function commandLabel(c: ObjectCommand) {
  return {
    CreateObject: "添加对象",
    TransformObject: "修改对象",
    ConfigureTable: "配置桌型与席位",
    CopyObject: "复制对象",
    DeleteObject: "删除对象",
    ArrangeObjects: "生成对象阵列",
    BatchTransformObject: "批量移动或排布",
  }[c.type];
}
async function frameDuration(start: number) {
  await nextTick();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  return Math.max(0, Math.round((performance.now() - start) * 10) / 10);
}
async function prepareObject(c: ObjectCommand, edit?: VenueEdit) {
  error.value = "";
  deleteImpact.value =
    c.type === "DeleteObject" ? describeDelete(c.entityId) : "";
  try {
    seatImpact.value = c.type === "ConfigureTable" ? tableSeatImpact(props.workspace, c) : null;
    if (
      !props.canEdit ||
      pending.value ||
      featureCommand.value ||
      templateCommand.value ||
      interactiveBusy.value
    )
      throw Error("请先处理房间预览或检查只读状态");
    const request = edit ?? editFence(props.workspace, c);
    if (isEditStale(props.workspace, request))
      throw Error("活动或场景修订已变化，请重新预览");
    const previewStart = performance.now(),
      projection = previewVenueEdit(props.workspace, request);
    const previewMs =
      Math.max(0, Math.round((performance.now() - previewStart) * 10) / 10);
    const original = props.state.objects.find(o => o.entityId === selectedObject.value);
    if (original && !changedTransform(original, c)) {
      seatImpact.value = null;
      status.value = "属性没有变化，无需提交；场景修订不变。";
      return;
    }
    objectProjection.value = projection;
    objectFence.value = request;
    objectCommand.value = c;
    const frameStart = performance.now();
    const frameMs = await frameDuration(frameStart);
    operationTiming.value = {
      label: commandLabel(c),
      previewMs,
      frameMs,
    };
    status.value = "对象预览未提交；命令仅校验房间范围，空间问题需在检查报告中查看。";
  } catch (e) {
    error.value =
      (e as Error).message +
      (deleteImpact.value ? "；" + deleteImpact.value : "");
  }
}
function prepareThreeEdit(edit: VenueEdit) {
  void prepareObject(edit.command, edit);
}
const featureStale = computed(
  () => !!featureCommand.value && featureCommand.value.baseRevision !== props.state.revision,
);
function prepareFeature(c: SpaceFeatureCommand) {
  error.value = "";
  try {
    if (
      !props.canEdit ||
      pending.value ||
      objectCommand.value ||
      templateCommand.value ||
      interactiveBusy.value
    )
      throw Error("请先处理已有预览或检查只读状态");
    featureProjection.value = previewSpaceFeature(props.state, c);
    featureCommand.value = c;
    if (c.type !== "DeleteSpaceFeature") selectedFeature.value = c.feature.featureId;
    status.value = "空间要素预览未提交；确认几何修订不变。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function confirmFeature() {
  error.value = "";
  try {
    if (!featureCommand.value) return;
    const c = featureCommand.value,
      next = commitSpaceFeature(props.state, c, props.canEdit);
    saveScene(next);
    featureCommand.value = null;
    featureProjection.value = null;
    selectedFeature.value = c.type === "DeleteSpaceFeature" ? "" : c.feature.featureId;
    status.value = `已确认空间要素 · 场景修订 ${next.revision}；基础检查结果按修订失效。`;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function cancelFeature() {
  featureCommand.value = null;
  featureProjection.value = null;
  error.value = "";
  status.value = "空间要素预览已取消，确认状态不变。";
}
function repreviewFeature() {
  const c = featureCommand.value;
  if (!c) return;
  prepareFeature({ ...c, baseRevision: props.state.revision });
}
function checkSpace() {
  error.value = "";
  try {
    if (pending.value || objectCommand.value || featureCommand.value || templateCommand.value || interactiveBusy.value)
      throw Error("请先确认或取消预览，再执行检查");
    const report = runSpaceChecks(props.state);
    const current = activeActivity(props.workspace);
    saveWorkspace({
      ...props.workspace,
      activities: props.workspace.activities.map((activity) =>
        activity.id === current.id
          ? { ...activity, scene: { ...activity.scene, spaceReport: report } }
          : activity,
      ),
    });
    status.value = `基础空间检查已完成 · 基于修订 ${report.baseRevision}；未知项不会显示合格。`;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
async function confirmObject() {
  error.value = "";
  try {
    if (!objectCommand.value) return;
    const commitStart = performance.now(),
      nextWorkspace = commitVenueEdit(
      props.workspace,
      objectFence.value!,
      props.canEdit,
    );
    const next = activeActivity(nextWorkspace).scene;
    const c = objectCommand.value;
    const nextSelection =
      c.type === "CreateObject"
        ? c.object.entityId
        : c.type === "CopyObject"
          ? c.newId
          : c.type === "DeleteObject"
            ? ""
            : c.type === "ArrangeObjects"
              ? [c.entityId, ...c.newIds]
              : c.type === "BatchTransformObject"
                ? c.moves.map((m) => m.entityId)
                : c.entityId;
    saveWorkspace(nextWorkspace);
    applySelection(Array.isArray(nextSelection)
      ? nextSelection
      : nextSelection
        ? [nextSelection]
        : []);
    objectCommand.value = null;
    objectProjection.value = null;
    seatImpact.value = null;
    const commitMs =
      Math.max(0, Math.round((performance.now() - commitStart) * 10) / 10);
    const frameStart = performance.now();
    const frameMs = await frameDuration(frameStart);
    operationTiming.value = {
      ...operationTiming.value,
      label: commandLabel(c),
      commitMs,
      frameMs,
    };
    status.value = `已确认本地场景修订 ${next.revision} · 本机单次确认${operationTiming.value.commitMs}ms/画面${frameMs}ms，非性能门禁`;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function cancelObject() {
  seatImpact.value = null;
  objectCommand.value = null;
  objectProjection.value = null;
  objectFence.value = null;
  operationTiming.value = null;
  resetObjectDraft.value++;
  status.value = "对象预览已取消，确认状态不变。";
  error.value = "";
}
function loadProtected() {
  try {
    const next = protectedExample(props.state, props.canEdit);
    saveScene(next);
    error.value = "";
    selectedObject.value = next.objects[0].entityId;
    applySelection([next.objects[0].entityId]);
    status.value = `已载入本地保护样例 · 修订 ${next.revision}，含一名锁定分配。`;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
const props = defineProps<{
  state: RoomState;
  workspace: TemplateWorkspace;
  canEdit: boolean;
  legacySeats: number;
  hideActivityPicker?: boolean;
  saveScene?: (s: RoomState) => void;
  saveWorkspace?: (w: TemplateWorkspace) => void;
}>();
const emit = defineEmits<{
  commit: [RoomState];
  workspace: [TemplateWorkspace];
  focus: [boolean];
  busy: [boolean];
}>();
const draft = reactive(syntheticRoom("pending-room"));
const pending = shallowRef<RoomCommand | null>(null),
  view = ref("2d"),
  renderer = shallowRef<Component | null>(null),
  status = ref(""),
  error = ref(""),
  loading = ref(false);
function saveScene(s: RoomState) {
  if (props.saveScene) props.saveScene(s);
  else emit("commit", s);
}
function saveWorkspace(w: TemplateWorkspace) {
  if (props.saveWorkspace) props.saveWorkspace(w);
  else emit("workspace", w);
}
watch(
  () =>
    !!pending.value ||
    !!objectCommand.value ||
    !!featureCommand.value ||
    !!templateCommand.value ||
    interactiveBusy.value,
  (v) => emit("busy", v),
  { immediate: true },
);
const narrowViewport = window.matchMedia("(max-width: 760px)");
const parametersOpen = ref(!narrowViewport.matches),
  infoOpen = ref(false),
  focused = ref(false);
let parametersBeforeFocus = parametersOpen.value;
function toggleFocus() {
  if (!focused.value) parametersBeforeFocus = parametersOpen.value;
  else parametersOpen.value = parametersBeforeFocus;
  focused.value = !focused.value;
  emit("focus", focused.value);
}
function toggleParameters() {
  if (focused.value) {
    toggleFocus();
    parametersOpen.value = true;
  } else parametersOpen.value = !parametersOpen.value;
}
function escapeFocus(e: KeyboardEvent) {
  if (
    (e.target as Element)?.closest?.(
      'input,textarea,select,[contenteditable="true"]',
    ) ||
    e.defaultPrevented
  )
    return;
  if (e.key === "Escape") {
    if (plan.value?.cancelInteraction()) {
      e.preventDefault();
      return;
    }
    if (conflictIntent.value) {
      conflictIntent.value = null;
      error.value = "";
      e.preventDefault();
      return;
    }
    if (pending.value) {
      cancel();
      e.preventDefault();
      return;
    }
    if (objectCommand.value) {
      cancelObject();
      e.preventDefault();
      return;
    }
    if (featureCommand.value) {
      cancelFeature();
      e.preventDefault();
      return;
    }
    if (templateCommand.value) {
      cancelTemplate();
      e.preventDefault();
      return;
    }
    if (focused.value) toggleFocus();
    else {
      selectedObject.value = "";
      selectedIds.value = [];
    }
    e.preventDefault();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (threeGestureBusy.value) {
      room3D.value?.cancelDrag?.();
      return;
    }
    if (plan.value?.cancelInteraction()) return;
    undo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
    e.preventDefault();
    if (selectedObject.value)
      beginPlacement({
        type: "copy",
        entityId: selectedObject.value,
        token: crypto.randomUUID(),
      });
  } else if (
    e.key === "Delete" &&
    selectedObject.value &&
    !interactiveBusy.value
  ) {
    e.preventDefault();
    prepareObject({
      type: "DeleteObject",
      entityId: selectedObject.value,
      baseRevision: props.state.revision,
    });
  }
}
async function beginPlacement(p: Placement) {
  error.value = "";
  if (
    !props.canEdit ||
    pending.value ||
    objectCommand.value ||
    featureCommand.value ||
    templateCommand.value ||
    interactiveBusy.value
  ) {
    error.value = "请先确认或取消已有预览，或检查只读状态";
    return;
  }
  if (!props.state.room) {
    error.value = "请先确认创建房间";
    return;
  }
  editingMode.value = "objects";
  view.value = "2d";
  loadAttempt++;
  await nextTick();
  placementRequest.value = p;
}
function directEdit(c: VenueEdit, placement?: Placement) {
  error.value = "";
  try {
    const next = commitVenueEdit(props.workspace, c, props.canEdit);
    saveWorkspace(next);
    if (c.command.type === "BatchTransformObject")
      applySelection(c.command.moves.map((m) => m.entityId));
    else
      applySelection(
        c.command.type === "CreateObject"
          ? [c.command.object.entityId]
          : c.command.type === "CopyObject"
            ? [c.command.newId]
            : [c.command.entityId],
      );
    status.value = `已提交场景修订 ${activeActivity(next).scene.revision} · 一次操作可撤销`;
    if (placement?.repeat) placementRequest.value = { ...placement, token: crypto.randomUUID() };
  } catch (e) {
    error.value = (e as Error).message;
    if (isEditStale(props.workspace, c)) {
      conflictIntent.value = c;
      status.value = "修订冲突，保留操作意图；未自动重放。";
    } else if (placement && props.canEdit) {
      placementRequest.value = { ...placement };
    }
  }
}
function repreviewDirect() {
  const c = conflictIntent.value;
  if (!c) return;
  if (c.activityId !== props.workspace.activeId) {
    error.value = "活动已变化，请取消后重新操作";
    return;
  }
  try {
    const request = editFence(props.workspace, {
      ...c.command,
      baseRevision: props.state.revision,
    });
    objectProjection.value = previewVenueEdit(props.workspace, request);
    objectCommand.value = request.command;
    objectFence.value = request;
    conflictIntent.value = null;
    error.value = "";
    status.value = "已按当前修订重新预览，需显式确认。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
const objectStale = computed(
  () => !!objectFence.value && isEditStale(props.workspace, objectFence.value),
);
watch(() => props.state.objects, objects => {
  if (selectedObject.value && !objects.some(o => o.entityId === selectedObject.value)) selectedObject.value = "";
  selectedIds.value = selectedIds.value.filter(id => objects.some(o => o.entityId === id));
  if (selectedIds.value.length && !selectedObject.value)
    selectedObject.value = selectedIds.value[0];
});
watch(() => props.state.features, features => {
  if (selectedFeature.value && !features?.some((f) => f.featureId === selectedFeature.value))
    selectedFeature.value = features?.[0]?.featureId || "";
});
function adaptParameters(e: MediaQueryListEvent) {
  if (e.matches) parametersOpen.value = false;
}
onMounted(() => {
  window.addEventListener("keydown", escapeFocus);
  narrowViewport.addEventListener("change", adaptParameters);
});
let loadAttempt = 0;
const shown = computed(
  () =>
    pending.value?.room ||
    templateProjection.value?.scene.room ||
    objectProjection.value?.room ||
    props.state.room,
);
const stale = computed(
  () => pending.value && pending.value.baseRevision !== props.state.revision,
);
watch(
  () => props.state.room,
  (r) => {
    if (!pending.value)
      Object.assign(draft, r || syntheticRoom("pending-room"));
  },
  { immediate: true },
);
function prepare() {
  error.value = "";
  try {
    if (objectCommand.value || featureCommand.value || templateCommand.value || interactiveBusy.value)
      throw Error("请先确认或取消已有预览");
    if (!props.canEdit) throw Error("当前演示角色只读");
    const command: RoomCommand = {
      type: "ConfigureRoom",
      baseRevision: props.state.revision,
      room: {
        ...draft,
        roomId: props.state.room?.roomId || crypto.randomUUID(),
      },
    };
    const room = previewRoom(props.state, command);
    pending.value = { ...command, room };
    status.value = "房间预览未确认；已确认修订不变。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function confirm() {
  error.value = "";
  try {
    if (!pending.value) return;
    const next = commitRoom(props.state, pending.value, props.canEdit);
    saveScene(next);
    pending.value = null;
    editingMode.value = "objects";
    status.value = `房间已确认到本地原型 · 修订 ${next.revision}，刷新将重置。`;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function cancel() {
  pending.value = null;
  Object.assign(draft, props.state.room || syntheticRoom("pending-room"));
  status.value = "已取消预览，确认状态未变。";
  error.value = "";
}
function undo() {
  error.value = "";
  try {
    if (threeGestureBusy.value) {
      room3D.value?.cancelDrag?.();
      status.value = "已取消3D拖动；确认几何未变化。";
      return;
    }
    if (
      pending.value ||
      objectCommand.value ||
      featureCommand.value ||
      templateCommand.value ||
      interactiveBusy.value
    )
      throw Error("请先确认或取消预览");
    saveScene(undoRoom(props.state, props.canEdit));
    status.value = "已撤销场景操作，并生成新的本地修订。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
async function enable3D() {
  plan.value?.suspendInteraction();
  error.value = "";
  view.value = "3d";
  loading.value = true;
  const attempt = ++loadAttempt;
  try {
    const loaded = (await import("./RoomView3D.vue")).default;
    if (attempt === loadAttempt && view.value === "3d") renderer.value = loaded;
  } catch {
    if (attempt === loadAttempt)
      fail3D("3D 模块载入失败，已返回 2D；房间预览保留");
  } finally {
    if (attempt === loadAttempt) loading.value = false;
  }
}
function fail3D(message: string) {
  loadAttempt++;
  loading.value = false;
  view.value = "2d";
  status.value = message;
}
function guard(e: BeforeUnloadEvent) {
  if (
    pending.value ||
    objectCommand.value ||
    featureCommand.value ||
    templateCommand.value ||
    interactiveBusy.value
  ) {
    e.preventDefault();
    e.returnValue = "";
  }
}
window.addEventListener("beforeunload", guard);
onBeforeUnmount(() => {
  loadAttempt++;
  emit("focus", false);
  emit("busy", false);
  narrowViewport.removeEventListener("change", adaptParameters);
  window.removeEventListener("keydown", escapeFocus);
  window.removeEventListener("beforeunload", guard);
});
</script>
<template>
  <section class="room-editor" :class="{ focused }" aria-label="参数化房间原型">
    <header class="room-heading">
      <h2>房间与对象编排</h2>
      <div class="room-modes" role="group" aria-label="场景编辑模式">
        <button
          :disabled="
            !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
          "
          :aria-pressed="editingMode === 'room'"
          @click="editingMode = 'room'"
        >
          房间尺寸</button
        ><button
          :disabled="
            !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
          "
          :aria-pressed="editingMode === 'objects'"
          @click="editingMode = 'objects'"
        >
          对象编排
        </button>
        <button
          :disabled="
            !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
          "
          :aria-pressed="editingMode === 'space'"
          @click="editingMode = 'space'"
        >
          空间要素
        </button>
        <button
          :disabled="
            !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
          "
          :aria-pressed="editingMode === 'templates'"
          @click="
            editingMode = 'templates';
            parametersOpen = true;
          "
        >
          模板库
        </button>
      </div>
      <label v-if="!hideActivityPicker" class="activity-picker"
        >本地活动<select
          aria-label="当前本地活动"
          :value="workspace.activeId"
          :disabled="
            !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
          "
          @change="changeActivity(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="a in workspace.activities" :key="a.id" :value="a.id">
            {{ a.name }}
          </option>
        </select></label
      >
      <span class="badge warn">本地原型 · 刷新重置</span
      ><span v-if="!canEdit" class="badge neutral">只读演示</span>
      <div class="room-layout-tools">
        <button
          :aria-expanded="parametersOpen && !focused"
          :aria-controls="
            editingMode === 'room'
              ? 'room-parameters'
              : editingMode === 'objects'
                ? 'room-objects'
                : editingMode === 'space'
                  ? 'space-features'
                  : 'room-templates'
          "
          @click="toggleParameters"
        >
          <component
            :is="
              parametersOpen && !focused
                ? IconLayoutSidebarLeftCollapse
                : IconLayoutSidebarLeftExpand
            "
            :size="16"
          />{{ parametersOpen && !focused ? "收起参数" : "展开参数" }}
        </button>
        <button
          :aria-expanded="infoOpen"
          aria-controls="room-information"
          @click="infoOpen = !infoOpen"
        >
          {{ infoOpen ? "收起说明" : "场景说明" }}
        </button>
        <button :aria-pressed="focused" @click="toggleFocus">
          <component :is="focused ? IconMinimize : IconMaximize" :size="16" />{{
            focused ? "退出专注" : "专注画布"
          }}
        </button>
      </div>
    </header>
    <div v-show="infoOpen" id="room-information" class="room-information">
      <p>
        独立空房间样例 · 原会场
        {{ legacySeats.toLocaleString() }} 席保持未标定，不会自动迁入或删除。<a
          href="/?service=1"
          >单桌组真实服务入口</a
        >
      </p>
      <p v-if="shown">
        {{ shown.sourceDetail }}。两视图读取同一参数；3D
        线框含实际高度，非实景还原。
      </p>
      <p>
        空间检查需在空间要素页显式执行；未执行、输入不足或未实现的SP项保持未知。用户录入尺寸保持待核验，消防与结构认证不由平台给出。房间仅存在当前原型会话，不写入
        Java/MySQL 服务。
      </p>
      <p>
        公共活动选择贯通当前活动的名单、规则、排座、版本及查座；旧示意样例保持独立。所有运营功能为会话内原型，刷新重置。
      </p>
      <details class="room-debug">
        <summary>异常状态演示（本地）</summary>
        <button
          :disabled="view !== '3d'"
          @click="fail3D('演示 3D 失败，已返回 2D；房间预览保留')"
        >
          演示房间 3D 失败</button
        ><button
          :disabled="
            (!pending && !objectCommand && !templateCommand) || !canEdit
          "
          @click="
            saveScene({ ...state, revision: state.revision + 1 });
            status = '演示：房间修订变化，几何未变。';
          "
        >
          模拟房间旧修订
        </button>
      </details>
    </div>
    <div v-if="error" class="alert danger" role="alert">{{ error }}</div>
    <div
      v-if="conflictIntent"
      class="room-review"
      aria-label="直接操作修订冲突"
    >
      <strong
        >操作未提交 · 原修订 {{ conflictIntent.command.baseRevision }}</strong
      >
      <p v-if="conflictIntent.command.type === 'TransformObject'">
        保留意图：X {{ conflictIntent.command.x }} / Z
        {{ conflictIntent.command.z }} 米，朝向
        {{ ((conflictIntent.command.rotationY * 180) / Math.PI).toFixed(1) }}°。
      </p>
      <p v-else>保留原放置对象和目标位置，按当前修订重新校验后再确认。</p>
      <button
        @click="
          conflictIntent = null;
          error = '';
        "
      >
        取消冲突意图</button
      ><button :disabled="!canEdit" @click="repreviewDirect">
        按当前修订重新预览
      </button>
    </div>
    <div v-if="status" class="room-status" role="status">{{ status }}</div>
    <div
      class="room-grid"
      :class="{ 'parameters-hidden': !parametersOpen || focused }"
    >
      <form
        v-show="parametersOpen && !focused && editingMode === 'room'"
        id="room-parameters"
        class="room-properties"
        novalidate
        @submit.prevent="prepare"
      >
        <h3>{{ state.room ? "房间参数" : "从合成样板建场" }}</h3>
        <p class="subtle">
          固定样板 synthetic-room-v1。以下范围用于原型体验，不是场地标准。
        </p>
        <fieldset :disabled="!canEdit || !!pending">
          <legend class="sr-only">房间尺寸与来源</legend>
          <label
            >房间名称<input
              aria-label="房间名称"
              v-model="draft.name"
              maxlength="80"
          /></label>
          <div class="room-dimensions">
            <label
              >宽 X（米）<input
                aria-label="房间宽度"
                type="number"
                step="0.1"
                min="1"
                max="200"
                v-model.number="draft.width" /></label
            ><label
              >进深 Z（米）<input
                aria-label="房间进深"
                type="number"
                step="0.1"
                min="1"
                max="200"
                v-model.number="draft.depth" /></label
            ><label
              >高 Y（米）<input
                aria-label="房间高度"
                type="number"
                step="0.1"
                min="1"
                max="30"
                v-model.number="draft.height"
            /></label>
          </div>
          <label
            >尺寸来源<select
              aria-label="房间尺寸来源"
              v-model="draft.source"
              @change="
                draft.sourceDetail =
                  draft.source === 'SYNTHETIC'
                    ? 'R7 工程合成样板；尺寸为虚构参数，非实测场地'
                    : ''
              "
            >
              <option value="SYNTHETIC">合成尺寸 · 非实测</option>
              <option value="USER_UNVERIFIED">用户录入 · 待核验</option>
            </select></label
          >
          <label
            >来源说明<textarea
              aria-label="房间来源说明"
              v-model="draft.sourceDetail"
              rows="3"
              maxlength="240"
            ></textarea>
          </label>
        </fieldset>
        <p v-if="!canEdit" class="alert warn">
          当前演示角色只读，可查看房间与切换视图。
        </p>
        <button class="primary full" :disabled="!canEdit || !!pending">
          {{ state.room ? "预览房间修改" : "预览创建房间" }}
        </button>
        <button
          type="button"
          class="room-undo"
          :disabled="!canEdit || !!pending || !state.history.length"
          @click="undo"
        >
          <IconArrowBackUp :size="16" />撤销上次场景操作
        </button>
        <details class="room-coordinate-details">
          <summary>坐标与来源 · 修订 {{ state.revision }}</summary>
          <dl class="room-facts">
            <dt>原点</dt>
            <dd>西北地面角 (0, 0, 0)</dd>
            <dt>轴向</dt>
            <dd>右手系 · X 向东、Y 向上、Z 向南</dd>
            <dt>单位</dt>
            <dd>米；旧示意坐标不作换算</dd>
            <dt>确认修订</dt>
            <dd>{{ state.revision }}</dd>
            <dt>场景对象</dt>
            <dd>
              {{ state.objects.length }} 个 · 席位
              {{
                state.objects.reduce(
                  (n, o) => n + (o.entity?.seats.length || 0),
                  0,
                )
              }}
              个
            </dd>
          </dl>
        </details>
      </form>
      <RoomObjectsPanel
        v-show="parametersOpen && !focused && editingMode === 'objects'"
        :state="state"
        :selected="selectedObject"
        :selected-ids="selectedIds"
        :reset-draft="resetObjectDraft"
        @dirty="objectDraftDirty = $event"
        :busy="
          !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
        "
        :can-edit="canEdit"
        @preview="prepareObject"
        @place="beginPlacement"
        @select="selectObject"
        @select-many="selectMany"
        @example="loadProtected"
        @undo="undo"
      />
      <SpaceFeaturesPanel
        v-show="parametersOpen && !focused && editingMode === 'space'"
        v-model:selected="selectedFeature"
        :state="state"
        :busy="
          !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
        "
        :can-edit="canEdit"
        @preview="prepareFeature"
        @run="checkSpace"
        @undo="undo"
      />
      <TemplatePanel
        v-show="parametersOpen && !focused && editingMode === 'templates'"
        :workspace="workspace"
        :state="state"
        :selected="selectedObject"
        :busy="
          !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
        "
        :can-edit="canEdit"
        @preview="prepareTemplate"
        @protect="protectSource"
      />
      <main class="room-workspace">
        <div class="room-toolbar">
          <div class="room-modes" role="group" aria-label="房间视图">
            <button
              :aria-pressed="view === '2d'"
              :class="{ active: view === '2d' }"
              @click="
                view = '2d';
                loadAttempt++;
              "
            >
              <IconMap :size="16" />2D 房间</button
            ><button
              :disabled="!shown"
              :aria-pressed="view === '3d'"
              :class="{ active: view === '3d' }"
              @click="enable3D"
            >
              <IconCube :size="16" />3D 房间
            </button>
          </div>
          <span
            >{{
              pending || objectCommand || featureCommand || templateCommand
                ? "预览 · 未确认"
                : state.room
                  ? "已确认 · 本地"
                  : "尚未创建"
            }}
            · 场景修订 {{ state.revision }} ·
            {{ shown ? roomCheckLabel(shown) : "空房间样例" }}</span
          >
        </div>
        <div v-if="placementRequest && view === '3d'" class="room-selection" role="status">
          放置已暂停，意图保留；返回 2D 继续放置。<button @click="plan?.cancelInteraction()">取消放置</button>
        </div>
        <div v-if="selectedSummary" class="room-selection" aria-label="当前对象状态">
          <span>{{ objectCommand ? '预览未确认' : '选中' }}：{{ selectedSummary.name }}（{{ selectedObject.slice(0, 6) }}） · X {{ selectedSummary.x }} / Z {{ selectedSummary.z }} 米 · {{ (selectedSummary.rotationY * 180 / Math.PI).toFixed(1) }}° · {{ selectedSummary.seats.length }} 席 · {{ selectedSummary.locked ? '布局锁定' : canEdit ? '布局可编辑' : '只读' }}</span>
          <span v-if="selectedIds.length > 1">共选 {{ selectedIds.length }} 个对象；拖动任一选中对象整体移动。</span>
          <span v-if="objectDraftDirty && !objectCommand">属性输入未预览</span>
          <button v-if="!parametersOpen || focused" @click="toggleParameters">编辑所选属性</button>
        </div>
        <div class="room-stage">
          <div v-if="!shown" class="room-empty">
            <IconCube :size="38" />
            <h3>从一个有尺寸的空房间开始</h3>
            <p>左侧已填入合成样板。先预览，再确认创建；不会改动原有排座。</p>
          </div>
          <template v-else>
            <component
              v-if="view === '3d' && renderer && !loading"
              :is="renderer"
              ref="room3D"
              :room="shown"
              :objects="visibleObjects"
              :features="visibleFeatures"
              :selected="selectedObject"
              :base-revision="state.revision"
              :activity-id="workspace.activeId"
              :workspace-revision="workspace.revision"
              :can-edit="canEdit"
              :busy="operationBusy"
              :occupied="
                (templateProjection?.scene || state).assignments.map(
                  (a) => a.seatId,
                )
              "
              @select="selectObject"
              @edit-transform="prepareObject"
              @gesture-edit="prepareThreeEdit"
              @busy="threeGestureBusy = $event"
              @failed="fail3D"
            />
            <div v-else-if="view === '3d'" class="room-empty" role="status">
              正在载入房间 3D 视图…
            </div>
            <VenuePlan
              v-show="view === '2d'"
              :visible="view === '2d'"
              ref="plan"
              :room="shown"
              :state="state"
              :objects="visibleObjects"
              :features="visibleFeatures"
              :report="state.spaceReport"
              :selected="selectedObject"
              :selected-ids="selectedIds"
              :can-edit="canEdit"
              :busy="
                !!pending ||
                !!objectCommand ||
                !!featureCommand ||
                !!templateCommand ||
                !!conflictIntent
              "
              :activity-id="workspace.activeId"
              :workspace-revision="workspace.revision"
              :placement="placementRequest"
              :viewport="planViewport"
              @viewport="planViewport=$event"
              @select="selectObject"
              @select-many="selectMany"
              @commit="directEdit"
              @busy="gestureBusy = $event"
              @placement-end="placementRequest = null"
              @message="status = $event"
            />
          </template>
        </div>
        <template v-if="shown"
          ><div class="room-summary">
            <strong>{{ shown.name }}</strong
            ><span
              >{{ shown.width }} × {{ shown.depth }} ×
              {{ shown.height }} 米</span
            ><span>{{ roomCheckLabel(shown) }}</span>
            <span>对象 {{ state.objects.length }} · 空间要素 {{ (state.features || []).length }} · 已确认席位 {{ state.objects.reduce((n,o) => n + (o.entity?.seats.length || 0), 0) }} · 已分配 {{ state.assignments.length }} 人</span>
          </div>
        </template>
        <div
          v-if="templateCommand && templateProjection"
          class="room-review"
          aria-label="模板操作预览"
        >
          <h3>{{ templateProjection.impact.label }} · 未确认</h3>
          <p>
            新增 {{ templateProjection.impact.added.length }} / 删除
            {{ templateProjection.impact.removed.length }} / 修改
            {{ templateProjection.impact.changed.length }} 个对象；保留覆盖来源
            {{ templateProjection.impact.retained.length }} 个；清除覆盖
            {{ templateProjection.impact.cleared }} 项。
          </p>
          <p v-if="templateProjection.newActivity">
            新活动使用全新房间、对象与席位身份；人员/分配/锁定为0。原活动完整保留。
          </p>
          <p v-if="templateProjection.impact.adopted.length">
            接管本地对象
            {{ templateProjection.impact.adopted.length }}
            个：保留对象/席位身份及当前值，转为场馆来源覆盖；原独立桌型来源解除。
          </p>
          <p v-if="templateCommand.type === 'SaveTemplate'">
            只保存已确认配置为不可变的会话快照，不包含人员、分配、锁定、权限或未确认预览。
          </p>
          <details>
            <summary>查看配置与对象差异</summary>
            <p v-if="templateProjection.version">
              {{ templateProjection.version.name }} · 固定 v{{
                templateProjection.version.version
              }}
              · {{ templateProjection.version.items.length }} 个对象
            </p>
            <p>
              房间变化：{{
                templateProjection.impact.roomChanges.join("、") || "无"
              }}
            </p>
            <p>
              新增：{{ templateProjection.impact.added.join("、") || "无" }}
            </p>
            <p>
              删除：{{ templateProjection.impact.removed.join("、") || "无" }}
            </p>
            <p>
              修改：{{ templateProjection.impact.changed.join("、") || "无" }}
            </p>
            <p v-if="templateProjection.impact.adopted.length">
              接管：{{ templateProjection.impact.adopted.join("、") }}
            </p>
            <p v-for="line in templateProjection.impact.seatChanges" :key="line">席位变化：{{ line }}</p>
            <p v-for="line in templateProjection.impact.retained" :key="line">
              保留 {{ line }}
            </p>
          </details>
          <p v-if="templateStale" class="alert danger">
            活动或模板修订已变化，确认已阻断；保留意图后重新预览。
          </p>
          <div class="room-actions">
            <button @click="cancelTemplate">取消模板预览</button
            ><button
              v-if="templateStale"
              :disabled="!canEdit"
              @click="repreviewTemplate"
            >
              按当前模板修订重新预览</button
            ><button
              class="primary"
              :disabled="!canEdit || !!templateStale"
              @click="confirmTemplate"
            >
              确认模板操作
            </button>
          </div>
        </div>
        <div v-if="featureCommand && featureProjection" class="room-review" aria-label="空间要素操作预览">
          <h3>空间要素变更预览 · 未确认</h3>
          <p>
            {{ { CreateSpaceFeature: '新增', UpdateSpaceFeature: '修改', DeleteSpaceFeature: '删除' }[featureCommand.type] }}
            · 要素 {{ (state.features || []).length }} → {{ (featureProjection.features || []).length }}；
            对象/席位身份与人员分配保持。
          </p>
          <p v-if="featureCommand.type !== 'DeleteSpaceFeature'">
            {{ featureCommand.feature.name }} · X {{ featureCommand.feature.x }} / Z {{ featureCommand.feature.z }}米 ·
            {{ featureCommand.feature.width }}×{{ featureCommand.feature.depth }}米 ·
            {{ featureCommand.feature.source === 'SYNTHETIC' ? '合成非实测' : '用户录入待核验' }}
          </p>
          <p v-else>将删除所选空间要素；已有对象和席位不被自动移动或删除。</p>
          <p v-if="spaceReportStale(state)" class="alert warn">当前检查报告已因几何修订过期。</p>
          <p v-if="featureStale" class="alert danger">输入已过期，请按当前修订重新预览。</p>
          <div class="room-actions">
            <button @click="cancelFeature">取消空间要素预览</button><button
              v-if="featureStale"
              :disabled="!canEdit"
              @click="repreviewFeature"
            >按当前要素修订重新预览</button><button
              class="primary"
              :disabled="!canEdit || featureStale"
              @click="confirmFeature"
            >确认空间要素操作</button>
          </div>
        </div>
        <div v-if="objectCommand || seatImpact" class="room-review" aria-label="对象操作预览">
          <template v-if="objectCommand">
          <h3>对象变更预览 · 未确认</h3>
          <p>
            {{
              {
                CreateObject: "添加对象",
                TransformObject: "修改对象",
                ConfigureTable: "配置桌型与席位",
                CopyObject: "复制对象",
                DeleteObject: "删除对象",
                ArrangeObjects: "生成对象阵列",
                BatchTransformObject: "批量移动或排布",
              }[objectCommand.type]
            }}
            · 对象 {{ state.objects.length }} →
            {{ objectProjection?.objects.length }}；{{
              state.assignments.length
            }}
            个人员分配保持。
          </p>
          <p v-if="reviewObject?.entity">
            {{ reviewObject.entity.name }} · X {{ reviewObject.entity.x }} / Z
            {{ reviewObject.entity.z }} 米 ·
            {{
              Number(
                ((reviewObject.entity.rotationY * 180) / Math.PI).toFixed(1),
              )
            }}° · {{ reviewObject.entity.seats.length }} 席。
          </p>
          <p v-if="seatImpact">新增 {{ seatImpact.added.length }} / 保留 {{ seatImpact.retained.length }} / 移除 {{ seatImpact.removed.length }} 席；存续身份和人员分配保持，已发布快照不变。</p>
          <p v-if="objectCommand.type === 'DeleteObject'">
            {{ deleteImpact }}确认后按当前状态执行，可通过合法撤销恢复。
          </p>
          <p v-if="objectCommand.type === 'CopyObject'">
            副本生成全新对象与席位身份，不复制人员分配或锁定。
          </p>
          <p v-if="operationTiming?.previewMs !== undefined">
            本机单次预览{{ operationTiming.previewMs }}ms / 画面{{ operationTiming.frameMs }}ms；仅记录该样例，不作为性能门禁。
          </p>
          <p v-if="objectStale" class="alert danger">
            输入已过期，请按当前修订重新预览。
          </p>
          <div class="room-actions">
            <button @click="cancelObject">取消对象预览</button
            ><button
              v-if="objectStale"
              :disabled="!canEdit"
              @click="
                prepareObject({
                  ...objectCommand,
                  baseRevision: state.revision,
                })
              "
            >
              按当前对象修订重新预览</button
            ><button
              class="primary"
              :disabled="!canEdit || objectStale"
              @click="confirmObject"
            >
              确认对象操作
            </button>
          </div>
          </template>
        <div v-if="seatImpact" class="seat-impact" aria-label="席位配置影响">
          <h3>{{ seatImpact.name }} · 席位影响{{ objectCommand ? '预览未确认' : '检查未通过，确认布局不变' }}</h3>
          <p>{{ configurationLabel(seatImpact.before) }} → {{ configurationLabel(seatImpact.after) }}</p>
          <p>新增 {{ seatImpact.added.length }} / 保留 {{ seatImpact.retained.length }} / 移除 {{ seatImpact.removed.length }} 席。{{ seatImpact.layoutLocked ? '布局已锁定。' : '' }}{{ seatImpact.ruleReferenced ? 'VIP桌组规则引用保留，候选需重验。' : '' }}已发布快照不变。</p>
          <details :open="!objectCommand">
            <summary>查看具体席号、身份与保护影响</summary>
            <p v-for="group in [{label:'移除', seats:seatImpact.removed}, {label:'新增', seats:seatImpact.added}, {label:'保留', seats:seatImpact.retained}]" :key="group.label">
              {{ group.label }}：<span v-if="!group.seats.length">无</span>
              <span v-for="s in group.seats" :key="s.seatId" class="seat-impact-line">{{ s.label }} · {{ s.slot }} · {{ s.seatId }}{{ s.reasons.length ? '：' + s.reasons.join('、') : '：无占用/锁定/席位配置引用' }}</span>
            </p>
          </details>
          <button v-if="!objectCommand" @click="cancelObject">关闭影响并还原参数</button>
        </div>
        </div>
        <div v-if="pending" class="room-review" aria-label="房间修改预览">
          <h3>
            {{ state.room ? "确认房间尺寸与来源的变化" : "确认创建空房间" }}
          </h3>
          <p>
            {{
              state.room
                ? `${state.room.width} × ${state.room.depth} × ${state.room.height}`
                : "未创建"
            }}
            → {{ pending.room.width }} × {{ pending.room.depth }} ×
            {{ pending.room.height }} 米；来源：{{
              pending.room.source === "SYNTHETIC"
                ? "合成尺寸"
                : "用户录入待核验"
            }}。
          </p>
          <details class="room-change-details">
            <summary>名称、来源说明与保留对象</summary>
            <p>
              名称：{{ state.room?.name || "未创建" }} →
              {{ pending.room.name }}；原来源：{{
                state.room
                  ? state.room.source === "SYNTHETIC"
                    ? "合成尺寸"
                    : "用户录入待核验"
                  : "无"
              }}。
            </p>
            <p>
              来源说明：{{ state.room?.sourceDetail || "无" }} →
              {{ pending.room.sourceDetail }}
            </p>
            <p>
              已有房间对象
              {{ state.objects.length }}
              个，均保留；原会场人员、分配、锁定和历史版本不变。
            </p>
          </details>
          <p v-if="stale" class="alert danger">
            房间修订已变化。参数已保留，请重新预览。
          </p>
          <div class="room-actions">
            <button @click="cancel">取消房间预览</button
            ><button v-if="stale" :disabled="!canEdit" @click="prepare">
              按当前房间修订重新预览</button
            ><button
              class="primary"
              :disabled="!canEdit || !!stale"
              @click="confirm"
            >
              确认房间{{ state.room ? "修改" : "创建" }}
            </button>
          </div>
        </div>
      </main>
    </div>
  </section>
</template>
<style scoped>
.room-editor {
  padding: 8px 12px;
  min-width: 0;
}
.room-heading {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.room-heading h2 {
  margin: 0;
  font-size: 16px;
}
.activity-picker {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.activity-picker select {
  max-width: 180px;
  min-height: 32px;
  font-size: 12px;
}
.room-layout-tools {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-left: auto;
}
.room-layout-tools button,
.room-modes button {
  min-height: 32px;
  padding: 6px 10px;
  font-size: 12px;
}
.room-information {
  padding: 8px 12px;
  margin-bottom: 8px;
  background: #eef3fa;
  border-radius: 6px;
  max-height: 180px;
  overflow: auto;
  color: #56647a;
  font-size: 12px;
  line-height: 1.7;
}
.room-information p {
  margin: 4px 0;
}
.room-information a {
  margin-left: 8px;
  color: #1769ed;
}
.room-status {
  padding: 4px 0 8px;
  font-size: 12px;
  color: #365271;
}
.room-grid {
  display: grid;
  grid-template-columns: 250px minmax(0, 1fr);
  height: calc(100dvh - 204px);
  min-height: 440px;
  border: 1px solid #dde5ef;
  border-radius: 8px;
  overflow: hidden;
  background: white;
}
.room-grid.parameters-hidden {
  grid-template-columns: minmax(0, 1fr);
}
.room-properties {
  padding: 12px;
  border-right: 1px solid #dde5ef;
  overflow: auto;
  min-height: 0;
  font-size: 12px;
}
.room-properties h3 {
  font-size: 14px;
  margin: 0 0 8px;
}
.room-properties .subtle {
  line-height: 1.5;
  font-size: 11px;
  margin: 0;
}
.room-properties fieldset {
  border: 0;
  padding: 0;
  margin: 12px 0;
}
.room-properties label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
}
.room-properties input,
.room-properties select,
.room-properties textarea {
  width: 100%;
  min-width: 0;
  min-height: 32px;
  padding: 6px 8px;
  font-size: 13px;
}
.room-properties textarea {
  resize: vertical;
}
.room-dimensions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 10px;
}
.room-dimensions label:last-child {
  grid-column: 1/-1;
}
.room-undo {
  margin-top: 8px;
  width: 100%;
}
.room-properties button {
  font-size: 12px;
  min-height: 34px;
}
.room-coordinate-details {
  margin-top: 16px;
  color: #56647a;
}
.room-coordinate-details summary {
  cursor: pointer;
}
.room-facts {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  gap: 8px;
  line-height: 1.6;
  margin-top: 12px;
}
.room-facts dd {
  margin: 0;
}
.room-workspace {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 8px 10px;
  overflow: auto;
}
.room-toolbar {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  flex-shrink: 0;
}
.room-toolbar > span {
  font-size: 12px;
  color: #56647a;
}
.room-modes {
  display: flex;
  gap: 6px;
}
.room-modes .active {
  color: #1769ed;
  background: #eef5ff;
  border-color: #9ebff0;
}
.room-selection { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding-top: 6px; font-size: 12px; overflow-wrap: anywhere; flex-shrink: 0; }
.room-selection button { min-height: 30px; font-size: 12px; }
.room-stage {
  flex: 1 0 240px;
  min-height: 240px;
  margin: 8px 0;
  background: #fafcff;
  border: 1px solid #dde5ef;
  border-radius: 6px;
  overflow: hidden;
}
.room-plan {
  display: block;
  width: 100%;
  height: 100%;
}
.room-plan text {
  font-size: var(--room-label-size);
  fill: #365271;
}
.room-empty {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 12px;
  padding: 20px;
  text-align: center;
  color: #56647a;
}
.room-empty h3 {
  color: #17233d;
  margin: 0;
}
.room-empty p {
  max-width: 42ch;
  line-height: 1.8;
  margin: 0;
}
.room-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  font-size: 12px;
  flex-shrink: 0;
  line-height: 1.7;
}
.room-summary strong {
  font-weight: 600;
}
.room-review {
  overflow-wrap: anywhere;
  flex-shrink: 0;
  margin-top: 8px;
  padding: 10px;
  background: #eef5ff;
  border: 1px solid #c6dcff;
  border-radius: 6px;
  max-height: 230px;
  overflow: auto;
}
.seat-impact { margin-top: 8px; border-top: 1px solid #c6dcff; padding-top: 8px; }
.seat-impact-line { display: block; margin: 4px 0; overflow-wrap: anywhere; }
.room-review h3 {
  font-size: 13px;
  margin: 0 0 6px;
}
.room-review p {
  margin: 6px 0;
  line-height: 1.6;
  font-size: 12px;
}
.room-change-details {
  font-size: 12px;
  color: #365271;
}
.room-change-details summary {
  cursor: pointer;
}
.room-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 8px;
}
.room-actions button {
  min-height: 34px;
  font-size: 12px;
}
.room-debug {
  font-size: 12px;
  color: #56647a;
  margin-top: 8px;
}
.room-debug button {
  margin: 8px 8px 0 0;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.room-editor.focused {
  height: 100dvh;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  background: #f5f7fb;
}
.focused .room-grid {
  flex: 1;
  min-height: 0;
  height: auto;
}
.focused .room-stage {
  min-height: 200px;
}
@media (max-width: 760px) {
  .room-grid {
    height: auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .room-workspace {
    min-height: 420px;
  }
  .room-stage {
    height: 340px;
    flex: 0 0 340px;
  }
  .room-properties {
    max-height: 400px;
    border-right: 0;
    border-top: 1px solid #dde5ef;
  }
  .room-dimensions {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .room-dimensions label:last-child {
    grid-column: auto;
  }
  .room-layout-tools {
    margin-left: 0;
    width: 100%;
  }
  .room-editor.focused .room-workspace {
    flex: 1;
    min-height: 0;
  }
  .room-editor.focused .room-stage {
    height: auto;
    flex: 1 0 180px;
  }
  .focused .room-grid {
    min-height: 0;
  }
  .room-review {
    max-height: 220px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .room-review {
    animation: room-review-in 0.18s ease-out;
  }
  @keyframes room-review-in {
    from {
      clip-path: inset(0 0 25% 0);
    }
    to {
      clip-path: inset(0);
    }
  }
}
</style>
