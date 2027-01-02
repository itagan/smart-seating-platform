<script setup lang="ts">
import { isMockDataSource } from "../../shared/api-transport";
import { createUuid } from "../../shared/uuid";
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import H5BindDraftDialog from "./components/H5BindDraftDialog.vue";
import H5SdkCanvas2D from "./components/H5SdkCanvas2D.vue";
import type Canvas3D from "./components/H5Canvas3D.vue";
import H5LoginGate from "./components/H5LoginGate.vue";
import H5PublishDialog from "./components/H5PublishDialog.vue";
import H5SeatSheet from "./components/H5SeatSheet.vue";
import H5StatsDialog from "./components/H5StatsDialog.vue";
import { VanActionSheet, VanButton, VanConfigProvider, VanEmpty, VanSearch, VanTag } from "./lib/vant";
import { h5SeatingApi, SeatingHttpError } from "./lib/seating-api";
import {
  buildSeatingProjection,
  computeLegendCounts,
  findPeerSeats,
  findTableLockTargets,
  isVipPerson,
  nearestEntranceGuide,
  parseDeepLinkHash,
  pickRepresentativeTableSeat,
  searchPlanProjection,
  selectRepresentativeAttendeeSeat,
  stageDistanceMeters,
  summarizeTableSeats,
  type LegendFilter,
} from "./lib/seating-projection";
import type {
  DraftSummary,
  EventSummary,
  SeatLookupMatch,
  SeatingPlanCommand,
  SeatingPlanState,
  SeatingPlanSummary,
  SeatingReleaseDetail,
  SeatingReleaseSummary,
} from "./types/seating";

const roleMode = ref<"attendee" | "staff">("attendee");
const attendeeEventChoice = ref("venue-event-a");
const attendeeTicketInput = ref("");
const availableEventIds = ref<string[]>([]);
const availableEvents = ref<EventSummary[]>([]);
const isDesktopWide = ref(typeof window !== "undefined" ? window.innerWidth >= 900 : false);
function syncViewportWidth() {
  isDesktopWide.value = window.innerWidth >= 900;
}
function onGlobalKeyDown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    if (lookupOpen.value) { lookupOpen.value = false; return; }
    if (legendOpen.value) { legendOpen.value = false; return; }
    if (eventSheetOpen.value) { eventSheetOpen.value = false; return; }
    if (releaseSheetOpen.value) { releaseSheetOpen.value = false; return; }
    if (planSheetOpen.value) { planSheetOpen.value = false; return; }
    if (statsOpen.value) { statsOpen.value = false; return; }
  }
}

const authorization = ref("");
const signedIn = ref(false);
const busy = ref(false);
const authError = ref("");

const events = ref<EventSummary[]>([]);
const eventId = ref("");
const currentEvent = computed(() => events.value.find(item => item.eventId === eventId.value) ?? null);
const canEdit = computed(() => roleMode.value === "staff" && Boolean(currentEvent.value?.canEdit));
const activeRelease = computed(() => releases.value.find(r => r.releaseId === activeReleaseId.value) ?? null);
const hasUnpublishedChanges = computed(() => Boolean(
  roleMode.value === "staff" &&
  planState.value &&
  (!activeRelease.value ||
    activeRelease.value.planId !== planState.value.planId ||
    activeRelease.value.planRevision !== planState.value.planRevision),
));

const mode = ref<"release" | "plan">("release");
const releases = ref<SeatingReleaseSummary[]>([]);
const activeReleaseId = ref<string | null>(null);
const selectedReleaseId = ref<string>("");
const releaseDetail = ref<SeatingReleaseDetail | null>(null);
const noReleaseNotice = ref("");

const plans = ref<SeatingPlanSummary[]>([]);
const selectedPlanId = ref<string>("");
const planState = ref<SeatingPlanState | null>(null);

const drafts = ref<DraftSummary[]>([]);
const bindDraftOpen = ref(false);
const bindDraftId = ref("");
const bindPlanName = ref("");

const publishOpen = ref(false);
const publishName = ref("");

const statsOpen = ref(false);
const H5Canvas3D = shallowRef<typeof Canvas3D>();
const loading3D = ref(false);
const load3DError = ref("");
let viewRequest = 0;
const viewMode = ref<"2d" | "3d">("2d");
const lastAttendeeName = ref("张伟");
const theme = ref<"light" | "dark">("light");
const showZones = ref(true);
const legendOpen = ref(false);
const legendFilter = ref<LegendFilter>(null);

const searchQuery = ref("");
const lookupMatches = ref<readonly SeatLookupMatch[]>([]);
const lookupMeta = ref<{ total: number; truncated: boolean; releaseName: string; promptPickMe?: boolean } | null>(null);
const lookupOpen = ref(false);

const activeZoneId = ref<string | null>(null);
const mySeatId = ref<string | null>(null);
const selectedSeatId = ref<string | null>(null);
const swapSourceSeatId = ref<string | null>(null);
const pendingRecovery = ref<{ label: string; command: SeatingPlanCommand } | null>(null);
const conflictNotice = ref("");
const actionError = ref("");
const statusMessage = ref("");

const canvasRef = ref<InstanceType<typeof H5SdkCanvas2D> | InstanceType<typeof Canvas3D>>();

function handleSdk2DFallback(reason: string) {
  actionError.value = `SDK 2D 渲染不可用（${reason}），请刷新重试或切换 3D 视图。`;
}

const api = computed(() => (authorization.value ? h5SeatingApi(authorization.value) : null));

const activeDocument = computed(() =>
  mode.value === "release" ? releaseDetail.value?.document ?? null : planState.value?.document ?? null,
);

const projection = computed(() => {
  if (mode.value === "release" && releaseDetail.value) {
    return buildSeatingProjection(
      releaseDetail.value.document,
      releaseDetail.value.people,
      releaseDetail.value.assignments,
      releaseDetail.value.seatStates,
    );
  }
  if (mode.value === "plan" && planState.value) {
    return buildSeatingProjection(
      planState.value.document,
      planState.value.people,
      planState.value.assignments,
      planState.value.seatStates,
    );
  }
  return null;
});

const selectedSeat = computed(() =>
  selectedSeatId.value && projection.value ? (projection.value.seatById.get(selectedSeatId.value) ?? null) : null,
);

const selectedTableSummary = computed(() =>
  selectedSeat.value && projection.value ? summarizeTableSeats(projection.value, selectedSeat.value.entityId) : null,
);

const mySeat = computed(() =>
  mySeatId.value && projection.value ? (projection.value.seatById.get(mySeatId.value) ?? null) : null,
);

const peerSeats = computed(() =>
  roleMode.value === "attendee" && projection.value && selectedSeat.value
    ? findPeerSeats(projection.value, selectedSeat.value, 6)
    : [],
);

const peerSeatIds = computed(() => peerSeats.value.map(item => item.seatId));

const stageDistance = computed(() =>
  selectedSeat.value && activeDocument.value ? stageDistanceMeters(selectedSeat.value, activeDocument.value) : null,
);

const swapSourceSeat = computed(() =>
  swapSourceSeatId.value && projection.value ? (projection.value.seatById.get(swapSourceSeatId.value) ?? null) : null,
);

const entranceGuide = computed(() => {
  if (mode.value !== "release" || !selectedSeat.value || !activeDocument.value) return null;
  return nearestEntranceGuide(selectedSeat.value, activeDocument.value.features, activeDocument.value.entities);
});

const legendCounts = computed(() =>
  projection.value ? computeLegendCounts(projection.value.seats) : { available: 0, occupied: 0, vip: 0, locked: 0, disabled: 0 },
);

/** 图例中的 VIP 计数包含已锁定 VIP，与点击筛选及详情徽标口径一致。 */
const vipLegendCount = computed(() =>
  projection.value
    ? projection.value.seats.filter(s => !s.disabled && isVipPerson(s.person?.vipLevel)).length
    : 0,
);

const lastUndoAction = ref<{ label: string; build: (rev: number) => SeatingPlanCommand } | null>(null);
let undoTimer: ReturnType<typeof setTimeout> | null = null;
function clearUndoAction() {
  if (undoTimer) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
  lastUndoAction.value = null;
}
function recordUndoAction(label: string, build: (rev: number) => SeatingPlanCommand) {
  clearUndoAction();
  lastUndoAction.value = { label, build };
  undoTimer = setTimeout(() => {
    lastUndoAction.value = null;
    undoTimer = null;
  }, 10000);
}
async function executeUndoLast() {
  const undo = lastUndoAction.value;
  if (!undo || !planState.value || busy.value) return;
  clearUndoAction();
  await runPlanCommand(`撤销${undo.label}`, undo.build(planState.value.planRevision));
}

const shareUrl = computed(() => {
  if (!eventId.value || !selectedSeat.value) return "";
  return `${window.location.origin}${window.location.pathname}#event=${encodeURIComponent(eventId.value)}&seat=${encodeURIComponent(selectedSeat.value.seatId)}`;
});

const highlightedSeatIds = computed(() =>
  lookupOpen.value ? lookupMatches.value.map(item => item.seatId) : [],
);

const sheetVisible = computed(() => Boolean(selectedSeat.value || swapSourceSeat.value || pendingRecovery.value));
const overallOccupancyPct = computed(() => {
  if (!projection.value || !projection.value.totals.totalSeats) return 0;
  return Math.round((projection.value.totals.occupiedSeats / projection.value.totals.totalSeats) * 100);
});

function basicToken(user: string, pass: string): string {
  return `Basic ${btoa(unescape(encodeURIComponent(`${user}:${pass}`)))}`;
}

function resetSessionData() {
  viewRequest++;
  load3DError.value = "";
  loading3D.value = false;
  statusMessage.value = "";
  searchQuery.value = "";
  releases.value = [];
  activeReleaseId.value = null;
  selectedReleaseId.value = "";
  releaseDetail.value = null;
  noReleaseNotice.value = "";
  plans.value = [];
  selectedPlanId.value = "";
  planState.value = null;
  drafts.value = [];
  activeZoneId.value = null;
  mySeatId.value = null;
  selectedSeatId.value = null;
  swapSourceSeatId.value = null;
  pendingRecovery.value = null;
  conflictNotice.value = "";
  actionError.value = "";
  lookupMatches.value = [];
  lookupMeta.value = null;
  lookupOpen.value = false;
  legendFilter.value = null;
  attendeeTicketInput.value = "";
  clearUndoAction();
}

