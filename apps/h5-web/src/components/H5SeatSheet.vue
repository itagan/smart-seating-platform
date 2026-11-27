<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElAlert, ElButton, ElInput, ElTag } from "../lib/ep";
import {
  validateAssignCandidate,
  validateSwapCandidate,
  type EntranceGuide,
  type ProjectedSeat,
} from "../lib/seating-projection";
import type { PersonSummary, SeatingPlanCommand } from "../types/seating";

const props = defineProps<{
  seat: ProjectedSeat | null;
  swapSourceSeat: ProjectedSeat | null;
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
}>();

const emit = defineEmits<{
  close: [];
  focusSeat: [seatId: string];
  startSwap: [seatId: string];
  cancelSwap: [];
  confirmSwap: [seatA: string, seatB: string];
  assign: [personId: string, seatId: string];
  unassign: [seatId: string];
  setLocked: [seatId: string, locked: boolean];
  setDisabled: [seatId: string, disabled: boolean];
  lookupRecovery: [];
  retryRecovery: [];
  reloadLatest: [];
  dismissError: [];
}>();

const pickingPerson = ref(false);
const personKeyword = ref("");

watch(
  () => props.seat?.seatId,
  () => {
    pickingPerson.value = false;
    personKeyword.value = "";
  },
);

const statusLabel = computed(() => {
  if (!props.seat) return "";
  if (props.seat.disabled) return "不可用";
  if (props.seat.locked) return "已锁定";
  if (props.seat.person) return "已排座";
  return "空座可排";
});

const statusTagType = computed<"info" | "warning" | "success" | "danger">(() => {
  if (!props.seat) return "info";
  if (props.seat.disabled) return "info";
  if (props.seat.locked) return "warning";
  if (props.seat.person) return "success";
  return "info";
});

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
</script>

