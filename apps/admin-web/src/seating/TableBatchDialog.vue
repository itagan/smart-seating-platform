<script setup lang="ts">
import { createUuid } from '../../../shared/uuid';
import { shallowRef, watch } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton } from '../ep';
import { findTableLockTargets, type ProjectedSeat } from './seating-projection';
import type { PlanState, TableAction, TableCommand } from './seating-types';
import type { useSeatingWorkspace } from './useSeatingWorkspace';

const props = defineProps<{workspace: ReturnType<typeof useSeatingWorkspace>; canEdit: boolean}>();
const workspace = props.workspace;
const verbs = {CLEAR: '清空', LOCK: '锁定', UNLOCK: '解锁'} as const;

/**
 * 展示和命令共享同一组选中席位。弹窗只保存本次确认所需的引用，
 * 不随名单重排重新选席，响应丢失后仍可按原命令身份查重。
 */
const preview = shallowRef<{
  plan: PlanState;
  table: string;
  command: TableCommand;
  rows: readonly ProjectedSeat[];
  unchanged: number;
}>();

watch([workspace.activePlan, workspace.eventId, workspace.ruleSetRevision, workspace.ruleSetV1,
  workspace.ruleSyncStatus, workspace.ruleBaselineReady, () => props.canEdit], () => {
  preview.value = undefined;
}, {flush:'sync'});

/** 清空只退回已入座且未锁定的人员，锁定和解锁同时覆盖可用空席。 */
function open(entityId: string, action: TableAction) {
  const plan = workspace.activePlan.value;
  const projection = workspace.projection.value;
  if (!plan || !projection || !props.canEdit || workspace.busy.value) return;
  if (workspace.pendingCommandId.value || workspace.conflictNeedsReload.value) {
    workspace.error.value = '请先查回上一条命令或重新加载最新方案。';
    return;
  }
  if (!workspace.ruleBaselineReady.value || !['synced','local-only'].includes(workspace.ruleSyncStatus.value)) {
    workspace.error.value = '请先完成规则读取或保存，再核对本桌操作。';
    return;
  }
  const tableSeats = projection.seats.filter(seat => seat.entityId === entityId);
  const rows = action === 'CLEAR'
    ? tableSeats.filter(seat => seat.person && !seat.locked && !seat.disabled)
    : findTableLockTargets(projection, entityId, action === 'LOCK');
  if (!rows.length) return;
  workspace.error.value = '';
  preview.value = {
    plan, rows, table:rows[0].entityName, unchanged:tableSeats.length - rows.length,
    command:{
      type:'AdjustTableSeats', commandId:createUuid(), baseRevision:plan.planRevision,
      ruleRevision:workspace.ruleSetRevision.value, people:plan.people, entityId, action,
      targets:rows.map(row => ({seatId:row.seatId, personId:row.person?.personId ?? null, locked:row.locked})),
    },
  };
}

/** 失败保留核对现场。409 需要重新打开方案，不能拿旧名单换一个修订重发。 */
async function confirm() {
  const current = preview.value;
  if (!current || !props.canEdit || workspace.busy.value) return;
  const label = `${verbs[current.command.action]}${current.table}的 ${current.rows.length} 席`;
  const ok = await workspace.applyBatch(current.plan, current.command, label);
  if (ok || workspace.conflictNeedsReload.value) preview.value = undefined;
}

defineExpose({open});
</script>

<template>
  <ElDialog class="seating-solid-dialog" title="核对整桌操作" :model-value="!!preview" width="min(540px, 92vw)" append-to-body
    :show-close="!workspace.busy.value" :close-on-click-modal="false" :close-on-press-escape="!workspace.busy.value"
    @update:model-value="value => { if (!value && !workspace.busy.value) preview = undefined }">
    <template v-if="preview">
      <strong>{{ preview.table }} · {{ verbs[preview.command.action] }} {{ preview.rows.length }} 席 · 保持 {{ preview.unchanged }} 席</strong>
      <p v-if="preview.command.action === 'CLEAR'">以下人员将退回未排，已锁定的人员保持原座。</p>
      <p v-else>仅更改以下席位的锁定状态，人员和座次不变。停用席位不参与。</p>
      <div class="changes" tabindex="0" role="region" aria-label="本桌变更明细">
        <table>
          <thead><tr><th>席号</th><th>姓名 · 编号</th><th>变更后</th></tr></thead>
          <tbody>
            <tr v-for="row in preview.rows" :key="row.seatId">
              <td>{{ row.code }}</td>
              <td>{{ row.person ? row.person.name + ' · ' + (row.person.externalId || row.person.personId) : '空席' }}</td>
              <td>{{ preview.command.action === 'CLEAR' ? '未排' : preview.command.action === 'LOCK' ? '已锁定' : '已解锁' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>方案 r{{ preview.command.baseRevision }} · 规则 r{{ preview.command.ruleRevision }} · 提交后可整批撤销</p>
      <p v-if="workspace.error.value" role="alert">{{ workspace.error.value }}</p>
    </template>
    <template #footer>
      <ElButton :disabled="workspace.busy.value" @click="preview = undefined">取消</ElButton>
      <ElButton v-if="preview" :type="preview.command.action === 'CLEAR' ? 'danger' : 'primary'"
        :loading="workspace.busy.value" @click="confirm">确认{{ verbs[preview.command.action] }}</ElButton>
    </template>
  </ElDialog>
</template>

<style scoped>
.changes { max-height:min(42vh, 400px); overflow:auto; }
table { width:100%; border-collapse:collapse; }
th, td { padding:6px 8px; border-bottom:1px solid var(--el-border-color-light); text-align:left; overflow-wrap:anywhere; }
th { position:sticky; top:0; background:var(--el-fill-color-light); }
th:last-child { width:6em; }
[role=alert] { color:var(--el-color-danger-dark-2); }
</style>