async function enterAsAttendee(options?: { query?: string; targetSeatId?: string; preferredEventId?: string }) {
  if (busy.value) return;
  // 必须在 loadEventContext() 调用 resetSessionData() 清空输入框前捕获初始查座词。
  const initialQuery = (options?.query ?? attendeeTicketInput.value).trim();
  busy.value = true;
  authError.value = "";
  roleMode.value = "attendee";
  const token = basicToken("viewer", "viewer-local");
  try {
    const client = h5SeatingApi(token);
    const list = await client.listEvents();
    authorization.value = token;
    events.value = list;
    availableEvents.value = list;
    availableEventIds.value = list.map(e => e.eventId);
    signedIn.value = true;
    const requestedEvent = options?.preferredEventId ?? attendeeEventChoice.value;
    const matchedEvent = requestedEvent ? list.find(e => e.eventId === requestedEvent) : list[0];
    if (requestedEvent && !matchedEvent) {
      signedIn.value = false;
      eventId.value = "";
      authError.value = "未找到指定活动或暂无查看权限，请向主办方核对最新查座链接。";
      return;
    }
    const pickedEvent = matchedEvent ?? list[0];
    eventId.value = pickedEvent?.eventId ?? "";
    if (!eventId.value) {
      authError.value = "未查到可访问的活动会场";
      return;
    }
    await loadEventContext();

    if (options?.targetSeatId) {
      if (projection.value?.seatById.has(options.targetSeatId)) {
        await setMySeatAndFocus(options.targetSeatId);
      } else {
        selectedSeatId.value = null;
        statusMessage.value = "未找到指定席位，请搜索您的姓名或票号确认座位。";
        await nextTick();
        canvasRef.value?.fitRoom();
      }
      return;
    }

    if (initialQuery) {
      searchQuery.value = initialQuery;
      await runAttendeeLookup(initialQuery);
    } else if (eventId.value === "venue-event-a" || eventId.value.startsWith("showcase-")) {
      pickRepresentativeSeat();
    } else {
      selectedSeatId.value = null;
      mySeatId.value = null;
      statusMessage.value = "请输入姓名、票号或席位号查找您的座位";
      await nextTick();
      canvasRef.value?.fitRoom();
    }
  } catch (error) {
    authError.value = error instanceof Error ? error.message : "连接服务失败";
    signedIn.value = false;
  } finally {
    busy.value = false;
  }
}

async function connectStaff(staffAccount: string, staffPassword: string) {
  if (!staffAccount.trim() || !staffPassword || busy.value) return;
  busy.value = true;
  authError.value = "";
  roleMode.value = "staff";
  const token = basicToken(staffAccount.trim(), staffPassword);
  try {
    const client = h5SeatingApi(token);
    const list = await client.listEvents();
    authorization.value = token;
    events.value = list;
    signedIn.value = true;
    eventId.value = list.find(e => e.eventId === "showcase-100")?.eventId ?? list[0]?.eventId ?? "";
    if (eventId.value) await loadEventContext();
  } catch (error) {
    authError.value = error instanceof Error ? error.message : "连接服务失败";
  } finally {
    busy.value = false;
  }
}

function disconnect() {
  authorization.value = "";
  signedIn.value = false;
  events.value = [];
  eventId.value = "";
  mode.value = "release";
  statusMessage.value = "";
  statsOpen.value = false;
  legendOpen.value = false;
  resetSessionData();
  if (window.location.hash) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  void probeAvailableEvents();
}

async function loadEventContext() {
  if (!api.value || !eventId.value) return;
  busy.value = true;
  resetSessionData();
  try {
    if (roleMode.value === "attendee") {
      const releaseList = await api.value.listReleases(eventId.value);
      releases.value = [...releaseList.items];
      activeReleaseId.value = releaseList.activeReleaseId;
      mode.value = "release";
      if (releaseList.activeReleaseId) {
        selectedReleaseId.value = releaseList.activeReleaseId;
        releaseDetail.value = await api.value.getActiveRelease(eventId.value);
        statusMessage.value = `${currentEvent.value?.name ?? "当前会场"} · 共 ${releaseDetail.value.summary.seatCount} 席`;
      } else {
        noReleaseNotice.value = "当前活动尚未发布正式排座版本，普通参会人无法查看草稿方案。";
      }
      return;
    }

    const keepPlanMode = roleMode.value === "staff" && mode.value === "plan";
    const [releaseList, planList, draftList] = await Promise.all([
      api.value.listReleases(eventId.value),
      api.value.listPlans(eventId.value),
      api.value.listDrafts(eventId.value),
    ]);
    releases.value = [...releaseList.items];
    activeReleaseId.value = releaseList.activeReleaseId;
    plans.value = planList;
    drafts.value = draftList;

    if (releaseList.activeReleaseId) {
      selectedReleaseId.value = releaseList.activeReleaseId;
      releaseDetail.value = await api.value.getActiveRelease(eventId.value);
      statusMessage.value = `已加载当前发布态「${releaseDetail.value.summary.name}」`;
    } else {
      noReleaseNotice.value = "当前活动尚未发布正式排座版本，查座与发布态视图不回退读取草稿。";
    }

    if (planList.length) {
      const activeRelPlanId = releaseDetail.value?.summary.planId
        ?? releases.value.find(r => r.releaseId === releaseList.activeReleaseId)?.planId;
      const preferredPlan = activeRelPlanId
        ? planList.find(p => p.planId === activeRelPlanId)
        : undefined;
      selectedPlanId.value = (preferredPlan ?? planList[0]).planId;
      planState.value = await api.value.getPlan(eventId.value, selectedPlanId.value);
    }

    if ((!releaseDetail.value || keepPlanMode) && planState.value && canEdit.value) {
      mode.value = "plan";
    } else {
      mode.value = "release";
    }
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : "加载活动排座数据失败";
  } finally {
    busy.value = false;
  }
}

async function setMySeatAndFocus(seatId: string) {
  const seat = projection.value?.seatById.get(seatId);
  if (!seat) return;
  if (seat.person?.name) {
    lastAttendeeName.value = seat.person.name;
  }
  mySeatId.value = seatId;
  selectedSeatId.value = seatId;
  activeZoneId.value = null;
  lookupOpen.value = false;
  statusMessage.value = `已为您定位我的座位：${seat.code}${seat.zoneName ? ` (${seat.zoneName})` : ""}`;
  await nextTick();
  canvasRef.value?.focusSeat(seatId);
}

/**
 * 切换不同规模示例会场时按“同名延续优先、VIP 第三席次之”的确定性策略定位示范参会人，
 * 保障 120 / 1,008 / 3,600 / 10,000 席位切换体验稳定可复现。
 */
function pickRepresentativeSeat() {
  if (!projection.value) return;
  const target = selectRepresentativeAttendeeSeat(projection.value, lastAttendeeName.value);
  if (target) {
    void setMySeatAndFocus(target.seatId);
    return;
  }
  statusMessage.value = `${currentEvent.value?.name ?? "当前会场"} · 共 ${projection.value.totals.totalSeats} 席（暂未分配具体参会人，可点选任意席位）`;
  void nextTick().then(() => canvasRef.value?.fitRoom());
}

/**
 * 首次请求立体视图才下载 Three.js。加载期间保留二维画布，
 * 操作者切回二维或活动改变后，迟到的模块不能再接管当前视图。
 */
async function switchViewMode(next: "2d" | "3d") {
  const request = ++viewRequest;
  load3DError.value = "";
  loading3D.value = false;
  if (viewMode.value === next) return;
  if (next === "3d" && !H5Canvas3D.value) {
    loading3D.value = true;
    try {
      const module = await import("./components/H5Canvas3D.vue");
      if (request !== viewRequest) return;
      H5Canvas3D.value = module.default;
    } catch {
      if (request === viewRequest) load3DError.value = "3D 加载失败，请刷新重试。";
      return;
    } finally {
      if (request === viewRequest) loading3D.value = false;
    }
  }
  viewMode.value = next;
  await nextTick();
  const focusId = selectedSeatId.value ?? mySeatId.value;
  if (focusId) {
    canvasRef.value?.focusSeat(focusId);
  } else {
    canvasRef.value?.fitRoom();
  }
}

const stageViewActive = ref(false);
const eventSheetOpen = ref(false);
const releaseSheetOpen = ref(false);
const planSheetOpen = ref(false);

const eventSheetActions = computed(() =>
  events.value.map(item => ({
    name: item.name,
    value: item.eventId,
    color: item.eventId === eventId.value ? "#1989fa" : undefined,
  })),
);

const releaseSheetActions = computed(() =>
  releases.value.map(rel => ({
    name: `${rel.releaseId === activeReleaseId.value ? "当前 " : "历史 "}v${rel.versionNumber} · ${rel.name}`,
    subname: `已排 ${rel.assignedCount} 人`,
    value: rel.releaseId,
    color: rel.releaseId === selectedReleaseId.value ? "#1989fa" : undefined,
  })),
);

const planSheetActions = computed(() =>
  plans.value.map(item => ({
    name: `${item.name} (r${item.planRevision})`,
    value: item.planId,
    color: item.planId === selectedPlanId.value ? "#1989fa" : undefined,
  })),
);

const selectedReleaseLabel = computed(() => {
  const rel = releases.value.find(r => r.releaseId === selectedReleaseId.value);
  return rel ? `v${rel.versionNumber} · ${rel.name}` : "选择版本";
});

const selectedPlanLabel = computed(() => {
  const p = plans.value.find(item => item.planId === selectedPlanId.value);
  return p ? `${p.name} (r${p.planRevision})` : "选择方案";
});

function onPickEvent(action: { value?: string }) {
  if (action.value && action.value !== eventId.value) {
    eventId.value = action.value;
    void onEventChange();
  }
  eventSheetOpen.value = false;
}

function onPickRelease(action: { value?: string }) {
  if (action.value) void selectRelease(action.value);
  releaseSheetOpen.value = false;
}

function onPickPlan(action: { value?: string }) {
  if (action.value) void selectPlan(action.value);
  planSheetOpen.value = false;
}
watch([viewMode, selectedSeatId], () => { stageViewActive.value = false; });

function triggerStageView() {
  const canvas = canvasRef.value;
  if (!canvas || !("stageView" in canvas)) return;
  const focusId = selectedSeatId.value ?? mySeatId.value;
  if (stageViewActive.value) {
    stageViewActive.value = false;
    if (focusId) canvas.focusSeat(focusId);
    else canvas.fitRoom();
    statusMessage.value = "已返回座位全景视角";
  } else {
    stageViewActive.value = true;
    canvas.stageView(focusId);
    statusMessage.value = "已切至从座位望向舞台视角（再点可返回）";
  }
}

function handleZoneToggleClick() {
  if (viewMode.value === "3d") {
    statusMessage.value = "分区叠层仅支持 2D 平面视图，点击「2D」即可查看。";
    return;
  }
  showZones.value = !showZones.value;
}

function handle3DFailed(reason: string) {
  viewMode.value = "2d";
  actionError.value = `当前设备暂不支持 3D WebGL 渲染（${reason}），已自动切回 2D 平面图。`;
}

function rankLookupMatches(matches: readonly SeatLookupMatch[], query: string): SeatLookupMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...matches];
  return [...matches].sort((a, b) => {
    const aTableHit = a.entityName.toLowerCase().includes(q) ? 1 : 0;
    const bTableHit = b.entityName.toLowerCase().includes(q) ? 1 : 0;
    if (aTableHit !== bTableHit) return bTableHit - aTableHit;
    const aPersonHit = a.name?.toLowerCase().includes(q) ? 1 : 0;
    const bPersonHit = b.name?.toLowerCase().includes(q) ? 1 : 0;
    return bPersonHit - aPersonHit;
  });
}

