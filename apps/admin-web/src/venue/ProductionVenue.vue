<script setup lang="ts">
import { isMockDataSource } from "../../../shared/api-transport";
import { resolveEditorShortcut } from "@itagan/venue-engine/interaction";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ElButton, ElInput, ElOption, ElSelect } from "../ep";
import { IconArmchair, IconArrowBackUp, IconArrowForwardUp, IconChevronDown, IconInfoCircle, IconKeyboard, IconLock, IconLockOpen } from '@tabler/icons-vue';
import VenueSelectionSummary from "./VenueSelectionSummary.vue";
import VenueObjectPanel from "./VenueObjectPanel.vue";
import VenueObjectContextMenu from "./VenueObjectContextMenu.vue";
import VenueSelectionShortcuts from "./VenueSelectionShortcuts.vue";
import VenuePresetLibrary from "./VenuePresetLibrary.vue";
import VenueRoomSummary from "./VenueRoomSummary.vue";
import VenuePanelTools from "./VenuePanelTools.vue";
import VenueHistoryMenu from "./VenueHistoryMenu.vue";
import VenuePlacementMode from "./VenuePlacementMode.vue";
import { useVenueHistory } from './useVenueHistory';
import { useVenuePanels } from "./useVenuePanels";
import type { CanvasDraft, CanvasTools, GestureBase } from "./pixi-runtime";
import VenuePixiCanvas from "./VenuePixiCanvas.vue";
import { buildEditorPreviewShapes, buildEditorSpatialMarkers } from "./pixi-overlays";
import { dispatchObjectEdit } from "./dispatch-object-edit";
import VenueSceneViewport from "./VenueSceneViewport.vue";
import { captureClipboard, clipboardOffset, type ClipboardSnapshot } from "./venue-clipboard-snapshot";
import { projectVenueView } from "./venue-view-projection";
import VenueRoomForm from "./VenueRoomForm.vue";
import VenuePlacementForm from "./VenuePlacementForm.vue";
import VenueObjectForm from "./VenueObjectForm.vue";
import VenueTableForm from "./VenueTableForm.vue";
import VenueBatchForm from "./VenueBatchForm.vue";
import VenueBatchImpact from "./VenueBatchImpact.vue";
import { downloadFloorplanSvg } from "./venue-export";
import { useVenueArrangeActions } from "./useVenueArrangeActions";
import { useVenueShowcase } from "./useVenueShowcase";
import { useVenueSpatialPanel } from "./useVenueSpatialPanel";
import VenueMeetingDialog from "./VenueMeetingDialog.vue";
import VenueTemplateLibraryDialog from "./VenueTemplateLibraryDialog.vue";
import VenueTemplateSaveDialog from "./VenueTemplateSaveDialog.vue";
import VenueTemplateInstanceDialog from "./VenueTemplateInstanceDialog.vue";
import VenueTemplateDiffDialog from "./VenueTemplateDiffDialog.vue";
import VenueFeatureList from "./VenueFeatureList.vue";
import VenueFeatureForm from "./VenueFeatureForm.vue";
import VenueSpatialReportDialog from "./VenueSpatialReportDialog.vue";
import VenueReviewVersionsDialog from './VenueReviewVersionsDialog.vue';
import VenueReviewScene from './VenueReviewScene.vue';
import VenueShortcutDialog from './VenueShortcutDialog.vue';
import VenueShowcaseDialog from './VenueShowcaseDialog.vue';
import VenueH5PublishDialog from './VenueH5PublishDialog.vue';
import VenueSceneInfoDialog from './VenueSceneInfoDialog.vue';
import { featureBounds, intersects } from "../space-feature-rules";
import { buildFeatureFormFromPreset, featureForm as buildFeatureFormFromFeature, featureKinds, zoneMembership, type FeatureKind, type SpaceFeaturePreset } from "./venue-features";
import { useVenueDraft } from "./useVenueDraft";
import { newBatchForm, type BatchForm } from "./venue-batch";
import { VENUE_MAX_OBJECTS } from "./venue-scale";
import type { ObjectPose, ObjectPreset, PlacementInput } from "./venue-draft-api";
import { inventoryCounts } from './venue-inventory';

import { angleLabel, formatCoord, stepYaw, footprintBounds, SEAT_GLYPH_RADIUS } from "./venue-footprint";
import { projectNudge } from "./venue-nudge";
import { findBatchOverlaps, selectionZoneRect } from "./venue-batch-bounds";
import { canConfigureTable, isEquipmentKind, tableInputs } from "./venue-table-form";
import { buildCustomPresetFromEntity, loadCustomPresets, persistCustomPresets, type CustomObjectPreset } from "./venue-custom-presets";
import { meetingDensities, meetingDirections, meetingKinds, meetingZones } from "./venue-meeting";
import VenueDisplayMenu from './VenueDisplayMenu.vue';
import SeatingWorkspace from '../seating/SeatingWorkspace.vue';
import SeatingRulesWorkspace from '../seating/SeatingRulesWorkspace.vue';
import FirstEventStart from '../seating/FirstEventStart.vue';
import EventTemplateFinder from '../seating/EventTemplateFinder.vue';
import { useSeatingWorkspace } from '../seating/useSeatingWorkspace';
import { DEFAULT_CANVAS_DISPLAY, type CanvasDisplay } from '../venue-display';
import { DEFAULT_VENUE_LAYERS, type VenueLayer, type VenueLayers } from '../venue-layers';
import { displayVenueView, entityDisplayLayer, entityDisplayed } from './venue-display-state';

/**
 * 工作台只把服务会话接到视图与输入入口；预览、确认、修订和错误恢复统一由用例层持有。
 * 布局及资源导航不得直接修改场景文档，也不为二维/三维各建一份可写业务状态。
 */
const draftSession = useVenueDraft();
const {
  signedIn, events, drafts, event, state, form, editMode, candidate, phase, busy, error, message,
  presets, placement, continuousPlacement, setContinuousPlacement, roomCandidate, placementCandidate, openLibrary, startPlacement, locatePlacement, placeOnCanvas,
  selectedId, selectedIds, selectedEntity, transformForm, transformCandidate, selectObject, selectMany, startTransform, commitGesture, rotateSelected,
  tableForm, tableCandidate, startTable, previewTable,
  deleting, deleteIssue, previewDelete, historyCandidate, runHistory, runHistoryTo, historyApi, authHeader, refreshEmptyAccount,
  batchForm, batchCandidate, batchBounds, batchEstimate, batchTargets, batchSourceRevision, startBatch, previewBatch, commitBatchGesture,
  meetingForm, meetingOptions, meetingCandidate, meetingClearSummary, clearingMeeting,
  startMeeting, updateMeeting, compareMeeting, chooseMeeting, clearAndCompareMeeting,
  templates, templateRoomCandidate, useTemplate,
  instanceSources, instancePreview, instanceIntent, startTemplateInstance, updateInstanceIntent, previewInstance, reloadTemplateInstance,
  features, spatial, reviews,
  canPreview, previewIssue, transformInputProblem, lockedNavigation, signIn, signOut, chooseEvent, openDraft, enterMigratedDraft, start, preview, savePreviewDirectly, saveFeatureDirectly, cancelPreview,
  cancelEdit, submit, lookup, reloadForReview, reloadForHistory, loadShowcaseCases, createShowcaseDraft, publishCurrentDraftToH5,
} = draftSession;
const {
  selectedId: selectedFeatureId, selected: selectedFeature, form: featureForm, mode: featureMode, preview: featurePreview,
} = features;
const {
  view: templateView, list: templateList, choice: templateChoice, detail: templateDetail, error: templateError,
  busy: templateBusy, phase: templatePhase, input: templateInput, saveKind: templateSaveKind, preview: templateSavePreview,
  roomName: templateRoomName,
} = templates;
const account = ref("");
const password = ref("");
/** 顶栏工作台模式：同一登录会话与活动上下文下在「会场搭建」、「排座工作台」与「规则编排」间切换。 */
const initialTabParam = new URLSearchParams(location.search).get('tab');
const workspaceTab = ref<'venue' | 'seating' | 'rules'>(
  location.pathname === '/seating-rules' || initialTabParam === 'rules'
    ? 'rules'
    : initialTabParam === 'seating'
      ? 'seating'
      : 'venue',
);
function handleGoToVenueFromRules(opts?: { openSpaces?: boolean }) {
  workspaceTab.value = 'venue';
  if (opts?.openSpaces) {
    if (!resourcesVisible.value) togglePanel('resources');
    showSpaces.value = true;
    showObjects.value = false;
    showLibrary.value = false;
  }
}
/** 首场回执已到但进入活动尚未完成时保留引导，读取失败可以用同一回执重试。 */
const firstWriting = ref(false);
const firstEntering = ref(false);
const onboarding = computed(() => signedIn.value && (!events.value.length || firstEntering.value));
watch(signedIn, connected => { if (!connected) firstEntering.value = false; });
const seatingWorkspace = useSeatingWorkspace({
  getAuth: authHeader,
  canEnterMigration: () => !lockedNavigation.value,
  enterMigratedDraft,
  /** 创建回执已由服务端确认。重新走活动切换入口，让规则列表按新方案加载。 */
  async enterCreatedEvent(result) {
    if (lockedNavigation.value) throw new Error('请先结束会场编辑，再进入已创建的活动');
    if (firstWriting.value) firstEntering.value = true;
    if (!events.value.some(item => item.eventId === result.eventId)) {
      events.value = [...events.value, {eventId:result.eventId, name:result.name, canEdit:true}];
    }
    await chooseEvent(result.eventId);
    if (event.value?.eventId !== result.eventId) throw new Error('活动已创建，请重试进入');
    await openDraft(result.draftId);
    if (state.value?.draftId !== result.draftId) throw new Error('会场已创建，请重试读取');
    firstEntering.value = false;
    firstWriting.value = false;
    workspaceTab.value = 'venue';
  },
  eventId: computed(() => event.value?.eventId),
  canEdit: computed(() => !!event.value?.canEdit),
  active: computed(() => signedIn.value),
});
watch(workspaceTab, (tab, prev) => {
  closeSceneManagement(false);
  if (prev && prev !== tab && !seatingWorkspace.pendingCommandId.value && !seatingWorkspace.conflictNeedsReload.value) {
    seatingWorkspace.error.value = '';
  }
  if (!state.value?.draftId && !creatingRoom.value && drafts.value.length > 0 && !lockedNavigation.value) {
    const preferred = seatingWorkspace.activePlan.value?.draftId;
    const target = drafts.value.find(item => item.draftId === preferred)?.draftId ?? drafts.value[0]?.draftId;
    if (target) void openDraft(target);
  }
  const nextPath = tab === 'rules' ? '/seating-rules' : '/venue';
  const nextSearch = tab === 'seating' ? '?tab=seating' : '';
  const targetUrl = `${nextPath}${nextSearch}`;
  if (`${location.pathname}${location.search}` !== targetUrl) {
    history.replaceState(null, '', targetUrl);
  }
  document.title =
    tab === 'rules'
      ? '智能排座 · 规则编排平台'
      : tab === 'seating'
        ? '智能排座 · 排座工作台'
        : '智能排座 · 会场搭建';
});
watch(
  [workspaceTab, seatingWorkspace.overviewLoaded, () => state.value?.draftId],
  ([tab, loaded, draftId]) => {
    if ((tab === 'rules' || tab === 'seating') && loaded && draftId && event.value?.canEdit) {
      void seatingWorkspace.ensureDefaultPlanForDraft(draftId, room.value?.name);
    }
  },
  { immediate: true },
);
const inspector = ref<HTMLElement>();
// 帮助只占独立弹窗，不改变画布布局或业务输入；打开时撤销正在按住的画布手势。
const shortcutHelpOpen = ref(false);
const shortcutButton = ref<InstanceType<typeof ElButton>>();
async function closeShortcuts() {
  shortcutHelpOpen.value = false;
  await nextTick();
  shortcutButton.value?.ref?.focus();
}
/**
 * 场景说明只读取已确认的来源与修订。帮助弹窗打开期间暂停画布手势和工作台快捷键，
 * 关闭后将焦点交还原来的工具入口。
 */
const sceneInfoOpen = ref(false);
const sceneInfoButton = ref<InstanceType<typeof ElButton>>();
const {
  showcaseDialogOpen,
  showcaseCases,
  showcaseBusy,
  showcaseLoading,
  showcaseError,
  openShowcaseDialog,
  generateShowcase,
  switchToShowcaseEvent,
} = useVenueShowcase({
  events,
  drafts,
  lockedNavigation,
  loadShowcaseCases,
  createShowcaseDraft,
  chooseEvent,
  openDraft,
});
const isMockShowcase = isMockDataSource();
const navigationLockReason = computed(() =>
  phase.value === 'unknown'
    ? '上一条保存结果待确认，请先查回或处理'
    : lockedNavigation.value
      ? '请先应用保存或取消当前编辑/预览'
      : undefined,
);
/**
 * H5 查座发布弹窗状态：允许将当前编辑草稿一键生成排座方案并冻结为 H5 参会人可见发布态。
 */
const h5PublishOpen = ref(false);
const h5PublishName = ref("");
const h5CarryOverAssignments = ref(true);
const h5PublishBusy = ref(false);
const h5PublishError = ref("");
const h5ShareCopied = ref(false);
const h5PublishedResult = ref<{
  eventId: string;
  planName: string;
  releaseId: string;
  releaseName: string;
  seatCount: number;
  assignedCount: number;
} | null>(null);
const toolbarModalOpen = computed(() =>
  shortcutHelpOpen.value || sceneInfoOpen.value || showcaseDialogOpen.value || h5PublishOpen.value,
);

/**
 * 推导 H5 查座端跳转地址；开发联调端口（5173）指向独立的 5174 服务，同域部署回落 /h5/。
 * 携带当前活动 hash 方便参会人直达该会场快照。
 */
const h5PreviewUrl = computed(() => {
  const configured = import.meta.env.VITE_H5_URL?.trim();
  let base = configured || "/h5/";
  if (!configured && typeof window !== "undefined") {
    const port = window.location.port;
    if (port.startsWith("517") && port !== "5174") {
      base = `${window.location.protocol}//${window.location.hostname}:5174/`;
    } else if (port === "4173") {
      base = `${window.location.protocol}//${window.location.hostname}:4174/`;
    }
  }
  const targetEventId = h5PublishedResult.value?.eventId ?? event.value?.eventId;
  return targetEventId ? `${base}#event=${encodeURIComponent(targetEventId)}` : base;
});

function exportFloorplan() {
  if (!room.value) return;
  const fileName = downloadFloorplanSvg(room.value, entities.value, state.value?.document.features ?? []);
  closeSceneManagement();
  message.value = `已导出 2D 平面图：${fileName}`;
}

async function copyH5ShareLink() {
  h5ShareCopied.value = false;
  h5PublishError.value = "";
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(h5PreviewUrl.value);
      h5ShareCopied.value = true;
    } else {
      const textarea = document.createElement("textarea");
      textarea.value = h5PreviewUrl.value;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      if (!ok) throw new Error("浏览器未允许复制");
      h5ShareCopied.value = true;
    }
  } catch {
    h5ShareCopied.value = false;
    h5PublishError.value = `复制失败，请手动复制链接：${h5PreviewUrl.value}`;
  }
}

function focusEntryOrMenu(entryEl?: HTMLElement | null) {
  if (entryEl?.getClientRects().length) {
    entryEl.focus({ preventScroll: true });
    return;
  }
  sceneManagement.value?.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
}

async function closeH5Publish() {
  h5PublishOpen.value = false;
  await nextTick();
  focusEntryOrMenu();
}

async function closeShowcase() {
  showcaseDialogOpen.value = false;
  await nextTick();
  focusEntryOrMenu();
}

function openH5PublishDialog() {
  closeSceneManagement();
  h5PublishError.value = "";
  h5ShareCopied.value = false;
  h5PublishedResult.value = null;
  h5CarryOverAssignments.value = true;
  const roomTitle = room.value?.name || event.value?.name || "会场";
  h5PublishName.value = `${roomTitle} · 正式查座版`;
  h5PublishOpen.value = true;
}

async function confirmPublishToH5() {
  if (h5PublishBusy.value || !h5PublishName.value.trim()) return;
  h5PublishBusy.value = true;
  h5PublishError.value = "";
  try {
    const published = await publishCurrentDraftToH5(
      h5PublishName.value.trim(),
      h5CarryOverAssignments.value,
      seatingWorkspace.activePlan.value?.planId,
    );
    if (!published) {
      h5PublishError.value = error.value || "当前没有可发布的草稿";
      return;
    }
    h5PublishedResult.value = {
      eventId: event.value?.eventId ?? "",
      planName: published.planName,
      releaseId: published.releaseId,
      releaseName: published.name,
      seatCount: published.seatCount,
      assignedCount: published.assignedCount,
    };
  } catch (error) {
    h5PublishError.value = error instanceof Error ? error.message : "发布到 H5 失败";
  } finally {
    h5PublishBusy.value = false;
  }
}

async function closeSceneInfo() {
  sceneInfoOpen.value = false;
  await nextTick();
  sceneInfoButton.value?.ref?.focus();
}
const reviewButton = ref<InstanceType<typeof ElButton>>();
async function closeReviews() {
  reviews.close();
  await nextTick();
  if (reviews.view.value) return;
  // 管理菜单在打开弹窗时已收起，入口按钮不可见时把焦点还给菜单摘要。
  const entry = reviewButton.value?.ref;
  if (entry?.getClientRects().length) entry.focus();
  else sceneManagement.value?.querySelector('summary')?.focus();
}
const {
  reportView,
  locatedIssueId,
  spatialMarkers,
  spatialSummary,
  spatialBadge,
  openReport,
  closeReport,
  locateIssue,
  inputForReport,
} = useVenueSpatialPanel({
  spatial,
  candidate,
  state,
  getEntities: () => entities.value,
  getSceneManagement: () => sceneManagement.value,
  getWorkspaceHeading: () => workspaceHeading.value,
  show2d: () => sceneViewport.value?.show2d(),
  openInspector: () => {
    if (!inspectorVisible.value) togglePanel('inspector');
  },
  focusIssueTarget: ({ entityId, feature }) => {
    if (entityId) {
      pixiCanvas.value?.locateSelection();
    } else if (feature) {
      pixiCanvas.value?.locateBounds(featureBounds(feature));
    }
  },
  setPanelsForSpaces: () => {
    showSpaces.value = true;
    showLibrary.value = showObjects.value = false;
  },
  toggleFeatureLayer: (kind, value) => toggleFeatureLayer(kind, value),
  selectFeature: (id?: string) => features.select(id),
  changeLayer: (layer, value) => changeLayer(layer, value),
  selectObject: id => selectObject(id),
  startFeature: create => startFeature(create),
  getFeatureMode: () => featureMode.value,
  setFeatureKind: kind => {
    featureForm.value = { ...featureForm.value, kind };
  },
});
/**
 * 对象和空间候选使用同一份不可变命令，切换 2D/3D 或折叠属性时只改变承载视图。
 * 房间、模板和历史仍在原确认入口，避免把不同业务上下文压进对象浮层。
 */
const floatingCandidate = computed(() => {
  const pending = candidate.value;
  return !!pending && ('transform' in pending || 'placement' in pending || 'table' in pending
    || 'batch' in pending || 'remove' in pending || 'spaceFeature' in pending || 'meeting' in pending);
});
const candidatePanel = ref<HTMLElement>();
const batchOverlapNames = computed(() =>
  batchCandidate.value ? findBatchOverlaps(entities.value, batchCandidate.value) : [],
);
const canFitCandidate = computed(() => floatingCandidate.value && !!(
  transformCandidate.value || tableCandidate.value || placementCandidate.value || featurePreview.value
  || deleting.value || meetingCandidate.value?.objects.length || batchCandidate.value?.ghosts.length || batchCandidate.value?.removedIds.length
));
/**
 * 正常候选把取景和明细放在摘要旁；失败与未知结果继续使用原确认区。
 * 这里只决定按钮位置，同一次点击沿用冻结候选和实际浮层高度。
 */
const compactCandidate = computed(() => floatingCandidate.value && !!(
  transformCandidate.value || placementCandidate.value || meetingCandidate.value
) && !busy.value && phase.value !== 'unknown' && !error.value);
const candidateHeading = ref<HTMLHeadingElement>();
const workspaceHeading = ref<HTMLHeadingElement>();
const templateButton = ref<InstanceType<typeof ElButton>>();
const sourceButton = ref<InstanceType<typeof ElButton>>();
const differencesButton = ref<InstanceType<typeof ElButton>>();
const showDifferences = ref(false);
const showLibrary = ref(false);
const showObjects = ref(false);
const showSpaces = ref(false);
/**
 * 资源名称检索是草稿内的观察偏好，不进入命令；切草稿时清空，普通选择不重置。
 */
const presetSearch = ref('');
/**
 * 低频管理入口只改变左栏的导航层级，原命令、权限与回焦引用仍由宿主持有。
 * Esc 关闭这一级菜单时不向编辑器冒泡，避免顺带取消尚未确认的输入。
 */
const sceneManagement = ref<HTMLDetailsElement>();
/**
 * 关闭管理菜单并返回其可见入口；事件在模板中停止传播，不触发外层取消编辑。
 */
function closeSceneManagement(restoreFocus = true) {
  if (!sceneManagement.value?.open) return;
  sceneManagement.value.open = false;
  if (restoreFocus) sceneManagement.value.querySelector('summary')?.focus();
}
/**
 * 点击浮层外区域时收起“会场管理”，与画布显示及历史菜单保持一致的外部关闭语义。
 * 评审版本或空间检查弹窗开启期间忽略外部点击，保证关闭弹窗后焦点能回到对应菜单入口。
 * 不监听 focusout，避免异步保存完成回焦画布时意外关闭刚打开的管理菜单。
 */
function onOutsideSceneManagement(event: PointerEvent) {
  if (toolbarModalOpen.value || reportView.value || reviews.view.value) return;
  if (event.target instanceof Element && event.target.closest('.el-overlay')) return;
  if (sceneManagement.value?.open && !sceneManagement.value.contains(event.target as Node)) {
    closeSceneManagement(false);
  }
}
onMounted(async () => {
  window.addEventListener('pointerdown', onOutsideSceneManagement);
  /* 静态演示模式免登录直接进入演示活动与会场草稿，无需真实后端。 */
  if (isMockDataSource() && !signedIn.value) {
    await signIn('demo', 'demo');
    const demoEvent = events.value[0];
    if (demoEvent) {
      await chooseEvent(demoEvent.eventId);
      const demoDraft = drafts.value[0];
      if (demoDraft) await openDraft(demoDraft.draftId);
    }
  }
});
onBeforeUnmount(() => window.removeEventListener('pointerdown', onOutsideSceneManagement));

/**
 * 切到草稿列表时收起浮层，将焦点还给菜单入口，方便继续用键盘浏览列表。
 */
function showDraftList() {
  showLibrary.value = false;
  showObjects.value = false;
  showSpaces.value = false;
  closeSceneManagement();
}
/**
 * 只在切换草稿且服务空闲后建立默认资源上下文；普通选择/保存不重置当前页签。
 * 先登记上下文再读目录，防止请求的 busy 变化触发循环重试；失败保留显式物品库入口。
 * 只读会话直接展示场景对象，不为无编辑权限的用户拉取放置目录。
 */
let resourceContext: string | undefined;
watch([() => state.value?.draftId, busy], ([draftId, working]) => {
  if (!draftId) { resourceContext = undefined; return; }
  if (working || draftId === resourceContext) return;
  resourceContext = draftId;
  presetSearch.value = '';
  showSpaces.value = false;
  showLibrary.value = !!event.value?.canEdit;
  showObjects.value = !event.value?.canEdit;
  if (sceneManagement.value) sceneManagement.value.open = false;
  if (event.value?.canEdit) void openLibrary();
});
/**
 * 七类显隐只有一份会话状态，2D/3D与既有空间列表共用；不持久化到草稿。
 */
const displayLayers = ref<VenueLayers>({ ...DEFAULT_VENUE_LAYERS });
/**
 * 名称、席号、网格与标尺采用原型默认值，刷新回到默认观察状态。
 */
const canvasDisplay = ref<CanvasDisplay>({ ...DEFAULT_CANVAS_DISPLAY });
/**
 * 为既有空间操作提供同源适配，不新增第二份空间显隐事实。
 */
const featureLayers = computed<FeatureKind[]>({
  get: () => (Object.keys(featureKinds) as FeatureKind[]).filter(kind => displayLayers.value[kind]),
  set: visible => {
    for (const kind of Object.keys(featureKinds) as FeatureKind[]) displayLayers.value[kind] = visible.includes(kind);
  },
});
const selectedFeatureHidden = computed(() => !!selectedFeature.value && !featureLayers.value.includes(selectedFeature.value.kind));
const featureMembership = computed(() => selectedFeature.value && zoneMembership(selectedFeature.value, entities.value));

