<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import H5Canvas2D from "./components/H5Canvas2D.vue";
import H5Canvas3D from "./components/H5Canvas3D.vue";
import H5SeatSheet from "./components/H5SeatSheet.vue";
import { ElButton, ElDialog, ElInput, ElOption, ElSelect, ElTag } from "./lib/ep";
import { h5SeatingApi, SeatingHttpError } from "./lib/seating-api";
import {
  buildSeatingProjection,
  computeLegendCounts,
  findPeerSeats,
  findTableLockTargets,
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

const DEMO_EVENT_PRESETS = [
  { eventId: "showcase-10000", label: "万人体育馆看台 (10,000席)", sampleTicket: "W10000-00003" },
  { eventId: "showcase-3600", label: "三千人综合会展 (3,600席)", sampleTicket: "M3600-00003" },
  { eventId: "showcase-1000", label: "千人国际峰会厅 (1,008席)", sampleTicket: "K1000-00003" },
  { eventId: "showcase-100", label: "百人圆桌宴会厅 (120席)", sampleTicket: "B100-00003" },
  { eventId: "venue-event-a", label: "合成演示会场 (88席)", sampleTicket: "DEMO-003" },
] as const;

const loginTab = ref<"attendee" | "staff">("attendee");
const roleMode = ref<"attendee" | "staff">("attendee");
const attendeeEventChoice = ref("showcase-10000");
const attendeeTicketInput = ref("");

const account = ref("");
const password = ref("");
const authorization = ref("");
const signedIn = ref(false);
const busy = ref(false);
const authError = ref("");

const events = ref<EventSummary[]>([]);
const eventId = ref("");
const currentEvent = computed(() => events.value.find(item => item.eventId === eventId.value) ?? null);
const canEdit = computed(() => roleMode.value === "staff" && Boolean(currentEvent.value?.canEdit));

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

const canvasRef = ref<InstanceType<typeof H5Canvas2D> | InstanceType<typeof H5Canvas3D>>();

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
  projection.value && selectedSeat.value ? findPeerSeats(projection.value, selectedSeat.value, 6) : [],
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
  return nearestEntranceGuide(selectedSeat.value, activeDocument.value.features);
});

const legendCounts = computed(() =>
  projection.value ? computeLegendCounts(projection.value.seats) : { available: 0, occupied: 0, vip: 0, locked: 0, disabled: 0 },
);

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
}

async function enterAsAttendee(options?: { query?: string; targetSeatId?: string; preferredEventId?: string }) {
  if (busy.value) return;
  busy.value = true;
  authError.value = "";
  roleMode.value = "attendee";
  const token = basicToken("viewer", "viewer-local");
  try {
    const client = h5SeatingApi(token);
    const list = await client.listEvents();
    authorization.value = token;
    events.value = list;
    signedIn.value = true;
    const requestedEvent = options?.preferredEventId ?? attendeeEventChoice.value;
    const pickedEvent = list.find(e => e.eventId === requestedEvent) ?? list[0];
    eventId.value = pickedEvent?.eventId ?? "";
    if (!eventId.value) {
      authError.value = "未查到可访问的活动会场";
      return;
    }
    await loadEventContext();

    if (options?.targetSeatId && projection.value?.seatById.has(options.targetSeatId)) {
      await setMySeatAndFocus(options.targetSeatId);
      return;
    }

    const q = (options?.query ?? attendeeTicketInput.value).trim();
    if (q) {
      searchQuery.value = q;
      await runAttendeeLookup(q);
    } else {
      pickRepresentativeSeat();
    }
  } catch (error) {
    authError.value = error instanceof Error ? error.message : "连接服务失败";
    signedIn.value = false;
  } finally {
    busy.value = false;
  }
}