<template>
  <aside
    v-if="seat || swapSourceSeat || pendingRecovery"
    class="h5-sheet"
    aria-label="席位详情与轻量调整"
  >
    <header class="sheet-head">
      <div class="sheet-title">
        <strong>{{ seat ? `席位 ${seat.code}` : `待交换 ${swapSourceSeat?.code}` }}</strong>
        <ElTag v-if="seat" size="small" :type="statusTagType">{{ statusLabel }}</ElTag>
        <span class="sheet-sub">
          {{ seat ? `${seat.entityName}${seat.zoneName ? ` · ${seat.zoneName}` : ''}` : '请在图上点击第二个席位完成对照' }}
        </span>
      </div>
      <div class="sheet-head-actions">
        <ElButton v-if="seat" size="small" @click="emit('focusSeat', seat.seatId)">定位</ElButton>
        <ElButton size="small" aria-label="关闭详情" @click="emit('close')">关闭</ElButton>
      </div>
    </header>

    <ElAlert
      v-if="conflictNotice"
      type="warning"
      :closable="false"
      show-icon
      class="sheet-alert"
      :title="conflictNotice"
    >
      <template #default>
        <ElButton size="small" type="warning" :disabled="busy" @click="emit('reloadLatest')">加载最新方案</ElButton>
      </template>
    </ElAlert>

    <ElAlert
      v-if="pendingRecovery"
      type="error"
      :closable="false"
      show-icon
      class="sheet-alert"
      :title="`写入结果待确认：${pendingRecovery.label}`"
    >
      <template #default>
        <div class="recovery-actions">
          <ElButton size="small" :disabled="busy" @click="emit('lookupRecovery')">查回命令结果</ElButton>
          <ElButton size="small" type="primary" :disabled="busy" @click="emit('retryRecovery')">原命令重试</ElButton>
        </div>
      </template>
    </ElAlert>

    <ElAlert
      v-if="actionError"
      type="error"
      show-icon
      class="sheet-alert"
      :title="actionError"
      @close="emit('dismissError')"
    />

    <!-- 换座对照预览区 -->
    <section v-if="swapSourceSeat" class="swap-box" aria-label="换座对照确认">
      <div class="swap-pair">
        <div class="swap-card">
          <small>源席位 · {{ swapSourceSeat.code }}</small>
          <strong>{{ swapSourceSeat.person?.name ?? '空座' }}</strong>
          <span>{{ swapSourceSeat.person?.department ?? swapSourceSeat.entityName }}</span>
        </div>
        <span class="swap-arrow">⇄</span>
        <div class="swap-card">
          <small>目标席位 · {{ seat?.code ?? '请点选画布席位' }}</small>
          <strong>{{ seat ? (seat.person?.name ?? '空座') : '等待选择…' }}</strong>
          <span>{{ seat ? (seat.person?.department ?? seat.entityName) : '点击任意未锁定可用席位' }}</span>
        </div>
      </div>
      <p v-if="seat && swapValidationError" class="guard-note">{{ swapValidationError }}</p>
      <div class="sheet-actions">
        <ElButton
          v-if="seat && !swapValidationError"
          type="primary"
          size="small"
          :disabled="busy || !!pendingRecovery"
          @click="emit('confirmSwap', swapSourceSeat.seatId, seat.seatId)"
        >
          确认原子换座
        </ElButton>
        <ElButton size="small" :disabled="busy" @click="emit('cancelSwap')">取消换座</ElButton>
      </div>
    </section>

    <template v-if="seat">
      <section class="occupant-card">
        <template v-if="seat.person">
          <div class="person-main">
            <strong>{{ seat.person.name }}</strong>
            <ElTag v-if="seat.person.vipLevel !== 'NORMAL'" size="small" type="warning">{{ seat.person.vipLevel }}</ElTag>
            <span class="ext-id">{{ seat.person.externalId }}</span>
          </div>
          <p class="person-meta">{{ seat.person.department }} · {{ seat.person.title }}</p>
        </template>
        <p v-else class="person-empty">
          {{ seat.disabled ? '该席位已标记为不可用' : '当前为空座，可在方案态指派人员或从邻席调入' }}
        </p>
        <p class="seat-coords">
          声明坐标 X {{ seat.x.toFixed(1) }} m · Z {{ seat.z.toFixed(1) }} m
          <template v-if="entranceGuide">
            · 距{{ entranceGuide.entranceName }}约 {{ entranceGuide.distanceMeters }} m
          </template>
        </p>
      </section>

      <!-- 发布态只读提示 -->
      <p v-if="mode === 'release'" class="readonly-tip">
        当前为「发布态」只读快照，不直接写入调整；需调整请切换至「方案态」。
      </p>

      <!-- 方案态轻量调整操作区 -->
      <section v-else-if="canEdit && !swapSourceSeat" class="plan-controls">
        <div class="sheet-actions">
          <ElButton
            v-if="!seat.person && !seat.disabled && !seat.locked"
            type="primary"
            size="small"
            :disabled="busy || !!pendingRecovery"
            @click="pickingPerson = !pickingPerson"
          >
            {{ pickingPerson ? '收起名单' : '指派人员' }}
          </ElButton>
          <ElButton
            v-if="seat.person && !seat.locked"
            type="primary"
            size="small"
            :disabled="busy || !!pendingRecovery"
            @click="emit('startSwap', seat.seatId)"
          >
            发起换座
          </ElButton>
          <ElButton
            v-if="seat.person && !seat.locked"
            size="small"
            :disabled="busy || !!pendingRecovery"
            @click="emit('unassign', seat.seatId)"
          >
            移出此席
          </ElButton>
          <ElButton
            size="small"
            :disabled="busy || seat.disabled || !!pendingRecovery"
            @click="emit('setLocked', seat.seatId, !seat.locked)"
          >
            {{ seat.locked ? '解除锁定' : '锁定席位' }}
          </ElButton>
          <ElButton
            v-if="!seat.person && !seat.locked"
            size="small"
            :disabled="busy || !!pendingRecovery"
            @click="emit('setDisabled', seat.seatId, !seat.disabled)"
          >
            {{ seat.disabled ? '恢复可用' : '设为不可用' }}
          </ElButton>
        </div>

        <div v-if="pickingPerson" class="person-picker">
          <ElInput
            v-model="personKeyword"
            size="small"
            clearable
            placeholder="搜索待排人员姓名、工号或部门"
            aria-label="搜索待排人员"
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
                <ElTag size="small">{{ person.vipLevel === 'NORMAL' ? '指派' : person.vipLevel }}</ElTag>
              </button>
            </li>
            <li v-if="!filteredUnassigned.length" class="picker-empty">没有符合条件的待排人员</li>
          </ul>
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
  max-height: min(62vh, 440px);
  overflow: auto;
  display: grid;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 16px;
  border: 1px solid #dbe4f2;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(12px);
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
}

@media (min-width: 900px) {
  .h5-sheet {
    left: auto;
    top: 12px;
    right: 12px;
    bottom: auto;
    width: 340px;
    max-height: calc(100% - 24px);
  }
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

.sheet-title strong {
  font-size: 15px;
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

.sheet-alert :deep(.el-alert__content) {
  display: grid;
  gap: 6px;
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
  gap: 4px;
  padding: 10px 12px;
  border-radius: 12px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
}

.person-main {
  display: flex;
  align-items: center;
  gap: 8px;
}

.person-main strong {
  font-size: 15px;
  color: #0f172a;
}

.ext-id {
  margin-left: auto;
  font-size: 12px;
  color: #64748b;
  font-variant-numeric: tabular-nums;
}

.person-meta,
.person-empty,
.seat-coords,
.readonly-tip {
  margin: 0;
  font-size: 12px;
  color: #475569;
  line-height: 1.45;
}

.seat-coords {
  color: #64748b;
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
</style>