async function runAttendeeLookup(q: string) {
  if (!api.value || !eventId.value) return;
  if (!selectedReleaseId.value && !activeReleaseId.value) {
    actionError.value = "尚无已发布版本，无法执行查座";
    return;
  }
  const reply = await api.value.staffSeatLookup(eventId.value, q, selectedReleaseId.value || undefined);
  let matches: readonly SeatLookupMatch[] = Array.isArray(reply.matches) ? reply.matches : [];
  let total = typeof reply.totalMatches === "number" ? reply.totalMatches : matches.length;
  let truncated = Boolean(reply.truncated);
  if (!matches.length && projection.value) {
    const localMatches = searchPlanProjection(projection.value, q, 50);
    if (localMatches.length) {
      matches = localMatches;
      total = localMatches.length;
      truncated = localMatches.length >= 50;
    }
  }
  lookupMatches.value = rankLookupMatches(matches, q);
  lookupMeta.value = {
    total,
    truncated,
    releaseName: reply.releaseName,
    promptPickMe: matches.length > 1,
  };
  if (matches.length === 1) {
    if (!mySeatId.value) await setMySeatAndFocus(matches[0].seatId);
    else {
      selectedSeatId.value = matches[0].seatId;
      activeZoneId.value = matches[0].zoneId;
      await nextTick();
      canvasRef.value?.focusSeat(matches[0].seatId);
    }
  } else {
    lookupOpen.value = true;
    statusMessage.value = matches.length
      ? `查到 ${total} 处匹配（可点选具体座位）`
      : "未查到该姓名、票号或桌名，请核对关键词或联系现场签到台协助";
  }
}

async function switchMode(nextMode: "release" | "plan") {
  if (mode.value === nextMode || roleMode.value === "attendee") return;
  clearUndoAction();
  const previousSeatId = selectedSeatId.value;
  mode.value = nextMode;
  swapSourceSeatId.value = null;
  conflictNotice.value = "";
  actionError.value = "";
  lookupOpen.value = false;
  if (nextMode === "release") {
    if (api.value && eventId.value && !releaseDetail.value && activeReleaseId.value) {
      await selectRelease(activeReleaseId.value);
    } else if (releaseDetail.value) {
      statusMessage.value = `已加载当前发布态「${releaseDetail.value.summary.name}」`;
    }
  }
  if (nextMode === "plan") {
    if (api.value && eventId.value && selectedPlanId.value && !planState.value) {
      planState.value = await api.value.getPlan(eventId.value, selectedPlanId.value);
    }
    if (planState.value) {
      statusMessage.value = `已切换至方案「${planState.value.name}」· 修订 ${planState.value.planRevision}`;
    }
  }
  // 目标模式仍存在原席位时保留选中态，避免切换查看发布态↔轻量调座打断核对。
  if (previousSeatId && projection.value?.seatById.has(previousSeatId)) {
    selectedSeatId.value = previousSeatId;
  } else {
    selectedSeatId.value = null;
  }
}

async function selectRelease(relId: string) {
  if (!api.value || !eventId.value || !relId) return;
  busy.value = true;
  actionError.value = "";
  try {
    selectedReleaseId.value = relId;
    releaseDetail.value = await api.value.getRelease(eventId.value, relId);
    noReleaseNotice.value = "";
    selectedSeatId.value = null;
    mySeatId.value = null;
    statusMessage.value = `正在查看发布快照「${releaseDetail.value.summary.name}」`;
    await nextTick();
    if (roleMode.value === "attendee" && projection.value) {
      pickRepresentativeSeat();
    } else {
      canvasRef.value?.fitRoom();
    }
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : "加载发布版本失败";
  } finally {
    busy.value = false;
  }
}

function syncPlanSummary(state: SeatingPlanState) {
  const assignedCount = state.assignments.length;
  const totalSeats = state.document.entities.reduce((sum, entity) => sum + entity.anchors.length, 0);
  plans.value = plans.value.map(item =>
    item.planId === state.planId
      ? { ...item, name: state.name, planRevision: state.planRevision, assignedCount, totalSeats, updatedAt: state.updatedAt }
      : item,
  );
}

async function selectPlan(nextPlanId: string) {
  if (!api.value || !eventId.value || !nextPlanId) return;
  clearUndoAction();
  busy.value = true;
  actionError.value = "";
  conflictNotice.value = "";
  pendingRecovery.value = null;
  try {
    selectedPlanId.value = nextPlanId;
    planState.value = await api.value.getPlan(eventId.value, nextPlanId);
    syncPlanSummary(planState.value);
    selectedSeatId.value = null;
    swapSourceSeatId.value = null;
    statusMessage.value = `已切换至方案「${planState.value.name}」· 修订 ${planState.value.planRevision}`;
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : "加载排座方案失败";
  } finally {
    busy.value = false;
  }
}

async function reloadPlanLatest() {
  if (!api.value || !eventId.value || !selectedPlanId.value) return;
  busy.value = true;
  conflictNotice.value = "";
  try {
    planState.value = await api.value.getPlan(eventId.value, selectedPlanId.value);
    syncPlanSummary(planState.value);
    statusMessage.value = `已同步方案最新修订 ${planState.value.planRevision}`;
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : "同步最新方案失败";
  } finally {
    busy.value = false;
  }
}

async function runSearch() {
  const q = searchQuery.value.trim();
  if (!q) {
    lookupMatches.value = [];
    lookupMeta.value = null;
    lookupOpen.value = false;
    return;
  }
  actionError.value = "";
  if (mode.value === "release") {
    if (!api.value || !eventId.value) return;
    if (!selectedReleaseId.value && !activeReleaseId.value) {
      lookupMatches.value = [];
      lookupMeta.value = null;
      lookupOpen.value = false;
      actionError.value = "尚无已发布版本，无法执行正式查座";
      return;
    }
    busy.value = true;
    try {
      if (roleMode.value === "attendee") {
        await runAttendeeLookup(q);
      } else {
        const reply = await api.value.staffSeatLookup(eventId.value, q, selectedReleaseId.value || undefined);
        let matches: readonly SeatLookupMatch[] = Array.isArray(reply.matches) ? reply.matches : [];
        let total = typeof reply.totalMatches === "number" ? reply.totalMatches : matches.length;
        let truncated = Boolean(reply.truncated);
        if (!matches.length && projection.value) {
          const localMatches = searchPlanProjection(projection.value, q, 50);
          if (localMatches.length) {
            matches = localMatches;
            total = localMatches.length;
            truncated = localMatches.length >= 50;
          }
        }
        lookupMatches.value = rankLookupMatches(matches, q);
        lookupMeta.value = { total, truncated, releaseName: reply.releaseName };
        lookupOpen.value = true;
        if (matches.length === 1) {
          await focusMatch(matches[0]);
        }
      }
    } catch (error) {
      actionError.value = error instanceof Error ? error.message : "查座请求失败";
    } finally {
      busy.value = false;
    }
  } else if (projection.value) {
    const matches = searchPlanProjection(projection.value, q, 50);
    lookupMatches.value = rankLookupMatches(matches, q);
    lookupMeta.value = {
      total: matches.length,
      truncated: matches.length >= 50,
      releaseName: planState.value?.name ?? "当前方案",
    };
    lookupOpen.value = true;
    if (matches.length === 1) {
      await focusMatch(matches[0]);
    }
  }
}

async function focusMatch(match: SeatLookupMatch) {
  if (roleMode.value === "attendee" && !mySeatId.value) {
    await setMySeatAndFocus(match.seatId);
    return;
  }
  selectedSeatId.value = match.seatId;
  activeZoneId.value = match.zoneId;
  lookupOpen.value = false;
  await nextTick();
  canvasRef.value?.focusSeat(match.seatId);
}

async function jumpToSeat(seatId: string) {
  selectedSeatId.value = seatId;
  lookupOpen.value = false;
  const seat = projection.value?.seatById.get(seatId);
  if (seat) {
    statusMessage.value = seat.person
      ? `正在查看：${seat.person.name}（${seat.code}${seat.zoneName ? ` · ${seat.zoneName}` : ""}）`
      : `正在查看席位：${seat.code}${seat.zoneName ? ` · ${seat.zoneName}` : ""}`;
  }
  await nextTick();
  canvasRef.value?.focusSeat(seatId);
}

function selectUnzonedFromStats() {
  activeZoneId.value = null;
  statsOpen.value = false;
  const firstUnzoned = projection.value?.seats.find(s => !s.zoneId);
  if (firstUnzoned) {
    selectedSeatId.value = firstUnzoned.seatId;
    statusMessage.value = `已定位未分区桌台席位：${firstUnzoned.code}`;
    void nextTick().then(() => canvasRef.value?.focusSeat(firstUnzoned.seatId));
  } else {
    canvasRef.value?.fitRoom();
  }
}

function selectZoneChip(featureId: string | null) {
  activeZoneId.value = featureId;
  statsOpen.value = false;
  if (featureId) canvasRef.value?.focusZone(featureId);
  else canvasRef.value?.fitRoom();
}

function handleCanvasSelectSeat(seatId: string | null) {
  selectedSeatId.value = seatId;
  lookupOpen.value = false;
  if (seatId && activeZoneId.value && projection.value) {
    const seat = projection.value.seatById.get(seatId);
    if (seat && seat.zoneId !== activeZoneId.value) {
      activeZoneId.value = seat.zoneId;
      statusMessage.value = seat.zoneName ? `已切换至「${seat.zoneName}」` : "已切换至全场视图";
    }
  }
}

function handleCanvasSelectTable(entityId: string) {
  if (!projection.value) return;
  const rep = pickRepresentativeTableSeat(projection.value, entityId);
  if (!rep) return;
  handleCanvasSelectSeat(rep.seatId);
  statusMessage.value = `已选中「${rep.entityName}」`;
}

function toggleLegendFilter(next: LegendFilter) {
  legendFilter.value = legendFilter.value === next ? null : next;
}

function newCommandId(prefix: string) {
  return `${prefix}-${createUuid().slice(0, 12)}`;
}

async function runPlanCommand(
  label: string,
  command: SeatingPlanCommand,
  undoFactory?: () => ((rev: number) => SeatingPlanCommand) | null,
) {
  if (!api.value || !eventId.value || !selectedPlanId.value) return;
  const buildUndo = undoFactory?.() ?? null;
  busy.value = true;
  actionError.value = "";
  conflictNotice.value = "";
  try {
    const result = await api.value.executePlanCommand(eventId.value, selectedPlanId.value, command);
    planState.value = result.state;
    syncPlanSummary(result.state);
    pendingRecovery.value = null;
    if (command.type === "SwapSeats") swapSourceSeatId.value = null;
    if (buildUndo) recordUndoAction(label, buildUndo);
    statusMessage.value = `${label}已保存 · 方案修订 ${result.state.planRevision}`;
  } catch (error) {
    if (error instanceof SeatingHttpError) {
      if (error.status === 409 && error.code === "REVISION_CONFLICT") {
        clearUndoAction();
        conflictNotice.value = `${error.message}（当前服务端修订 ${error.currentRevision ?? "-"}）`;
        pendingRecovery.value = null;
      } else if (error.status >= 500 || error.retryable) {
        pendingRecovery.value = { label, command };
      } else {
        actionError.value = error.message;
      }
    } else {
      pendingRecovery.value = { label, command };
    }
  } finally {
    busy.value = false;
  }
}

