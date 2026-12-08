import { computed, onScopeDispose, ref, watch, type Ref } from 'vue';
import { VenueHttpError } from '../venue/venue-draft-api';
import type { seatingApi } from './seating-api';
import { loadPlanRuleSetV1, savePlanRuleSetV1 } from './seating-rules';
import type { PlanState, RuleSetV1, RuleValidationIssue } from './seating-types';

/** 每个工作台实例独享草稿会话，审阅、诊断与写回共用活动和方案身份。 */
export function useSeatingRuleDraft(options: {
  eventId: Readonly<Ref<string | undefined>>;
  canEdit: Readonly<Ref<boolean>>;
}, activePlan: Readonly<Ref<PlanState | null>>, api: () => ReturnType<typeof seatingApi> | null,
    error: Ref<string>, describeError: (err: unknown) => string, nextId: (prefix: string) => string) {
  /**
   * 每个活动/方案独立保存未确认编辑与写回执。页面切换只切换可见会话，
   * 迟到的 GET/PUT 始终更新请求发起时的会话。
   */
  function newRuleDraft(eventId: string, planId: string) {
    const key = JSON.stringify([eventId, planId]);
    const rules = ref(loadPlanRuleSetV1(key, undefined, planId));
    const revision = ref(0);
    const status = ref<'synced' | 'saving' | 'dirty' | 'local-only' | 'error' | 'conflict'>('local-only');
    return { key, eventId, planId, rules, revision, status, edited: false,
      loadGeneration: 0, load: Promise.resolve(), writing: undefined as Promise<boolean> | undefined,
      retry: undefined as {commandId: string; baseRevision: number; ruleSet: RuleSetV1} | undefined };
  }

  const drafts = new Map<string, ReturnType<typeof newRuleDraft>>();
  const currentDraft = computed(() => {
    const eventId = options.eventId.value ?? '';
    const planId = activePlan.value?.planId ?? '';
    const key = JSON.stringify([eventId, planId]);
    let draft = drafts.get(key);
    if (!draft) {
      draft = newRuleDraft(eventId, planId);
      drafts.set(key, draft);
    }
    return draft;
  });
  const ruleSetV1 = computed(() => currentDraft.value.rules.value);
  const ruleSetRevision = computed(() => currentDraft.value.revision.value);
  const ruleSyncStatus = computed(() => currentDraft.value.status.value);
  const serverValidationIssues = ref<readonly RuleValidationIssue[]>([]);
  let ruleAutoSaveTimer: ReturnType<typeof setTimeout> | undefined;

  function cancelPendingRuleAutoSave() {
    clearTimeout(ruleAutoSaveTimer);
  }

  watch(currentDraft, draft => {
    cancelPendingRuleAutoSave();
    serverValidationIssues.value = [];
    const client = api();
    const generation = ++draft.loadGeneration;
    if (!client || !draft.eventId || !draft.planId || draft.writing) return;
    if (draft.edited) {
      if (draft.status.value === 'dirty') {
        ruleAutoSaveTimer = setTimeout(() => void saveRuleSetToServer({silent: true}), 800);
      }
      return;
    }
    draft.load = (async () => {
      try {
        const state = await client.getPlanRules(draft.eventId, draft.planId);
        if (generation !== draft.loadGeneration) return;
        draft.revision.value = state.ruleRevision;
        if (draft.edited) return;
        if (state.ruleRevision > 0) {
          draft.rules.value = state.ruleSet;
          savePlanRuleSetV1(draft.key, state.ruleSet);
          draft.status.value = 'synced';
        } else {
          draft.status.value = 'local-only';
        }
      } catch {
        if (generation === draft.loadGeneration && !draft.edited) draft.status.value = 'local-only';
      }
    })();
  }, { immediate: true });

  function updateRuleSetV1(next: RuleSetV1) {
    const draft = currentDraft.value;
    draft.rules.value = next;
    draft.edited = true;
    savePlanRuleSetV1(draft.key, next);
    serverValidationIssues.value = [];
    cancelPendingRuleAutoSave();
    if (draft.status.value === 'conflict') return;
    draft.status.value = 'dirty';
    ruleAutoSaveTimer = setTimeout(() => {
      if (currentDraft.value === draft) void saveRuleSetToServer({ silent: true });
    }, 800);
  }

  /** 冲突后的覆盖必须由用户显式触发；响应未知时用原键和原载荷重放。 */
  async function saveRuleSetToServer(opts?: { silent?: boolean; resolveConflict?: boolean }): Promise<boolean> {
    cancelPendingRuleAutoSave();
    const draft = currentDraft.value;
    const client = api();
    await draft.load;
    if (!client || !draft.planId || currentDraft.value !== draft || !options.canEdit.value) return false;
    if (draft.writing) return draft.writing;
    if (draft.status.value === 'synced') return true;
    if (draft.status.value === 'conflict' && !opts?.resolveConflict) return false;
    async function write(): Promise<boolean> {
      try {
        if (opts?.resolveConflict) {
          const state = await client!.getPlanRules(draft.eventId, draft.planId);
          draft.revision.value = state.ruleRevision;
        }
        do {
          const request = draft.retry ?? {commandId: nextId('rulesave'), baseRevision: draft.revision.value, ruleSet: draft.rules.value};
          draft.retry = request;
          draft.status.value = 'saving';
          const saved = await client!.savePlanRules(draft.eventId, draft.planId, request);
          draft.retry = undefined;
          draft.revision.value = saved.ruleRevision;
          if (draft.rules.value === request.ruleSet) {
            draft.edited = false;
            draft.status.value = 'synced';
            if (currentDraft.value === draft) error.value = '';
            return true;
          }
          draft.status.value = 'dirty';
        } while (currentDraft.value === draft && options.canEdit.value);
        return false;
      } catch (err) {
        if (err instanceof VenueHttpError && err.status < 500) draft.retry = undefined;
        draft.status.value = err instanceof VenueHttpError && err.status === 409 ? 'conflict' : 'error';
        if (currentDraft.value === draft) error.value = describeError(err);
        return false;
      }
    }
    draft.writing = write();
    try { return await draft.writing; }
    finally { draft.writing = undefined; }
  }

  async function validateRuleSetOnServer() {
    const client = api();
    const eventId = options.eventId.value;
    const planId = activePlan.value?.planId;
    if (!client || !eventId || !planId) return null;
    const rules = ruleSetV1.value;
    try {
      const reply = await client.validatePlanRules(eventId, planId, rules);
      if (eventId !== options.eventId.value || planId !== activePlan.value?.planId || rules !== ruleSetV1.value) return null;
      serverValidationIssues.value = reply.issues;
      return reply.issues;
    } catch {
      return null;
    }
  }


  /** 旧候选收到 409 后，下一次打开同一方案时重新读取已确认的规则修订。 */
  function invalidateSavedRules() {
    if (currentDraft.value.status.value === 'synced') drafts.delete(currentDraft.value.key);
  }
  onScopeDispose(cancelPendingRuleAutoSave);
  return { ruleSetV1, ruleSetRevision, ruleSyncStatus, serverValidationIssues,
    updateRuleSetV1, saveRuleSetToServer, validateRuleSetOnServer, invalidateSavedRules };
}