async function connectStaff() {
  if (!account.value.trim() || !password.value || busy.value) return;
  busy.value = true;
  authError.value = "";
  roleMode.value = "staff";
  const token = basicToken(account.value.trim(), password.value);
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
  password.value = "";
  statusMessage.value = "";
  statsOpen.value = false;
  legendOpen.value = false;
  resetSessionData();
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
      selectedPlanId.value = planList[0].planId;
      planState.value = await api.value.getPlan(eventId.value, selectedPlanId.value);
    }

    if (!releaseDetail.value && planState.value && canEdit.value) {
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

async function switchViewMode(next: "2d" | "3d") {
  if (viewMode.value === next) return;
  viewMode.value = next;
  await nextTick();
  const focusId = selectedSeatId.value ?? mySeatId.value;
  if (focusId) {
    canvasRef.value?.focusSeat(focusId);
  } else {
    canvasRef.value?.fitRoom();
  }
}

function triggerStageView() {
  const canvas = canvasRef.value;
  if (canvas && "stageView" in canvas) {
    canvas.stageView(selectedSeatId.value ?? mySeatId.value);
  }
}

function handle3DFailed(reason: string) {
  viewMode.value = "2d";
  actionError.value = `当前设备暂不支持 3D WebGL 渲染（${reason}），已自动切回 2D 平面图。`;
}

async function runAttendeeLookup(q: string) {
  if (!api.value || !eventId.value) return;
  if (!selectedReleaseId.value && !activeReleaseId.value) {
    actionError.value = "尚无已发布版本，无法执行查座";
    return;
  }
  const reply = await api.value.staffSeatLookup(eventId.value, q, selectedReleaseId.value || undefined);
  lookupMatches.value = reply.matches;
  lookupMeta.value = {
    total: reply.totalMatches,
    truncated: reply.truncated,
    releaseName: reply.releaseName,
    promptPickMe: reply.matches.length > 1,
  };
  if (reply.matches.length === 1) {
    await setMySeatAndFocus(reply.matches[0].seatId);
  } else {
    lookupOpen.value = true;
    statusMessage.value = reply.matches.length
      ? `查到 ${reply.totalMatches} 位同名或相近参会人，请点选您的信息`
      : "未查到该姓名或票号，请核对关键词";
  }
}

async function switchMode(nextMode: "release" | "plan") {
  if (mode.value === nextMode || roleMode.value === "attendee") return;
  mode.value = nextMode;
  selectedSeatId.value = null;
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
        lookupMatches.value = reply.matches;
        lookupMeta.value = { total: reply.totalMatches, truncated: reply.truncated, releaseName: reply.releaseName };
        lookupOpen.value = true;
        if (reply.matches.length === 1) {
          await focusMatch(reply.matches[0]);
        }
      }
    } catch (error) {
      actionError.value = error instanceof Error ? error.message : "查座请求失败";
    } finally {
      busy.value = false;
    }
  } else if (projection.value) {
    const matches = searchPlanProjection(projection.value, q, 50);
    lookupMatches.value = matches;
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
  if (roleMode.value === "attendee") {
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
  await nextTick();
  canvasRef.value?.focusSeat(seatId);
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
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

async function runPlanCommand(label: string, command: SeatingPlanCommand) {
  if (!api.value || !eventId.value || !selectedPlanId.value) return;
  busy.value = true;
  actionError.value = "";
  conflictNotice.value = "";
  try {
    const result = await api.value.executePlanCommand(eventId.value, selectedPlanId.value, command);
    planState.value = result.state;
    syncPlanSummary(result.state);
    pendingRecovery.value = null;
    if (command.type === "SwapSeats") swapSourceSeatId.value = null;
    statusMessage.value = `${label}已保存 · 方案修订 ${result.state.planRevision}`;
  } catch (error) {
    if (error instanceof SeatingHttpError) {
      if (error.status === 409 && error.code === "REVISION_CONFLICT") {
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
  });
}

function handleUnassign(seatId: string) {
  if (!planState.value) return;
  void runPlanCommand("移出席位人员", {
    type: "UnassignSeat",
    commandId: newCommandId("unassign"),
    baseRevision: planState.value.planRevision,
    seatId,
  });
}

function handleConfirmSwap(seatA: string, seatB: string) {
  if (!planState.value) return;
  void runPlanCommand("原子换座", {
    type: "SwapSeats",
    commandId: newCommandId("swap"),
    baseRevision: planState.value.planRevision,
    seatA,
    seatB,
  });
}

function handleSetLocked(seatId: string, locked: boolean) {
  if (!planState.value) return;
  void runPlanCommand(locked ? "锁定席位" : "解除锁定", {
    type: "SetSeatLock",
    commandId: newCommandId("lock"),
    baseRevision: planState.value.planRevision,
    seatId,
    locked,
  });
}

async function handleSetTableLocked(entityId: string, locked: boolean) {
  if (!api.value || !eventId.value || !selectedPlanId.value || !planState.value || !projection.value) return;
  const targets = findTableLockTargets(projection.value, entityId, locked);
  if (!targets.length) {
    statusMessage.value = locked ? "本桌可用席位已全部锁定。" : "本桌暂无需要解锁的席位。";
    return;
  }
  busy.value = true;
  actionError.value = "";
  conflictNotice.value = "";
  let doneCount = 0;
  try {
    let current = planState.value;
    for (const target of targets) {
      const command: SeatingPlanCommand = {
        type: "SetSeatLock",
        commandId: newCommandId(locked ? "lock" : "unlock"),
        baseRevision: current.planRevision,
        seatId: target.seatId,
        locked,
      };
      const result = await api.value.executePlanCommand(eventId.value, selectedPlanId.value, command);
      current = result.state;
      planState.value = current;
      syncPlanSummary(current);
      doneCount += 1;
    }
    pendingRecovery.value = null;
    statusMessage.value = `${locked ? "已锁定" : "已解锁"}本桌 ${doneCount} 个席位 · 方案修订 ${current.planRevision}`;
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

function handleSetDisabled(seatId: string, disabled: boolean) {
  if (!planState.value) return;
  void runPlanCommand(disabled ? "设为不可用" : "恢复席位可用", {
    type: "SetSeatDisabled",
    commandId: newCommandId("disable"),
    baseRevision: planState.value.planRevision,
    seatId,
    disabled,
  });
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
    const releaseId = `rel-${crypto.randomUUID().slice(0, 10)}`;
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
    statusMessage.value = `已发布不可变版本「${detail.summary.name}」并切换为当前生效查座版本`;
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
    const planId = `plan-${crypto.randomUUID().slice(0, 8)}`;
    const result = await api.value.createPlan(eventId.value, {
      planId,
      commandId,
      draftId: bindDraftId.value,
      name: bindPlanName.value.trim(),
    });
    plans.value = await api.value.listPlans(eventId.value);
    selectedPlanId.value = result.state.planId;
    planState.value = result.state;
    mode.value = "plan";
    bindDraftOpen.value = false;
    statusMessage.value = `已绑定会场草稿并创建排座方案「${result.state.name}」`;
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : "创建排座方案失败";
  } finally {
    busy.value = false;
  }
}

watch(eventId, async (next, prev) => {
  if (signedIn.value && next && next !== prev) {
    await loadEventContext();
    if (roleMode.value === "attendee" && projection.value) {
      pickRepresentativeSeat();
    }
  }
});

onMounted(() => {
  const deep = parseDeepLinkHash(window.location.hash);
  if (deep.eventId) attendeeEventChoice.value = deep.eventId;
  if (deep.ticket) attendeeTicketInput.value = deep.ticket;
  if (deep.eventId && deep.seatId) {
    void enterAsAttendee({ preferredEventId: deep.eventId, targetSeatId: deep.seatId });
  } else if (deep.ticket) {
    void enterAsAttendee({ preferredEventId: deep.eventId, query: deep.ticket });
  }
});
</script>

<template>
  <div class="h5-root" :class="theme === 'dark' ? 'is-dark' : 'is-light'">
    <!-- 登录与身份选择入口（优先普通参会人查座体验） -->
    <main v-if="!signedIn" class="h5-login">
      <div class="login-card">
        <header class="login-head">
          <div class="badge-row">
            <span class="badge">H5 现场排座导览</span>
            <button
              type="button"
              class="icon-btn"
              title="切换浅色/深色风格"
              @click="theme = theme === 'dark' ? 'light' : 'dark'"
            >
              ◐
            </button>
          </div>
          <h1>{{ loginTab === "attendee" ? "查找我的座位" : "现场排座协调台" }}</h1>
          <p>
            {{
              loginTab === "attendee"
                ? "选择活动并输入您的姓名或票号，立即定位席位、同部门同行伙伴与入场路线。"
                : "现场工作人员可切换发布态与方案态，进行指派、换座、锁座微调与版本发布。"
            }}
          </p>
        </header>

        <nav class="login-tabs" aria-label="选择身份入口">
          <button
            type="button"
            :aria-pressed="loginTab === 'attendee'"
            @click="loginTab = 'attendee'; authError = ''"
          >
            普通参会人查座
          </button>
          <button
            type="button"
            :aria-pressed="loginTab === 'staff'"
            @click="loginTab = 'staff'; authError = ''"
          >
            工作人员 / 管理员
          </button>
        </nav>

        <!-- 普通参会人查座表单 -->
        <form
          v-if="loginTab === 'attendee'"
          class="login-form"
          @submit.prevent="enterAsAttendee()"
        >
          <label for="att-event">选择会场案例</label>
          <ElSelect
            id="att-event"
            v-model="attendeeEventChoice"
            :disabled="busy"
            :popper-class="theme === 'dark' ? 'h5-dark-popper' : ''"
          >
            <ElOption
              v-for="item in DEMO_EVENT_PRESETS"
              :key="item.eventId"
              :value="item.eventId"
              :label="item.label"
            />
          </ElSelect>

          <label for="att-query">我的姓名 / 票号 / 席位号</label>
          <ElInput
            id="att-query"
            v-model="attendeeTicketInput"
            placeholder="例如：张伟 或 W10000-00003（留空则随机示范席位）"
            clearable
            :disabled="busy"
          />

          <p v-if="authError" class="login-error" role="alert">{{ authError }}</p>
          <ElButton native-type="submit" type="primary" :disabled="busy">
            {{ busy ? "正在加载会场…" : "进入查看我的座位" }}
          </ElButton>

          <div class="quick-demo-box">
            <span>一键快速体验不同场景：</span>
            <div class="quick-demo-btns">
              <button
                type="button"
                class="demo-chip"
                :disabled="busy"
                @click="enterAsAttendee({ preferredEventId: 'showcase-10000', query: '张伟' })"
              >
                🏟️ 万人场 · 张伟(同名消歧)
              </button>
              <button
                type="button"
                class="demo-chip"
                :disabled="busy"
                @click="enterAsAttendee({ preferredEventId: 'showcase-100', query: 'B100-00003' })"
              >
                🍽️ 百人圆桌 · VIP 席位
              </button>
              <button
                type="button"
                class="demo-chip"
                :disabled="busy"
                @click="enterAsAttendee({ preferredEventId: 'showcase-1000', query: 'K1000-00028' })"
              >
                🎤 千人峰会 · 我的座位
              </button>
            </div>
          </div>

          <p class="demo-disclaimer">
            本地演示通过只读服务凭据（<code>viewer</code>）访问冻结发布态快照，不可修改他人或写库数据。
          </p>
        </form>

        <!-- 工作人员 / 管理员入口 -->
        <form v-else class="login-form" @submit.prevent="connectStaff">
          <label for="h5-account">服务账户</label>
          <ElInput id="h5-account" v-model="account" autocomplete="username" placeholder="editor / viewer" :disabled="busy" />
          <label for="h5-password">服务密码</label>
          <ElInput id="h5-password" v-model="password" type="password" autocomplete="current-password" placeholder="editor-local / viewer-local" :disabled="busy" />
          <p v-if="authError" class="login-error" role="alert">{{ authError }}</p>
          <ElButton native-type="submit" type="primary" :disabled="busy || !account.trim() || !password">
            {{ busy ? "连接中…" : "登录现场工作台" }}
          </ElButton>
          <div class="quick-demo-btns">
            <button
              type="button"
              class="demo-chip"
              :disabled="busy"
              @click="account = 'editor'; password = 'editor-local'"
            >
              填入协调员 (editor)
            </button>
            <button
              type="button"
              class="demo-chip"
              :disabled="busy"
              @click="account = 'viewer'; password = 'viewer-local'"
            >
              填入只读 (viewer)
            </button>
          </div>
        </form>
      </div>
    </main>

    <!-- 已登录 H5 主界面 -->
    <div v-else class="h5-shell">
      <header class="h5-topbar">
        <div class="topbar-row">
          <div class="event-select">
            <ElSelect
              v-model="eventId"
              size="small"
              aria-label="当前会场"
              :disabled="busy"
              :popper-class="theme === 'dark' ? 'h5-dark-popper' : ''"
            >
              <ElOption v-for="item in events" :key="item.eventId" :value="item.eventId" :label="item.name" />
            </ElSelect>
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
          <ElButton size="small" @click="disconnect">{{ roleMode === "attendee" ? "👤 换身份" : "退出" }}</ElButton>
        </div>

        <div class="search-row">
          <form class="search-form" @submit.prevent="runSearch">
            <ElInput
              v-model="searchQuery"
              size="small"
              clearable
              :placeholder="roleMode === 'attendee' ? '搜姓名 / 票号 / 席位（重置我的座位）' : '搜姓名 / 工号 / 部门 / 席号…'"
              aria-label="搜索人员或席位"
              @clear="lookupOpen = false; lookupMatches = []"
            />
            <ElButton native-type="submit" size="small" type="primary" :disabled="busy || !searchQuery.trim()">查找</ElButton>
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
            <ElSelect
              :model-value="selectedReleaseId"
              size="small"
              aria-label="选择发布版本"
              :disabled="busy"
              :popper-class="theme === 'dark' ? 'h5-dark-popper' : ''"
              @change="selectRelease"
            >
              <ElOption
                v-for="rel in releases"
                :key="rel.releaseId"
                :value="rel.releaseId"
                :label="`v${rel.versionNumber} · ${rel.name}`"
              />
            </ElSelect>
          </div>
          <div v-else-if="roleMode === 'staff' && mode === 'plan'" class="plan-bar-actions">
            <ElSelect
              v-if="plans.length"
              :model-value="selectedPlanId"
              size="small"
              aria-label="选择排座方案"
              :disabled="busy"
              :popper-class="theme === 'dark' ? 'h5-dark-popper' : ''"
              @change="selectPlan"
            >
              <ElOption
                v-for="item in plans"
                :key="item.planId"
                :value="item.planId"
                :label="`${item.name} (r${item.planRevision})`"
              />
            </ElSelect>
            <ElButton v-if="canEdit && drafts.length" size="small" :disabled="busy" @click="openBindDraftDialog">
              绑定新会场
            </ElButton>
            <ElButton
              v-if="canEdit && planState"
              size="small"
              type="primary"
              :disabled="busy"
              @click="openPublishDialog"
            >
              发布新版
            </ElButton>
          </div>
        </div>

        <!-- 分区快跳条（精简展示，不拥挤） -->
        <div v-if="projection" class="zone-strip">
          <div v-if="roleMode === 'staff'" class="stats-pill" aria-label="席位统计">
            <strong>{{ projection.totals.occupiedSeats }}</strong>/{{ projection.totals.totalSeats }}
            <span>空 {{ projection.totals.availableSeats }}</span>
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
                <ElTag v-if="item.ambiguous" size="small" type="warning">同名 {{ item.sameNameCount }} 人 · 核对部门</ElTag>
                <span class="seat-badge">{{ item.seatCode }}</span>
              </div>
              <small>
                {{ item.externalId ? `${item.externalId} · ` : "" }}{{ item.department ? `${item.department} · ` : "" }}
                {{ item.entityName }}{{ item.zoneName ? ` · ${item.zoneName}` : "" }}
              </small>
            </button>
          </li>
        </ul>
        <p v-else class="lookup-empty">未找到匹配的人员或席位</p>
      </section>

      <main class="h5-stage">
        <template v-if="activeDocument && projection">
          <H5Canvas2D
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
            :bottom-inset="sheetVisible ? 260 : 0"
            @select-seat="handleCanvasSelectSeat"
            @select-table="handleCanvasSelectTable"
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
            :bottom-inset="sheetVisible ? 260 : 0"
            @select-seat="handleCanvasSelectSeat"
            @failed="handle3DFailed"
          />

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
                :aria-pressed="viewMode === '3d'"
                @click="switchViewMode('3d')"
              >
                3D
              </button>
            </div>
            <button
              v-if="viewMode === '3d' && (selectedSeat || mySeat)"
              type="button"
              aria-label="从当前席位看舞台视角"
              title="从座位望向舞台"
              @click="triggerStageView"
            >
              🎭视角
            </button>
            <button
              type="button"
              :class="{ active: showZones }"
              aria-label="切换分区背景"
              @click="showZones = !showZones"
            >
              分区
            </button>
            <button
              type="button"
              :class="{ active: legendOpen || !!legendFilter }"
              aria-label="展开状态图例与筛选"
              @click="legendOpen = !legendOpen"
            >
              图例
            </button>
            <button
              v-if="roleMode === 'staff'"
              type="button"
              aria-label="全场上座率按区统计"
              @click="statsOpen = true"
            >
              📊
            </button>
            <button
              v-if="mySeat"
              type="button"
              class="my-fc-btn"
              aria-label="一键回到我的座位"
              @click="setMySeatAndFocus(mySeat.seatId)"
            >
              📍我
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
              <i class="dot vip" /><span>VIP</span><b>{{ legendCounts.vip }}</b>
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
              <i class="dot disabled" /><span>停用</span><b>{{ legendCounts.disabled }}</b>
            </button>
            <button v-if="legendFilter" type="button" class="legend-clear" @click="legendFilter = null">
              清除状态筛选
            </button>
          </div>
        </template>

        <div v-else class="empty-stage">
          <h2>{{ mode === "release" ? "暂无已发布排座版本" : "当前活动暂无排座方案" }}</h2>
          <p>{{ noReleaseNotice || "请先从桌面端已搭建完成的会场草稿绑定生成排座方案。" }}</p>
          <div class="empty-actions">
            <ElButton v-if="roleMode === 'staff' && mode === 'release' && plans.length" type="primary" @click="switchMode('plan')">
              切换到方案态查看/调座
            </ElButton>
            <ElButton v-if="canEdit && drafts.length" @click="openBindDraftDialog">绑定会场草稿</ElButton>
          </div>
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
          @start-swap="id => { swapSourceSeatId = id; selectedSeatId = null; }"
          @cancel-swap="if (swapSourceSeatId) selectedSeatId = swapSourceSeatId; swapSourceSeatId = null;"
          @confirm-swap="handleConfirmSwap"
          @assign="handleAssign"
          @unassign="handleUnassign"
          @set-locked="handleSetLocked"
          @set-table-locked="handleSetTableLocked"
          @set-disabled="handleSetDisabled"
          @lookup-recovery="lookupPendingCommand"
          @retry-recovery="retryPendingCommand"
          @reload-latest="reloadPlanLatest"
          @dismiss-error="actionError = ''"
        />
      </main>

      <footer v-if="statusMessage" class="h5-status" role="status">
        <span class="status-text">{{ statusMessage }}</span>
        <span v-if="roleMode === 'staff' && mode === 'plan' && planState" class="status-tag">r{{ planState.planRevision }}</span>
        <select
          v-else-if="roleMode === 'attendee' && releases.length > 1"
          class="release-switch"
          aria-label="切换发布快照版本"
          :value="selectedReleaseId"
          :disabled="busy"
          @change="selectRelease(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="rel in releases" :key="rel.releaseId" :value="rel.releaseId">
            {{ rel.releaseId === activeReleaseId ? `当前 v${rel.versionNumber}` : `历史 v${rel.versionNumber}` }} · {{ rel.assignedCount }}人
          </option>
        </select>
        <span v-else-if="releaseDetail" class="status-tag">
          已发布 v{{ releaseDetail.summary.versionNumber }}
        </span>
      </footer>

      <!-- 工作人员全场上座率按分区统计弹窗 -->
      <ElDialog v-model="statsOpen" title="全场上座率统计" width="min(92vw, 420px)">
        <div v-if="projection" class="stats-dialog">
          <p class="stats-overall">
            总上座率 <strong>{{ overallOccupancyPct }}%</strong>（已排 {{ projection.totals.occupiedSeats }} /
            {{ projection.totals.totalSeats }} 席 · 空闲可排 {{ projection.totals.availableSeats }} · 锁定
            {{ projection.totals.lockedSeats }} · 停用 {{ projection.totals.disabledSeats }}）
          </p>
          <ul class="stats-zone-list">
            <li v-for="zone in projection.zones" :key="zone.featureId">
              <button type="button" class="stats-zone-btn" @click="selectZoneChip(zone.featureId)">
                <div class="stats-zone-row">
                  <strong>{{ zone.name }}</strong>
                  <span>
                    {{ zone.occupiedSeats }}/{{ zone.totalSeats }} ({{
                      zone.totalSeats ? Math.round((zone.occupiedSeats / zone.totalSeats) * 100) : 0
                    }}%)
                  </span>
                </div>
                <div class="stats-bar">
                  <div
                    class="stats-bar-fill"
                    :style="{
                      width: `${zone.totalSeats ? Math.round((zone.occupiedSeats / zone.totalSeats) * 100) : 0}%`,
                    }"
                  />
                </div>
              </button>
            </li>
          </ul>
        </div>
        <template #footer>
          <ElButton @click="statsOpen = false">关闭</ElButton>
        </template>
      </ElDialog>

      <ElDialog v-model="publishOpen" title="发布为正式查座版本" width="min(92vw, 380px)">
        <div class="dialog-stack">
          <p class="dialog-desc">将冻结当前方案（修订 r{{ planState?.planRevision }}）的人员、席位与锁定状态并设为生效查座快照；历史发布保持只读不变。</p>
          <label for="h5-publish-name">发布版本名称</label>
          <ElInput id="h5-publish-name" v-model="publishName" maxlength="120" />
        </div>
        <template #footer>
          <ElButton @click="publishOpen = false">取消</ElButton>
          <ElButton type="primary" :disabled="busy || !publishName.trim()" @click="confirmPublishRelease">确认发布</ElButton>
        </template>
      </ElDialog>

      <ElDialog v-model="bindDraftOpen" title="从会场草稿创建排座方案" width="min(92vw, 380px)">
        <div class="dialog-stack">
          <p class="dialog-desc">读取当前活动在桌面会场端已保存的房间与席位骨架，保留全部稳定 entityId 与 seatId。</p>
          <label for="h5-bind-draft">选择会场草稿</label>
          <ElSelect id="h5-bind-draft" v-model="bindDraftId">
            <ElOption
              v-for="item in drafts"
              :key="item.draftId"
              :value="item.draftId"
              :label="`${item.roomName}（修订 ${item.revision}）`"
            />
          </ElSelect>
          <label for="h5-bind-name">方案名称</label>
          <ElInput id="h5-bind-name" v-model="bindPlanName" maxlength="120" />
        </div>
        <template #footer>
          <ElButton @click="bindDraftOpen = false">取消</ElButton>
          <ElButton type="primary" :disabled="busy || !bindDraftId || !bindPlanName.trim()" @click="confirmCreatePlan">创建方案</ElButton>
        </template>
      </ElDialog>
    </div>
  </div>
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

.h5-login {
  height: 100%;
  overflow: auto;
  display: grid;
  place-items: center;
  padding: 16px;
}

.login-card {
  width: min(100%, 420px);
  display: grid;
  gap: 14px;
  padding: 20px;
  border-radius: 18px;
  border: 1px solid #dbe4f2;
  background: #ffffff;
  box-shadow: 0 14px 36px rgba(15, 23, 42, 0.08);
}

.is-dark .login-card {
  background: #171b24;
  border-color: #2a3040;
}

.badge-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.login-head .badge {
  display: inline-block;
  padding: 3px 9px;
  border-radius: 999px;
  background: #eff6ff;
  color: #1d4ed8;
  font-size: 11px;
  font-weight: 600;
}

.icon-btn,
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

.is-dark .icon-btn,
.is-dark .top-icon-btn {
  background: #232938;
  border-color: #333c4f;
  color: #e2e8f0;
}

.login-head h1 {
  margin: 8px 0 4px;
  font-size: 20px;
}

.login-head p {
  margin: 0;
  font-size: 12px;
  color: #475569;
  line-height: 1.5;
}

.is-dark .login-head p {
  color: #94a3b8;
}

.login-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 3px;
  border-radius: 11px;
  background: #f1f5fa;
}

.is-dark .login-tabs {
  background: #0e1320;
}

.login-tabs button {
  border: 0;
  border-radius: 8px;
  padding: 7px 10px;
  font-size: 13px;
  color: #475569;
  background: transparent;
  cursor: pointer;
}

.login-tabs button[aria-pressed="true"] {
  background: #ffffff;
  color: #1d4ed8;
  font-weight: 600;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
}

.is-dark .login-tabs button[aria-pressed="true"] {
  background: #232938;
  color: #60a5fa;
}

.login-form {
  display: grid;
  gap: 8px;
}

.login-form label {
  margin: 0;
  font-size: 12px;
  color: #334155;
  font-weight: 600;
}

.is-dark .login-form label {
  color: #cbd5e1;
}

.login-error {
  margin: 0;
  font-size: 12px;
  color: #dc2626;
}

.quick-demo-box {
  display: grid;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px dashed #e2e8f0;
  font-size: 11px;
  color: #64748b;
}

.quick-demo-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.demo-chip {
  border: 1px solid #dbe4f2;
  background: #f8fafc;
  color: #1e293b;
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 11px;
  cursor: pointer;
}

.demo-chip:hover:not(:disabled) {
  border-color: #93c5fd;
  background: #eff6ff;
  color: #1d4ed8;
}

.is-dark .demo-chip {
  background: #232938;
  border-color: #333c4f;
  color: #e2e8f0;
}

.demo-disclaimer {
  margin: 2px 0 0;
  font-size: 11px;
  color: #64748b;
  line-height: 1.45;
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
  padding: 8px 10px;
  background: rgba(255, 255, 255, 0.96);
  border-bottom: 1px solid #dbe4f2;
  z-index: 15;
}

.is-dark .h5-topbar {
  background: rgba(23, 27, 36, 0.96);
  border-bottom-color: #2a3040;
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

.mode-pills button {
  border: 0;
  border-radius: 7px;
  padding: 4px 9px;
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
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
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

.zone-chip {
  flex-shrink: 0;
  padding: 3px 10px;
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
  top: 88px;
  left: 10px;
  right: 10px;
  max-width: 480px;
  z-index: 25;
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
  gap: 5px;
}

.view-mode-switch {
  display: grid;
  grid-template-columns: 1fr 1fr;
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
  height: 28px !important;
  padding: 0 4px !important;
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

@media (max-width: 639px) {
  .fc-bar {
    gap: 4px;
  }
  .fc-bar button {
    height: 30px;
  }
  .view-mode-switch button {
    height: 26px !important;
  }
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
  border: 1px solid #64748b;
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
  padding: 5px 12px;
  border-top: 1px solid #dbe4f2;
  background: #ffffff;
  font-size: 11px;
  color: #475569;
  min-width: 0;
}

.is-dark .h5-status {
  background: #171b24;
  border-top-color: #2a3040;
  color: #94a3b8;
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

.stats-dialog {
  display: grid;
  gap: 10px;
}

.stats-overall {
  margin: 0;
  font-size: 13px;
  color: #334155;
}

.stats-zone-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
  max-height: 280px;
  overflow: auto;
}

.stats-zone-btn {
  width: 100%;
  display: grid;
  gap: 5px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  text-align: left;
  cursor: pointer;
}

.stats-zone-row {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: #1e293b;
}

.stats-bar {
  height: 6px;
  border-radius: 999px;
  background: #e2e8f0;
  overflow: hidden;
}

.stats-bar-fill {
  height: 100%;
  background: #2563eb;
  border-radius: 999px;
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
</style>
