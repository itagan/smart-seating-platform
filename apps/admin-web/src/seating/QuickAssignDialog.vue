<script setup lang="ts">
import { createUuid } from '../../../shared/uuid';
import { shallowRef, watch } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton } from '../ep';
import { planAutoAssignments, planTableAutoAssignments, planZoneAutoAssignments, projectSeatingState, type AutoAssignStrategy } from './seating-projection';
import { resolveZoneEntityIds } from './rule-matching';
import { previewManualAssign } from './manual-seating-preview';
import { eligibilityIssue, type TrialIssue } from './rule-candidate';
import type { PlanState } from './seating-types';
import type { useSeatingWorkspace } from './useSeatingWorkspace';

const props = defineProps<{workspace:ReturnType<typeof useSeatingWorkspace>; canEdit:boolean}>();
const workspace = props.workspace;
type Scope =
  | {strategy:AutoAssignStrategy}
  | {strategy:'table'; entityId:string; department?:string}
  | {strategy:'zone'; zoneId:string; zoneName:string; department?:string};

/**
 * 全场快捷策略和桌内筛选只是配对来源。展示行和提交命令共用同一组稳定身份，
 * 不从展示顺序反查人员，也不在确认时重跑策略。网络失败保留原命令编号。
 */
const candidate = shallowRef<{
  plan:PlanState; revision:number; commandId:string; title:string; remaining:readonly Pick<TrialIssue,'person'|'reason'>[];
  rows:readonly {personId:string; seatId:string; reason:string; person:string; seat:string}[];
}>();

/** 在新基线生效前同步撤销确认资格，含异步加载、冲突重读及权限变化。 */
watch([workspace.activePlan, workspace.eventId, workspace.ruleSetRevision, workspace.ruleSetV1,
  workspace.ruleSyncStatus, workspace.ruleBaselineReady, () => props.canEdit], () => {
  candidate.value = undefined;
}, {flush:'sync'});

function preview(scope:Scope) {
  const plan = workspace.activePlan.value;
  const projection = workspace.projection.value;
  if (!plan || !projection || !props.canEdit || workspace.busy.value) return;
  if (workspace.pendingCommandId.value) {
    workspace.error.value = '请先查回上一条命令的结果。';
    return;
  }
  if (workspace.conflictNeedsReload.value) {
    workspace.error.value = '方案或规则已变化，请重新加载最新方案后预览。';
    return;
  }
  if (!workspace.ruleBaselineReady.value || !['synced','local-only'].includes(workspace.ruleSyncStatus.value)) {
    workspace.error.value = '规则尚未读取或保存完成。请稍后再试，或前往规则编排检查保存状态。';
    return;
  }
  workspace.error.value = '';
  const rawPairs = scope.strategy === 'table'
    ? planTableAutoAssignments(projection, scope.entityId, scope.department)
    : scope.strategy === 'zone'
      ? planZoneAutoAssignments(projection, resolveZoneEntityIds([scope.zoneId], plan.document), scope.department)
      : planAutoAssignments(projection, 200, scope.strategy).pairs;
  // 仅当规则已保存（ruleRevision > 0）时按服务端基线复核硬约束，避免混入未保存本地建议。
  const effectiveRules = workspace.ruleSetRevision.value > 0
    ? workspace.ruleSetV1.value
    : { schemaVersion: 1 as const, rules: [] };
  let simPlan: PlanState = plan;
  let simProjection = projection;
  const pairs: Array<(typeof rawPairs)[number]> = [];
  const blockedReasons = new Map<string, string>();
  for (const pair of rawPairs) {
    const impact = previewManualAssign(simPlan, simProjection, effectiveRules, pair.person.personId, pair.seat.seatId);
    if (impact.blockedReason) {
      if (!blockedReasons.has(pair.person.personId)) {
        blockedReasons.set(pair.person.personId, impact.blockedReason);
      }
      continue;
    }
    pairs.push(pair);
    simPlan = {
      ...simPlan,
      assignments: [...simPlan.assignments, { personId: pair.person.personId, seatId: pair.seat.seatId, locked: false }],
    };
    // 仅当存在已保存规则时才需要重建中间态投影以复核同桌/容量类约束
    if (effectiveRules.rules.length > 0) {
      simProjection = projectSeatingState(simPlan);
    }
  }
  // 快捷策略只解释本次筛选、硬规则阻断与可用空席，保存规则由提交事务复核。
  const assigned = new Set(pairs.map(p => p.person.personId));
  const department = scope.strategy === 'table' || scope.strategy === 'zone' ? scope.department?.trim() : undefined;
  const remaining = projection.unassignedPeople.filter(p => !assigned.has(p.personId)).map(person => {
    const status = eligibilityIssue(person);
    if (status) return {person,reason:status};
    const blocked = blockedReasons.get(person.personId);
    if (blocked) return {person,reason:blocked};
    if (department && person.department !== department) return {person,reason:'不在所选部门，请调整部门筛选。'};
    if (scope.strategy === 'table') return {person,reason:'本桌没有剩余可用席位，请换桌或检查锁定、停用状态。'};
    if (scope.strategy === 'zone') return {person,reason:`「${scope.zoneName}」没有剩余可用席位，请换区或检查锁定、停用状态。`};
    if (pairs.length >= 50 && projection.counts.availableSeats > pairs.length) {
      return { person, reason: '本次达到 50 人上限，请确认后分批补排。' };
    }
    if (pairs.length === 0 && projection.counts.availableSeats > 0) {
      return { person, reason: '当前规则限制或桌台容量不足，暂无可自动安排的空席。' };
    }
    return { person, reason: '全场没有剩余可用席位，请检查锁定、停用状态或增加席位。' };
  });
  const title = scope.strategy === 'table'
    ? (projection.seats.find(s => s.entityId === scope.entityId)?.entityName ?? '本桌') + ' · ' + (scope.department || '全部部门')
    : scope.strategy === 'zone'
      ? `${scope.zoneName} · ${scope.department || '全部部门'}`
      : scope.strategy === 'vip-first' ? 'VIP 优先前排' : '同部门同桌聚拢';
  candidate.value = {
    plan, title, revision:workspace.ruleSetRevision.value, commandId:createUuid(),
    remaining,
    rows:pairs.map(({person,seat}) => ({
      personId:person.personId, seatId:seat.seatId, reason:title,
      person:person.name + ' · ' + (person.externalId || person.personId),
      seat:seat.entityName + ' · ' + seat.code,
    })),
  };
}

