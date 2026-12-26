import { computed, effectScope, ref, shallowRef } from 'vue';
import { expect, it, vi } from 'vitest';
import { useRuleTrialLifecycle, type UseRuleTrialLifecycleOptions } from '../src/seating/useRuleTrialLifecycle';

it.each(['名单', '规则修订', '取消'])('%s变化后丢弃在途求解结果', async (reason) => {
  const scope = effectScope();
  const plan = shallowRef({ planId: 'a', people: [] });
  const revision = ref(1);
  const solvePlanOnServer = vi.fn(async () => ({
    status: 'FEASIBLE', validated: true, elapsedMs: 1, timedOut: false,
    pairs: [{personId:'p',seatId:'s'}], unseated: [], relaxed: [],
  }));
  const applyRuleCandidate = vi.fn();
  try {
    const lifecycle = scope.run(() => useRuleTrialLifecycle({
      workspace: { busy: ref(false), solvePlanOnServer, applyRuleCandidate },
      activePlan: computed(() => plan.value),
      projection: computed(() => ({})),
      ruleSet: computed(() => ({ rules: [] })),
      ruleRevision: computed(() => revision.value),
      ruleSyncStatus: computed(() => 'synced'),
      awaitingRules: computed(() => false),
      canEdit: () => true,
      currentDraftRevision: () => 1,
    } as unknown as UseRuleTrialLifecycleOptions))!;
    const pending = lifecycle.handleServerSolve();
    expect(solvePlanOnServer).toHaveBeenCalledOnce();
    if (reason === '名单') plan.value = { ...plan.value, people: [] };
    else if (reason === '规则修订') revision.value++;
    else lifecycle.clearPreview();
    await pending;
    expect(lifecycle.trialPreview.value).toBeNull();
    expect(lifecycle.solverMeta.value).toBeNull();
    await lifecycle.handleConfirmTrial();
    expect(applyRuleCandidate).not.toHaveBeenCalled();
  } finally {
    scope.stop();
  }
});
