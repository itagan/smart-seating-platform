<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { VanButton, VanNoticeBar, VanPopup, VanSearch, VanTag } from "../lib/vant";
import { renderQrSvg } from "../lib/qrcode";
import { exportSeatCardPng } from "../lib/seat-card-export";
import {
  formatSeatRoute,
  isVipPerson,
  validateAssignCandidate,
  validateSwapCandidate,
  walkMinutesEstimate,
  type EntranceGuide,
  type ProjectedSeat,
  type TableSeatSummary,
} from "../lib/seating-projection";
import type { PersonSummary, SeatingPlanCommand } from "../types/seating";

const props = defineProps<{
  seat: ProjectedSeat | null;
  swapSourceSeat: ProjectedSeat | null;
  roleMode: "attendee" | "staff";
  mySeatId: string | null;
  peerSeats: readonly ProjectedSeat[];
  stageDistance: number | null;
  shareUrl: string;
  mode: "release" | "plan";
  canEdit: boolean;
  busy: boolean;
  planRevision: number | null;
  unassignedPeople: readonly PersonSummary[];
  seatByPersonId: ReadonlyMap<string, ProjectedSeat>;
  entranceGuide: EntranceGuide | null;
  pendingRecovery: {
    label: string;
    command: SeatingPlanCommand;
  } | null;
  conflictNotice: string;
  actionError: string;
  tableSummary?: TableSeatSummary | null;
  theme?: "light" | "dark";
}>();

const emit = defineEmits<{
  close: [];
  focusSeat: [seatId: string];
  jumpToSeat: [seatId: string];
  backToMySeat: [];
  setMySeat: [seatId: string];
  startSwap: [seatId: string];
  cancelSwap: [];
  confirmSwap: [seatA: string, seatB: string];
  assign: [personId: string, seatId: string];
  addWalkInAndAssign: [payload: { name: string; department: string; title: string; vipLevel: "STANDARD" | "VIP" }, seatId: string];
  unassign: [seatId: string];
  setLocked: [seatId: string, locked: boolean];
  setTableLocked: [entityId: string, locked: boolean];
  setDisabled: [seatId: string, disabled: boolean];
  lookupRecovery: [];
  retryRecovery: [];
  reloadLatest: [];
  dismissError: [];
  notify: [message: string];
}>();

const pickingPerson = ref(false);
const personKeyword = ref("");
const walkInOpen = ref(false);
const walkInName = ref("");
const walkInDept = ref("");
const walkInTitle = ref("");
const walkInVip = ref<"STANDARD" | "VIP">("STANDARD");
const qrOpen = ref(false);
const peersExpanded = ref(false);
const sheetExpanded = ref(false);
const copyHint = ref("");
const savingCard = ref(false);
const cardPreviewUrl = ref("");
const cardPreviewFile = ref("");

async function saveSeatCard() {
  if (!props.seat || savingCard.value) return;
  savingCard.value = true;
  try {
    const res = await exportSeatCardPng(props.seat, routeText.value, props.shareUrl);
    cardPreviewUrl.value = res.dataUrl;
    cardPreviewFile.value = res.fileName;
    const msg = `已生成离线导览卡：${res.fileName}`;
    copyHint.value = msg;
    emit("notify", msg);
  } catch {
    const msg = "当前浏览器不支持图片导出，可截屏保存二维码";
    copyHint.value = msg;
    emit("notify", msg);
  } finally {
    savingCard.value = false;
  }
}

watch(
  () => props.seat?.seatId,
  () => {
    pickingPerson.value = false;
    personKeyword.value = "";
    walkInOpen.value = false;
    walkInName.value = "";
    walkInDept.value = "";
    walkInTitle.value = "";
    walkInVip.value = "STANDARD";
    qrOpen.value = false;
    peersExpanded.value = false;
    sheetExpanded.value = false;
    copyHint.value = "";
  },
);

watch(
  () => [props.seat?.person?.personId, props.seat?.disabled, props.seat?.locked],
  ([personId, disabled, locked]) => {
    if (personId || disabled || locked) pickingPerson.value = false;
  },
);