async function lookupPendingCommand() {
  if (!api.value || !eventId.value || !selectedPlanId.value || !pendingRecovery.value) return;
  busy.value = true;
  actionError.value = "";
  try {
    const result = await api.value.lookupPlanCommand(
      eventId.value,
      selectedPlanId.value,
      pendingRecovery.value.command.commandId,
    );
    planState.value = result.state;
    syncPlanSummary(result.state);
    statusMessage.value = `已查回：${pendingRecovery.value.label}（修订 ${result.state.planRevision}）`;
    pendingRecovery.value = null;
  } catch (error) {
    if (error instanceof SeatingHttpError && error.status === 404) {
      actionError.value = "尚未查到该命令已落盘，可点击「原命令重试」安全重发。";
    } else {
      actionError.value = error instanceof Error ? error.message : "查回命令结果失败";
    }
  } finally {
    busy.value = false;
  }
}

async function retryPendingCommand() {
  if (!pendingRecovery.value) return;
  await runPlanCommand(pendingRecovery.value.label, pendingRecovery.value.command);
}

function handleAssign(personId: string, seatId: string) {
  if (!planState.value) return;
  void runPlanCommand("指派席位", {
    type: "AssignSeat",
    commandId: newCommandId("assign"),
    baseRevision: planState.value.planRevision,
    personId,
    seatId,
  }, () => (rev) => ({
    type: "UnassignSeat",
    commandId: newCommandId("unassign"),
    baseRevision: rev,
    seatId,
  }));
}

function handleUnassign(seatId: string) {
  if (!planState.value) return;
  const previousPersonId = projection.value?.seatById.get(seatId)?.person?.personId;
  void runPlanCommand("移出席位人员", {
    type: "UnassignSeat",
    commandId: newCommandId("unassign"),
    baseRevision: planState.value.planRevision,
    seatId,
  }, () => previousPersonId ? ((rev) => ({
    type: "AssignSeat",
    commandId: newCommandId("assign"),
    baseRevision: rev,
    personId: previousPersonId,
    seatId,
  })) : null);
}

function handleConfirmSwap(seatA: string, seatB: string) {
  if (!planState.value) return;
  void runPlanCommand("原子换座", {
    type: "SwapSeats",
    commandId: newCommandId("swap"),
    baseRevision: planState.value.planRevision,
    seatA,
    seatB,
  }, () => (rev) => ({
    type: "SwapSeats",
    commandId: newCommandId("swap"),
    baseRevision: rev,
    seatA,
    seatB,
  }));
}

function handleSetLocked(seatId: string, locked: boolean) {
  if (!planState.value) return;
  void runPlanCommand(locked ? "锁定席位" : "解除锁定", {
    type: "SetSeatLock",
    commandId: newCommandId("lock"),
    baseRevision: planState.value.planRevision,
    seatId,
    locked,
  }, () => (rev) => ({
    type: "SetSeatLock",
    commandId: newCommandId("lock"),
    baseRevision: rev,
    seatId,
    locked: !locked,
  }));
}

/**
 * 使用后端原子整桌命令 `AdjustTableSeats` 一次性锁定或解锁整桌席位，
 * 避免 4G 弱网下逐席循环请求导致半桌锁定状态不一致。
 */
async function handleSetTableLocked(entityId: string, locked: boolean) {
  if (!api.value || !eventId.value || !selectedPlanId.value || !planState.value || !projection.value) return;
  const targets = findTableLockTargets(projection.value, entityId, locked);
  if (!targets.length) {
    statusMessage.value = locked ? "本桌可用席位已全部锁定。" : "本桌暂无需要解锁的席位。";
    return;
  }
  clearUndoAction();
  busy.value = true;
  actionError.value = "";
  conflictNotice.value = "";
  try {
    let ruleRevision = 0;
    try {
      const ruleState = await api.value.getPlanRules(eventId.value, selectedPlanId.value);
      ruleRevision = typeof ruleState?.ruleRevision === "number" ? ruleState.ruleRevision : 0;
    } catch {
      ruleRevision = 0;
    }
    const current = planState.value;
    const command: SeatingPlanCommand = {
      type: "AdjustTableSeats",
      commandId: newCommandId(locked ? "tbllock" : "tblunlock"),
      baseRevision: current.planRevision,
      ruleRevision,
      people: current.people,
      entityId,
      action: locked ? "LOCK" : "UNLOCK",
      targets: targets.map((t) => ({
        seatId: t.seatId,
        personId: t.person?.personId ?? null,
        locked: t.locked,
      })),
    };
    const result = await api.value.executePlanCommand(eventId.value, selectedPlanId.value, command);
    planState.value = result.state;
    syncPlanSummary(result.state);
    pendingRecovery.value = null;
    statusMessage.value = `${locked ? "已原子锁定" : "已原子解锁"}本桌 ${targets.length} 个席位 · 方案修订 ${result.state.planRevision}`;
  } catch (error) {
    if (error instanceof SeatingHttpError && error.status === 409 && error.code === "REVISION_CONFLICT") {
      conflictNotice.value = `${error.message}（当前服务端修订 ${error.currentRevision ?? "-"}）`;
    } else {
      actionError.value = error instanceof Error ? error.message : "整桌批量锁定失败";
    }
  } finally {
    busy.value = false;
  }
}

/**
 * 现场临增嘉宾并立即入座：先创建活动人员，再刷新方案修订并执行 `AssignSeat` 落座。
 */
async function handleAddWalkInAndAssign(
  payload: { name: string; department: string; title: string; vipLevel: "STANDARD" | "VIP" },
  seatId: string,
) {
  if (!api.value || !eventId.value || !selectedPlanId.value || !planState.value || busy.value) return;
  busy.value = true;
  actionError.value = "";
  conflictNotice.value = "";
  try {
    const extId = `WALK-${Date.now().toString(36).toUpperCase().slice(-6)}`;
    const added = await api.value.addPerson(eventId.value, {
      commandId: newCommandId("walkin"),
      externalId: extId,
      name: payload.name,
      department: payload.department,
      title: payload.title,
      vipLevel: payload.vipLevel,
      status: "CONFIRMED",
      customFields: {},
    });
    const refreshed = await api.value.getPlan(eventId.value, selectedPlanId.value);
    planState.value = refreshed;
    syncPlanSummary(refreshed);
    const assignCmd: SeatingPlanCommand = {
      type: "AssignSeat",
      commandId: newCommandId("assign"),
      baseRevision: refreshed.planRevision,
      personId: added.person.personId,
      seatId,
    };
    const result = await api.value.executePlanCommand(eventId.value, selectedPlanId.value, assignCmd);
    planState.value = result.state;
    syncPlanSummary(result.state);
    statusMessage.value = `已临增「${added.person.name}」并入座 · 方案修订 ${result.state.planRevision}`;
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : "临增嘉宾并入座失败";
  } finally {
    busy.value = false;
  }
}

const publishDiffSummary = computed(() => {
  if (!projection.value) return "";
  const base = `已排 ${projection.value.totals.occupiedSeats} / ${projection.value.totals.totalSeats} 席 · 空闲 ${projection.value.totals.availableSeats} · 锁定 ${projection.value.totals.lockedSeats}`;
  const live = releaseDetail.value;
  const plan = planState.value;
  if (!live || !plan) return base;
  const oldByPerson = new Map(live.assignments.map((a) => [a.personId, a.seatId]));
  const newByPerson = new Map(plan.assignments.map((a) => [a.personId, a.seatId]));
  let added = 0;
  let moved = 0;
  let removed = 0;
  for (const [pid, seatId] of newByPerson.entries()) {
    const prev = oldByPerson.get(pid);
    if (!prev) added += 1;
    else if (prev !== seatId) moved += 1;
  }
  for (const pid of oldByPerson.keys()) {
    if (!newByPerson.has(pid)) removed += 1;
  }
  return `${base}｜相对当前生效版 v${live.summary.versionNumber}：新增 ${added} 人 · 换座 ${moved} 人 · 移出 ${removed} 人`;
});

function handleSetDisabled(seatId: string, disabled: boolean) {
  if (!planState.value) return;
  void runPlanCommand(disabled ? "设为不可用" : "恢复席位可用", {
    type: "SetSeatDisabled",
    commandId: newCommandId("disable"),
    baseRevision: planState.value.planRevision,
    seatId,
    disabled,
  }, () => (rev) => ({
    type: "SetSeatDisabled",
    commandId: newCommandId("disable"),
    baseRevision: rev,
    seatId,
    disabled: !disabled,
  }));
}

function openPublishDialog() {
  if (!planState.value) return;
  publishName.value = `现场发布版 r${planState.value.planRevision}`;
  publishOpen.value = true;
}

async function confirmPublishRelease() {
  if (!api.value || !eventId.value || !planState.value || !publishName.value.trim()) return;
  busy.value = true;
  actionError.value = "";
  try {
    const commandId = newCommandId("pub");
    const releaseId = `rel-${createUuid().slice(0, 10)}`;
    const detail = await api.value.publishRelease(eventId.value, {
      releaseId,
      commandId,
      planId: planState.value.planId,
      baseRevision: planState.value.planRevision,
      name: publishName.value.trim(),
    });
    const list = await api.value.listReleases(eventId.value);
    releases.value = [...list.items];
    activeReleaseId.value = list.activeReleaseId;
    selectedReleaseId.value = detail.summary.releaseId;
    releaseDetail.value = detail;
    noReleaseNotice.value = "";
    publishOpen.value = false;
    statusMessage.value = `已发布版本「${detail.summary.name}」并切换为当前生效查座版本`;
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : "发布版本失败";
  } finally {
    busy.value = false;
  }
}

function openBindDraftDialog() {
  bindDraftId.value = drafts.value[0]?.draftId ?? "";
  const firstDraft = drafts.value[0];
  bindPlanName.value = firstDraft ? `${firstDraft.roomName} · 现场调座` : "";
  bindDraftOpen.value = true;
}

async function confirmCreatePlan() {
  if (!api.value || !eventId.value || !bindDraftId.value || !bindPlanName.value.trim()) return;
  busy.value = true;
  actionError.value = "";
  try {
    const commandId = newCommandId("mkplan");
    const planId = `plan-${createUuid().slice(0, 8)}`;
    const result = await api.value.createPlan(
      eventId.value,
      {
        planId,
        commandId,
        draftId: bindDraftId.value,
        name: bindPlanName.value.trim(),
      },
      { carryOverAssignments: true, sourcePlanId: planState.value?.planId },
    );
    plans.value = await api.value.listPlans(eventId.value);
    selectedPlanId.value = result.state.planId;
    planState.value = result.state;
    mode.value = "plan";
    bindDraftOpen.value = false;
    statusMessage.value = `已绑定会场草稿并创建排座方案「${result.state.name}」（已延续 ${result.state.assignments.length} 人）`;
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : "创建排座方案失败";
  } finally {
    busy.value = false;
  }
}

/**
 * 仅在用户选择会场时加载。登录与深链接各自等待数据返回后再定位，
 * 避免监听同一 eventId 产生第二次请求并覆盖指定席位。
 */
async function onEventChange() {
  if (signedIn.value && eventId.value) {
    await loadEventContext();
    if (roleMode.value === "attendee" && projection.value) {
      pickRepresentativeSeat();
    }
  }
}

