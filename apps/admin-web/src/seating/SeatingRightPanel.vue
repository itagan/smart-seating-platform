<script setup lang="ts">
import { createUuid } from '../../../shared/uuid';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { describeConditions } from './person-fields';
import TableBatchDialog from './TableBatchDialog.vue';
import { previewManualAssign } from './manual-seating-preview';
import { planTableSwap, planTableTransfer } from './seating-table-transfer';
import { resolveZoneEntityIds } from './rule-matching';
import { buildPublishPreflight } from './publish-preflight';
import { diffReleaseSnapshots, type ReleaseSnapshotComparable, type ReleaseSnapshotDiff } from './release-diff';
import { downloadReleaseDiffCsv, downloadReleaseSnapshotCsv } from './seating-export';
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { ElButton, ElInput, ElOption, ElSelect } from '../ep';
import { summarizeTableSeats, type ProjectedSeat, type SeatingProjection } from './seating-projection';
import type { PersonSummary } from './seating-types';
import type { useSeatingWorkspace } from './useSeatingWorkspace';

type TableSeatSummary = NonNullable<ReturnType<typeof summarizeTableSeats>>;

/**
 * 排座工作台右栏面板：
 * 承载单席操作（入座/取消/互换/锁定/不可用）、整桌批量操作（补排/清空/整桌锁定），
 * 以及不可变正式排座版本发布与 H5 查座端跳转入口。
 */
const props = defineProps<{
  workspace: ReturnType<typeof useSeatingWorkspace>;
  canEdit: boolean;
  activePlan: boolean;
  activePlanName?: string;
  projection: SeatingProjection | null;
  selectedSeat?: ProjectedSeat | null;
  selectedPerson?: PersonSummary | null;
  selectedTableSummary: TableSeatSummary | null;
  departments: readonly string[];
  highlightedSeatId?: string;
  h5Url?: string;
}>();

const emit = defineEmits<{
  previewTable:[entityId:string, department?:string];
  previewZone:[zoneId:string, zoneName:string, department?:string];
  assigned:[];
  backToLookup:[];
  locateSeat:[seatId:string];
  openRules:[];
}>();
const seatInfo = ref<HTMLElement>();
const assignButton = ref<InstanceType<typeof ElButton>>();

/** 仅可操作的空席提供确认。已锁定的原席、过期方案和未查回的写操作均不可移动。 */
const previousSeat = computed(() => props.selectedPerson
  ? props.projection?.seatByPersonId.get(props.selectedPerson.personId) : undefined);
const canAssign = computed(() => props.canEdit && props.selectedPerson && props.selectedSeat
  && !props.selectedSeat.person && !props.selectedSeat.locked && !props.selectedSeat.disabled
  && !previousSeat.value?.locked && !props.workspace.swapSourceSeatId.value);
const blocked = computed(() => props.workspace.busy.value || props.workspace.conflictNeedsReload.value
  || !!props.workspace.pendingCommandId.value);
const plan = computed(() => props.workspace.activePlan.value);
const assignImpact = computed(() =>
  canAssign.value && plan.value && props.projection && props.selectedPerson && props.selectedSeat
    ? previewManualAssign(
        plan.value,
        props.projection,
        props.workspace.ruleSetV1.value,
        props.selectedPerson.personId,
        props.selectedSeat.seatId,
      )
    : null,
);

function focusSelection() {
  const button = assignButton.value?.$el as HTMLButtonElement | undefined;
  if (button && !button.disabled) button.focus();
  else seatInfo.value?.focus();
}

async function confirmSeat() {
  if (!canAssign.value || blocked.value || assignImpact.value?.blockedReason || !props.selectedPerson || !props.selectedSeat) return;
  await props.workspace.assignPersonToSeat(props.selectedPerson.personId, props.selectedSeat.seatId);
  emit('assigned');
}

defineExpose({focusSelection});
const tableDialog = ref<InstanceType<typeof TableBatchDialog>>();
const tableDeptFilter = ref('');
const releaseName = ref('');
const seatOpsOpen = ref(true);
const showAllWarnings = ref(false);
const rulesPending = computed(() => !props.workspace.ruleBaselineReady.value || !['synced','local-only'].includes(props.workspace.ruleSyncStatus.value));

/** 历史版本只展示冻结快照与规则依据；迟到的请求不能写入另一活动或版本，绝不读取当前草稿补齐。 */
const selectedRelease = ref('');
const snapshot = shallowRef<Awaited<ReturnType<typeof props.workspace.releaseSnapshot>>>();
const basis = computed(() => (snapshot.value === undefined ? undefined : snapshot.value?.ruleBasis ?? null));
const snapshotRows = computed(() => {
  const s = snapshot.value;
  if (!s) return [];
  const peopleById = new Map(s.people.map(p => [p.personId, p]));
  const seatsById = new Map(
    s.document.entities.flatMap(e => e.anchors.map(a => [a.seatId, { code: a.code, entityName: e.name }])),
  );
  return s.assignments.map(a => {
    const person = peopleById.get(a.personId);
    const seat = seatsById.get(a.seatId);
    return {
      personId: a.personId,
      personLabel: person ? `${person.name}${person.externalId ? ` · ${person.externalId}` : ''}` : a.personId,
      seatLabel: seat ? `${seat.entityName}·${seat.code}` : a.seatId,
    };
  });
});
const basisError = ref('');
let readGeneration = 0;
watch(props.workspace.eventId, () => {
  readGeneration++;
  selectedRelease.value = '';
  snapshot.value = undefined;
});

const diffOpen = ref(false);
const CURRENT_PLAN_DIFF_ID = '__current_plan__';
const diffBaseId = ref('');
const diffTargetId = ref('');
const diffLoading = ref(false);
const diffError = ref('');
const diffResult = shallowRef<ReleaseSnapshotDiff | null>(null);

function currentPlanAsComparable(): ReleaseSnapshotComparable | null {
  const p = plan.value;
  if (!p) return null;
  return {
    summary: {
      releaseId: CURRENT_PLAN_DIFF_ID,
      versionNumber: 0,
      name: `当前方案 · ${p.name}（r${p.planRevision}）`,
      planId: p.planId,
      planRevision: p.planRevision,
      planVersionId: CURRENT_PLAN_DIFF_ID,
      seatCount: p.document.entities.reduce((sum, e) => sum + e.anchors.length, 0),
      assignedCount: p.assignments.length,
      publishedBy: '未发布草稿',
      publishedAt: p.updatedAt,
    },
    document: p.document,
    people: p.people,
    assignments: [...p.assignments],
  };
}

