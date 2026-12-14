import { computed, shallowReactive, onScopeDispose, ref, watch, type Ref } from 'vue';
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
    const status = ref<'loading' | 'synced' | 'saving' | 'dirty' | 'local-only' | 'error' | 'conflict'>('loading');
    return { key, eventId, planId, rules, revision, status, loaded: ref(false), edited: false,
      loadGeneration: 0, load: Promise.resolve(), writing: undefined as Promise<boolean> | undefined,
      retry: undefined as {commandId: string; baseRevision: number; ruleSet: RuleSetV1} | undefined };
  }

  /**
   * 冲突后同一方案的缓存条目也会失效。浅响应集合只跟踪键的替换，
   * 避免自动解包草稿内的 ref，保留正在编辑的其他方案。
   */
  const drafts = shallowReactive(new Map<string, ReturnType<typeof newRuleDraft>>());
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
  /** 区分服务端确认的空规则与尚未读取、读取失败，避免错误地按 r0 提交。 */
  const ruleBaselineReady = computed(() => currentDraft.value.loaded.value);
  const ruleSetV1 = computed(() => currentDraft.value.rules.value);
  const ruleSetRevision = computed(() => currentDraft.value.revision.value);
  const ruleSyncStatus = computed(() => currentDraft.value.status.value);
  /**
   * 空数组表示服务端校验通过，未校验和失效则保留 undefined。
   * 换座、重读同一方案或修改草稿均会淘汰原诊断，包括还在路上的响应。
   */
  const serverValidationIssues = ref<readonly RuleValidationIssue[]>();
  const validationStale = ref(false);
  let validatedKey = '';
  let validationGeneration = 0;
  watch([activePlan, ruleSetV1, options.eventId], () => {
    validationGeneration++;
    serverValidationIssues.value = undefined;
    const key = JSON.stringify([options.eventId.value ?? '', activePlan.value?.planId ?? '']);
    validationStale.value = !!validatedKey && validatedKey === key;
  }, {flush:'sync'});
  watch([() => options.eventId.value, () => activePlan.value?.planId], () => {
    validatedKey = '';
    validationStale.value = false;
  }, {flush:'sync'});
  let ruleAutoSaveTimer: ReturnType<typeof setTimeout> | undefined;

  function cancelPendingRuleAutoSave() {
    clearTimeout(ruleAutoSaveTimer);
  }

  /**
   * 模板建场切换活动时，工作台在同一轮更新中清空原方案。
   * 等该轮状态稳定后才按组合身份发请求，避免向新活动查询来源方案。
   * 诊断失效仍同步执行，不延迟清除旧的校验结果。
   */
  watch(currentDraft, draft => {
    cancelPendingRuleAutoSave();
    const client = api();
    const generation = ++draft.loadGeneration;
    if (!client || !draft.eventId || !draft.planId || draft.writing) return;
    if (draft.edited) {
      if (draft.status.value === 'dirty') {
        ruleAutoSaveTimer = setTimeout(() => void saveRuleSetToServer({silent: true}), 800);
      }
      return;
    }
    /**
     * 初次进入新活动和重开已有方案时先隔离缓存和本地建议。只有成功读取 r0 后
     * 才允许把建议作为试排输入，防止确认前被迟到的真实规则替换。
     */
    draft.status.value = 'loading';
    draft.loaded.value = false;
    draft.load = (async () => {
      try {
        const state = await client.getPlanRules(draft.eventId, draft.planId);
        if (generation !== draft.loadGeneration) return;
        draft.revision.value = state.ruleRevision;
        draft.loaded.value = true;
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
  }, { immediate: true, flush: 'post' });

  function updateRuleSetV1(next: RuleSetV1) {
    const draft = currentDraft.value;
    draft.rules.value = next;
    draft.edited = true;
    savePlanRuleSetV1(draft.key, next);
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
          draft.loaded.value = true;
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
    const generation = ++validationGeneration;
    serverValidationIssues.value = undefined;
    try {
      const reply = await client.validatePlanRules(eventId, planId, rules);
      if (generation !== validationGeneration) return undefined;
      serverValidationIssues.value = reply.issues;
      validatedKey = JSON.stringify([eventId, planId]);
      validationStale.value = false;
      return reply.issues;
    } catch {
      return generation === validationGeneration ? null : undefined;
    }
  }

  function markServerValidated() {
    const eventId = options.eventId.value;
    const planId = activePlan.value?.planId;
    if (!eventId || !planId) return;
    validatedKey = JSON.stringify([eventId, planId]);
    validationStale.value = false;
  }

  /** 旧候选收到 409 或规则未读到时，重新读取已确认的修订，保留本地编辑。 */
  function invalidateSavedRules() {
    if (!currentDraft.value.edited) drafts.delete(currentDraft.value.key);
  }
  /**
   * 名单改名会迁移整个活动的已保存规则。其他方案也可能有离线编辑，不能让本次刷新覆盖。
   */
  const unsavedEventRules = computed(() => Array.from(drafts.values()).some(draft =>
    draft.eventId === options.eventId.value && ['saving','dirty','error','conflict'].includes(draft.status.value)));
  onScopeDispose(cancelPendingRuleAutoSave);
  return { unsavedEventRules, ruleSetV1, ruleSetRevision, ruleBaselineReady, ruleSyncStatus, serverValidationIssues,
    validationStale, updateRuleSetV1, saveRuleSetToServer, validateRuleSetOnServer, markServerValidated, invalidateSavedRules };
}