function applyHashDeepLink() {
  const deep = parseDeepLinkHash(window.location.hash);
  if (deep.eventId) attendeeEventChoice.value = deep.eventId;
  if (deep.ticket) attendeeTicketInput.value = deep.ticket;
  if (deep.eventId && deep.seatId) {
    void enterAsAttendee({ preferredEventId: deep.eventId, targetSeatId: deep.seatId });
  } else if (deep.ticket) {
    void enterAsAttendee({ preferredEventId: deep.eventId, query: deep.ticket });
  } else if (deep.eventId) {
    if (!signedIn.value || roleMode.value === "attendee") {
      void enterAsAttendee({ preferredEventId: deep.eventId });
    } else if (deep.eventId !== eventId.value) {
      if (events.value.some(e => e.eventId === deep.eventId)) {
        eventId.value = deep.eventId;
        void loadEventContext();
      } else {
        actionError.value = "未找到指定活动或暂无查看权限。";
      }
    }
  }
}

async function probeAvailableEvents() {
  try {
    const list = await h5SeatingApi(basicToken("viewer", "viewer-local")).listEvents();
    availableEvents.value = list;
    const ids = list.map(e => e.eventId);
    availableEventIds.value = ids;
    if (ids.length && !ids.includes(attendeeEventChoice.value)) {
      attendeeEventChoice.value = ids[0];
    }
  } catch {
    // 探测失败保留默认选项，提交时再由登录提示兜底
  }
}

onMounted(() => {
  syncViewportWidth();
  window.addEventListener("resize", syncViewportWidth);
  window.addEventListener("keydown", onGlobalKeyDown);
  applyHashDeepLink();
  if (isMockDataSource() && !signedIn.value) {
    /* 静态演示模式免登录直接进入演示会场查座视角。 */
    void enterAsAttendee({ preferredEventId: "showcase-summit-2027" });
  } else if (!signedIn.value) {
    void probeAvailableEvents();
  }
  window.addEventListener("hashchange", applyHashDeepLink);
});

watch(
  [signedIn, roleMode, eventId, selectedSeatId],
  ([authed, role, evId, seatId]) => {
    if (!authed || !evId) return;
    const params = new URLSearchParams();
    params.set("event", evId);
    if (role === "attendee" && seatId) params.set("seat", seatId);
    const nextHash = `#${params.toString()}`;
    if (window.location.hash !== nextHash) {
      history.replaceState(null, "", nextHash);
    }
  },
);

watch(
  theme,
  (value) => {
    document.documentElement.classList.toggle("h5-dark", value === "dark");
    // 同步 Vant 暗黑主题类至根节点，确保 teleport="body" 的弹窗/底部抽屉正确切换暗色。
    document.documentElement.classList.toggle("van-theme-dark", value === "dark");
  },
  { immediate: true },
);

onUnmounted(() => {
  viewRequest++;
  clearUndoAction();
  document.documentElement.classList.remove("h5-dark");
  document.documentElement.classList.remove("van-theme-dark");
  window.removeEventListener("resize", syncViewportWidth);
  window.removeEventListener("keydown", onGlobalKeyDown);
  window.removeEventListener("hashchange", applyHashDeepLink);
});
</script>