const qrCardRef = ref<HTMLElement>();
const personPickerRef = ref<HTMLElement>();
watch(qrOpen, (open) => {
  if (open) {
    void nextTick(() => qrCardRef.value?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }
});
watch(pickingPerson, (open) => {
  if (open) {
    void nextTick(() => personPickerRef.value?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }
});

const isMySeat = computed(() => Boolean(props.seat && props.mySeatId === props.seat.seatId));

const statusLabel = computed(() => {
  if (!props.seat) return "";
  if (props.seat.disabled) return "不可用";
  if (props.seat.locked) return "已锁定";
  if (props.seat.person) return "已排座";
  return "空闲可用";
});

const statusTagType = computed<"default" | "primary" | "warning" | "success" | "danger">(() => {
  if (!props.seat) return "primary";
  if (props.seat.disabled) return "default";
  if (props.seat.locked) return "warning";
  if (props.seat.person) return "success";
  return "primary";
});

const routeText = computed(() => (props.seat ? formatSeatRoute(props.seat, props.entranceGuide) : ""));
const qrSvgMarkup = computed(() => (qrOpen.value && props.shareUrl ? renderQrSvg(props.shareUrl, 136).svg : ""));

const filteredUnassigned = computed(() => {
  const kw = personKeyword.value.trim().toLowerCase();
  const list = props.unassignedPeople;
  if (!kw) return list.slice(0, 30);
  return list
    .filter(
      person =>
        person.name.toLowerCase().includes(kw) ||
        person.externalId.toLowerCase().includes(kw) ||
        person.department.toLowerCase().includes(kw),
    )
    .slice(0, 30);
});

const swapValidationError = computed(() => {
  if (!props.swapSourceSeat || !props.seat) return null;
  return validateSwapCandidate(props.swapSourceSeat, props.seat);
});

function assignValidationError(person: PersonSummary): string | null {
  if (!props.seat) return "尚未选中目标席位";
  return validateAssignCandidate(props.seat, person, props.seatByPersonId.get(person.personId));
}

async function copyShareLink() {
  if (!props.shareUrl) return;
  try {
    await navigator.clipboard.writeText(props.shareUrl);
    copyHint.value = "已复制直达链接";
  } catch {
    copyHint.value = "请长按下方链接或截屏二维码分享";
  }
}
</script>

<template>
  <aside
    v-if="seat || swapSourceSeat || pendingRecovery"
    class="h5-sheet"
    :class="{ 'is-dark': theme === 'dark', 'is-expanded': sheetExpanded }"
    aria-label="席位详情与导览"
  >
    <div class="sheet-sticky-top">
    <button
      type="button"
      class="sheet-grab-bar"
      :aria-expanded="sheetExpanded"
      :aria-label="sheetExpanded ? '收起详情面板' : '展开详情面板'"
      @click="sheetExpanded = !sheetExpanded"
    >
      <span />
    </button>
    <header class="sheet-head">
      <div class="sheet-title">
        <span v-if="isMySeat" class="my-badge">我的座位</span>
        <strong class="seat-code-hero">{{ swapSourceSeat && seat && roleMode === 'staff' ? `换座确认 · ${swapSourceSeat.code} ⇄ ${seat.code}` : seat ? seat.code : `待交换 ${swapSourceSeat?.code}` }}</strong>
        <VanTag v-if="seat && roleMode === 'staff'" :type="statusTagType" round>{{ statusLabel }}</VanTag>
        <VanTag v-if="seat && isVipPerson(seat.person?.vipLevel)" type="primary" round>VIP</VanTag>
        <span class="sheet-sub">
          {{ seat ? `${seat.entityName}${seat.zoneName ? ` · ${seat.zoneName}` : ""}` : "请在图上点击第二个席位完成对照" }}
        </span>
      </div>
      <div class="sheet-head-actions">
        <VanButton v-if="seat" size="small" plain @click="emit('focusSeat', seat.seatId)">定位</VanButton>
        <VanButton size="small" plain aria-label="关闭详情" @click="emit('close')">关闭</VanButton>
      </div>
    </header>

    <VanNoticeBar
      v-if="conflictNotice"
      class="sheet-alert"
      :color="theme === 'dark' ? '#fcd34d' : '#b45309'"
      :background="theme === 'dark' ? 'rgba(120, 53, 15, 0.35)' : '#fffbeb'"
      left-icon="warning-o"
      wrapable
      :scrollable="false"
    >
      <span>{{ conflictNotice }}</span>
      <template #right-icon>
        <VanButton size="mini" type="warning" :disabled="busy" @click="emit('reloadLatest')">加载最新</VanButton>
      </template>
    </VanNoticeBar>

    <VanNoticeBar
      v-if="pendingRecovery"
      class="sheet-alert"
      :color="theme === 'dark' ? '#fca5a5' : '#b91c1c'"
      :background="theme === 'dark' ? 'rgba(127, 29, 29, 0.38)' : '#fef2f2'"
      left-icon="info-o"
      wrapable
      :scrollable="false"
    >
      <span>写入结果待确认：{{ pendingRecovery.label }}</span>
      <template #right-icon>
        <div class="recovery-actions">
          <VanButton size="mini" plain :disabled="busy" @click="emit('lookupRecovery')">查回结果</VanButton>
          <VanButton size="mini" type="primary" :disabled="busy" @click="emit('retryRecovery')">重试</VanButton>
        </div>
      </template>
    </VanNoticeBar>

    <VanNoticeBar
      v-if="actionError"
      class="sheet-alert"
      mode="closeable"
      :color="theme === 'dark' ? '#fca5a5' : '#b91c1c'"
      :background="theme === 'dark' ? 'rgba(127, 29, 29, 0.38)' : '#fef2f2'"
      left-icon="warning-o"
      wrapable
      :scrollable="false"
      @close="emit('dismissError')"
    >
      {{ actionError }}
    </VanNoticeBar>
    </div>

    <!-- 换座对照预览区（仅工作人员模式可见） -->
    <section v-if="swapSourceSeat && roleMode === 'staff'" class="swap-box" aria-label="换座对照确认">
      <div class="swap-pair">
        <div class="swap-card">
          <small>源席位 · {{ swapSourceSeat.code }}</small>
          <strong>{{ swapSourceSeat.person?.name ?? "空座" }}</strong>
          <span>{{ swapSourceSeat.person?.department ?? swapSourceSeat.entityName }}</span>
        </div>
        <span class="swap-arrow">⇄</span>
        <div class="swap-card">
          <small>目标席位 · {{ seat?.code ?? "请点选席位" }}</small>
          <strong>{{ seat ? (seat.person?.name ?? "空座") : "等待选择…" }}</strong>
          <span>{{ seat ? (seat.person?.department ?? seat.entityName) : "点击画布席位，或用顶部搜索框选席" }}</span>
        </div>
      </div>
      <p v-if="seat && swapValidationError" class="guard-note">{{ swapValidationError }}</p>
      <div class="sheet-actions">
        <VanButton
          v-if="seat && !swapValidationError"
          type="primary"
          size="small"
          style="min-height: 34px"
          :disabled="busy || !!pendingRecovery"
          @click="emit('confirmSwap', swapSourceSeat.seatId, seat.seatId)"
        >
          确认换座
        </VanButton>
        <VanButton size="small" style="min-height: 34px" :disabled="busy" @click="emit('cancelSwap')">取消换座</VanButton>
      </div>
    </section>

    <template v-if="seat">
      <section v-if="!(swapSourceSeat && roleMode === 'staff')" class="occupant-card">
        <template v-if="seat.person">
          <div class="person-main">
            <strong>{{ seat.person.name }}</strong>
            <span class="person-dept">{{ [seat.person.department, seat.person.title].filter(Boolean).join(" · ") }}</span>
            <span class="ext-id">{{ seat.person.externalId }}</span>
          </div>
        </template>
        <p v-else class="person-empty">
          {{ seat.disabled ? "该席位已标记为不可用" : "当前为空座" }}
        </p>
        <p v-if="seat.locked" class="guard-note">
          该席位已锁定保护，如需调整请先解除锁定或联系主会务。
        </p>

        <!-- 普通参会人友好的入场导览与步行距离提示 -->
        <p class="route-summary">
          <template v-if="stageDistance !== null">距舞台约 {{ stageDistance }} 米</template>
          <template v-if="entranceGuide">
            <template v-if="stageDistance !== null"> · </template>
            最近入口「{{ entranceGuide.entranceName }}」约 {{ entranceGuide.distanceMeters }} 米（步行约
            {{ walkMinutesEstimate(entranceGuide.distanceMeters) }} 分钟）
          </template>
        </p>
        <p v-if="routeText" class="route-steps">路线指引：{{ routeText }}</p>

        <!-- 同桌 / 同部门同行人员跳转列表（仅参会者模式展示，默认最多显示 2 位） -->
        <div v-if="roleMode === 'attendee' && peerSeats.length" class="peer-strip">
          <span class="peer-label">同行 {{ peerSeats.length }} 位：</span>
          <button
            v-for="peer in (peersExpanded ? peerSeats : peerSeats.slice(0, 2))"
            :key="peer.seatId"
            type="button"
            class="peer-chip"
            @click="emit('jumpToSeat', peer.seatId)"
          >
            {{ peer.person?.name }} ({{ peer.code }})
          </button>
          <button
            v-if="peerSeats.length > 2"
            type="button"
            class="peer-chip"
            @click="peersExpanded = !peersExpanded"
          >
            {{ peersExpanded ? "收起" : `展开其余 ${peerSeats.length - 2} 位` }}
          </button>
        </div>
      </section>

      <!-- 普通参会人操作区：设为我的座位 / 分享二维码 / 回到我的座位 -->
      <section v-if="roleMode === 'attendee'" class="attendee-actions">
        <div class="sheet-actions">
          <VanButton
            v-if="seat && !isMySeat"
            type="primary"
            plain
            size="small"
            @click="emit('setMySeat', seat.seatId)"
          >
            设为我的座位
          </VanButton>
          <VanButton
            v-if="mySeatId && !isMySeat"
            type="primary"
            size="small"
            @click="emit('backToMySeat')"
          >
            📍 回到我的座位
          </VanButton>
          <VanButton
            v-if="seat.person || isMySeat"
            size="small"
            :type="isMySeat && !qrOpen ? 'primary' : 'default'"
            @click="qrOpen = !qrOpen"
          >
            {{ qrOpen ? "收起分享二维码" : "生成分享二维码" }}
          </VanButton>
          <VanButton
            v-if="seat.person || isMySeat"
            size="small"
            :loading="savingCard"
            @click="saveSeatCard"
          >
            保存导览卡
          </VanButton>
          <VanButton v-if="qrOpen" size="small" @click="copyShareLink">复制直达链接</VanButton>
        </div>
        <p v-if="copyHint" class="copy-hint">{{ copyHint }}</p>
        <div v-if="qrOpen && qrSvgMarkup" ref="qrCardRef" class="qr-card">
          <div class="qr-box" role="img" :aria-label="`${seat.code} 座位分享二维码`" v-html="qrSvgMarkup" />
          <div class="qr-meta">
            <strong>{{ seat.code }} · {{ seat.person?.name ?? "现场席位" }}</strong>
            <span>微信或相机扫码，在移动会场中自动定位该座位与入口指引路线。</span>
            <code class="share-url-text">{{ shareUrl }}</code>
          </div>
        </div>
        <VanPopup
          :show="!!cardPreviewUrl"
          position="center"
          round
          closeable
          safe-area-inset-bottom
          teleport="body"
          style="width: min(90vw, 360px); padding: 14px; background: var(--van-background-2, #ffffff);"
          @update:show="v => { if (!v) cardPreviewUrl = ''; }"
        >
          <div class="card-preview-box">
            <strong>离线导览卡预览</strong>
            <img :src="cardPreviewUrl" :alt="`${seat.code} 离线座位导览卡`" class="card-preview-img" />
            <small>桌面端已自动下载；手机/微信内可长按图片保存到相册。</small>
          </div>
        </VanPopup>
      </section>

      <!-- 发布态只读提示（工作人员浏览发布态时显示） -->
      <p v-else-if="mode === 'release'" class="readonly-tip">
        当前为「发布态」只读快照；需调座请切换至顶部「轻量调座」。
      </p>

      <!-- 方案态轻量调整操作区（仅授权工作人员可见） -->
      <section v-else-if="canEdit && !swapSourceSeat" class="plan-controls">
        <div class="sheet-actions">
          <VanButton
            v-if="!seat.person && !seat.disabled && !seat.locked"
            type="primary"
            size="small"
            :disabled="busy || !!pendingRecovery"
            @click="pickingPerson = !pickingPerson"
          >
            {{ pickingPerson ? "收起名单" : "指派人员" }}
          </VanButton>
          <VanButton
            v-if="seat.person && !seat.locked"
            type="primary"
            size="small"
            :disabled="busy || !!pendingRecovery"
            @click="emit('startSwap', seat.seatId)"
          >
            发起换座
          </VanButton>
          <VanButton
            v-if="seat.person && !seat.locked"
            type="danger"
            plain
            size="small"
            :disabled="busy || !!pendingRecovery"
            @click="emit('unassign', seat.seatId)"
          >
            移出此席
          </VanButton>
          <VanButton
            size="small"
            :disabled="busy || seat.disabled || !!pendingRecovery"
            :title="seat.disabled ? '不可用席位无法锁定，请先恢复可用' : undefined"
            @click="emit('setLocked', seat.seatId, !seat.locked)"
          >
            {{ seat.locked ? "解除锁定" : "锁定席位" }}
          </VanButton>
          <VanButton
            v-if="!seat.person && !seat.locked"
            type="warning"
            plain
            size="small"
            :disabled="busy || !!pendingRecovery"
            @click="emit('setDisabled', seat.seatId, !seat.disabled)"
          >
            {{ seat.disabled ? "恢复可用" : "设为不可用" }}
          </VanButton>
        </div>

        <div v-if="tableSummary" class="table-batch-strip">
          <span class="table-batch-meta">
            本桌 {{ tableSummary.totalSeats }} 席 · 已排 {{ tableSummary.occupiedSeats }} · 空 {{ tableSummary.availableSeats }} · 锁 {{ tableSummary.lockedSeats }}
          </span>
          <div class="table-batch-btns">
            <VanButton
              size="small"
              :disabled="busy || !!pendingRecovery || tableSummary.lockedSeats + tableSummary.disabledSeats >= tableSummary.totalSeats"
              @click="emit('setTableLocked', tableSummary.entityId, true)"
            >
              锁定整桌
            </VanButton>
            <VanButton
              size="small"
              :disabled="busy || !!pendingRecovery || tableSummary.lockedSeats === 0"
              @click="emit('setTableLocked', tableSummary.entityId, false)"
            >
              解锁整桌
            </VanButton>
          </div>
        </div>

        <div v-if="pickingPerson" ref="personPickerRef" class="person-picker">
          <VanSearch
            v-model="personKeyword"
            shape="round"
            clearable
            placeholder="搜索待排人员姓名、工号或部门"
            aria-label="搜索待排人员"
            style="padding: 0"
          />
          <ul class="picker-list" aria-label="待分配人员列表">
            <li v-for="person in filteredUnassigned" :key="person.personId">
              <button
                type="button"
                class="picker-item"
                :disabled="busy || !!assignValidationError(person)"
                @click="emit('assign', person.personId, seat.seatId)"
              >
                <span>
                  <strong>{{ person.name }}</strong>
                  <small>{{ person.externalId }} · {{ person.department }}</small>
                </span>
                <VanTag :type="isVipPerson(person.vipLevel) ? 'warning' : 'primary'" plain>
                  {{ isVipPerson(person.vipLevel) ? person.vipLevel : "指派" }}
                </VanTag>
              </button>
            </li>
            <li v-if="!filteredUnassigned.length" class="picker-empty">没有符合条件的待排人员</li>
          </ul>
          <div class="walkin-box">
            <button type="button" class="walkin-toggle" :disabled="busy" @click="walkInOpen = !walkInOpen">
              {{ walkInOpen ? "收起临增表单" : "+ 现场临增嘉宾并入座" }}
            </button>
            <form
              v-if="walkInOpen"
              class="walkin-form"
              @submit.prevent="!busy && walkInName.trim() && (emit('addWalkInAndAssign', { name: walkInName.trim(), department: walkInDept.trim(), title: walkInTitle.trim(), vipLevel: walkInVip }, seat.seatId), walkInOpen = false, walkInName = '', walkInDept = '', walkInTitle = '', walkInVip = 'STANDARD')"
            >
              <input v-model="walkInName" class="walkin-input" placeholder="嘉宾姓名（必填）" maxlength="120" :disabled="busy" />
              <div class="walkin-row">
                <input v-model="walkInDept" class="walkin-input" placeholder="部门/单位（可选）" maxlength="120" :disabled="busy" />
                <input v-model="walkInTitle" class="walkin-input" placeholder="职务（可选）" maxlength="120" :disabled="busy" />
              </div>
              <div class="walkin-actions">
                <button type="button" class="walkin-vip-btn" :class="{ active: walkInVip === 'VIP' }" :disabled="busy"
                        @click="walkInVip = walkInVip === 'VIP' ? 'STANDARD' : 'VIP'">
                  {{ walkInVip === 'VIP' ? "VIP 嘉宾" : "设为 VIP" }}
                </button>
                <VanButton native-type="submit" size="mini" type="primary" :loading="busy" :disabled="busy || !walkInName.trim()">
                  添加并入座
                </VanButton>
              </div>
            </form>
          </div>
        </div>
      </section>
      <p v-else-if="mode === 'plan' && !canEdit" class="readonly-tip">
        当前账号为只读成员，仅可查看方案与核对分布，无权修改或发布。
      </p>
    </template>
  </aside>
</template>

<style scoped>
.h5-sheet {
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: 10px;
  z-index: 20;
  max-height: min(44dvh, 336px);
  overflow: auto;
  display: grid;
  gap: 10px;
  padding: 0 14px 12px;
  border-radius: 16px;
  border: 1px solid #dbe4f2;
  background: #ffffff;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
}

@media (max-width: 639px) {
  .h5-sheet {
    max-height: min(38dvh, 280px);
    padding: 0 12px 10px;
    gap: 8px;
  }
  .swap-box {
    padding: 8px;
    gap: 6px;
  }
}

@media (min-width: 900px) {
  .h5-sheet {
    left: auto;
    top: 12px;
    right: 128px;
    bottom: auto;
    width: 348px;
    max-height: calc(100% - 24px);
  }
}

.sheet-sticky-top {
  position: sticky;
  top: 0;
  z-index: 3;
  display: grid;
  gap: 6px;
  padding: 10px 0 6px;
  background: #ffffff;
}

.h5-sheet.is-dark .sheet-sticky-top {
  background: #121826;
}

.sheet-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.sheet-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.sheet-title :deep(.el-tag--warning) {
  background: #fef3c7;
  border-color: #f59e0b;
  color: #92400e;
  font-weight: 600;
}

.sheet-title :deep(.el-tag--success) {
  background: #dcfce7;
  border-color: #22c55e;
  color: #166534;
  font-weight: 600;
}

.sheet-title :deep(.el-tag--info) {
  background: #f1f5f9;
  border-color: #cbd5e1;
  color: #334155;
  font-weight: 600;
}

.h5-sheet.is-dark .sheet-title :deep(.el-tag--warning) {
  background: rgba(245, 158, 11, 0.2);
  border-color: rgba(245, 158, 11, 0.55);
  color: #fcd34d;
}

.h5-sheet.is-dark .sheet-title :deep(.el-tag--success) {
  background: rgba(34, 197, 94, 0.2);
  border-color: rgba(34, 197, 94, 0.55);
  color: #86efac;
}

.h5-sheet.is-dark .sheet-title :deep(.el-tag--info) {
  background: rgba(148, 163, 184, 0.18);
  border-color: rgba(148, 163, 184, 0.4);
  color: #e2e8f0;
}

.my-badge {
  padding: 2px 7px;
  border-radius: 999px;
  background: #ff3366;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
}

.seat-code-hero {
  font-size: 18px;
  line-height: 1.2;
  color: #0f172a;
}

.sheet-sub {
  flex-basis: 100%;
  font-size: 12px;
  color: #64748b;
}

.sheet-head-actions {
  display: flex;
  flex-shrink: 0;
  gap: 6px;
}

.sheet-alert.el-alert {
  padding-right: 36px;
}

.sheet-alert :deep(.el-alert__content) {
  display: grid;
  gap: 6px;
  min-width: 0;
  padding-right: 20px;
}

.share-url-text {
  display: block;
  margin-top: 2px;
  padding: 3px 6px;
  border-radius: 6px;
  background: rgba(148, 163, 184, 0.15);
  font-size: 10px;
  line-height: 1.35;
  word-break: break-all;
  user-select: all;
}

.recovery-actions,
.sheet-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.sheet-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.occupant-card {
  display: grid;
  gap: 5px;
  padding: 10px 12px;
  border-radius: 12px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
}

.person-main {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
}

.person-main strong {
  font-size: 15px;
  color: #0f172a;
}

.person-dept {
  font-size: 12px;
  color: #475569;
}

.ext-id {
  margin-left: auto;
  font-size: 11px;
  color: #64748b;
  font-variant-numeric: tabular-nums;
}

.person-empty,
.route-summary,
.route-steps,
.readonly-tip,
.copy-hint {
  margin: 0;
  font-size: 12px;
  color: #475569;
  line-height: 1.45;
}

.route-summary {
  color: #0f172a;
  font-weight: 500;
}

.route-steps {
  color: #64748b;
}

.peer-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
}

.peer-label {
  font-size: 11px;
  color: #64748b;
}

.peer-chip {
  border: 1px solid #bae6fd;
  background: #f0f9ff;
  color: #0369a1;
  border-radius: 999px;
  padding: 2px 8px;
  font-size: 11px;
  cursor: pointer;
}

.attendee-actions {
  display: grid;
  gap: 8px;
}

.plan-controls :deep(.sheet-actions .el-button),
.table-batch-btns :deep(.el-button),
.attendee-actions :deep(.sheet-actions .el-button) {
  min-height: 34px;
  padding: 0 11px;
}

.table-batch-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed #e2e8f0;
}