function diffEndpointLabel(id: string): string {
  if (id === CURRENT_PLAN_DIFF_ID && plan.value) {
    return `当前方案（r${plan.value.planRevision}）`;
  }
  const rel = props.workspace.releases.value.find(item => item.releaseId === id);
  return rel ? `v${rel.versionNumber}` : id;
}

async function openReleaseDiff() {
  const items = props.workspace.releases.value;
  const current = plan.value;
  if (items.length < 1) return;
  const activeId = props.workspace.activeReleaseId.value ?? items[0].releaseId;
  const activeRel = items.find(item => item.releaseId === activeId) ?? items[0];
  const draftDiffers = Boolean(
    current && (activeRel.planId !== current.planId || activeRel.planRevision !== current.planRevision),
  );
  if (current && (draftDiffers || items.length < 2)) {
    diffBaseId.value = activeId;
    diffTargetId.value = CURRENT_PLAN_DIFF_ID;
  } else if (items.length >= 2) {
    diffTargetId.value = activeId;
    diffBaseId.value = items.find(item => item.releaseId !== diffTargetId.value)?.releaseId ?? items[1].releaseId;
  } else {
    return;
  }
  diffOpen.value = true;
  await computeReleaseDiff();
}

async function computeReleaseDiff() {
  if (!diffBaseId.value || !diffTargetId.value || diffBaseId.value === diffTargetId.value) {
    diffResult.value = null;
    diffError.value = diffBaseId.value === diffTargetId.value ? '请选择两个不同的版本进行对比。' : '';
    return;
  }
  diffLoading.value = true;
  diffError.value = '';
  try {
    const load = (id: string) =>
      id === CURRENT_PLAN_DIFF_ID
        ? Promise.resolve(currentPlanAsComparable())
        : (props.workspace.releaseSnapshot(id) as Promise<ReleaseSnapshotComparable>);
    const [base, target] = await Promise.all([load(diffBaseId.value), load(diffTargetId.value)]);
    if (!base || !target) {
      diffResult.value = null;
      diffError.value = '目标方案尚未加载完成。';
      return;
    }
    diffResult.value = diffReleaseSnapshots(base, target);
  } catch (err) {
    diffError.value = err instanceof Error ? err.message : '读取版本快照失败';
    diffResult.value = null;
  } finally {
    diffLoading.value = false;
  }
}

const zoneBatchId = ref('');
const zoneBatchDept = ref('');
watch([() => props.workspace.eventId.value, () => plan.value?.planId], () => {
  zoneBatchId.value = '';
  zoneBatchDept.value = '';
});
const zoneOptions = computed(() => {
  const currentPlan = plan.value;
  const proj = props.projection;
  if (!currentPlan || !proj) return [];
  return currentPlan.document.features
    .filter(f => f.kind === 'ZONE')
    .map(zone => {
      const entityIds = resolveZoneEntityIds([zone.featureId], currentPlan.document);
      let available = 0;
      for (const s of proj.seats) {
        if (entityIds.has(s.entityId) && s.status === 'available') available += 1;
      }
      return { zoneId: zone.featureId, name: zone.name, available };
    })
    .filter(z => z.name.length > 0);
});

const selectedZoneAvailable = computed(() =>
  zoneOptions.value.find(z => z.zoneId === zoneBatchId.value)?.available ?? 0,
);

function previewSelectedZone() {
  const selected = zoneOptions.value.find(z => z.zoneId === zoneBatchId.value);
  if (!selected) return;
  emit('previewZone', selected.zoneId, selected.name, zoneBatchDept.value || undefined);
}

const transferTargetId = ref('');
const transferTargets = computed(() => {
  const proj = props.projection;
  const seat = props.selectedSeat;
  const summary = props.selectedTableSummary;
  if (!proj || !seat || !summary || (!summary.assignedUnlocked && summary.available <= 0)) return [];
  const byTable = new Map<string, { entityId: string; entityName: string; available: number; assignedUnlocked: number; unlockedSlots: number }>();
  for (const s of proj.seats) {
    if (s.entityId === seat.entityId) continue;
    let item = byTable.get(s.entityId);
    if (!item) {
      item = { entityId: s.entityId, entityName: s.entityName, available: 0, assignedUnlocked: 0, unlockedSlots: 0 };
      byTable.set(s.entityId, item);
    }
    if (!s.disabled && !s.locked) item.unlockedSlots += 1;
    if (s.status === 'available') item.available += 1;
    if (s.person && !s.locked) item.assignedUnlocked += 1;
  }
  const sourceUnlockedSlots = summary.total - summary.disabled - summary.locked;
  const options: { entityId: string; entityName: string; mode: 'move' | 'swap'; available: number; assignedUnlocked: number; label: string }[] = [];
  for (const t of byTable.values()) {
    if (summary.assignedUnlocked > 0 && t.assignedUnlocked === 0 && t.available >= summary.assignedUnlocked) {
      options.push({ ...t, mode: 'move', label: `[迁空] ${t.entityName}（空${t.available}席）` });
    } else if (
      (summary.assignedUnlocked > 0 || t.assignedUnlocked > 0)
      && t.unlockedSlots >= summary.assignedUnlocked
      && sourceUnlockedSlots >= t.assignedUnlocked
    ) {
      options.push({
        ...t,
        mode: 'swap',
        label: `[互换] ${t.entityName}（已排${t.assignedUnlocked}/空${t.available}）`,
      });
    }
  }
  return options;
});

watch(() => props.selectedSeat?.entityId, () => {
  transferTargetId.value = '';
});

const shareCopied = ref(false);
const shareCopyError = ref('');
async function copyH5Url() {
  if (!props.h5Url) return;
  shareCopyError.value = '';
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(props.h5Url);
    } else {
      const textarea = document.createElement('textarea');
      textarea.value = props.h5Url;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (!ok) throw new Error('浏览器未允许复制');
    }
    shareCopied.value = true;
    setTimeout(() => { shareCopied.value = false; }, 2000);
  } catch {
    shareCopied.value = false;
    shareCopyError.value = '复制失败，请手动打开或复制 H5 链接';
  }
}

function locateNextAvailableSeat() {
  const seats = props.projection?.seats;
  const proj = props.projection;
  const currentPlan = plan.value;
  if (!seats?.length || !proj) return;
  const currentId = props.workspace.selectedSeatId.value;
  const idx = currentId ? seats.findIndex(s => s.seatId === currentId) : -1;
  const ordered = idx >= 0 ? [...seats.slice(idx + 1), ...seats.slice(0, idx + 1)] : seats;
  const person = props.selectedPerson;
  const next = ordered.find((s) => {
    if (s.status !== 'available') return false;
    if (!person || !currentPlan) return true;
    const impact = previewManualAssign(
      currentPlan,
      proj,
      props.workspace.ruleSetV1.value,
      person.personId,
      s.seatId,
    );
    return !impact.blockedReason;
  });
  if (next) {
    props.workspace.error.value = '';
    emit('locateSeat', next.seatId);
  } else if (person) {
    props.workspace.error.value = `「${person.name}」在当前规则允许的桌台下暂无可用空席，请调整规则或先空出对应席位。`;
  }
}

