<script setup lang="ts">
import {VenueOperationError} from "./venue-errors";
import {STANDARD_CAPACITY,capacityLimit,capacityMessage,experimentalProfiles,type CapacityPolicy} from "./room-object-budget";
import {measureVenuePhase,recordVenuePhase,observeVenueInput,takeVenueInput} from "./venue-performance";
import {
  computed,
  reactive,
  ref,
  shallowRef,
  watch,
  watchEffect,
  onBeforeUnmount,
  onMounted,
  nextTick,
} from "vue";
import {
  IconCube,
  IconMap,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconMaximize,
  IconMinimize,
  IconInfoCircle,
  IconLayoutSidebarRightCollapse,
  IconLayoutSidebarRightExpand,
  IconKeyboard,
  IconHistory,
} from "@tabler/icons-vue";
import {
  syntheticRoom,
  previewRoom,
  commitRoom,
  undoRoom,
  redoRoom,
  geometrySnapshot,
  roomCheckLabel,
  type RoomState,
  type RoomObject,
  type RoomCommand,
  type RoomGeometry,
  type SpaceCheckIssue,
} from "./room-core";
import { confirmedInventory } from "./venue-presentation";
import { configurationLabel, tableConfiguration } from "./table-configuration";
import type { Component } from "vue";
import RoomObjectsPanel from "./RoomObjectsPanel.vue";
import VenueReviewDialog from "./VenueReviewDialog.vue";
import SpaceFeaturesPanel from "./SpaceFeaturesPanel.vue";
import VenueDisplayMenu from './VenueDisplayMenu.vue';
import { ElSelect, ElOption, ElCheckbox } from './ep';
import {DEFAULT_VENUE_LAYERS,objectLayer,kindLayer,objectVisible,featureVisible,type VenueLayers,type VenueLayer} from './venue-layers';
import VenuePlan from "./VenuePlan.vue";
import {deriveVenueIntent} from "./venue-intent";
import {spaceIssueKey} from "./venue-space-review";
import {describeSelectionComposition,selectionComposition} from "./venue-selection-summary";
import {DEFAULT_CANVAS_DISPLAY,DEFAULT_THREE_DISPLAY,type CanvasDisplay,type ThreeDisplay} from "./venue-display";
import {
  commitVenueEdit,
  previewVenueEdit,
  editFence,
  isEditStale,
  changedTransform,
  normalizeAngle,
  tableSeatImpact,
  type VenueEdit,
  type Placement,
  type Viewport,
} from "./venue-editing";
import TemplatePanel from "./TemplatePanel.vue";
import { copySelection, pasteCommand, type VenueClipboard } from "./venue-clipboard";
import { ghostObject, type PoseDraft } from "./venue-ghost";
import {
  previewTemplate,
  commitTemplate,
  switchActivity,
  activeActivity,
  bindingSummary,
  describeOverrides,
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
    if(!layers.value.tables||!layers.value.equipment)throw Error('请先在画布显示中显示桌椅与设备分类，再操作模板。');
    if (
      pending.value ||
      objectCommand.value ||
      featureCommand.value ||
      interactiveBusy.value || inputDirty.value ||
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
    redoStack.value = [];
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
    if (inputDirty.value) throw Error("请先处理未预览输入");
    const next = protectTemplateInstance(props.workspace, id, props.canEdit);
    applyWorkspace(next);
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
    if (inputDirty.value) throw Error("请先处理未预览输入");
    saveWorkspace(switchActivity(props.workspace, id));
    selectMany([]);
    status.value = "已切换本地活动，原活动草稿保留。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
import { protectedExample, type ObjectCommand } from "./room-objects";
import {
  materializeVenueLayoutPlan,
  venueLayoutDirectionLabels,
  venueLayoutDirections,
  venueLayoutKindLabels,
  venueLayoutKinds,
  venueLayoutPlans,
  banquetSeatOptions,
  workshopSeatOptions,
  type VenueLayoutDensity,
  type VenueLayoutDirection,
  type VenueLayoutKind,
  type VenueLayoutPlan,
  type WorkshopTableKind,
} from "./venue-layout-blueprints";
import {
  commitSpaceFeature,
  previewSpaceFeature,
  runSpaceChecks,
  spaceReportStale,
  type SpaceFeatureCommand,
} from "./space-features";
const newId = () => crypto.randomUUID();
const libraryOpen = ref(window.innerWidth > 1100), threeEditing = ref(false), featureDraftDirty = ref(false);
const inventory = computed(() => confirmedInventory(props.state));
const inventoryDelta = computed(() => {
  const projected = objectProjection.value || templateProjection.value?.scene;
  if (!projected) return '';
  const after = confirmedInventory(projected), before = inventory.value;
  return `候选预计：物品 ${after.items - before.items >= 0 ? '+' : ''}${after.items - before.items} / 席位 ${after.seats - before.seats >= 0 ? '+' : ''}${after.seats - before.seats}`;
});
const assignmentContext = computed(() => !!activeActivity(props.workspace).operations || props.state.assignments.length > 0);
// 3D 席位联动：禁用/预留取自活动策略事实源；无策略会话两者为空，不虚构状态。
const selectedSeatId = ref("");
const seatPolicies = computed(() => activeActivity(props.workspace).operations?.policies || {});
const disabledSeatIds = computed(() =>
  Object.entries(seatPolicies.value).filter(([, p]) => p.disabled).map(([id]) => id),
);
const reservedSeatIds = computed(() =>
  Object.entries(seatPolicies.value).filter(([, p]) => p.reserved).map(([id]) => id),
);
function selectSeatFrom3D(seatId: string) {
  selectedSeatId.value = seatId;
  if (!seatId) return;
  const seat = visibleObjects.value.flatMap(o => o.entity?.seats || []).find(s => s.seatId === seatId);
  if (!seat) return;
  const occupied = (templateProjection.value?.scene || props.state).assignments.some(a => a.seatId === seatId);
  const policy = seatPolicies.value[seatId];
  const states = [
    occupied ? '已占用' : '未占用',
    policy?.disabled ? '已禁用' : '',
    policy?.reserved ? '已预留' : '',
    seat.locked ? '席位锁定' : '',
  ].filter(Boolean);
  status.value = `已选席位 ${seat.code || seat.anchorId} · ${states.join(' · ')} · 身份 ${seatId}`;
}
const layoutTarget = computed(() => Number(layoutTargetText.value));
const layoutZones = computed(() => (props.state.features || []).filter(feature => feature.kind === "ZONE"));
const layoutFixedEquipmentIssue = computed(() => {
  const equipmentKinds = new Set<string>();
  for (const object of props.state.objects) {
    const entity = object.entity;
    if (!entity || !["舞台", "大屏", "讲台"].includes(entity.kind))
      return "标准会议布局仅支持复用舞台、大屏、讲台；已有桌椅时，请先撤销试放或移除桌椅后再试";
    if (entity.locked) return "既有固定设备已锁定，不能用于标准会议布局";
    if (entity.seats.length) return "既有固定设备产生席位，不能作为模板设备复用";
    if (equipmentKinds.has(entity.kind)) return `同类既有设备“${entity.kind}”超过1个，请先手动处理`;
    equipmentKinds.add(entity.kind);
  }
  return "";
});
const layoutErrorMessage = computed(() => {
  if (!props.state.room) return "";
  if (!Number.isInteger(layoutTarget.value) || layoutTarget.value < 2 || layoutTarget.value > 2000)
    return "目标人数须为2—2000的整数。";
  return "";
});
const layoutPlans = shallowRef<VenueLayoutPlan[] | null>(null);
const layoutPlansError = ref("");
const layoutEntryUnavailable = computed(() => {
  if (!props.state.room) return "先确认房间后再使用标准会议布局";
  if (!props.canEdit) return "当前只读，不能生成布局";
  if (pending.value || objectCommand.value || featureCommand.value || templateCommand.value || interactiveBusy.value)
    return "请先处理已有预览或放置";
  if (inputDirty.value) return "请先预览或还原未处理输入";
  if (layoutFixedEquipmentIssue.value) return layoutFixedEquipmentIssue.value;
  if (props.state.assignments.length) return "标准会议布局不支持已有分配";
  if (props.state.bindings.length) return "标准会议布局仅支持无模板绑定空场";
  return "";
});
function openLayoutDialog() {
  if (layoutEntryUnavailable.value) {
    error.value = layoutEntryUnavailable.value;
    return;
  }
  error.value = "";
  layoutDialogOpen.value = true;
}
function previewLayout(layout: VenueLayoutPlan, density: VenueLayoutDensity) {
  if (!layout.canGenerate) return;
  layoutDialogOpen.value = false;
  const objects = materializeVenueLayoutPlan(layout, () => crypto.randomUUID(), () => crypto.randomUUID());
  void prepareObject({
    type: "CreateVenueLayout",
    baseRevision: props.state.revision,
    layoutId: layout.layoutId,
    layoutKind: layout.kind,
    density,
    targetAttendance: layout.targetAttendance,
    unitSeatCount: layout.kind === "BANQUET" || layout.kind === "WORKSHOP" ? Number(layoutUnitSeatCount.value) : undefined,
    workshopTableKind: layout.kind === "WORKSHOP" ? layoutWorkshopTableKind.value : undefined,
    targetFeatureId: layoutTargetFeatureId.value || undefined,
    direction: layoutDirection.value,
    reusedEquipmentIds: [...layout.reusedEquipmentIds],
    objects,
  });
}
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
const canvasDisplay=ref<CanvasDisplay>({...DEFAULT_CANVAS_DISPLAY});
const threeDisplay=ref<ThreeDisplay>({...DEFAULT_THREE_DISPLAY});
const layers=ref<VenueLayers>({...DEFAULT_VENUE_LAYERS});
const quickMore=ref<HTMLDetailsElement>();
const shortcutHelpOpen=ref(false);
function closeQuickMore(){if(quickMore.value?.open){quickMore.value.open=false;quickMore.value.querySelector('summary')?.focus();}}
function quickMenuBlur(event:FocusEvent){if(quickMore.value&&!quickMore.value.contains(event.relatedTarget as Node|null))quickMore.value.open=false;}
const quickDisabledReason=computed(()=>visibilityReason.value||(!props.canEdit?'当前只读，不能修改':inputDirty.value?'请先预览或还原未处理输入':selectedSummary.value?.locked?'布局已锁定，不能移动或旋转':''));
const room3D = shallowRef<{ cancelDrag?: () => void; locate?: () => void; stopEditing?:()=>void; cameraState?: () => import("./venue-display").SavedThreeCamera | null } | null>(null);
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
const objectReview=ref<HTMLElement>();
const objectOperationId=ref('');

const objectsPanel = ref<InstanceType<typeof RoomObjectsPanel>>();
const spacePanel = ref<InstanceType<typeof SpaceFeaturesPanel>>();
const objectCancelButton = ref<HTMLButtonElement>();
const arrangeDialogOpen = ref(false);
const layoutDialogOpen = ref(false);
const layoutKind = ref<VenueLayoutKind>("THEATER");
const layoutTargetText = ref("48");
const layoutIncludeStage = ref(false);
const layoutUnitSeatCount = ref(10);
const layoutWorkshopTableKind = ref<WorkshopTableKind>("长桌");
const layoutTargetFeatureId = ref("");
const layoutDirection = ref<VenueLayoutDirection>("AUTO");
watch(layoutKind, kind => {
  if (kind === "BANQUET" && ![6, 8, 10, 12].includes(layoutUnitSeatCount.value))
    layoutUnitSeatCount.value = 10;
  if (kind === "WORKSHOP") {
    if (layoutWorkshopTableKind.value === "课桌式")
      layoutUnitSeatCount.value = 6;
    else if (![6, 8, 10, 12].includes(layoutUnitSeatCount.value))
      layoutUnitSeatCount.value = 8;
  }
});
watch(layoutWorkshopTableKind, kind => {
  if (kind === "课桌式") layoutUnitSeatCount.value = 6;
});
const locatedIssueKey = ref("");
const relatedIssueCount = computed(() => props.state.spaceReport?.issues.filter(i=>i.status!=='PASS' && i.objectIds.some(id=>selectedIds.value.includes(id))).length || 0);
async function returnToReport() {
  if (focused.value) toggleFocus();
  showContext('space'); await nextTick(); spacePanel.value?.focusReport();
}
const batchUnavailable = computed(() => visibilityReason.value || (!props.canEdit ? '当前只读，不能批量修改' : view.value === '3d' ? '3D多选仅观察，请返回2D' :
  props.state.objects.some(o => selectedIds.value.includes(o.entityId) && o.entity?.locked) ? '所选包含布局锁定，请取消相关选择' :
  inputDirty.value ? '输入未预览，请先预览或还原后排列' : ''));
async function openBatchMove() {
  if (focused.value) toggleFocus();
  showContext('objects');
  await nextTick(); objectsPanel.value?.focusBatchMove();
}
async function openArrayDialog() {
  showContext('objects');
  await nextTick();
  objectsPanel.value?.openArrayDialog();
}
async function arrangeSelection(action: 'left'|'right'|'top'|'bottom'|'x'|'z') {
  if (batchUnavailable.value) { error.value = batchUnavailable.value; return false; }
  if (focused.value) toggleFocus();
  showContext('objects'); await nextTick(); objectsPanel.value?.quickArrange(action);
  return true;
}
async function runArrange(action: 'left'|'right'|'top'|'bottom'|'x'|'z') {
  if (await arrangeSelection(action)) arrangeDialogOpen.value = false;
}
const resetObjectDraft = ref(0), objectDraftDirty = ref(false);
// 幽灵预览（15.16 数值输入↔画布联动）：面板位姿草稿的纯视觉投影，不写确认态、不生成候选。
const objectPoseDraft = shallowRef<PoseDraft | null>(null);
function onPoseDraft(value: PoseDraft | null) {
  const prev = objectPoseDraft.value;
  if (value && prev && value.entityId === prev.entityId && value.x === prev.x && value.z === prev.z
    && value.degrees === prev.degrees && value.name === prev.name) return;
  objectPoseDraft.value = value;
}
const objectGhost = computed(() => ghostObject(props.state, objectPoseDraft.value, {
  busy: operationBusy.value,
  interactive: interactiveBusy.value,
}));
const selectedSource = computed(() => {
  const bindings = props.state.bindings.filter(b => b.keys.some(key => b.itemIds[key] === selectedObject.value));
  return bindings.map(b => `${props.workspace.templates.find(v => v.versionId === b.versionId)?.name || '固定模板'} · ${bindingSummary(b)}；${describeOverrides(b, props.state).join('；')}`).join(' / ') || '工程合成预设 · 非实测';
});
function showContext(mode: string) {
  editingMode.value = mode; parametersOpen.value = true;
  if (window.innerWidth <= 1100) libraryOpen.value = false;
}
async function openRoomParameters() {
  if (focused.value) toggleFocus();
  showContext('room');
  await nextTick();
  const input = document.querySelector<HTMLInputElement>('#room-parameters input[aria-label="房间名称"]');
  input?.focus();
}
function toggleLibrary() {
  libraryOpen.value = !libraryOpen.value;
  if (libraryOpen.value && window.innerWidth <= 1100) parametersOpen.value = false;
}
const selectedSummary = computed(() => visibleObjects.value.find(o => o.entityId === selectedObject.value)?.entity);
const selectionProtection = computed(() => {
  const objects = props.state.objects.filter(o => selectedIds.value.includes(o.entityId));
  const seats = objects.flatMap(o => o.entity?.seats || []);
  const assigned = props.state.assignments.filter(a => seats.some(s => s.seatId === a.seatId)).length;
  return `${assignmentContext.value ? `所选已分配 ${assigned} 人` : '分配上下文未加载'}；${objects.some(o => o.entity?.locked) ? '包含布局锁定' : '布局未锁定'}；${seats.filter(s => s.locked).length} 个锁定席位`;
});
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
const hiddenSelection=computed(()=>visibleObjects.value.filter(o=>selectedIds.value.includes(o.entityId)&&!objectVisible(o,layers.value)));
const visibilityReason=computed(()=>hiddenSelection.value.length?`所选含${hiddenSelection.value.length}个隐藏物品，请先显示所选分类并定位。`:'');
function changeLayer(key:VenueLayer,show:boolean){
  if(operationBusy.value||placementRequest.value){error.value='请先处理候选或放置，再调整分类。';return;}
  plan.value?.cancelInteraction(false,'layer-change');room3D.value?.cancelDrag?.();
  layers.value={...layers.value,[key]:show};
  if(hiddenSelection.value.length)room3D.value?.stopEditing?.();
  status.value='仅调整显示；选择、统计和检查事实保留。';
}
function revealObjectClasses(ids:readonly string[]){
  const next={...layers.value};for(const o of visibleObjects.value)if(ids.includes(o.entityId))next[objectLayer(o)]=true;layers.value=next;
}
async function revealSelection(){if(operationBusy.value||placementRequest.value){error.value='请先处理候选或放置，再显示分类。';return;}revealObjectClasses(selectedIds.value);await nextTick();locateSelection();status.value='已显示所选分类并定位；未预览输入仍保留。';}
async function revealFeature(id:string){if(operationBusy.value||placementRequest.value){error.value='请先处理候选或放置，再显示分类。';return;}const f=visibleFeatures.value.find(f=>f.featureId===id);if(!f)return;layers.value={...layers.value,[f.kind]:true};if(view.value==='3d'){view.value='2d';loadAttempt++;}await nextTick();plan.value?.locatePoint(f.x,f.z);status.value='已显示空间要素分类；修改仍须预览确认。';}
function guardVisibleEdit(c:ObjectCommand){
 const ids=c.type==='CreateObject'||c.type==='CreateVenueLayout'||c.type==='PasteObjects'?[]:c.type==='BatchTransformObject'?c.moves.map(m=>m.entityId):c.type==='BatchDeleteObjects'?c.entityIds:[c.entityId];
 if(props.state.objects.some(o=>ids.includes(o.entityId)&&!objectVisible(o,layers.value)))throw Error('请先显示所选分类并定位，再修改隐藏物品。');
}
// Ephemeral observation keys identify exactly which projection is submitted, never business IDs.
const renderKeys=new WeakMap<object,number>();let nextRenderKey=0;
function renderKey(value:object){if(!renderKeys.has(value))renderKeys.set(value,++nextRenderKey);return renderKeys.get(value);}
const renderToken=computed(()=>{
 const candidate=templateProjection.value?.scene||objectProjection.value||featureProjection.value||pending.value;
 return `${candidate?'candidate':'confirmed'}:${props.workspace.activeId}:${props.state.revision}:${renderKey(candidate||props.state)}:selection-${renderKey(selectedIds.value)}`;
});
const previewObjectIds=computed(()=>{
 const c=objectCommand.value;if(!c)return templateProjection.value?.scene.objects.map(o=>o.entityId)||[];
 return c.type==='CreateObject'?[c.object.entityId]:c.type==='CreateVenueLayout'?c.objects.map(o=>o.entityId):c.type==='CopyObject'?[c.newId]:c.type==='PasteObjects'?c.items.map(i=>i.newId):c.type==='BatchTransformObject'?c.moves.map(m=>m.entityId):c.type==='BatchDeleteObjects'?c.entityIds:c.type==='ArrangeObjects'?[c.entityId,...c.newIds]:[c.entityId];
});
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
      : c.type === "CreateVenueLayout"
        ? ""
      : c.type === "CopyObject"
        ? c.newId
        : c.type === "BatchTransformObject" || c.type === "BatchDeleteObjects" || c.type === "PasteObjects"
          ? ""
          : c.entityId;
  return (
    c.type === "DeleteObject" ? props.state.objects : visibleObjects.value
  ).find((o) => o.entityId === id);
});
const candidateAffectedCount = computed(() => {
  const c=objectCommand.value;
  if(!c)return 0;
  if(c.type==='BatchTransformObject')return c.moves.length;
 if(c.type==='BatchDeleteObjects')return c.entityIds.length;
 if(c.type==='PasteObjects')return c.items.length;
 if(c.type==='ArrangeObjects')return c.rows*c.columns;
 if(c.type==='CreateVenueLayout')return c.objects.length;
  return 1;
});
const candidateInventoryDelta = computed(() => {
  if(!objectProjection.value||!objectCommand.value)return {items:0,seats:0};
  const before=inventory.value,after=confirmedInventory(objectProjection.value);
  return {items:after.items-before.items,seats:after.seats-before.seats};
});
const candidateDeltaText = computed(() => {
  if(!objectCommand.value)return '';
  const d=candidateInventoryDelta.value;
  const sign=(n:number)=>`${n>=0?'+':''}${n}`;
  return `物品 ${sign(d.items)} / 业务席位 ${sign(d.seats)}`;
});
const batchDeleteImpact = computed(() => {
  const c = objectCommand.value;
  if (!c || c.type !== 'BatchDeleteObjects') return '';
  const objects = props.state.objects.filter(o => c.entityIds.includes(o.entityId));
  const seats = objects.flatMap(o => o.entity?.seats || []);
  const assigned = props.state.assignments.filter(a => seats.some(s => s.seatId === a.seatId));
  return `合计移除 ${seats.length} 席${assignmentContext.value ? `，涉及 ${assigned.length} 个已加载分配` : '；分配上下文未加载'}；任一对象锁定或有分配/席位引用都会整批拒绝，不会自动迁移。`;
});
const candidateDetails = computed(() => {
  const c=objectCommand.value;
  if(!c)return [];
  if(c.type==='BatchTransformObject')return c.moves.map(move=>{
    const source=props.state.objects.find(o=>o.entityId===move.entityId);
    return {name:source?.entity?.name||move.entityId,id:move.entityId,detail:`X ${move.x} / Z ${move.z} 米`};
  });
  if(c.type==='BatchDeleteObjects')return c.entityIds.map(id=>{
    const source=props.state.objects.find(o=>o.entityId===id);
    return {name:source?.entity?.name||id,id,detail:`删除 · ${source?.entity?.seats.length||0} 席`};
  });
  if(c.type==='PasteObjects')return c.items.map(item=>({
    name:item.entity.name,id:item.newId,detail:`X ${item.entity.x} / Z ${item.entity.z} 米 · ${item.entity.seats.length||0} 席`
  }));
  if(c.type==='ArrangeObjects')return objectProjection.value?.objects
    .filter(o=>o.entityId===c.entityId||c.newIds.includes(o.entityId))
    .map(o=>({name:o.entity?.name||o.entityId,id:o.entityId,detail:`X ${o.entity?.x} / Z ${o.entity?.z} 米${o.entityId===c.entityId?' · 来源':''}`}))||[];
  if(c.type==='CreateVenueLayout')return objectProjection.value?.objects.map(o=>({
    name:o.entity?.name||o.entityId,id:o.entityId,
    detail:`X ${o.entity?.x} / Z ${o.entity?.z} 米 · ${o.entity?.seats.length||0}席 · ${o.entity?.seats.length?'桌组':'设备'}${c.reusedEquipmentIds.includes(o.entityId)?' · 既有复用，不移动':''}`
  }))||[];
  const id=c.type==='CreateObject'?c.object.entityId:c.type==='CopyObject'?c.newId:c.entityId;
  const projected=objectProjection.value?.objects.find(o=>o.entityId===id)||props.state.objects.find(o=>o.entityId===id);
  return [{name:projected?.entity?.name||id,id,detail:`X ${projected?.entity?.x} / Z ${projected?.entity?.z} 米 · ${projected?.entity?.seats.length||0} 席`}];
});
function selectionAllowed(ids: readonly string[]) {
  if (ids.join('|') === selectedIds.value.join('|')) return true;
  if (objectDraftDirty.value) {
    error.value = '所选属性输入未预览，请先预览并确认，或还原已确认属性后切换选择。';
    return false;
  }
  return true;
}
function selectObject(id: string) {
  if (!selectionAllowed(id ? [id] : [])) return;
  if (
    !pending.value &&
    !objectCommand.value &&
    !featureCommand.value &&
    !templateCommand.value &&
    !interactiveBusy.value
  ) {
    if (id) editingMode.value = "objects";
    selectedObject.value = id;
    selectedIds.value = id ? [id] : [];
  }
}
function selectMany(ids: string[]) {
  if (!selectionAllowed(ids)) return;
  if (
    !pending.value &&
    !objectCommand.value &&
    !featureCommand.value &&
    !templateCommand.value &&
    !interactiveBusy.value
  ) { applySelection(ids); if (ids.length) editingMode.value = "objects"; }
}
function applySelection(ids: string[]) {
  if (ids.length) editingMode.value = "objects";
  selectedIds.value = ids;
  selectedObject.value = ids[0] || "";
}
function commandLabel(c: ObjectCommand) {
  return {
    CreateObject: "添加对象",
    CreateVenueLayout: "生成标准会议布局",
    TransformObject: "修改对象",
    ConfigureTable: "配置桌型与席位",
    CopyObject: "复制对象",
    PasteObjects: "粘贴对象",
    DeleteObject: "删除对象",
    BatchDeleteObjects: "批量删除对象",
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
  objectOperationId.value='';
  const input=takeVenueInput();
  const trace={operationId:input?.operationId,commandType:c.type};
  error.value = "";
  deleteImpact.value =
    c.type === "DeleteObject" ? describeDelete(c.entityId) : "";
  try {
    guardVisibleEdit(c);
    seatImpact.value = c.type === "ConfigureTable" ? tableSeatImpact(props.workspace, c) : null;
    if (
      !props.canEdit ||
      pending.value ||
      featureCommand.value ||
      templateCommand.value ||
      interactiveBusy.value
    )
      throw Error("请先处理房间预览或检查只读状态");
    if (roomDraftDirty.value || featureDraftDirty.value) throw Error("请先预览或还原房间/空间要素输入，再修改物品");
    if (objectDraftDirty.value && ["CreateObject", "CreateVenueLayout", "ArrangeObjects", "DeleteObject", "BatchDeleteObjects", "PasteObjects"].includes(c.type)) throw Error("请先预览或还原所选属性，再新增、阵列、粘贴或删除物品");
    const request = edit ?? editFence(props.workspace, c);
    if (isEditStale(props.workspace, request))
      throw Error("活动或场景修订已变化，请重新预览");
    const previewStart = performance.now(),
      projection = measureVenuePhase("command",()=>previewVenueEdit(props.workspace, request,capacity.value),trace);
    const previewMs =
      Math.max(0, Math.round((performance.now() - previewStart) * 10) / 10);
    const original = props.state.objects.find(o => o.entityId === selectedObject.value);
    if (original && !changedTransform(original, c)) {
      seatImpact.value = null;
      status.value = "属性没有变化，无需提交；场景修订不变。";
      return;
    }
    if(c.type==='CreateObject')layers.value={...layers.value,[objectLayer(c.object)]:true};
    if(c.type==='CreateVenueLayout')layers.value={...layers.value,tables:true,equipment:true};
    if(c.type==='PasteObjects'){const next={...layers.value};for(const item of c.items)next[kindLayer(item.entity.kind)]=true;layers.value=next;}
    const projectionStart=performance.now();
    objectOperationId.value=input?.operationId||'';
    objectProjection.value = projection;
    objectFence.value = request;
    objectCommand.value = c;
    await nextTick();
    recordVenuePhase('projection-update',projectionStart,{...trace,renderToken:renderToken.value});
    const review=objectReview.value;
    if(input&&review?.isConnected&&review.getBoundingClientRect().height>0&&getComputedStyle(review).visibility!=='hidden')
      recordVenuePhase('candidate-visible',input.at,{...trace,renderToken:renderToken.value,stage:'DOM-only-not-GPU-presentation'});
    if (c.type === "CreateVenueLayout") await locateCandidate(false);
    if (objectFence.value !== request || objectCommand.value !== c) return;
    objectCancelButton.value?.focus({ preventScroll: true });
    const frameStart = performance.now();
    const frameMs = await frameDuration(frameStart);
    if (objectFence.value !== request || objectCommand.value !== c) return;
    operationTiming.value = {
      label: commandLabel(c),
      previewMs,
      frameMs,
    };
    status.value = "对象预览未提交；命令仅校验房间范围，空间问题需在检查报告中查看。";
  } catch (e) {
    captureOperationError(e,c,deleteImpact.value ? "；"+deleteImpact.value : "");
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
    if (roomDraftDirty.value || objectDraftDirty.value) throw Error("请先预览或还原房间/物品输入，再修改空间要素");
    if(c.type!=='CreateSpaceFeature'){const target=props.state.features?.find(f=>f.featureId===(c.type==='DeleteSpaceFeature'?c.featureId:c.feature.featureId));if(target&&!featureVisible(target,layers.value))throw Error('请先显示空间要素分类，再修改。');}
    featureProjection.value = previewSpaceFeature(props.state, c);
    if(c.type==='CreateSpaceFeature')layers.value={...layers.value,[c.feature.kind]:true};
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
    applyScene(next);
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
    if (pending.value || objectCommand.value || featureCommand.value || templateCommand.value || interactiveBusy.value || inputDirty.value)
      throw Error("请先处理未预览输入或候选，再执行检查");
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
    locatedIssueKey.value = "";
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
      nextWorkspace = measureVenuePhase("command",()=>commitVenueEdit(
      props.workspace,
      objectFence.value!,
      props.canEdit,capacity.value,
    ));
    const next = activeActivity(nextWorkspace).scene;
    const c = objectCommand.value;
    const nextSelection =
      c.type === "CreateObject"
        ? c.object.entityId
        : c.type === "CreateVenueLayout"
          ? c.objects.map(o => o.entityId)
        : c.type === "CopyObject"
          ? c.newId
          : c.type === "PasteObjects"
            ? c.items.map(i => i.newId)
            : c.type === "DeleteObject"
            ? ""
            : c.type === "ArrangeObjects"
              ? [c.entityId, ...c.newIds]
              : c.type === "BatchTransformObject"
                ? c.moves.map((m) => m.entityId)
                : c.type === "BatchDeleteObjects"
                  ? []
                  : c.entityId;
    applyWorkspace(nextWorkspace);
    restoreLayoutReviewViewport();
    applySelection(Array.isArray(nextSelection)
      ? nextSelection
      : nextSelection
        ? [nextSelection]
        : []);
    objectCommand.value = null;
    objectFence.value = null;
    objectProjection.value = null;
    objectOperationId.value='';
    seatImpact.value = null;
    const commitMs =
      Math.max(0, Math.round((performance.now() - commitStart) * 10) / 10);
    const frameStart = performance.now();
    const frameMs = await frameDuration(frameStart);
    if (props.state.revision !== next.revision || objectCommand.value) return;
    operationTiming.value = {
      ...operationTiming.value,
      label: commandLabel(c),
      commitMs,
      frameMs,
    };
    status.value = `已确认本地场景修订 ${next.revision} · 本机单次确认${operationTiming.value.commitMs}ms/画面${frameMs}ms，非性能门禁`;
  } catch (e) {
    if(objectCommand.value)captureOperationError(e,objectCommand.value); else error.value=(e as Error).message;
  }
}
function cancelObject() {
  restoreLayoutReviewViewport();
  objectOperationId.value='';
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
    if (operationBusy.value || interactiveBusy.value || inputDirty.value) throw Error("请先处理已有输入或预览");
    const next = protectedExample(props.state, props.canEdit);
    applyScene(next);
    error.value = "";
    selectedObject.value = next.objects[0].entityId;
    applySelection([next.objects[0].entityId]);
    status.value = `已载入本地保护样例 · 修订 ${next.revision}，含一名锁定分配。`;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
const props = defineProps<{
  capacityPolicy?:CapacityPolicy;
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
const capacity=computed(()=>props.capacityPolicy||STANDARD_CAPACITY);
// 标准会议布局方案生成：放在全部依赖声明之后，避免 watchEffect 立即执行时的 TDZ。
// 生成失败必须有可见原因：此前 catch 静默吞掉异常，对话框既无方案也无提示。
watchEffect(() => {
  if (!props.state.room || layoutErrorMessage.value) { layoutPlans.value = null; layoutPlansError.value = ""; return; }
  try {
    layoutPlans.value = venueLayoutPlans(props.state.room, {
      kind: layoutKind.value,
      targetAttendance: layoutTarget.value,
      includeStage: layoutIncludeStage.value,
      unitSeatCount: layoutKind.value === "BANQUET" || layoutKind.value === "WORKSHOP"
        ? Number(layoutUnitSeatCount.value)
        : undefined,
      workshopTableKind: layoutKind.value === "WORKSHOP" ? layoutWorkshopTableKind.value : undefined,
    }, capacityLimit(capacity.value), {
      features: props.state.features || [],
      objects: props.state.objects,
      targetFeatureId: layoutTargetFeatureId.value || undefined,
      direction: layoutDirection.value,
    });
    layoutPlansError.value = "";
  } catch (e) {
    layoutPlans.value = null;
    layoutPlansError.value = `布局方案生成失败：${(e as Error).message}`;
  }
});
const experimental=computed(()=>capacity.value.mode==='experiment');
function defaultRoom(){return experimental.value?{...syntheticRoom("pending-room"),name:"大场实验合成大厅",width:160,depth:160,height:6,sourceDetail:"性能实验合成160×160×6米大厅，非实际场地"}:syntheticRoom("pending-room");}
const labOpen=ref(false),exitLabOpen=ref(false);
let approvedExit=false;
function requestExitLab(){if(operationBusy.value||interactiveBusy.value||inputDirty.value){error.value="请先处理输入或候选，再退出实验。";return;}infoOpen.value=false;exitLabOpen.value=true;}
function exitLab(){if(operationBusy.value||interactiveBusy.value||inputDirty.value){exitLabOpen.value=false;error.value="请先处理输入或候选，再退出实验。";return;}approvedExit=true;window.location.assign("/prototype");}
const draft = reactive(defaultRoom());
const roomDraftDirty = computed(() => {
  const baseline = props.state.room || defaultRoom();
  return ['name','width','depth','height','source','sourceDetail'].some(key => draft[key as keyof typeof draft] !== baseline[key as keyof typeof baseline]);
});
const inputDirty = computed(() => objectDraftDirty.value || roomDraftDirty.value || featureDraftDirty.value);
function locateSelection() {
  if (view.value === '3d') room3D.value?.locate?.();
  else plan.value?.locate();
}
// Compact by default; keep the full review available without resizing the renderer.
const reviewCollapsed = ref(true);
let viewportBeforeLayoutReview: Viewport | undefined;
function restoreLayoutReviewViewport() {
  if (viewportBeforeLayoutReview) plan.value?.restoreViewport(viewportBeforeLayoutReview);
  viewportBeforeLayoutReview = undefined;
}
watch(() => objectCommand.value, () => { reviewCollapsed.value = true; });
async function locateCandidate(announce = true) {
  const command = objectCommand.value;
  const ids = new Set(previewObjectIds.value);
  if (command?.type === 'CreateVenueLayout') command.reusedEquipmentIds.forEach(id => ids.add(id));
  const projected = objectProjection.value?.objects.filter(o => ids.has(o.entityId)) || [];
  const objects = projected.length ? projected : props.state.objects.filter(o => ids.has(o.entityId));
  if (!objects.length) return;
  if (view.value === '3d') { view.value = '2d'; loadAttempt++; }
  await nextTick();
  if (objectCommand.value !== command || !objectReview.value) return;
  const previous = plan.value?.fitReviewBounds(objects.reduce<Pick<RoomObject, 'minX'|'maxX'|'minZ'|'maxZ'>>((a, o) => ({
    minX: Math.min(a.minX, o.minX), maxX: Math.max(a.maxX, o.maxX),
    minZ: Math.min(a.minZ, o.minZ), maxZ: Math.max(a.maxZ, o.maxZ),
  }), objects[0]), objectReview.value.getBoundingClientRect());
  if (!announce) viewportBeforeLayoutReview = previous;
  if (announce) status.value = '已在2D适应候选范围；候选仍未确认。';
}
function quickRotate(degrees: number) {
  plan.value?.step(degrees);
}
// 画布右键菜单动作分发：复用与快捷条/面板一致的既有入口与守卫。
function handleContextAction({ action, entityId }: { action: string; entityId: string }) {
  error.value = '';
  try {
    if (action === 'copy') {
      beginPlacement({ type: 'copy', entityId, token: newId() });
    } else if (action === 'rotate+') {
      quickRotate(15);
    } else if (action === 'rotate-') {
      quickRotate(-15);
    } else if (action === 'delete') {
      prepareObject({ type: 'DeleteObject', baseRevision: props.state.revision, entityId });
    } else if (action === 'batch-delete') {
      prepareObject({ type: 'BatchDeleteObjects', baseRevision: props.state.revision, entityIds: [...selectedIds.value] });
    } else if (action === 'arrange') {
      arrangeDialogOpen.value = true;
    } else if (action === 'properties') {
      showContext('objects');
    }
  } catch (e) {
    error.value = (e as Error).message;
  }
}
// 多选批量旋转：复用 BatchTransformObject 的逐对象 rotationY，一次候选一次修订。
function quickRotateMany(degrees: number) {
  error.value = '';
  try {
    if (view.value !== '2d') throw Error('批量旋转在 2D 画布使用；请返回 2D 或单选后编辑。');
    if (!props.canEdit || inputDirty.value || hiddenSelection.value.length)
      throw Error(quickDisabledReason.value || '当前不能批量旋转');
    const objects = visibleObjects.value.filter(o => selectedIds.value.includes(o.entityId) && o.entity);
    if (!objects.length) return;
    if (objects.some(o => o.entity!.locked)) throw Error('所选包含布局锁定对象，不能批量旋转');
    prepareObject({
      type: 'BatchTransformObject',
      baseRevision: props.state.revision,
      moves: objects.map(o => ({
        entityId: o.entityId,
        name: o.entity!.name,
        x: o.entity!.x,
        z: o.entity!.z,
        rotationY: normalizeAngle(o.entity!.rotationY + (degrees * Math.PI) / 180),
      })),
    });
  } catch (e) {
    error.value = (e as Error).message;
  }
}
async function locateZone(id:string){
  if(operationBusy.value||inputDirty.value||interactiveBusy.value){error.value='请先处理输入或预览，再定位分区。';return;}
  const zone=props.state.features?.find(f=>f.featureId===id&&f.kind==='ZONE');if(!zone){error.value='分区已不存在，请重新选择。';return;}
  error.value='';layers.value={...layers.value,ZONE:true};
  if(view.value==='3d'){view.value='2d';loadAttempt++;await nextTick();}
  plan.value?.locateBounds({minX:zone.x-zone.width/2,maxX:zone.x+zone.width/2,minZ:zone.z-zone.depth/2,maxZ:zone.z+zone.depth/2});
  status.value=`已在2D定位分区“${zone.name}”；选择、几何和检查事实不变。`;
}
async function locateIssue(target: { objectIds: string[]; featureIds: string[]; x?: number; z?: number; checkId?: SpaceCheckIssue['checkId']; title?: string }) {
  // 定位动作必须给用户可见结论；异常不再静默（此前字段形状异常时无任何反馈）。
  try {
    if (operationBusy.value || inputDirty.value) { error.value = '请先处理输入或预览，再定位问题。'; return; }
    if (target.checkId && target.title) {
      const issueKey=spaceIssueKey({checkId:target.checkId,title:target.title});
      locatedIssueKey.value=props.state.spaceReport?.issues.some(issue=>spaceIssueKey(issue)===issueKey)?issueKey:'';
    } else locatedIssueKey.value='';
    if ((target.objectIds || []).length) {
      const ids = target.objectIds.filter(id => props.state.objects.some(o => o.entityId === id));
      if (!ids.length) { error.value = '旧报告中的物品已不存在，请重新检查。'; return; }
      error.value='';revealObjectClasses(ids);selectMany(ids); showContext('objects');
      await nextTick(); locateSelection(); objectsPanel.value?.focusContext();
    } else if ((target.featureIds || []).length) {
      const id = target.featureIds.find(id => props.state.features?.some(f => f.featureId === id));
      if (!id) { error.value = '旧报告中的空间要素已不存在，请重新检查。'; return; }
      error.value='';const feature=visibleFeatures.value.find(f=>f.featureId===id);if(feature)layers.value={...layers.value,[feature.kind]:true};selectedFeature.value = id; showContext('space');
      if (view.value === '3d') {
        view.value = '2d'; loadAttempt++; await nextTick();
        status.value = '空间要素问题已返回2D定位；3D当前仅支持对象定位。';
      } else if (target.checkId && target.title) {
        // 检查项关联要素定位成功：给出状态说明，避免“已定位”只体现在列表高亮上（UI-14）。
        status.value = `已定位检查项 ${target.checkId} · ${target.title}；关联要素已在列表中高亮，未知项不表示合格。`;
      }
      await nextTick(); spacePanel.value?.focusContext();
      if (target.x !== undefined && target.z !== undefined) plan.value?.locatePoint(target.x,target.z);
    } else if (target.checkId && target.title) {
      // 无对象/要素定位目标的检查项（如未实现的 SP）：滚动到报告卡片给出可见定位，避免点击无反馈。
      await nextTick();
      document.querySelector('.space-panel .check-result[data-located="true"]')?.scrollIntoView({ block: 'center' });
      status.value = `已定位检查项 ${target.checkId} · ${target.title}；未知项不表示合格，需补齐来源或要素后重检。`;
    }
  } catch (e) {
    error.value = `定位检查项失败：${(e as Error).message}`;
  }
}
const pending = shallowRef<RoomCommand | null>(null),
  view = ref<"2d" | "3d">("2d"),
  renderer = shallowRef<Component | null>(null),
  status = ref(""),
  error = ref(""),
  loading = ref(false);
const operationError = shallowRef<{text:string;ids:readonly string[];field:string}|null>(null);
const currentOperationError = computed(()=>operationError.value?.text===error.value?operationError.value:null);
const shortError = computed(() => error.value.replace(/\s*[（(][\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}[)）]/gi, ''));
function onObjectFieldChange(field: string) {
  if (!field || currentOperationError.value?.field !== field) return;
  operationError.value = null;
  error.value = '';
  status.value = '输入已修改，待重新校验。';
}
const errorObjects = computed(()=>props.state.objects.filter(o=>currentOperationError.value?.ids.includes(o.entityId)));
const canLocateError = computed(()=>!operationBusy.value&&!interactiveBusy.value&&(!inputDirty.value||errorObjects.value.every(o=>selectedIds.value.includes(o.entityId))));
function captureOperationError(e:unknown,c:ObjectCommand,suffix='') {
  error.value=(e as Error).message+suffix;
  const meta=e instanceof VenueOperationError?e:null, field=meta?.fields[0];
  const prefix=c.type==='BatchTransformObject'?'批量':c.type==='ArrangeObjects'?'阵列':'对象 ';
  const oldEntity=c.type==='ConfigureTable'?props.state.objects.find(o=>o.entityId===c.entityId)?.entity:null;
  const seatField=c.type==='ConfigureTable'&&oldEntity?(c.configuration.seatsA<tableConfiguration(oldEntity).seatsA?'圆桌或A边席数':c.configuration.seatsB<tableConfiguration(oldEntity).seatsB?'B边席数':''):'';
  const label=field==='x'?(prefix==='批量'?'批量X位移':prefix==='阵列'?'阵列X间距':'对象 X'):
    field==='z'?(prefix==='批量'?'批量Z位移':prefix==='阵列'?'阵列Z间距':'对象 Z'):
    field==='name'?'对象名称':field==='angle'?'对象角度':field==='seats'?seatField:'';
  operationError.value={text:error.value,ids:meta?.objectIds||[],field:label};
}
async function focusOperationError() {
  if(!currentOperationError.value?.field||operationBusy.value||!props.canEdit||hiddenSelection.value.length)return;
  if(view.value==='3d'){view.value='2d';loadAttempt++;}
  showContext('objects');await nextTick();await objectsPanel.value?.focusErrorField(currentOperationError.value.field);
}
async function locateOperationError() {
  if(!canLocateError.value||!errorObjects.value.length)return;
  const ids=errorObjects.value.map(o=>o.entityId);
  // An unpreviewed form may retain its selection; never replace it to navigate an error.
  if(!inputDirty.value)applySelection(ids);
  revealObjectClasses(ids);showContext('objects');await nextTick();locateSelection();objectsPanel.value?.focusContext();
}
function saveScene(s: RoomState) {
  if (props.saveScene) props.saveScene(s);
  else emit("commit", s);
}
// 重做栈：撤销时压入被替换的几何；任何新的场景提交都使其失效（applyScene）。
// historyLength 是撤销前的历史长度，重做要求当前历史恰好少一层，防止场景被外部替换后误恢复。
type RedoEntry = { geometry: RoomGeometry; historyLength: number; label: string };
// shallowRef：条目保持原始对象，避免深层响应式代理进入 structuredClone。
const redoStack = shallowRef<RedoEntry[]>([]);
// 顶栏撤销/重做的禁用原因（与 UX153 禁用原因可达原则一致；仅解释，不改变守卫）。
const undoTitle = computed(() =>
  !props.canEdit ? "当前只读，不能撤销"
  : operationBusy.value ? "请先确认或取消候选/预览，再撤销"
  : inputDirty.value ? "有未预览输入，先预览或还原后再撤销"
  : props.state.history.length ? "撤销上次场景操作"
  : "还没有可撤销的场景操作");const redoTitle = computed(() =>
  !props.canEdit ? "当前只读，不能重做"
  : operationBusy.value ? "请先确认或取消候选/预览，再重做"
  : inputDirty.value ? "有未预览输入，先预览或还原后再重做"
  : redoStack.value.length ? "重做上次撤销的场景操作"
  : "没有可重做的操作；撤销后可用");
function applyScene(s: RoomState) {
  redoStack.value = [];
  saveScene(s);
}
function applyWorkspace(w: TemplateWorkspace) {
  redoStack.value = [];
  saveWorkspace(w);
}
function redo() {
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
    if (inputDirty.value) throw Error("请先处理未预览输入，再重做");
    const entry = redoStack.value.at(-1);
    if (!entry) return;
    if (props.state.history.length !== entry.historyLength - 1) {
      redoStack.value = [];
      throw Error("场景已在撤销后发生变化，无法重做；请继续新的编辑");
    }
    saveScene(applyRedo(props.state, entry));
    status.value = "已重做上次撤销的场景操作，并生成新的本地修订。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
watch(
  () => props.workspace.activeId,
  () => {
    redoStack.value = [];
    selectedSeatId.value = "";
  },
);
// 撤销历史面板：列出检查点（操作标签+原始修订）并支持点选多级回退/重做。
// 每次撤销/重做各生成一个新修订（既有语义），逐层走 undo()/redo() 保持保护与重做栈一致。
const historyMenu = ref<HTMLDetailsElement>();
const historyGuardHint = computed(() =>
  !props.canEdit ? "当前只读，不能撤销或重做"
  : operationBusy.value ? "请先确认或取消候选/预览，再回退历史"
  : inputDirty.value ? "有未预览输入，先预览或还原后再回退历史"
  : interactiveBusy.value ? "请先结束手势或放置，再回退历史" : "");
const undoRows = computed(() =>
  props.state.history
    .map((h, i) => ({ index: i, label: h.historyLabel || "更早操作", steps: props.state.history.length - i }))
    .reverse(),
);
const redoRows = computed(() =>
  redoStack.value
    .map((e, j) => ({ stackIndex: j, label: e.label, steps: redoStack.value.length - j }))
    .reverse(),
);
function closeHistoryMenu(focus = false) {
  if (historyMenu.value?.open) {
    historyMenu.value.open = false;
    if (focus) historyMenu.value.querySelector("summary")?.focus();
  }
}
function historyMenuBlur(event: FocusEvent) {
  if (historyMenu.value && !historyMenu.value.contains(event.relatedTarget as Node | null)) historyMenu.value.open = false;
}
async function rollbackTo(index: number) {
  closeHistoryMenu(true);
  error.value = "";
  try {
    if (historyGuardHint.value) throw Error(historyGuardHint.value);
    let current = props.state;
    const steps = current.history.length - index;
    let done = 0, blocked = "";
    const chain: RoomState[] = [];
    while (current.history.length > index) {
      try {
        current = applyUndo(current);
        chain.push(current);
        done++;
      } catch (e) {
        blocked = (e as Error).message;
        break;
      }
    }
    // 逐次提交：宿主侧按修订 +1 逐层应用，链上每步都是独立可撤销的修订。
    for (const next of chain) saveScene(next);
    if (blocked) error.value = `已回退 ${done} 步；第 ${done + 1} 步被保护规则阻止：${blocked}`;
    else if (done) status.value = `已回退 ${done} 步 · 修订 ${props.state.revision}；每步均可重做。`;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
async function redoTo(stackIndex: number) {
  closeHistoryMenu(true);
  error.value = "";
  try {
    if (historyGuardHint.value) throw Error(historyGuardHint.value);
    let current = props.state;
    const steps = redoStack.value.length - stackIndex;
    let done = 0, blocked = "";
    const chain: RoomState[] = [];
    for (let k = 0; k < steps; k++) {
      const entry = redoStack.value.at(-1);
      if (!entry) break;
      try {
        current = applyRedo(current, entry);
        chain.push(current);
        done++;
      } catch (e) {
        blocked = (e as Error).message;
        break;
      }
    }
    for (const next of chain) saveScene(next);
    if (blocked) error.value = `已重做 ${done} 步；第 ${done + 1} 步被阻止：${blocked}`;
    else if (done) status.value = `已重做 ${done} 步 · 修订 ${props.state.revision}。`;
  } catch (e) {
    error.value = (e as Error).message;
  }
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
    interactiveBusy.value || inputDirty.value,
  (v) => emit("busy", v),
  { immediate: true },
);
const narrowViewport = window.matchMedia("(max-width: 760px)");
const compactViewport = window.matchMedia("(max-width: 1100px)");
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
  if (parametersOpen.value && window.innerWidth <= 1100) libraryOpen.value = false;
}
// 会话剪贴板：Ctrl/⌘ C 复制所选对象快照（深拷贝，不随源对象变化），V 粘贴为新身份候选，X 剪切=复制+删除候选。
// 仅存组件内存，刷新清空；不携带人员分配或锁定，粘贴走既有预览-确认管线。
const clipboard = shallowRef<VenueClipboard>([]);
async function copyShortcut(cut: boolean) {
  if (!selectedIds.value.length) return;
  const snapshots = copySelection(visibleObjects.value, selectedIds.value);
  const lockedCount = visibleObjects.value.filter(
    (o) => selectedIds.value.includes(o.entityId) && o.entity?.locked,
  ).length;
  if (!snapshots.length) {
    error.value = "所选对象不可复制（布局锁定或异常对象）；解锁或另选后再试。";
    return;
  }
  clipboard.value = snapshots;
  if (!cut) {
    status.value = `已复制 ${snapshots.length} 个物品到会话剪贴板${lockedCount ? `；${lockedCount} 个锁定物品未复制` : ""} · Ctrl/⌘＋V 粘贴（会话内有效，刷新清空）。`;
    return;
  }
  if (lockedCount) {
    error.value = "剪切要求所选对象均未锁定；已保留复制内容，可 Ctrl/⌘＋V 粘贴。";
    return;
  }
  await prepareObject(
    selectedIds.value.length === 1
      ? { type: "DeleteObject", entityId: selectedIds.value[0], baseRevision: props.state.revision }
      : { type: "BatchDeleteObjects", entityIds: [...selectedIds.value], baseRevision: props.state.revision },
  );
  status.value = `已复制 ${snapshots.length} 个物品到剪贴板；删除已进入候选，确认后生效，Ctrl/⌘＋V 可在删除后粘贴。`;
}
async function pasteShortcut() {
  error.value = "";
  try {
    if (!clipboard.value.length) {
      status.value = "剪贴板为空；先用 Ctrl/⌘＋C 复制所选物品。";
      return;
    }
    if (
      !props.canEdit ||
      pending.value ||
      objectCommand.value ||
      featureCommand.value ||
      templateCommand.value ||
      interactiveBusy.value
    )
      throw Error("请先处理已有预览或检查只读状态，再粘贴");
    if (inputDirty.value) throw Error("请先预览或还原未预览输入，再粘贴");
    if (view.value !== "2d") throw Error("粘贴在 2D 画布使用；请返回 2D。");
    if (!props.state.room) throw Error("请先确认创建房间");
    const anchor = view.value === "2d" ? plan.value?.pointerPoint?.() || null : null;
    const command = pasteCommand(props.state, clipboard.value, anchor, newId);
    await prepareObject(command);
    status.value = `粘贴预览 ${command.items.length} 个物品${anchor ? " · 锚点为指针位置" : " · 相对源位置偏移0.5米"}；确认前不写入场景修订。`;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function escapeFocus(e: KeyboardEvent) {
  // Dialog owns Escape, focus and shortcuts while a protected review is open.
  if (pending.value || templateCommand.value || infoOpen.value || shortcutHelpOpen.value || (e.target as Element)?.closest?.('.el-dialog')) return;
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
    if (view.value === '2d' && plan.value?.exitMeasure()) {
      e.preventDefault();
      return;
    }
    if (focused.value) toggleFocus();
    else selectMany([]);
    e.preventDefault();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (threeGestureBusy.value) {
      room3D.value?.cancelDrag?.();
      return;
    }
    if (plan.value?.cancelInteraction()) return;
    if (e.shiftKey) redo();
    else undo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
    e.preventDefault();
    redo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
    e.preventDefault();
    if (selectedObject.value && selectedIds.value.length === 1)
      beginPlacement({
        type: "copy",
        entityId: selectedObject.value,
        token: crypto.randomUUID(),
      });
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
    e.preventDefault();
    copyShortcut(false);
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x") {
    e.preventDefault();
    copyShortcut(true);
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
    e.preventDefault();
    pasteShortcut();
  } else if (
    (e.key === "Delete" || e.key === "Backspace") && !operationBusy.value && !inputDirty.value &&
    selectedObject.value && selectedIds.value.length === 1 &&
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
function describePlacement(p: Placement) {
  if (p.type === "copy")
    return `复制“${props.state.objects.find(o => o.entityId === p.entityId)?.entity?.name || p.entityId.slice(0, 6)}”`;
  return p.kind;
}
async function beginPlacement(p: Placement) {
  error.value = "";
  if (
    !props.canEdit ||
    pending.value ||
    objectCommand.value ||
    featureCommand.value ||
    templateCommand.value ||
    threeGestureBusy.value ||
    !!conflictIntent.value ||
    inputDirty.value
  ) {
    error.value = "请先处理未预览输入、已有预览，或检查只读状态";
    return;
  }
  if (!props.state.room) {
    error.value = "请先确认创建房间";
    return;
  }
  // UI-04 定案：放置中切换预设 = 显式取消旧手势并进入新类型放置；不静默丢弃。
  // 在 layers 变更前捕获旧手势：VenuePlan 的 layer-change watch 可能先取消旧手势。
  const previous = placementRequest.value;
  if(p.type==='copy'){const source=props.state.objects.find(o=>o.entityId===p.entityId);if(source&&!objectVisible(source,layers.value)){error.value='请先显示所选分类，再复制。';return;}}
  else layers.value={...layers.value,[kindLayer(p.kind)]:true};
  editingMode.value = "objects";
  view.value = "2d";
  loadAttempt++;
  await nextTick();
  placementRequest.value = p;
  if (previous) {
    await nextTick(); // VenuePlan 的放置提示先落地，再覆盖为切换语义。
    status.value = `已切换放置：${describePlacement(p)}；原放置手势已取消。`;
  }
}
function directEdit(c: VenueEdit, placement?: Placement) {
  error.value = "";
  try {
    guardVisibleEdit(c.command);
    const next = commitVenueEdit(props.workspace, c, props.canEdit,capacity.value);
    applyWorkspace(next);
    if (c.command.type === "BatchTransformObject")
      applySelection(c.command.moves.map((m) => m.entityId));
    else if (c.command.type === "CreateVenueLayout")
      applySelection(c.command.objects.map(o => o.entityId));
    else
      applySelection(
        c.command.type === "CreateObject"
          ? [c.command.object.entityId]
          : c.command.type === "CopyObject"
            ? [c.command.newId]
            : c.command.type === "PasteObjects"
              ? c.command.items.map(i => i.newId)
              : c.command.type === "BatchDeleteObjects"
                ? []
                : [c.command.entityId],
      );
    status.value = `已提交场景修订 ${activeActivity(next).scene.revision} · 一次操作可撤销`;
    if (placement?.repeat) placementRequest.value = { ...placement, token: crypto.randomUUID() };
  } catch (e) {
    captureOperationError(e,c.command);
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
    objectProjection.value = previewVenueEdit(props.workspace, request,capacity.value);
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
const lockedSelectionCount = computed(
  () => visibleObjects.value.filter(o => selectedIds.value.includes(o.entityId) && o.entity?.locked).length,
);
const composition = computed(() => selectionComposition({
  objects: props.state.objects,
  selectedIds: selectedIds.value,
  primaryId: selectedObject.value,
  layers: layers.value,
}));
const editorIntent = computed(() => deriveVenueIntent({
  hasError: !!error.value,
  candidateStale: objectStale.value,
  hasCandidate: operationBusy.value,
  placing: !!placementRequest.value,
  interactive: gestureBusy.value || threeGestureBusy.value || !!conflictIntent.value,
  inputDirty: inputDirty.value,
  hiddenSelectionCount: hiddenSelection.value.length,
  selectedCount: selectedIds.value.length,
  lockedSelectionCount: lockedSelectionCount.value,
  canEdit: props.canEdit,
  view: view.value,
  threeEditing: threeEditing.value,
  hasRoom: !!shown.value,
}));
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
function adaptCompactViewport(e: MediaQueryListEvent) {
  if (e.matches && parametersOpen.value) libraryOpen.value = false;
}
onMounted(() => {
  window.addEventListener("keydown", escapeFocus);
  narrowViewport.addEventListener("change", adaptParameters);
  compactViewport.addEventListener("change", adaptCompactViewport);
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
// 2D↔3D 切换保留相机：离开 3D 时抓取相机快照，重进时作为 initialCamera 传入（仅观察状态）。
const threeCameraState = shallowRef<import("./venue-display").SavedThreeCamera | null>(null);
watch(view, (v, old) => {
  if (old === "3d" && v === "2d") threeCameraState.value = room3D.value?.cameraState?.() || null;
  else if (v === "3d" && old === "2d" && threeCameraState.value)
    status.value = "已恢复上次3D视角；可用预设视角重新定位。";
});
watch(
  () => [shown.value?.roomId, shown.value?.width, shown.value?.depth, shown.value?.height].join(":"),
  () => { threeCameraState.value = null; }, // 房间几何变化后旧视角不再有意义，回退全场 fit
);
watch(
  () => props.state.room,
  (r, previous) => {
    if (!pending.value) {
      const next = r || defaultRoom(), before = previous || defaultRoom();
      for (const key of Object.keys(next) as (keyof typeof draft)[]) {
        if (!previous || draft[key] === before[key]) Object.assign(draft,{[key]:next[key]});
      }
    }
  },
  { immediate: true },
);
function prepare() {
  error.value = "";
  try {
    if (objectCommand.value || featureCommand.value || templateCommand.value || interactiveBusy.value)
      throw Error("请先确认或取消已有预览");
    if (!props.canEdit) throw Error("当前演示角色只读");
    if (objectDraftDirty.value || featureDraftDirty.value) throw Error("请先预览或还原物品/空间要素输入，再修改房间");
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
    applyScene(next);
    pending.value = null;
    editingMode.value = "objects";
    status.value = `房间已确认到本地原型 · 修订 ${next.revision}，刷新将重置。`;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function cancel() {
  pending.value = null;
  Object.assign(draft, props.state.room || defaultRoom());
  status.value = "已取消预览，确认状态未变。";
  error.value = "";
}
// 链式撤销/重做：以传入状态计算下一步并同步维护重做栈（供多级回退在同一 tick 内推进）。
// 被撤销动作的标签随重做栈回传，重做后历史面板仍能显示它。
function applyUndo(current: RoomState): RoomState {
  const next = undoRoom(current, props.canEdit, capacity.value);
  const undoneLabel = current.history.at(-1)?.historyLabel || "更早操作";
  redoStack.value = [
    ...redoStack.value,
    { geometry: geometrySnapshot(current), historyLength: current.history.length, label: undoneLabel },
  ];
  return next;
}
function applyRedo(current: RoomState, entry: RedoEntry): RoomState {
  if (current.history.length !== entry.historyLength - 1) {
    redoStack.value = [];
    throw Error("场景已在撤销后发生变化，无法重做；请继续新的编辑");
  }
  const next = redoRoom(current, entry.geometry, props.canEdit, capacity.value, entry.label);
  redoStack.value = redoStack.value.slice(0, -1);
  return next;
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
    if (inputDirty.value) throw Error("请先处理未预览输入，再撤销");
    saveScene(applyUndo(props.state));
    status.value = "已撤销场景操作，并生成新的本地修订。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
async function enable3D() {
  plan.value?.suspendInteraction();
  view.value = "3d";
  threeEditing.value = false;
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
  if(approvedExit)return;
  if (
    pending.value ||
    objectCommand.value ||
    featureCommand.value ||
    templateCommand.value ||
    interactiveBusy.value || inputDirty.value || (experimental.value&&props.state.objects.length>0)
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
  compactViewport.removeEventListener("change", adaptCompactViewport);
  window.removeEventListener("keydown", escapeFocus);
  window.removeEventListener("beforeunload", guard);
});
</script>
<template>
  <section class="room-editor" :class="{ focused }" aria-label="参数化房间原型" @click.capture="observeVenueInput">
    <h2 class="sr-only">会场搭建</h2>

    <VenueReviewDialog :open="labOpen" title="独立大场实验会话" @cancel="labOpen=false">
      <p>在新标签页开启空场，复用相同编辑器与命令。当前会话保持；实验不代表扩容资格或真实场地安全。按500→1000→1003逐级验证，普通模式仍为200物品。</p>
      <p v-for="profile in experimentalProfiles" :key="profile.id"><a :href="`/prototype?venueLab=${profile.id}`" target="_blank" rel="noopener">{{profile.label}} · {{profile.id}}</a></p>
      <template #footer><button @click="labOpen=false">关闭实验入口</button></template>
    </VenueReviewDialog>
    <VenueReviewDialog :open="exitLabOpen" title="退出大场实验并清空会话" return-focus-selector=".room-editor .room-layout-tools button[aria-label=场景说明]" @cancel="exitLabOpen=false">
      <p>当前{{state.objects.length}}个物品及会话内房间、历史将清空。返回普通模式的新空场，不截取前200个物品；无法刷新恢复。</p>
      <template #footer><button @click="exitLabOpen=false">取消退出实验</button><button @click="exitLab">确认清空并退出实验</button></template>
    </VenueReviewDialog>
    <VenueReviewDialog :open="infoOpen" title="场景说明与演示控制" @cancel="infoOpen = false">
      <div id="room-information" class="room-information dialog-information">
        <p v-if="error" class="alert danger" role="alert">{{ error }}</p>
      <p>
        独立空房间样例 · 原会场
        {{ legacySeats.toLocaleString() }} 席保持未标定，不会自动迁入或删除。<a
          href="/?service=1" target="_blank" rel="noopener"
          >单桌组真实服务入口</a
        >
      </p>
      <p v-if="experimental">大场实验仅支持当前布场会话，刷新清空；{{capacityMessage(capacity)}}，不代表性能或生产资格。退出会清空本会话，不截断物品。<button @click="requestExitLab()">退出大场实验</button></p>
      <p v-else><button @click="infoOpen=false;labOpen=true">打开大场实验入口</button></p>
      <p v-if="shown">
        {{ shown.sourceDetail }}。两视图读取同一参数；3D
        线框含实际高度，非实景还原。
      </p>
      <p>
        空间检查需在空间要素页显式执行；未执行、输入不足或未实现的SP项保持未知。用户录入尺寸保持待核验，消防与结构认证不由平台给出。房间仅存在当前原型会话，不写入
        Java/MySQL 服务。
      </p>
      <p v-if="!experimental">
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
            applyScene({ ...state, revision: state.revision + 1 });
            status = '演示：房间修订变化，几何未变。';
          "
        >
          模拟房间旧修订
        </button>
      </details>
    </div>
      <template #footer><button @click="infoOpen = false">关闭场景说明</button></template>
    </VenueReviewDialog>
    <VenueReviewDialog :open="shortcutHelpOpen" title="会场编辑快捷键" @cancel="shortcutHelpOpen = false">
      <div class="shortcut-help">
        <p class="intent-line" :data-tone="editorIntent.tone"><strong>{{editorIntent.label}}</strong>{{editorIntent.detail}}</p>
        <dl>
          <div><dt>Shift＋拖动</dt><dd>2D拖动对象时锁定水平或垂直（沿主位移轴）；吸附仍作用于自由轴。松开 Shift 恢复自由拖动。</dd></div>
          <div><dt>Shift＋旋转手柄</dt><dd>拖动旋转手柄时按 15° 步进量化；与 ±15° 按钮和旋转快捷操作共用一次修订语义。</dd></div>
          <div><dt>Ctrl/⌘＋拖框</dt><dd>2D空白处拖框为相交选择（碰到即选）；默认框选仍要求对象完全包含于框内。</dd></div>
          <div><dt>方向键 / Shift＋方向键</dt><dd>2D画布聚焦时微调0.1米或1米；按住只生成临时投影，松键一次提交/撤销。文本输入、候选、只读、锁定或隐藏选择时不启动。</dd></div>
          <div><dt>空格（按住）</dt><dd>在2D画布临时切换为平移；不影响业务修订。</dd></div>
          <div><dt>Esc</dt><dd>逐层取消手势、放置、冲突或候选；无编辑状态时退出专注或清空选择。</dd></div>
          <div><dt>Ctrl/⌘＋Z</dt><dd>取消进行中的手势；无待处理输入和候选时撤销上一次共享提交。</dd></div>
          <div><dt>Ctrl/⌘＋Shift＋Z 或 Ctrl/⌘＋Y</dt><dd>重做上次撤销的场景操作；新的确认或手势提交会使重做失效。</dd></div>
          <div><dt>Ctrl/⌘＋D</dt><dd>从当前单个可编辑物品进入复制放置；复制产生新身份，不携带人员或锁定。</dd></div>
          <div><dt>Ctrl/⌘＋C</dt><dd>复制所选物品到会话剪贴板（锁定物品跳过）；剪贴板只存本会话内存，刷新清空。</dd></div>
          <div><dt>Ctrl/⌘＋V</dt><dd>粘贴剪贴板内容：指针位置为锚点（指针不在画布时相对源位置偏移0.5米），生成粘贴候选，确认后一次修订整批落场；可多选整体复制粘贴。</dd></div>
          <div><dt>Ctrl/⌘＋X</dt><dd>剪切：复制所选并生成删除候选，确认删除后仍可粘贴副本；所选包含锁定物品时拒绝剪切。</dd></div>
          <div><dt>Ctrl/⌘＋拖动对象</dt><dd>复制拖动：副本随指针移动，松手在落点创建（全新身份，不携带人员分配或锁定）；无位移单击仍是加选/取消选择。拖动期间 Shift 锁定主位移轴。</dd></div>
          <div><dt>Delete / 退格</dt><dd>为当前单个可编辑物品生成删除候选；锁定、引用和人员保护仍会阻断。</dd></div>
          <div><dt>Enter（焦点在对象）</dt><dd>选择聚焦对象；焦点在旋转手柄时，Enter 或空格旋转+15°并生成可撤销提交。空格按住始终是画布平移。</dd></div>
        </dl>
      </div>
      <template #footer><button @click="shortcutHelpOpen=false">关闭快捷键说明</button></template>
    </VenueReviewDialog>
    <VenueReviewDialog
      :open="arrangeDialogOpen"
      title="排列与分布预览"
      return-focus-selector=".room-editor .selection-shortcuts button[data-quick-action=arrange]"
      @cancel="arrangeDialogOpen = false"
    >
      <div class="arrange-dialog">
        <p class="selection-summary">{{describeSelectionComposition(composition)}}</p>
        <p>对齐依据旋转后的占地包围盒（含椅子检查代理）；横向/纵向分布沿用起始边等距算法，不表示净间距。任一越界、锁定或旧修订失败都会整批拒绝。</p>
        <div class="arrange-actions">
          <button type="button" :disabled="!!batchUnavailable" @click="runArrange('left')">左对齐</button>
          <button type="button" :disabled="!!batchUnavailable" @click="runArrange('right')">右对齐</button>
          <button type="button" :disabled="!!batchUnavailable" @click="runArrange('top')">上对齐</button>
          <button type="button" :disabled="!!batchUnavailable" @click="runArrange('bottom')">下对齐</button>
          <button type="button" :disabled="!!batchUnavailable || selectedIds.length < 3" @click="runArrange('x')">横向分布</button>
          <button type="button" :disabled="!!batchUnavailable || selectedIds.length < 3" @click="runArrange('z')">纵向分布</button>
        </div>
        <p class="subtle">{{ batchUnavailable || (selectedIds.length < 3 ? '分布至少需要3个物品；对齐可用。' : '全部操作先生成候选，不直接提交。') }}</p>
      </div>
      <template #footer><button @click="arrangeDialogOpen=false">取消排列</button></template>
    </VenueReviewDialog>
    <VenueReviewDialog
      :open="layoutDialogOpen"
      title="标准会议布局"
      wide
      return-focus-selector=".room-editor button[data-layout-entry]"
      @cancel="layoutDialogOpen = false"
    >
      <div class="layout-blueprint-dialog">
        <div class="layout-inputs">
          <label>会议形式
            <ElSelect v-model="layoutKind" aria-label="会议形式">
              <ElOption v-for="kind in venueLayoutKinds" :key="kind" :value="kind" :label="venueLayoutKindLabels[kind]" />
            </ElSelect>
          </label>
          <label>目标人数
            <input v-model="layoutTargetText" inputmode="numeric" aria-label="目标人数" />
          </label>
          <label v-if="layoutKind === 'BANQUET'">每桌席数
            <ElSelect v-model="layoutUnitSeatCount" aria-label="每桌席数">
              <ElOption v-for="seats in banquetSeatOptions" :key="seats" :value="seats" :label="`${seats}席`" />
            </ElSelect>
          </label>
          <template v-else-if="layoutKind === 'WORKSHOP'">
            <label>分组桌型
              <ElSelect v-model="layoutWorkshopTableKind" aria-label="分组桌型">
                <ElOption value="长桌" label="长桌" />
                <ElOption value="课桌式" label="课桌式" />
              </ElSelect>
            </label>
            <label>每组席数
              <ElSelect v-model="layoutUnitSeatCount" aria-label="每组席数" :disabled="layoutWorkshopTableKind === '课桌式'">
                <ElOption v-for="seats in workshopSeatOptions" :key="seats" :value="seats" :label="`${seats}席`" />
              </ElSelect>
            </label>
          </template>
            <label>目标分区
              <ElSelect v-model="layoutTargetFeatureId" aria-label="目标分区" placeholder="自动最大可用区域">
                <ElOption value="" label="自动最大可用区域" />
                <ElOption v-for="zone in layoutZones" :key="zone.featureId" :value="zone.featureId" :label="zone.name" />
              </ElSelect>
            </label>
          <label>前方方向
            <ElSelect v-model="layoutDirection" aria-label="前方方向">
              <ElOption v-for="direction in venueLayoutDirections" :key="direction" :value="direction" :label="direction === 'AUTO' ? '自动' : venueLayoutDirectionLabels[direction]" />
            </ElSelect>
          </label>
          <label v-if="['CLASSROOM', 'THEATER', 'BANQUET', 'WORKSHOP'].includes(layoutKind)" class="stage-option">
            <ElCheckbox v-model="layoutIncludeStage" label="包含舞台" />
          </label>
        </div>
        <p v-if="layoutErrorMessage" class="alert danger" role="alert">{{layoutErrorMessage}}</p>
        <p v-else-if="layoutPlansError" class="alert danger" role="alert">{{layoutPlansError}}</p>
        <div v-else-if="layoutPlans" class="layout-plan-list" aria-label="三档布局方案">
          <article v-for="layout in layoutPlans" :key="layout.layoutId" class="layout-plan-card" :data-density="layout.density" :data-can-generate="layout.canGenerate">
            <header>
              <strong>{{layout.label}}</strong>
              <span>{{layout.seatCount < layout.targetAttendance ? `未满足目标 ${layout.targetAttendance} 人` : layout.seatCount > layout.targetAttendance ? `容量 ${layout.seatCount} 席 · 覆盖目标 ${layout.targetAttendance} 人` : `满足目标 ${layout.targetAttendance} 人`}}</span>
            </header>
            <dl>
              <div><dt>物品</dt><dd>{{layout.itemCount}}（桌组 {{layout.tableCount}} / 设备 {{layout.equipmentCount}}）</dd></div>
              <div><dt>业务席位</dt><dd>{{layout.seatCount}}</dd></div>
              <div><dt>预计占用</dt><dd>{{layout.bounds ? `X ${layout.bounds.minX.toFixed(1)}—${layout.bounds.maxX.toFixed(1)} / Z ${layout.bounds.minZ.toFixed(1)}—${layout.bounds.maxZ.toFixed(1)} 米` : '无可用对象'}}</dd></div>
              </dl>
              <details class="layout-constraints"><summary>空间约束与预检</summary><dl>
              <div><dt>空间约束</dt><dd>{{layout.spaceSummary.availableBounds ? `${layout.spaceSummary.targetRegionLabel} · 可用 X ${layout.spaceSummary.availableBounds.minX.toFixed(1)}—${layout.spaceSummary.availableBounds.maxX.toFixed(1)} / Z ${layout.spaceSummary.availableBounds.minZ.toFixed(1)}—${layout.spaceSummary.availableBounds.maxZ.toFixed(1)} 米；避让 ${layout.spaceSummary.avoidedFeatureCount} 项` : `${layout.spaceSummary.targetRegionLabel}无可用范围` }}</dd></div>
              <div><dt>前方</dt><dd>{{venueLayoutDirectionLabels[layout.direction]}}{{layout.directionSource === 'USER' ? ' · 手动选择' : layout.directionSource === 'EXISTING_EQUIPMENT' ? ' · 依既有大屏/舞台' : layout.directionSource === 'ENTRANCE' ? ' · 依入口对侧' : ' · 默认北'}}</dd></div>
              <div><dt>固定设备</dt><dd>{{layout.spaceSummary.fixedEquipmentSummary}}</dd></div>
              <div><dt>预检</dt><dd :data-precheck-status="layout.precheck.status">{{layout.precheck.status === 'PASS' ? 'SP01—04受限通过' : layout.precheck.status === 'UNKNOWN' ? 'SP01—04存在未知项' : 'SP01—04失败，禁止生成'}}</dd></div>
              <details v-if="layout.precheck.issues.length" class="layout-precheck"><summary>查看预检建议与定位身份</summary>
                <p v-for="issue in layout.precheck.issues" :key="`${issue.checkId}-${issue.title}`">
                  <strong>{{issue.checkId}} · {{issue.status === 'PASS' ? '通过' : issue.status === 'UNKNOWN' ? '未知' : '失败'}}</strong>
                  {{issue.title}}：{{issue.detail}}
                  <small v-if="issue.objectIds.length">对象：{{issue.objectIds.join('、')}}</small>
                  <small v-if="issue.featureIds.length">要素：{{issue.featureIds.join('、')}}</small>
                </p>
              </details>
              <div v-if="layout.spaceSummary.blockingFeature"><dt>阻断要素</dt><dd>{{layout.spaceSummary.blockingFeature.name}} · {{layout.spaceSummary.blockingFeature.featureId}}</dd></div>
            </dl></details>
            <p v-for="risk in layout.risks" :key="risk" class="layout-risk">{{risk}}</p>
            <button class="primary" :disabled="!layout.canGenerate" @click="previewLayout(layout, layout.density)">生成{{layout.label.split(' · ')[1]}}预览</button>
          </article>
        </div>
        <p class="subtle">间距与留白为工程合成预设，非净距或安全标准；生成后仍是普通对象，需显式执行基础空间检查。确认前不写入场景修订。</p>
      </div>
      <template #footer><button @click="layoutDialogOpen=false">关闭方案选择</button></template>
    </VenueReviewDialog>



    <div
      class="room-grid"
      :class="{ 'parameters-hidden': !parametersOpen || focused, 'library-hidden': !libraryOpen || focused }"
    >
      <aside v-show="libraryOpen && !focused" id="venue-library" class="venue-library" aria-label="物品库与场景对象"></aside>
      <main class="room-workspace">
        <div class="room-toolbar">
          <div class="plan-tools-slot"><div id="venue-plan-tools"></div><VenueDisplayMenu v-if="shown" :display="canvasDisplay" :layers="layers" :view="view" :disabled="operationBusy || !!placementRequest" @display="canvasDisplay=$event" @layer="changeLayer"/></div>
          <span class="layout-entry-wrap" :title="layoutEntryUnavailable || '生成紧凑、均衡、宽松三档标准会议布局'">
            <button data-layout-entry class="layout-entry" :disabled="!!layoutEntryUnavailable" @click="openLayoutDialog">标准会议布局</button>
            <span v-if="layoutEntryUnavailable" class="sr-only" role="status">标准会议布局不可用：{{ layoutEntryUnavailable }}</span>
          </span>
          <div class="room-modes view-switch" role="group" aria-label="房间视图">
            <button :aria-pressed="view === '2d'" :class="{active:view === '2d'}" @click="view = '2d'; loadAttempt++"><IconMap :size="16"/>2D</button>
            <button :disabled="!shown" :aria-pressed="view === '3d'" :class="{active:view === '3d'}" @click="enable3D"><IconCube :size="16"/>3D</button>
          </div>
          <div class="room-layout-tools" aria-label="编辑器布局工具">
            <button :aria-label="libraryOpen && !focused ? '收起资源' : '展开资源'" :title="libraryOpen && !focused ? '收起资源' : '展开资源'" :aria-expanded="libraryOpen && !focused" aria-controls="venue-library" @click="toggleLibrary"><component :is="libraryOpen && !focused ? IconLayoutSidebarLeftCollapse : IconLayoutSidebarLeftExpand" :size="17"/></button>
            <button :aria-label="parametersOpen && !focused ? '收起属性' : '展开属性'" :title="parametersOpen && !focused ? '收起属性' : '展开属性'" :aria-expanded="parametersOpen && !focused" @click="toggleParameters"><component :is="parametersOpen && !focused ? IconLayoutSidebarRightCollapse : IconLayoutSidebarRightExpand" :size="17"/></button>
            <button aria-label="快捷键" title="快捷键" :aria-expanded="shortcutHelpOpen" @click="shortcutHelpOpen = !shortcutHelpOpen"><IconKeyboard :size="17"/></button>
            <button aria-label="场景说明" title="场景说明" :aria-expanded="infoOpen" aria-controls="room-information" @click="infoOpen = !infoOpen"><IconInfoCircle :size="17"/></button>
            <button :aria-label="focused ? '退出专注' : '专注画布'" :title="focused ? '退出专注' : '专注画布'" :aria-pressed="focused" @click="toggleFocus"><component :is="focused ? IconMinimize : IconMaximize" :size="17"/></button>
            <button aria-label="撤销上次场景操作" :title="undoTitle" :disabled="!canEdit || operationBusy || inputDirty || !state.history.length" @click="undo"><IconArrowBackUp :size="17"/></button>
            <button aria-label="重做上次撤销的场景操作" :title="redoTitle" :disabled="!canEdit || operationBusy || inputDirty || !redoStack.length" @click="redo"><IconArrowForwardUp :size="17"/></button>
            <details ref="historyMenu" class="history-menu" @keydown.esc.stop.prevent="closeHistoryMenu(true)" @focusout="historyMenuBlur">
              <summary aria-label="撤销历史" title="撤销历史：查看检查点并多级回退/重做"><IconHistory :size="17"/></summary>
              <div class="history-list" role="group" aria-label="撤销历史检查点">
                <template v-if="redoRows.length">
                  <p class="history-group-label">可重做</p>
                  <button v-for="row in redoRows" :key="`r${row.stackIndex}`" :data-history-redo="row.stackIndex" :disabled="!!historyGuardHint" @click="redoTo(row.stackIndex)">
                    <span>{{ row.label }}</span><small>重做 {{ row.steps }} 步</small>
                  </button>
                </template>
                <p class="history-group-label">当前 · 修订 {{ state.revision }}</p>
                <button v-for="row in undoRows" :key="`u${row.index}`" :data-history-step="row.index" :disabled="!!historyGuardHint" @click="rollbackTo(row.index)">
                  <span>{{ row.label }}</span><small>撤销 {{ row.steps }} 步 · 回到修订 {{ row.index }} 状态</small>
                </button>
                <p v-if="!undoRows.length && !redoRows.length" class="history-empty">还没有场景操作；确认一次修改后这里会出现检查点。</p>
                <p v-if="historyGuardHint" class="history-empty">{{ historyGuardHint }}。</p>
              </div>
            </details>
          </div>
        </div>
        <div v-if="selectedSummary" class="room-selection sr-only" aria-label="当前对象状态">
          <span>{{ objectCommand ? '预览未确认' : '选中' }}：{{ selectedSummary.name }}（{{ selectedObject.slice(0, 6) }}） · X {{ selectedSummary.x }} / Z {{ selectedSummary.z }} 米 · {{ (selectedSummary.rotationY * 180 / Math.PI).toFixed(1) }}° · {{ selectedSummary.seats.length ? `${selectedSummary.seats.length} 席` : "设备不产生席位" }} · {{ selectedSummary.locked ? '布局锁定' : canEdit ? '布局可编辑' : '只读' }}</span>
          <span v-if="selectedIds.length > 1">共选 {{ selectedIds.length }} 个物品；{{ view === '2d' ? '可整体移动' : '3D多选仅观察，请单选后进入编辑' }}。</span>
          <span v-if="objectDraftDirty && !objectCommand">属性输入未预览；先预览或还原再切换选择</span>
          <button v-if="!parametersOpen || focused" @click="toggleParameters">编辑所选属性</button>
        </div>
        <div class="inventory-bar" aria-label="已确认场景统计">
          <span v-if="!experimental" class="activity-chip" role="status" :title="`当前活动：${activeActivity(props.workspace).name || '未命名'}；会话内草稿，刷新清空，不表示持久化保存`">活动 {{ activeActivity(props.workspace).name || '未命名' }} · 会话草稿</span>
          <span class="revision-state">{{ operationBusy ? '待确认' : state.room ? '已确认' : '空场' }} · 修订 {{ state.revision }}</span>
          <strong>{{ inventory.items }} 个物品 · {{ inventory.seats }} 业务席位</strong>
          <span>{{ inventory.tables }} 桌组 · {{ inventory.equipment }} 设备 · {{ inventory.features }} 空间要素</span>
          <button @click="returnToReport">{{ !state.spaceReport ? '空间检查未执行' : spaceReportStale(state) ? '检查过期 · 需重检' : '查看空间检查' }}</button>
        </div>
        <div class="canvas-layout" :class="{ 'view-3d': view === '3d' }">
        <div class="room-stage">
          <div v-show="!shown" class="room-empty">
            <IconCube :size="38" />
            <h3>从一个有尺寸的空房间开始</h3>
            <p>可用合成样板直接建场，也可先调整尺寸和来源；无需导入名单。</p>
            <div class="empty-actions">
              <button class="primary" :disabled="!canEdit" @click="prepare">预览空房间</button>
              <button v-if="!parametersOpen || focused || editingMode !== 'room'" @click="openRoomParameters">调整房间参数</button>
            </div>
          </div>
          <template v-if="shown">
            <component
              v-if="view === '3d' && renderer && !loading"
              :is="renderer"
              toolbar-target="#venue-plan-tools"
              ref="room3D"
              :room="shown"
              :objects="visibleObjects"
              :layers="layers" :display="threeDisplay" @display="threeDisplay=$event" :render-token="renderToken" :selected-ids="selectedIds" :preview-ids="previewObjectIds"
              :features="visibleFeatures"
              :selected="selectedObject"
              :base-revision="state.revision"
              :activity-id="workspace.activeId"
              :workspace-revision="workspace.revision"
              :can-edit="canEdit && !inputDirty && !hiddenSelection.length && selectedIds.length <= 1"
              :busy="operationBusy"
              :occupied="
                (templateProjection?.scene || state).assignments.map(
                  (a) => a.seatId,
                )
              "
              :selected-seat="selectedSeatId"
              :disabled="disabledSeatIds"
              :reserved="reservedSeatIds"
              :initial-camera="threeCameraState"
              @select="(id: string) => { selectedSeatId = ''; selectObject(id); }"
              @select-seat="selectSeatFrom3D"
              @edit-transform="prepareObject"
              @gesture-edit="prepareThreeEdit"
              @busy="threeGestureBusy = $event"
              @edit-mode="threeEditing = $event"
              @failed="fail3D"
            />
            <div v-else-if="view === '3d'" class="room-empty" role="status">
              <IconCube :size="38" />
              <h3>正在载入房间 3D 视图</h3>
              <p>首次载入需下载渲染模块；载入失败会自动返回 2D 并保留当前视口、选择与输入。</p>
            </div>
            <VenuePlan
              v-show="view === '2d'"
              :visible="view === '2d'" :display="canvasDisplay" :layers="layers" @reveal="revealSelection"
              ref="plan"
              :room="shown"
              :state="state"
              :objects="visibleObjects"
              :features="visibleFeatures"
              :report="state.spaceReport"
              :located-issue-key="locatedIssueKey"
              :selected="selectedObject"
              :selected-ids="selectedIds"
              :can-edit="canEdit && !inputDirty" :interaction-reason="visibilityReason || (!canEdit ? '当前只读 · 可选择与定位' : inputDirty ? '输入未预览 · 先预览或还原' : '')"
              :context-editable="canEdit && !inputDirty" @context-action="handleContextAction"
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
              :preview-ids="previewObjectIds"
              :ghost="objectGhost"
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

        <div v-if="selectedIds.length && !operationBusy && !seatImpact && !conflictIntent && !placementRequest" class="selection-shortcuts" aria-label="选中快捷操作">
          <span class="selection-intent sr-only" role="status">{{ editorIntent.label }} · {{ editorIntent.detail }}</span>
          <strong :title="describeSelectionComposition(composition)">{{ selectedIds.length > 1 ? `已选 ${selectedIds.length} 个物品` : selectedSummary?.name }}</strong>
          <span v-if="inputDirty" class="badge warn">输入未预览</span>
          <button v-if="!parametersOpen || focused" @click="editingMode = 'objects'; toggleParameters()">编辑所选属性</button>
          <button v-if="hiddenSelection.length" @click="revealSelection">显示所选分类并定位</button><button v-else @click="locateSelection">定位所选</button>
          <span v-if="hiddenSelection.length" class="badge warn">已隐藏 {{hiddenSelection.length}}</span>
          <button v-if="state.spaceReport" @click="returnToReport">{{ relatedIssueCount ? `查看相关问题 (${relatedIssueCount})` : '返回检查报告' }}</button>
          <template v-if="view === '2d' && selectedIds.length === 1">
            <button :disabled="!canEdit || inputDirty || hiddenSelection.length>0 || selectedSummary?.locked" :title="quickDisabledReason" @click="quickRotate(-15)">旋转 −15°</button>
            <button :disabled="!canEdit || inputDirty || hiddenSelection.length>0 || selectedSummary?.locked" :title="quickDisabledReason" @click="quickRotate(15)">旋转 +15°</button>
            <span v-if="quickDisabledReason && canEdit" class="shortcut-state" data-quick-state="rotate-reason">{{ quickDisabledReason }}</span>
            <button :disabled="!canEdit || inputDirty || hiddenSelection.length>0" @click="beginPlacement({type:'copy',entityId:selectedObject,token:newId()})">复制</button>
            <button data-quick-action="array" :disabled="!canEdit || inputDirty || hiddenSelection.length>0" @click="openArrayDialog">阵列</button>
            <details ref="quickMore" class="quick-more" @keydown.esc.stop.prevent="closeQuickMore" @focusout="quickMenuBlur"><summary>更多</summary><div class="quick-more-options"><button :disabled="!canEdit || inputDirty || hiddenSelection.length>0" @click="prepareObject({type:'DeleteObject',baseRevision:state.revision,entityId:selectedObject})">删除预览</button><button @click="showContext('objects');closeQuickMore()">查看物品详情</button><small>{{selectionProtection || '删除先检查影响并生成候选；确认前不删除。'}}</small></div></details>
          </template>
          <template v-if="selectedIds.length > 1">
            <button v-if="view === '2d'" :disabled="!canEdit || hiddenSelection.length>0" @click="openBatchMove">整体移动</button>
            <button v-if="view === '2d'" data-quick-action="batch-rotate" :disabled="!canEdit || inputDirty || hiddenSelection.length>0" @click="quickRotateMany(-15)">旋转 −15°</button>
            <button v-if="view === '2d'" data-quick-action="batch-rotate" :disabled="!canEdit || inputDirty || hiddenSelection.length>0" @click="quickRotateMany(15)">旋转 +15°</button>
            <button v-if="view === '2d'" data-quick-action="arrange" @click="arrangeDialogOpen=true">排列</button>
            <button v-if="view === '2d'" data-quick-action="batch-delete" :disabled="!canEdit || inputDirty || hiddenSelection.length>0" @click="prepareObject({type:'BatchDeleteObjects',baseRevision:state.revision,entityIds:[...selectedIds]})">批量删除预览</button>
            <button v-if="view === '2d'" @click="showContext('objects')">批量属性</button>
          </template>
          <span v-if="!canEdit || (view === '3d' && !threeEditing)" class="shortcut-state">只读</span><span v-else-if="selectedSummary?.locked" class="shortcut-state">布局锁定</span>

        </div>
        <div
          v-else-if="shown"
          class="canvas-intent standalone"
          role="status"
          :data-tone="editorIntent.tone"
          aria-label="当前画布编辑意图"
        >
          <strong>{{editorIntent.label}}</strong><small v-if="!operationBusy">{{ state.room && !inventory.items && !layoutEntryUnavailable && editorIntent.label === '未选择物品' ? '从左侧物品库手工放置，或用标准会议布局快速生成。' : editorIntent.detail }}</small>
        </div>
        <template v-if="shown"
          ><div class="room-summary sr-only">
            <strong>{{ shown.name }}</strong
            ><span
              >{{ shown.width }} × {{ shown.depth }} ×
              {{ shown.height }} 米</span
            ><span>{{ roomCheckLabel(shown) }}</span>
            <span v-if="assignmentContext">已加载分配上下文 · {{ state.assignments.length }} 人</span><span v-else>分配上下文未加载</span>
          </div>
        </template>
        <div class="canvas-feedback">
        <div v-if="placementRequest && view === '3d'" class="room-selection" role="status">
          放置已暂停，意图保留；返回 2D 继续放置。<button @click="plan?.cancelInteraction()">取消放置</button>
        </div>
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
          <div v-if="error && !infoOpen && !pending && !templateCommand" class="alert danger editor-error" role="alert"><span>{{ shortError }}</span><details v-if="shortError !== error"><summary>错误详情与对象身份</summary>{{ error }}</details><div v-if="currentOperationError" class="error-navigation"><button v-if="currentOperationError.field" :disabled="operationBusy || !canEdit || hiddenSelection.length>0" @click="focusOperationError">{{view==='3d'?'返回2D修改相关字段':'修改相关字段'}}</button><button v-if="errorObjects.length" :disabled="!canLocateError" @click="locateOperationError">定位问题物品（{{errorObjects.length}}）</button><small v-if="!canLocateError">先处理输入或候选，再切换问题选择。</small></div></div>
          <span v-if="inventoryDelta && !objectCommand" class="badge warn preview-delta">{{ inventoryDelta }}</span>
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
        <div v-if="objectCommand || seatImpact" ref="objectReview" class="room-review object-review" :class="{ 'review-collapsed': reviewCollapsed && !!objectCommand }" aria-label="对象操作预览" :data-operation-id="objectOperationId">
          <template v-if="objectCommand">
          <p class="candidate-conclusion" :class="{'is-stale':objectStale}" role="status">
            <strong>{{ commandLabel(objectCommand) }} · {{ candidateDeltaText }}</strong>
            <span class="sr-only">影响 {{ candidateAffectedCount }} 个物品；整批失败无部分提交。</span>
            <span v-if="objectStale">候选输入已过期</span>
            <span class="candidate-review-tools">
              <button type="button" @click="locateCandidate()">适应候选范围</button>
              <button type="button" :aria-expanded="!reviewCollapsed" @click="reviewCollapsed = !reviewCollapsed">{{ reviewCollapsed ? '展开明细' : '收起明细' }}</button>
            </span>
          </p>
          <h3>对象变更预览 · 未确认</h3>
          <p>
            对象 {{ state.objects.length }} →
            {{ objectProjection?.objects.length }}；{{ assignmentContext ? `${state.assignments.length} 个已加载人员分配保持。` : '未加载分配上下文；不推断已分配人数。' }}
          </p>
          <p v-if="objectCommand.type === 'ArrangeObjects'">阵列共 {{ objectCommand.rows * objectCommand.columns }} 个（含来源1个），新增 {{ objectCommand.newIds.length }} 个；行沿+Z、列沿+X，坐标间距X {{objectCommand.spacingX}} / Z {{objectCommand.spacingZ}} 米；来源及既有物品身份保留。</p>
          <p v-if="objectCommand.type === 'CreateVenueLayout'">目标 {{objectCommand.targetAttendance}} 人；将新增 {{objectCommand.objects.length}} 个普通桌组/设备对象{{objectCommand.reusedEquipmentIds.length ? `，复用既有设备 ${objectCommand.reusedEquipmentIds.length} 个且不移动` : ''}}。设备不产生席位；确认后可继续单独或批量编辑，生成成功不代表空间检查合格。</p>
          <details v-if="candidateDetails.length" class="candidate-details"><summary>完整对象清单与稳定身份</summary><p v-for="item in candidateDetails" :key="item.id">{{ item.name }} · {{ item.id }} · {{ item.detail }}</p></details>
          <p v-if="seatImpact">新增 {{ seatImpact.added.length }} / 保留 {{ seatImpact.retained.length }} / 移除 {{ seatImpact.removed.length }} 席；存续身份和人员分配保持，已发布快照不变。</p>
          <p v-if="objectCommand.type === 'DeleteObject'">
            {{ deleteImpact }}确认后按当前状态执行，可通过合法撤销恢复。
          </p>
          <p v-if="objectCommand.type === 'BatchDeleteObjects'">
            {{ batchDeleteImpact }}确认后按当前状态执行，可通过合法撤销恢复。
          </p>
          <p v-if="objectCommand.type === 'CopyObject'">
            副本生成全新对象与席位身份，不复制人员分配或锁定。
          </p>
          <details v-if="operationTiming?.previewMs !== undefined" class="candidate-details"><summary>本机单次耗时 · 非性能门禁</summary><p>
            本机单次预览{{ operationTiming.previewMs }}ms / 画面{{ operationTiming.frameMs }}ms；仅记录该样例，不作为性能门禁。
          </p></details>
          <p v-if="objectStale" class="alert danger">
            输入已过期（原修订 {{ objectCommand.baseRevision }} → 当前 {{ state.revision }}）；请核对受影响物品，按当前修订重新预览。
          </p>
          <div class="room-actions">
            <button ref="objectCancelButton" @click="cancelObject">取消对象预览</button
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
          <h3>{{ seatImpact.name }} · 席位影响{{ objectCommand ? ' · 预览未确认' : ' · 检查未通过，确认布局不变' }}</h3>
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

        </div>
        </div>
        <VenueReviewDialog :open="!!(templateCommand && templateProjection)" :title="templateProjection?.impact.label || '模板操作预览'" @cancel="cancelTemplate">
          <div v-if="templateCommand && templateProjection" class="room-review dialog-review" aria-label="模板操作预览">
            <p v-if="!canEdit" class="alert warn">当前只读，确认停用；可以取消预览。</p>
            <p v-if="error" class="alert danger" role="alert">{{ error }}</p>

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

          </div>
          <template #footer>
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
          </template>
        </VenueReviewDialog>
        <VenueReviewDialog :open="!!(pending)" :title="state.room ? '确认房间尺寸与来源的变化' : '确认创建空房间'" @cancel="cancel">
          <div v-if="pending" class="room-review dialog-review" aria-label="房间修改预览">
            <p v-if="!canEdit" class="alert warn">当前只读，确认停用；可以取消预览。</p>
            <p v-if="error" class="alert danger" role="alert">{{ error }}</p>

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

          </div>
          <template #footer>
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
          </template>
        </VenueReviewDialog>
      </main>
      <form
        v-show="parametersOpen && !focused && editingMode === 'room'"
        id="room-parameters"
        class="room-properties"
        novalidate
        @submit.prevent="prepare"
      >
        <h3>{{ state.room ? "房间参数" : "从合成样板建场" }}</h3>
        <p v-if="view === '3d'">3D观察 · 房间属性只读，返回2D修改。</p>
        <p class="subtle">
          固定样板 synthetic-room-v1。以下范围用于原型体验，不是场地标准。
        </p>
        <fieldset :disabled="!canEdit || !!pending || view === '3d'">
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
        <p v-if="roomDraftDirty && !pending">房间输入未预览；切换页签与视图保留输入。</p>
        <button v-if="roomDraftDirty && !pending" type="button" class="full" @click="Object.assign(draft,state.room || defaultRoom())">还原房间输入</button>
        <button class="primary full" :disabled="!canEdit || !!pending || view === '3d'">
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
        ref="objectsPanel"
        :state="state"
        :object-limit="capacityLimit(capacity)" :experimental="experimental"
        :selected="selectedObject"
        :selected-ids="selectedIds"
        :reset-draft="resetObjectDraft"
        :library-open="libraryOpen && !focused"
        :observing="view === '3d'"
        :assignment-context="assignmentContext"
        :source-summary="selectedSource" :operation-error="currentOperationError ? shortError : ''" :operation-error-field="currentOperationError?.field || ''" :layers="layers" :hidden-count="hiddenSelection.length" @reveal="revealSelection"
        @space="editingMode = 'space'; parametersOpen = true"
        @templates="!experimental && (editingMode = 'templates', parametersOpen = true)"
        @room="editingMode = 'room'; parametersOpen = true"
        @dirty="objectDraftDirty = $event"
        @pose-draft="onPoseDraft"
        @field-change="onObjectFieldChange"
        @edit-2d="view = '2d'; loadAttempt++"
        :busy="
          !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
        "
        :placing="!!placementRequest"
        :can-edit="canEdit"
        @preview="prepareObject"
        @place="beginPlacement"
        @select="selectObject"
        @select-many="selectMany"
        @locate-zone="locateZone"
        @example="loadProtected"
        @undo="undo"
      >
        <template #context-nav>
      <div class="room-modes" role="group" aria-label="场景编辑模式">
        <button
          :disabled="
            !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
          "
          :aria-pressed="editingMode === 'room'"
          :class="{ active: editingMode === 'room' }"
          @click="showContext('room')"
        >
          房间尺寸</button
        ><button
          :disabled="
            !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
          "
          :aria-pressed="editingMode === 'objects'"
          :class="{ active: editingMode === 'objects' }"
          @click="showContext('objects')"
        >
          对象编排
        </button>
        <button
          :disabled="
            !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
          "
          :aria-pressed="editingMode === 'space'"
          :class="{ active: editingMode === 'space' }"
          @click="showContext('space')"
        >
          空间要素
        </button>
        <button
          :disabled="
            experimental || !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
          "
          :aria-pressed="editingMode === 'templates'"
          :class="{ active: editingMode === 'templates' }"
          :title="experimental?'实验模式仅布场，模板操作在普通会话使用':''"
          @click="showContext('templates')"
        >
          模板库
        </button>
      </div>
        </template>
      </RoomObjectsPanel>

      <SpaceFeaturesPanel ref="spacePanel"
        v-show="parametersOpen && !focused && editingMode === 'space'"
        v-model:selected="selectedFeature" :layers="layers" @reveal="revealFeature"
        :state="state"
        :busy="
          !!pending || !!objectCommand || !!featureCommand || !!templateCommand || interactiveBusy
        "
        :can-edit="canEdit && view === '2d'"
        :located-issue-key="locatedIssueKey"
        @dirty="featureDraftDirty = $event"
        @locate="locateIssue"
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
        :can-edit="canEdit && view === '2d'"
        @preview="prepareTemplate"
        @protect="protectSource"
      />

    </div>
    <footer class="editor-status"><span>会话内演示 · 刷新清空</span><span v-if="shown">{{ shown.source === 'SYNTHETIC' ? '合成尺寸 · 非实测' : '用户录入 · 待核验' }} · {{ shown.width }}×{{ shown.depth }}m</span><span v-if="!canEdit">只读演示</span><span v-if="inputDirty && !operationBusy">未预览输入已保留</span><span v-if="view === '3d'">{{ threeEditing ? '3D单对象编辑 · 相机暂停' : '3D观察 · 属性只读' }}</span><span class="status-message" role="status">{{ status || '先配置房间，再布置物品与检查空间。' }}</span></footer>
  </section>
</template>
<style scoped>
.room-editor {
  padding: 8px 12px;
  min-width: 0;
}
.activity-chip {
  flex-shrink: 0;
  max-width: 220px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 11px;
  color: #35506c;
  background: #f1f5fb;
  border: 1px solid #dbe5f2;
  border-radius: 4px;
  padding: 3px 7px;
  cursor: help;
}
.layout-entry-wrap {
  display: inline-flex;
  flex-shrink: 0;
  cursor: help;
  position: relative;
  z-index: 2;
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
  color: var(--blue);
}
.room-status {
  padding: 4px 0 8px;
  font-size: 12px;
  color: #365271;
}
.room-grid {
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr) 288px;
  grid-template-areas: "library canvas inspector";
  height: calc(100dvh - 182px);
  min-height: 400px;
  border: 1px solid #dde5ef;
  border-radius: 8px;
  overflow: hidden;
  background: white;
}
.room-grid.parameters-hidden { grid-template-columns:224px minmax(0,1fr); grid-template-areas:"library canvas"; }
.room-grid.library-hidden { grid-template-columns:minmax(0,1fr) 288px; grid-template-areas:"canvas inspector"; }
.room-grid.parameters-hidden.library-hidden { grid-template-columns:minmax(0,1fr); grid-template-areas:"canvas"; }
.venue-library { grid-area:library; overflow:auto; min-height:0; border-right:1px solid #dde5ef; }
.room-grid > :deep(.objects-panel), .room-grid > :deep(.space-panel), .room-grid > :deep(.template-panel) { grid-area:inspector; border-left:1px solid #dde5ef; border-right:0; min-width:0; }
.inventory-bar { display:flex; align-items:center; gap:8px 16px; flex-wrap:wrap; font-size:12px; margin-top:8px; }
.inventory-bar button { margin-left:auto; font-size:12px; min-height:32px; }
.selection-shortcuts { display:flex; justify-content:center; align-items:center; flex-wrap:wrap; gap:8px; padding:8px; border-top:1px solid #dde5ef; font-size:12px; }
.selection-shortcuts strong { max-width:180px; overflow-wrap:anywhere; pointer-events:auto; cursor:help; }
.selection-shortcuts button { font-size:12px; min-height:32px; }
.canvas-intent { display:grid; grid-template-columns:auto; gap:2px; min-width:132px; max-width:230px; padding:5px 7px; border:1px solid #c9dcf7; border-radius:6px; background:#f7fbff; line-height:1.35; pointer-events:none; }
.canvas-intent strong { font-size:11px; color:#17457f; white-space:nowrap; }
.canvas-intent small { color:#56647a; font-size:10px; overflow:hidden; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; }
.canvas-intent[data-tone="blocked"] { border-color:#f0b8bec6; background:#fff5f6; }
.canvas-intent[data-tone="blocked"] strong { color:#a22633; }
.canvas-intent[data-tone="busy"] { border-color:#b7cdf1; background:#eff5ff; }
.canvas-intent[data-tone="observe"] { border-color:#d5dced; background:#f7f8fb; }
.canvas-intent.standalone { position:absolute; z-index:12; top:12px; right:12px; box-shadow:0 4px 12px #1732580b; }
/* 全局 styles.css 的 dl { grid-template-columns:85px 1fr } 会把行级 div 塞进窄列；此处显式单列覆盖。 */
.shortcut-help dl { margin:0; display:grid; grid-template-columns:minmax(0,1fr); gap:8px; }
.shortcut-help dl > div { display:grid; grid-template-columns:150px minmax(0,1fr); gap:8px; }
.shortcut-help dt { font-weight:600; color:#17233d; }
.shortcut-help dd { margin:0; color:#56647a; line-height:1.55; }
.shortcut-help .intent-line { display:grid; gap:3px; margin:0 0 14px; padding:8px 10px; border:1px solid #c9dcf7; border-radius:6px; background:#f7fbff; color:#56647a; }
.shortcut-help .intent-line strong { color:#17457f; }
.arrange-dialog .selection-summary { padding:7px 8px; border:1px solid #dbe5f2; border-radius:6px; background:#f8fbff; color:#35506c; }
.arrange-dialog > p { color:#56647a; line-height:1.6; }
.arrange-actions { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:7px; margin:12px 0; }
.arrange-actions button { min-height:32px; }
.arrange-dialog .subtle { font-size:11px; color:#56647a; }
.layout-blueprint-dialog { display:grid; gap:12px; }
.layout-inputs { display:grid; grid-template-columns:repeat(auto-fit,minmax(130px,1fr)); gap:8px; align-items:end; }
/* 只作用于直接子级 label；误匹配 ElCheckbox 内部 label 会把其 flex 覆盖为 grid，导致勾选框与文字竖排。 */
.layout-inputs > label { display:grid; gap:4px; font-size:12px; color:#35506c; }
.stage-option { grid-template-columns:auto auto; align-items:center; min-height:34px; }
/* 全局 label { flex-direction:column } 会污染 ElCheckbox 内部 label；此处恢复横向排列。 */
.stage-option .el-checkbox { display:inline-flex; flex-direction:row; align-items:center; gap:8px; margin:0; }
.layout-plan-list { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%, 194px),1fr)); gap:8px; align-items:start; }
.layout-plan-card { display:grid; align-content:start; gap:8px; padding:10px; border:1px solid #dbe5f2; border-radius:8px; background:#f8fbff; }
.layout-plan-card[data-can-generate="false"] { background:#fff8f8; border-color:#f0b8bec6; }
.layout-plan-card header { display:grid; gap:4px; }
.layout-plan-card header strong { color:#17457f; }
.layout-plan-card header span { font-size:11px; color:#56647a; }
.layout-plan-card dl { margin:0; display:grid; grid-template-columns:minmax(0,1fr); gap:5px; font-size:12px; color:#415a77; }
.layout-plan-card dl > div { display:grid; grid-template-columns:64px minmax(0,1fr); gap:5px; }
.layout-plan-card dt { color:#56647a; }
.layout-plan-card dd { margin:0; overflow-wrap:anywhere; }
.layout-plan-card button { min-height:32px; }
.layout-risk { margin:0; color:#8a3b46; font-size:11px; line-height:1.45; }
.layout-precheck { grid-column:1 / -1; font-size:11px; color:#526275; }
.layout-constraints summary { cursor:pointer; font-size:12px; color:#17457f; }
.layout-constraints dl { margin-top:6px; }
.layout-precheck summary { cursor:pointer; color:#17457f; }
.layout-precheck p { margin:4px 0 0; display:grid; gap:2px; line-height:1.45; }
.layout-precheck small { overflow-wrap:anywhere; }
.layout-blueprint-dialog > .subtle { font-size:11px; color:#56647a; line-height:1.55; }
.layout-entry { flex-shrink:0; min-height:32px; font-size:12px; color:#17457f; background:#eef5ff; border-color:#9ebff0; }
.layout-entry:disabled { color:#7b8798; background:#f3f5f8; border-color:#d8e0ea; }
.editor-status { display:flex; gap:12px; align-items:center; flex-wrap:wrap; color:#56647a; font-size:11px; padding-top:8px; }
.status-message { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; flex:1; min-width:160px; }
.error-navigation{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
.editor-error { display:block; max-height:150px; overflow:auto; overflow-wrap:anywhere; flex-shrink:0; margin:4px 0; padding:8px; font-size:12px; }
.editor-error > span { display:block; }
.room-review { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px 12px; }
.room-review > * { grid-column:1; }
.room-review > .room-actions { grid-column:2; grid-row:1 / span 4; align-self:start; margin:0; padding:0; position:sticky; top:0; background:#eef5ff; }
.room-review > .seat-impact { grid-column:1 / -1; }
.candidate-details { font-size:12px; color:#365271; }
.candidate-details summary { cursor:pointer; }
.candidate-conclusion { display:grid; gap:2px; margin:0 0 8px; padding:8px 10px; border:1px solid #b7cdf1; border-radius:6px; background:#f4f8ff; color:#415a77; }
.candidate-conclusion strong { color:#17457f; }
.candidate-conclusion.is-stale { border-color:#f0b8bec6; background:#fff5f6; color:#7b2733; }
.candidate-conclusion.is-stale strong { color:#a22633; }
.candidate-review-tools { display:flex; gap:6px; flex-wrap:wrap; }
.candidate-review-tools button { min-height:26px; padding:2px 8px; font-size:11px; }
.room-review.review-collapsed > :not(.candidate-conclusion):not(.room-actions) { display:none; }
@media (max-width:1100px) { .room-review { display:block; } .room-review > .room-actions { position:sticky; bottom:-10px; padding:8px 0; } }
.empty-actions { display:flex; gap:8px; justify-content:center; flex-wrap:wrap; }
.object-review.review-collapsed { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px 12px; }
.object-review.review-collapsed .candidate-conclusion { display:flex; align-items:center; flex-wrap:wrap; margin:0; padding:0; gap:6px 10px; background:transparent; border:0; }
.object-review.review-collapsed > .room-actions { position:static; padding:0; margin-left:auto; }
.room-editor :focus-visible { outline:2px solid var(--blue); outline-offset:2px; }
.room-editor input { caret-color:var(--blue); }
@media (min-width:761px) and (max-width:1100px) {
  .room-grid { grid-template-columns:190px minmax(0,1fr) 260px; }
  .room-grid.parameters-hidden { grid-template-columns:190px minmax(0,1fr); }
  .room-grid.library-hidden { grid-template-columns:minmax(0,1fr) 260px; }
}

.room-properties {
  grid-area:inspector;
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
  min-height: 32px;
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
  grid-area:canvas;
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
  color: var(--blue);
  background: #eef5ff;
  border-color: #9ebff0;
}
.room-selection { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding-top: 6px; font-size: 12px; overflow-wrap: anywhere; flex-shrink: 0; }
.room-selection button { min-height: 32px; font-size: 12px; }
.room-stage {
  flex: 1 1 240px;
  min-height: 160px;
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
  max-height: 190px;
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
  min-height: 32px;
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
  grid-area:inspector;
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
/* Desktop layout follows concepts 12–15: library / canvas / inspector, one toolbar. */
.plan-tools-slot { display:contents; }
#venue-plan-tools { flex:0 1 auto; min-width:0; max-width:100%; }
#venue-plan-tools:empty { display:none; }
.view-switch { flex-shrink:0; }
.room-layout-tools { flex-wrap:wrap; max-width:100%; margin-left:auto; gap:3px; }
.room-layout-tools button { width:30px; height:32px; padding:0; flex-shrink:0; }
.room-selection.selection-in-inspector { position:absolute; width:1px; height:1px; padding:0; overflow:hidden; clip-path:inset(50%); }
.room-selection:not(.selection-in-inspector) { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-height:48px; }
.revision-state { color:#56647a; white-space:nowrap; }
@media (min-width:761px) {
  .room-editor { display:flex; flex:1; flex-direction:column; min-height:0; padding:0; }
  .room-grid { height:auto; min-height:0; flex:1; border-radius:0; border-width:1px 0 0; grid-template-columns:208px minmax(0,1fr) 272px; }
  .room-grid.parameters-hidden { grid-template-columns:208px minmax(0,1fr); }
  .room-grid.library-hidden { grid-template-columns:minmax(0,1fr) 272px; }
  .room-grid.parameters-hidden.library-hidden { grid-template-columns:minmax(0,1fr); }
  .room-workspace { padding:10px 12px 8px; overflow:hidden; background:#f7faff; }
  .room-toolbar { flex-wrap:wrap; gap:6px; min-height:36px; justify-content:flex-start; }
  .room-toolbar .view-switch { margin-left:auto; gap:0; }
  .view-switch button { padding:5px 8px; border-radius:0; min-width:40px; }
  .view-switch button:first-child { border-radius:6px 0 0 6px; }
  .view-switch button:last-child { border-radius:0 6px 6px 0; }
  .room-layout-tools { margin-left:4px; }
  .inventory-bar { gap:6px 12px; min-height:32px; margin-top:6px; font-size:11px; }
  .inventory-bar strong { font-size:13px; margin-left:auto; }
  .inventory-bar button { padding:4px 6px; font-size:11px; min-height:28px; }
  .inventory-bar > span:not(.revision-state):not(.badge) { font-size:11px; }
  .room-stage { flex:1 1 0; min-height:120px; margin:6px 0 0; border:0; border-radius:0; background:#f7faff; }
  .selection-shortcuts { margin:6px auto 0; flex-shrink:0; border:1px solid #dbe5f2; border-radius:8px; background:white; box-shadow:0 4px 12px #1732580b; padding:5px 8px; gap:4px; flex-wrap:nowrap; max-width:100%; }
  .selection-shortcuts strong { font-size:12px; max-width:125px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .selection-shortcuts button { padding:4px 7px; min-height:30px; border:0; background:transparent; }
  .editor-status { height:28px; min-height:28px; flex-shrink:0; padding:3px 12px; border-top:1px solid #dde5ef; background:white; gap:12px; flex-wrap:nowrap; }
  .room-review { margin-top:6px; max-height:170px; }
  .room-review h3 { margin-bottom:2px; }
  .room-review p { margin:3px 0; line-height:1.45; }
  .room-properties { border-left:1px solid #dde5ef; border-right:0; padding:16px; }
  .room-properties label { display:grid; grid-template-columns:72px minmax(0,1fr); align-items:center; gap:8px; margin-bottom:10px; }
  .room-properties .room-dimensions { display:block; }
  .room-editor.focused { height:auto; padding:0; }
  .focused .room-stage { min-height:120px; }
}
@media (min-width:1600px) {
  .room-grid { grid-template-columns:232px minmax(0,1fr) 304px; }
  .room-grid.parameters-hidden { grid-template-columns:232px minmax(0,1fr); }
  .room-grid.library-hidden { grid-template-columns:minmax(0,1fr) 304px; }
  .room-grid.parameters-hidden.library-hidden { grid-template-columns:minmax(0,1fr); }
}
@media (min-width:761px) and (max-width:1100px) {
  .room-grid { grid-template-columns:190px minmax(0,1fr) 256px; }
  .room-grid.parameters-hidden { grid-template-columns:190px minmax(0,1fr); }
  .room-grid.library-hidden { grid-template-columns:minmax(0,1fr) 256px; }
  .room-grid.parameters-hidden.library-hidden { grid-template-columns:minmax(0,1fr); }
  .room-toolbar { flex-wrap:wrap; }
  .inventory-bar { gap:4px 8px; }
}

/* Selection and feedback never participate in the renderer's size calculation. */
.canvas-layout { position:relative; flex:1 1 0; min-height:0; margin-top:6px; }
.canvas-layout > .room-stage { width:100%; height:100%; min-height:0; margin:0; }
.canvas-layout > .selection-shortcuts { position:absolute; z-index:12; top:12px; right:12px; margin:0; max-width:calc(100% - 24px); justify-content:flex-start; flex-wrap:wrap; }
.canvas-layout > .selection-shortcuts { pointer-events:none; }
.canvas-layout > .selection-shortcuts > button,
.canvas-layout > .selection-shortcuts summary,
.canvas-layout > .selection-shortcuts .quick-more-options button { pointer-events:auto; }
.canvas-layout.view-3d > .selection-shortcuts { top:60px; }
.canvas-layout > .canvas-intent.standalone { top:12px; right:12px; }
.canvas-layout.view-3d > .canvas-intent.standalone { top:60px; }
.shortcut-context { flex-basis:100%; max-width:100%; overflow-wrap:anywhere; color:#56647a; }
.canvas-feedback { position:absolute; z-index:13; bottom:12px; left:12px; right:12px; display:flex; flex-direction:column; gap:6px; max-height:48%; pointer-events:none; }
.canvas-feedback > * { pointer-events:auto; min-height:0; }
.canvas-feedback > .room-review { margin:0; flex-shrink:1; max-height:none; box-shadow:0 4px 16px #17325812; }
.canvas-feedback .editor-error { margin:0; flex-shrink:1; background:#fff0f0; }
.preview-delta { align-self:flex-start; flex-shrink:0; }
.dialog-review.room-review { display:block; background:transparent; border:0; border-radius:0; max-height:none; padding:0; margin:0; overflow:visible; }
.dialog-information.room-information { max-height:none; background:transparent; padding:0; margin:0; }
@media (min-width:761px) {
  .inventory-bar { height:36px; min-height:36px; flex-shrink:0; flex-wrap:nowrap; overflow-x:auto; white-space:nowrap; }
  .inventory-bar > * { flex-shrink:0; }
}
@media (max-width:760px) {
  .canvas-layout { flex:0 0 340px; min-height:340px; }
  .canvas-layout > .selection-shortcuts { padding:6px; gap:4px; }
}

.quick-arrange { position:relative; }
.quick-arrange > summary { cursor:pointer; padding:4px 7px; min-height:30px; }
.arrange-options { position:absolute; top:100%; right:0; z-index:15; width:220px; padding:8px; display:grid; grid-template-columns:1fr 1fr; gap:4px; background:white; border:1px solid #dbe5f2; border-radius:6px; box-shadow:0 4px 16px #17325812; }
.arrange-options small { grid-column:1 / -1; color:#56647a; }
</style>

<style scoped>
.quick-more{position:relative;font-size:12px;flex-shrink:0;}
/* 撤销历史弹层：与撤销/重做按钮同列；列表按"可重做/当前/可撤销"分组，最新在前。 */
.history-menu{position:relative;font-size:12px;flex-shrink:0;}
.history-menu>summary{cursor:pointer;padding:5px 7px;line-height:20px;color:#526275;}
.history-menu>summary:hover{color:var(--blue);background:#eef5ff;border-radius:6px;}
.history-menu[open]>summary{color:var(--blue);background:#edf4ff;border-radius:6px;}
.history-list{position:absolute;right:0;top:calc(100% + 6px);z-index:32;width:252px;max-width:calc(100vw - 48px);max-height:300px;overflow:auto;padding:8px;background:white;border:1px solid #dbe3ef;border-radius:6px;box-shadow:0 6px 18px #17233d12;display:grid;gap:5px;}
.history-group-label{margin:2px 0 1px;font-size:11px;color:#8a97a8;font-weight:600;}
.history-list button{display:grid;gap:1px;justify-items:start;text-align:left;border:1px solid #e3eaf4;background:#fbfdff;min-height:0;padding:5px 8px;margin:0;width:auto;height:auto;white-space:normal;}
.history-list button:hover:not(:disabled),.history-list button:focus-visible{border-color:#9ebff0;background:#eef5ff;color:var(--blue);}
.history-list button:disabled{opacity:.55;cursor:not-allowed;}
.history-list button span{font-size:12px;color:#17233d;overflow-wrap:anywhere;}
.history-list button:hover:not(:disabled) span{color:var(--blue);}
.history-list button small{font-size:11px;color:#8a97a8;}
.history-empty{margin:2px 0;font-size:11px;color:#8a97a8;line-height:1.5;}
.quick-more>summary{cursor:pointer;padding:5px 7px;line-height:20px;}
.quick-more-options{position:absolute;right:0;top:calc(100% + 6px);width:220px;max-width:calc(100vw - 48px);padding:8px;background:white;border:1px solid #dbe3ef;border-radius:6px;box-shadow:0 6px 18px #17233d12;display:grid;gap:7px;}
.selection-shortcuts .quick-more-options button{text-align:left;}
.quick-more-options small{color:#56647a;line-height:1.5;overflow-wrap:anywhere;}
.shortcut-state{font-size:11px;color:#56647a;padding:3px 5px;background:#f1f4f8;border-radius:4px;white-space:nowrap;}
.canvas-layout>.selection-shortcuts{align-items:center;}
.canvas-layout>.selection-shortcuts strong{max-width:140px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.canvas-intent{flex-shrink:0;}
</style>
