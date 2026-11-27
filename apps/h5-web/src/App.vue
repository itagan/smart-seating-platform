<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import H5Canvas2D from "./components/H5Canvas2D.vue";
import H5SeatSheet from "./components/H5SeatSheet.vue";
import { ElButton, ElDialog, ElInput, ElOption, ElSelect, ElTag } from "./lib/ep";
import { h5SeatingApi, SeatingHttpError } from "./lib/seating-api";
import {
  buildSeatingProjection,
  nearestEntranceGuide,
  searchPlanProjection,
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

const account = ref("");
const password = ref("");
const authorization = ref("");
const signedIn = ref(false);
const busy = ref(false);
const authError = ref("");

const events = ref<EventSummary[]>([]);
const eventId = ref("");
const currentEvent = computed(() => events.value.find(item => item.eventId === eventId.value) ?? null);
const canEdit = computed(() => Boolean(currentEvent.value?.canEdit));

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

const searchQuery = ref("");
const lookupMatches = ref<readonly SeatLookupMatch[]>([]);
const lookupMeta = ref<{ total: number; truncated: boolean; releaseName: string } | null>(null);
const lookupOpen = ref(false);

const activeZoneId = ref<string | null>(null);
const selectedSeatId = ref<string | null>(null);
const swapSourceSeatId = ref<string | null>(null);
const pendingRecovery = ref<{ label: string; command: SeatingPlanCommand } | null>(null);
const conflictNotice = ref("");
const actionError = ref("");
const statusMessage = ref("");

const canvasRef = ref<InstanceType<typeof H5Canvas2D>>();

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

const swapSourceSeat = computed(() =>
  swapSourceSeatId.value && projection.value ? (projection.value.seatById.get(swapSourceSeatId.value) ?? null) : null,
);

const entranceGuide = computed(() => {
  if (mode.value !== "release" || !selectedSeat.value || !activeDocument.value) return null;
  return nearestEntranceGuide(selectedSeat.value, activeDocument.value.features);
});

const highlightedSeatIds = computed(() =>
  lookupOpen.value ? lookupMatches.value.map(item => item.seatId) : [],
);

const sheetVisible = computed(() => Boolean(selectedSeat.value || swapSourceSeat.value || pendingRecovery.value));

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
  selectedSeatId.value = null;
  swapSourceSeatId.value = null;
  pendingRecovery.value = null;
  conflictNotice.value = "";
  actionError.value = "";
  lookupMatches.value = [];
  lookupMeta.value = null;
  lookupOpen.value = false;
}