const transferPreview = shallowRef<{
  mode: 'move' | 'swap';
  sourceTable: string;
  targetTable: string;
  sourceCount: number;
  targetCount: number;
  pairs: readonly { personId: string; seatId: string; label: string }[];
  softWarnings: readonly { ruleName: string; message: string }[];
} | null>(null);

const rollbackTarget = shallowRef<{ releaseId: string; versionNumber: number; name: string; assignedCount: number; seatCount: number } | null>(null);

async function exportReleaseCsv(releaseId: string) {
  try {
    const snap = await props.workspace.releaseSnapshot(releaseId);
    downloadReleaseSnapshotCsv(snap);
  } catch (err) {
    props.workspace.error.value = err instanceof Error ? err.message : '导出该版本名单失败';
  }
}

function exportDiffCsv() {
  const diff = diffResult.value;
  if (!diff) return;
  downloadReleaseDiffCsv(`v${diff.baseVersion}`, `v${diff.targetVersion}`, diff);
}

async function confirmRollbackRelease() {
  const target = rollbackTarget.value;
  if (!target || props.workspace.busy.value) return;
  const ok = await props.workspace.activateRelease(target.releaseId, `v${target.versionNumber} · ${target.name}`);
  if (ok) rollbackTarget.value = null;
}

function requestTableTransferPreview() {
  const currentPlan = plan.value;
  const proj = props.projection;
  const seat = props.selectedSeat;
  const chosen = transferTargets.value.find(t => t.entityId === transferTargetId.value);
  if (!currentPlan || !proj || !seat || !chosen || props.workspace.busy.value) return;
  if (props.workspace.pendingCommandId.value || props.workspace.conflictNeedsReload.value || rulesPending.value) {
    props.workspace.error.value = '请先完成规则读取/保存或处理待恢复命令后再执行整桌调整。';
    return;
  }
  const result = chosen.mode === 'swap'
    ? planTableSwap(currentPlan, proj, props.workspace.ruleSetV1.value, seat.entityId, chosen.entityId)
    : (() => {
        const res = planTableTransfer(currentPlan, proj, props.workspace.ruleSetV1.value, seat.entityId, chosen.entityId);
        return { ...res, sourceCount: res.pairs.length, targetCount: 0 };
      })();
  if (result.blockedReason) {
    props.workspace.error.value = result.blockedReason;
    return;
  }
  if (!result.pairs.length) return;
  const targetSeat = proj.seats.find(s => s.entityId === chosen.entityId);
  transferPreview.value = {
    mode: chosen.mode,
    sourceTable: seat.entityName,
    targetTable: targetSeat?.entityName ?? chosen.entityId,
    sourceCount: result.sourceCount,
    targetCount: result.targetCount,
    pairs: result.pairs.map((p) => {
      const person = currentPlan.people.find(item => item.personId === p.personId);
      const fromSeat = proj.seatByPersonId.get(p.personId);
      const toSeat = proj.seatsById.get(p.seatId);
      return {
        personId: p.personId,
        seatId: p.seatId,
        label: `${person?.name ?? p.personId}：${fromSeat?.entityName ?? ''}·${fromSeat?.code ?? '?'} → ${toSeat?.entityName ?? ''}·${toSeat?.code ?? p.seatId}`,
      };
    }),
    softWarnings: [],
  };
}

async function confirmTableTransfer() {
  const currentPlan = plan.value;
  const current = transferPreview.value;
  if (!currentPlan || !current || props.workspace.busy.value) return;
  const actionLabel = current.mode === 'swap' ? '整桌互换' : '整桌迁移';
  const applied = await props.workspace.applyRuleCandidate(
    currentPlan,
    props.workspace.ruleSetRevision.value,
    current.pairs.map(p => ({ personId: p.personId, seatId: p.seatId, reason: `${actionLabel}：${current.sourceTable} ${current.mode === 'swap' ? '⇄' : '→'} ${current.targetTable}` })),
    false,
    createUuid(),
  );
  if (applied || props.workspace.conflictNeedsReload.value) {
    transferPreview.value = null;
    if (applied) transferTargetId.value = '';
  }
}

async function showBasis(id: string) {
  if (selectedRelease.value === id) {
    selectedRelease.value = '';
    snapshot.value = undefined;
    basisError.value = '';
    return;
  }
  const generation = ++readGeneration;
  selectedRelease.value = id;
  snapshot.value = undefined;
  basisError.value = '';
  try {
    const result = await props.workspace.releaseSnapshot(id);
    if (generation === readGeneration) snapshot.value = result;
  } catch {
    if (generation === readGeneration) basisError.value = '读取失败，请点击查看规则依据重试。';
  }
}

/**
 * 正式版属于活动，编辑修订属于方案。名称可能重复，只有稳定 ID 能判断是否换了方案。
 * 发布摘要不含规则修订，因此同一排座修订也不宣称规则与正式版完全一致。
 */
const live = computed(() => props.workspace.releases.value.find(
  item => item.releaseId === props.workspace.activeReleaseId.value,
));
const sourceName = computed(() => props.workspace.plans.value.find(
  item => item.planId === live.value?.planId,
)?.name ?? live.value?.planId);
const switching = computed(() => !!live.value && !!plan.value && live.value.planId !== plan.value.planId);
const reviewing = ref(false);
const publishConfirmOpen = ref(false);
const publishButton = ref<InstanceType<typeof ElButton>>();
const reviewBox = ref<HTMLElement>();

const needsPublishModalConfirm = computed(() => {
  const pf = preflight.value;
  if (!pf || switching.value) return false;
  return pf.unassignedCount > 0 || pf.validationSource !== 'SERVER_SYNCED' || pf.warnings.length > 0;
});

const preflight = computed(() =>
  plan.value && props.projection
    ? buildPublishPreflight({
        plan: plan.value,
        projection: props.projection,
        liveRelease: live.value,
        livePlanName: sourceName.value,
        ruleSet: props.workspace.ruleSetV1.value,
        ruleRevision: props.workspace.ruleSetRevision.value,
        ruleBaselineReady: props.workspace.ruleBaselineReady.value,
        ruleSyncStatus: props.workspace.ruleSyncStatus.value,
        serverValidationIssues: props.workspace.serverValidationIssues.value,
        validationStale: props.workspace.validationStale.value,
      })
    : null,
);

