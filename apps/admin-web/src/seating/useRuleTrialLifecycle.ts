import { createUuid } from '../../../shared/uuid';
import { nextTick, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue';
import type { ElButton } from '../ep';
import { planRuleTrial, type RuleTrial, type TrialIssue } from './rule-candidate';
import { resolveZoneEntityIds } from './rule-matching';
import { compareUnseated, type UnseatedComparison } from './rule-trial-recovery';
import type { SeatingProjection } from './seating-projection';
import { estimateTrialConflictDelta } from './seating-rules';
import type { PlanState, RuleSetV1 } from './seating-types';
import type { useSeatingWorkspace } from './useSeatingWorkspace';

export type SeatingWorkspace = ReturnType<typeof useSeatingWorkspace>;

export interface SolverMeta {
  status: string;
  elapsedMs: number;
  validated: boolean;
}

export interface UseRuleTrialLifecycleOptions {
  workspace: SeatingWorkspace;
  activePlan: ComputedRef<PlanState | null>;
  projection: ComputedRef<SeatingProjection | null>;
  ruleSet: ComputedRef<RuleSetV1>;
  ruleSyncStatus: ComputedRef<string>;
  ruleRevision: ComputedRef<number>;
  awaitingRules: ComputedRef<boolean | null>;
  currentDraftRevision: () => number | undefined;
  canEdit: () => boolean;
  previewTrigger: Ref<InstanceType<typeof ElButton> | undefined>;
  beforeRun?: () => void;
  onAppliedAndGoSeating: () => void;
}

/**
 * 管理规则试排与服务端独立求解的候选生命周期：
 * 负责冻结候选命令身份与基线、输入变化时自动使旧候选失效、维护未排人员对照，
 * 以及通过 ApplyRuleCandidate 原子确认写入。
 */
export function useRuleTrialLifecycle(options: UseRuleTrialLifecycleOptions) {
  const clearUnlockedOnTrial = ref(false);
  /** 可选局部重排目标分区 ID（空串表示仅补排未落位人员；勾了清空未锁定重排时以全场为准）。 */
  const trialZoneId = ref('');
  const trialPreview = shallowRef<RuleTrial | null>(null);
  const solverMeta = ref<SolverMeta | null>(null);
  const trialComparison = ref<UnseatedComparison | null>(null);
  const trialDelta = ref<{ beforeConflicts: number; afterConflicts: number } | null>(null);

  /**
   * 上一次完成的试排未排结果，仅用于对照。它只记录人员 ID 快照，不能确认也不写座次；
   * 切换活动或方案后必须清除，否则会把另一方案的人员显示成“已解决”。
   */
  let previousUnseated: { planId: string; issues: readonly TrialIssue[] } | null = null;
  /** 确认期间只使用当前候选的命令身份，输入变化即撤销确认资格。 */
  /** 输入失效或再次求解时，旧的异步返回不得重新生成可采纳候选。 */
  let generation = 0;
  let candidateCommandId = '';
  let candidateRuleRevision: number | undefined;

  watch(
    [
      options.activePlan,
      options.ruleSet,
      clearUnlockedOnTrial,
      trialZoneId,
      options.currentDraftRevision,
      options.canEdit,
    ],
    () => {
      generation++;
      if (!trialPreview.value) return;
      candidateCommandId = '';
      trialPreview.value = null;
      solverMeta.value = null;
      trialDelta.value = null;
      options.workspace.message.value = '输入已变化，请重新试排。';
    },
    { flush: 'sync' },
  );

  watch(
    () => options.activePlan.value?.planId,
    () => {
      previousUnseated = null;
      trialComparison.value = null;
    },
    { flush: 'sync' },
  );

  function clearPreview() {
    generation++;
    trialPreview.value = null;
    solverMeta.value = null;
    trialDelta.value = null;
  }

  function cancelTrial() {
    clearPreview();
    nextTick(() => options.previewTrigger.value?.$el.focus());
  }

  function applyTrialSnapshot(
    plan: PlanState,
    proj: SeatingProjection,
    clear: boolean,
    trial: RuleTrial,
    meta: SolverMeta | null,
  ) {
    candidateCommandId = createUuid();
    candidateRuleRevision = options.ruleSyncStatus.value === 'synced' ? options.ruleRevision.value : undefined;
    trialPreview.value = trial;
    solverMeta.value = meta;
    // 超时结果不含未排明细，不能覆盖上一次可信的对照基线。
    if (trial.timedOut) {
      trialComparison.value = null;
    } else {
      trialComparison.value = previousUnseated?.planId === plan.planId
        ? compareUnseated(previousUnseated.issues, trial.unseated)
        : null;
      previousUnseated = { planId: plan.planId, issues: trial.unseated };
    }
    trialDelta.value = trial.pairs.length
      ? estimateTrialConflictDelta(proj, options.ruleSet.value, plan.document, trial.pairs, clear)
      : null;
    // 预览仅属于本页。切换排座工作台时不能留下仍可确认的过期提示。
    options.workspace.message.value = '';
  }

  async function handlePreviewAssign() {
    options.beforeRun?.();
    const proj = options.projection.value;
    const plan = options.activePlan.value;
    if (options.awaitingRules.value || !proj || !plan) return;
    const clear = clearUnlockedOnTrial.value;
    if (clear && plan.people.length > 5000) {
      options.workspace.error.value = '整场重排超过 5000 人批量上限，请保留原分配。';
      return;
    }
    const clearEntityIds = !clear && trialZoneId.value
      ? resolveZoneEntityIds([trialZoneId.value], plan.document)
      : undefined;
    generation++;
    const trial = planRuleTrial(proj, options.ruleSet.value, plan.document, {
      clearUnlocked: clear,
      clearEntityIds,
    });
    applyTrialSnapshot(plan, proj, clear, trial, null);
  }

  async function handleServerSolve() {
    options.beforeRun?.();
    const proj = options.projection.value;
    const plan = options.activePlan.value;
    if (options.awaitingRules.value || !proj || !plan || !options.canEdit() || options.workspace.busy.value) return;
    const clear = clearUnlockedOnTrial.value;
    if (clear && plan.people.length > 5000) {
      options.workspace.error.value = '整场重排超过 5000 人批量上限，请保留原分配。';
      return;
    }
    const run = ++generation;
    const baseline = options.ruleRevision.value;
    const result = await options.workspace.solvePlanOnServer(plan, clear, options.ruleSet.value.rules);
    if (!result || run !== generation || baseline !== options.ruleRevision.value || !options.canEdit()) return;
    const toIssue = (item: (typeof result.unseated)[number]): TrialIssue => ({
      person: item.person,
      reason: item.reason,
      ...(item.ruleId ? { ruleId: item.ruleId } : {}),
      category: (item.category as TrialIssue['category']) || 'NO_VACANCY',
      ruleIds: [...item.ruleIds],
      tableIds: [],
      seatIds: [],
      competitorIds: [],
    });
    const trial: RuleTrial = {
      pairs: result.pairs.map((p) => ({ personId: p.personId, seatId: p.seatId, reason: p.reason })),
      unseated: result.unseated.map(toIssue),
      relaxed: result.relaxed.map(toIssue),
      timedOut: result.timedOut,
    };
    applyTrialSnapshot(plan, proj, clear, trial, {
      status: result.status,
      elapsedMs: result.elapsedMs,
      validated: result.validated,
    });
  }

  async function handleConfirmTrial(goSeating = false) {
    const pairs = trialPreview.value?.pairs;
    const plan = options.activePlan.value;
    if (!pairs?.length || trialPreview.value?.timedOut || !plan || !options.canEdit() || options.workspace.busy.value) {
      return;
    }
    const clearedIds = trialPreview.value?.clearedPersonIds ?? [];
    if (clearedIds.length && !clearUnlockedOnTrial.value) {
      const seatedNext = new Set(pairs.map(p => p.personId));
      const dropped = clearedIds.filter(pid => !seatedNext.has(pid));
      if (dropped.length) {
        const names = dropped
          .slice(0, 4)
          .map(pid => plan.people.find(p => p.personId === pid)?.name ?? pid)
          .join('、');
        options.workspace.error.value = `分区局部重排未能重新安置原已入座人员（${names}${dropped.length > 4 ? ' 等' : ''}），请调整规则或扩容后再应用。`;
        return;
      }
    }
    const rules = options.ruleSet.value;
    const mode = clearUnlockedOnTrial.value;
    const commandId = candidateCommandId;
    if (options.ruleSyncStatus.value !== 'synced') {
      if (!(await options.workspace.saveRuleSetToServer())) return;
      // 保存只推进当前规则修订。输入在等待期间变化时须重新查看差异。
      if (
        pairs !== trialPreview.value?.pairs
        || rules !== options.ruleSet.value
        || plan !== options.activePlan.value
        || mode !== clearUnlockedOnTrial.value
        || commandId !== candidateCommandId
        || !options.canEdit()
      ) {
        return;
      }
    }
    if (candidateRuleRevision !== undefined && candidateRuleRevision !== options.ruleRevision.value) {
      clearPreview();
      options.workspace.message.value = '规则版本已变化，请重新试排。';
      return;
    }
    candidateRuleRevision ??= options.ruleRevision.value;
    const applied = await options.workspace.applyRuleCandidate(
      plan,
      candidateRuleRevision,
      pairs,
      clearUnlockedOnTrial.value,
      candidateCommandId,
    );
    if (applied && options.ruleSyncStatus.value === 'synced') {
      await options.workspace.validateRuleSetOnServer();
    }
    if (!applied && options.workspace.conflictNeedsReload.value) {
      clearPreview();
    }
    if (applied && goSeating) options.onAppliedAndGoSeating();
  }

  return {
    clearUnlockedOnTrial,
    trialZoneId,
    trialPreview,
    solverMeta,
    trialComparison,
    trialDelta,
    clearPreview,
    cancelTrial,
    handlePreviewAssign,
    handleServerSolve,
    handleConfirmTrial,
  };
}