<template>
  <VanConfigProvider :theme="theme" class="h5-root" :class="theme === 'dark' ? 'is-dark' : 'is-light'">
    <H5LoginGate
      v-if="!signedIn"
      v-model:event-choice="attendeeEventChoice"
      v-model:ticket-input="attendeeTicketInput"
      :theme="theme"
      :busy="busy"
      :auth-error="authError"
      :available-events="availableEvents"
      :available-event-ids="availableEventIds"
      @toggle-theme="theme = theme === 'dark' ? 'light' : 'dark'"
      @clear-auth-error="authError = ''"
      @enter-attendee="enterAsAttendee($event)"
      @connect-staff="connectStaff"
    />

    <!-- 已登录 H5 主界面 -->
    <div v-else class="h5-shell">
      <header class="h5-topbar">
        <div class="topbar-row">
          <div class="event-select">
            <button
              type="button"
              class="van-picker-pill"
              aria-label="当前会场"
              :disabled="busy"
              @click="eventSheetOpen = true"
            >
              <span>{{ currentEvent?.name ?? "选择会场" }}</span>
              <span class="pill-caret" aria-hidden="true">▾</span>
            </button>
          </div>
          <nav v-if="roleMode === 'staff'" class="mode-pills" aria-label="视图模式">
            <button
              type="button"
              :aria-pressed="mode === 'release'"
              @click="switchMode('release')"
            >
              查看发布态
            </button>
            <button
              type="button"
              :aria-pressed="mode === 'plan'"
              @click="switchMode('plan')"
            >
              {{ canEdit ? "轻量调座" : "方案只读" }}
            </button>
          </nav>
          <button
            type="button"
            class="top-icon-btn"
            :title="theme === 'dark' ? '切到浅色画布' : '切到夜间深色画布'"
            aria-label="切换主题"
            @click="theme = theme === 'dark' ? 'light' : 'dark'"
          >
            ◐
          </button>
          <VanButton size="small" @click="disconnect">{{ roleMode === "attendee" ? "👤 换身份" : "退出" }}</VanButton>
        </div>

        <div class="search-row">
          <form class="search-form" @submit.prevent="runSearch">
            <VanSearch
              v-model="searchQuery"
              shape="round"
              clearable
              show-action
              class="h5-van-search"
              maxlength="80"
              :placeholder="roleMode === 'attendee' ? '搜姓名 / 票号 / 席位' : '搜姓名 / 工号 / 部门 / 席号…'"
              aria-label="搜索人员或席位"
              @search="runSearch"
              @clear="lookupOpen = false; lookupMatches = []"
            >
              <template #action>
                <VanButton native-type="submit" size="small" type="primary" :disabled="busy || !searchQuery.trim()">查找</VanButton>
              </template>
            </VanSearch>
          </form>

          <button
            v-if="roleMode === 'attendee' && mySeat"
            type="button"
            class="my-pill-btn"
            @click="setMySeatAndFocus(mySeat.seatId)"
          >
            📍 {{ mySeat.code }}
          </button>

          <div v-else-if="roleMode === 'staff' && mode === 'release' && releases.length" class="version-pick">
            <button
              type="button"
              class="van-picker-pill"
              aria-label="选择发布版本"
              :disabled="busy"
              @click="releaseSheetOpen = true"
            >
              <span>{{ selectedReleaseLabel }}</span>
              <span class="pill-caret" aria-hidden="true">▾</span>
            </button>
          </div>
          <div v-else-if="roleMode === 'staff' && mode === 'plan'" class="plan-bar-actions">
            <button
              v-if="plans.length"
              type="button"
              class="van-picker-pill"
              aria-label="选择排座方案"
              :disabled="busy"
              @click="planSheetOpen = true"
            >
              <span>{{ selectedPlanLabel }}</span>
              <span class="pill-caret" aria-hidden="true">▾</span>
            </button>
            <VanButton v-if="canEdit && drafts.length" size="small" :disabled="busy" @click="openBindDraftDialog">
              绑定草稿
            </VanButton>
            <VanButton
              v-if="canEdit && planState"
              size="small"
              :type="hasUnpublishedChanges ? 'warning' : 'primary'"
              :disabled="busy"
              @click="openPublishDialog"
            >
              {{ hasUnpublishedChanges ? "发布新版 · 待同步" : "发布新版" }}
            </VanButton>
          </div>
        </div>

        <!-- 分区快跳条（精简展示，不拥挤） -->
        <div v-if="projection" class="zone-strip">
          <div v-if="roleMode === 'staff'" class="stats-pill" aria-label="席位统计">
            <strong>{{ projection.totals.occupiedSeats }}</strong>/{{ projection.totals.totalSeats }}
            <button
              type="button"
              class="stats-empty-btn"
              :class="{ active: legendFilter === 'available' }"
              :aria-pressed="legendFilter === 'available'"
              title="点击高亮空座"
              @click="toggleLegendFilter('available')"
            >
              空 {{ projection.totals.availableSeats }}
            </button>
            <span v-if="projection.totals.disabledSeats">· 不可用 {{ projection.totals.disabledSeats }}</span>
          </div>
          <button
            type="button"
            class="zone-chip"
            :aria-pressed="activeZoneId === null"
            @click="selectZoneChip(null)"
          >
            全场 ({{ projection.totals.totalSeats }}席)
          </button>
          <button
            v-for="zone in projection.zones"
            :key="zone.featureId"
            type="button"
            class="zone-chip"
            :aria-pressed="activeZoneId === zone.featureId"
            @click="selectZoneChip(zone.featureId)"
          >
            {{ zone.name }}
          </button>
        </div>
      </header>

      <!-- 搜索与同名消歧结果浮窗 -->
      <section v-if="lookupOpen" class="lookup-dropdown" aria-label="查座匹配结果">
        <header class="lookup-head">
          <span>
            {{ lookupMeta?.promptPickMe ? "请点选确认哪一位是您" : lookupMeta?.releaseName }} · 命中 {{ lookupMeta?.total ?? 0 }} 条
            <template v-if="lookupMeta?.truncated">（仅显前 50 条）</template>
          </span>
          <button type="button" class="lookup-close" @click="lookupOpen = false">收起</button>
        </header>
        <ul v-if="lookupMatches.length" class="lookup-list">
          <li v-for="item in lookupMatches" :key="`${item.seatId}:${item.personId ?? ''}`">
            <button type="button" class="lookup-item" @click="focusMatch(item)">
              <div class="lookup-main">
                <strong>{{ item.name ?? "空席" }}</strong>
                <VanTag v-if="item.ambiguous" type="warning" round>同名 {{ item.sameNameCount }} 人 · 核对部门</VanTag>
                <span class="seat-badge">{{ item.seatCode }}</span>
              </div>
              <small>
                {{ item.externalId ? `${item.externalId} · ` : "" }}{{ item.department ? `${item.department} · ` : "" }}
                {{ item.entityName }}{{ item.zoneName ? ` · ${item.zoneName}` : "" }}
              </small>
            </button>
          </li>
        </ul>
        <p v-else class="lookup-empty">暂未查到您的座位号，可能尚未完成分座。请携带报名信息前往签到台或联系现场工作人员协助安排。</p>
      </section>

      <main class="h5-stage">
        <div
          v-if="!sheetVisible && (actionError || conflictNotice)"
          class="stage-global-alert"
          :class="{ 'is-conflict': !!conflictNotice && !actionError }"
          role="alert"
        >
          <span>{{ actionError || conflictNotice }}</span>
          <button
            type="button"
            class="stage-alert-close"
            aria-label="关闭提示"
            @click="actionError = ''; conflictNotice = ''"
          >×</button>
        </div>
        <template v-if="activeDocument && projection">
          <H5SdkCanvas2D
            v-if="viewMode === '2d'"
            ref="canvasRef"
            :document="activeDocument"
            :seats="projection.seats"
            :selected-seat-id="selectedSeatId"
            :my-seat-id="mySeatId"
            :peer-seat-ids="peerSeatIds"
            :swap-source-seat-id="swapSourceSeatId"
            :highlighted-seat-ids="highlightedSeatIds"
            :active-zone-id="activeZoneId"
            :entrance-guide="entranceGuide"
            :theme="theme"
            :show-zones="showZones"
            :legend-filter="legendFilter"
            :bottom-inset="sheetVisible && !isDesktopWide ? 260 : 0"
            @select-seat="handleCanvasSelectSeat"
            @select-table="handleCanvasSelectTable"
            @fallback="handleSdk2DFallback"
          />
          <H5Canvas3D
            v-else
            ref="canvasRef"
            :document="activeDocument"
            :seats="projection.seats"
            :selected-seat-id="selectedSeatId"
            :my-seat-id="mySeatId"
            :peer-seat-ids="peerSeatIds"
            :swap-source-seat-id="swapSourceSeatId"
            :highlighted-seat-ids="highlightedSeatIds"
            :active-zone-id="activeZoneId"
            :entrance-guide="entranceGuide"
            :theme="theme"
            :show-zones="showZones"
            :legend-filter="legendFilter"
            :bottom-inset="sheetVisible && !isDesktopWide ? 260 : 0"
            @select-seat="handleCanvasSelectSeat"
            @failed="handle3DFailed"
          />
          <div v-if="loading3D" class="stage-3d-loading" role="status">正在加载 3D 立体视图…</div>

          <!-- 右侧浮动操控条（复刻原型 .fc 工具栏 + 2D/3D 立体看台切换，单手拇指易触达） -->
          <div class="fc-bar" role="group" aria-label="画布导览控制" @pointerdown.stop @pointerup.stop>
            <div class="view-mode-switch" role="group" aria-label="切换平面 2D 与立体 3D">
              <button
                type="button"
                :class="{ active: viewMode === '2d' }"
                :aria-pressed="viewMode === '2d'"
                @click="switchViewMode('2d')"
              >
                2D
              </button>
              <button
                type="button"
                :class="{ active: viewMode === '3d' }"
                :disabled="loading3D"
                :aria-busy="loading3D"
                :aria-pressed="viewMode === '3d'"
                @click="switchViewMode('3d')"
              >
                3D
              </button>
            </div>
            <button
              v-if="viewMode === '3d' && (selectedSeat || mySeat)"
              type="button"
              :class="{ active: stageViewActive }"
              :aria-pressed="stageViewActive"
              aria-label="从当前席位看舞台视角"
              :title="stageViewActive ? '返回座位全景视角' : '从座位望向舞台'"
              @click="triggerStageView"
            >
              视角
            </button>
            <button
              type="button"
              :class="{ active: showZones && viewMode === '2d', 'is-muted-hint': viewMode === '3d' }"
              :aria-disabled="viewMode === '3d'"
              :title="viewMode === '3d' ? '仅 2D 视图支持分区叠层' : '切换分区背景'"
              :aria-label="viewMode === '3d' ? '分区背景（仅 2D 视图支持）' : '切换分区背景'"
              @click="handleZoneToggleClick"
            >
              分区
            </button>
            <button
              type="button"
              :class="{ active: legendOpen || !!legendFilter }"
              aria-label="展开状态图例与筛选"
              @click="legendOpen = !legendOpen; if (legendOpen) statsOpen = false"
            >
              图例
            </button>
            <button
              v-if="roleMode === 'staff'"
              type="button"
              aria-label="全场上座率按区统计"
              @click="statsOpen = true; legendOpen = false"
            >
              📊
            </button>
            <button type="button" aria-label="放大画布" @click="canvasRef?.zoomBy(1.28)">＋</button>
            <button type="button" aria-label="缩小画布" @click="canvasRef?.zoomBy(0.78)">－</button>
            <button type="button" aria-label="适应全场" @click="canvasRef?.fitRoom()">⌂</button>
          </div>

          <!-- 可折叠图例与点击筛选浮卡 -->
          <div
            v-if="legendOpen"
            class="legend-popover"
            :class="{ 'below-minimap': viewMode === '2d' && canvasRef?.showMinimap }"
            role="region"
            aria-label="席位状态图例与筛选"
            @pointerdown.stop
            @pointerup.stop
          >
            <header class="legend-head">
              <strong>点击按状态筛选</strong>
              <button type="button" @click="legendFilter = null; legendOpen = false">×</button>
            </header>
            <button
              type="button"
              class="legend-item"
              :class="{ on: legendFilter === 'occupied' }"
              @click="toggleLegendFilter('occupied')"
            >
              <i class="dot occupied" /><span>已排</span><b>{{ legendCounts.occupied }}</b>
            </button>
            <button
              type="button"
              class="legend-item"
              :class="{ on: legendFilter === 'vip' }"
              @click="toggleLegendFilter('vip')"
            >
              <i class="dot vip" /><span>VIP</span><b>{{ vipLegendCount }}</b>
            </button>
            <button
              type="button"
              class="legend-item"
              :class="{ on: legendFilter === 'available' }"
              @click="toggleLegendFilter('available')"
            >
              <i class="dot available" /><span>空座</span><b>{{ legendCounts.available }}</b>
            </button>
            <button
              type="button"
              class="legend-item"
              :class="{ on: legendFilter === 'locked' }"
              @click="toggleLegendFilter('locked')"
            >
              <i class="dot locked" /><span>锁定</span><b>{{ legendCounts.locked }}</b>
            </button>
            <button
              type="button"
              class="legend-item"
              :class="{ on: legendFilter === 'disabled' }"
              @click="toggleLegendFilter('disabled')"
            >
              <i class="dot disabled" /><span>不可用</span><b>{{ legendCounts.disabled }}</b>
            </button>
            <button v-if="legendFilter" type="button" class="legend-clear" @click="legendFilter = null">
              清除状态筛选
            </button>
          </div>
        </template>

        <div v-else class="empty-stage">
          <VanEmpty :description="mode === 'release' ? '暂无已发布排座版本' : '当前活动暂无排座方案'">
            <p class="empty-sub">{{ noReleaseNotice || "请先从桌面端已搭建完成的会场草稿绑定生成排座方案。" }}</p>
            <div class="empty-actions">
              <VanButton v-if="roleMode === 'staff' && mode === 'release' && plans.length" type="primary" size="small" round @click="switchMode('plan')">
                切换到方案态查看/调座
              </VanButton>
              <VanButton v-if="canEdit && drafts.length" size="small" round @click="openBindDraftDialog">绑定会场草稿</VanButton>
            </div>
          </VanEmpty>
        </div>

        <H5SeatSheet
          :seat="selectedSeat"
          :swap-source-seat="swapSourceSeat"
          :role-mode="roleMode"
          :my-seat-id="mySeatId"
          :peer-seats="peerSeats"
          :stage-distance="stageDistance"
          :share-url="shareUrl"
          :mode="mode"
          :can-edit="canEdit"
          :busy="busy"
          :plan-revision="planState?.planRevision ?? null"
          :unassigned-people="projection?.unassignedPeople ?? []"
          :seat-by-person-id="projection?.seatByPersonId ?? new Map()"
          :entrance-guide="entranceGuide"
          :pending-recovery="pendingRecovery"
          :conflict-notice="conflictNotice"
          :action-error="actionError"
          :table-summary="selectedTableSummary"
          :theme="theme"
          @close="selectedSeatId = null; swapSourceSeatId = null"
          @focus-seat="id => canvasRef?.focusSeat(id)"
          @jump-to-seat="jumpToSeat"
          @back-to-my-seat="mySeatId && setMySeatAndFocus(mySeatId)"
          @set-my-seat="id => setMySeatAndFocus(id)"
          @start-swap="id => { swapSourceSeatId = id; selectedSeatId = null; searchQuery = ''; }"
          @cancel-swap="if (swapSourceSeatId) selectedSeatId = swapSourceSeatId; swapSourceSeatId = null;"
          @confirm-swap="handleConfirmSwap"
          @assign="handleAssign"
          @add-walk-in-and-assign="handleAddWalkInAndAssign"
          @unassign="handleUnassign"
          @set-locked="handleSetLocked"
          @set-table-locked="handleSetTableLocked"
          @set-disabled="handleSetDisabled"
          @lookup-recovery="lookupPendingCommand"
          @retry-recovery="retryPendingCommand"
          @reload-latest="reloadPlanLatest"
          @dismiss-error="actionError = ''"
          @notify="msg => statusMessage = msg"
        />
      </main>

      <div v-if="roleMode === 'staff' && mode === 'plan' && lastUndoAction" class="h5-undo-toast" :class="{ 'above-sheet': sheetVisible }" role="status">
        <span class="h5-undo-text">已完成「{{ lastUndoAction.label }}」</span>
        <VanButton
          size="mini"
          type="primary"
          class="h5-undo-btn"
          :disabled="busy"
          @click="executeUndoLast"
        >
          撤销{{ lastUndoAction.label }}
        </VanButton>
      </div>
      <footer v-if="load3DError || statusMessage" class="h5-status" role="status">
        <span class="status-text">{{ load3DError || statusMessage }}</span>
        <button
          v-if="roleMode === 'staff' && hasUnpublishedChanges && mode === 'release' && canEdit"
          type="button"
          class="status-tag status-tag-warn status-tag-btn"
          @click="switchMode('plan')"
        >
          有未发布调整 · 去同步
        </button>
        <span v-else-if="roleMode === 'staff' && hasUnpublishedChanges" class="status-tag status-tag-warn">
          有未发布调整
        </span>
        <span v-if="roleMode === 'staff' && mode === 'plan' && planState && !statusMessage.includes('修订')" class="status-tag">r{{ planState.planRevision }}</span>
        <button
          v-else-if="roleMode === 'staff' && mode === 'release' && releases.length > 1"
          type="button"
          class="van-picker-pill van-picker-pill-sm"
          aria-label="切换发布快照版本"
          :disabled="busy"
          @click="releaseSheetOpen = true"
        >
          <span>{{ selectedReleaseLabel }}</span>
          <span class="pill-caret" aria-hidden="true">▾</span>
        </button>
        <span v-else-if="releaseDetail" class="status-tag">
          已发布 v{{ releaseDetail.summary.versionNumber }}
        </span>
      </footer>

      <H5StatsDialog
        v-model:open="statsOpen"
        :overall-occupancy-pct="overallOccupancyPct"
        :projection="projection"
        @select-zone="selectZoneChip"
        @select-unzoned="selectUnzonedFromStats"
      />

      <H5PublishDialog
        v-model:open="publishOpen"
        v-model:publish-name="publishName"
        :plan-revision="planState?.planRevision"
        :busy="busy"
        :error="actionError"
        :summary-text="publishDiffSummary"
        @confirm="confirmPublishRelease"
      />

      <H5BindDraftDialog
        v-model:open="bindDraftOpen"
        v-model:draft-id="bindDraftId"
        v-model:plan-name="bindPlanName"
        :drafts="drafts"
        :busy="busy"
        :error="actionError"
        @confirm="confirmCreatePlan"
      />
      <VanActionSheet
        v-model:show="eventSheetOpen"
        :actions="eventSheetActions"
        title="切换会场"
        cancel-text="取消"
        close-on-click-action
        teleport="body"
        @select="onPickEvent"
      />
      <VanActionSheet
        v-model:show="releaseSheetOpen"
        :actions="releaseSheetActions"
        title="切换发布版本"
        cancel-text="取消"
        close-on-click-action
        teleport="body"
        @select="onPickRelease"
      />
      <VanActionSheet
        v-model:show="planSheetOpen"
        :actions="planSheetActions"
        title="切换排座方案"
        cancel-text="取消"
        close-on-click-action
        teleport="body"
        @select="onPickPlan"
      />
    </div>
  </VanConfigProvider>
</template>