/**
 * 名称随方案隔离。确认期间任何基线变化都要重新核对，避免第二次点击采用新输入。
 */
watch([props.workspace.eventId, () => plan.value?.planId], () => { releaseName.value = ''; });
watch([plan, live, releaseName, props.workspace.ruleSetRevision, props.workspace.ruleSetV1,
  props.workspace.validationStale, rulesPending, blocked, () => props.canEdit],
  () => { reviewing.value = false; publishConfirmOpen.value = false; }, { flush: 'sync' });

async function cancelReview() {
  reviewing.value = false;
  await nextTick();
  publishButton.value?.$el.focus();
}

async function handlePublish(confirmed = false, modalConfirmed = false) {
  if (!props.activePlan || blocked.value || rulesPending.value || !props.canEdit) return;
  if (confirmed && !reviewing.value) return;
  if (switching.value && !confirmed) {
    reviewing.value = true;
    await nextTick();
    reviewBox.value?.focus();
    return;
  }
  if (!switching.value && needsPublishModalConfirm.value && !modalConfirmed) {
    publishConfirmOpen.value = true;
    return;
  }
  publishConfirmOpen.value = false;
  const submitted = plan.value;
  const published = await props.workspace.publishCurrentPlan(
    releaseName.value.trim() || `${props.activePlanName || '排座方案'} · 正式版`,
  );
  if (submitted !== plan.value) return;
  if (published) releaseName.value = '';
  if (confirmed) await cancelReview();
}
</script>