const SPACE_CANVAS_LOCK_KEY = "seating:venue:space-canvas-locked";
function readSpaceCanvasLock(): boolean {
  try {
    const raw = window.localStorage.getItem(SPACE_CANVAS_LOCK_KEY);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}
/**
 * 空间底图画布锁：默认锁定以防摆桌时误拖分区/入口/通道；
 * 仅控制 2D 画布点选与拖拽穿透，不影响列表选中与右侧属性编辑。
 */
const spaceCanvasLocked = ref<boolean>(readSpaceCanvasLock());
function setSpaceCanvasLocked(locked: boolean) {
  spaceCanvasLocked.value = locked;
  try { window.localStorage.setItem(SPACE_CANVAS_LOCK_KEY, locked ? "1" : "0"); } catch {}
}
function toggleSpaceCanvasLock() {
  setSpaceCanvasLocked(!spaceCanvasLocked.value);
  message.value = spaceCanvasLocked.value
    ? "已锁定空间底图：入口/通道/分区仅作参考，鼠标穿透防误拖。"
    : "已解锁空间底图：可在画布点选与拖拽空间要素（分区与禁放区请拖动边框）。";
}

function lockedFeatureStorageKey(eventId?: string) {
  return `seating:venue:locked-features:${eventId || "default"}`;
}
function readLockedFeatureIds(eventId?: string): string[] {
  try {
    const raw = window.localStorage.getItem(lockedFeatureStorageKey(eventId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}
/**
 * 单要素位置锁（按活动 ID 本地持久化）：支持对已定稿的单个入口、柱体或分区单独防误拖。
 */
const lockedFeatureIds = ref<string[]>(readLockedFeatureIds(event.value?.eventId));
watch(() => event.value?.eventId, nextId => {
  lockedFeatureIds.value = readLockedFeatureIds(nextId);
});
const selectedFeatureLocked = computed(() => !!selectedFeature.value && lockedFeatureIds.value.includes(selectedFeature.value.featureId));
function toggleFeatureLock(featureId: string) {
  const target = state.value?.document.features.find(item => item.featureId === featureId);
  const exists = lockedFeatureIds.value.includes(featureId);
  const next = exists ? lockedFeatureIds.value.filter(id => id !== featureId) : [...lockedFeatureIds.value, featureId];
  lockedFeatureIds.value = next;
  try { window.localStorage.setItem(lockedFeatureStorageKey(event.value?.eventId), JSON.stringify(next)); } catch {}
  if (target) {
    message.value = exists
      ? `已解锁「${target.name}」位置，可继续拖拽或编辑。`
      : `已锁定「${target.name}」位置：画布上不可误拖，可随时在列表或属性栏解锁。`;
  }
}

/**
 * 尝试拖动或键盘微调已锁定业务物品时，用温和提示替代刺眼红框报错，并提供就地解锁入口。
 */
const lockedDragNotice = ref<{ entityId?: string; name: string }>();
let lockedDragTimer: number | undefined;
function clearLockedDragNotice() {
  lockedDragNotice.value = undefined;
  if (lockedDragTimer !== undefined) {
    window.clearTimeout(lockedDragTimer);
    lockedDragTimer = undefined;
  }
}
function handleCanvasReject(issue: string) {
  if (issue.startsWith("物品已锁定：")) {
    error.value = "";
    const name = issue.slice("物品已锁定：".length);
    const matched = selectedObjects.value.find(item => item.locked && item.name === name)
      ?? entities.value.find(item => item.locked && item.name === name);
    lockedDragNotice.value = { entityId: matched?.entityId, name };
    if (lockedDragTimer !== undefined) window.clearTimeout(lockedDragTimer);
    lockedDragTimer = window.setTimeout(() => { lockedDragNotice.value = undefined; lockedDragTimer = undefined; }, 5000);
    return;
  }
  clearLockedDragNotice();
  error.value = issue;
}
async function unlockEntityFromNotice(entityId: string) {
  clearLockedDragNotice();
  selectObject(entityId);
  await nextTick();
  await openShortcutBatch("unlock");
}
/*
 * 剪贴板只在当前工作台会话保留；切草稿时清空。
 * 本地快照只检查显示分类，真正粘贴内容由服务端按来源修订读取，
 * 不把本地几何作为可信命令上传，也不因来源修改或删除而替换快照。
 */
const clipboard = ref<ClipboardSnapshot>();
/**
 * 侧栏及专注偏好独立于业务编辑状态，伸缩时不清空表单与候选。
 */
const { resourcesVisible, inspectorVisible, focused, toggle: togglePanel } = useVenuePanels();
/**
 * 物品库可见时让数值放置留在来源旁。模板入口和折叠布局仍可通过右栏访问同一表单。
 */
const placementInLibrary = computed(() => resourcesVisible.value && showLibrary.value && !!room.value && !!event.value?.canEdit);


/**
 * 历史可读不代表可写；输入、候选和结果未知时保留原意图，禁止叠加恢复命令。
 */
const historyBlocked = computed(() => !event.value?.canEdit ? '当前活动只读，只能查看历史。'
  : lockedNavigation.value ? '请先完成或还原输入、处理候选及保存结果，再操作历史。' : '');
/**
 * 读取只拥有检查点元数据，恢复请求交还同一草稿命令出口。
 */
const historyTimeline = useVenueHistory({
  api: historyApi,
  scope: () => event.value && state.value ? {
    eventId: event.value.eventId, draftId: state.value.draftId, revision: state.value.revision,
  } : undefined,
  blocked: () => historyBlocked.value,
  restore: (direction, checkpoint, revision) => runHistoryTo(direction === 'UNDO', checkpoint, revision),
});
/**
 * 操作者显式加载最新确认态后重新读取列表；在途输入和未知命令由核心守卫阻止。
 */
async function refreshHistoryBaseline() {
  if (lockedNavigation.value) return;
  historyTimeline.close();
  await reloadForHistory();
  if (!error.value) historyTimeline.setVisible(true);
}


/**
 * 确认区替换表单时显式回焦，完成后回当前上下文。
 */
watch(candidate, async (next, previous) => {
  if (!next && !previous) return;
  await nextTick();
  if (next) {
    if (candidate.value !== next) return;
    candidateHeading.value?.focus({ preventScroll:'meeting' in next });
    if ('meeting' in next) await fitObjectCandidate(false);
  }
  else if (previous && "reconciliation" in previous) {
    showDifferences.value = false;
    if (!editMode.value) sourceButton.value?.ref?.focus();
  }
  else if (previous && "roomTemplate" in previous) {
    if (!templateView.value) workspaceHeading.value?.focus();
  }
  else if (previous && "meeting" in previous) {
    if (!editMode.value) focusMeetingTrigger();
  }
  else if (editMode.value === 'place' && placementInLibrary.value) {
    document.getElementById('venue-placement-x')?.focus({ preventScroll:true });
  }
  else if (!inspectorVisible.value) workspaceHeading.value?.focus({ preventScroll:true });
  else if (editMode.value) {
    const input = inspector.value?.querySelector<HTMLElement>(editMode.value === 'table'
      ? ".inline-table input:not([disabled])" : "input:not([disabled]), button:not([disabled])");
    (input ?? workspaceHeading.value)?.focus({ preventScroll:editMode.value !== 'table' });
  }
  else if (previous && "batch" in previous) batchFocus();
  else if (previous && "history" in previous) workspaceHeading.value?.focus();
  else if (selectedEntity.value) inspector.value?.querySelector<HTMLElement>(
    previous && "remove" in previous ? "[data-remove-object]" : ".object-title")?.focus();
  else workspaceHeading.value?.focus();
});
watch([busy, phase], async ([_working, current]) => {
  if (!floatingCandidate.value || current !== 'unknown') return;
  await nextTick();
  if (floatingCandidate.value) candidateHeading.value?.focus({ preventScroll:true });
});
/**
 * 确认区在两种视图间保持挂载。切回 2D 后重新测量浮层并核对原候选，
 * 避免下一帧的观察请求作用到另一个命令。
 */
async function fitObjectCandidate(announce = true) {
  const pending = candidate.value;
  if (!pending || !canFitCandidate.value || busy.value || phase.value !== 'ready') return;
  if (inspectorMode.value === '3d') sceneViewport.value?.show2d();
  await nextTick();
  if (candidate.value !== pending || busy.value || !candidatePanel.value) return;
  if (pixiCanvas.value?.fitCandidate(candidatePanel.value.getBoundingClientRect().top) && announce) {
    message.value = '已在 2D 适应候选范围，候选仍未确认。';
  }
}

/**
 * 客户端尚未读到回执时，确认修订仍是本地最后收到的事实。
 * 对在途和未知候选统一描述写入状态，避免误导操作者重复创建。
 */
/**
 * 常规在途保存超过 300ms 才展示轻量「保存中…」，避免拖拽/微调松手后底部浮层一闪而过与抢焦点。
 * 未知结果、冲突或错误仍立即展开完整浮条供查回与重试。
 */
const slowSaving = ref(false);
let slowSaveTimer: ReturnType<typeof setTimeout> | undefined;
watch([busy, candidate, phase, error], ([working, pending, current, err]) => {
  if (slowSaveTimer) {
    clearTimeout(slowSaveTimer);
    slowSaveTimer = undefined;
  }
  if (working && pending && current === 'ready' && !err) {
    slowSaveTimer = setTimeout(() => {
      if (busy.value && candidate.value && phase.value === 'ready' && !error.value) {
        slowSaving.value = true;
      }
    }, 300);
  } else {
    slowSaving.value = false;
  }
});
onBeforeUnmount(() => {
  if (slowSaveTimer) clearTimeout(slowSaveTimer);
});
const suppressSilentSaveOverlay = computed(
  () => busy.value && !!candidate.value && phase.value === 'ready' && !error.value,
);
const candidateWriteStatus = computed(() => {
  if (!candidate.value) return undefined;
  if (phase.value === 'unknown') return '保存结果待查回';
  if (busy.value && slowSaving.value) return '保存中…';
  return undefined;
});

/**
 * 连续放置提示与实际可用动作一致。先处理在途写入、旧修订和候选，
 * 再提示双视图往返或下一次画布落点。
 */
const placementPaused = computed(() => editMode.value === 'place' && inspectorMode.value === '3d'
  && !candidate.value && !busy.value && phase.value === 'ready');
const continuousPlacementGuidance = computed(() => {
  if (busy.value) return '等待服务端返回结果。';
  if (phase.value === 'unknown') return '先查回结果，或使用原命令重试。';
  if (phase.value === 'conflict') return '先加载最新修订，再核对当前输入。';
  if (candidate.value) return '先确认或取消当前候选，再继续放置。';
  if (inspectorMode.value === '3d') return '返回 2D 继续放置，或结束本次放置。';
});
/**
 * 底栏跟随观察状态，回执提示始终优先于暂停提示。回到 2D 后恢复会话原提示。
 */
const editorStatus = computed(() => candidateWriteStatus.value ?? (
  editMode.value === 'place' && inspectorMode.value === '3d' ? continuousPlacementGuidance.value : undefined
) ?? message.value);


const room = computed(() => state.value?.document.room);
const zones = computed(() => meetingZones(state.value?.document.features ?? []));
/**
 * 会议入口与场景摘要分行呈现，显式引用避免布局调整破坏关闭后的键盘回焦。
 */
const meetingButton = ref<InstanceType<typeof ElButton>>();
/**
 * 回到仍可见的会议入口，不依赖标题与按钮的DOM邻接关系。
 */
function focusMeetingTrigger() { meetingButton.value?.ref?.focus(); }

async function closeMeeting() {
  cancelEdit();
  await nextTick();
  focusMeetingTrigger();
}
async function closeTemplates() {
  templates.close();
  await nextTick();
  if (!templateView.value) focusEntryOrMenu(templateButton.value?.ref);
}
async function openTemplateSourcesFromLibrary() {
  templates.close();
  await nextTick();
  await startTemplateInstance();
}
async function closeInstance() {
  cancelEdit();
  await nextTick();
  focusEntryOrMenu(sourceButton.value?.ref);
}
async function closeDifferences() {
  showDifferences.value = false;
  await nextTick();
  differencesButton.value?.ref?.focus();
}
const creatingRoom = computed(() => editMode.value === "create" || editMode.value === "template-create");
watch(
  [workspaceTab, drafts, () => state.value?.draftId, () => seatingWorkspace.activePlan.value?.draftId],
  ([tab, draftList, openDraftId, planDraftId]) => {
    if (tab !== 'venue' && !openDraftId && !creatingRoom.value && !lockedNavigation.value && draftList.length > 0) {
      const target = draftList.find(item => item.draftId === planDraftId)?.draftId ?? draftList[0]?.draftId;
      if (target) void openDraft(target);
    }
  },
  { immediate: true },
);
const entities = computed(() => creatingRoom.value ? [] : state.value?.document.entities || []);
const draftSearch = ref('');

const filteredDrafts = computed(() => {
  const query = draftSearch.value.trim().toLocaleLowerCase();
  return query ? drafts.value.filter(item => item.roomName.toLocaleLowerCase().includes(query)) : drafts.value;
});
watch(() => event.value?.eventId, () => { draftSearch.value = ''; });
/**
 * 清单名称检索只属于当前草稿的阅读偏好，不能过滤确认事实或清除稳定选择。
 * 切草稿清空关键字，避免新草稿因旧筛选看似没有物品。
 */
const objectSearch = ref('');
const findSeat = ref(false);
const seatQuery = ref('');
const objectPanel = ref<InstanceType<typeof VenueObjectPanel>>();
const objectInput = ref<InstanceType<typeof ElInput>>();
/**
 * 分区检索按原型的占地相交规则。只读取当前确认文档，允许跨区对象同时匹配多个分区。
 * 中心点归属另用于分区摘要，筛选不改归属、显隐和已选身份。
 */
const objectZoneId = ref('');
const objectZones = computed(() => (state.value?.document.features ?? []).filter(feature => feature.kind === 'ZONE'));
const objectFootprints = computed(() => entities.value.map(entity => ({
  entityId: entity.entityId,
  bounds: footprintBounds(entity, entity.anchors, entity.x, entity.z, entity.rotationY),
})));
const objectZoneMatches = computed(() => new Map(objectZones.value.map(zone => {
  const bounds = featureBounds(zone);
  return [zone.featureId, new Set(objectFootprints.value.filter(item => intersects(bounds, item.bounds)).map(item => item.entityId))] as const;
})));
const objectZone = computed(() => objectZones.value.find(zone => zone.featureId === objectZoneId.value));
const zoneEntities = computed(() => {
  const zoneMatches = objectZoneMatches.value.get(objectZoneId.value);
  return zoneMatches ? entities.value.filter(entity => zoneMatches.has(entity.entityId)) : entities.value;
});
const listedEntities = computed(() => {
  const query = objectSearch.value.trim().toLocaleLowerCase();
  return zoneEntities.value.filter(entity => entity.name.toLocaleLowerCase().includes(query));
});
const filteredSelectionCount = computed(() => {
  const listedIds = new Set(listedEntities.value.map(entity => entity.entityId));
  return selectedIds.value.filter(id => !listedIds.has(id)).length;
});
watch(() => state.value?.draftId, () => { findSeat.value = false; seatQuery.value = ''; objectSearch.value = ''; objectZoneId.value = ''; });
watch(objectZones, zones => {
  if (objectZoneId.value && !zones.some(zone => zone.featureId === objectZoneId.value)) objectZoneId.value = '';
});
/**
 * 定位只改变 2D 视口和分区可见性。使用当前分区身份，保留对象选择以及左栏筛选。
 */
async function locateObjectZone() {
  if (!objectZone.value || !canSelectObject.value) return;
  const zone = objectZone.value;
  toggleFeatureLayer('ZONE', true);
  if (inspectorMode.value === '3d') sceneViewport.value?.show2d();
  await nextTick();
  if (canSelectObject.value && objectZone.value === zone) {
    const zb = featureBounds(zone);
    const padX = Math.max(1.2, (zb.maxX - zb.minX) * 0.12);
    const padZ = Math.max(1.2, (zb.maxZ - zb.minZ) * 0.12);
    pixiCanvas.value?.locateBounds({
      minX: zb.minX - padX,
      maxX: zb.maxX + padX,
      minZ: zb.minZ - padZ,
      maxZ: zb.maxZ + padZ,
    });
  }
}
/**
 * 统计从完整确认文档派生；候选、检索及图层隐藏不改变这些业务事实。
 */
const inventory = computed(() => inventoryCounts(entities.value, creatingRoom.value ? 0 : state.value?.document.features.length ?? 0));
const seatCount = computed(() => inventory.value.seats);
const selectedObjects = computed(() => entities.value.filter(entity => selectedIds.value.includes(entity.entityId)));
const selectedSeatedOccupancy = computed(() => {
  const proj = seatingWorkspace.projection.value;
  if (!proj || !selectedObjects.value.length) return { assignedCount: 0, lockedCount: 0 };
  const idSet = new Set(selectedObjects.value.map(o => o.entityId));
  let assignedCount = 0;
  let lockedCount = 0;
  for (const seat of proj.seats) {
    if (!idSet.has(seat.entityId)) continue;
    if (seat.person) assignedCount += 1;
    if (seat.locked) lockedCount += 1;
  }
  return { assignedCount, lockedCount };
});
const {
  centerSelectedHorizontally,
  mirrorSelectedHorizontally,
  selectSameKindEntities,
} = useVenueArrangeActions({
  selectedEntity,
  selectedObjects,
  entities,
  room,
  state,
  canEdit: () => !!event.value?.canEdit,
  canTransform: () => canTransform.value,
  message,
  error,
  selectMany,
  commitGesture,
  commitBatchGesture,
});
/**
 * 摘要只读已确认选择。主选沿用 2D 画布的最后加入顺序，
 * 批量命令另用会话冻结的目标，剪贴板快照不会被摘要混入当前选择。
 */
const primarySelection = computed(() => selectedObjects.value.find(entity => entity.entityId === selectedIds.value.at(-1)));

/**
 * 清单与画布共用稳定选择顺序。过滤或隐藏物品只改变可见性，
 * 已选身份和最后加入的主选仍由会话持有。
 */
function rowSelection(entityId: string) {
  if (!selectedIds.value.includes(entityId)) return undefined;
  return primarySelection.value?.entityId === entityId ? '主选' : '次选';
}
/**
 * 画布快捷条与右键入口共用已确认选择的锁定判定。
 */
const selectedProtection = computed(() => ({
  objects: selectedObjects.value.filter(entity => entity.locked).length,
  seats: selectedObjects.value.reduce((total, entity) => total + entity.anchors.filter(seat => seat.locked).length, 0),
}));
const selectedHasLocks = computed(() => selectedProtection.value.objects > 0);
const selectedAllLocked = computed(() => selectedObjects.value.length > 0 && selectedProtection.value.objects === selectedObjects.value.length);
const batchDeleteIssue = computed(() => selectedHasLocks.value || selectedProtection.value.seats > 0
  ? '选择中包含锁定物品或席位' : '');
/**
 * 尺寸取确认物品，与权限、属性草稿及当前投影无关。
 */
const selectedDimensions = computed(() => {
  const entity = selectedEntity.value;
  return entity ? `${entity.width} × ${entity.depth} × ${entity.height} 米` : undefined;
});
const selectedInventory = computed(() => inventoryCounts(selectedObjects.value, 0));

/**
 * 隐藏保留选择与计数。混选中任一物品隐藏时，必须先显式恢复分类才能编辑。
 */
const selectionHidden = computed(() => selectedObjects.value.some(entity => !entityDisplayed(entity, displayLayers.value)));
/**
 * 仅画布点选/框选与几何渲染消费可见集合；业务命令和报告仍用完整entities。
 */
const visibleEntities = computed(() => entities.value.filter(entity => entityDisplayed(entity, displayLayers.value)));
const batchFocus = () => inspector.value?.querySelector<HTMLElement>("[data-start-batch], [data-batch-heading]")?.focus();
const canEditRoom = computed(() => !!event.value?.canEdit && !!room.value &&
  room.value.source.kind !== "SURVEYED");
/**
 * 副本落点沿用预设指针投影，来源身份和修订另行冻结供服务命令校验。
 * 临时物品只用于绘制，真实物品与席位身份由批量复制服务生成。
 */
const pointerCopy = ref<{ entityId: string; draftId: string; revision: number; source: PlacementInput }>();
watch([() => state.value?.draftId, () => state.value?.revision, selectedId, selectionHidden, lockedNavigation],
  () => { pointerCopy.value = undefined; }, { flush:'sync' });
const canSelectObject = computed(() => !!state.value && !lockedNavigation.value && !pointerCopy.value);
/**
 * 可见性是编辑前的交互保护，服务端权限与锁定校验仍由既有命令负责。
 */
const canTransform = computed(() => canSelectObject.value && !!event.value?.canEdit && !selectionHidden.value);
// 3D只观察父层的确认态/候选。此处不建立第二套草稿，临时网格键不进入业务命令。
const sceneViewport = ref<InstanceType<typeof VenueSceneViewport>>();
const selectedSeatId = ref<string>();
const selectedSeat = computed(() => selectedEntity.value?.anchors.find(seat => seat.seatId === selectedSeatId.value));
watch(() => [state.value?.draftId, selectedId.value, selectedSeat.value?.seatId], () => {
  if (!selectedSeat.value) selectedSeatId.value = undefined;
});
/**
 * 2D 搭建画布统一由 SDK 0.14 `mountObjectEditor` (PixiJS) 驱动，旧 SVG 画布已彻底下线。
 */
const pixiSnap = ref(true);
const pixiCanvas = ref<InstanceType<typeof VenuePixiCanvas>>();
const pixiDocument = computed(() => {
  if (creatingRoom.value) {
    if (!roomCandidate.value) return undefined;
    return {
      schemaVersion: 2 as const,
      sceneId: 'new-room',
      coordinateSystem: 'Y_UP_METERS' as const,
      origin: 'NORTHWEST_FLOOR' as const,
      room: {
        roomId: 'new-room',
        name: roomCandidate.value.name,
        width: roomCandidate.value.width,
        depth: roomCandidate.value.depth,
        height: roomCandidate.value.height,
        source: roomCandidate.value.source,
      },
      entities: [],
      features: [],
    };
  }
  if (!state.value) return undefined;
  return {
    ...state.value.document,
    entities: instancePreview.value ? [] : visibleEntities.value,
    features: state.value.document.features.filter(item => featureLayers.value.includes(item.kind)),
  };
});
const pixiFrame = computed(() => {
  if (!pixiDocument.value) return undefined;
  return {
    document: pixiDocument.value,
    draftId: creatingRoom.value ? 'new-room' : state.value!.draftId,
    revision: creatingRoom.value ? 0 : state.value!.revision,
    selection: (creatingRoom.value || editMode.value === 'place' || !!placementCandidate.value) ? [] : selectedIds.value,
  };
});
const pixiPreviews = computed(() => {
  if (!pixiFrame.value) return [];
  const showSeatRing = !!(selectedSeat.value && selectedEntity.value && !selectionHidden.value && !lockedNavigation.value && !pointerCopy.value);
  return buildEditorPreviewShapes({
    floorId: pixiFrame.value.document.room.roomId,
    entities: visibleEntities.value,
    selectedEntity: selectedEntity.value,
    roomCandidate: roomCandidate.value,
    placement: placementCandidate.value,
    transform: transformCandidate.value,
    unpreviewedPose: unpreviewedPose.value,
    table: tableCandidate.value,
    removingId: deleting.value?.entityId,
    batch: batchCandidate.value,
    meeting: meetingCandidate.value,
    templateObjects: instancePreview.value?.objects ?? templateRoomCandidate.value?.objects,
    templateFeatures: templateRoomCandidate.value?.features,
    featurePreview: featurePreview.value,
    selectedSeat: showSeatRing && selectedEntity.value && selectedSeat.value
      ? { entity: selectedEntity.value, seat: selectedSeat.value, radius: SEAT_GLYPH_RADIUS + 0.06 }
      : undefined,
  });
});
const pixiMarkers = computed(() => {
  if (!pixiFrame.value || !state.value || creatingRoom.value || !spatialMarkers.value.length) return [];
  return buildEditorSpatialMarkers(spatialMarkers.value, pixiFrame.value.document.room.roomId, {
    stale: spatial.stale.value,
    locatedIssueId: locatedIssueId.value,
  });
});
const pixiActive = computed(() => workspaceTab.value === 'venue' && !!pixiFrame.value);
const pixiEditable = computed(() => pixiActive.value && !creatingRoom.value && canTransform.value
  && !toolbarModalOpen.value && !historyTimeline.visible.value && inspectorMode.value === '2d');
/**
 * 原有会话是唯一写入者。重新核对当前权限、可见集合和稳定身份，
 * 防止指针松手与切草稿、切图层或历史操作交叉时误写。
 */
async function commitPixi(intent: Parameters<typeof dispatchObjectEdit>[1]) {
  if (!pixiEditable.value) return;
  const visible = new Set(visibleEntities.value.map(item => item.entityId));
  if (intent.ids.some(id => !visible.has(id))) return;
  /**
   * 与 SVG 手势相同，按毫米保存位移，避免把屏幕换算的浮点尾数带进属性面板。
   * 旋转时不改变已确认的高精度中心。
   */
  const millimetres = (value: number) => Math.round(value * 1000) / 1000;
  const issue = await dispatchObjectEdit(draftSession, {
    ...intent, dx: millimetres(intent.dx), dz: millimetres(intent.dz),
  });
  if (issue) handleCanvasReject(issue);
}
const sceneView = computed(() => {
  const displayedRoom = roomCandidate.value ?? (creatingRoom.value ? undefined : room.value);
  return displayedRoom ? projectVenueView({
    draftId: creatingRoom.value ? 'new-room' : state.value?.draftId,
    room: displayedRoom, preview: !!candidate.value,
    entities: instancePreview.value ? [] : entities.value,
    features: creatingRoom.value ? [] : state.value?.document.features ?? [],
    /**
     * 只把已冻结候选交给3D。未预览表单和2D悬停没有资格增加三维候选计数。
     */
    selectedId: transformCandidate.value || tableCandidate.value ? selectedId.value : undefined, placement: placementCandidate.value, transform: transformCandidate.value,
    table: tableCandidate.value, removing: deleting.value?.entityId, batch: batchCandidate.value,
    meeting: meetingCandidate.value, templateObjects: instancePreview.value?.objects ?? templateRoomCandidate.value?.objects,
    templateFeatures: templateRoomCandidate.value?.features, featurePreview: featurePreview.value,
  }) : undefined;
});
/**
 * 3D接收过滤后的渲染对象但保留完整统计，不会据此修改确认几何或稳定身份。
 */
const displayedSceneView = computed(() => displayVenueView(sceneView.value, displayLayers.value));
const threeSelection = computed(() => ({ entityId: selectedId.value, entityIds: selectedIds.value,
  seatId: selectedSeatId.value, featureId: selectedFeatureId.value, enabled: canSelectObject.value }));
function selectVenueTarget(value: { entityId: string; seatId?: string } | { featureId: string }) {
  if (!canSelectObject.value) return;
  if ('featureId' in value) {
    if (!state.value?.document.features.some(feature => feature.featureId === value.featureId)) return;
    showSpaces.value = true; showLibrary.value = showObjects.value = false;
    selectedSeatId.value = undefined; features.select(value.featureId);
  } else {
    const entity = entities.value.find(item => item.entityId === value.entityId);
    if (!entity || (value.seatId && !entity.anchors.some(seat => seat.seatId === value.seatId))) return;
    features.select(); selectObject(value.entityId); selectedSeatId.value = value.seatId;
  }
}

/**
 * 查席复用三维点选的身份校验和属性栏。只有显式定位才切回平面并显示桌组，
 * 不允许旧检索结果覆盖新选择或中断属性输入。
 */
async function locateVenueSeat(entityId:string, seatId:string) {
  if (!canSelectObject.value || !zoneEntities.value.some(entity =>
    entity.entityId === entityId && entity.anchors.some(seat => seat.seatId === seatId))) return;
  const fromInput = objectInput.value?.input === document.activeElement;
  selectVenueTarget({entityId,seatId});
  if (inspectorMode.value === '3d') sceneViewport.value?.show2d();
  if (selectionHidden.value) await revealSelection();
  else {
    await nextTick();
    if (canSelectObject.value && selectedSeat.value?.seatId === seatId) pixiCanvas.value?.locateSelection();
  }
  if (fromInput && findSeat.value && selectedSeat.value?.seatId === seatId) objectInput.value?.focus();
}

function toggleSeatFinder() {
  findSeat.value = !findSeat.value;
  nextTick(() => objectInput.value?.focus());
}

async function connect() {
  await signIn(account.value, password.value);
  if (signedIn.value) password.value = "";
}

async function selectLibrary() {
  await openLibrary();
  if (presets.value.length) { showLibrary.value = true; showObjects.value = showSpaces.value = false; }
}

/**
 * 既有空间列表转发到同一七类显示入口，不维护独立分类状态。
 */
function toggleFeatureLayer(kind: FeatureKind, visible: boolean) {
  changeLayer(kind, visible);
}
/**
 * 候选/放置期间固定分类，避免确认时看不见来源或新物品；观察偏好仍可修改。
 */
function changeLayer(kind: VenueLayer, visible: boolean) {
  if (lockedNavigation.value) return;
  displayLayers.value = { ...displayLayers.value, [kind]: visible };
}
/**
 * 用户显式恢复所有被选分类，随后由原有定位工具定位；不清空稳定选择。
 */
async function revealSelection() {
  for (const entity of selectedObjects.value) changeLayer(entityDisplayLayer(entity), true);
  await nextTick();
  pixiCanvas.value?.locateSelection();
}
/**
 * 折叠状态通过既有面板控制恢复属性，等待真实 DOM 可见后回焦。
 * 只读、锁定和隐藏物品的标题也可聚焦，不尝试进入编辑态。
 */
async function inspectSelection() {
  if (!inspectorVisible.value) togglePanel('inspector');
  await nextTick();
  inspector.value?.querySelector<HTMLElement>('.object-title')?.focus();
}

/**
 * 批量快捷动作沿用稳定选择及服务预览。旋转与锁定校验通过后直存，删除等待确认，其他动作展开参数区。
 * 所有候选均由现有批量命令确认；折叠不丢输入或候选。
 */
async function openShortcutBatch(
  mode: 'array' | 'move' | 'align' | 'delete' | 'numbering' | 'lock' | 'unlock',
  rotation?: number,
) {
  if (!canTransform.value) return;
  if (mode === 'lock') {
    if (selectedAllLocked.value) return;
  } else if (mode === 'unlock') {
    if (!selectedHasLocks.value) return;
  } else if (selectedHasLocks.value) {
    return;
  }
  startBatch(mode);
  if (editMode.value !== 'batch' || !batchForm.value) return;
  if (rotation !== undefined) batchForm.value = { ...batchForm.value, yawDegrees:rotation };
  if (rotation !== undefined || mode === 'lock' || mode === 'unlock') {
    await previewBatch();
    if (candidate.value) await submit();
    return;
  }
  if (mode === 'delete') {
    await previewBatch();
    return;
  }
  if (!inspectorVisible.value) togglePanel('inspector');
  await nextTick();
  inspector.value?.querySelector<HTMLElement>('[data-batch-heading]')?.focus();
}

const placingFeature = ref<SpaceFeaturePreset>();

async function selectFeaturePreset(preset: SpaceFeaturePreset) {
  if (inspectorMode.value === "3d" || busy.value || candidate.value || phase.value !== "ready") return;
  if (editMode.value && editMode.value !== "feature") cancelEdit();
  pointerCopy.value = undefined;
  selectObject();
  features.select();
  setSpaceCanvasLocked(false);
  placingFeature.value = preset;
  featureLayers.value = [...new Set([...featureLayers.value, preset.kind])];
  message.value = `在 2D 画布单击放置「${preset.label}」（${preset.width}×${preset.depth} 米），按 Esc 取消。`;
}

async function placeFeatureAtCanvas(x: number, z: number) {
  const preset = placingFeature.value;
  if (!preset || !event.value?.canEdit) return;
  placingFeature.value = undefined;
  features.start(true);
  if (editMode.value !== "feature") return;
  featureForm.value = buildFeatureFormFromPreset(preset, state.value?.document.features ?? [], x, z);
  featureLayers.value = [...new Set([...featureLayers.value, preset.kind])];
  await features.compare(false);
  if (candidate.value) await submit();
}

async function commitFeatureMove(featureId: string, x: number, z: number) {
  const target = state.value?.document.features.find(item => item.featureId === featureId);
  if (!target || !event.value?.canEdit || lockedNavigation.value || spaceCanvasLocked.value || lockedFeatureIds.value.includes(featureId)) return;
  features.select(featureId);
  features.start(false);
  if (editMode.value !== "feature") return;
  featureForm.value = { ...buildFeatureFormFromFeature(target), x, z };
  await features.compare(false);
  if (candidate.value) await submit();
}

async function startFeature(creating: boolean) {
  placingFeature.value = undefined;
  featureDrawActive.value = false;
  if (!creating && (selectedFeatureHidden.value || selectedFeatureLocked.value)) return;
  if (creating) setSpaceCanvasLocked(false);
  features.start(creating);
  if (editMode.value !== "feature") return;
  featureLayers.value = [...new Set([...featureLayers.value, featureForm.value.kind])];
  await nextTick();
  inspector.value?.querySelector("input")?.focus();
}
function previewFeature() {
  featureLayers.value = [...new Set([...featureLayers.value, featureForm.value.kind])];
  return preview();
}

/**
 * 基于当前多选物品的占地外接框一键发起新建 ZONE 空间分区，
 * 自动填充中心坐标、宽深与来源说明，仍走正式预览与修订确认链路。
 */
async function createZoneFromSelection() {
  const targets = selectedObjects.value;
  if (!targets.length || !event.value?.canEdit) return;
  const rect = selectionZoneRect(targets, room.value);
  if (!rect) return;
  const existing = state.value?.document.features ?? [];
  const existingNames = new Set(existing.map(item => item.name));
  let seq = existing.filter(item => item.kind === "ZONE").length + 1;
  let name = `分区 ${seq}`;
  while (existingNames.has(name)) {
    seq += 1;
    name = `分区 ${seq}`;
  }
  await startFeature(true);
  if (editMode.value !== "feature") return;
  featureLayers.value = [...new Set([...featureLayers.value, "ZONE" as const])];
  featureForm.value = {
    ...featureForm.value,
    kind: "ZONE",
    name,
    x: rect.x,
    z: rect.z,
    width: rect.width,
    depth: rect.depth,
    sourceDetail: `由已选 ${targets.length} 件物品外接框生成（待现场核验）`,
  };
  message.value = `已按所选 ${targets.length} 件物品生成分区范围（${rect.width} × ${rect.depth} 米），确认信息后点击「创建并保存」。`;
}

/**
 * 从物品库进入放置，先显示该分类再复用原有表单及焦点旅程。
 * 3D 观察期间保留暂停输入，返回 2D 后才允许替换预设。
 */
async function selectPreset(preset: ObjectPreset) {
  if (inspectorMode.value === '3d') return;
  placingFeature.value = undefined;
  placingCustomPreset.value = undefined;
  /*
   * 放置前显示目标分类，之后候选期间冻结显隐，避免生成不可见候选。
   */
  changeLayer(preset.slots.length ? 'tables' : 'equipment', true);
  startPlacement(preset);
  await nextTick();
  const xInput = document.getElementById("venue-placement-x");
  if (xInput && xInput.offsetParent !== null) xInput.focus();
}

const customPresets = ref<CustomObjectPreset[]>(loadCustomPresets());
const placingCustomPreset = ref<CustomObjectPreset>();

async function selectCustomPreset(custom: CustomObjectPreset) {
  if (inspectorMode.value === "3d") return;
  const base = presets.value.find(item => item.templateVersionId === custom.baseTemplateVersionId)
    ?? presets.value.find(item => item.kind === custom.kind);
  if (!base) {
    error.value = `未找到「${custom.name}」对应的基础模板，无法放置。`;
    return;
  }
  await selectPreset(base);
  placingCustomPreset.value = custom;
  message.value = `在 2D 画布单击放置常用物品「${custom.name}」（${custom.width}×${custom.depth} 米）。`;
}

function saveSelectedAsCustomPreset() {
  const target = selectedEntity.value;
  if (!target) return;
  const created = buildCustomPresetFromEntity(target, customPresets.value);
  const next = [created, ...customPresets.value];
  customPresets.value = next;
  persistCustomPresets(next);
  message.value = `已将「${created.name}」存为常用物品，可在左侧物品库「常用」分类直接放置。`;
}

function removeCustomPresetItem(id: string) {
  if (placingCustomPreset.value?.id === id) placingCustomPreset.value = undefined;
  const next = customPresets.value.filter(item => item.id !== id);
  customPresets.value = next;
  persistCustomPresets(next);
}

function escapeEditor() {
  if (pixiActive.value && pixiMeasure.value) { pixiMeasure.value = false; return; }
  if (pixiActive.value && featureDrawActive.value) { featureDrawActive.value = false; return; }
  if (placingFeature.value) { placingFeature.value = undefined; message.value = ""; return; }
  if (pointerCopy.value) { cancelPointerCopy(); return; }
  if (focused.value) { focused.value = false; return; }
  if (phase.value === "unknown") return;
  if (candidate.value) cancelPreview();
  else if (editMode.value === "meeting" || editMode.value === "template-instance") return; // 弹窗自行处理 Escape 及焦点。
  else if (editMode.value && !["create", "configure"].includes(editMode.value)) cancelEdit();
  else selectObject();
}

/**
 * 取消只清除未提交的落点会话。按钮关闭后将焦点放回画布，保留来源选择。
 */
const productRoot = ref<HTMLElement>();
/**
 * 候选浮条取消后按钮卸载，把焦点留在数值放置区或工作台根容器，保证按 Esc 可继续结束放置。
 */
function handleCancelPreview() {
  cancelPreview();
  nextTick(() => {
    if (editMode.value === 'place') {
      const target = document.querySelector<HTMLElement>('.numeric-placement input:not([disabled]), .numeric-placement button:not([disabled])')
        ?? productRoot.value;
      target?.focus({ preventScroll: true });
    } else {
      productRoot.value?.focus({ preventScroll: true });
    }
  });
}
function cancelPointerCopy() {
  pointerCopy.value = undefined;
  error.value = '';
  message.value = '已取消放置副本。';
  pixiCanvas.value?.focusPlacement();
}

/**
 * 复制只读取当前确认实体。锁定或隐藏来源无入口；界面切换或修订变化清除旧手势。
 */
async function startPointerCopy() {
  const entity = selectedEntity.value;
  const draft = state.value;
  if (!entity || !draft || entity.locked || !canTransform.value || inspectorMode.value !== '2d'
      || phase.value !== 'ready') return;
  if (entities.value.length >= VENUE_MAX_OBJECTS) { error.value = `此草稿已达到 ${VENUE_MAX_OBJECTS} 件物品。`; return; }
  error.value = '';
  const { entityId, x, z, rotationY, templateVersionId, kind, name, width, depth, height, anchors } = entity;
  pointerCopy.value = { entityId, draftId:draft.draftId, revision:draft.revision,
    source:{ x, z, rotationY, preset:{ templateVersionId, kind, name, width, depth, height, slots:anchors } } };
  message.value = '移动指针选择副本落点，单击创建，Esc 取消。';
  await nextTick();
  pixiCanvas.value?.focusPlacement();
}

/**
 * 工作台快捷键不接管文本输入或候选；隐藏所选与隐藏剪贴板来源都必须先恢复显示。
 */
function workspaceKey(event: KeyboardEvent) {
  if (workspaceTab.value !== 'venue' || event.isComposing) return;
  const command = resolveEditorShortcut(event);
  if (toolbarModalOpen.value || reportView.value || event.defaultPrevented || event.repeat || event.altKey ||
      (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable], [role=combobox]"))) return;
  if (command === "delete" && canTransform.value && selectedIds.value.length > 1 && !batchDeleteIssue.value) {
    event.preventDefault();
    startBatch("delete");
  } else if (command === "delete" && canTransform.value && selectedEntity.value && !deleteIssue.value) {
    event.preventDefault();
    previewDelete();
  } else if (
    !event.metaKey && !event.ctrlKey
    && (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "ArrowLeft" || event.key === "ArrowRight")
    && inspectorMode.value === "2d"
    && !editMode.value && !candidate.value && !busy.value && phase.value === "ready"
    && canTransform.value && state.value && selectedObjects.value.length > 0
  ) {
    event.preventDefault();
    if (selectedHasLocks.value) {
      error.value = "所选物品包含已锁定对象，无法方向键微调。";
      return;
    }
    if (selectionHidden.value) {
      error.value = "所选分类已隐藏，请先显示后再微调。";
      return;
    }
    const step = event.shiftKey ? 1 : 0.1;
    const draft = state.value;
    const { dx, dz, ghosts } = projectNudge(selectedObjects.value, event.key, step, 1);
    error.value = "";
    if (ghosts.length === 1) {
      void commitGesture(ghosts[0].entity.entityId, draft.revision, ghosts[0].pose);
    } else {
      void commitBatchGesture(
        { draftId: draft.draftId, revision: draft.revision },
        selectedIds.value,
        dx,
        dz,
        0,
      );
    }
  } else if (command === "selectAll" && !lockedNavigation.value && room.value && !creatingRoom.value && !candidate.value && entities.value.length) {
    const visibleIds = entities.value.filter(entity => entityDisplayed(entity, displayLayers.value)).map(entity => entity.entityId);
    if (!visibleIds.length) return;
    event.preventDefault();
    selectMany(visibleIds);
    message.value = `已全选当前可见 ${visibleIds.length} 件物品。`;
  } else if ((event.metaKey || event.ctrlKey) && !lockedNavigation.value && canTransform.value) {
    const key = event.key.toLowerCase();
    if (["c", "x", "d"].includes(key) && selectedObjects.value.length && state.value) {
      event.preventDefault();
      if (key === "x" && selectedObjects.value.some(entity => entity.locked)) {
        error.value = "选择中包含锁定物品，不能剪切；原剪贴板保持不变。";
        return;
      }
      /*
       * 复制允许跳过锁定物品；剪切整次拒绝锁定来源，不改变旧剪贴板。
       * 席位锁定只阻止删除，仍先保留快照，再明确报告删除未发生。
       */
      const snapshot = captureClipboard(state.value.draftId, state.value.revision, selectedObjects.value);
      if (!snapshot.sources.length) {
        error.value = "所选物品均已锁定，没有可复制内容；原剪贴板保持不变。";
        return;
      }
      const skipped = selectedObjects.value.length - snapshot.sources.length;
      error.value = "";
      if (key === "d") {
        if (selectedObjects.value.length === 1 && inspectorMode.value === '2d') {
          void startPointerCopy();
          return;
        }
        startBatch("copy", snapshot.sources.map(entity => entity.entityId), snapshot.revision);
        if (batchForm.value) batchForm.value = { ...batchForm.value, ...clipboardOffset(snapshot) };
        if (skipped) message.value = `准备复制 ${snapshot.sources.length} 件物品，已跳过 ${skipped} 件锁定物品。`;
      } else {
        clipboard.value = snapshot;
        message.value = `已复制 ${snapshot.sources.length} 件物品，粘贴后可预览位置。${skipped ? `已跳过 ${skipped} 件锁定物品。` : ''}`;
        if (key === "x") {
          if (selectedObjects.value.length === 1 && deleteIssue.value) {
            error.value = `已保留复制快照，但未删除来源：${deleteIssue.value}`;
          } else if (selectedObjects.value.length === 1) previewDelete();
          else startBatch("delete");
        }
      }
      return;
    }
    if (key === "v" && clipboard.value && state.value?.draftId === clipboard.value.draftId) {
      event.preventDefault();
      const snapshot = clipboard.value;
      if (snapshot.sources.some(entity => !entityDisplayed(entity, displayLayers.value))) {
        error.value = "\u590d\u5236\u6765\u6e90\u5206\u7c7b\u5df2\u9690\u85cf\uff0c\u8bf7\u5148\u663e\u793a\u6765\u6e90\u5206\u7c7b\u518d\u7c98\u8d34\u3002";
      } else {
        startBatch("copy", snapshot.sources.map(entity => entity.entityId), snapshot.revision);
        if (batchForm.value) batchForm.value = { ...batchForm.value, ...clipboardOffset(snapshot, pixiCanvas.value?.clipboardAnchor()) };
      }
      return;
    }
    if (command !== "undo" && command !== "redo") return;
    const undo = command === "undo";
    if (!state.value?.history?.[undo ? "undo" : "redo"]) return;
    event.preventDefault();
    void runHistory(undo);
  }
}

/**
 * 单选表单先投影确认值。仅首次实际输入进入现有变换会话，保持未修改时的画布手势和导航。
 * 后续输入（包括暂时非法的值）留在同一会话，继续使用既有修订校验、预览和恢复。
 */
const inspectorMode = ref<'2d' | '3d'>('2d');
/**
 * 观察入口只切换视图。返回位姿会话时优先定位错误字段，其次定位已改字段。
 * 候选与只读场景沿用对应标题回焦，席位配置继续使用其首个字段。
 */
async function returnToObjectEditor() {
  sceneViewport.value?.show2d();
  await nextTick();
  const panel = inspector.value;
  const pose = transformForm.value;
  const confirmed = selectedEntity.value;
  if (!candidate.value && editMode.value === 'transform' && panel && pose && confirmed) {
    const editedFields = [
      { id: 'venue-object-name', changed: pose.name !== confirmed.name },
      { id: 'venue-object-x', changed: pose.x !== confirmed.x },
      { id: 'venue-object-z', changed: pose.z !== confirmed.z },
      { id: 'venue-object-yaw', changed: pose.rotationY !== confirmed.rotationY },
    ];
    const edited = editedFields.find(field => field.changed);
    const invalid = panel.querySelector<HTMLInputElement>('input[aria-invalid="true"]:not([disabled])');
    const changed = edited && panel.querySelector<HTMLInputElement>(`input#${edited.id}:not([disabled])`);
    const input = invalid || changed;
    if (input) {
      revealTransformInput(panel, input);
      return;
    }
  }
  const target = (floatingCandidate.value ? candidateHeading.value : undefined)
    ?? inspector.value?.querySelector<HTMLElement>(editMode.value === 'table'
      ? '.inline-table input:not([disabled])' : 'input:not([disabled])')
    ?? inspector.value?.querySelector<HTMLElement>('.object-title')
    ?? workspaceHeading.value;
  target?.focus({ preventScroll:editMode.value !== 'table' || !!floatingCandidate.value });
}
/**
 * 数值放置由会话持有。返回平面后定位实际挂载的 X 输入，
 * 无论资源栏展开还是折叠都使用同一字段。
 */
async function resumeNumericPlacement() {
  sceneViewport.value?.show2d();
  await nextTick();
  if (placementInLibrary.value || inspectorVisible.value) {
    document.getElementById('venue-placement-x')?.focus();
  } else {
    pixiCanvas.value?.focusPlacement();
  }
}
/**
 * 结束暂停会话后画布操作条卸载。保留当前视图用于观察，回焦始终可见的视图入口。
 */
async function finishPausedPlacement() {
  if (!placementPaused.value) return;
  cancelEdit();
  await nextTick();
  if (inspectorMode.value === '3d' && !editMode.value) sceneViewport.value?.focusThreeTool();
}
/**
 * 多选默认表单从确认选择派生。首个变更才建立批量会话，
 * 使初始属性可见与画布框选、拖动和快捷键并存。布局锁定时保留选择摘要，
 * 参数区只在显式进入复制时出现，复制沿用服务端候选与修订检查。
 */
const initialBatchInput = newBatchForm();
/**
 * 不同模式复用命令字段但业务含义不同。按本轮选择隔离表单，
 * 取消预览后保留各自输入，重新开始批量操作时清空。
 */
const modeInputs = new Map<BatchForm["mode"], BatchForm>();
watch(batchTargets, () => modeInputs.clear(), {flush:'sync'});
const batchInspectorInput = computed<BatchForm | undefined>({
  get() {
    if (editMode.value === 'batch') return batchForm.value;
    if (inspectorMode.value === '2d' && selectedObjects.value.length > 1 && canTransform.value && !selectedHasLocks.value) return initialBatchInput;
  },
  set(input) {
    if (!input || busy.value || candidate.value || phase.value !== 'ready') return;
    if (editMode.value !== 'batch') {
      if (!canTransform.value || selectedHasLocks.value || inspectorMode.value !== '2d' || selectedObjects.value.length < 2) return;
      if (input.mode === initialBatchInput.mode && input.dx === initialBatchInput.dx && input.dz === initialBatchInput.dz
          && input.yawDegrees === initialBatchInput.yawDegrees) return;
      startBatch(input.mode);
    }
    if (editMode.value !== 'batch') return;
    const previous = batchForm.value;
    if (previous && input.mode !== previous.mode) {
      modeInputs.set(previous.mode,previous);
      batchForm.value = modeInputs.get(input.mode) ?? newBatchForm(input.mode);
    } else batchForm.value = input;
  },
});
/**
 * 仅在冻结目标与当前多选一致时沿用选择摘要。剪贴板快照可能引用旧修订，
 * 不能用当前物品与席位统计解释历史复制来源。
 */
const showBatchSelection = computed(() => selectedObjects.value.length > 1 &&
  (editMode.value !== 'batch' || (batchSourceRevision.value === undefined &&
    batchTargets.value.length === selectedObjects.value.length &&
    selectedObjects.value.every(entity => batchTargets.value.includes(entity.entityId)))));
/**
 * 默认多选属性上的排列按钮直接生成候选；已有编辑会话时保留当前输入。
 * 目标 ID、修订与失败恢复沿用批量命令，候选仍需显式保存。
 */
async function previewArrangement(
  direction: { mode: "align"; edge: BatchForm["edge"] } | { mode: "distribute"; axis: BatchForm["axis"] },
) {
  if (editMode.value || !canTransform.value || selectedHasLocks.value || inspectorMode.value !== '2d'
    || selectedObjects.value.length < (direction.mode === 'align' ? 2 : 3)) return;
  startBatch(direction.mode);
  if (!batchForm.value) return;
  batchForm.value = { ...batchForm.value, ...direction };
  await savePreviewDirectly();
  if (!candidate.value && editMode.value === 'batch' && phase.value === 'ready') {
    cancelEdit();
  }
}
/**
 * 字段错误只在无候选的 2D 编辑态浮现，服务拒绝仍沿用现有恢复入口。
 */
const visibleTransformProblem = computed(() => !candidate.value && !error.value && inspectorMode.value === '2d'
  && phase.value === 'ready' && transformInputProblem.value?.fields.length ? transformInputProblem.value : undefined);

/**
 * 未预览输入仍可观察定位；在途、冲突及候选由对应界面接管快捷条。
 */
const showProtectedSelection = computed(() => editMode.value === 'transform'
  && !busy.value && !candidate.value && phase.value === 'ready');

/**
 * 合法但尚未预览的位姿仅供 2D 绘制。沿用预览校验，非法输入、服务恢复和冻结候选均不生成轮廓，
 * 名称变化也不叠加相同的几何。3D 继续消费确认事实及显式候选。
 */
const unpreviewedPose = computed(() => {
  const input = transformForm.value;
  const confirmed = selectedEntity.value;
  if (inspectorMode.value !== '2d' || editMode.value !== 'transform' || !canPreview.value
    || candidate.value || error.value || !input || !confirmed || selectionHidden.value) return undefined;
  if (input.x === confirmed.x && input.z === confirmed.z && input.rotationY === confirmed.rotationY) return undefined;
  return input;
});

/**
 * 从画布错误条恢复属性栏，然后定位实际无效字段。
 */
async function focusInvalidTransform() {
  if (!inspectorVisible.value) togglePanel('inspector');
  await nextTick();
  const panel = inspector.value;
  const input = panel?.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
  if (panel && input) revealTransformInput(panel, input);
}

/**
 * 只滚动属性栏。将当前字段放在栏内上方，给后续输入和预览留出空间。
 * 短视口优先保证字段和焦点可见，避免滚动页面改变画布位置。
 */
function revealTransformInput(panel: HTMLElement, input: HTMLInputElement) {
  const field = input.closest('.el-input') ?? input;
  const preview = input.closest('form')?.querySelector('.preview-action');
  const panelTop = panel.getBoundingClientRect().top + panel.clientTop;
  const fieldTop = field.getBoundingClientRect().top;
  const actionBottom = (preview ?? field).getBoundingClientRect().bottom;
  const revealAction = actionBottom - panelTop - panel.clientHeight + 12;
  const revealContext = fieldTop - panelTop - panel.clientHeight / 5;
  panel.scrollTop += Math.min(fieldTop - panelTop - 12, Math.max(revealContext, revealAction));
  input.focus({ preventScroll:true });
}

/**
 * 无效输入没有可定位的候选边界。定位同一稳定选择的确认轮廓，
 * 因此既能看到问题来源，也保留当前字段和修订供继续修改。
 */
function locateInvalidTransform() {
  if (!visibleTransformProblem.value || !selectedEntity.value || selectionHidden.value) return;
  pixiCanvas.value?.locateSelection();
}

/**
 * 还原后状态按钮会停用，焦点回到当前物品标题以保留键盘上下文。
 */
async function restoreObjectInput() {
  cancelEdit();
  await nextTick();
  inspector.value?.querySelector<HTMLElement>('.object-title')?.focus({ preventScroll:true });
}

const canEditSelectedPose = computed(() => inspectorMode.value === '2d' && canTransform.value
  && !!selectedEntity.value && !selectedEntity.value.locked);
const inspectorPose = computed<ObjectPose | undefined>({
  get() {
    if (editMode.value === 'transform') return transformForm.value;
    if ((!canEditSelectedPose.value && editMode.value !== 'table') || !selectedEntity.value) return undefined;
    const { name, x, z, rotationY } = selectedEntity.value;
    return { name, x, z, rotationY };
  },
  set(input) {
    if (!input || inspectorMode.value !== '2d') return;
    const confirmed = selectedEntity.value;
    if (confirmed && input.name === confirmed.name
        && Math.abs(input.x - confirmed.x) < 1e-6
        && Math.abs(input.z - confirmed.z) < 1e-6
        && Math.abs(input.rotationY - confirmed.rotationY) < 1e-6) {
      if (editMode.value === 'transform' && !busy.value && !candidate.value && phase.value === 'ready') {
        cancelEdit();
      }
      return;
    }
    if (canEditSelectedPose.value && confirmed) {
      startTransform();
    }
    if (editMode.value === 'transform' && !busy.value && !candidate.value && phase.value === 'ready') {
      transformForm.value = input;
    }
  },
});
/**
 * 手柄键盘步进复用同一变换命令，等待保存与父层焦点恢复完成后再回到手柄。
 * 冻结草稿/单选身份，异步返回后若已换上下文则不移动新页面焦点。
 */
async function rotateFromHandle(degrees: number) {
  /*
   * 只保留本次动作需要的上下文，不构造新的实体或席位身份。
   */
  const entity = selectedEntity.value, draft = state.value;
  if (!canTransform.value || !entity || !draft || entity.locked) return;
  await commitGesture(entity.entityId, draft.revision, { name: entity.name, x: entity.x, z: entity.z,
    rotationY: stepYaw(entity.rotationY, degrees) });
  await nextTick();
  if (state.value?.draftId === draft.draftId && selectedId.value === entity.entityId) pixiCanvas.value?.focusRotationHandle();
}

/**
 * 从确认物品投影桌型字段。只有实际编辑才开启既有席位配置会话，
 * 让展开属性与画布选择、拖动并存，并由该会话负责修订及失败恢复。
 * 位姿输入期间保留确认桌型供核对，冻结输入以保护已经开启的位姿会话。
 */
const inspectorTable = computed({
  get() {
    if (inspectorMode.value !== '2d') return undefined;
    if (editMode.value === 'table') return tableForm.value;
    const entity = selectedEntity.value;
    if ((canEditSelectedPose.value || editMode.value === 'transform') && entity && canConfigureTable(entity)) return tableInputs(entity);
  },
  set(input) {
    if (!input || inspectorMode.value !== '2d' || editMode.value === 'transform' || busy.value || candidate.value || phase.value !== 'ready') return;
    if (editMode.value !== 'table') {
      const confirmed = inspectorTable.value;
      if (!confirmed || Object.keys(confirmed).every(key => {
        const field = key as keyof typeof confirmed;
        return confirmed[field] === input[field];
      })) return;
      startTable();
    }
    if (editMode.value === 'table') tableForm.value = input;
  },
});

/**
 * 空间要素选中即编辑：未进入编辑态时从已确认要素投影表单，
 * 首次改动自动开启 feature 更新会话，避免先点击「编辑空间要素」才能修改。
 */
const inspectorFeature = computed({
  get() {
    if (editMode.value === 'feature' && featureMode.value !== 'delete') return featureForm.value;
    if (selectedFeature.value) return buildFeatureFormFromFeature(selectedFeature.value);
    return undefined;
  },
  set(input) {
    if (!input || busy.value || candidate.value || phase.value !== 'ready') return;
    if (editMode.value !== 'feature') {
      if (!selectedFeature.value || selectedFeatureHidden.value || selectedFeatureLocked.value || !event.value?.canEdit) return;
      features.beginUpdateWith(input);
      return;
    }
    featureForm.value = input;
  },
});

async function submitInspectorFeature() {
  if (busy.value || candidate.value || phase.value !== 'ready' || !event.value?.canEdit) return;
  if (editMode.value !== 'feature') {
    if (!selectedFeature.value || selectedFeatureHidden.value || selectedFeatureLocked.value) return;
    features.beginUpdateWith(buildFeatureFormFromFeature(selectedFeature.value));
    await nextTick();
  }
  await saveFeatureDirectly();
}

/**
 * 位置候选只改位姿，桌型从确认物品投影。席位候选则冻结本次配置输入，
 * 由底部确认条展示增减影响；右栏字段在确认、失败或查回期间始终只读。
 */
const frozenCandidateTable = computed(() => {
  if (inspectorMode.value !== '2d') return undefined;
  if (tableCandidate.value) return tableForm.value;
  const entity = selectedEntity.value;
  if (transformCandidate.value && entity && canConfigureTable(entity)) return tableInputs(entity);
});

/**
 * 画布单击沿统一命令保存；成功的连续模式留在画布，未知结果仍回到恢复入口。
 */
async function canvasPlacement(base: GestureBase, x: number, z: number) {
  const clampToRoom = (px: number, pz: number, w: number, d: number) => {
    const r = room.value;
    if (!r) return { x: px, z: pz };
    const hw = Math.min(w / 2, r.width / 2);
    const hd = Math.min(d / 2, r.depth / 2);
    const padX = hw + 0.05 < r.width / 2 ? 0.05 : 0;
    const padZ = hd + 0.05 < r.depth / 2 ? 0.05 : 0;
    return {
      x: Math.round(Math.max(hw + padX, Math.min(px, r.width - hw - padX)) * 100) / 100,
      z: Math.round(Math.max(hd + padZ, Math.min(pz, r.depth - hd - padZ)) * 100) / 100,
    };
  };
  const copy = pointerCopy.value;
  if (copy) {
    if (base.draftId !== copy.draftId || base.revision !== copy.revision
        || copy.entityId !== selectedId.value || selectionHidden.value || inspectorMode.value !== '2d') return;
    const clamped = clampToRoom(x, z, copy.source.preset.width, copy.source.preset.depth);
    pointerCopy.value = undefined;
    await commitBatchGesture({ ...base, copy:true }, [copy.entityId], clamped.x - copy.source.x, clamped.z - copy.source.z);
    return;
  }
  const activePreset = placement.value?.preset;
  const clamped = activePreset ? clampToRoom(x, z, activePreset.width, activePreset.depth) : { x, z };
  const custom = placingCustomPreset.value;
  const beforeIds = new Set(entities.value.map(item => item.entityId));
  await placeOnCanvas(base, clamped.x, clamped.z);
  await nextTick();
  const placed = entities.value.find(item => !beforeIds.has(item.entityId));
  if (placed && !error.value && phase.value === "ready" && !continuousPlacement.value) {
    selectObject(placed.entityId);
  }
  if (custom && placed && !error.value && phase.value === "ready") {
    if (!continuousPlacement.value) placingCustomPreset.value = undefined;
    selectObject(placed.entityId);
    await nextTick();
    const matchesBase = placed.width === custom.width && placed.depth === custom.depth
      && placed.anchors.length === custom.seatsA + custom.seatsB
      && (placed.numbering?.prefix ?? "") === custom.numberPrefix
      && (placed.numbering?.start ?? 1) === custom.numberStart;
    if (!matchesBase && canConfigureTable(placed)) {
      startTable();
      tableForm.value = {
        width: custom.width,
        depth: custom.depth,
        seatsA: custom.seatsA,
        seatsB: custom.seatsB,
        numberPrefix: custom.numberPrefix,
        numberStart: custom.numberStart,
      };
      await nextTick();
      if (editMode.value === "table" && !previewIssue.value) {
        await previewTable();
        if (candidate.value) await submit();
        if (editMode.value === "table" && phase.value === "ready" && !candidate.value) {
          const reason = error.value || previewIssue.value;
          cancelEdit();
          if (reason) message.value = `已按默认尺寸放置「${placed.name}」（未自动套用常用参数：${reason}）`;
        }
      } else if (editMode.value === "table" && phase.value === "ready") {
        const reason = previewIssue.value;
        cancelEdit();
        if (reason) message.value = `已按默认尺寸放置「${placed.name}」（未自动套用常用参数：${reason}）`;
      }
    }
  }
  if (state.value?.draftId === base.draftId && editMode.value === 'place' && phase.value === 'ready' && !error.value) {
    pixiCanvas.value?.focusPlacement();
  }
}

watch(event, () => { showLibrary.value = showObjects.value = showSpaces.value = false; });
/**
 * 整场布局与模板会引入多种分类，进入这类预览前显式恢复全部分类。
 * 候选期间分类被冻结，确认后新物品不会突然落入隐藏分类。
 */
watch(editMode, mode => {
  if (mode && ['meeting', 'template-create', 'template-instance'].includes(mode)) displayLayers.value = { ...DEFAULT_VENUE_LAYERS };
});
watch(() => state.value?.draftId, () => { clipboard.value = undefined; });
let preloadedSpatialKey = '';
watch(
  [() => state.value?.draftId, phase, busy],
  ([draftId, currentPhase, isBusy], [prevDraftId]) => {
    if (draftId !== prevDraftId) {
      reportView.value = false;
      locatedIssueId.value = undefined;
      preloadedSpatialKey = '';
    }
    const key = draftId && event.value?.eventId ? `${event.value.eventId}/${draftId}` : '';
    if (key && key !== preloadedSpatialKey && currentPhase === 'ready' && !isBusy) {
      preloadedSpatialKey = key;
      void spatial.load();
    }
  },
  { immediate: true },
);
const featureDrawActive = ref(false);
watch([editMode, featureMode], ([mode, fMode]) => {
  if (mode !== 'feature' || fMode !== 'create') featureDrawActive.value = false;
});
/**
 * 底图锁只禁止直接编辑。可见的锁定要素仍参与对齐，入口的贴墙约束由宿主声明。
 * 拖框仅回填表单，预览和确认仍由原空间命令处理。
 */
const pixiMeasure = ref(false);
const pixiDrawing = computed(() => featureDrawActive.value && editMode.value === 'feature'
  && featureMode.value === 'create' && !candidate.value && !busy.value);
const pixiInput = computed(() => pixiEditable.value || (pixiActive.value && pixiDrawing.value
  && !toolbarModalOpen.value && !historyTimeline.visible.value && inspectorMode.value === '2d'));
watch([pixiActive, placingFeature, pixiDrawing], () => { pixiMeasure.value = false; });
const wallOpening = (kind: string) => kind === 'ENTRANCE' || kind === 'EMERGENCY_EXIT';
const pixiTools = computed<CanvasTools>(() => {
  const doc = pixiDocument.value;
  const preset = placingFeature.value;
  const locked = new Set(lockedFeatureIds.value);
  return {
    ...canvasDisplay.value,
    rulers: canvasDisplay.value.scale,
    room: doc?.room ?? { width: 10, depth: 10 },
    selected: selectedFeatureId.value,
    locked: spaceCanvasLocked.value,
    features: (doc?.features ?? []).map(({ featureId, kind, width, depth, x, z }) => ({
      id: featureId, width, depth, x, z, locked: locked.has(featureId),
      edgeOnly: kind === 'ZONE' || kind === 'NO_PLACEMENT', wall: wallOpening(kind),
    })),
    preset: preset && { width: preset.width, depth: preset.depth, wall: wallOpening(preset.kind) },
    measure: pixiMeasure.value,
    draw: pixiDrawing.value,
  };
});
function handlePixiDraft(action: CanvasDraft) {
  if (!pixiInput.value || action.draftId !== state.value?.draftId || action.revision !== state.value.revision) return;
  if (action.type === 'draw' && pixiDrawing.value) return applyDrawnFeatureRect(action.rect);
  if (!pixiEditable.value || spaceCanvasLocked.value || pixiMeasure.value) return;
  if (action.type === 'place') return placeFeatureAtCanvas(action.rect.x, action.rect.z);
  if (!('id' in action) || !pixiTools.value.features.some(f => f.id === action.id && !f.locked)) return;
  if (action.type === 'select') return features.select(action.id);
  return commitFeatureMove(action.id, action.rect.x, action.rect.z);
}
function applyDrawnFeatureRect(rect: { x: number; z: number; width: number; depth: number }) {
  featureDrawActive.value = false;
  const existing = state.value?.document.features ?? [];
  const defaultName = featureForm.value.name.trim() || `区域 ${existing.length + 1}`;
  const defaultSource = featureForm.value.sourceDetail.trim() || '画布拖框绘制（待现场核验）';
  featureForm.value = {
    ...featureForm.value,
    name: defaultName,
    x: rect.x,
    z: rect.z,
    width: rect.width,
    depth: rect.depth,
    sourceDetail: defaultSource,
  };
  message.value = `已框选区域（${rect.width} × ${rect.depth} 米），确认信息后点击「创建并保存」。`;
}
watch(featureForm, () => {
  if (editMode.value === "feature" && !busy.value && !candidate.value && phase.value === "ready") error.value = "";
});

</script>

<template>
  <div ref="productRoot" tabindex="-1" class="venue-product" :class="{ 'canvas-focused': signedIn && focused, 'readonly-workspace': signedIn && event && !event.canEdit }" @keydown.esc="escapeEditor" @keydown="workspaceKey">
    <header class="product-header">
      <div class="header-context">
        <strong><IconArmchair :size="24" aria-hidden="true" />智能排座</strong>
        <div v-if="signedIn && !onboarding" class="activity-switch">
          <label for="venue-event">当前活动</label>
          <ElSelect id="venue-event" aria-label="当前活动" :model-value="event?.eventId || ''"
                    :placeholder="events.length ? '选择活动' : '暂无可访问活动'"
                    :disabled="busy || phase === 'unknown' || lockedNavigation || !events.length"
                    :title="navigationLockReason" @change="chooseEvent">
            <ElOption v-for="item in events" :key="item.eventId" :value="item.eventId" :label="item.name" />
          </ElSelect>
        </div>
      </div>
      <nav v-if="signedIn && !onboarding" class="header-tabs" aria-label="工作台主流程">
        <button type="button" class="header-tab" :class="{ active: workspaceTab === 'venue' }"
                :aria-current="workspaceTab === 'venue' ? 'page' : undefined"
                @click="workspaceTab = 'venue'">
          1. 会场搭建
          <small v-if="room && !creatingRoom" class="tab-badge">{{ seatCount }}席</small>
        </button>
        <button type="button" class="header-tab" :class="{ active: workspaceTab === 'rules' }"
                :aria-current="workspaceTab === 'rules' ? 'page' : undefined"
                :disabled="busy || phase === 'unknown' || lockedNavigation"
                :title="navigationLockReason"
                @click="workspaceTab = 'rules'">
          2. 规则编排
          <small v-if="seatingWorkspace.ruleBaselineReady.value && seatingWorkspace.ruleSetV1.value.rules.length" class="tab-badge">
            {{ seatingWorkspace.ruleSetV1.value.rules.length }}条
          </small>
        </button>
        <button type="button" class="header-tab" :class="{ active: workspaceTab === 'seating' }"
                :aria-current="workspaceTab === 'seating' ? 'page' : undefined"
                :disabled="busy || phase === 'unknown' || lockedNavigation"
                :title="navigationLockReason"
                @click="workspaceTab = 'seating'">
          3. 排座与发布
          <small v-if="seatingWorkspace.projection.value" class="tab-badge">
            {{ seatingWorkspace.projection.value.counts.assignedSeats }}/{{ seatingWorkspace.projection.value.counts.totalSeats }}
          </small>
        </button>
      </nav>
      <span v-else class="header-current" aria-current="page">{{ onboarding ? '活动准备' : '会场搭建' }}</span>
      <div class="header-actions">
        <EventTemplateFinder v-if="signedIn && !onboarding" :workspace="seatingWorkspace" :events="events"
          :current="event" :locked="lockedNavigation || seatingWorkspace.busy.value || !!seatingWorkspace.pendingCommandId.value || seatingWorkspace.conflictNeedsReload.value" />
        <span v-if="signedIn && ((event && !event.canEdit) || (!event && events.length > 0 && events.every(e => !e.canEdit)))" class="readonly-badge">只读</span>
        <span class="local-badge" :class="{ 'is-mock': isMockShowcase }">{{ isMockShowcase ? '静态演示' : '本地联调' }}</span>
        <a :href="h5PreviewUrl" target="_blank" rel="noopener">H5 查座端</a>
        <ElButton v-if="signedIn" :disabled="busy || phase === 'unknown' || lockedNavigation || firstWriting" :title="navigationLockReason" @click="signOut">退出</ElButton>
      </div>
    </header>
    <!-- 权限来自服务返回的活动成员身份。专注模式在状态栏保留同一提示。 -->
    <div v-if="signedIn && event && !event.canEdit && !focused" class="workspace-readonly-notice" role="note">
      <strong>当前活动只读</strong><span>可选择和查看场景，无法修改草稿。</span>
    </div>

    <main v-if="!signedIn" class="access">
      <h1>打开会场工作台</h1>
      <p class="access-intro">{{ isMockShowcase ? '当前为静态演示模式（会话内存模拟数据），输入任意演示账号即可体验完整流程。' : '使用本地联调账号连接 Java\u00a0/\u00a0MySQL，草稿数据保存在服务端。' }}</p>
      <form class="access-form" @submit.prevent="connect">
        <label for="venue-account">服务账户</label>
        <ElInput id="venue-account" v-model="account" autocomplete="username" placeholder="请输入服务账户" required :disabled="busy" />
        <label for="venue-password">服务密码</label>
        <ElInput id="venue-password" v-model="password" type="password" show-password autocomplete="current-password" placeholder="请输入服务密码" required :disabled="busy" />
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p v-if="!account.trim() || !password" class="hint access-hint">请输入服务账户与密码后连接。</p>
        <ElButton native-type="submit" type="primary" :disabled="busy || !account.trim() || !password">{{ busy ? '连接中…' : '连接会场服务' }}</ElButton>
      </form>
    </main>

    <FirstEventStart v-else-if="onboarding" :workspace="seatingWorkspace" :refresh="refreshEmptyAccount"
      @writing="firstWriting = $event" @closed="firstEntering = false"/>
    <template v-else>
    <section v-if="(workspaceTab === 'seating' || workspaceTab === 'rules') && !event"
             class="empty-event-stage" aria-label="请先选择活动">
      <div class="empty-canvas-guide">
        <strong>请先选择或创建一个活动</strong>
        <p>
          登录后尚未选定当前活动。请选择下方已有活动进入「{{ workspaceTab === 'rules' ? '2. 规则编排' : '3. 排座与发布' }}」{{ events.some(e => e.canEdit) ? '，或点击右上角「活动模板」快速新建。' : '。' }}
        </p>
        <div v-if="events.length" class="empty-canvas-actions">
          <ElButton v-for="(item, idx) in events.slice(0, 4)" :key="item.eventId"
                    :type="idx === 0 ? 'primary' : undefined"
                    :disabled="busy"
                    @click="chooseEvent(item.eventId)">
            进入「{{ item.name }}」
          </ElButton>
          <ElButton @click="workspaceTab = 'venue'">返回 1. 会场搭建</ElButton>
        </div>
        <div v-else class="empty-canvas-actions">
          <ElButton type="primary" @click="workspaceTab = 'venue'">返回 1. 会场搭建</ElButton>
        </div>
      </div>
    </section>
    <SeatingWorkspace v-else-if="workspaceTab === 'seating'"
                      :workspace="seatingWorkspace" :can-edit="!!event?.canEdit"
                      :current-draft-id="state?.draftId" :current-draft-revision="state?.revision"
                      :current-draft-name="room?.name" :event-title="event?.name" :h5-url="h5PreviewUrl"
                      @back-to-venue="workspaceTab = 'venue'"
                      @open-rules-platform="workspaceTab = 'rules'" />
    <SeatingRulesWorkspace v-else-if="workspaceTab === 'rules'"
                           :workspace="seatingWorkspace" :can-edit="!!event?.canEdit" :events="events"
                           :current-draft-id="state?.draftId" :current-draft-revision="state?.revision"
                           :current-draft-name="room?.name"
                           :event-title="event?.name"
                           @back-to-seating="workspaceTab = 'seating'"
                           @go-to-venue="handleGoToVenueFromRules" />
    <!-- 保持会场工作台挂载并用 v-show 切换，避免卸载 Teleport 与 Element Plus 浮层引发 emitters/emitsOptions 空引用异常。 -->
    <div v-show="workspaceTab === 'venue'" class="workbench" :class="{ 'resources-hidden': !resourcesVisible, 'inspector-hidden': !inspectorVisible, focused }">
      <aside id="production-resources" v-show="resourcesVisible" class="draft-list" aria-label="活动与会场草稿">
        <div class="rail-header">
          <nav v-if="room" class="library-nav" aria-label="会场资源">
            <ElButton v-if="event?.canEdit" size="small" :aria-pressed="showLibrary" :disabled="lockedNavigation" @click="selectLibrary">物品库</ElButton>
            <ElButton size="small" :aria-pressed="showObjects" :disabled="lockedNavigation"
                      @click="showObjects = true; showLibrary = showSpaces = false">场景对象</ElButton>
            <!-- 空间要素与物品库、场景对象同级：它会整体切换左栏内容，属于导航而不是动作。 -->
            <ElButton size="small" :aria-pressed="showSpaces" :disabled="lockedNavigation"
                      @click="showSpaces = true; showObjects = showLibrary = false">空间要素</ElButton>
          </nav>
          <div v-if="event" class="resource-actions">
            <!-- 统一置于筛选区上方，保持各标签下“全局动作 → 搜索 → 列表”的一致层级。 -->
            <ElButton v-if="state && event?.canEdit && !creatingRoom" ref="meetingButton" size="small" type="primary" plain data-start-meeting
                      :disabled="lockedNavigation" @click="startMeeting">标准会议布局</ElButton>
            <details v-if="room || event.canEdit" ref="sceneManagement" class="scene-management" @keydown.esc.stop.prevent="closeSceneManagement(true)">
              <summary>更多<IconChevronDown :size="14" aria-hidden="true" /></summary>
              <div class="management-menu">
                <ElButton v-if="room && event.canEdit" size="small" :disabled="lockedNavigation" @click="closeSceneManagement(false); start('configure')">房间尺寸</ElButton>
                <ElButton ref="templateButton" size="small" :disabled="lockedNavigation" @click="closeSceneManagement(false); templates.open()">模板库</ElButton>
                <ElButton v-if="room" size="small" :aria-pressed="!showLibrary && !showObjects && !showSpaces" :disabled="lockedNavigation"
                          @click="showDraftList">草稿</ElButton>
                <ElButton v-if="state?.document.templateBindings?.length" ref="sourceButton" size="small" :disabled="lockedNavigation"
                          @click="closeSceneManagement(false); startTemplateInstance()">模板来源</ElButton>
                <ElButton v-if="room" size="small" :disabled="lockedNavigation" @click="closeSceneManagement(true); openReport($event)">空间检查报告</ElButton>
                <ElButton v-if="room && !creatingRoom" ref="reviewButton" size="small" :disabled="lockedNavigation" @click="closeSceneManagement(true); reviews.open()">评审版本</ElButton>
                <ElButton v-if="room && state && event?.canEdit && !creatingRoom" size="small" :disabled="lockedNavigation" :title="navigationLockReason"
                          @click="openH5PublishDialog">发布 H5 查座快照</ElButton>
                <ElButton v-if="room && !creatingRoom" size="small" :disabled="lockedNavigation"
                          @click="exportFloorplan">导出 2D 平面图</ElButton>
              </div>
            </details>
          </div>
        </div>
        <div class="rail-body">
          <VenueFeatureList v-if="showSpaces && room" :features="state?.document.features ?? []" :entities="entities"
                            :selected-id="selectedFeatureId" :visible-kinds="featureLayers" :locked-ids="lockedFeatureIds"
                            :disabled="lockedNavigation" :can-edit="!!event?.canEdit"
                            @select="features.select" @create="startFeature(true)" @toggle="toggleFeatureLayer" />
          <template v-else-if="showObjects && room">
            <div class="resource-search object-search-row">
              <div class="search-mode">
                <span>{{ findSeat ? '按席号查找' : '按名称查找' }}</span>
                <ElButton link type="primary" size="small" @click="toggleSeatFinder">{{ findSeat ? '切回名称' : '切到席号' }}</ElButton>
              </div>
              <ElInput v-if="findSeat" ref="objectInput" v-model="seatQuery" size="small" aria-label="搜索已放置席号"
                       placeholder="输入完整或部分席号" clearable @keydown.enter.stop="objectPanel?.locateUniqueSeat($event)"
                       @keydown.esc.stop.prevent="seatQuery = ''" />
              <ElInput v-else ref="objectInput" id="venue-object-search" v-model="objectSearch" size="small" aria-label="搜索已放置物品"
                       placeholder="搜索对象名称" clearable @keydown.esc.stop.prevent="objectSearch = ''" />
            </div>
            <VenueObjectPanel
              ref="objectPanel"
              v-model:object-zone-id="objectZoneId"
              :entities="entities"
              :zone-entities="zoneEntities"
              :listed-entities="listedEntities"
              :object-zones="objectZones"
              :object-zone-matches="objectZoneMatches"
              :object-zone="objectZone"
              :find-seat="findSeat"
              :seat-query="seatQuery"
              :selected-seat-id="selectedSeat?.seatId"
              :can-select-object="canSelectObject"
              :selected-ids="selectedIds"
              :filtered-selection-count="filteredSelectionCount"
              :selected-objects="selectedObjects"
              :selected-inventory="selectedInventory"
              :primary-selection="primarySelection"
              :selected-has-locks="selectedHasLocks"
              :display-layers="displayLayers"
              :row-selection="rowSelection"
              @locate-object-zone="locateObjectZone"
              @locate-venue-seat="locateVenueSeat"
              @select-many="selectMany"
              @select-object="selectObject"
            />
          </template>
          <template v-else-if="showLibrary && room && event?.canEdit">
            <div class="resource-search">
              <ElInput id="venue-preset-search" v-model="presetSearch" size="small" aria-label="搜索物品"
                       placeholder="搜索桌椅、设备或空间要素…" clearable />
            </div>
            <div class="library-placement-controls">
              <div v-if="inspectorMode === '3d'" class="three-mode-place-callout" role="status">
                <span>3D 观察中 · 仅浏览</span>
                <ElButton size="small" type="primary" plain @click="returnToObjectEditor">切回 2D 放置</ElButton>
              </div>
              <VenuePlacementMode v-if="inspectorMode === '2d' || (editMode === 'place' && continuousPlacement)"
                :enabled="continuousPlacement" :active="editMode === 'place' && !placementPaused" :guidance="continuousPlacementGuidance"
                :disabled="busy || !!candidate || phase !== 'ready' || (!!editMode && editMode !== 'place')"
                @change="setContinuousPlacement" @finish="cancelEdit" />
              <div id="venue-library-placement" />
            </div>
            <VenuePresetLibrary v-model:keyword="presetSearch" hide-search :presets="presets" :selected-id="placement?.preset.templateVersionId"
              :selected-feature-kind="placingFeature?.kind"
              :custom-presets="customPresets" :selected-custom-id="placingCustomPreset?.id"
              :context-id="selectedEntity?.templateVersionId"
              :loading="busy && !presets.length"
              :disabled="inspectorMode === '3d' || busy || !!candidate || phase !== 'ready' || (!!editMode && editMode !== 'place') || entities.length >= VENUE_MAX_OBJECTS"
              @select="selectPreset" @select-feature="selectFeaturePreset"
              @select-custom="selectCustomPreset" @remove-custom="removeCustomPresetItem" />
            <p class="library-footnote">点击物品卡即可在 2D 画布落点放置 · 合成预设尺寸仅供参考</p>
          </template>
          <template v-else>
            <div class="draft-list-head">
              <h2>会场草稿</h2>
              <ElButton v-if="room && event?.canEdit" link type="primary" size="small" @click="selectLibrary">返回物品库</ElButton>
            </div>
            <!-- 未打开草稿时由中央引导承担新建和案例入口，避免同屏两个同名主操作。 -->
            <div v-if="room || creatingRoom" class="draft-primary-actions">
              <ElButton v-if="event?.canEdit" size="small" type="primary" :disabled="lockedNavigation" @click="start('create')">新建房间</ElButton>
              <ElButton v-if="event" size="small" :disabled="lockedNavigation" @click="openShowcaseDialog">百至万人案例</ElButton>
            </div>
            <div v-if="drafts.length >= 4" class="resource-search draft-filter">
              <ElInput id="venue-draft-search" v-model="draftSearch" size="small" aria-label="搜索草稿" placeholder="按会场名称筛选…" clearable />
            </div>
            <p v-if="event && !drafts.length" class="hint">该活动还没有草稿。</p>
            <p v-else-if="drafts.length && !filteredDrafts.length" class="hint">没有匹配的草稿名称。</p>
            <ul v-else-if="filteredDrafts.length">
            <li v-for="draft in filteredDrafts" :key="draft.draftId">
              <ElButton :class="{ selected: draft.draftId === state?.draftId }" :aria-current="draft.draftId === state?.draftId ? 'true' : undefined"
                      :disabled="lockedNavigation" @click="openDraft(draft.draftId)">
                <span class="draft-entry">
                  <span>{{ draft.roomName }}</span>
                  <small>修订 {{ draft.revision }}{{ draft.draftId === state?.draftId ? ' · 当前' : '' }}</small>
                </span>
              </ElButton>
            </li>
            </ul>
          </template>
        </div>
      </aside>

      <main class="workspace">
        <VenueSceneViewport ref="sceneViewport" compact-observation :floating-candidate="floatingCandidate && !suppressSilentSaveOverlay" :candidate-write-status="candidateWriteStatus" :view="displayedSceneView" :selection="threeSelection" :visible-kinds="featureLayers"
                            :context-key="`${event?.eventId ?? ''}:${creatingRoom ? 'new-room' : state?.draftId ?? ''}`"
                            :revision="state?.revision ?? 0" :source-label="roomCandidate?.source.detail ?? room?.source.detail ?? ''"
                            :event-title="event?.name"
                            @mode="inspectorMode = $event; pointerCopy = undefined" @select="selectVenueTarget">
        <template #secondary>
          <div class="editor-action-row">
          <VenuePanelTools :resources="resourcesVisible" :inspector="inspectorVisible" :focused="focused"
            @resources="togglePanel('resources')" @inspector="togglePanel('inspector')" @focus="focused = !focused">
            <ElButton ref="shortcutButton" size="small" aria-label="快捷键" title="快捷键" aria-haspopup="dialog"
                      @click="shortcutHelpOpen = true"><IconKeyboard :size="17" aria-hidden="true" /></ElButton>
            <ElButton ref="sceneInfoButton" size="small" aria-label="场景说明" :title="!room || creatingRoom ? '场景说明（请先选择或保存会场草稿）' : '场景说明'" aria-haspopup="dialog"
                      :disabled="!room || creatingRoom" @click="sceneInfoOpen = true"><IconInfoCircle :size="17" aria-hidden="true" /></ElButton>
          </VenuePanelTools>
          <div v-if="state?.history && event?.canEdit && !creatingRoom" class="history-actions" aria-label="场景历史">
            <ElButton size="small" :aria-label="state.history.undo ? `撤销：${state.history.undo.label}` : '撤销'" :title="candidate ? '请先确认或取消当前预览，再执行撤销' : state.history.undo ? `撤销：${state.history.undo.label}` : '暂无可撤销操作'" :disabled="lockedNavigation || !state.history.undo" @click="runHistory(true)">
              <IconArrowBackUp :size="17" aria-hidden="true" />
            </ElButton>
            <ElButton size="small" :aria-label="state.history.redo ? `重做：${state.history.redo.label}` : '重做'" :title="candidate ? '请先确认或取消当前预览，再执行重做' : state.history.redo ? `重做：${state.history.redo.label}` : '暂无可重做操作'" :disabled="lockedNavigation || !state.history.redo" @click="runHistory(false)">
              <IconArrowForwardUp :size="17" aria-hidden="true" />
            </ElButton>
          </div>
          <VenueHistoryMenu v-if="state && !creatingRoom && event?.canEdit" :visible="historyTimeline.visible.value" :revision="state.revision"
            :undo="historyTimeline.undo.value" :redo="historyTimeline.redo.value" :loading="historyTimeline.loading.value"
            :error="historyTimeline.error.value" :more-undo="historyTimeline.nextUndo.value !== null"
            :more-redo="historyTimeline.nextRedo.value !== null"
            :blocked-reason="historyTimeline.stale.value ? '历史已过期，请加载最新修订后重新选择。' : historyBlocked"
            @update:visible="historyTimeline.setVisible" @refresh="historyTimeline.refresh" @more="historyTimeline.more"
            @select="historyTimeline.select" />
          <ElButton v-if="historyTimeline.stale.value" size="small" :disabled="lockedNavigation" @click="refreshHistoryBaseline">加载最新修订</ElButton>
          </div>
        </template>
        <template #summary="{ mode }">
          <div class="workspace-heading">
          <h1 ref="workspaceHeading" tabindex="-1" :title="creatingRoom ? '新建会场' : room?.name || '会场搭建'">{{ creatingRoom ? '新建会场' : room?.name || '会场搭建' }}</h1>
          <span v-if="candidate && !suppressSilentSaveOverlay && (!floatingCandidate || candidateWriteStatus)" class="preview-badge">{{ candidateWriteStatus ?? '预览 · 尚未保存' }}</span>
          <span v-else-if="suppressSilentSaveOverlay && slowSaving" class="preview-badge" role="status">保存中…</span>
          <span v-else-if="!candidate && editMode === 'place' && mode === '3d'" class="preview-badge" role="status">放置已暂停 · 返回2D继续</span>
          <span v-if="state && !creatingRoom" class="revision">已确认 · 修订 {{ state.revision }}</span>
          <div v-if="state && !creatingRoom" class="confirmed-inventory">
            <span class="revision confirmed-totals">{{ entities.length }} 件物品 · {{ seatCount }} 席</span>
            <span class="inventory-detail" aria-label="确认分类统计">{{ inventory.tables }} 桌组 · {{ inventory.equipment }} 设备 · {{ inventory.features }} 空间要素</span>
          </div>
          <ElButton v-if="state && !creatingRoom" class="workspace-check-status" size="small"
                    :title="`空间检查：${spatialSummary}`" :aria-label="`空间检查：${spatialSummary}`" :disabled="lockedNavigation" @click="openReport">空间检查：{{ spatialBadge }}</ElButton>
          <ElButton v-if="state && room && !creatingRoom" size="small" type="primary" plain class="go-rules-btn"
                    :disabled="lockedNavigation" @click="workspaceTab = 'rules'">
            规则编排 →
          </ElButton>
          </div>
        </template>
        <template #observation="{ mode }">
          <div id="production-observation-tools" v-show="mode === '2d'">
            <template v-if="mode === '2d' && pixiActive">
              <ElButton size="small" :aria-pressed="pixiMeasure" :disabled="!pixiEditable || !!placingFeature"
                        title="依次单击起点和终点，Esc 退出" @click="pixiMeasure = !pixiMeasure">{{ pixiMeasure ? '退出测量' : '测量' }}</ElButton>
              <ElButton size="small" :aria-pressed="canvasDisplay.scale" @click="canvasDisplay.scale = !canvasDisplay.scale">标尺</ElButton>
              <ElButton size="small" :aria-pressed="pixiSnap" :disabled="!pixiEditable" @click="pixiSnap = !pixiSnap">{{ pixiSnap ? '吸附开' : '吸附关' }}</ElButton>
              <ElButton size="small" aria-label="缩小画布" title="缩小" @click="pixiCanvas?.zoomBy(0.8)">−</ElButton>
              <ElButton size="small" aria-label="放大画布" title="放大" @click="pixiCanvas?.zoomBy(1.25)">+</ElButton>
              <ElButton size="small" @click="pixiCanvas?.fit()">适应全场</ElButton>
            </template>
          </div>
        </template>
        <template #display="{ mode }">
          <ElButton v-if="mode === '2d' && (room || roomCandidate) && event?.canEdit" size="small"
                    class="space-lock-toggle" :class="{ locked: spaceCanvasLocked }"
                    :aria-pressed="spaceCanvasLocked" :disabled="lockedNavigation"
                    :title="spaceCanvasLocked ? '空间底图已锁定（仅作参考线，鼠标穿透防误拖）；点击解锁以在画布拖拽空间要素' : '空间底图已解锁（可在画布点选与拖拽空间要素；分区与禁放区请拖动边框）；点击锁定防误触'"
                    @click="toggleSpaceCanvasLock">
            <IconLock v-if="spaceCanvasLocked" :size="15" aria-hidden="true" />
            <IconLockOpen v-else :size="15" aria-hidden="true" />
            <span>{{ spaceCanvasLocked ? '底图已锁' : '底图可拖' }}</span>
          </ElButton>
          <VenueDisplayMenu v-if="room || roomCandidate" :display="canvasDisplay" :layers="displayLayers" :view="mode"
            :disabled="lockedNavigation" @display="canvasDisplay = $event" @layer="changeLayer" />
        </template>
        <template #default="{ active }">
        <VenuePixiCanvas v-if="active" ref="pixiCanvas" :key="pixiFrame?.draftId ?? 'empty'"
                         :frame="pixiFrame" :enabled="pixiInput" :selectable="active && canSelectObject && !toolbarModalOpen"
                         :snap="pixiSnap" :tools="pixiTools"
                         :locating="active && (editMode === 'place' || !!pointerCopy) && !candidate && phase === 'ready' && !busy && !toolbarModalOpen"
                         :placement-source="pointerCopy?.source ?? placement"
                         :previews="pixiPreviews" :markers="pixiMarkers"
                         @draft="handlePixiDraft"
                         @place="canvasPlacement"
                         @select="selectMany" @commit="commitPixi">
          <template v-if="selectedObjects.length && (!lockedNavigation || showProtectedSelection) && !pointerCopy" #tools>
            <VenueSelectionShortcuts v-if="selectedEntity" :key="selectedEntity.entityId" :name="selectedEntity.name"
                :editable="!!event?.canEdit" :locked="selectedEntity.locked" :all-locked="selectedAllLocked" :hidden="selectionHidden"
                :pending-input="showProtectedSelection" :delete-issue="deleteIssue"
                @locate="selectionHidden ? revealSelection() : pixiCanvas?.locateSelection()"
                @rotate="rotateSelected" @copy="startPointerCopy" @center="centerSelectedHorizontally"
                @mirror="mirrorSelectedHorizontally"
                @select-same="selectSameKindEntities" @array="openShortcutBatch('array')"
                @batch="openShortcutBatch"
                @inspect="inspectSelection" @remove="previewDelete" />
            <VenueSelectionShortcuts v-else-if="selectedObjects.length > 1" multiple
                :name="`已选 ${selectedObjects.length} 件物品`" :editable="!!event?.canEdit"
                :locked="selectedHasLocks" :all-locked="selectedAllLocked" :hidden="selectionHidden"
                :delete-issue="batchDeleteIssue"
                @locate="selectionHidden ? revealSelection() : pixiCanvas?.locateSelection()"
                @rotate="openShortcutBatch('move', $event)" @mirror="mirrorSelectedHorizontally" @batch="openShortcutBatch"
                @inspect="inspectSelection" />
          </template>
          <template #object-context="{ close }">
            <VenueObjectContextMenu :multiple="selectedObjects.length > 1" :editable="canTransform"
                :locked="selectedHasLocks" :all-locked="selectedAllLocked" :delete-issue="selectedObjects.length > 1 ? batchDeleteIssue : deleteIssue"
                @copy="close(); startPointerCopy()" @mirror="close(); mirrorSelectedHorizontally()"
                @array="close(); openShortcutBatch('array')" @rotate="angle => { close(); rotateSelected(angle); }"
                @center="close(); centerSelectedHorizontally()" @select-same="close(); selectSameKindEntities()"
                @remove="close(); previewDelete()" @remove-many="close(); openShortcutBatch('delete')"
                @arrange="close(); openShortcutBatch('align')" @numbering="close(); openShortcutBatch('numbering')"
                @lock="close(); openShortcutBatch('lock')" @unlock="close(); openShortcutBatch('unlock')"
                @inspect="close(); inspectSelection()" />
          </template>
          <template #empty>
            <div v-if="!event && !creatingRoom" class="empty-canvas-guide">
              <strong>请先选择当前活动</strong>
              <p>从左上角「当前活动」或下方快捷入口选择一个活动，即可查看或搭建会场。</p>
              <div v-if="events.length" class="empty-canvas-actions">
                <ElButton v-for="(item, idx) in events.slice(0, 4)" :key="item.eventId"
                          :type="idx === 0 ? 'primary' : undefined"
                          :disabled="busy"
                          @click="chooseEvent(item.eventId)">
                  进入「{{ item.name }}」
                </ElButton>
              </div>
            </div>
            <div v-else-if="event && !creatingRoom" class="empty-canvas-guide">
              <strong>{{ drafts.length ? '继续已有会场，或从新布局开始' : '从一个有尺寸的会场草稿开始' }}</strong>
              <p v-if="drafts.length">{{ event.canEdit ? '从左侧选择草稿继续编辑。新建房间后，可按人数生成标准会议布局，或逐件摆放桌椅。' : '当前活动只读，可从左侧选择草稿查看平面。' }}</p>
              <p v-else-if="event.canEdit">新建房间后按人数生成标准会议布局，或逐件摆放桌椅。已有布局可从场馆模板复用。</p>
              <p v-else>当前活动只读，暂无会场草稿。</p>
              <div class="empty-canvas-actions">
                <ElButton v-for="d in drafts.slice(0, 3)" :key="d.draftId" type="primary" :disabled="lockedNavigation" @click="openDraft(d.draftId)">
                  打开「{{ d.roomName }}」
                </ElButton>
                <ElButton v-if="event?.canEdit" :type="drafts.length ? undefined : 'primary'" :disabled="lockedNavigation" @click="start('create')">新建房间</ElButton>
                <ElButton :disabled="lockedNavigation" @click="openShowcaseDialog">百至万人案例</ElButton>
                <ElButton :disabled="lockedNavigation" @click="templates.open">{{ event.canEdit ? '复用场馆模板' : '查看场馆模板' }}</ElButton>
              </div>
            </div>
          </template>
        </VenuePixiCanvas>
        </template>
        <template #selection-shortcut="{ locate }">
          <!-- 观察快捷条只调用相机，沿用视口对可见选择和候选的保护。 -->
          <div class="three-selection-shortcut" role="group" aria-label="3D选中快捷操作">
            <strong>{{ selectedEntity?.name ?? selectedFeature?.name ?? `已选 ${selectedObjects.length} 件物品` }}</strong>
            <ElButton size="small" @click="locate('selected')">定位所选</ElButton>
            <!-- 属性栏已提供返回入口时避免重复，收起属性栏仍可从画布恢复编辑。 -->
            <ElButton v-if="event?.canEdit && (!inspectorVisible || selectedFeature)" size="small"
                      @click="returnToObjectEditor">返回 2D 编辑</ElButton>
            <span>{{ (selectedEntity?.locked || selectedFeatureLocked || selectedHasLocks) ? '只读 · 已锁定' : '只读' }}</span>
          </div>
        </template>
        <template #overlay>
          <div id="venue-candidate-overlay" />
          <div v-if="visibleTransformProblem" class="floating-candidate transform-error">
            <div class="candidate-content">
              <span role="alert">{{ visibleTransformProblem.repair ? '物品或座位超出房间，可按建议修正坐标。' : visibleTransformProblem.message }}</span>
              <details v-if="selectedEntity">
                <summary>错误详情与对象身份</summary>
                <p>{{ selectedEntity.name }} · 已确认中心 X {{ selectedEntity.x }} 米、Z {{ selectedEntity.z }} 米</p>
              </details>
            </div>
            <div class="transform-error-actions candidate-actions">
              <ElButton size="small" @click="focusInvalidTransform">修改相关字段</ElButton>
              <ElButton v-if="selectedEntity" size="small" :disabled="selectionHidden" @click="locateInvalidTransform">定位问题物品（1）</ElButton>
            </div>
          </div>
          <section v-if="placementPaused" class="floating-candidate" aria-label="画布放置暂停">
            <p class="candidate-content">放置已暂停，坐标输入已保留。</p>
            <div class="candidate-actions">
              <ElButton size="small" @click="resumeNumericPlacement">返回 2D 继续放置</ElButton>
              <ElButton size="small" @click="finishPausedPlacement">结束放置</ElButton>
            </div>
          </section>
          <div v-if="pointerCopy" class="floating-candidate pointer-copy-bar">
            <div class="candidate-content">
              <span role="status">放置副本 · {{ pointerCopy.source.preset.name }} · 单击创建</span>
              <p v-if="error" class="error" role="alert">{{ error }}</p>
            </div>
            <ElButton size="small" @click="cancelPointerCopy">取消放置副本</ElButton>
          </div>
          <div v-if="placingFeature" class="floating-candidate pointer-copy-bar">
            <div class="candidate-content">
              <span role="status">放置空间要素 · {{ placingFeature.label }}（{{ placingFeature.width }}×{{ placingFeature.depth }} 米）· 单击画布落位</span>
            </div>
            <ElButton size="small" @click="placingFeature = undefined; message = ''">取消放置</ElButton>
          </div>
          <div v-if="lockedDragNotice" class="locked-drag-notice" role="status">
            <span>「{{ lockedDragNotice.name }}」位置已锁定，不可移动</span>
            <div class="locked-drag-actions">
              <ElButton v-if="lockedDragNotice.entityId && event?.canEdit" size="small" type="warning" plain
                        @click="unlockEntityFromNotice(lockedDragNotice.entityId)">立即解锁</ElButton>
              <ElButton size="small" text @click="clearLockedDragNotice">知道了</ElButton>
            </div>
          </div>
        </template>
        </VenueSceneViewport>

        <div v-if="error && !pointerCopy && !floatingCandidate && ((!['meeting', 'template-instance'].includes(editMode ?? '')) || candidate)" class="error workspace-top-error" role="alert">
          <span>{{ error }}</span>
          <button type="button" class="error-dismiss-btn" aria-label="关闭错误提示" @click="error = ''">×</button>
        </div>
      </main>

      <aside id="production-inspector" ref="inspector" v-show="inspectorVisible || (!!candidate && !floatingCandidate)" class="inspector" aria-label="属性检查器">
        <Teleport v-if="candidate && !suppressSilentSaveOverlay" to="#venue-candidate-overlay" :disabled="!floatingCandidate">
          <section ref="candidatePanel" :class="floatingCandidate ? 'floating-candidate' : 'inline-candidate'"
                   :aria-label="floatingCandidate ? '画布候选确认' : undefined">
          <div :class="[floatingCandidate ? 'candidate-content' : 'inline-candidate',
                        { 'compact-object-candidate': compactCandidate,
                          'compact-transform-candidate': compactCandidate && transformCandidate }]">
            <h2 ref="candidateHeading" tabindex="-1">{{ busy ? '正在保存…' : phase === 'unknown' ? '保存结果待确认' : featurePreview ? '确认空间要素' : instancePreview ? '确认模板变更' : templateRoomCandidate ? '确认从模板创建草稿' : meetingCandidate ? '确认会议布局' : batchCandidate ? '确认批量操作' : deleting ? '确认删除物品' : tableCandidate ? '确认席位配置' : transformCandidate ? '确认物品修改' : placementCandidate ? '确认物品预览' : '确认房间预览' }}</h2>
            <template v-if="featurePreview">
              <p>{{ featurePreview.type === 'DeleteSpaceFeature' ? '删除' : featurePreview.type === 'CreateSpaceFeature' ? '新增' : '修改' }}{{ featureKinds[featurePreview.feature.kind] }} · {{ featurePreview.feature.name }}</p>
              <p class="hint">空间要素 {{ featurePreview.beforeCount }} → {{ featurePreview.afterCount }}；保留 {{ featurePreview.objectCount }} 件物品 / {{ featurePreview.seatCount }} 席。</p>
              <p class="hint">中心 X {{ featurePreview.feature.x }} / Z {{ featurePreview.feature.z }} 米 · {{ featurePreview.feature.width }}×{{ featurePreview.feature.depth }} 米</p>
              <p class="hint">{{ featurePreview.feature.source.detail }}<template v-if="featurePreview.feature.channelThreshold"><br>阈值 {{ featurePreview.feature.channelThreshold.minimumWidth }} 米 · {{ featurePreview.feature.channelThreshold.sourceDetail }}</template></p>
              <p class="hint">此候选尚未执行检查；确认后须按新修订重新检查。</p>
            </template>
            <template v-else-if="instancePreview">
              <p v-if="instancePreview.sourceVersion === instancePreview.targetVersion">恢复固定 v{{ instancePreview.sourceVersion }}</p>
              <p v-else>升级 v{{ instancePreview.sourceVersion }} → v{{ instancePreview.targetVersion }}</p>
              <p class="hint">预计 {{ instancePreview.objectCount }} 件物品 · {{ instancePreview.seatCount }} 席 · {{ instancePreview.featureCount }} 个空间要素。</p>
              <p v-if="instancePreview.adoptedCount" class="hint">{{ instancePreview.adoptedCount }} 件本地物品归入模板，保留原身份和当前值。</p>
              <ElButton ref="differencesButton" :disabled="busy" @click="showDifferences = true">查看变更明细</ElButton>
            </template>
            <template v-else-if="meetingCandidate">
              <p><strong>会议布局 · 新增 {{ meetingCandidate.objects.length }} 件 · {{ meetingCandidate.seatCount }} 席</strong></p>
            </template>
            <VenueBatchImpact v-else-if="batchCandidate" :mode-label="batchCandidate.modeLabel"
                              :affected-count="batchCandidate.affectedCount" :object-delta="batchCandidate.objectDelta"
                              :seat-delta="batchCandidate.seatDelta" :affected-names="batchCandidate.affectedNames"
                              :overlap-names="batchOverlapNames" />
            <p v-else-if="candidate && 'batch' in candidate" class="hint">
              {{ candidate.batch.mode === 'COPY' ? '复制' : '整体移动' }} {{ candidate.batch.entityIds.length }} 件物品 · X {{ candidate.batch.dx }} 米 · Z {{ candidate.batch.dz }} 米
            </p>
            <template v-else-if="deleting">
              <p>{{ deleting.name }}</p>
              <p class="hint">将移除 1 件物品和 {{ deleting.anchors.length }} 个业务席位。确认前不改变当前布局。</p>
            </template>
            <p v-else-if="historyCandidate">{{ historyCandidate.undo ? '撤销' : '重做' }}：{{ historyCandidate.history.label }}</p>
            <template v-else-if="tableCandidate">
              <p>{{ selectedEntity?.name }}</p>
              <p class="hint">{{ tableCandidate.width }} × {{ tableCandidate.depth }} 米 · {{ selectedEntity?.anchors.length }} → {{ tableCandidate.slots.length }} 席</p>
              <p class="hint">保留 {{ tableCandidate.retained }} · 新增 {{ tableCandidate.added }} · 移除 {{ tableCandidate.removed }}</p>
              <details>
                <summary>预览席号</summary>
                <ul class="seat-codes"><li v-for="seat in tableCandidate.slots" :key="seat.slot">{{ seat.code }}</li></ul>
              </details>
            </template>
            <template v-else-if="transformCandidate">
              <!-- 属性候选只修改现有物品；席位随物品投影，确认前后都保留原身份。 -->
              <p class="candidate-pose-summary"><strong><span>修改物品 · </span><span class="candidate-object-name" :title="transformCandidate.name">{{ transformCandidate.name }}</span><span> · 物品 +0 / 席位 +0</span></strong></p>
            </template>
            <template v-else-if="placementCandidate">
              <p><strong>{{ placementCandidate.preset.name }} · 新增 1 件物品 · {{ placementCandidate.preset.slots.length }} 席</strong></p>
            </template>
            <template v-else-if="templateRoomCandidate">
              <p>{{ templateRoomCandidate.room.name }} · {{ templateRoomCandidate.templateName }} v{{ templateRoomCandidate.roomTemplate.version }}</p>
              <p class="hint">复制 {{ templateRoomCandidate.objects.length }} 件物品 · {{ templateRoomCandidate.objects.reduce((count, item) => count + item.slots.length, 0) }} 席 · {{ templateRoomCandidate.featureCount }} 个空间要素。</p>
              <p class="hint">新草稿拥有独立的物品与席位身份。原草稿不会改变。</p>
            </template>
            <template v-else-if="roomCandidate">
              <p>{{ roomCandidate.name }} · {{ roomCandidate.width }} × {{ roomCandidate.depth }} × {{ roomCandidate.height }} 米</p>
              <p class="hint">{{ roomCandidate.source.detail }}</p>
            </template>
            <ElButton v-if="compactCandidate && canFitCandidate" class="candidate-fit" size="small" @click="fitObjectCandidate()">适应候选范围</ElButton>
            <details v-if="meetingCandidate || transformCandidate || placementCandidate" :key="candidate.commandId" class="candidate-object-details">
              <summary>
                <template v-if="placementCandidate?.template">固定来源 · 桌型模板 v{{ placementCandidate.template.version }}</template>
                <template v-else>
                  <span class="candidate-expand">展开明细</span>
                  <span class="candidate-collapse">收起明细</span>
                </template>
              </summary>
              <template v-if="meetingCandidate">
                <p>{{ meetingKinds[meetingForm.kind] }} · {{ meetingDensities[meetingCandidate.density] }}</p>
                <p class="hint">原位保留设备 {{ meetingCandidate.reusedEquipmentIds.length }} 件 · 前方 {{ meetingDirections[meetingCandidate.direction] }}</p>
                <p class="hint">尚未执行现场空间检查。</p>
              </template>
              <template v-else-if="transformCandidate">
                <p class="hint">X {{ selectedEntity?.x }} → {{ transformCandidate.x }} 米<br>Z {{ selectedEntity?.z }} → {{ transformCandidate.z }} 米<br>
                  朝向 {{ angleLabel(selectedEntity?.rotationY || 0) }}° → {{ angleLabel(transformCandidate.rotationY) }}°</p>
                <p class="hint">保留现有 {{ selectedEntity?.anchors.length }} 席及其身份。</p>
              </template>
              <p v-else-if="placementCandidate" class="hint">X {{ placementCandidate.x }} 米 · Z {{ placementCandidate.z }} 米</p>
            </details>
            <p v-if="floatingCandidate && error" class="error" role="alert">{{ error }}</p>
          </div>
          <div :class="floatingCandidate ? 'candidate-actions' : 'inline-candidate'">
            <p v-if="busy" class="hint" role="status">等待服务端返回结果。</p>
            <template v-else-if="phase === 'unknown'">
              <ElButton type="primary" :disabled="busy" @click="lookup">查回命令结果</ElButton>
              <ElButton :disabled="busy" @click="submit">使用原命令重试</ElButton>
            </template>
            <template v-else>
              <ElButton v-if="canFitCandidate && !compactCandidate" @click="fitObjectCandidate()">适应候选范围</ElButton>
              <ElButton v-if="floatingCandidate" :disabled="busy" @click="handleCancelPreview">取消预览</ElButton>
              <ElButton :type="deleting ? 'danger' : 'primary'" :disabled="busy" @click="submit">{{ deleting ? '确认删除' : '确认保存' }}</ElButton>
              <ElButton v-if="!floatingCandidate" :disabled="busy" @click="handleCancelPreview">取消预览</ElButton>
            </template>
          </div>
          </section>
        </Teleport>
        <template v-if="floatingCandidate">
          <h2>{{ featurePreview?.feature.name ?? placementCandidate?.preset.name ?? selectedEntity?.name ?? selectedFeature?.name ?? room?.name ?? '物品属性' }}</h2>
          <VenueSelectionSummary v-if="selectedObjects.length > 1 || (selectedObjects.length && inspectorMode === '3d')" :inventory="selectedInventory"
                                 :objects="inspectorMode === '2d' ? selectedObjects : undefined"
                                 :primary-name="primarySelection?.name" :protection="selectedProtection" />
          <VenueSelectionSummary v-else-if="selectedEntity && transformCandidate" single :inventory="selectedInventory" :protection="selectedProtection" />
          <div v-if="inspectorMode === '3d'" class="three-inspector-note">
            <p class="hint">{{ candidateWriteStatus ?? '3D 观察 · 候选待确认' }}</p>
            <ElButton @click="returnToObjectEditor">返回 2D</ElButton>
          </div>
          <p v-else class="hint">{{ candidateWriteStatus ?? '候选待确认 · 属性暂不可修改' }}</p>
          <dl v-if="meetingCandidate && room">
            <div><dt>房间尺寸</dt><dd>{{ room.width }} × {{ room.depth }} × {{ room.height }} 米</dd></div>
            <div><dt>来源</dt><dd>{{ room.source.detail }}</dd></div>
          </dl>
          <VenueObjectForm v-if="transformCandidate && inspectorMode === '2d'" :model-value="transformCandidate"
                           disabled frozen :can-preview="false">
            <template v-if="selectedEntity" #dimensions>
              <p class="object-dimensions">当前物品尺寸 {{ selectedDimensions }} · {{ selectedInventory.equipment ? '设备不产生席位' : `业务席位 ${selectedInventory.seats} 个` }}</p>
            </template>
          </VenueObjectForm>
          <details v-if="frozenCandidateTable" class="inline-table" open>
            <summary>{{ isEquipmentKind(selectedEntity?.kind) ? '设备尺寸配置' : '桌型、席位与编号' }}</summary>
            <VenueTableForm :model-value="frozenCandidateTable" :round="selectedEntity?.kind === 'ROUND_TABLE'"
                            :equipment="isEquipmentKind(selectedEntity?.kind)" :single-row="selectedEntity?.kind === 'VIP_SOFA'"
                            disabled frozen :busy="busy" :dirty="false" :can-preview="false" />
          </details>
          <!-- 3D 对照只读服务的确认物品和冻结候选；返回 2D、取消或确认仍走原有路径。 -->
          <dl v-if="inspectorMode === '3d' && selectedEntity && transformCandidate"
              class="three-candidate-facts" aria-label="位姿变更对照">
            <div v-if="selectedEntity.name !== transformCandidate.name"><dt>候选名称</dt><dd>{{ transformCandidate.name }}</dd></div>
            <div><dt>确认中心</dt><dd>X {{ selectedEntity.x }} · Z {{ selectedEntity.z }} 米</dd></div>
            <div><dt>候选中心</dt><dd>X {{ transformCandidate.x }} · Z {{ transformCandidate.z }} 米</dd></div>
            <div><dt>朝向</dt><dd>{{ angleLabel(selectedEntity.rotationY) }}° → {{ angleLabel(transformCandidate.rotationY) }}°</dd></div>
          </dl>
          <dl v-else-if="inspectorMode === '3d' && selectedEntity && tableCandidate"
              class="three-candidate-facts" aria-label="桌型与席位变更对照">
            <div><dt>确认尺寸</dt><dd>{{ selectedEntity.width }} × {{ selectedEntity.depth }} 米</dd></div>
            <div><dt>候选尺寸</dt><dd>{{ tableCandidate.width }} × {{ tableCandidate.depth }} 米</dd></div>
            <div><dt>业务席位</dt><dd>{{ selectedEntity.anchors.length }} → {{ tableCandidate.slots.length }} 席</dd></div>
          </dl>
          <dl v-else-if="placementCandidate || featurePreview">
            <div><dt>候选中心</dt><dd>X {{ placementCandidate?.x ?? featurePreview?.feature.x }} · Z {{ placementCandidate?.z ?? featurePreview?.feature.z }} 米</dd></div>
            <div v-if="placementCandidate"><dt>候选席位</dt><dd>{{ placementCandidate.preset.slots.length }} 席</dd></div>
          </dl>
          <template v-if="inspectorMode === '2d'">
            <p v-if="selectedEntity && !transformCandidate && !placementCandidate && !featurePreview" class="hint">{{ selectedEntity.anchors.length }} 个已确认业务席位</p>
            <p v-else-if="selectedObjects.length > 1 && !placementCandidate && !featurePreview" class="hint">已选 {{ selectedObjects.length }} 件物品</p>
          </template>
        </template>
        <template v-else-if="candidate"></template>
        <template v-else-if="pointerCopy">
          <h2 class="object-title">{{ pointerCopy.source.preset.name }}</h2>
          <p class="hint">放置副本时保留原件。副本继承尺寸、朝向和 {{ pointerCopy.source.preset.slots.length }} 个席位。</p>
        </template>
        <template v-else-if="editMode === 'feature' && featureMode !== 'update'">
          <h2>{{ featureMode === 'delete' ? '删除空间要素' : '新增空间要素' }}</h2>
          <ElButton v-if="phase === 'conflict'" :disabled="busy" @click="reloadForReview">加载最新修订并保留输入</ElButton>
          <p v-if="previewIssue && featureMode !== 'delete'" class="hint" role="status">{{ previewIssue }}</p>
          <VenueFeatureForm v-if="featureMode !== 'delete'" v-model="featureForm" :disabled="busy || phase !== 'ready'"
                            :can-preview="canPreview" :dirty="true" :expand-source-by-default="true"
                            preview-label="创建并保存" cancel-label="取消"
                            :can-draw-rect="true" :drawing-rect="featureDrawActive"
                            @toggle-draw-rect="featureDrawActive = !featureDrawActive"
                            @preview="saveFeatureDirectly" @cancel="cancelEdit" />
          <ElButton v-else :disabled="busy" @click="cancelEdit">结束删除</ElButton>
          <ElButton v-if="phase === 'conflict'" :disabled="busy" @click="cancelEdit">结束要素编辑</ElButton>
        </template>
        <template v-else-if="batchInspectorInput">
          <h2 class="object-title" data-batch-heading tabindex="-1">{{ editMode === 'batch' ? '批量操作' : `已选 ${selectedObjects.length} 件物品` }}</h2>
          <VenueSelectionSummary v-if="showBatchSelection" :inventory="selectedInventory" :objects="selectedObjects"
                                 :primary-name="primarySelection?.name" :protection="selectedProtection" />
          <p v-if="showBatchSelection && selectedSeatedOccupancy.assignedCount > 0" class="hint occupancy-warn" role="status">
            当前排座方案在此含 {{ selectedSeatedOccupancy.assignedCount }} 位已排嘉宾（锁 {{ selectedSeatedOccupancy.lockedCount }} 席）；删除或缩席后同步方案将转为待重排。
          </p>
          <p v-if="showBatchSelection" class="object-edit-state">{{ editMode === 'batch' ? '批量参数待预览' : '属性已确认' }}</p>
          <h3 v-if="editMode !== 'batch'" class="batch-parameter-heading">批量移动与排布</h3>
          <ElButton v-if="phase === 'conflict'" :disabled="busy" @click="reloadForReview">加载最新修订并保留输入</ElButton>
          <VenueBatchForm v-model="batchInspectorInput" :repair="batchBounds?.repair"
                          :issue="editMode === 'batch' ? previewIssue : undefined" :estimate="batchEstimate" :selected-count="editMode === 'batch' ? batchTargets.length : selectedObjects.length"
                          :disabled="busy || phase === 'conflict'" :pristine="editMode !== 'batch'"
                          :copy-only="batchSourceRevision !== undefined || selectedHasLocks" :snapshot-copy="batchSourceRevision !== undefined"
                          :can-preview="editMode === 'batch' && canPreview"
                          @preview="savePreviewDirectly" @cancel="cancelEdit"
                          @align="previewArrangement({ mode: 'align', edge: $event })"
                          @distribute="previewArrangement({ mode: 'distribute', axis: $event })" />
          <ElButton v-if="editMode !== 'batch' && event?.canEdit && !selectionHidden" :disabled="busy" @click="createZoneFromSelection">以所选划定分区</ElButton>
          <ElButton v-if="editMode !== 'batch'" @click="selectObject()">清空选择</ElButton>
        </template>
        <template v-else-if="editMode === 'delete' || editMode === 'history'">
          <h2>{{ editMode === 'delete' ? '删除未完成' : '历史操作未完成' }}</h2>
          <ElButton v-if="phase === 'conflict'" :disabled="busy" @click="reloadForReview">加载最新修订并重新核对</ElButton>
          <template v-else-if="editMode === 'delete'">
            <p v-if="deleteIssue" class="hint">{{ deleteIssue }}</p>
            <ElButton v-else @click="previewDelete">重新预览删除</ElButton>
          </template>
          <ElButton :disabled="busy" @click="cancelEdit">结束操作</ElButton>
        </template>
        <template v-else-if="editMode === 'place' && placement">
          <h2>放置{{ placement.preset.name }}</h2>
          <div v-if="inspectorMode === '3d'" class="three-inspector-note">
            <p class="hint">放置已暂停，坐标输入已保留。</p>
            <ElButton v-if="!placementPaused" @click="resumeNumericPlacement">返回 2D 继续放置</ElButton>
            <ElButton v-if="!placementPaused && (!placementInLibrary || !continuousPlacement)"
                      :disabled="busy" @click="cancelEdit">结束放置</ElButton>
          </div>
          <p v-else class="hint">{{ placement.preset.slots.length }} 席 · 2D画布单击创建；坐标输入后预览确认</p>
          <Teleport v-if="inspectorMode === '2d'" to="#venue-library-placement" :disabled="!placementInLibrary">
            <div class="numeric-placement" aria-label="数值放置" role="group">
              <div v-if="placementInLibrary" class="numeric-placement-bar">
                <span class="numeric-placement-title" :title="placingCustomPreset?.name ?? placement.preset.name">放置：{{ placingCustomPreset?.name ?? placement.preset.name }}</span>
                <ElButton size="small" :disabled="busy" @click="cancelEdit">取消</ElButton>
              </div>
              <!-- 数值放置默认折叠，保留左栏分类与物品列表空间；仅在冲突或输入校验报错时自动展开。 -->
              <details class="numeric-placement-details" :open="!placementInLibrary || phase === 'conflict' || !!previewIssue || undefined">
                <summary v-if="placementInLibrary">按坐标精确放置</summary>
                <ElButton v-if="phase === 'conflict'" :disabled="busy" @click="reloadForReview">加载最新修订并保留输入</ElButton>
                <p v-if="previewIssue" class="hint" role="status">{{ previewIssue }}</p>
                <VenuePlacementForm :placement="placement" :disabled="busy || phase === 'conflict'" :can-preview="canPreview"
                                    :hide-cancel="placementInLibrary"
                                    @locate="locatePlacement" @preview="savePreviewDirectly" @cancel="cancelEdit" />
                <ElButton v-if="phase === 'conflict'" :disabled="busy" @click="cancelEdit">结束放置</ElButton>
              </details>
            </div>
          </Teleport>
        </template>
        <template v-else-if="editMode === 'meeting'">
          <h2>房间属性</h2>
          <p class="hint">选择一档会议布局后，可在当前画布核对摆放位置。</p>
        </template>
        <template v-else-if="editMode === 'template-instance'">
          <h2>模板来源</h2>
          <p class="hint">先核对固定版本，再选择升级或恢复。</p>
        </template>
        <template v-else-if="editMode === 'create' || editMode === 'configure'">
          <h2>{{ editMode === 'create' ? '房间尺寸与来源' : '调整房间' }}</h2>
          <ElButton v-if="phase === 'conflict'" :disabled="busy" @click="reloadForReview">加载最新修订并保留输入</ElButton>
          <p v-if="previewIssue" class="hint form-issue" role="status">{{ previewIssue }}</p>
          <VenueRoomForm v-model="form" :disabled="busy" :can-preview="canPreview"
                         :submit-label="editMode === 'configure' ? '应用保存' : '创建房间'"
                         @preview="savePreviewDirectly" @cancel="cancelEdit" />
        </template>
        <template v-else-if="selectedFeature && inspectorFeature">
          <h2 class="object-title">{{ selectedFeature.name }}</h2>
          <p class="hint">{{ featureKinds[selectedFeature.kind] }} · 空间要素{{ selectedFeatureLocked ? ' · 已锁定' : '' }}{{ selectedFeatureHidden ? ' · 已隐藏' : '' }}</p>
          <p v-if="featureMembership" class="hint">分区内 {{ featureMembership.objects }} 件物品 · {{ featureMembership.seats }} 席</p>
          <p v-if="selectedFeatureLocked" class="hint">位置已锁定，解锁后可拖拽或编辑。</p>
          <p v-else-if="spaceCanvasLocked" class="hint">底图已锁：画布不可拖拽，仍可在此微调属性，或点右上「底图已锁」解锁。</p>
          <ElButton v-if="phase === 'conflict' && editMode === 'feature'" size="small" :disabled="busy" @click="reloadForReview">加载最新修订并保留输入</ElButton>
          <p v-if="previewIssue && editMode === 'feature'" class="hint" role="status">{{ previewIssue }}</p>
          <ElButton v-if="selectedFeatureHidden" size="small" @click="toggleFeatureLayer(selectedFeature.kind, true)">显示所选要素分类</ElButton>
          <VenueFeatureForm :key="selectedFeature.featureId" v-model="inspectorFeature"
                            :disabled="busy || phase !== 'ready' || !event?.canEdit || selectedFeatureHidden || selectedFeatureLocked"
                            :can-preview="editMode === 'feature' && canPreview"
                            :dirty="editMode === 'feature'"
                            preview-label="应用保存"
                            @preview="submitInspectorFeature"
                            @cancel="cancelEdit">
            <template #footer-actions>
              <div class="feature-footer-actions">
                <ElButton v-if="event?.canEdit" size="small" @click="toggleFeatureLock(selectedFeature.featureId)">{{ selectedFeatureLocked ? '解锁位置' : '锁定位置' }}</ElButton>
                <ElButton v-if="event?.canEdit" size="small" type="danger" plain :disabled="selectedFeatureHidden || selectedFeatureLocked || editMode === 'feature'" @click="features.compare(true)">删除要素</ElButton>
                <ElButton size="small" @click="editMode === 'feature' ? cancelEdit() : features.select()">{{ editMode === 'feature' ? '放弃修改' : '返回房间' }}</ElButton>
              </div>
              <p class="hint">空间检查：{{ spatialSummary }}。</p>
            </template>
          </VenueFeatureForm>
        </template>
        <template v-else-if="inspectorMode === '3d' && (selectedEntity || selectedObjects.length > 1 || inspectorPose || tableForm)">
          <h2>{{ selectedEntity?.name ?? (selectedObjects.length > 1 ? `已选 ${selectedObjects.length} 件物品` : '物品属性') }}</h2>
          <VenueSelectionSummary :inventory="selectedInventory"
                                 :primary-name="primarySelection?.name" :protection="selectedProtection" />
          <div class="three-inspector-note">
            <p class="hint">3D 观察 · 属性只读</p>
            <ElButton @click="returnToObjectEditor">{{ event?.canEdit ? '返回 2D 编辑' : '返回 2D' }}</ElButton>
          </div>
          <dl v-if="selectedEntity">
            <div><dt>物品尺寸</dt><dd>{{ selectedDimensions }}</dd></div>
            <div><dt>中心坐标</dt><dd>X {{ formatCoord(selectedEntity.x, 2) }} 米 · Z {{ formatCoord(selectedEntity.z, 2) }} 米</dd></div>
            <div v-if="selectedSeat"><dt>所选席位</dt><dd data-selected-seat :data-seat-id="selectedSeat.seatId">{{ selectedSeat.code }}</dd></div>
          </dl>
          <p v-if="transformForm || tableForm" class="hint">已保留未保存的属性输入，返回后可继续修改。</p>
        </template>
        <template v-else-if="selectedEntity || inspectorPose || inspectorTable">
          <h2 class="object-title" tabindex="-1">{{ selectedEntity?.name ?? '物品属性' }}</h2>
          <dl v-if="selectedSeat && !editMode">
            <div><dt>所选席位</dt><dd data-selected-seat :data-seat-id="selectedSeat.seatId">{{ selectedSeat.code }}</dd></div>
          </dl>
          <!-- 摘要只读取已确认选择；输入状态独立显示，候选或越界输入不会改写席数。 -->
          <VenueSelectionSummary v-if="selectedEntity" single :inventory="selectedInventory" :protection="selectedProtection" />
          <p v-if="selectedEntity && selectedSeatedOccupancy.assignedCount > 0" class="hint occupancy-warn" role="status">
            当前排座方案在此含 {{ selectedSeatedOccupancy.assignedCount }} 位已排嘉宾（锁 {{ selectedSeatedOccupancy.lockedCount }} 席）；删除或缩席后同步方案将转为待重排。
          </p>
          <div v-if="inspectorPose || inspectorTable" class="object-edit-state">
            <span>{{ editMode === 'transform' || editMode === 'table' ? '属性输入未预览' : '属性已确认' }}</span>
            <ElButton v-if="inspectorPose && editMode !== 'table'" size="small"
                      :disabled="busy || editMode !== 'transform'" @click="restoreObjectInput">还原并退出</ElButton>
          </div>
          <ElButton v-if="(editMode === 'transform' || editMode === 'table') && phase === 'conflict'" :disabled="busy" @click="reloadForReview">加载最新修订并保留输入</ElButton>
          <p v-if="(editMode === 'transform' || editMode === 'table') && previewIssue && !visibleTransformProblem" class="hint" role="status">{{ previewIssue }}</p>
          <VenueObjectForm v-if="inspectorPose" :key="'pose-' + selectedId" :model-value="inspectorPose"
                           :disabled="busy || phase !== 'ready' || editMode === 'table' || !selectedEntity || selectedEntity.locked"
                           :frozen="editMode === 'table'"
                           :can-preview="editMode === 'transform' && inspectorMode === '2d' && canPreview"
                           :repair="visibleTransformProblem?.repair?.changes"
                           :field-issue="visibleTransformProblem?.message" :invalid-fields="visibleTransformProblem?.fields" @update:model-value="inspectorPose = $event"
                           @preview="savePreviewDirectly">
            <template v-if="selectedEntity" #dimensions>
              <p class="object-dimensions">当前物品尺寸 {{ selectedDimensions }} · {{ selectedInventory.equipment ? '设备不产生席位' : `业务席位 ${selectedInventory.seats} 个` }}</p>
            </template>
          </VenueObjectForm>
          <details v-if="inspectorTable" :key="'table-' + selectedId" class="inline-table" :open="editMode === 'table' || undefined">
            <summary>{{ isEquipmentKind(selectedEntity?.kind) ? '设备尺寸配置' : '桌型、席位与编号' }}</summary>
            <VenueTableForm :model-value="inspectorTable" :round="selectedEntity?.kind === 'ROUND_TABLE'"
                            :equipment="isEquipmentKind(selectedEntity?.kind)" :single-row="selectedEntity?.kind === 'VIP_SOFA'"
                            :busy="busy" :disabled="busy || phase !== 'ready' || editMode === 'transform' || !selectedEntity || selectedEntity.locked"
                            :dirty="editMode === 'table'" :can-preview="editMode === 'table' && canPreview"
                            @update:model-value="inspectorTable = $event" @preview="savePreviewDirectly" @cancel="cancelEdit" />
          </details>
          <template v-if="selectedEntity && !editMode">
            <p v-if="selectionHidden" class="hint">所选分类已隐藏，选择与业务席位保留；先显示再编辑。</p>
            <ElButton v-if="selectionHidden" @click="revealSelection">显示所选物品分类</ElButton>
            <dl v-if="!inspectorPose">
              <div v-if="!inspectorPose"><dt>物品尺寸</dt><dd>{{ selectedDimensions }}</dd></div>
              <div v-if="!inspectorPose"><dt>中心坐标</dt><dd>X {{ formatCoord(selectedEntity.x, 2) }} 米 · Z {{ formatCoord(selectedEntity.z, 2) }} 米</dd></div>
              <div v-if="!inspectorPose"><dt>朝向</dt><dd>{{ angleLabel(selectedEntity.rotationY) }}°</dd></div>
            </dl>
            <p v-if="selectedEntity.locked" class="hint">物品已锁定。</p>
            <p v-else-if="!event?.canEdit" class="hint">当前活动只读。</p>
            <div v-if="event?.canEdit" class="object-action-grid">
              <ElButton v-if="!selectedEntity.locked" size="small" :disabled="selectionHidden" @click="saveSelectedAsCustomPreset">存为常用物品</ElButton>
              <ElButton size="small" data-start-batch :disabled="selectionHidden" @click="startBatch(selectedEntity.locked ? 'copy' : 'array')">{{ selectedEntity.locked ? '按偏移复制' : '复制与阵列' }}</ElButton>
              <ElButton v-if="selectedEntity.locked" size="small" :disabled="selectionHidden" @click="openShortcutBatch('unlock')">解锁物品</ElButton>
              <ElButton v-else size="small" :disabled="selectionHidden" @click="openShortcutBatch('lock')">锁定物品</ElButton>
              <ElButton v-if="!selectedEntity.locked" size="small" data-remove-object type="danger" plain
                        :disabled="selectionHidden || !!deleteIssue" @click="previewDelete">删除物品</ElButton>
            </div>
            <p v-if="event?.canEdit && !selectedEntity.locked && deleteIssue" class="hint">{{ deleteIssue }}</p>
            <details v-if="selectedEntity.anchors.length">
              <summary>查看席号</summary>
              <ul class="seat-codes"><li v-for="seat in selectedEntity.anchors" :key="seat.seatId">{{ seat.code }}</li></ul>
            </details>
            <ElButton @click="selectObject()">清空选择</ElButton>
          </template>
        </template>
        <template v-else-if="selectedObjects.length > 1">
          <h2 class="object-title" tabindex="-1">已选 {{ selectedObjects.length }} 件物品</h2>
          <p v-if="selectionHidden" class="hint">部分所选分类已隐藏，先显示再批量编辑。</p>
          <ElButton v-if="selectionHidden" @click="revealSelection">显示所选物品分类</ElButton>
          <VenueSelectionSummary :inventory="selectedInventory" :objects="selectedObjects"
                                 :primary-name="primarySelection?.name" :protection="selectedProtection" />
          <ElButton v-if="event?.canEdit && selectedHasLocks" :disabled="selectionHidden" @click="openShortcutBatch('unlock')">批量解锁所选</ElButton>
          <ElButton v-if="event?.canEdit && !selectionHidden" :disabled="busy" @click="createZoneFromSelection">以所选划定分区</ElButton>
          <ElButton @click="selectObject()">清空选择</ElButton>
        </template>
        <template v-else-if="room">
          <VenueRoomSummary :room="room" :can-configure="canEditRoom" :readonly="!event?.canEdit" :busy="lockedNavigation"
            :can-undo="!!state?.history?.undo && !pointerCopy" @configure="start('configure')" @undo="runHistory(true)" />
        </template>
        <template v-else>
          <h2>房间属性</h2>
          <p class="hint">选择草稿后查看尺寸和来源。</p>
        </template>
      </aside>
        <footer class="editor-status" role="status">
          <div class="editor-status-left">
            <span v-if="focused && event && !event.canEdit" class="focused-readonly">当前活动只读</span>
            <span :title="editorStatus">{{ editorStatus }}</span>
          </div>
        </footer>
      <VenueMeetingDialog v-if="editMode === 'meeting' && !candidate"
                          :input="meetingForm" :options="meetingOptions" :busy="busy" :error="error"
                          :conflict="phase === 'conflict'" :zones="zones"
                          :clear-summary="meetingClearSummary" :clearing="clearingMeeting"
                          @update="updateMeeting" @compare="compareMeeting" @choose="chooseMeeting"
                          @clear-and-compare="clearAndCompareMeeting"
                          @close="closeMeeting" @reload="reloadForReview" />
      <VenueTemplateInstanceDialog v-if="editMode === 'template-instance' && !candidate"
                                   :sources="instanceSources" :intent="instanceIntent" :busy="busy" :error="error"
                                   :conflict="phase === 'conflict'" :can-edit="!!event?.canEdit"
                                   @update="updateInstanceIntent" @preview="previewInstance"
                                   @reload="reloadTemplateInstance" @close="closeInstance" />
      <VenueTemplateDiffDialog v-if="showDifferences && instancePreview" :preview="instancePreview" @close="closeDifferences" />
      <VenueTemplateLibraryDialog v-if="templateView === 'library'" :list="templateList" :choice="templateChoice"
                                  :detail="templateDetail" :error="templateError" :busy="templateBusy"
                                  :can-edit="!!event?.canEdit" :has-room="!!room"
                                  :has-template-bindings="!!state?.document.templateBindings?.length"
                                  :can-save-table="!!selectedEntity && selectedEntity.anchors.length > 0"
                                  v-model:room-name="templateRoomName"
                                  @select="templates.select" @save="templates.startSave" @use="useTemplate"
                                  @open-sources="openTemplateSourcesFromLibrary" @close="closeTemplates" />
      <VenueTemplateSaveDialog v-else-if="templateView === 'save'" :input="templateInput"
                               :choices="templateList.filter(item => item.kind === templateSaveKind)"
                               :kind="templateSaveKind" :preview="templateSavePreview" :busy="templateBusy"
                               :phase="templatePhase" :error="templateError" @update="templates.update"
                               @preview="templates.previewSave" @confirm="templates.confirmSave" @retry="templates.confirmSave"
                               @back="templates.back" @close="closeTemplates" @reload="templates.reload" />
    </div>
    <VenueShortcutDialog v-if="shortcutHelpOpen" :can-edit="!!event?.canEdit" @close="closeShortcuts" />
    <VenueSceneInfoDialog
      v-if="sceneInfoOpen && room"
      :room="room"
      :revision="state?.revision"
      :spatial-summary="spatialSummary"
      @close="closeSceneInfo"
    />
    <VenueReviewVersionsDialog v-if="reviews.view.value" v-model:name="reviews.name.value"
      :items="reviews.items.value" :detail="reviews.detail.value" :current-revision="reviews.currentRevision.value"
      :can-edit="!!event?.canEdit" :busy="reviews.busy.value" :phase="reviews.phase.value" :error="reviews.error.value"
      :has-more="reviews.nextBeforeVersion.value !== null" @close="closeReviews" @create="reviews.create()"
      @retry="reviews.create(true)" @reload="reviews.reload" @refresh="reviews.refresh()"
      @more="reviews.refresh(true)" @select="reviews.select">
      <VenueReviewScene v-if="reviews.detail.value" :key="reviews.detail.value.summary.reviewId" :detail="reviews.detail.value" />
    </VenueReviewVersionsDialog>
    <VenueSpatialReportDialog v-if="reportView && state" :report="spatial.report.value" :current-revision="spatial.revision.value"
      :can-edit="!!event?.canEdit" :busy="spatial.busy.value" :error="spatial.error.value" :phase="spatial.phase.value"
      :present-kinds="state.document.features.map(item => item.kind)" :located-id="locatedIssueId"
      @close="closeReport" @run="spatial.run()" @retry="spatial.run(true)" @reload="spatial.reload"
      @locate="locateIssue" @input="inputForReport" />
    <VenueShowcaseDialog
      v-if="showcaseDialogOpen"
      :cases="showcaseCases"
      :events="events"
      :can-edit="!!event?.canEdit"
      :busy="showcaseBusy"
      :loading="showcaseLoading"
      :error="showcaseError"
      :locked-navigation="lockedNavigation"
      @close="closeShowcase"
      @retry="openShowcaseDialog"
      @generate="generateShowcase"
      @open-event="switchToShowcaseEvent"
    />
    <VenueH5PublishDialog
      v-if="h5PublishOpen"
      v-model:publish-name="h5PublishName"
      v-model:carry-over-assignments="h5CarryOverAssignments"
      :room-name="room?.name"
      :has-active-seating="Boolean(seatingWorkspace.plans.value.length || seatingWorkspace.activeReleaseId.value)"
      :busy="h5PublishBusy"
      :error="h5PublishError"
      :share-copied="h5ShareCopied"
      :preview-url="h5PreviewUrl"
      :result="h5PublishedResult"
      @close="closeH5Publish"
      @confirm="confirmPublishToH5"
      @copy-link="copyH5ShareLink"
      @go-seating="closeH5Publish(); workspaceTab = 'seating'"
    />
    </template>
  </div>
</template>

<style scoped>
.occupancy-warn {
  margin: 4px 0;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid #fcd34d;
  background: #fffbeb;
  color: #92400e;
  font-size: 12px;
  line-height: 1.45;
}
.venue-product:focus { outline:none; }
.venue-product { --product-header-height:54px; height:100dvh; overflow:hidden; background:#f6f8fc; color:#1c2840; font-size:14px; }
/*
 * 只读权限条与产品导航共用顶部占位，三栏和底部状态共享剩余高度。
 * 专注模式收起整个顶部区域，工作台仍提供退出与只读提示。
 */
.venue-product.readonly-workspace { --readonly-notice-height:36px; --product-header-height:calc(54px + var(--readonly-notice-height)); }
.venue-product.canvas-focused { --product-header-height:0px; }
.canvas-focused > .product-header { display:none; }
/*
 * 活动上下文和联调动作分居两侧，当前页面保持在整页中线。
 * 较窄时让活动选择器收缩，避免长活动名称挤动页面标记或退出入口。
 */
.product-header { display:flex; align-items:center; justify-content:space-between; gap:10px; box-sizing:border-box; width:100%; max-width:100%; height:54px; padding:0 16px; border-bottom:1px solid #dce5f2; background:rgba(255,255,255,0.96); overflow:hidden; }
.header-context,.header-actions { display:flex; align-items:center; gap:8px; min-width:0; }
.header-context { flex:1 1 auto; }
.header-context strong,.header-actions { white-space:nowrap; flex-shrink:0; }
.header-actions { justify-content:flex-end; flex:0 0 auto; }
.header-current { display:grid; place-items:center; align-self:stretch; padding-inline:8px; border-bottom:2px solid var(--blue); color:var(--blue); font-weight:600; white-space:nowrap; }
.header-tabs { display:flex; align-items:stretch; gap:8px; align-self:stretch; flex:0 0 auto; }
.header-tab { display:inline-flex; align-items:center; gap:5px; min-height:0; padding:0 8px; border:0; border-radius:0; border-bottom:2px solid transparent; background:transparent; color:#52617b; font-size:13.5px; font-weight:500; cursor:pointer; white-space:nowrap; }
.tab-badge { font-size:11px; padding:1px 6px; border-radius:999px; background:#e2e8f0; color:#334155; font-weight:600; }
.header-tab.active .tab-badge { background:#dbeafe; color:#1d4ed8; }
.header-tab:hover:not(:disabled) { color:var(--blue); background:transparent; }
.header-tab.active { border-bottom-color:var(--blue); color:var(--blue); font-weight:600; }
.header-tab:disabled { opacity:.5; cursor:not-allowed; }
.local-badge.is-mock { color:#0f766e; border-color:#5eead4; background:#f0fdfa; }
@media (max-width:1280px) {
  .product-header { gap:6px; padding:0 10px; }
  .product-header .activity-switch label { display:none; }
  .header-tabs { gap:4px; }
  .header-tab { padding:0 6px; font-size:13px; }
}
@media (max-width:760px) {
  .product-header { display:flex; flex-wrap:wrap; justify-content:space-between; height:auto; min-height:var(--product-header-height); gap:6px; padding:6px 8px; }
  .header-context,.header-actions { flex-wrap:wrap; gap:6px; }
  .header-current { padding-inline:0; white-space:nowrap; }
  .header-actions .local-badge { display:none; }
}
.product-header strong { display:flex; align-items:center; gap:8px; font-size:20px; }
.product-header strong svg { color:#4f5ecd; }
.product-header a { display:inline-flex; align-items:center; justify-content:center; height:var(--ui-control-h-md, 32px); min-height:var(--ui-control-h-md, 32px); padding:0 12px; border:1px solid #dce5f2; border-radius:var(--el-border-radius-base, 6px); background:#fff; color:#415372; font-size:13px; line-height:1; text-decoration:none; flex-shrink:0; box-sizing:border-box; }
.product-header a:hover { border-color:#9ebff0; color:var(--blue); background:#f5f9ff; }
.header-actions :deep(.el-button) { height:var(--ui-control-h-md, 32px); min-height:var(--ui-control-h-md, 32px); padding:0 12px; border-radius:var(--el-border-radius-base, 6px); font-size:13px; line-height:1; margin-left:0; }
.workspace-readonly-notice { display:flex; align-items:center; gap:10px; height:var(--readonly-notice-height); padding:0 16px; border-block-end:1px solid #dfc18d; background:#fff3df; color:#704d16; font-size:13px; }
.local-badge { color:#586a84; background:transparent; border:1px dashed #cbd5e1; border-radius:999px; padding:2px 8px; font-size:11px; }
.revision { color:#415372; background:#edf1f8; border-radius:6px; padding:4px 8px; font-size:12px; }
.readonly-badge { color:#92400e; background:#fef3c7; border-radius:6px; padding:4px 8px; font-size:12px; font-weight:600; }
/*
 * 正式编辑器独立分配顶栏以外的全部高度；显式清除旧原型同名类的min/max约束。
 * 底栏固定占一行，输入、选择和候选变化不会挤压绘图区或覆盖操作反馈。
 */
.workbench { display:grid; grid-template-columns:208px minmax(0,1fr) 272px; grid-template-rows:minmax(0,1fr) 32px; grid-template-areas:"library canvas inspector"; column-gap:8px; row-gap:6px; padding:6px 8px 0; box-sizing:border-box; background:#f3f6fb; height:calc(100dvh - var(--product-header-height)); min-height:0; max-height:none; }
.draft-list,.inspector { --inspector-pad-y:14px; --inspector-pad-x:14px; display:flex; flex-direction:column; gap:12px; min-width:0; padding:var(--inspector-pad-y) var(--inspector-pad-x); background:#ffffff; border:1px solid #dce5f2; border-radius:14px; box-shadow:0 8px 24px rgba(15, 23, 42, 0.05); height:100%; min-height:0; box-sizing:border-box; overflow:auto; }
.library-nav { display:flex; flex-wrap:wrap; gap:8px; }
.draft-list .placed-options { max-height:calc(100dvh - 260px); overflow:auto; padding-inline-end:4px; }
.library-nav :deep(.el-button + .el-button) { margin-left:0; }
.library-nav :deep(button[aria-pressed="true"]) { color:#3a50aa; background:#eef1ff; border-color:#8a9adb; }
.inspector h2 { font-size:16px; }
.inspector > h2.object-title { position:sticky; top:calc(var(--inspector-pad-y) * -1); z-index:2; margin:calc(var(--inspector-pad-y) * -1) calc(var(--inspector-pad-x) * -1) 0; padding:12px var(--inspector-pad-x) 8px; background:#ffffff; border-bottom:1px solid #eef2f8; }
/*
 * 上下文属性按“标签—事实”横向阅读，避免单选后每个事实各占两行。
 * 只约束只读摘要，不改变表单输入、确认候选或业务校验。
 */
.inspector dl > div { display:grid; grid-template-columns:76px minmax(0,1fr); align-items:baseline; gap:8px; margin-bottom:12px; }
.inspector dt { font-size:12px; color:#52617b; }
.inspector dl dd { margin:0; }
.draft-list ul { padding:0; margin:0; list-style:none; display:grid; gap:6px; }
.draft-list li button { justify-content:flex-start; width:100%; min-height:44px; height:auto; text-align:left; white-space:normal; overflow-wrap:anywhere; }
.draft-primary-actions { display:grid; gap:6px; }
.draft-primary-actions :deep(.el-button + .el-button) { margin-left:0; }
.draft-filter { margin-top:2px; }
.empty-event-stage { flex:1; min-height:0; display:grid; place-items:center; padding:24px; background:linear-gradient(180deg, #f8fafd 0%, #f1f5fb 100%); }
.empty-canvas-guide { display:grid; gap:10px; max-width:440px; padding:22px 24px; border:1px solid #dbe4f2; border-radius:16px; background:rgba(255,255,255,0.96); box-shadow:0 10px 28px rgba(15, 23, 42, 0.06); }
.empty-canvas-guide strong { font-size:16px; color:#17233d; }
.empty-canvas-guide p { margin:0; font-size:13px; color:#52617b; }
.empty-canvas-actions { display:flex; flex-wrap:wrap; justify-content:center; gap:8px; margin-top:4px; }
.empty-canvas-actions :deep(.el-button + .el-button) { margin-left:0; }
.placed-filter-status { display:grid; gap:4px; margin:0; }
.search-mode { display:flex; align-items:center; justify-content:space-between; font-size:12px; color:#52617b; }
.placed-selection-tools { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px; }
.placed-selection-tools :deep(.el-button) { margin:0; padding:0 6px; font-size:11px; min-width:0; }
/*
 * 选中标记只反映按钮状态，整行仍是单一点击/键盘目标。
 * 主选强调边缘，次选保持淡底，文字同时表明两者角色。
 */
.placed-options .placed-option { gap:8px; padding:5px 7px; min-height:38px; border-radius:4px; }
.placed-options .placed-option :deep(> span) { display:flex; align-items:center; gap:8px; min-width:0; }
.placed-options .placed-option[aria-pressed="true"] { background:#eef5ff; color:#263857; }
.placed-options .placed-option.primary-object { border-inline-start:2px solid var(--blue); background:#e7f0ff; }
.placed-check { flex:none; display:grid; place-items:center; width:14px; height:14px; border:1px solid #a9bad3; border-radius:3px; font-size:11px; }
.placed-option[aria-pressed="true"] .placed-check { background:var(--blue); border-color:var(--blue); color:#fff; }
.placed-role { color:#305a9d; }
.draft-entry { display:grid; gap:3px; }
.draft-entry small { color:#52627e; }
.draft-list .selected { background:#eef1ff; border-color:#8a9adb; }
.workspace { position:relative; display:flex; flex-direction:column; padding:0; min-width:0; height:100%; min-height:0; }
.workspace-heading { display:flex; align-items:center; gap:6px; flex-wrap:nowrap; min-width:0; max-width:100%; overflow:hidden; box-sizing:border-box; min-height:26px; margin-top:2px; margin-bottom:0; padding:2px 8px; background:#f8fafd; border:1px solid #e6edf7; border-radius:8px; }
.workspace-heading h1 { flex:0 1 auto; min-width:56px; max-width:180px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
@media (max-width: 1360px) {
  .workspace-heading { gap:5px; padding:2px 6px; }
}
.workspace-heading > .revision,.workspace-heading > .el-button { flex-shrink:0; }
.workspace .workspace-heading h1 { padding:3px 7px; border-radius:6px; background:#edf1f8; font-size:12px; font-weight:500; color:#415372; }
.workspace-heading .revision { padding:2px 6px; background:transparent; }
.inventory-detail { flex-shrink:0; white-space:nowrap; font-size:11px; color:#52617b; }
.editor-action-row { display:flex; align-items:center; gap:8px; min-height:28px; }
.editor-action-row > .el-button { margin-left:0; }
/*
 * 面板、快捷键和历史保持一个左对齐操作组，避免视线横跨整行。
 */
.editor-action-row > .history-menu { flex-shrink:0; }
.editor-status { grid-column:1 / -1; grid-row:2; margin:0 -8px; min-width:0; display:flex; align-items:center; justify-content:space-between; gap:10px; padding:0 14px; border-top:1px solid #dce5f2; background:rgba(255,255,255,0.96); color:#52617b; font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.editor-status-left { display:flex; align-items:center; min-width:0; overflow:hidden; text-overflow:ellipsis; }
.editor-status-left > span { min-width:0; overflow:hidden; text-overflow:ellipsis; }
.feature-footer-actions { display:flex; flex-wrap:wrap; gap:6px; margin-top:4px; padding-top:8px; border-top:1px solid #eef2f8; }
.feature-footer-actions :deep(.el-button) { flex:1 1 auto; min-width:0; margin:0; }
.object-action-grid { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:6px; }
.object-action-grid :deep(.el-button) { width:100%; margin:0; padding-inline:6px; }
.go-rules-btn { margin-left:auto; flex-shrink:0; }
.preview-badge { flex-shrink:0; color:#755515; font-size:12px; }
.history-actions { display:flex; flex-shrink:0; gap:6px; }
.history-actions :deep(.el-button) { max-width:144px; }
.history-actions :deep(.el-button span) { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.history-actions :deep(.el-button + .el-button) { margin-left:0; }
.venue-product h1 { margin:0; font-size:20px; }
.venue-product h2 { margin:0; font-size:15px; }
.inspector :deep(.el-button + .el-button) { margin-left:0; }
.venue-product :focus-visible:not([data-venue-entity]):not([data-rotation-handle]):not(.el-input__inner):not(.el-textarea__inner) { outline:2px solid var(--blue); outline-offset:2px; }
.venue-product :deep(.el-input__wrapper:has(> .el-input__inner:focus-visible)),
.venue-product :deep(.el-textarea__inner:focus-visible) { outline:2px solid var(--blue); outline-offset:1px; }
.venue-product :deep(.el-button--primary.is-disabled),
.venue-product :deep(.el-button--primary.is-disabled:hover) { --el-button-disabled-bg-color:#eef1f6; --el-button-disabled-border-color:#dde3ec; --el-button-disabled-text-color:#8693a8; }
/* 表单级输入问题：用暖红底色与左侧强调线与普通说明文字区分，位置仍在表单上方，不改变布局。 */
.form-issue { margin:0; padding:6px 8px; border-left:3px solid #c9505f; border-radius:4px; background:#fff2f3; color:#7b2634; }
.venue-product p { line-height:1.5; }
.venue-product dl { display:block; margin:0; }
.venue-product dd { margin:2px 0 10px; overflow-wrap:anywhere; }
.entity-list { display:grid; gap:8px; padding-inline-start:20px; max-height:35vh; overflow:auto; }
.entity-list :deep(button) { height:auto; min-height:32px; justify-content:flex-start; text-align:left; white-space:normal; overflow-wrap:anywhere; }
/* 可编辑坐标由字段承载，尺寸和席位仍取确认文档。 */
.object-dimensions { color:#52617b; font-size:12px; margin:0 0 4px; }
#venue-library-placement { min-width:0; max-width:100%; }
#venue-library-placement:empty { display:none; }
.numeric-placement { display:grid; gap:6px; min-width:0; max-width:100%; box-sizing:border-box; overflow:hidden; }
.numeric-placement-bar { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:6px; min-width:0; }
.numeric-placement-title { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:12px; font-weight:600; color:#17233d; }
.numeric-placement-details { display:grid; gap:6px; min-width:0; }
.numeric-placement-details summary { font-size:11px; color:#52617b; cursor:pointer; }
.numeric-placement h3,.numeric-placement p { margin:0; font-size:12px; }
#venue-library-placement .numeric-placement { padding:6px 8px; border:1px solid #dbe6f5; border-radius:8px; background:#f6f9fd; }
/* 左栏宽度固定；去掉通用表单外边距，保留物品卡和完成放置动作的可见空间。 */
#venue-library-placement :deep(.placement-form) { gap:8px; }
#venue-library-placement :deep(.coordinates label) { margin:0; }
#venue-library-placement :deep(.actions .el-button) { margin:0; min-height:32px; padding-inline:8px; }
.object-title { overflow-wrap:anywhere; }
.three-inspector-note { display:grid; gap:6px; padding:8px; background:#f2f6fc; }
.three-inspector-note .hint { margin:0; }
.inspector .three-candidate-facts { margin:0; }
.inspector .three-candidate-facts > div { margin-bottom:6px; }
.three-candidate-facts dd { overflow-wrap:anywhere; }
/*
 * 使用原生明细承载席位配置。折叠只隐藏控件，表单仍读取同一个父层输入；
 * 候选、取消和回焦路径仍由原编辑会话负责。
 */
.inline-table { padding:10px 12px; border:1px solid #e4ebf5; border-radius:12px; background:#f8fafd; }
.inline-table summary { font-size:13px; font-weight:600; color:#1e293b; cursor:pointer; }
.inline-table[open] summary { margin-bottom:10px; }
.object-edit-state { display:flex; align-items:center; justify-content:space-between; gap:6px; margin:0; padding:6px 10px; border-radius:10px; background:#f4f7fc; border:1px solid #e3ebf5; color:#485770; font-size:12px; font-weight:600; }
.object-edit-state :deep(.el-button),
.inspector :deep(> .el-button) { border-radius:8px; }
.batch-parameter-heading { margin:0; font-size:13px; }
.seat-codes { display:flex; flex-wrap:wrap; gap:6px; list-style:none; margin:8px 0; padding:0; }
.seat-codes li { background:#edf1f8; border-radius:4px; padding:3px 6px; overflow-wrap:anywhere; max-width:100%; }
.hint,.status { color:#485770; }
.status { min-height:1.5em; }
.error { padding:8px; border:1px solid #dba2ab; background:#fff2f3; color:#7b2634; border-radius:6px; }
/*
 * 候选锚定共享 2D/3D 视口，始终浮于画布底部。内容独立滚动，
 * 确认与结果恢复按钮保留在可见区域，不改变绘图区的宽高。
 */
.inline-candidate { display:contents; }
.floating-candidate { position:absolute; z-index:11; inset:auto 12px 12px; display:flex; flex-wrap:wrap; align-items:center; gap:8px 16px; padding:8px 12px; border:1.5px solid #96b7f0; border-radius:14px; background:rgba(237, 244, 255, 0.96); backdrop-filter:blur(10px); box-shadow:0 10px 28px rgba(15, 23, 42, 0.14); }
.transform-error { justify-content:space-between; background:rgba(255, 242, 243, 0.96); border-color:#dba2ab; color:#7b2634; }
.transform-error-actions { width:auto; margin-left:auto; flex-shrink:0; }
/*
 * 越界错误改为画布顶部居中的紧凑浮条：右栏字段已有行内错误，画布只需提示并给出定位入口。
 * 不再占据底部整条，以免盖住选中快捷条、鸟瞰入口和房间下缘；仍为浮层，不参与画布尺寸计算。
 */
.floating-candidate.transform-error { inset:10px auto auto 50%; transform:translateX(-50%); width:max-content; max-width:min(680px, calc(100% - 24px)); flex-wrap:nowrap; gap:8px 12px; padding:6px 10px; justify-content:flex-start; }
.floating-candidate.transform-error .candidate-content { flex:1 1 auto; max-height:28vh; }
.pointer-copy-bar { justify-content:space-between; }
.candidate-content { flex:1 1 220px; min-width:0; max-height:34vh; overflow:auto; display:grid; align-items:start; gap:4px; padding:2px 3px; }
.candidate-content p { margin:0; overflow-wrap:anywhere; }
.candidate-actions { display:flex; flex-wrap:wrap; flex:0 1 auto; min-width:0; max-width:100%; align-items:center; gap:6px; margin-left:auto; }
.candidate-actions :deep(.el-button) { margin-left:0; }
/*
 * 正常单选候选沿用原型的一行影响摘要。保留标题作为程序化焦点，
 * 将焦点环画在浮层上。展开及失败恢复继续按原内容高度布局。
 */
/*
 * 正常确认条的查看动作采用原型的小按钮尺寸。明细展开时，确认和取消
 * 继续靠上对齐，错误与未知写入沿用原有恢复区。
 */
.floating-candidate:has(.compact-object-candidate) { padding-block:8px; }
.floating-candidate:has(.compact-object-candidate .candidate-object-details[open]) .candidate-actions { align-self:flex-start; }
.compact-object-candidate { display:flex; flex-wrap:wrap; align-items:center; gap:4px 12px; }
.compact-object-candidate h2 { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
.floating-candidate:has(.compact-object-candidate h2:focus-visible) { outline:2px solid #2766dc; outline-offset:2px; }
.compact-object-candidate .candidate-object-details[open] { flex-basis:100%; }
/*
 * 折叠的位姿明细与影响摘要共用一行。只收缩名称，件数和席位影响保持可读；
 * 完整名称可通过标题和展开内容读取。展开及异常恢复沿用可滚动布局。
 */
.compact-transform-candidate:has(.candidate-object-details:not([open])) {
  display:grid; grid-template-columns:minmax(0,max-content) max-content max-content;
}
.compact-transform-candidate:has(.candidate-object-details:not([open])) .candidate-pose-summary strong {
  display:flex; white-space:pre;
}
.compact-transform-candidate:has(.candidate-object-details:not([open])) .candidate-object-name {
  overflow:hidden; text-overflow:ellipsis;
}
.candidate-fit { flex-shrink:0; }
.compact-object-candidate .candidate-fit { height:26px; min-height:26px; font-size:11px; }
.candidate-object-details summary { cursor:pointer; width:fit-content; max-width:100%; overflow-wrap:anywhere; }
.candidate-object-details .candidate-collapse,
.candidate-object-details[open] .candidate-expand { display:none; }
.candidate-object-details[open] .candidate-collapse { display:inline; }
.compact-object-candidate .candidate-object-details summary { list-style:none; padding:4px 8px; min-height:26px; border:1px solid #cbdcf4; border-radius:4px; background:#fff; font-size:11px; }
.compact-object-candidate .candidate-object-details summary::-webkit-details-marker { display:none; }
.workspace > .error.workspace-top-error { position:absolute; top:10px; left:50%; transform:translateX(-50%); max-width:calc(100% - 24px); margin:0; z-index:12; display:flex; align-items:center; gap:8px; padding:6px 12px; border:1px solid #fecaca; border-radius:8px; background:rgba(254, 242, 242, 0.96); color:#b91c1c; font-size:12px; box-shadow:0 4px 12px rgba(15,23,42,0.08); }
.error-dismiss-btn { border:0; background:transparent; color:#b91c1c; font-size:15px; line-height:1; min-height:0; padding:0 2px; cursor:pointer; }
.access { max-width:440px; margin:40px auto; padding:20px; border:1px solid #dbe2ee; border-radius:8px; background:#fff; }
.access-intro { text-wrap:balance; }
.access-hint { margin:0; font-size:12px; }
.access-form { display:grid; gap:8px; }
@media (min-width:1600px) { .workbench { --resource-width:268px; --inspector-width:316px; } }

/*
 * 折叠只移除布局占位，v-show保留表单与候选状态。
 * 属性栏收起时出现的确认候选浮在画布上，继续提供确认/取消与失败恢复。
 */
.workbench { --resource-width:256px; --inspector-width:292px; grid-template-columns:var(--resource-width) minmax(0,1fr) var(--inspector-width); grid-template-areas:"library canvas inspector"; }
.workbench.resources-hidden { grid-template-columns:minmax(0,1fr) var(--inspector-width); grid-template-areas:"canvas inspector"; }
.workbench.inspector-hidden { grid-template-columns:var(--resource-width) minmax(0,1fr); grid-template-areas:"library canvas"; }
.workbench.resources-hidden.inspector-hidden { grid-template-columns:minmax(0,1fr); grid-template-areas:"canvas"; }
.draft-list { grid-area:library; padding:0; gap:0; overflow:hidden; }
.rail-header { flex:none; display:flex; flex-direction:column; gap:8px; padding:10px 10px 9px; border-bottom:1px solid #edf2f8; background:#ffffff; }
.rail-body { flex:1; min-height:0; overflow:auto; display:flex; flex-direction:column; gap:8px; padding:10px; }
.draft-list-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.draft-list-head h2 { margin:0; font-size:14px; }
.three-mode-place-callout { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; padding:6px 8px; border:1px solid #dbeafe; border-radius:8px; background:#eff6ff; color:#1e40af; font-size:11.5px; font-weight:500; }
.three-mode-place-callout span { white-space:nowrap; }
.three-mode-place-callout :deep(.el-button) { flex:none; height:24px; min-height:24px; padding:0 8px; font-size:11px; border-radius:6px; margin:0; }
.library-footnote { margin:6px 0 2px; color:#8494ad; font-size:11px; line-height:1.4; text-align:center; }
.workspace { grid-area:canvas; }
.inspector { grid-area:inspector; }
.inspector :deep(.el-button.is-plain.is-disabled) { color:#a84952; border-color:#e8b9be; background-color:#fdf2f3; }
.workbench.inspector-hidden .inspector { position:fixed; right:16px; top:calc(var(--product-header-height) + 102px); width:272px; max-height:calc(100dvh - var(--product-header-height) - 126px); height:auto; z-index:20; border:1px solid #cbd6e6; border-radius:14px; box-shadow:0 10px 28px rgba(15, 23, 42, 0.12); }
.activity-switch { display:flex; align-items:center; gap:6px; width:clamp(150px, 18vw, 260px); min-width:0; }
/*
 * 顶栏标签是紧凑导航，不使用全局业务表单标签的纵向外边距。
 * 保持选择器在54px顶栏内，避免活动选择器覆盖工作台入口。
 */
.product-header .activity-switch label { margin:0; padding:0; min-height:0; font-size:12px; line-height:1.2; color:#52617b; white-space:nowrap; flex-shrink:0; }
.activity-switch :deep(.el-select__wrapper) { min-height:28px; }
/*
 * 统计行与绘图区留出和原型相同的分隔。画布上下边界只随工作区宽度和视图改变，
 * 位姿候选、确认浮层和输入错误沿用同一绘图区，不参与高度计算。
 */
.workspace { padding:0; }
.draft-list nav.library-nav { display:flex; gap:2px; padding:3px; border-bottom:0; border-radius:9px; background:#f1f5fa; }
.draft-list nav.library-nav :deep(.el-button) { flex:1; min-width:0; margin:0; height:29px; min-height:29px; padding:0 4px; font-size:12px; font-weight:500; border:0; border-radius:7px; background:transparent; color:#52617b; }
.draft-list nav.library-nav :deep([aria-pressed="true"]) { background:#ffffff; color:var(--blue); font-weight:600; border-bottom:0; box-shadow:0 1px 3px rgba(15, 23, 42, 0.08); }
.resource-actions { position:relative; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:5px; }
.resource-actions :deep(.el-button) { min-width:0; width:100%; margin:0; padding:0 8px; height:30px; min-height:30px; border-radius:8px; font-size:12px; }
.resource-actions [data-start-meeting] { grid-column:auto; }
.scene-management summary { padding-inline:10px; }
.resource-actions :deep(button[aria-pressed="true"]) { color:#3a50aa; background:#eef1ff; border-color:#8a9adb; font-weight:600; }
/*
 * 会场管理以按需浮层承载低频入口，不挤占缩略卡；原按钮DOM与引用保持，弹窗关闭后可回焦。
 * 菜单与资源栏右沿对齐，宽度受两列资源控件约束，避免被滚动容器裁掉。
 * 候选与忙碌时仍沿用各动作原有的禁用守卫。
 */
.scene-management { min-width:0; }
.scene-management summary { display:flex; align-items:center; justify-content:center; height:30px; border:1px solid #dbe2ee; border-radius:8px; background:#fff; color:#415372; font-size:12px; cursor:pointer; list-style:none; }
.scene-management summary:hover { border-color:#9ebff0; color:var(--blue); }
.scene-management summary::-webkit-details-marker { display:none; }
.scene-management summary svg { margin-left:4px; }
.management-menu { position:absolute; z-index:40; top:calc(100% + 4px); right:0; display:grid; gap:4px; width:174px; max-width:100%; box-sizing:border-box; padding:7px; border:1px solid #dce5f2; border-radius:12px; background:rgba(255,255,255,0.96); backdrop-filter:blur(10px); box-shadow:0 10px 28px rgba(15, 23, 42, 0.14); }
/*
 * 提示、连续放置与数值输入同属放置入口；保留传送目标，但空目标不占侧栏行高。
 * 宿主维持左栏滚动，卡片和画布的尺寸无需随输入区出现重新计算。
 */
.library-placement-controls { display:grid; gap:6px; min-width:0; max-width:100%; }
#venue-library-placement:empty { display:none; }
.library-guidance { margin:0; color:#52617b; font-size:12px; line-height:1.5; }
.library-guidance small { font-size:11px; }
.resource-search { display:grid; gap:6px; }
.object-zone-filter :deep(.el-select), .object-zone-filter :deep(.el-button) { width:100%; }
.object-zone-filter :deep(.el-select__wrapper), .object-zone-filter :deep(.el-button) { height:var(--ui-control-h-sm, 28px); min-height:var(--ui-control-h-sm, 28px); }
/*
 * 全局旧原型label使用三个:not选择器及12px外边距；显式限定工作台层级，避免其撑高搜索区。
 * 同时覆盖旧button的36px最小高度，紧凑工具声明的高度才能实际生效。
 */
.venue-product .draft-list .resource-search label { margin:0; padding:0; min-height:0; color:#52617b; font-size:12px; }
.resource-search :deep(.el-input__wrapper) { min-height:32px; border-radius:8px; }
.resource-search :deep(.el-input__inner) { height:30px; }
/* 快捷条沉底居中悬浮为玻璃胶囊，保留 2D/3D 上方空间与候选隔离。 */
.workspace :deep(.canvas-tools:has(.selection-shortcuts)) { padding:5px 10px; border-color:#dce5f2; border-radius:14px; box-shadow:0 8px 24px rgba(15, 23, 42, 0.1); }
/* 3D 单选快捷提示同样沉底居中，与 2D 快捷条保持一致视线位置。 */
.three-selection-shortcut { position:absolute; inset:auto auto 12px 50%; transform:translateX(-50%); width:max-content; max-width:calc(100% - 24px); display:flex; align-items:center; gap:6px; padding:5px 10px; border:1px solid #dce5f2; border-radius:14px; background:rgba(255,255,255,0.92); backdrop-filter:blur(10px); box-shadow:0 8px 24px rgba(15, 23, 42, 0.1); font-size:12px; }
.three-selection-shortcut strong { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.three-selection-shortcut span { flex:none; padding:3px 6px; background:#edf1f8; color:#52617b; border-radius:6px; }
.empty-selection-note { display:flex; align-items:center; flex-wrap:wrap; gap:6px 10px; max-width:100%; padding:2px 6px; background:transparent; color:#52617b; font-size:12px; line-height:1.45; }
.empty-selection-note strong { color:#1e293b; white-space:nowrap; }
.history-actions { gap:4px; }
.history-actions :deep(.el-button) { width:var(--ui-control-h-sm, 28px); height:var(--ui-control-h-sm, 28px); min-height:var(--ui-control-h-sm, 28px); padding:0; }
.editor-action-row :deep(.el-button),
.editor-action-row :deep(.panel-tools .el-button) { height:var(--ui-control-h-sm, 28px); min-height:var(--ui-control-h-sm, 28px); }
.editor-action-row { gap:4px; }
/*
 * 用实际工作区宽度合并工具行，侧栏折叠与专注共用同一条件。
 * 3D 机位组比 2D 操作组短，独立阈值给常用双栏视口留够按钮空间。
 */
.workspace { container:venue-workspace / inline-size; }
@container venue-workspace (min-width: 820px) {
  .workspace :deep(.viewport-chrome:has(> .view-toolbar.is-three)) {
    display:grid; grid-template-columns:minmax(0,1fr) auto; column-gap:8px; align-items:center;
  }
  .workspace :deep(.viewport-chrome > .workspace-heading),
  .workspace :deep(.viewport-chrome > .venue-three-toolbar) { grid-column:1 / -1; }
}
/*
 * 820–1040px 的 2D 工作区（1280–1440 视口且双栏展开）：把“面板/历史操作组”与“房间摘要”并为一行，
 * 画布上方由三行降为两行；分类明细在此区间折叠到 title，避免挤压空间检查状态。
 */
@container venue-workspace (width < 1120px) {
  .workspace :deep(.viewport-chrome:has(> .view-toolbar:not(.is-three))) {
    display:grid; grid-template-columns:auto minmax(0,1fr); column-gap:8px; align-items:center;
  }
  .workspace :deep(.viewport-chrome:has(> .view-toolbar:not(.is-three)) > .view-toolbar) { grid-column:1 / -1; }
  .workspace :deep(.viewport-chrome:has(> .view-toolbar:not(.is-three)) > .workspace-heading) { grid-column:2; }
  .workspace :deep(.viewport-chrome:has(> .view-toolbar:not(.is-three)) .inventory-detail) { display:none; }
}
@container venue-workspace (min-width: 1120px) {
  .workspace-heading { min-height:28px; }
  .workspace :deep(.viewport-chrome) {
    display:grid; grid-template-columns:minmax(0,1fr) auto; column-gap:8px; align-items:center;
  }
}
.confirmed-inventory { margin-inline-start:auto; display:flex; align-items:center; gap:6px; flex:0 1 auto; min-width:0; overflow:hidden; white-space:nowrap; }
.workspace-check-status { display:inline-flex; align-items:center; flex:0 1 auto; max-width:132px; min-width:0; white-space:nowrap; font-size:11px; color:#52617b; height:var(--ui-control-h-sm, 28px); min-height:var(--ui-control-h-sm, 28px); padding:0 6px; margin:0; }
.workspace-check-status :deep(span) { overflow:hidden; text-overflow:ellipsis; display:block; }
/*
 * 双栏窄视口按原型把 2D/3D 切换和面板、历史置于同一条次行。
 * 两行高度只随工作区宽度改变，选择、输入和候选保持同一画布边界。
 */
@container venue-workspace (660px <= width < 740px) {
  .workspace :deep(.viewport-chrome:has(> .view-toolbar:not(.is-three))) {
    display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; column-gap:4px;
  }
  .workspace-heading { grid-column:1 / -1; }
  .workspace :deep(.view-toolbar:not(.is-three)) { display:contents; }
  .workspace :deep(.view-toolbar:not(.is-three) > .view-command-tools) {
    grid-column:1 / -1; display:flex; align-items:center; flex-wrap:wrap; gap:4px; min-height:42px;
  }
  .workspace :deep(.view-toolbar:not(.is-three) > .view-modes) { justify-self:end; }
}
@container venue-workspace (min-width: 660px) {
  .confirmed-inventory { margin-inline:auto; }
  .workspace-check-status { display:inline-flex; align-items:center; flex:0 1 auto; max-width:190px; min-width:0; min-height:var(--ui-control-h-sm, 28px); height:var(--ui-control-h-sm, 28px); padding:0 8px; margin:0; }
  .workspace-check-status :deep(span) { overflow:hidden; text-overflow:ellipsis; display:block; }
}
.go-rules-btn { height:var(--ui-control-h-sm, 28px); min-height:var(--ui-control-h-sm, 28px); padding:0 10px; line-height:1; }
.workspace-heading .confirmed-totals { font-weight:700; color:#17233d; }
.workspace :deep(.view-toolbar .el-button) { height:32px; min-height:32px; }
.workspace :deep(.venue-viewport-toolbar .el-button) { padding:0 7px; }
.space-lock-toggle { display:inline-flex; align-items:center; gap:5px; }
.space-lock-toggle.locked { background:#eef1ff; border-color:#8a9adb; color:#3a50aa; }
.locked-drag-notice { position:absolute; top:10px; left:50%; transform:translateX(-50%); z-index:12; display:flex; align-items:center; justify-content:space-between; gap:12px; max-width:calc(100% - 24px); padding:6px 12px; border:1px solid #f0cf90; border-radius:10px; background:rgba(255, 251, 235, 0.96); color:#925812; font-size:12px; box-shadow:0 4px 12px rgba(15,23,42,0.08); }
.locked-drag-actions { display:flex; align-items:center; gap:6px; flex-shrink:0; }

/* 笔记本视口紧凑适配：压缩顶栏、工具条与侧栏内边距，优先留出中间画布可视高度与宽度。 */
@media (max-width: 1440px), (max-height: 820px) {
  .venue-product { --product-header-height:46px; }
  .venue-product.readonly-workspace { --product-header-height:calc(46px + var(--readonly-notice-height)); }
  .product-header { height:46px; padding:0 12px; }
  .product-header strong { font-size:17px; }
  .product-header a,
  .header-actions :deep(.el-button),
  .activity-switch :deep(.el-select__wrapper) { height:var(--ui-control-h-sm, 28px); min-height:var(--ui-control-h-sm, 28px); padding:0 10px; font-size:12px; }
  .workbench { padding:4px 6px 0; column-gap:6px; row-gap:4px; grid-template-rows:minmax(0,1fr) 22px; }
  /* 与短屏左右内边距匹配，避免切换 3D 时焦点将工作台横向滚动 2px。 */
  .editor-status { margin-inline:-6px; }
  .draft-list { padding:0; gap:0; border-radius:12px; }
  .inspector { --inspector-pad-y:10px; --inspector-pad-x:11px; padding:var(--inspector-pad-y) var(--inspector-pad-x); gap:9px; border-radius:12px; }
  .workspace :deep(.view-toolbar .el-button) { height:var(--ui-control-h-sm, 28px); min-height:var(--ui-control-h-sm, 28px); }
  .editor-action-row { min-height:var(--ui-control-h-sm, 28px); }
  .editor-action-row :deep(.el-button),
  .history-actions :deep(.el-button),
  .history-actions :deep(summary) { height:var(--ui-control-h-sm, 28px); min-height:var(--ui-control-h-sm, 28px); }
  .history-actions :deep(.el-button),
  .history-actions :deep(summary) { width:var(--ui-control-h-sm, 28px); }
  .workspace-heading { min-height:24px; padding:1px 6px; }
}
@media (max-width: 1380px) {
  .workbench { --resource-width:236px; --inspector-width:256px; }
}
@media (max-width: 1100px) {
  .workbench { --resource-width:190px; --inspector-width:256px; }
}
</style>