<style scoped>
.h5-root {
  height: 100dvh;
  width: 100%;
  overflow: hidden;
  background: #f1f5fa;
  color: #0f172a;
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif;
}

.h5-root.is-dark {
  background: #0e1320;
  color: #e8ebf2;
  --el-bg-color: #161d2e;
  --el-bg-color-overlay: #1a2234;
  --el-fill-color-blank: #1a2234;
  --el-fill-color-light: #232d42;
  --el-text-color-primary: #f1f5f9;
  --el-text-color-regular: #cbd5e1;
  --el-text-color-placeholder: #94a3b8;
  --el-border-color: #334155;
  --el-border-color-light: #293548;
}

.h5-root.is-dark :deep(.el-tag--warning) {
  --el-tag-bg-color: rgba(245, 158, 11, 0.22);
  --el-tag-border-color: #d97706;
  --el-tag-text-color: #fcd34d;
}

.h5-root.is-dark :deep(.el-button--default) {
  --el-button-bg-color: #232d42;
  --el-button-border-color: #3b4b6b;
  --el-button-text-color: #e2e8f0;
}

.top-icon-btn {
  border: 1px solid #dbe4f2;
  background: #ffffff;
  color: #334155;
  border-radius: 8px;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
}

.is-dark .top-icon-btn {
  background: #232938;
  border-color: #333c4f;
  color: #e2e8f0;
}

.h5-shell {
  height: 100%;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  position: relative;
}

.h5-topbar {
  display: grid;
  gap: 6px;
  padding: calc(8px + env(safe-area-inset-top, 0px)) 10px 8px;
  background: rgba(255, 255, 255, 0.96);
  border-bottom: 1px solid #dbe4f2;
  z-index: 15;
}

.h5-root.is-dark .h5-topbar {
  background: rgba(23, 27, 36, 0.96);
  border-bottom-color: #2a3040;
}

.h5-root.is-dark :deep(.el-button--primary.is-disabled),
.h5-root.is-dark :deep(.el-button--primary.is-disabled:hover) {
  background: #1e293b;
  border-color: #334155;
  color: #64748b;
  opacity: 0.72;
}

.topbar-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.search-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.event-select {
  flex: 1 1 0;
  min-width: 0;
}

.event-select :deep(.el-select) {
  width: 100%;
}

.mode-pills {
  display: flex;
  flex-shrink: 0;
  gap: 2px;
  padding: 2px;
  border-radius: 9px;
  background: #f1f5fa;
}

.is-dark .mode-pills {
  background: #0e1320;
}

.is-dark .mode-pills button {
  color: #cbd5e1;
}

.mode-pills button {
  border: 0;
  border-radius: 7px;
  min-height: 32px;
  padding: 5px 10px;
  font-size: 12px;
  color: #475569;
  background: transparent;
  cursor: pointer;
}

.mode-pills button[aria-pressed="true"] {
  background: #ffffff;
  color: #1d4ed8;
  font-weight: 600;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.08);
}

.is-dark .mode-pills button[aria-pressed="true"] {
  background: #232938;
  color: #60a5fa;
}

.search-form {
  display: flex;
  flex: 1 1 180px;
  min-width: 0;
  gap: 6px;
}

.my-pill-btn {
  flex-shrink: 0;
  border: 1px solid #fecdd3;
  background: #fff1f2;
  color: #e11d48;
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.is-dark .my-pill-btn {
  border-color: #fb7185;
  background: rgba(190, 18, 60, 0.24);
  color: #fda4af;
}

.version-pick,
.plan-bar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

@media (max-width: 639px) {
  .plan-bar {
    padding: 4px 8px;
    gap: 4px;
  }
  .plan-bar-actions {
    flex: 1 1 100%;
  }
}

.version-pick :deep(.el-select),
.plan-bar-actions :deep(.el-select) {
  width: 128px;
}

.plan-bar-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.zone-strip {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  max-width: 100%;
  overflow-x: auto;
  box-sizing: border-box;
  padding: 2px 14px 2px 2px;
  scroll-padding-inline: 8px;
  scrollbar-width: none;
}

@media (max-width: 639px) {
  .zone-strip {
    gap: 4px;
    padding-right: 4px;
  }
  .zone-strip .stats-pill {
    gap: 3px;
    padding: 3px 6px;
  }
  .zone-strip .zone-chip {
    padding: 4px 6px;
  }
}

.zone-strip::-webkit-scrollbar {
  display: none;
}

.stats-pill {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  font-size: 11px;
  color: #475569;
}

.stats-pill strong {
  color: #0f172a;
}

.stats-empty-btn {
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid transparent;
  background: transparent;
  color: #0369a1;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  cursor: pointer;
}

.stats-empty-btn:hover {
  background: #e0f2fe;
}

.stats-empty-btn.active {
  border-color: #0ea5e9;
  background: #e0f2fe;
  color: #0c4a6e;
}

.h5-root.is-dark .stats-pill {
  background: #232938;
  border-color: #333c4f;
  color: #cbd5e1;
}

.h5-root.is-dark .stats-pill strong {
  color: #f8fafc;
}

.h5-root.is-dark .stats-empty-btn {
  color: #7dd3fc;
}

.h5-root.is-dark .stats-empty-btn:hover,
.h5-root.is-dark .stats-empty-btn.active {
  border-color: #38bdf8;
  background: rgba(14, 165, 233, 0.22);
  color: #e0f2fe;
}

.zone-chip {
  flex-shrink: 0;
  white-space: nowrap;
  padding: 4px 8px;
  border-radius: 999px;
  border: 1px solid #dbe4f2;
  background: #ffffff;
  font-size: 11px;
  color: #334155;
  cursor: pointer;
}

.is-dark .zone-chip {
  background: #232938;
  border-color: #333c4f;
  color: #cbd5e1;
}

.zone-chip[aria-pressed="true"] {
  background: #eff6ff;
  border-color: #93c5fd;
  color: #1d4ed8;
  font-weight: 600;
}

.is-dark .zone-chip[aria-pressed="true"] {
  background: #1d4ed8;
  border-color: #3b82f6;
  color: #ffffff;
}

.lookup-dropdown {
  position: absolute;
  top: calc(96px + env(safe-area-inset-top, 0px));
  left: 10px;
  right: 10px;
  max-width: 480px;
  z-index: 40;
  border-radius: 14px;
  border: 1px solid #dbe4f2;
  background: rgba(255, 255, 255, 0.98);
  box-shadow: 0 14px 32px rgba(15, 23, 42, 0.16);
  overflow: hidden;
  color: #0f172a;
}

.lookup-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  font-size: 12px;
  color: #475569;
  border-bottom: 1px solid #e2e8f0;
}

.lookup-close {
  border: 0;
  background: transparent;
  color: #2563eb;
  font-size: 12px;
  cursor: pointer;
}

.lookup-list {
  list-style: none;
  margin: 0;
  padding: 6px;
  max-height: 260px;
  overflow: auto;
  display: grid;
  gap: 4px;
}

.lookup-item {
  width: 100%;
  display: grid;
  gap: 3px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid transparent;
  background: #f8fafc;
  text-align: left;
  cursor: pointer;
}

.lookup-item:hover {
  border-color: #93c5fd;
  background: #eff6ff;
}

.lookup-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.seat-badge {
  margin-left: auto;
  padding: 1px 7px;
  border-radius: 999px;
  background: #dbeafe;
  color: #1e40af;
  font-size: 11px;
  font-weight: 600;
}

.lookup-item small {
  font-size: 11px;
  color: #64748b;
}

.lookup-empty {
  margin: 0;
  padding: 16px;
  text-align: center;
  font-size: 13px;
  color: #64748b;
}

.is-dark .lookup-dropdown {
  border-color: #2f3a52;
  background: rgba(18, 24, 38, 0.98);
  color: #f1f5f9;
  box-shadow: 0 14px 36px rgba(2, 6, 23, 0.65);
}

.is-dark .lookup-head {
  color: #94a3b8;
  border-bottom-color: #293548;
}

.is-dark .lookup-close {
  color: #60a5fa;
}

.is-dark .lookup-item {
  background: #1a2234;
  color: #f1f5f9;
}

.is-dark .lookup-item:hover {
  border-color: #3b82f6;
  background: #1e293b;
}

.is-dark .lookup-item small,
.is-dark .lookup-empty {
  color: #94a3b8;
}

.is-dark .seat-badge {
  background: rgba(37, 99, 235, 0.35);
  color: #93c5fd;
}

.h5-stage {
  position: relative;
  min-height: 0;
  overflow: hidden;
}

.fc-bar {
  position: absolute;
  right: 10px;
  top: 10px;
  z-index: 12;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
}

.view-mode-switch {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 9px;
  border: 1px solid #dbe4f2;
  background: rgba(255, 255, 255, 0.94);
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.14);
}

.is-dark .view-mode-switch {
  background: rgba(23, 27, 36, 0.92);
  border-color: #333c4f;
}

.view-mode-switch button {
  min-width: 0 !important;
  height: 32px !important;
  padding: 0 9px !important;
  white-space: nowrap;
  border: 0 !important;
  border-radius: 7px !important;
  box-shadow: none !important;
  background: transparent !important;
}

.view-mode-switch button.active {
  background: #2563eb !important;
  color: #ffffff !important;
}

.fc-bar button {
  min-width: 44px;
  height: 34px;
  padding: 0 7px;
  border-radius: 9px;
  border: 1px solid #dbe4f2;
  background: rgba(255, 255, 255, 0.94);
  color: #1e293b;
  font-size: 12px;
  font-weight: 600;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.14);
  cursor: pointer;
}

.is-dark .fc-bar button {
  background: rgba(23, 27, 36, 0.92);
  border-color: #333c4f;
  color: #e2e8f0;
}

.fc-bar button.active {
  background: #2563eb;
  border-color: #2563eb;
  color: #ffffff;
}

.fc-bar button:disabled,
.fc-bar button.is-muted-hint {
  opacity: 0.42;
  cursor: not-allowed;
}
.status-tag-btn {
  border: 0;
  cursor: pointer;
  font-family: inherit;
}

.search-form :deep(.el-input__clear) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  min-height: 28px;
  font-size: 15px;
}

@media (max-width: 639px) {
  .fc-bar {
    right: 6px;
    top: 6px;
    gap: 4px;
  }
  .fc-bar button {
    min-width: 40px;
    height: 32px;
    padding: 0 6px;
    font-size: 11px;
  }
}

.fc-bar button.my-fc-btn {
  background: #fff1f2;
  border-color: #fda4af;
  color: #e11d48;
}

.is-dark .fc-bar button.my-fc-btn {
  background: rgba(190, 18, 60, 0.24);
  border-color: #fb7185;
  color: #fda4af;
}

.legend-popover {
  position: absolute;
  left: 10px;
  top: 10px;
  z-index: 12;
  min-width: 142px;
  display: grid;
  gap: 4px;
  padding: 8px;
  border-radius: 12px;
  border: 1px solid #dbe4f2;
  background: rgba(255, 255, 255, 0.96);
  color: #1e293b;
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.16);
}

.legend-popover.below-minimap {
  top: 94px;
}

.is-dark .legend-popover {
  background: rgba(23, 27, 36, 0.95);
  border-color: #333c4f;
  color: #e2e8f0;
}