<template>
  <aside class="seating-right" aria-label="人席操作与版本发布">
    <section class="seating-card">
      <div class="card-head">
        <h2>席位与人员操作</h2>
        <div class="release-head-links">
          <ElButton v-if="projection?.counts.availableSeats" link type="primary" size="small"
                    :disabled="!selectedPerson"
                    :title="selectedPerson ? '定位适合当前人员的可用空席' : '请先在左侧选择一位未排人员'"
                    @click="locateNextAvailableSeat">
            定位空席
          </ElButton>
          <ElButton link size="small" @click="seatOpsOpen = !seatOpsOpen">{{ seatOpsOpen ? '收起' : '展开' }}</ElButton>
        </div>
      </div>
      <template v-if="seatOpsOpen">
      <div v-if="selectedSeat" class="detail-box">
        <div ref="seatInfo" class="seat-info" tabindex="-1" role="group" aria-label="当前席位"
             @keydown.esc.stop="emit('backToLookup')">
          <p><strong>{{ selectedSeat.entityName }} · {{ selectedSeat.code }} 号席</strong></p>
          <p class="hint">
            状态：{{ selectedSeat.disabled ? '不可用' : selectedSeat.person ? `已排给 ${selectedSeat.person.name}` : selectedSeat.locked ? '空席' : '空闲可用' }}{{ selectedSeat.locked ? ' · 已锁定' : '' }}
          </p>
          <p v-if="previousSeat?.locked && selectedSeat.seatId !== previousSeat.seatId" class="hint">
            原席 {{ previousSeat.code }} 已锁定，无法移动。
          </p>
        </div>
        <div v-if="canEdit" class="action-stack">
          <div v-if="assignImpact" class="impact-preview" role="region" aria-label="调整影响预览">
            <small class="hint">{{ assignImpact.summary }}</small>
            <p v-if="assignImpact.blockedReason" class="impact-block" role="alert">{{ assignImpact.blockedReason }}</p>
            <p v-for="warn in assignImpact.softWarnings" :key="warn.ruleId + warn.message" class="impact-warn">
              偏好提醒：{{ warn.ruleName }}（{{ warn.message }}）
            </p>
          </div>
          <ElButton v-if="canAssign && selectedPerson" ref="assignButton"
                    type="primary" size="small" :disabled="blocked || !!assignImpact?.blockedReason"
                    @keydown.esc.stop="emit('backToLookup')" @keydown.enter="(event:KeyboardEvent) => { if (event.repeat) event.preventDefault() }"
                    @click="confirmSeat">
            {{ previousSeat ? '从 ' + previousSeat.code + ' 移动' : '安排' }}「{{ selectedPerson.name }}」到 {{ selectedSeat.code }}
          </ElButton>
          <ElButton v-if="selectedSeat.person"
                    size="small" :disabled="workspace.busy.value || selectedSeat.locked"
                    :title="selectedSeat.locked ? '该席位已锁定，需先解锁后操作' : ''"
                    @click="workspace.unassignSeat(selectedSeat.seatId)">
            取消此席排座
          </ElButton>
          <ElButton v-if="selectedSeat.person"
                    size="small" :disabled="workspace.busy.value || selectedSeat.locked"
                    :title="selectedSeat.locked ? '该席位已锁定，需先解锁后操作' : ''"
                    @click="workspace.swapSourceSeatId.value = selectedSeat.seatId">
            与其他席位互换
          </ElButton>
          <ElButton size="small" :disabled="workspace.busy.value || selectedSeat.disabled"
                    @click="workspace.setSeatLock(selectedSeat.seatId, !selectedSeat.locked)">
            {{ selectedSeat.locked ? '解锁此席' : '锁定此席' }}
          </ElButton>
          <ElButton v-if="!selectedSeat.person" size="small" :disabled="workspace.busy.value || selectedSeat.locked"
                    @click="workspace.setSeatDisabled(selectedSeat.seatId, !selectedSeat.disabled)">
            {{ selectedSeat.disabled ? '恢复此席可用' : '设为不可用' }}
          </ElButton>
        </div>

        <div v-if="canEdit && selectedTableSummary" class="table-batch-box">
          <small class="hint">
            本桌汇总：{{ selectedTableSummary.total }} 席 · 空闲 {{ selectedTableSummary.available }} · 可清空 {{ selectedTableSummary.assignedUnlocked }}
          </small>
          <ElSelect v-if="departments.length" v-model="tableDeptFilter" size="small" clearable placeholder="本桌补排部门（全部）">
            <ElOption v-for="dept in departments" :key="dept" :value="dept" :label="dept" />
          </ElSelect>
          <ElButton size="small" :disabled="workspace.busy.value || !selectedTableSummary.available || !projection?.counts.unassignedPeople"
                    @click="emit('previewTable', selectedSeat.entityId, tableDeptFilter || undefined)">
            预览本桌补排
          </ElButton>
          <ElButton size="small" :disabled="workspace.busy.value || !selectedTableSummary.assignedUnlocked"
                    @click="tableDialog?.open(selectedSeat.entityId, 'CLEAR')">
            清空本桌未锁定排座
          </ElButton>
          <div v-if="transferTargets.length" class="table-transfer-row">
            <ElSelect v-model="transferTargetId" size="small" clearable placeholder="整桌迁移 / 互换至…">
              <ElOption v-for="t in transferTargets" :key="t.entityId" :value="t.entityId" :label="t.label" />
            </ElSelect>
            <ElButton size="small" :disabled="workspace.busy.value || !transferTargetId" @click="requestTableTransferPreview">
              {{ transferTargets.find(t => t.entityId === transferTargetId)?.mode === 'swap' ? '预览互换' : '预览迁移' }}
            </ElButton>
          </div>
          <div class="table-lock-row">
            <ElButton size="small" :disabled="workspace.busy.value || (selectedTableSummary.total - selectedTableSummary.disabled - selectedTableSummary.locked) <= 0"
                      @click="tableDialog?.open(selectedSeat.entityId, 'LOCK')">
              锁定整桌
            </ElButton>
            <ElButton size="small" :disabled="workspace.busy.value || !selectedTableSummary.locked"
                      @click="tableDialog?.open(selectedSeat.entityId, 'UNLOCK')">
              解锁整桌
            </ElButton>
          </div>
        </div>
      </div>
      <p v-else class="hint">按席号、桌名或已排姓名查找，也可点击画布查看席位。<template v-if="canEdit">先选人员，再查席确认。</template></p>

      <div v-if="selectedPerson" class="person-focus-box">
        <small class="hint">当前选中人员：<strong>{{ selectedPerson.name }}</strong>（{{ selectedPerson.department || '未分部门' }}）</small>
        <ElButton v-if="highlightedSeatId && highlightedSeatId !== workspace.selectedSeatId.value" size="small"
                  @click="workspace.selectedSeatId.value = highlightedSeatId">
          选中其所在席位
        </ElButton>
      </div>
      <div v-if="canEdit && zoneOptions.length && projection?.counts.unassignedPeople" class="person-focus-box">
        <small class="hint">按分区批量补排（共 {{ projection.counts.unassignedPeople }} 人未排）</small>
        <ElSelect v-model="zoneBatchId" size="small" clearable placeholder="选择目标分区…">
          <ElOption v-for="z in zoneOptions" :key="z.zoneId" :value="z.zoneId" :label="`${z.name}（空${z.available}席）`" />
        </ElSelect>
        <ElSelect v-if="departments.length" v-model="zoneBatchDept" size="small" clearable placeholder="全部部门">
          <ElOption v-for="dept in departments" :key="'zd-' + dept" :value="dept" :label="dept" />
        </ElSelect>
        <ElButton size="small" :disabled="workspace.busy.value || !zoneBatchId || selectedZoneAvailable <= 0" @click="previewSelectedZone">
          预览分区补排
        </ElButton>
      </div>
      </template>
      <template v-else>
        <p class="collapsed-context-strip" role="status">
          <template v-if="selectedSeat">
            <strong>{{ selectedSeat.entityName }}·{{ selectedSeat.code }}</strong>
            <span>{{ selectedSeat.disabled ? '不可用' : selectedSeat.person ? selectedSeat.person.name : '空席' }}{{ selectedSeat.locked ? ' · 已锁定' : '' }}</span>
          </template>
          <span v-else-if="selectedPerson">已选：{{ selectedPerson.name }}</span>
          <span v-else>尚未选中席位或人员</span>
        </p>
      </template>
    </section>

    <section class="seating-card releases-card">
      <div class="card-head">
        <h2>正式发布与版本</h2>
        <div class="release-head-links">
          <ElButton v-if="workspace.releases.value.length >= 2 || (workspace.releases.value.length >= 1 && !!plan)" link type="primary" size="small" @click="openReleaseDiff">
            版本对比
          </ElButton>
          <ElButton v-if="h5Url && workspace.releases.value.length" link type="primary" size="small" @click="copyH5Url">
            {{ shareCopied ? '已复制' : '复制链接' }}
          </ElButton>
          <a v-if="h5Url && workspace.releases.value.length" :href="h5Url" target="_blank" rel="noopener" class="h5-link">
            打开 H5
          </a>
        </div>
      </div>
      <div v-if="shareCopyError" class="impact-warn" role="status">{{ shareCopyError }}</div>
      <div v-if="live" class="release-context" :class="{ switching }" role="status">
        <strong>查座使用 v{{ live.versionNumber }} · {{ sourceName }} r{{ live.planRevision }}</strong>
        <span v-if="switching">编辑 r{{ plan?.planRevision }} · {{ plan?.name }}</span>
        <span v-else-if="plan && plan.planRevision !== live.planRevision">有未发布调整 · 正在编辑 r{{ plan.planRevision }}</span>
        <span v-else-if="plan">已同步线上 v{{ live.versionNumber }}</span>
      </div>
      <section v-if="preflight" class="preflight-box" aria-label="发布前核对">
        <div><b>编辑方案：</b>{{ preflight.planName }}（座次 r{{ preflight.planRevision }} · 已排 {{ preflight.assignedCount }}/{{ preflight.totalSeats }}）</div>
        <div><b>查座生效：</b>{{ preflight.liveVersionLabel }}</div>
        <div><b>规则与校验：</b>{{ preflight.ruleRevision ? `r${preflight.ruleRevision}` : '暂无已保存规则' }} · {{ preflight.validationSourceLabel }}</div>
        <div><b>未排人数：</b>{{ preflight.unassignedCount }} 人（不阻断发布）</div>
        <div v-if="!workspace.ruleBaselineReady.value && workspace.ruleSyncStatus.value === 'loading'" class="hint" role="status">
          正在读取规则基线…
        </div>
        <template v-else>
          <div v-for="(item, idx) in preflight.blockers" :key="'b-' + idx" class="preflight-block" role="alert">
            <span>阻断：{{ item.message }}</span>
            <ElButton v-if="item.seatId" link type="primary" size="small" @click="emit('locateSeat', item.seatId)">定位席位</ElButton>
            <ElButton v-else-if="item.ruleId" link type="primary" size="small" @click="emit('openRules')">前往规则</ElButton>
          </div>
        </template>
        <details v-if="preflight.warnings.length" class="preflight-warnings-details" :open="preflight.blockers.length > 0 || undefined">
          <summary>核对提醒（{{ preflight.warnings.length }} 项）</summary>
          <div v-for="(item, idx) in (showAllWarnings ? preflight.warnings : preflight.warnings.slice(0, 5))" :key="'w-' + idx" class="preflight-warn">
            <span>{{ item.message }}</span>
            <ElButton v-if="item.seatId" link type="primary" size="small" @click="emit('locateSeat', item.seatId)">定位席位</ElButton>
            <ElButton v-else-if="item.ruleId" link type="primary" size="small" @click="emit('openRules')">前往规则</ElButton>
          </div>
          <ElButton v-if="preflight.warnings.length > 5" link type="primary" size="small" @click="showAllWarnings = !showAllWarnings">
            {{ showAllWarnings ? '收起提醒' : `展开全部提醒（共 ${preflight.warnings.length} 项）` }}
          </ElButton>
        </details>
      </section>
      <div v-if="canEdit && activePlan" class="publish-box">
        <div v-if="workspace.pendingPublish.value" class="publish-review" role="alert" aria-label="待查回发布结果">
          <strong>发布响应未知（{{ workspace.pendingPublish.value.name }}）</strong>
          <span>请先查回服务端是否已生成版本；若未生成，可沿用原命令重试，不会产生重复版本。</span>
          <div>
            <ElButton size="small" type="primary" :disabled="workspace.busy.value" @click="workspace.lookupPendingPublish()">
              查回发布结果
            </ElButton>
            <ElButton size="small" :disabled="workspace.busy.value" @click="workspace.retryPendingPublish()">
              沿用原命令重试发布
            </ElButton>
            <ElButton size="small" :disabled="workspace.busy.value" @click="workspace.discardPendingPublish()">
              取消
            </ElButton>
          </div>
        </div>
        <ElButton v-if="!workspace.ruleBaselineReady.value && workspace.ruleSyncStatus.value === 'local-only'"
          size="small" @click="workspace.retryRuleLoad()">重新读取规则版本</ElButton>
        <small v-else-if="rulesPending">规则尚未保存，请先完成保存。</small>
        <small v-else-if="workspace.ruleSetRevision.value">发布前复核规则 r{{ workspace.ruleSetRevision.value }}</small>
        <small v-else>本地建议规则未保存，发布时不包含这些建议。</small>
        <ElButton v-if="workspace.ruleBaselineReady.value && !rulesPending && (workspace.validationStale.value || !workspace.serverValidationIssues.value)"
                  size="small" :disabled="workspace.busy.value" @click="workspace.validateRuleSetOnServer()">
          执行服务端校验
        </ElButton>
        <p v-if="live && projection && live.seatCount !== projection.counts.totalSeats" class="impact-warn" role="status">
          注意：当前方案（{{ projection.counts.totalSeats }} 席）与线上生效版本 v{{ live.versionNumber }}（{{ live.seatCount }} 席）规模不同，发布后将替换线上查座场馆。
        </p>
        <ElInput v-model="releaseName" size="small" placeholder="发布版本名称（如：会前终版）" :disabled="workspace.busy.value || !!workspace.pendingPublish.value" />
        <div v-if="reviewing && live && plan" ref="reviewBox" tabindex="-1" role="group"
          aria-label="确认切换查座方案" class="publish-review" @keydown.esc.stop.prevent="cancelReview">
          <strong>将切换至另一方案</strong>
          <span>发布后，查座端将使用「{{ plan.name }}」的 {{ plan.assignments.length }} 人座次（r{{ plan.planRevision }} · {{ workspace.ruleSetRevision.value ? `规则 r${workspace.ruleSetRevision.value}` : '无已保存规则' }}）。v{{ live.versionNumber }} 保留在历史版本中。</span>
          <span v-if="preflight && preflight.unassignedCount > 0">仍有 {{ preflight.unassignedCount }} 位人员尚未入座。</span>
          <span v-if="preflight && preflight.validationSource !== 'SERVER_SYNCED'">校验提示：{{ preflight.validationSourceLabel }}</span>
          <div>
            <ElButton size="small" @click="cancelReview">取消</ElButton>
            <ElButton type="primary" size="small" @click="handlePublish(true)">确认切换并发布</ElButton>
          </div>
        </div>
        <ElButton v-else ref="publishButton" type="primary" size="small"
                  :disabled="blocked || !!workspace.pendingPublish.value || !preflight?.canPublish"
                  :title="workspace.pendingPublish.value ? '请先查回或取消上一条发布请求' : preflight?.blockers[0]?.message || (blocked ? '请先处理当前操作或重新加载方案' : undefined)"
                  @click="handlePublish()">
          {{ switching ? '核对并切换发布方案' : '发布为当前查座版' }}
        </ElButton>
      </div>
      <ul v-if="workspace.releases.value.length" class="release-list">
        <li v-for="rel in workspace.releases.value" :key="rel.releaseId"
            :class="{ active: rel.releaseId === workspace.activeReleaseId.value }">
          <strong>{{ rel.releaseId === workspace.activeReleaseId.value ? '当前' : '历史' }} v{{ rel.versionNumber }} · {{ rel.name }}</strong>
          <small>{{ rel.assignedCount }}/{{ rel.seatCount }} 席 · {{ rel.publishedBy }}</small>
          <div style="display: flex; gap: 6px; flex-wrap: wrap;">
            <ElButton size="small" @click="showBasis(rel.releaseId)">{{ selectedRelease === rel.releaseId ? '收起规则依据' : '查看规则依据' }}</ElButton>
            <ElButton size="small" plain :disabled="workspace.busy.value" @click="exportReleaseCsv(rel.releaseId)">导出此版名单</ElButton>
            <ElButton v-if="canEdit && rel.releaseId !== workspace.activeReleaseId.value" size="small" type="warning" plain
                      :disabled="workspace.busy.value"
                      @click="rollbackTarget = { releaseId: rel.releaseId, versionNumber: rel.versionNumber, name: rel.name, assignedCount: rel.assignedCount, seatCount: rel.seatCount }">
              回滚为此版
            </ElButton>
          </div>
          <div v-if="selectedRelease === rel.releaseId" aria-live="polite" class="snapshot-detail">
            <p v-if="basisError" role="alert">{{ basisError }}</p>
            <p v-else-if="snapshot === undefined">正在读取发布记录…</p>
            <template v-else>
              <small>冻结快照：名单 {{ snapshot.people.length }} 人 · 已排 {{ snapshotRows.length }} 席</small>
              <ul v-if="snapshotRows.length" class="snapshot-rows" aria-label="冻结人席快照">
                <li v-for="row in snapshotRows.slice(0, 12)" :key="row.personId">{{ row.personLabel }} → {{ row.seatLabel }}</li>
                <li v-if="snapshotRows.length > 12">… 共 {{ snapshotRows.length }} 席</li>
              </ul>
              <p v-if="basis === null">此版本未记录规则依据（不从当前草稿补齐）。</p>
              <template v-else-if="basis">
                <b>发布规则 r{{ basis.ruleRevision }} · {{ basis.ruleSet.rules.length }} 条</b>
                <p v-for="rule in basis.ruleSet.rules" :key="rule.id">{{ rule.name }} · {{ !rule.enabled ? '已暂停' : rule.strength === 'HARD' ? '必须满足' : '尽量满足' }}
                  <small v-if="'selector' in rule && rule.selector.kind === 'MATCH'">{{ describeConditions(rule.selector) }}</small>
                </p>
                <p v-if="!basis.issues.length">发布时校验通过</p>
                <p v-for="(issue,index) in basis.issues" :key="index">{{ issue.ruleName }} · {{ issue.message }}</p>
              </template>
            </template>
          </div>
        </li>
      </ul>
      <p v-else class="hint">尚未发布正式排座版本。</p>
    </section>
    <TableBatchDialog ref="tableDialog" :workspace="workspace" :can-edit="canEdit" />
    <ElDialog
      class="seating-solid-dialog"
      :title="transferPreview?.mode === 'swap' ? '核对整桌互换' : '核对整桌迁移'"
      :model-value="!!transferPreview"
      width="min(480px, 92vw)"
      append-to-body
      :show-close="!workspace.busy.value"
      :close-on-click-modal="false"
      @update:model-value="v => { if (!v && !workspace.busy.value) transferPreview = null; }"
    >
      <template v-if="transferPreview">
        <p v-if="transferPreview.mode === 'swap'" class="hint" style="margin-bottom: 8px">
          将「<b>{{ transferPreview.sourceTable }}</b>」（{{ transferPreview.sourceCount }} 人）与「<b>{{ transferPreview.targetTable }}</b>」（{{ transferPreview.targetCount }} 人）的未锁定人员原子互换：
        </p>
        <p v-else class="hint" style="margin-bottom: 8px">
          将从「<b>{{ transferPreview.sourceTable }}</b>」迁移 <b>{{ transferPreview.pairs.length }}</b> 位未锁定人员至「<b>{{ transferPreview.targetTable }}</b>」：
        </p>
        <ul class="preflight-list">
          <li v-for="p in transferPreview.pairs" :key="p.personId">{{ p.label }}</li>
        </ul>
        <p v-if="workspace.error.value" class="impact-block" role="alert">{{ workspace.error.value }}</p>
      </template>
      <template #footer>
        <ElButton :disabled="workspace.busy.value" @click="transferPreview = null">取消</ElButton>
        <ElButton type="primary" :loading="workspace.busy.value" :disabled="workspace.busy.value" @click="confirmTableTransfer">
          {{ transferPreview?.mode === 'swap' ? '确认互换' : '确认迁移' }}
        </ElButton>
      </template>
    </ElDialog>
    <ElDialog
      class="seating-solid-dialog"
      title="确认回滚生效查座版本"
      :model-value="!!rollbackTarget"
      width="min(440px, 92vw)"
      append-to-body
      :show-close="!workspace.busy.value"
      :close-on-click-modal="false"
      @update:model-value="v => { if (!v && !workspace.busy.value) rollbackTarget = null; }"
    >
      <template v-if="rollbackTarget">
        <p class="hint" style="line-height: 1.55">
          将把线上 H5 查座端当前生效版本切换回历史快照
          <b>v{{ rollbackTarget.versionNumber }} · {{ rollbackTarget.name }}</b>（{{ rollbackTarget.assignedCount }}/{{ rollbackTarget.seatCount }} 席）。
          当前所有历史版本均保持不可变，随时可再次切换。
        </p>
      </template>
      <template #footer>
        <ElButton :disabled="workspace.busy.value" @click="rollbackTarget = null">取消</ElButton>
        <ElButton type="warning" :loading="workspace.busy.value" :disabled="workspace.busy.value" @click="confirmRollbackRelease">
          确认回滚启用
        </ElButton>
      </template>
    </ElDialog>
    <ElDialog v-model="publishConfirmOpen" class="seating-solid-dialog" title="确认发布当前查座版" width="min(480px, 92vw)" append-to-body>
      <div v-if="preflight" class="publish-confirm-body">
        <p>
          即将发布方案「{{ preflight.planName }}」（{{ preflight.assignedCount }}/{{ preflight.totalSeats }} 席，校验状态：{{ preflight.validationSourceLabel }}）。
        </p>
        <p v-if="preflight.unassignedCount > 0" class="impact-warn">
          仍有 <b>{{ preflight.unassignedCount }}</b> 位人员尚未入座。
        </p>
        <ul v-if="preflight.warnings.length" class="preflight-list">
          <li v-for="(item, idx) in preflight.warnings.slice(0, 5)" :key="idx">{{ item.message }}</li>
          <li v-if="preflight.warnings.length > 5">… 另有 {{ preflight.warnings.length - 5 }} 项提醒</li>
        </ul>
      </div>
      <template #footer>
        <ElButton @click="publishConfirmOpen = false">取消</ElButton>
        <ElButton type="primary" :disabled="workspace.busy.value" @click="handlePublish(false, true)">确认仍然发布</ElButton>
      </template>
    </ElDialog>
    <ElDialog v-model="diffOpen" class="seating-solid-dialog" title="发布版本人员换座差异对比" width="min(620px, 92vw)" append-to-body>
      <div class="release-diff-controls">
        <ElSelect v-model="diffBaseId" size="small" aria-label="基线版本" @change="computeReleaseDiff">
          <ElOption v-for="rel in workspace.releases.value" :key="'b-' + rel.releaseId" :value="rel.releaseId"
                    :label="`基线：v${rel.versionNumber} · ${rel.name}（${rel.assignedCount}/${rel.seatCount}席）`" />
        </ElSelect>
        <span>→</span>
        <ElSelect v-model="diffTargetId" size="small" aria-label="目标版本" @change="computeReleaseDiff">
          <ElOption v-if="plan" :value="CURRENT_PLAN_DIFF_ID"
                    :label="`目标：当前方案（r${plan.planRevision} · ${plan.assignments.length}/${projection?.counts.totalSeats ?? 0}席 · 未发布）`" />
          <ElOption v-for="rel in workspace.releases.value" :key="'t-' + rel.releaseId" :value="rel.releaseId"
                    :label="`目标：v${rel.versionNumber} · ${rel.name}（${rel.assignedCount}/${rel.seatCount}席）`" />
        </ElSelect>
      </div>
      <p v-if="diffLoading" class="hint" role="status">正在加载并比对两个冻结快照…</p>
      <p v-else-if="diffError" class="impact-block" role="alert">{{ diffError }}</p>
      <div v-else-if="diffResult" class="release-diff-body">
        <p class="hint">
          {{ diffEndpointLabel(diffBaseId) }} → {{ diffEndpointLabel(diffTargetId) }}：
          新增入座 <b>{{ diffResult.added.length }}</b> ·
          换座调整 <b>{{ diffResult.moved.length }}</b> ·
          退回未排 <b>{{ diffResult.removed.length }}</b> ·
          保持不变 <b>{{ diffResult.unchangedCount }}</b>
        </p>
        <section v-if="diffResult.added.length">
          <h4>新增入座（{{ diffResult.added.length }}）</h4>
          <ul><li v-for="item in diffResult.added" :key="'da-' + item.personId">{{ item.personName }}<small v-if="item.externalId"> · {{ item.externalId }}</small> → {{ item.toSeatLabel }}</li></ul>
        </section>
        <section v-if="diffResult.moved.length">
          <h4>换座调整（{{ diffResult.moved.length }}）</h4>
          <ul><li v-for="item in diffResult.moved" :key="'dm-' + item.personId">{{ item.personName }}<small v-if="item.externalId"> · {{ item.externalId }}</small>：{{ item.fromSeatLabel }} → {{ item.toSeatLabel }}</li></ul>
        </section>
        <section v-if="diffResult.removed.length">
          <h4>退回未排（{{ diffResult.removed.length }}）</h4>
          <ul><li v-for="item in diffResult.removed" :key="'dr-' + item.personId">{{ item.personName }}<small v-if="item.externalId"> · {{ item.externalId }}</small>（原 {{ item.fromSeatLabel }}）</li></ul>
        </section>
        <p v-if="!diffResult.added.length && !diffResult.moved.length && !diffResult.removed.length" class="hint">两个版本的人员座次完全一致。</p>
      </div>
      <template #footer>
        <ElButton v-if="diffResult" plain @click="exportDiffCsv">导出差异清单 CSV</ElButton>
        <ElButton @click="diffOpen = false">关闭</ElButton>
      </template>
    </ElDialog>
  </aside>
