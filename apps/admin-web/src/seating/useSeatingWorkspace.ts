import { createUuid } from '../../../shared/uuid';
import type { MigrationActions } from './template-migration';
import type { DraftState } from '../venue/venue-draft-api';
import type { FieldChange, FieldConfirmation } from './roster-field-change';
import { useSeatingRuleDraft } from './useSeatingRuleDraft';
import { computed, ref, watch, type Ref } from 'vue';
import { venueDraftApi, VenueHttpError } from '../venue/venue-draft-api';
import { seatingApi } from './seating-api';
import { projectSeatingState } from './seating-projection';
import {
  type RuleAssignmentPlan,
  rebaseRuleSetToDocument,
  savePlanRuleSetV1,
} from './seating-rules';
import type {
  CreatedTemplateEvent,
  PersonSummary,
  PlanState,
  PlanSummary,
  ReleaseSummary,
  SeatingCommand,
} from './seating-types';

/**
 * 新版桌面端排座工作台状态管理：
 * 对接 `/api/v2/events/{eventId}`（SeatingController），
 * 所有人席写入均显式携带 `Idempotency-Key` 与 `baseRevision`，与会场草稿修订相互独立。
 */
export function useSeatingWorkspace(options: {
  getAuth: () => string;
  canEnterMigration?: () => boolean;
  enterMigratedDraft?: (draft:DraftState) => void;
  enterCreatedEvent?: (result: CreatedTemplateEvent) => Promise<void>;
  eventId: Readonly<Ref<string | undefined>>;
  canEdit: Readonly<Ref<boolean>>;
  active: Readonly<Ref<boolean>>;
}) {
  const busy = ref(false);
  const error = ref('');
  const message = ref('');

  const plans = ref<readonly PlanSummary[]>([]);
  const activePlan = ref<PlanState | null>(null);
  const extraPeople = ref<readonly PersonSummary[]>([]);
  const releases = ref<readonly ReleaseSummary[]>([]);
  const activeReleaseId = ref<string | null>(null);

  const selectedSeatId = ref<string>();
  const selectedPersonId = ref<string>();
  const swapSourceSeatId = ref<string>();
  /** 记录 409 修订冲突或待查回的命令，供工作台提供显式重载/查回恢复入口。 */
  const conflictNeedsReload = ref(false);
  const pendingCommandId = ref<string>();
  const overviewLoaded = ref(false);
  const autoInitAttemptedKey = ref('');
  /** 记录最近一次会场同步时因席位被删/不可用而未能延续的人员姓名，供界面显式提示待重排。 */
  const syncDroppedPeople = ref<readonly string[]>([]);

  /** 人工分座及整批操作共用有界撤销/重做栈（上限 30 步，切换方案或遇到 409 冲突时清空）。 */
  type UndoEntry = Readonly<{
    label: string;
    batch?: boolean;
    undo: (baseRevision: number) => SeatingCommand;
    redo: (baseRevision: number) => SeatingCommand;
  }>;
  const MAX_UNDO_STEPS = 30;
  const undoStack = ref<UndoEntry[]>([]);
  const redoStack = ref<UndoEntry[]>([]);
  /** 未知结果查回后才允许移动历史游标。规则尚未保存时不能回放旧批次。 */
  function canReplay(entry?: UndoEntry) {
    return !!entry && !busy.value && options.canEdit.value && !pendingCommandId.value && !conflictNeedsReload.value
      && (!entry.batch || (ruleBaselineReady.value && ['synced', 'local-only'].includes(ruleSyncStatus.value)));
  }
  const canUndo = computed(() => canReplay(undoStack.value.at(-1)));
  const canRedo = computed(() => canReplay(redoStack.value.at(-1)));
  const lastUndoLabel = computed(() => undoStack.value[undoStack.value.length - 1]?.label);
  const lastRedoLabel = computed(() => redoStack.value[redoStack.value.length - 1]?.label);

  /** 命令回包丢失时，查回成功才能确认撤销或重做，避免重复消费同一条历史。 */
  let pendingReplay: (() => void) | undefined;
  /** 响应未知的待核对发布命令，查回或重试始终沿用原 releaseId 与 commandId。 */
  const pendingPublish = ref<{
    eventId: string;
    releaseId: string;
    commandId: string;
    planId: string;
    baseRevision: number;
    name: string;
    ruleRevision?: number;
  } | null>(null);

  function clearUndoHistory() {
    pendingReplay = undefined;
    pendingCommandId.value = undefined;
    undoStack.value = [];
    redoStack.value = [];
  }

  function pushUndoEntry(entry: UndoEntry) {
    const next = [...undoStack.value, entry];
    undoStack.value = next.length > MAX_UNDO_STEPS ? next.slice(next.length - MAX_UNDO_STEPS) : next;
    redoStack.value = [];
  }

  const projection = computed(() => (activePlan.value ? projectSeatingState(activePlan.value) : null));
  const selectedSeat = computed(() =>
    selectedSeatId.value && projection.value ? projection.value.seatsById.get(selectedSeatId.value) : undefined,
  );
  const peopleList = computed(() => activePlan.value?.people ?? extraPeople.value);
  const selectedPerson = computed(() =>
    selectedPersonId.value ? peopleList.value.find(item => item.personId === selectedPersonId.value) : undefined,
  );

  /**
   * 切换活动或方案时不能把旧选择带到同源模板的新实例。
   * 同一方案重读仅保留仍存在的人员和席位，供冲突恢复后再次核对。
   */
  watch(activePlan, (plan, previous) => {
    const changed = plan?.planId !== previous?.planId;
    if (changed || (selectedSeatId.value && !projection.value?.seatsById.has(selectedSeatId.value))) {
      selectedSeatId.value = undefined;
    }
    if (changed || (selectedPersonId.value && !plan?.people.some(p => p.personId === selectedPersonId.value))) {
      selectedPersonId.value = undefined;
    }
    if (changed) swapSourceSeatId.value = undefined;
  }, {flush:'sync'});

  /** 更新方案与下拉摘要使用同一份命令结果，避免已采纳后仍显示旧人数和修订。 */
  function acceptPlanState(state: PlanState) {
    activePlan.value = state;
    plans.value = plans.value.map(item => item.planId === state.planId
      ? {...item, planRevision:state.planRevision, assignedCount:state.assignments.length, updatedAt:state.updatedAt}
      : item);
  }

  function api() {
    const auth = options.getAuth();
    return auth ? seatingApi(auth) : null;
  }

  function nextId(prefix: string) {
    return `${prefix}-${createUuid().slice(0, 10)}`;
  }

  function describeError(err: unknown): string {
    if (err instanceof VenueHttpError) {
      if (err.status === 409) {
        conflictNeedsReload.value = true;
        clearUndoHistory();
        return `${err.message}（排座方案版本已更新，请重新加载最新方案后再试）`;
      }
      return err.message;
    }
    return err instanceof Error ? err.message : '排座操作未完成';
  }

  /** 快速切换活动或方案时，只接纳最后一次读取的结果。 */
  let planReadGeneration = 0;

  async function refreshOverview(preferredPlanId?: string) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId) return;
    const generation = ++planReadGeneration;
    const current = () => generation === planReadGeneration && eventId === options.eventId.value;
    busy.value = true;
    error.value = '';
    conflictNeedsReload.value = false;
    pendingReplay = undefined;
    pendingCommandId.value = undefined;
    try {
      const speculativeId = preferredPlanId || activePlan.value?.planId;
      const speculativePlanPromise = speculativeId
        ? client.plan(eventId, speculativeId).catch(() => null)
        : Promise.resolve(null);
      const [planList, releaseReply, peopleReply, speculativePlan] = await Promise.all([
        client.plans(eventId),
        client.releases(eventId),
        client.people(eventId, undefined, 200),
        speculativePlanPromise,
      ]);
      if (!current()) return;
      plans.value = planList;
      releases.value = releaseReply.items;
      activeReleaseId.value = releaseReply.activeReleaseId;
      extraPeople.value = peopleReply.items;

      const activeReleasePlanId = releaseReply.items.find(
        item => item.releaseId === releaseReply.activeReleaseId,
      )?.planId;
      const targetId = preferredPlanId && planList.some(item => item.planId === preferredPlanId)
        ? preferredPlanId
        : activePlan.value && planList.some(item => item.planId === activePlan.value!.planId)
          ? activePlan.value.planId
          : activeReleasePlanId && planList.some(item => item.planId === activeReleasePlanId)
            ? activeReleasePlanId
            : planList[0]?.planId;
      if (targetId) {
        const nextPlan = speculativePlan && speculativePlan.planId === targetId
          ? speculativePlan
          : await client.plan(eventId, targetId);
        if (!current()) return;
        if (activePlan.value?.planId !== nextPlan.planId || activePlan.value.planRevision !== nextPlan.planRevision) {
          clearUndoHistory();
        }
        activePlan.value = nextPlan;
      } else {
        clearUndoHistory();
        activePlan.value = null;
      }
      overviewLoaded.value = true;
      // 调用者需要区分本次刷新成功与之前已经加载过，避免保存后刷新失败却关闭核对页。
      return true;
    } catch (err) {
      if (current()) error.value = describeError(err);
    } finally {
      if (current()) busy.value = false;
    }
  }

  /**
   * 当活动尚无排座方案且已有可用会场草稿时，自动初始化一个默认方案，
   * 避免运营切入「规则编排」或「排座与发布」时被空状态页阻断。
   */
  async function ensureDefaultPlanForDraft(draftId: string, roomName?: string) {
    const eventId = options.eventId.value;
    if (
      !eventId
      || !draftId
      || !overviewLoaded.value
      || plans.value.length > 0
      || activePlan.value
      || busy.value
      || !options.canEdit.value
    ) {
      return null;
    }
    const key = `${eventId}:${draftId}`;
    if (autoInitAttemptedKey.value === key) return null;
    autoInitAttemptedKey.value = key;
    return createPlanFromDraft(draftId, `${roomName || '会场'} · 默认排座方案`, true);
  }

  async function openPlan(planId: string) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !planId) return;
    const generation = ++planReadGeneration;
    const current = () => generation === planReadGeneration && eventId === options.eventId.value;
    busy.value = true;
    error.value = '';
    swapSourceSeatId.value = undefined;
    clearUndoHistory();
    try {
      const plan = await client.plan(eventId, planId);
      if (!current()) return;
      if (activePlan.value?.planId === plan.planId && !ruleBaselineReady.value) invalidateSavedRules();
      activePlan.value = plan;
      conflictNeedsReload.value = false;
      message.value = `已加载排座方案「${activePlan.value.name}」（修订 ${activePlan.value.planRevision}）。`;
    } catch (err) {
      if (current()) error.value = describeError(err);
    } finally {
      if (current()) busy.value = false;
    }
  }

  async function createPlanFromDraft(draftId: string, name: string, carryOverAssignments = true, sourcePlanId?: string) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !options.canEdit.value) return null;
    const prevPlan = activePlan.value;
    const previousRuleSet = prevPlan && ruleSetV1.value.rules.length > 0 ? ruleSetV1.value : null;
    const effectiveSourcePlanId = sourcePlanId?.trim() || prevPlan?.planId;
    busy.value = true;
    error.value = '';
    swapSourceSeatId.value = undefined;
    clearUndoHistory();
    try {
      const result = await client.createPlan(
        eventId,
        {
          planId: nextId('plan'),
          commandId: nextId('mkplan'),
          draftId,
          name: name.trim() || '新建排座方案',
        },
        carryOverAssignments,
        carryOverAssignments ? effectiveSourcePlanId : undefined,
      );

      if (carryOverAssignments && prevPlan) {
        const carriedPersonIds = new Set(result.state.assignments.map(a => a.personId));
        const peopleById = new Map(result.state.people.map(p => [p.personId, p]));
        syncDroppedPeople.value = prevPlan.assignments
          .filter(a => !carriedPersonIds.has(a.personId))
          .map(a => peopleById.get(a.personId)?.name ?? a.personId);
      } else {
        syncDroppedPeople.value = [];
      }

      let ruleNotice = '';
      if (previousRuleSet) {
        const rebased = rebaseRuleSetToDocument(previousRuleSet, result.state.document, result.state.people);
        // 先写入本地缓存再更新 activePlan，避免 planId watcher 读到空规则集
        savePlanRuleSetV1(JSON.stringify([eventId, result.state.planId]), rebased.ruleSet);
        try {
          await client.savePlanRules(eventId, result.state.planId, {
            commandId: nextId('rulesave'), baseRevision: 0, ruleSet: rebased.ruleSet,
          });
        } catch {
          ruleNotice = '；继承的规则仅存于本地';
        }
        ruleNotice += rebased.prunedCount > 0
          ? `；已继承 ${rebased.ruleSet.rules.length} 条规则（${rebased.prunedCount} 条规则中的失效席位/分区引用已自动清理）`
          : `；已同步继承 ${rebased.ruleSet.rules.length} 条规则`;
      }

      const droppedNotice = syncDroppedPeople.value.length > 0
        ? `；有 ${syncDroppedPeople.value.length} 位原已排人员因席位变更变为待重排`
        : '';
      activePlan.value = result.state;
      plans.value = await client.plans(eventId);
      message.value = `已绑定会场草稿创建排座方案「${result.state.name}」${ruleNotice}${droppedNotice}。`;
      return result.state;
    } catch (err) {
      error.value = describeError(err);
      return null;
    } finally {
      busy.value = false;
    }
  }

  async function runCommand(build: (baseRevision: number) => SeatingCommand, successMessage: string) {
    const client = api();
    const eventId = options.eventId.value;
    const current = activePlan.value;
    if (!client || !eventId || !current || !options.canEdit.value || busy.value || pendingCommandId.value || conflictNeedsReload.value) return false;
    const command = build(current.planRevision);
    pendingReplay = undefined;
    busy.value = true;
    error.value = '';
    conflictNeedsReload.value = false;
    pendingCommandId.value = undefined;
    try {
      const result = await client.executeCommand(eventId, current.planId, command);
      if (options.eventId.value !== eventId || activePlan.value !== current) return false;
      acceptPlanState(result.state);
      message.value = successMessage;
      return true;
    } catch (err) {
      if (options.eventId.value !== eventId || activePlan.value !== current) return false;
      if (err instanceof VenueHttpError && err.status === 409) invalidateSavedRules();
      if (!(err instanceof VenueHttpError) || err.status >= 500) {
        pendingCommandId.value = command.commandId;
      }
      error.value = describeError(err);
      return false;
    } finally {
      busy.value = false;
    }
  }

  /**
   * 丢响应或 503 场景下显式查回最后一次待确认命令结果，不自动重发写请求。
   */
  async function lookupPendingCommand() {
    const client = api();
    const eventId = options.eventId.value;
    const current = activePlan.value;
    const cmdId = pendingCommandId.value;
    if (!client || !eventId || !current || !cmdId || busy.value) return false;
    busy.value = true;
    error.value = '';
    try {
      const result = await client.commandResult(eventId, current.planId, cmdId);
      if (options.eventId.value !== eventId || activePlan.value !== current || pendingCommandId.value !== cmdId) return false;
      acceptPlanState(result.state);
      if (pendingReplay) pendingReplay();
      else clearUndoHistory();
      pendingReplay = undefined;
      pendingCommandId.value = undefined;
      conflictNeedsReload.value = false;
      message.value = `已查回命令结果，当前方案同步至修订 ${result.state.planRevision}。`;
      return true;
    } catch (err) {
      if (options.eventId.value !== eventId || activePlan.value !== current) return false;
      error.value = describeError(err);
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function assignPersonToSeat(personId: string, seatId: string) {
    // AssignSeat 同时支持首次入座与移动。提交前冻结原席，撤销移动须在一条命令内回到原席。
    const previousSeatId = projection.value?.seatByPersonId.get(personId)?.seatId;
    const personName = peopleList.value.find(item => item.personId === personId)?.name ?? personId;
    const seatCode = projection.value?.seatsById.get(seatId)?.code ?? seatId;
    const ok = await runCommand(
      baseRevision => ({
        type: 'AssignSeat',
        commandId: nextId('assign'),
        baseRevision,
        personId,
        seatId,
      }),
      `已将「${personName}」安排到 ${seatCode} 号席。`,
    );
    if (ok) {
      pushUndoEntry({
        label: `安排「${personName}」到 ${seatCode} 号席`,
        undo: baseRevision => previousSeatId
          ? { type:'AssignSeat', commandId:nextId('undo'), baseRevision, personId, seatId:previousSeatId }
          : { type:'UnassignSeat', commandId:nextId('undo'), baseRevision, seatId },
        redo: baseRevision => ({ type: 'AssignSeat', commandId: nextId('redo'), baseRevision, personId, seatId }),
      });
    }
    return ok;
  }

  async function unassignSeat(seatId: string) {
    const seat = projection.value?.seatsById.get(seatId);
    const prevPersonId = seat?.person?.personId;
    const label = seat?.person ? `${seat.person.name}（${seat.code} 号席）` : `${seatId} 号席`;
    const ok = await runCommand(
      baseRevision => ({
        type: 'UnassignSeat',
        commandId: nextId('unassign'),
        baseRevision,
        seatId,
      }),
      `已取消 ${label} 的排座。`,
    );
    if (ok && prevPersonId) {
      pushUndoEntry({
        label: `取消 ${label} 的排座`,
        undo: baseRevision => ({
          type: 'AssignSeat',
          commandId: nextId('undo'),
          baseRevision,
          personId: prevPersonId,
          seatId,
        }),
        redo: baseRevision => ({ type: 'UnassignSeat', commandId: nextId('redo'), baseRevision, seatId }),
      });
    }
    return ok;
  }

  async function swapSeats(seatA: string, seatB: string) {
    if (seatA === seatB) return false;
    const a = projection.value?.seatsById.get(seatA);
    const b = projection.value?.seatsById.get(seatB);
    try {
      const ok = await runCommand(
        baseRevision => ({
          type: 'SwapSeats',
          commandId: nextId('swap'),
          baseRevision,
          seatA,
          seatB,
        }),
        `已互换「${a?.code ?? seatA}」与「${b?.code ?? seatB}」的人席安排。`,
      );
      if (ok) {
        pushUndoEntry({
          label: `互换 ${a?.code ?? seatA} 与 ${b?.code ?? seatB}`,
          undo: baseRevision => ({ type: 'SwapSeats', commandId: nextId('undo'), baseRevision, seatA, seatB }),
          redo: baseRevision => ({ type: 'SwapSeats', commandId: nextId('redo'), baseRevision, seatA, seatB }),
        });
      }
      return ok;
    } finally {
      swapSourceSeatId.value = undefined;
    }
  }

  async function setSeatLock(seatId: string, locked: boolean) {
    const seat = projection.value?.seatsById.get(seatId);
    const ok = await runCommand(
      baseRevision => ({
        type: 'SetSeatLock',
        commandId: nextId('lock'),
        baseRevision,
        seatId,
        locked,
      }),
      locked ? `已锁定 ${seat?.code ?? seatId} 号席。` : `已解锁 ${seat?.code ?? seatId} 号席。`,
    );
    if (ok) {
      pushUndoEntry({
        label: locked ? `锁定 ${seat?.code ?? seatId} 号席` : `解锁 ${seat?.code ?? seatId} 号席`,
        undo: baseRevision => ({
          type: 'SetSeatLock',
          commandId: nextId('undo'),
          baseRevision,
          seatId,
          locked: !locked,
        }),
        redo: baseRevision => ({
          type: 'SetSeatLock',
          commandId: nextId('redo'),
          baseRevision,
          seatId,
          locked,
        }),
      });
    }
    return ok;
  }

  async function setSeatDisabled(seatId: string, disabled: boolean) {
    const seat = projection.value?.seatsById.get(seatId);
    const ok = await runCommand(
      baseRevision => ({
        type: 'SetSeatDisabled',
        commandId: nextId('disable'),
        baseRevision,
        seatId,
        disabled,
      }),
      disabled ? `已将 ${seat?.code ?? seatId} 号席设为不可用。` : `已恢复 ${seat?.code ?? seatId} 号席可用。`,
    );
    if (ok) {
      pushUndoEntry({
        label: disabled ? `禁用 ${seat?.code ?? seatId} 号席` : `恢复 ${seat?.code ?? seatId} 号席`,
        undo: baseRevision => ({
          type: 'SetSeatDisabled',
          commandId: nextId('undo'),
          baseRevision,
          seatId,
          disabled: !disabled,
        }),
        redo: baseRevision => ({
          type: 'SetSeatDisabled',
          commandId: nextId('redo'),
          baseRevision,
          seatId,
          disabled,
        }),
      });
    }
    return ok;
  }

  /**
   * 仅成功回执推进游标。重放命令引用最初批次，携带本次操作前的最新方案修订。
   * 历史里不存整场座次或名单，保存 30 次连续操作也只需保留标识和说明。
   */
  async function replayHistory(redo: boolean) {
    const source = redo ? redoStack : undoStack;
    const destination = redo ? undoStack : redoStack;
    const entry = source.value.at(-1);
    if (!entry || !canReplay(entry)) return false;
    const advance = () => {
      if (source.value.at(-1) !== entry) return;
      source.value = source.value.slice(0, -1);
      destination.value = [...destination.value, entry];
    };
    const ok = await runCommand(redo ? entry.redo : entry.undo, `已${redo ? '重做' : '撤销'}：${entry.label}。`);
    if (ok) advance();
    else if (pendingCommandId.value) pendingReplay = advance;
    return ok;
  }

  function undoLastAction() { return replayHistory(false); }
  function redoLastAction() { return replayHistory(true); }

  const { unsavedEventRules, ruleSetV1, ruleSetRevision, ruleBaselineReady, ruleSyncStatus, serverValidationIssues,
    validationStale, updateRuleSetV1, saveRuleSetToServer, validateRuleSetOnServer, markServerValidated, invalidateSavedRules } =
    useSeatingRuleDraft(options, activePlan, api, error, describeError, nextId);

  /**
   * 以打开字段面板时的活动为界。切换活动或方案不能把尚未确认的编辑提交给新上下文。
   * 方案和规则分别读取，名单变更后必须再次拉取规则，清除旧试排与撤销记录。
   */
  function fieldSession() {
    const event = options.eventId.value;
    const planId = activePlan.value?.planId;
    const client = api();
    if (!event || !planId || !client) throw new Error('请先打开排座方案。');
    const check = () => {
      if (options.eventId.value !== event || activePlan.value?.planId !== planId || !options.canEdit.value) {
        throw new Error('活动、方案或权限已变化，请重新打开名单字段。');
      }
      if (unsavedEventRules.value) throw new Error('本场有未保存的规则，请先保存再修改字段。');
      if (busy.value || pendingCommandId.value) throw new Error('请先完成待处理的排座操作。');
    };
    return {
      preview(input: FieldChange) {
        check();
        return client.previewField(event, input);
      },
      confirm(input: FieldConfirmation) {
        check();
        return client.confirmField(event, input);
      },
      async reload() {
        check();
        const refreshed = await refreshOverview(planId);
        check();
        if (!refreshed) throw new Error(error.value || '刷新失败，请重试。');
        invalidateSavedRules();
      },
    };
  }

  /** 首场只暴露内置场景，不读取任何活动的个人模板或名单。 */
  function firstEvent() {
    const auth = options.getAuth();
    if (!auth) throw new Error('请重新登录');
    const client = seatingApi(auth);
    return {
      access: client.firstEventAccess,
      previewBuiltin: (settings: Parameters<typeof client.previewBuiltin>[1]) => client.previewBuiltin(undefined,settings),
      createBuiltin: (settings: Parameters<typeof client.createBuiltin>[1], candidate: Parameters<typeof client.createBuiltin>[2]) =>
        client.createBuiltin(undefined,settings,candidate),
      enterCreatedEvent: options.enterCreatedEvent,
    };
  }

  /**
   * 查找个人活动模板只依赖来源活动，不应触发目标活动的方案初始化。
   * 预览和创建绑定同一来源，服务端按登录身份复核版本及权限。
   */
  function templateSource(event: string) {
    const auth = options.getAuth();
    if (!auth || !event) throw new Error('请选择模板来源活动');
    const client = seatingApi(auth);
    return {
      previewBuiltin: (settings: Parameters<typeof client.previewBuiltin>[1]) => client.previewBuiltin(event,settings),
      createBuiltin: (settings: Parameters<typeof client.createBuiltin>[1], candidate: Parameters<typeof client.createBuiltin>[2]) =>
        client.createBuiltin(event,settings,candidate),
      combinations: () => client.eventTemplates(event),
      presets: () => client.rulePresets(event),
      createCombination: (input: Parameters<typeof client.createTemplateEvent>[1]) =>
        client.createTemplateEvent(event, input),
      enterCreatedEvent: options.enterCreatedEvent,
      previewCombination: (name: string, version: number) => client.previewEventTemplate(event, name, version),
    };
  }

  /** 读取和保存均捕获当前活动及方案，服务端据认证身份隔离个人版本。 */
  function presetLibrary() {
    const auth = options.getAuth();
    const event = options.eventId.value;
    const plan = activePlan.value;
    if (!auth || !event || !plan) throw new Error('请先选择本场活动的排座方案');
    const client = seatingApi(auth);
    /** 切换方案或提交未完成时不能采纳原对话框。读取成功后才同步换场，避免新会场搭配旧方案。 */
    function checkMigration() {
      if (options.getAuth() !== auth || event !== options.eventId.value || activePlan.value !== plan || !options.canEdit.value) {
        throw new Error('活动、方案或权限已变化，请重新核对。');
      }
      if (!options.canEnterMigration?.() || busy.value || pendingCommandId.value || conflictNeedsReload.value) {
        throw new Error('请先结束会场编辑或处理待确认的排座操作。');
      }
      if (!ruleBaselineReady.value || unsavedEventRules.value) throw new Error('请先完成本场规则保存，再应用升级。');
    }
    const migration:MigrationActions = {
      review: selection => client.reviewMigration(event,plan.planId,selection),
      apply(command) {
        checkMigration();
        return client.applyMigration(event,plan.planId,command);
      },
      async enter(receipt) {
        checkMigration();
        const generation = ++planReadGeneration;
        const [list,next,draft] = await Promise.all([client.plans(event),client.plan(event,receipt.planId),
          venueDraftApi(auth).load(event,receipt.draftId)]);
        checkMigration();
        if (generation !== planReadGeneration || draft.draftId !== next.draftId || !options.enterMigratedDraft) {
          throw new Error('当前工作台已变化，请重新打开新方案。');
        }
        options.enterMigratedDraft(draft);
        clearUndoHistory();
        plans.value = list;
        activePlan.value = next;
        error.value = '';
        message.value = '已创建并打开「' + next.name + '」，原方案和已发布版本保持不变。';
      },
    };
    return {
      migration,
      rooms: () => venueDraftApi(auth).templates(event),
      roomVersion: (templateId: string, version: number) => venueDraftApi(auth).template(event, {templateId, version}),
      ...templateSource(event),
      previewMigration: (input:Parameters<typeof client.previewMigration>[2]) => client.previewMigration(event,plan.planId,input),
      impact: (version?:number) => client.templateImpact(event,plan.planId,version),
      saveCombination: (input: Parameters<typeof client.saveEventTemplate>[1]) => client.saveEventTemplate(event, input),
      list: (sourceEvent = event) => client.rulePresets(sourceEvent),
      validate: (rules: Parameters<typeof client.validatePlanRules>[2]) => client.validatePlanRules(event, plan.planId, rules),
      save: (input: Parameters<typeof client.savePreset>[2]) => client.savePreset(event, plan.planId, input),
    };
  }

  /**
   * 仅发送候选生成时冻结的分配和基线。未知响应可用同一命令重放；
   * 旧服务拒绝新命令时保留候选，避免部分分配。
   */
  async function solvePlanOnServer(
    current: PlanState,
    clearUnlocked: boolean,
    rules?: readonly unknown[],
  ) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || activePlan.value !== current || !options.canEdit.value || busy.value) return null;
    busy.value = true;
    error.value = '';
    try {
      return await client.createSolverTask(eventId, current.planId, {
        baseRevision: current.planRevision,
        ruleRevision: ruleSetRevision.value,
        clearUnlocked,
        rules,
      });
    } catch (caught) {
      if (caught instanceof VenueHttpError && (caught.code === 'REVISION_CONFLICT' || caught.code === 'RULE_REVISION_CONFLICT')) {
        conflictNeedsReload.value = true;
      }
      error.value = caught instanceof Error ? caught.message : '服务端独立求解失败';
      return null;
    } finally {
      busy.value = false;
    }
  }

  /**
   * 仅发送候选生成时冻结的分配和基线。未知响应可用同一命令重放；
   * 旧服务拒绝新命令时保留候选，避免部分分配。
   */
  async function applyRuleCandidate(current: PlanState, ruleRevision: number, pairs: readonly RuleAssignmentPlan[],
      clearUnlocked: boolean, commandId: string) {
    return applyBatch(current, {
      type:'ApplyRuleCandidate', commandId, baseRevision:current.planRevision, ruleRevision,
      people:current.people, clearUnlocked,
      assignments:pairs.map(({ seatId, personId }) => ({ seatId, personId })),
    }, `${clearUnlocked ? '重排' : '分配'} ${pairs.length} 人`);
  }

  /** 整桌和智能分座用同一提交路径。首次命令保存原修订，重试绝不重新抽取目标。 */
  async function applyBatch(current: PlanState,
      command: Extract<SeatingCommand, {type:'AdjustTableSeats' | 'ApplyRuleCandidate'}>, label: string) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || activePlan.value !== current || !options.canEdit.value || busy.value) return false;
    if (pendingCommandId.value || conflictNeedsReload.value) {
      error.value = '请先查回上一条命令或重新加载最新方案。';
      return false;
    }
    if (!ruleBaselineReady.value || command.ruleRevision !== ruleSetRevision.value
        || !['synced','local-only'].includes(ruleSyncStatus.value)) {
      error.value = '规则版本尚未就绪或已变化，请完成保存后重新预览。';
      return false;
    }
    busy.value = true;
    error.value = '';
    message.value = '';
    try {
      const result = await client.executeCommand(eventId, current.planId, command);
      if (options.eventId.value !== eventId || activePlan.value !== current) return false;
      acceptPlanState(result.state);
      const sourceCommandId = command.commandId;
      const replay = (baseRevision:number, redo:boolean): SeatingCommand => ({
        type:'ReplaySeatBatch', commandId:createUuid(), baseRevision, sourceCommandId, redo,
      });
      pushUndoEntry({label, batch:true, undo:revision => replay(revision, false), redo:revision => replay(revision, true)});
      message.value = command.type === 'ApplyRuleCandidate'
        ? `已原子应用核对过的 ${command.assignments.length} 项分配。` : `已${label}，可整批撤销。`;
      return true;
    } catch (err) {
      if (options.eventId.value !== eventId || activePlan.value !== current) return false;
      error.value = err instanceof VenueHttpError && (err.status === 404 || err.code === 'INVALID_JSON')
        ? '服务无法读取原子采纳命令。请核对服务版本，升级旧服务后可重试当前预览。'
        : describeError(err);
      if (err instanceof VenueHttpError && err.status === 409) {
        conflictNeedsReload.value = true;
        invalidateSavedRules();
      }
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function publishCurrentPlan(releaseName: string) {
    const client = api();
    const eventId = options.eventId.value;
    const current = activePlan.value;
    if (!client || !eventId || !current || !options.canEdit.value || busy.value || pendingCommandId.value
        || pendingPublish.value || conflictNeedsReload.value || !ruleBaselineReady.value
        || !['synced','local-only'].includes(ruleSyncStatus.value)) return null;
    const payload = {
      releaseId: nextId('rel'),
      commandId: nextId('pub'),
      planId: current.planId,
      baseRevision: current.planRevision,
      name: releaseName.trim() || `${current.name} · 正式发布版`,
    };
    return executePublish(eventId, payload, ruleSetRevision.value);
  }

  async function executePublish(
    eventId: string,
    payload: { releaseId: string; commandId: string; planId: string; baseRevision: number; name: string },
    ruleRevision?: number,
  ) {
    const client = api();
    if (!client) return null;
    /**
     * 发布可能跨越活动或方案切换。新读取接管后，旧回执不能更新其正式版、提示或忙碌状态。
     */
    const generation = planReadGeneration;
    const ownsView = () => generation === planReadGeneration && eventId === options.eventId.value;
    busy.value = true;
    error.value = '';
    conflictNeedsReload.value = false;
    try {
      const reply = await client.publishRelease(eventId, payload, ruleRevision);
      if (!ownsView()) return null;
      pendingPublish.value = null;
      markServerValidated();
      /**
       * 写入已获成功回执。列表读取失败时保留这次发布，避免把读失败提示成写失败，引导重复发布。
       */
      try {
        const releaseReply = await client.releases(eventId);
        if (!ownsView()) return null;
        releases.value = releaseReply.items;
        activeReleaseId.value = releaseReply.activeReleaseId;
      } catch {
        if (!ownsView()) return null;
        releases.value = [reply.summary, ...releases.value.filter(item => item.releaseId !== reply.summary.releaseId)];
        activeReleaseId.value = reply.summary.releaseId;
        message.value = `已发布 v${reply.summary.versionNumber}，版本列表未同步，请刷新核对，无需重复发布。`;
        return reply.summary;
      }
      message.value = `已发布当前查座版 v${reply.summary.versionNumber}（${reply.summary.assignedCount}/${reply.summary.seatCount} 席）。`;
      return reply.summary;
    } catch (err) {
      if (!ownsView()) return null;
      if (err instanceof VenueHttpError && err.status === 409) {
        pendingPublish.value = null;
        conflictNeedsReload.value = true;
        error.value = describeError(err);
      } else if (err instanceof VenueHttpError && err.status >= 400 && err.status < 500) {
        pendingPublish.value = null;
        error.value = describeError(err);
      } else {
        // 丢响应或 5xx 网关异常：保留原 releaseId 与 commandId，提示先查回再决定是否重发。
        pendingPublish.value = { eventId, ...payload, ruleRevision };
        error.value = '发布响应未知，请先查回发布结果或沿用原命令重试。';
      }
      return null;
    } finally {
      if (ownsView()) busy.value = false;
    }
  }

  async function lookupPendingPublish() {
    const client = api();
    const pending = pendingPublish.value;
    if (!client || !pending || pending.eventId !== options.eventId.value || busy.value) return null;
    const generation = planReadGeneration;
    const ownsView = () => generation === planReadGeneration && pending.eventId === options.eventId.value;
    busy.value = true;
    error.value = '';
    try {
      const releaseReply = await client.releases(pending.eventId);
      if (!ownsView()) return null;
      const found = releaseReply.items.find(item => item.releaseId === pending.releaseId);
      if (found) {
        releases.value = releaseReply.items;
        activeReleaseId.value = releaseReply.activeReleaseId;
        pendingPublish.value = null;
        message.value = `已查回发布结果：v${found.versionNumber}（${found.assignedCount}/${found.seatCount} 席），无需重复发布。`;
        return found;
      }
      message.value = '服务端尚未记录该发布，可点击「沿用原命令重试发布」或取消。';
      return null;
    } catch (err) {
      if (ownsView()) error.value = describeError(err);
      return null;
    } finally {
      if (ownsView()) busy.value = false;
    }
  }

  async function retryPendingPublish() {
    const pending = pendingPublish.value;
    if (!pending || pending.eventId !== options.eventId.value || busy.value) return null;
    const { eventId, ruleRevision, ...payload } = pending;
    return executePublish(eventId, payload, ruleRevision);
  }

  async function addTemporaryPerson(
    input: {
      externalId: string;
      name: string;
      department: string;
      title: string;
      vipLevel: string;
      status: string;
      customFields: Readonly<Record<string, string>>;
    },
    opts?: { skipRefresh?: boolean; skipBusy?: boolean },
  ) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !options.canEdit.value) return null;
    if (!opts?.skipBusy && busy.value) return null;
    if (pendingCommandId.value || conflictNeedsReload.value) {
      error.value = '请先查回上一条命令或重新加载最新方案后再添加人员。';
      return null;
    }
    if (!opts?.skipBusy) busy.value = true;
    error.value = '';
    try {
      const reply = await client.addPerson(eventId, {
        commandId: nextId('addp'),
        ...input,
      });
      if (options.eventId.value !== eventId) return null;
      if (!opts?.skipRefresh) {
        await refreshOverview();
        if (options.eventId.value !== eventId) return null;
        selectedPersonId.value = reply.person.personId;
        message.value = `已临时补录「${reply.person.name}」（${reply.person.externalId}），可直接安排座位。`;
      }
      return reply.person;
    } catch (err) {
      if (options.eventId.value === eventId) error.value = describeError(err);
      return null;
    } finally {
      if (!opts?.skipBusy) busy.value = false;
    }
  }

  async function updatePerson(
    personId: string,
    input: {
      externalId: string;
      name: string;
      department: string;
      title: string;
      vipLevel: string;
      status: string;
      customFields?: Readonly<Record<string, string>>;
    },
  ) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !options.canEdit.value || busy.value) return null;
    if (pendingCommandId.value || conflictNeedsReload.value) {
      error.value = '请先查回上一条命令或重新加载最新方案后再编辑人员。';
      return null;
    }
    busy.value = true;
    error.value = '';
    try {
      const reply = await client.updatePerson(eventId, personId, {
        commandId: nextId('updp'),
        ...input,
      });
      if (options.eventId.value !== eventId) return null;
      await refreshOverview();
      if (options.eventId.value !== eventId) return null;
      const freedNote = reply.removedAssignmentCount > 0 ? `，已自动释放 ${reply.removedAssignmentCount} 处未锁定席位` : '';
      message.value = `已更新「${reply.person.name}」（${reply.person.externalId}）${freedNote}。`;
      return reply;
    } catch (err) {
      if (options.eventId.value === eventId) error.value = describeError(err);
      return null;
    } finally {
      busy.value = false;
    }
  }

  async function deletePerson(personId: string, displayName: string) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !options.canEdit.value || busy.value) return false;
    if (pendingCommandId.value || conflictNeedsReload.value) {
      error.value = '请先查回上一条命令或重新加载最新方案后再删除人员。';
      return false;
    }
    busy.value = true;
    error.value = '';
    try {
      const reply = await client.deletePerson(eventId, personId);
      if (options.eventId.value !== eventId) return false;
      if (selectedPersonId.value === personId) selectedPersonId.value = undefined;
      await refreshOverview();
      if (options.eventId.value !== eventId) return false;
      const freedNote = reply.removedAssignmentCount > 0 ? `（同步释放 ${reply.removedAssignmentCount} 处未锁定席位）` : '';
      message.value = `已删除人员「${displayName}」${freedNote}。`;
      return true;
    } catch (err) {
      if (options.eventId.value === eventId) error.value = describeError(err);
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function batchImportPeople(
    mode: 'skip' | 'upsert',
    items: readonly {
      externalId: string;
      name: string;
      department: string;
      title: string;
      vipLevel: string;
      status: string;
      customFields?: Readonly<Record<string, string>>;
    }[],
  ) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !options.canEdit.value || busy.value) return null;
    if (pendingCommandId.value || conflictNeedsReload.value) {
      error.value = '请先查回上一条命令或重新加载最新方案后再批量导入。';
      return null;
    }
    busy.value = true;
    error.value = '';
    try {
      const reply = await client.batchImportPeople(eventId, {
        commandId: nextId('batchp'),
        mode,
        items,
      });
      if (options.eventId.value !== eventId) return null;
      await refreshOverview();
      if (options.eventId.value !== eventId) return null;
      message.value = `批量导入完成：新增 ${reply.createdCount} 人 · 更新 ${reply.updatedCount} 人 · 跳过 ${reply.skippedCount} 人。`;
      return reply;
    } catch (err) {
      if (options.eventId.value === eventId) error.value = describeError(err);
      return null;
    } finally {
      busy.value = false;
    }
  }

  /**
   * 将历史不可变发布版本重新设为当前线上生效查座版本（回滚），不修改任何历史快照。
   */
  async function activateRelease(releaseId: string, label?: string) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !options.canEdit.value || busy.value) return false;
    busy.value = true;
    error.value = '';
    try {
      const list = await client.activateRelease(eventId, releaseId);
      if (options.eventId.value !== eventId) return false;
      releases.value = list.items;
      activeReleaseId.value = list.activeReleaseId;
      if (activePlan.value) {
        activePlan.value = { ...activePlan.value, activeReleaseId: list.activeReleaseId };
      }
      message.value = `已回滚并启用历史发布版本${label ? `「${label}」` : ''}。`;
      return true;
    } catch (err) {
      if (options.eventId.value === eventId) error.value = describeError(err);
      return false;
    } finally {
      busy.value = false;
    }
  }

  function discardPendingPublish() {
    pendingPublish.value = null;
    error.value = '';
  }

  watch(
    () => [options.eventId.value, options.active.value] as const,
    ([eventId, active], previous) => {
      overviewLoaded.value = false;
      autoInitAttemptedKey.value = '';
      if (!eventId || eventId !== previous?.[0]) {
        busy.value = false;
        // 模板创建后直接切换活动。新请求返回前也不能显示来源名单、发布版本或操作提示。
        planReadGeneration++;
        clearUndoHistory();
        error.value = '';
        message.value = '';
        extraPeople.value = [];
        plans.value = [];
        activePlan.value = null;
        releases.value = [];
        activeReleaseId.value = null;
        selectedSeatId.value = undefined;
        selectedPersonId.value = undefined;
        swapSourceSeatId.value = undefined;
        pendingPublish.value = null;
      }
      if (eventId && active) void refreshOverview();
    },
    { immediate: true },
  );

  return {
    busy,
    error,
    message,
    plans,
    activePlan,
    projection,
    releases,
    activeReleaseId,
    peopleList,
    selectedSeatId,
    selectedSeat,
    selectedPersonId,
    selectedPerson,
    swapSourceSeatId,
    conflictNeedsReload,
    pendingCommandId,
    overviewLoaded,
    retryRuleLoad: invalidateSavedRules,
    refreshOverview,
    openPlan,
    createPlanFromDraft,
    ensureDefaultPlanForDraft,
    assignPersonToSeat,
    unassignSeat,
    swapSeats,
    setSeatLock,
    setSeatDisabled,
    canUndo,
    canRedo,
    lastUndoLabel,
    lastRedoLabel,
    undoLastAction,
    redoLastAction,
    applyBatch,
    ruleSetV1,
    ruleSetRevision,
    ruleBaselineReady,
    ruleSyncStatus,
    serverValidationIssues,
    validationStale,
    updateRuleSetV1,
    saveRuleSetToServer,
    validateRuleSetOnServer,
    fieldSession,
    firstEvent, templateSource,
    async createBlankEvent(input: { eventName: string; roomName?: string; width?: number; depth?: number; height?: number }) {
      const auth = options.getAuth();
      if (!auth) throw new Error('请重新登录');
      const client = seatingApi(auth);
      const created = await client.createBlankEvent({
        commandId: nextId('blank'),
        eventName: input.eventName.trim(),
        roomName: input.roomName?.trim() || undefined,
        width: input.width,
        depth: input.depth,
        height: input.height,
      });
      await options.enterCreatedEvent?.(created);
      return created;
    },
    unsavedEventRules,
    presetLibrary,
    eventId: options.eventId,
    solvePlanOnServer,
    applyRuleCandidate,
    async releaseSnapshot(releaseId: string) {
      const client = api();
      const eventId = options.eventId.value;
      if (!client || !eventId) throw new Error('请先选择活动');
      return client.releaseSnapshot(eventId, releaseId);
    },
    async releaseBasis(releaseId: string) {
      const client = api();
      const eventId = options.eventId.value;
      if (!client || !eventId) throw new Error('请先选择活动');
      return client.releaseBasis(eventId, releaseId);
    },
    pendingPublish,
    publishCurrentPlan,
    lookupPendingPublish,
    retryPendingPublish,
    discardPendingPublish,
    addTemporaryPerson,
    updatePerson,
    deletePerson,
    batchImportPeople,
    activateRelease,
    syncDroppedPeople,
    lookupPendingCommand,
  };
}