.legend-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: #64748b;
  padding-bottom: 3px;
}

.legend-head button {
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 14px;
}

.legend-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 7px;
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}

.legend-item b {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

.legend-item.on {
  background: #dbeafe;
  color: #1d4ed8;
}

.is-dark .legend-item.on {
  background: rgba(37, 99, 235, 0.35);
  color: #93c5fd;
}

.legend-clear {
  margin-top: 2px;
  border: 1px solid #cbd5e1;
  background: transparent;
  color: #2563eb;
  border-radius: 7px;
  padding: 3px 6px;
  font-size: 11px;
  cursor: pointer;
}

.dot {
  width: 9px;
  height: 9px;
  border-radius: 999px;
  display: inline-block;
  flex-shrink: 0;
}

.dot.occupied {
  background: #10b981;
}

.dot.vip {
  background: #3b82f6;
}

.dot.available {
  background: #ffffff;
  border: 1.5px solid #64748b;
}
.is-dark .dot.available {
  background: transparent;
  border: 1.5px solid #cbd5e1;
}

.dot.locked {
  background: #f59e0b;
}

.dot.disabled {
  background: #94a3b8;
}

.empty-stage {
  height: 100%;
  display: grid;
  place-content: center;
  gap: 10px;
  padding: 24px;
  text-align: center;
}

.empty-stage h2 {
  margin: 0;
  font-size: 17px;
}

.empty-stage p {
  margin: 0;
  font-size: 13px;
  color: #64748b;
}

.empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 8px;
}

.h5-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 12px calc(5px + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid #dbe4f2;
  background: #ffffff;
  font-size: 11px;
  color: #475569;
  min-width: 0;
}
.h5-undo-toast {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  bottom: calc(44px + env(safe-area-inset-bottom, 0px));
  z-index: 55;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100vw - 24px);
  padding: 5px 10px 5px 12px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.94);
  color: #f8fafc;
  font-size: 12px;
  white-space: nowrap;
  box-shadow: 0 8px 24px rgba(2, 6, 23, 0.35);
}
.h5-undo-toast.above-sheet {
  top: calc(108px + env(safe-area-inset-top, 0px));
  bottom: auto;
}
.h5-undo-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.h5-undo-btn {
  flex-shrink: 0;
  white-space: nowrap;
}
.stage-global-alert {
  position: absolute;
  top: 8px;
  left: 10px;
  right: 10px;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  border: 1px solid #fecaca;
  background: rgba(254, 242, 242, 0.98);
  color: #b91c1c;
  font-size: 12px;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.14);
}
.stage-global-alert.is-conflict {
  border-color: #fde68a;
  background: rgba(255, 251, 235, 0.98);
  color: #92400e;
}
.is-dark .stage-global-alert {
  border-color: #7f1d1d;
  background: rgba(69, 10, 10, 0.95);
  color: #fca5a5;
}
.stage-alert-close {
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 16px;
  line-height: 1;
  padding: 0 4px;
  cursor: pointer;
}
.stage-3d-loading {
  position: absolute;
  inset: 0;
  z-index: 25;
  display: grid;
  place-items: center;
  background: rgba(248, 250, 252, 0.72);
  color: #1e293b;
  font-size: 13px;
  font-weight: 500;
}
.is-dark .stage-3d-loading {
  background: rgba(15, 23, 42, 0.78);
  color: #e2e8f0;
}

.h5-root.is-dark .h5-status {
  background: #171b24;
  border-top-color: #2a3040;
  color: #cbd5e1;
}

.status-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-tag {
  flex-shrink: 0;
  font-weight: 600;
  color: #2563eb;
}

.release-switch {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #1d4ed8;
  max-width: 140px;
}

.is-dark .release-switch {
  background: #232d42;
  border-color: #3b4b6b;
  color: #93c5fd;
}

.dialog-stack {
  display: grid;
  gap: 8px;
}

.dialog-desc {
  margin: 0;
  font-size: 12px;
  color: #475569;
  line-height: 1.5;
}
.status-tag-warn {
  padding: 2px 8px;
  border-radius: 999px;
  background: #fef3c7;
  color: #92400e;
  border: 1px solid #f59e0b;
}

.is-dark .status-tag-warn {
  background: rgba(245, 158, 11, 0.2);
  color: #fcd34d;
  border-color: rgba(245, 158, 11, 0.5);
}

.h5-van-search {
  width: 100%;
  padding: 0;
  background: transparent;
  --van-search-content-background: var(--van-background, #f1f5f9);
}
.h5-van-search :deep(.van-search__action) {
  display: inline-flex;
  align-items: center;
  padding: 0 0 0 6px;
  background: transparent;
}
.van-picker-pill {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  min-width: 0;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--van-border-color, #cbd5e1);
  border-radius: 8px;
  background: var(--van-background-2, #ffffff);
  color: var(--van-text-color, #1e293b);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.van-picker-pill span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.van-picker-pill-sm {
  width: auto;
  height: 24px;
  padding: 0 8px;
  font-size: 11px;
  max-width: 160px;
}
.pill-caret {
  flex-shrink: 0;
  font-size: 10px;
  opacity: 0.7;
}
.empty-sub {
  margin: 0 0 12px;
  font-size: 12px;
  color: var(--van-text-color-2, #64748b);
  text-align: center;
}
</style>

<style>
html,
body,
#root {
  margin: 0;
  padding: 0;
  height: 100%;
  overflow: hidden;
}

.h5-dark-popper.el-popper {
  background: #1a2234 !important;
  border-color: #334155 !important;
  color: #f1f5f9 !important;
}

.h5-dark-popper .el-select-dropdown__item {
  color: #cbd5e1;
}

.h5-dark-popper .el-select-dropdown__item.is-hovering,
.h5-dark-popper .el-select-dropdown__item:hover {
  background: #232d42;
  color: #ffffff;
}

.h5-dark-popper .el-select-dropdown__item.is-selected {
  color: #60a5fa;
  font-weight: 600;
}

.h5-dark-popper .el-popper__arrow::before {
  background: #1a2234 !important;
  border-color: #334155 !important;
}
.status-tag-warn {
  padding: 2px 8px;
  border-radius: 999px;
  background: #fef3c7;
  color: #92400e;
  border: 1px solid #f59e0b;
}

.is-dark .status-tag-warn {
  background: rgba(245, 158, 11, 0.2);
  color: #fcd34d;
  border-color: rgba(245, 158, 11, 0.5);
}

/* 加固 Vant Teleport 弹窗与底部抽屉的不透明纯色背景、暗黑对比度与视口高度上限，
 * 避免底层 WebGL/Pixi 画布透底以及 844px 手机视口下底部按钮被推出屏幕外。 */
html.van-theme-dark {
  --van-text-color-2: #94a3b8;
  --van-background-2: #171d2b;
  --van-background: #0f172a;
  --van-border-color: #2f3a52;
}
.van-dialog,
.van-dialog.h5-solid-dialog {
  background: #ffffff !important;
  opacity: 1 !important;
}
html.van-theme-dark .van-dialog,
html.van-theme-dark .van-dialog.h5-solid-dialog {
  background: #171d2b !important;
  color: #f1f5f9 !important;
  border: 1px solid #2f3a52;
}
.van-popup,
.van-action-sheet {
  background: #ffffff !important;
  max-height: 78dvh !important;
  box-sizing: border-box;
  overflow-y: auto;
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
html.van-theme-dark .van-popup,
html.van-theme-dark .van-action-sheet {
  background: #171d2b !important;
  color: #f1f5f9 !important;
}
html.van-theme-dark .van-action-sheet__item,
html.van-theme-dark .van-action-sheet__cancel,
html.van-theme-dark .van-action-sheet__header {
  background: #171d2b !important;
  color: #f1f5f9 !important;
}
html.van-theme-dark .van-action-sheet__gap {
  background: #0f172a !important;
}
html.van-theme-dark .van-button--primary.van-button--disabled {
  background: #1e293b !important;
  border-color: #334155 !important;
  color: #64748b !important;
  opacity: 0.72 !important;
}
html.van-theme-dark .van-field {
  background: transparent;
}
html.van-theme-dark .van-field__control {
  color: #f1f5f9;
}

.el-dialog {
  background: #ffffff;
}

html.h5-dark .el-dialog {
  background: #171b24 !important;
  border: 1px solid #2a3040;
  --el-bg-color: #161d2e;
  --el-bg-color-overlay: #1a2234;
  --el-fill-color-blank: #1a2234;
  --el-fill-color-light: #232d42;
  --el-text-color-primary: #f1f5f9;
  --el-text-color-regular: #cbd5e1;
  --el-text-color-secondary: #94a3b8;
  --el-text-color-placeholder: #94a3b8;
  --el-border-color: #334155;
  --el-border-color-light: #293548;
}

html.h5-dark .el-dialog__title {
  color: #f1f5f9;
}

html.h5-dark .el-dialog__headerbtn .el-dialog__close {
  color: #94a3b8;
}

html.h5-dark .el-dialog__body {
  color: #cbd5e1;
}

html.h5-dark .el-dialog .el-button:not(.el-button--primary):not(.el-button--danger):not(.el-button--warning) {
  --el-button-bg-color: #232d42;
  --el-button-border-color: #3b4b6b;
  --el-button-text-color: #e2e8f0;
  background-color: #232d42;
  border-color: #3b4b6b;
  color: #e2e8f0;
}
html.h5-dark .h5-sheet .el-button--danger.is-plain,
html.h5-dark .el-dialog .el-button--danger.is-plain {
  --el-button-bg-color: rgba(239, 68, 68, 0.16);
  --el-button-border-color: rgba(248, 113, 113, 0.45);
  --el-button-text-color: #fca5a5;
  background-color: rgba(239, 68, 68, 0.16);
  border-color: rgba(248, 113, 113, 0.45);
  color: #fca5a5;
}
html.h5-dark .h5-sheet .el-button--warning.is-plain,
html.h5-dark .el-dialog .el-button--warning.is-plain {
  --el-button-bg-color: rgba(245, 158, 11, 0.16);
  --el-button-border-color: rgba(251, 191, 36, 0.45);
  --el-button-text-color: #fcd34d;
  background-color: rgba(245, 158, 11, 0.16);
  border-color: rgba(251, 191, 36, 0.45);
  color: #fcd34d;
}

html.h5-dark .el-dialog .dialog-desc,
html.h5-dark .el-dialog .stats-overall,
html.h5-dark .el-dialog .stats-empty {
  color: #cbd5e1;
}

html.h5-dark .el-dialog .dialog-stack label {
  color: #cbd5e1;
}

html.h5-dark .el-dialog .stats-zone-btn {
  background: #1f2636;
  border-color: #2f3a52;
}

html.h5-dark .el-dialog .stats-zone-btn:hover {
  background: #263148;
  border-color: #3b82f6;
}

html.h5-dark .el-dialog .stats-unzoned:hover {
  background: #1f2636;
  border-color: #2f3a52;
}

html.h5-dark .el-dialog .stats-zone-row {
  color: #e2e8f0;
}

html.h5-dark .el-dialog .stats-bar {
  background: #2c364d;
}

.dialog-fade-enter-active,
.dialog-fade-enter-active .el-overlay-dialog {
  animation-duration: 0.08s !important;
}
</style>