async function confirm() {
  const current = candidate.value;
  if (!current?.rows.length || !props.canEdit || workspace.busy.value) return;
  const applied = await workspace.applyRuleCandidate(current.plan, current.revision, current.rows, false, current.commandId);
  if (applied || workspace.conflictNeedsReload.value) candidate.value = undefined;
}

defineExpose({preview});
</script>

<template>
  <ElDialog :model-value="!!candidate" class="seating-solid-dialog" title="核对智能补排" width="min(540px, 92vw)" append-to-body
    :show-close="!workspace.busy.value" :close-on-click-modal="false" :close-on-press-escape="!workspace.busy.value"
    @update:model-value="visible => { if (!visible && !workspace.busy.value) candidate = undefined }">
    <template v-if="candidate">
      <strong>{{ candidate.title }} · 新排 {{ candidate.rows.length }} 人 · 全场仍未排 {{ candidate.remaining.length }} 人</strong>
      <p>方案 r{{ candidate.plan.planRevision }} · 只填空席，保留现有座次和锁定。</p>
      <p>{{ candidate.revision ? '提交时复核已保存规则 r' + candidate.revision + ' 的硬约束。' : '本场尚无已保存规则，本地建议不参与快捷补排。' }}</p>
      <details v-if="candidate.remaining.length" :open="!candidate.rows.length">
        <summary>查看未排原因（{{ candidate.remaining.length }}）</summary>
        <div class="issues" tabindex="0" role="region" aria-label="快捷补排未排原因">
          <p v-for="issue in candidate.remaining" :key="issue.person.personId">
            <b>{{ issue.person.name }} · {{ issue.person.externalId || issue.person.personId }}</b>　{{ issue.reason }}
          </p>
        </div>
      </details>
      <p v-else-if="!candidate.rows.length">没有待补排人员。</p>
      <div v-if="candidate.rows.length" class="pairs" tabindex="0" role="region" aria-label="补排人员与席位">
        <table>
          <thead><tr><th>姓名 · 编号</th><th>桌台 · 席号</th></tr></thead>
          <tbody><tr v-for="row in candidate.rows" :key="row.personId">
            <td>{{ row.person }}</td><td>{{ row.seat }}</td>
          </tr></tbody>
        </table>
      </div>
      <p v-if="workspace.error.value" role="alert">{{ workspace.error.value }}</p>
    </template>
    <template #footer>
      <ElButton :disabled="workspace.busy.value" @click="candidate = undefined">取消补排</ElButton>
      <ElButton type="primary" :disabled="!candidate?.rows.length" :loading="workspace.busy.value" @click="confirm">确认补排</ElButton>
    </template>
  </ElDialog>
</template>

<style scoped>
summary { color:#1e40af; cursor:pointer; padding:6px 0; }
.issues { max-height:18vh; overflow:auto; overflow-wrap:anywhere; }
.issues p { padding:4px; margin:0; border-bottom:1px solid var(--el-border-color-light); }
details[open] ~ .pairs { max-height:26vh; }
.pairs { max-height:min(41vh, 440px); overflow:auto; }
table { width:100%; table-layout:fixed; border-collapse:collapse; }
th, td { padding:6px 8px; border-bottom:1px solid var(--el-border-color-light); text-align:left; overflow-wrap:anywhere; }
th { position:sticky; top:0; background:var(--el-fill-color-light); }
[role=alert] { color:var(--el-color-danger-dark-2); }
</style>