async function connect() {
  if (!account.value.trim() || !password.value || busy.value) return;
  busy.value = true;
  authError.value = "";
  const token = `Basic ${btoa(unescape(encodeURIComponent(`${account.value.trim()}:${password.value}`)))}`;
  try {
    const client = h5SeatingApi(token);
    const list = await client.listEvents();
    authorization.value = token;
    events.value = list;
    signedIn.value = true;
    eventId.value = list[0]?.eventId ?? "";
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
  resetSessionData();
}

async function loadEventContext() {
  if (!api.value || !eventId.value) return;
  busy.value = true;
  resetSessionData();
  try {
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

async function switchMode(nextMode: "release" | "plan") {
  if (mode.value === nextMode) return;
  mode.value = nextMode;
  selectedSeatId.value = null;
  swapSourceSeatId.value = null;
  conflictNotice.value = "";
  actionError.value = "";
  lookupOpen.value = false;
  if (nextMode === "release" && api.value && eventId.value && !releaseDetail.value && activeReleaseId.value) {
    await selectRelease(activeReleaseId.value);
  }
  if (nextMode === "plan" && api.value && eventId.value && selectedPlanId.value && !planState.value) {
    planState.value = await api.value.getPlan(eventId.value, selectedPlanId.value);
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
    statusMessage.value = `正在查看发布快照「${releaseDetail.value.summary.name}」`;
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : "加载发布版本失败";
  } finally {
    busy.value = false;
  }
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
      const reply = await api.value.staffSeatLookup(eventId.value, q, selectedReleaseId.value || undefined);
      lookupMatches.value = reply.matches;
      lookupMeta.value = { total: reply.totalMatches, truncated: reply.truncated, releaseName: reply.releaseName };
      lookupOpen.value = true;
      if (reply.matches.length === 1) {
        await focusMatch(reply.matches[0]);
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
  selectedSeatId.value = match.seatId;
  activeZoneId.value = match.zoneId;
  lookupOpen.value = false;
  await nextTick();
  canvasRef.value?.focusSeat(match.seatId);
}

function selectZoneChip(featureId: string | null) {
  activeZoneId.value = featureId;
  if (featureId) canvasRef.value?.focusZone(featureId);
  else canvasRef.value?.fitRoom();
}

function handleCanvasSelectSeat(seatId: string | null) {
  selectedSeatId.value = seatId;
  lookupOpen.value = false;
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

watch(eventId, (next, prev) => {
  if (signedIn.value && next && next !== prev) {
    void loadEventContext();
  }
});
</script>

<template>
  <div class="h5-root">
    <!-- 未登录入口 -->
    <main v-if="!signedIn" class="h5-login">
      <div class="login-card">
        <header class="login-head">
          <span class="badge">H5 现场排座端</span>
          <h1>查座导览与轻量调座</h1>
          <p>发布态支持按人员/部门/席号快速定位；方案态支持授权人员进行指派、换座与锁座微调。</p>
        </header>
        <form class="login-form" @submit.prevent="connect">
          <label for="h5-account">服务账户</label>
          <ElInput id="h5-account" v-model="account" autocomplete="username" placeholder="editor / viewer" :disabled="busy" />
          <label for="h5-password">服务密码</label>
          <ElInput id="h5-password" v-model="password" type="password" autocomplete="current-password" placeholder="editor-local / viewer-local" :disabled="busy" />
          <p v-if="authError" class="login-error" role="alert">{{ authError }}</p>
          <ElButton native-type="submit" type="primary" :disabled="busy || !account.trim() || !password">
            {{ busy ? "连接中…" : "连接现场服务" }}
          </ElButton>
        </form>
      </div>
    </main>

    <!-- 已登录 H5 主界面 -->
    <div v-else class="h5-shell">
      <header class="h5-topbar">
        <div class="topbar-row">
          <div class="event-select">
            <ElSelect v-model="eventId" size="small" aria-label="当前活动" :disabled="busy">
              <ElOption v-for="item in events" :key="item.eventId" :value="item.eventId" :label="item.name" />
            </ElSelect>
          </div>
          <nav class="mode-pills" aria-label="视图模式">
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
          <ElButton size="small" @click="disconnect">退出</ElButton>
        </div>

        <div class="search-row">
          <form class="search-form" @submit.prevent="runSearch">
            <ElInput
              v-model="searchQuery"
              size="small"
              clearable
              placeholder="搜姓名 / 工号 / 部门 / 席号…"
              aria-label="搜索人员或席位"
              @clear="lookupOpen = false; lookupMatches = []"
            />
            <ElButton native-type="submit" size="small" type="primary" :disabled="busy || !searchQuery.trim()">查找</ElButton>
          </form>
          <div v-if="mode === 'release' && releases.length" class="version-pick">
            <ElSelect
              :model-value="selectedReleaseId"
              size="small"
              aria-label="选择发布版本"
              :disabled="busy"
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
          <div v-else-if="mode === 'plan'" class="plan-bar-actions">
            <ElSelect
              v-if="plans.length"
              :model-value="selectedPlanId"
              size="small"
              aria-label="选择排座方案"
              :disabled="busy"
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

        <!-- 分区快跳与实时占用统计条 -->
        <div v-if="projection" class="zone-strip">
          <div class="stats-pill" aria-label="席位统计">
            <strong>{{ projection.totals.occupiedSeats }}</strong>/{{ projection.totals.totalSeats }} 已排
            <span>空 {{ projection.totals.availableSeats }}</span>
            <span>锁 {{ projection.totals.lockedSeats }}</span>
          </div>
          <button
            type="button"
            class="zone-chip"
            :aria-pressed="activeZoneId === null"
            @click="selectZoneChip(null)"
          >
            全场
          </button>
          <button
            v-for="zone in projection.zones"
            :key="zone.featureId"
            type="button"
            class="zone-chip"
            :aria-pressed="activeZoneId === zone.featureId"
            @click="selectZoneChip(zone.featureId)"
          >
            {{ zone.name }} {{ zone.occupiedSeats }}/{{ zone.totalSeats }}
          </button>
        </div>
      </header>

      <!-- 搜索命中悬浮结果列表 -->
      <section v-if="lookupOpen" class="lookup-dropdown" aria-label="查座匹配结果">
        <header class="lookup-head">
          <span>
            {{ lookupMeta?.releaseName }} · 命中 {{ lookupMeta?.total ?? 0 }} 条
            <template v-if="lookupMeta?.truncated">（仅显示前 50 条）</template>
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
        <H5Canvas2D
          v-if="activeDocument && projection"
          ref="canvasRef"
          :document="activeDocument"
          :seats="projection.seats"
          :selected-seat-id="selectedSeatId"
          :swap-source-seat-id="swapSourceSeatId"
          :highlighted-seat-ids="highlightedSeatIds"
          :active-zone-id="activeZoneId"
          :entrance-guide="entranceGuide"
          :bottom-inset="sheetVisible ? 260 : 0"
          @select-seat="handleCanvasSelectSeat"
        >
          <template #overlay>
            <div class="canvas-controls" role="group" aria-label="画布缩放控制">
              <button type="button" aria-label="放大画布" @click="canvasRef?.zoomBy(1.25)">+</button>
              <button type="button" aria-label="缩小画布" @click="canvasRef?.zoomBy(0.8)">−</button>
              <button type="button" aria-label="适应全场" @click="canvasRef?.fitRoom()">全图</button>
            </div>
            <div v-if="!sheetVisible" class="legend-pill" aria-hidden="true">
              <span><i class="dot occupied" />已排</span>
              <span><i class="dot vip" />嘉宾</span>
              <span><i class="dot available" />空座</span>
              <span><i class="dot locked" />锁定</span>
              <span><i class="dot disabled" />停用</span>
            </div>
          </template>
        </H5Canvas2D>

        <div v-else class="empty-stage">
          <h2>{{ mode === "release" ? "暂无已发布排座版本" : "当前活动暂无排座方案" }}</h2>
          <p>{{ noReleaseNotice || "请先从桌面端已搭建完成的会场草稿绑定生成排座方案。" }}</p>
          <div class="empty-actions">
            <ElButton v-if="mode === 'release' && plans.length" type="primary" @click="switchMode('plan')">
              切换到方案态查看/调座
            </ElButton>
            <ElButton v-if="canEdit && drafts.length" @click="openBindDraftDialog">绑定会场草稿</ElButton>
          </div>
        </div>

        <H5SeatSheet
          :seat="selectedSeat"
          :swap-source-seat="swapSourceSeat"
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
          @close="selectedSeatId = null; swapSourceSeatId = null"
          @focus-seat="id => canvasRef?.focusSeat(id)"
          @start-swap="id => { swapSourceSeatId = id; selectedSeatId = null; }"
          @cancel-swap="swapSourceSeatId = null"
          @confirm-swap="handleConfirmSwap"
          @assign="handleAssign"
          @unassign="handleUnassign"
          @set-locked="handleSetLocked"
          @set-disabled="handleSetDisabled"
          @lookup-recovery="lookupPendingCommand"
          @retry-recovery="retryPendingCommand"
          @reload-latest="reloadPlanLatest"
          @dismiss-error="actionError = ''"
        />
      </main>

      <footer v-if="statusMessage" class="h5-status" role="status">
        <span class="status-text">{{ statusMessage }}</span>
        <span v-if="mode === 'plan' && planState" class="status-tag">r{{ planState.planRevision }}</span>
        <span v-else-if="mode === 'release' && releaseDetail" class="status-tag">
          已发布 v{{ releaseDetail.summary.versionNumber }}
        </span>
      </footer>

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

.h5-login {
  height: 100%;
  display: grid;
  place-items: center;
  padding: 20px;
}

.login-card {
  width: min(100%, 400px);
  display: grid;
  gap: 16px;
  padding: 24px;
  border-radius: 18px;
  border: 1px solid #dbe4f2;
  background: #ffffff;
  box-shadow: 0 14px 36px rgba(15, 23, 42, 0.08);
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

.login-head h1 {
  margin: 8px 0 6px;
  font-size: 20px;
}

.login-head p {
  margin: 0;
  font-size: 13px;
  color: #475569;
  line-height: 1.5;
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

.login-error {
  margin: 0;
  font-size: 12px;
  color: #b91c1c;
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

.mode-pills button {
  border: 0;
  border-radius: 7px;
  padding: 4px 10px;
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

.search-form {
  display: flex;
  flex: 1 1 180px;
  min-width: 0;
  gap: 6px;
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
  gap: 6px;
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

.zone-chip[aria-pressed="true"] {
  background: #eff6ff;
  border-color: #93c5fd;
  color: #1d4ed8;
  font-weight: 600;
}

.lookup-dropdown {
  position: absolute;
  top: 86px;
  left: 10px;
  right: 10px;
  max-width: 480px;
  z-index: 25;
  border-radius: 14px;
  border: 1px solid #dbe4f2;
  background: rgba(255, 255, 255, 0.98);
  box-shadow: 0 14px 32px rgba(15, 23, 42, 0.14);
  overflow: hidden;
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

.h5-stage {
  position: relative;
  min-height: 0;
  overflow: hidden;
}

.canvas-controls {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 10;
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid #dbe4f2;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(8px);
}

.canvas-controls button {
  min-width: 30px;
  height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #334155;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.canvas-controls button:hover {
  background: #eff6ff;
  color: #1d4ed8;
}

.legend-pill {
  position: absolute;
  bottom: 10px;
  left: 10px;
  z-index: 9;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid #dbe4f2;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(8px);
  font-size: 11px;
  color: #475569;
}

.legend-pill span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  display: inline-block;
}

.dot.occupied {
  background: #10b981;
}

.dot.vip {
  background: #2563eb;
}

.dot.available {
  background: #ffffff;
  border: 1px solid #64748b;
}

.dot.locked {
  background: #f59e0b;
}

.dot.disabled {
  background: #cbd5e1;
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

.status-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-tag {
  flex-shrink: 0;
  font-weight: 600;
  color: #1d4ed8;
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
</style>