</template>

<style scoped>
.seating-right {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  overflow-y:auto;
  scrollbar-gutter:stable;
}
.seat-info { display:grid; gap:4px; overflow-wrap:anywhere; }
.seat-info:focus-visible { outline:2px solid #1d4ed8; outline-offset:2px; }
.action-stack :deep(.el-button--primary) { white-space:normal; height:auto; min-height:34px; line-height:1.4; overflow-wrap:anywhere; }
.seating-card {
  flex-shrink:0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid #dbe3ef;
  border-radius: 10px;
  background: #ffffff;
  min-height: 0;
}
.seating-card h2 {
  margin: 0;
  font-size: 13px;
  color: #0f172a;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}
.card-head h2 {
  white-space: nowrap;
  flex-shrink: 0;
}
.h5-link {
  font-size: 12px;
  color: #2563eb;
  text-decoration: none;
  font-weight: 500;
}
.h5-link:hover { text-decoration: underline; }
.detail-box, .table-batch-box, .person-focus-box {
  display: grid;
  gap: 6px;
  padding-top: 4px;
}
.detail-box p { margin: 0; font-size: 12px; color: #334155; }
.table-batch-box { border-top: 1px solid #eef2f7; padding-top: 8px; margin-top: 4px; }
.table-lock-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.table-transfer-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; align-items: center; }
.table-lock-row :deep(.el-button) { margin-left: 0; }
.person-focus-box { border-top: 1px solid #eef2f7; padding-top: 8px; }
.publish-box, .action-stack {
  display: grid;
  gap: 6px;
}
.table-batch-box :deep(.el-button),
.action-stack :deep(.el-button) { margin-left: 0; }
.action-stack :deep(.el-button) { justify-content: flex-start; }
.release-context, .publish-review {
  display:grid; gap:4px; padding:8px; border-radius:6px; font-size:12px;
  line-height:1.5; overflow-wrap:anywhere; background:#eff6ff; color:#1e40af;
}
.release-context.switching { background:#fff7ed; color:#92400e; }
.preflight-warnings-details { font-size: 12px; color: #92400e; }
.preflight-warnings-details summary { cursor: pointer; user-select: none; font-weight: 500; padding: 2px 0; }
.preflight-warnings-details .preflight-warn { margin-top: 4px; }
.publish-review:focus { outline:2px solid #2563eb; }
.publish-review > div { display:flex; flex-wrap:wrap; gap:4px; }
.publish-review :deep(.el-button) { margin-left:0; }
.release-list {
  flex: 1;
  min-height: 0;
  max-height: 260px;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
  display: grid;
  gap: 4px;
  align-content: start;
}
.collapsed-context-strip {
  margin: 0;
  padding: 5px 8px;
  border-radius: 6px;
  background: #f1f5f9;
  color: #334155;
  font-size: 12px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.release-list li {
  display: grid;
  gap: 4px;
  padding: 6px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  font-size: 12px;
}
.release-list li.active { border-color: #2563eb; background: #eff6ff; }
.release-list small { display: block; overflow-wrap: anywhere; color: #64748b; }
.impact-preview { display: grid; gap: 3px; padding: 6px 8px; border-radius: 6px; background: #f8fafc; border: 1px solid #e2e8f0; }
.impact-block { margin: 0; font-size: 12px; color: #b91c1c; font-weight: 500; }
.impact-warn { margin: 0; font-size: 12px; color: #92400e; }
.preflight-box { display: grid; gap: 3px; padding: 8px; border-radius: 6px; background: #f8fafc; border: 1px solid #e2e8f0; font-size: 12px; color: #334155; line-height: 1.45; overflow-wrap: anywhere; }
.preflight-box b { color: #0f172a; }
.preflight-block { color: #b91c1c; font-weight: 500; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.preflight-warn { color: #92400e; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.snapshot-detail { display: grid; gap: 4px; padding-top: 4px; border-top: 1px dashed #cbd5e1; }
.snapshot-rows { margin: 0; padding-left: 16px; max-height: 110px; overflow: auto; font-size: 11px; color: #475569; }
.release-head-links { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.release-diff-controls { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 8px; margin-bottom: 10px; }
.release-diff-body { display: grid; gap: 8px; max-height: 52vh; overflow: auto; font-size: 12px; }
.release-diff-body h4 { margin: 4px 0 2px; font-size: 12px; color: #0f172a; }
.release-diff-body ul { margin: 0; padding-left: 16px; display: grid; gap: 2px; color: #334155; }
.hint { margin: 0; font-size: 12px; color: #64748b; }
</style>