.is-dark .table-batch-strip {
  border-top-color: #334155;
}

.table-batch-meta {
  font-size: 11px;
  color: #64748b;
}

.is-dark .table-batch-meta {
  color: #94a3b8;
}

.table-batch-btns {
  display: flex;
  gap: 6px;
}

.qr-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  border-radius: 12px;
  border: 1px solid #dbe4f2;
  background: #ffffff;
}

@media (max-width: 380px) {
  .qr-card {
    flex-direction: column;
    text-align: center;
  }
  .qr-meta {
    width: 100%;
  }
}

.qr-box {
  flex: none;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid #e2e8f0;
  line-height: 0;
}

.qr-meta {
  display: grid;
  gap: 4px;
  font-size: 12px;
}

.qr-meta strong {
  color: #0f172a;
}

.qr-meta span {
  color: #64748b;
  line-height: 1.4;
}

.swap-box {
  display: grid;
  gap: 8px;
  padding: 10px;
  border-radius: 12px;
  background: #fffbeb;
  border: 1px solid #fde68a;
}

.swap-pair {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 6px;
}

.swap-card {
  display: grid;
  gap: 2px;
  padding: 6px 8px;
  border-radius: 8px;
  background: #ffffff;
  border: 1px solid #f1f5f9;
}

.swap-card small {
  font-size: 11px;
  color: #64748b;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.swap-card strong {
  font-size: 13px;
  color: #0f172a;
}

.swap-card span {
  font-size: 11px;
  color: #475569;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.swap-arrow {
  font-weight: 700;
  color: #d97706;
}

.guard-note {
  margin: 0;
  font-size: 12px;
  color: #b91c1c;
}

.person-picker {
  display: grid;
  gap: 8px;
  margin-top: 8px;
}

.picker-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 5px;
  max-height: 180px;
  overflow: auto;
}

.picker-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  cursor: pointer;
  text-align: left;
}

.picker-item:hover:not(:disabled) {
  border-color: #93c5fd;
  background: #f0f7ff;
}

.picker-item strong {
  display: block;
  font-size: 13px;
  color: #0f172a;
}

.picker-item small {
  font-size: 11px;
  color: #64748b;
}

.picker-empty {
  padding: 8px;
  text-align: center;
  font-size: 12px;
  color: #64748b;
}
.walkin-box { margin-top: 8px; padding-top: 8px; border-top: 1px dashed #cbd5e1; display: grid; gap: 6px; }
.walkin-toggle {
  width: 100%;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px dashed #2563eb;
  background: #eff6ff;
  color: #1d4ed8;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.walkin-toggle:disabled { opacity: 0.5; cursor: not-allowed; }
.walkin-form { display: grid; gap: 6px; }
.walkin-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.walkin-input {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #0f172a;
  font-size: 12px;
}
.walkin-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.walkin-vip-btn {
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #475569;
  font-size: 11px;
  cursor: pointer;
}
.walkin-vip-btn.active { border-color: #d97706; background: #fef3c7; color: #92400e; font-weight: 600; }
.h5-sheet.is-dark .walkin-box { border-top-color: #334155; }
.h5-sheet.is-dark .walkin-toggle { background: rgba(37, 99, 235, 0.16); color: #93c5fd; border-color: #3b82f6; }
.h5-sheet.is-dark .walkin-input,
.h5-sheet.is-dark .walkin-vip-btn { background: #1e293b; color: #f1f5f9; border-color: #475569; }
.h5-sheet.is-dark .walkin-vip-btn.active { background: rgba(217, 119, 6, 0.25); color: #fcd34d; border-color: #d97706; }

.h5-sheet.is-dark {
  border-color: #2f3a52;
  background: #121826;
  color: #e2e8f0;
  box-shadow: 0 14px 36px rgba(2, 6, 23, 0.65);
}

.h5-sheet.is-dark .seat-code-hero,
.h5-sheet.is-dark .person-main strong,
.h5-sheet.is-dark .route-summary,
.h5-sheet.is-dark .qr-meta strong,
.h5-sheet.is-dark .swap-card strong,
.h5-sheet.is-dark .picker-item strong {
  color: #f1f5f9;
}

.h5-sheet.is-dark .sheet-sub,
.h5-sheet.is-dark .person-dept,
.h5-sheet.is-dark .ext-id,
.h5-sheet.is-dark .person-empty,
.h5-sheet.is-dark .route-steps,
.h5-sheet.is-dark .readonly-tip,
.h5-sheet.is-dark .copy-hint,
.h5-sheet.is-dark .peer-label,
.h5-sheet.is-dark .qr-meta span,
.h5-sheet.is-dark .swap-card small,
.h5-sheet.is-dark .swap-card span,
.h5-sheet.is-dark .picker-item small,
.h5-sheet.is-dark .picker-empty {
  color: #94a3b8;
}

.h5-sheet.is-dark .occupant-card,
.h5-sheet.is-dark .qr-card,
.h5-sheet.is-dark .picker-item {
  border-color: #2c374e;
  background: #1a2234;
}

.h5-sheet.is-dark .qr-box {
  background: #ffffff;
  border-color: #cbd5e1;
}

.h5-sheet.is-dark .peer-chip {
  border-color: #0369a1;
  background: rgba(14, 116, 144, 0.28);
  color: #7dd3fc;
}

.h5-sheet.is-dark .swap-box {
  border-color: #78350f;
  background: rgba(120, 53, 15, 0.25);
}

.h5-sheet.is-dark .swap-card {
  border-color: #334155;
  background: #1e293b;
}

.h5-sheet.is-expanded {
  max-height: min(68dvh, 520px);
}
.sheet-grab-bar {
  display: flex;
  justify-content: center;
  width: 100%;
  padding: 2px 0 4px;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.sheet-grab-bar span {
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: #cbd5e1;
}
.h5-sheet.is-dark .sheet-grab-bar span {
  background: #475569;
}
.card-preview-box {
  display: grid;
  gap: 8px;
  text-align: center;
  color: var(--van-text-color, #0f172a);
}
.card-preview-img {
  width: 100%;
  height: auto;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
}
.card-preview-box small {
  font-size: 12px;
  color: var(--van-text-color-2, #64748b);
}
.h5-sheet.is-dark .guard-note {
  color: #fca5a5;
}
.h5-sheet.is-dark :deep(.van-button--danger.van-button--plain) {
  color: #fca5a5;
  border-color: rgba(248, 113, 113, 0.55);
  background: rgba(127, 29, 29, 0.28);
}
.h5-sheet.is-dark :deep(.van-button--warning.van-button--plain) {
  color: #fcd34d;
  border-color: rgba(251, 191, 36, 0.55);
  background: rgba(120, 53, 15, 0.28);
}
.h5-sheet.is-dark :deep(.van-button--default) {
  background: #232d42;
  border-color: #3b4b6b;
  color: #e2e8f0;
}
</style>
