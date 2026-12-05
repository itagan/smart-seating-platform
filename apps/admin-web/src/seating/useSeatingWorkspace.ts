import { computed, ref, watch, type Ref } from 'vue';
import { VenueHttpError } from '../venue/venue-draft-api';
import { seatingApi } from './seating-api';
import { findTableLockTargets, planAutoAssignments, planTableAutoAssignments, projectSeatingState, type AutoAssignStrategy } from './seating-projection';
import {
  createDefaultRuleSetV1,
  loadPlanRuleSetV1,
  migrateLegacyRulesToV1,
  planRuleBasedAssignments,
  planRuleSetAssignments,
  rebaseRuleSetToDocument,
  savePlanRules,
  savePlanRuleSetV1,
  toLegacyRuleConfig,
  type SeatingRuleConfig,
} from './seating-rules';
import type {
  PersonSummary,
  PlanState,
  PlanSummary,
  ReleaseSummary,
  RuleSetV1,
  RuleValidationIssue,
  SeatingCommand,
} from './seating-types';

/**
 * 新版桌面端排座工作台状态管理：
 * 对接 `/api/v2/events/{eventId}`（SeatingController），
 * 所有人席写入均显式携带 `Idempotency-Key` 与 `baseRevision`，与会场草稿修订相互独立。
 */
export function useSeatingWorkspace(options: {
  getAuth: () => string;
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

  /** 人工分座操作的有界撤销/重做栈（上限 30 步，切换方案或遇到 409 冲突时清空）。 */
  type UndoEntry = Readonly<{
    label: string;
    undo: (baseRevision: number) => SeatingCommand;
    redo: (baseRevision: number) => SeatingCommand;
  }>;
  const MAX_UNDO_STEPS = 30;
  const undoStack = ref<UndoEntry[]>([]);
  const redoStack = ref<UndoEntry[]>([]);
  const canUndo = computed(() => undoStack.value.length > 0 && !busy.value && options.canEdit.value);
  const canRedo = computed(() => redoStack.value.length > 0 && !busy.value && options.canEdit.value);
  const lastUndoLabel = computed(() => undoStack.value[undoStack.value.length - 1]?.label);
  const lastRedoLabel = computed(() => redoStack.value[redoStack.value.length - 1]?.label);

  function clearUndoHistory() {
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

  function api() {
    const auth = options.getAuth();
    return auth ? seatingApi(auth) : null;
  }

  function nextId(prefix: string) {
    return `${prefix}-${crypto.randomUUID().slice(0, 10)}`;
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

  async function refreshOverview(preferredPlanId?: string) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId) return;
    busy.value = true;
    error.value = '';
    conflictNeedsReload.value = false;
    pendingCommandId.value = undefined;
    try {
      const [planList, releaseReply, peopleReply] = await Promise.all([
        client.plans(eventId),
        client.releases(eventId),
        client.people(eventId, undefined, 200),
      ]);
      plans.value = planList;
      releases.value = releaseReply.items;
      activeReleaseId.value = releaseReply.activeReleaseId;
      extraPeople.value = peopleReply.items;

      const targetId = preferredPlanId && planList.some(item => item.planId === preferredPlanId)
        ? preferredPlanId
        : activePlan.value && planList.some(item => item.planId === activePlan.value!.planId)
          ? activePlan.value.planId
          : planList[0]?.planId;
      if (targetId) {
        const nextPlan = await client.plan(eventId, targetId);
        if (activePlan.value?.planId !== nextPlan.planId) clearUndoHistory();
        activePlan.value = nextPlan;
      } else {
        clearUndoHistory();
        activePlan.value = null;
      }
      overviewLoaded.value = true;
    } catch (err) {
      error.value = describeError(err);
    } finally {
      busy.value = false;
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
    busy.value = true;
    error.value = '';
    swapSourceSeatId.value = undefined;
    clearUndoHistory();
    try {
      activePlan.value = await client.plan(eventId, planId);
      message.value = `已加载排座方案「${activePlan.value.name}」（修订 ${activePlan.value.planRevision}）。`;
    } catch (err) {
      error.value = describeError(err);
    } finally {
      busy.value = false;
    }
  }

  async function createPlanFromDraft(draftId: string, name: string, carryOverAssignments = true) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !options.canEdit.value) return null;
    const previousRuleSet = activePlan.value && ruleSetV1.value.rules.length > 0 ? ruleSetV1.value : null;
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
      );

      let ruleNotice = '';
      if (previousRuleSet) {
        const rebased = rebaseRuleSetToDocument(previousRuleSet, result.state.document, result.state.people);
        // 先写入本地缓存再更新 activePlan，避免 planId watcher 读到空规则集
        savePlanRuleSetV1(result.state.planId, rebased.ruleSet);
        ruleSetV1.value = rebased.ruleSet;
        try {
          const saved = await client.savePlanRules(eventId, result.state.planId, {
            commandId: nextId('rulesave'),
            baseRevision: 0,
            ruleSet: rebased.ruleSet,
          });
          ruleSetRevision.value = saved.ruleRevision;
          ruleSyncStatus.value = 'synced';
        } catch {
          ruleSyncStatus.value = 'local-only';
        }
        ruleNotice = rebased.prunedCount > 0
          ? `；已继承 ${rebased.ruleSet.rules.length} 条规则（${rebased.prunedCount} 条规则中的失效席位/分区引用已自动清理）`
          : `；已同步继承 ${rebased.ruleSet.rules.length} 条规则`;
      }

      activePlan.value = result.state;
      plans.value = await client.plans(eventId);
      message.value = `已绑定会场草稿创建排座方案「${result.state.name}」${ruleNotice}。`;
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
    if (!client || !eventId || !current || !options.canEdit.value) return false;
    const command = build(current.planRevision);
    busy.value = true;
    error.value = '';
    conflictNeedsReload.value = false;
    pendingCommandId.value = undefined;
    try {
      const result = await client.executeCommand(eventId, current.planId, command);
      activePlan.value = result.state;
      plans.value = plans.value.map(item =>
        item.planId === result.state.planId
          ? {
            ...item,
            planRevision: result.state.planRevision,
            assignedCount: result.state.assignments.length,
            updatedAt: result.state.updatedAt,
          }
          : item,
      );
      message.value = successMessage;
      return true;
    } catch (err) {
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
    if (!client || !eventId || !current || !cmdId) return false;
    busy.value = true;
    error.value = '';
    try {
      const result = await client.commandResult(eventId, current.planId, cmdId);
      activePlan.value = result.state;
      pendingCommandId.value = undefined;
      conflictNeedsReload.value = false;
      message.value = `已查回命令结果，当前方案同步至修订 ${result.state.planRevision}。`;
      return true;
    } catch (err) {
      error.value = describeError(err);
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function assignPersonToSeat(personId: string, seatId: string) {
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
        undo: baseRevision => ({ type: 'UnassignSeat', commandId: nextId('undo'), baseRevision, seatId }),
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
   * 撤销最近一次人工分座操作，执行对应逆向命令并将条目移入重做栈。
   */
  async function undoLastAction() {
    const entry = undoStack.value[undoStack.value.length - 1];
    if (!entry || busy.value || !options.canEdit.value) return false;
    const ok = await runCommand(entry.undo, `已撤销：${entry.label}。`);
    if (ok) {
      undoStack.value = undoStack.value.slice(0, -1);
      redoStack.value = [...redoStack.value, entry];
    }
    return ok;
  }

  /**
   * 重做最近一次被撤销的人工分座操作。
   */
  async function redoLastAction() {
    const entry = redoStack.value[redoStack.value.length - 1];
    if (!entry || busy.value || !options.canEdit.value) return false;
    const ok = await runCommand(entry.redo, `已重做：${entry.label}。`);
    if (ok) {
      redoStack.value = redoStack.value.slice(0, -1);
      undoStack.value = [...undoStack.value, entry];
    }
    return ok;
  }

  /**
   * 依次按 VIP 等级与空间顺序为未排人员执行服务端 `AssignSeat` 补排；
   * 遇到冲突或服务拒绝立即停止，确保已确认部分状态一致、无悬空乐观状态。
   */
  async function runAutoAssign(maxCount = 50, strategy: AutoAssignStrategy = 'vip-first') {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !activePlan.value || !projection.value || !options.canEdit.value) return 0;
    const { pairs } = planAutoAssignments(projection.value, maxCount, strategy);
    if (!pairs.length) {
      message.value = '当前没有可补排的未排人员或空闲可用席位。';
      return 0;
    }
    busy.value = true;
    error.value = '';
    let completed = 0;
    try {
      for (const { person, seat } of pairs) {
        const current = activePlan.value;
        if (!current) break;
        const result = await client.executeCommand(eventId, current.planId, {
          type: 'AssignSeat',
          commandId: nextId('auto'),
          baseRevision: current.planRevision,
          personId: person.personId,
          seatId: seat.seatId,
        });
        activePlan.value = result.state;
        completed += 1;
      }
      plans.value = await client.plans(eventId);
      message.value = `已完成智能补排 ${completed} 人。`;
      return completed;
    } catch (err) {
      error.value = `已安排 ${completed} 人，随后遇到阻断：${describeError(err)}`;
      return completed;
    } finally {
      busy.value = false;
    }
  }

  async function runTableAutoAssign(entityId: string, department?: string) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !activePlan.value || !projection.value || !options.canEdit.value) return 0;
    const pairs = planTableAutoAssignments(projection.value, entityId, department);
    if (!pairs.length) {
      message.value = department ? `「${department}」暂无可排人员或本桌已无空闲席位。` : '本桌暂无空闲席位或已无可补排人员。';
      return 0;
    }
    busy.value = true;
    error.value = '';
    conflictNeedsReload.value = false;
    pendingCommandId.value = undefined;
    let completed = 0;
    try {
      for (const { person, seat } of pairs) {
        const current = activePlan.value;
        if (!current) break;
        const result = await client.executeCommand(eventId, current.planId, {
          type: 'AssignSeat',
          commandId: nextId('tauto'),
          baseRevision: current.planRevision,
          personId: person.personId,
          seatId: seat.seatId,
        });
        activePlan.value = result.state;
        completed += 1;
      }
      plans.value = await client.plans(eventId);
      message.value = `已为本桌安排 ${completed} 人。`;
      return completed;
    } catch (err) {
      error.value = `本桌已安排 ${completed} 人，随后遇到阻断：${describeError(err)}`;
      return completed;
    } finally {
      busy.value = false;
    }
  }

  async function clearTableAssignments(entityId: string) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !activePlan.value || !projection.value || !options.canEdit.value) return 0;
    const targets = projection.value.seats.filter(seat => seat.entityId === entityId && seat.person && !seat.locked);
    if (!targets.length) {
      message.value = '本桌没有可清空的未锁定排座。';
      return 0;
    }
    busy.value = true;
    error.value = '';
    conflictNeedsReload.value = false;
    pendingCommandId.value = undefined;
    let cleared = 0;
    try {
      for (const seat of targets) {
        const current = activePlan.value;
        if (!current) break;
        const result = await client.executeCommand(eventId, current.planId, {
          type: 'UnassignSeat',
          commandId: nextId('tclear'),
          baseRevision: current.planRevision,
          seatId: seat.seatId,
        });
        activePlan.value = result.state;
        cleared += 1;
      }
      plans.value = await client.plans(eventId);
      message.value = `已清空本桌 ${cleared} 个未锁定席位。`;
      return cleared;
    } catch (err) {
      error.value = `已清空 ${cleared} 席，随后遇到阻断：${describeError(err)}`;
      return cleared;
    } finally {
      busy.value = false;
    }
  }

  async function setTableLock(entityId: string, locked: boolean) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !activePlan.value || !projection.value || !options.canEdit.value) return 0;
    const targets = findTableLockTargets(projection.value, entityId, locked);
    if (!targets.length) {
      message.value = locked ? '本桌可用席位均已锁定。' : '本桌没有已锁定的席位。';
      return 0;
    }
    busy.value = true;
    error.value = '';
    conflictNeedsReload.value = false;
    pendingCommandId.value = undefined;
    let updated = 0;
    try {
      for (const seat of targets) {
        const current = activePlan.value;
        if (!current) break;
        const result = await client.executeCommand(eventId, current.planId, {
          type: 'SetSeatLock',
          commandId: nextId('tlock'),
          baseRevision: current.planRevision,
          seatId: seat.seatId,
          locked,
        });
        activePlan.value = result.state;
        updated += 1;
      }
      plans.value = await client.plans(eventId);
      message.value = locked ? `已锁定本桌 ${updated} 个席位。` : `已解锁本桌 ${updated} 个席位。`;
      return updated;
    } catch (err) {
      error.value = `已更新 ${updated} 个席位，随后遇到阻断：${describeError(err)}`;
      return updated;
    } finally {
      busy.value = false;
    }
  }

  const ruleSetV1 = ref<RuleSetV1>(createDefaultRuleSetV1());
  const ruleSetRevision = ref(0);
  const ruleSyncStatus = ref<'synced' | 'saving' | 'dirty' | 'local-only' | 'error'>('local-only');
  const serverValidationIssues = ref<readonly RuleValidationIssue[]>([]);
  let ruleAutoSaveTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelPendingRuleAutoSave() {
    if (ruleAutoSaveTimer) {
      clearTimeout(ruleAutoSaveTimer);
      ruleAutoSaveTimer = null;
    }
  }

  function scheduleRuleAutoSave() {
    cancelPendingRuleAutoSave();
    if (!options.canEdit.value || !activePlan.value?.planId) return;
    ruleSyncStatus.value = 'dirty';
    ruleAutoSaveTimer = setTimeout(() => {
      ruleAutoSaveTimer = null;
      void saveRuleSetToServer({ silent: true });
    }, 800);
  }

  const ruleConfig = computed<SeatingRuleConfig>({
    get: () => toLegacyRuleConfig(ruleSetV1.value),
    set: nextRules => {
      savePlanRules(activePlan.value?.planId, nextRules);
      const nextV1 = migrateLegacyRulesToV1(nextRules);
      ruleSetV1.value = nextV1;
      savePlanRuleSetV1(activePlan.value?.planId, nextV1);
      scheduleRuleAutoSave();
    },
  });

  async function loadServerRuleSet(planId?: string) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !planId) {
      ruleSyncStatus.value = 'local-only';
      ruleSetRevision.value = 0;
      return;
    }
    try {
      const state = await client.getPlanRules(eventId, planId);
      if (state.ruleRevision === 0 && state.ruleSet.rules.length === 0) {
        const local = loadPlanRuleSetV1(planId);
        ruleSetV1.value = local;
      } else {
        ruleSetV1.value = state.ruleSet;
        savePlanRuleSetV1(planId, state.ruleSet);
      }
      ruleSetRevision.value = state.ruleRevision;
      ruleSyncStatus.value = 'synced';
    } catch {
      ruleSyncStatus.value = 'local-only';
    }
  }

  watch(
    () => activePlan.value?.planId,
    (nextPlanId, prevPlanId) => {
      if (nextPlanId !== prevPlanId) {
        cancelPendingRuleAutoSave();
        ruleSetV1.value = loadPlanRuleSetV1(nextPlanId);
        serverValidationIssues.value = [];
        void loadServerRuleSet(nextPlanId);
      }
    },
    { immediate: true },
  );

  function updateRuleSetV1(next: RuleSetV1) {
    ruleSetV1.value = next;
    savePlanRuleSetV1(activePlan.value?.planId, next);
    scheduleRuleAutoSave();
  }

  async function saveRuleSetToServer(opts?: { silent?: boolean }) {
    cancelPendingRuleAutoSave();
    const client = api();
    const eventId = options.eventId.value;
    const planId = activePlan.value?.planId;
    if (!planId) return false;
    savePlanRuleSetV1(planId, ruleSetV1.value);
    if (!client || !eventId || !options.canEdit.value) {
      ruleSyncStatus.value = 'local-only';
      if (!opts?.silent) message.value = '已保存规则集至本地会话缓存（当前未连接编辑权限或服务端）。';
      return false;
    }
    if (opts?.silent) {
      ruleSyncStatus.value = 'saving';
    } else {
      busy.value = true;
      error.value = '';
    }
    try {
      const saved = await client.savePlanRules(eventId, planId, {
        commandId: nextId('rulesave'),
        baseRevision: ruleSetRevision.value,
        ruleSet: ruleSetV1.value,
      });
      ruleSetRevision.value = saved.ruleRevision;
      ruleSetV1.value = saved.ruleSet;
      ruleSyncStatus.value = 'synced';
      savePlanRuleSetV1(planId, saved.ruleSet);
      if (!opts?.silent) message.value = `规则集已保存至服务端（修订 ${saved.ruleRevision}）。`;
      return true;
    } catch (err) {
      if (err instanceof VenueHttpError && err.status === 404) {
        ruleSyncStatus.value = 'local-only';
        if (!opts?.silent) message.value = '规则集已保存至本地缓存（服务端规则接口尚未启用）。';
        return false;
      }
      ruleSyncStatus.value = 'error';
      error.value = describeError(err);
      return false;
    } finally {
      if (!opts?.silent) busy.value = false;
    }
  }

  async function validateRuleSetOnServer() {
    const client = api();
    const eventId = options.eventId.value;
    const planId = activePlan.value?.planId;
    if (!client || !eventId || !planId) return null;
    try {
      const reply = await client.validatePlanRules(eventId, planId, ruleSetV1.value);
      serverValidationIssues.value = reply.issues;
      return reply.issues;
    } catch {
      return null;
    }
  }

  /**
   * 按当前 RuleSetV1（硬约束优先、软约束分层）生成排座计划，优先通过单次原子 `BatchAssignSeats` 事务提交；
   * 若连接旧版服务暂不支持批量命令，则安全降级为逐条 `AssignSeat` 提交。
   */
  async function runRuleSetBasedAssign(limit = 50, clearUnlocked = false) {
    const client = api();
    const eventId = options.eventId.value;
    const current = activePlan.value;
    if (!client || !eventId || !current || !projection.value || !options.canEdit.value) return 0;
    const pairs = planRuleSetAssignments(
      projection.value,
      ruleSetV1.value,
      current.document,
      limit,
      clearUnlocked,
    );
    if (!pairs.length && !clearUnlocked) {
      message.value = '当前规则集下没有可自动试排的待排人员或可用空席。';
      return 0;
    }
    busy.value = true;
    error.value = '';
    conflictNeedsReload.value = false;
    pendingCommandId.value = undefined;
    try {
      const batchCmd: SeatingCommand = {
        type: 'BatchAssignSeats',
        commandId: nextId('batchrule'),
        baseRevision: current.planRevision,
        clearUnlocked,
        assignments: pairs.map(p => ({ seatId: p.seatId, personId: p.personId })),
      };
      const result = await client.executeCommand(eventId, current.planId, batchCmd);
      activePlan.value = result.state;
      plans.value = await client.plans(eventId);
      message.value = clearUnlocked
        ? `已原子重排并应用 ${pairs.length} 位人员分配（保留已锁定席位）。`
        : `已按规则集原子完成 ${pairs.length} 位人员分座。`;
      return pairs.length;
    } catch (err) {
      if (err instanceof VenueHttpError && err.status === 422 && err.code === 'INVALID_JSON' && !clearUnlocked) {
        let assigned = 0;
        try {
          for (const pair of pairs) {
            const latest = activePlan.value;
            if (!latest) break;
            const res = await client.executeCommand(eventId, latest.planId, {
              type: 'AssignSeat',
              commandId: nextId('ruleset'),
              baseRevision: latest.planRevision,
              personId: pair.personId,
              seatId: pair.seatId,
            });
            activePlan.value = res.state;
            assigned += 1;
          }
          plans.value = await client.plans(eventId);
          message.value = `已按规则集完成 ${assigned} 位人员试排。`;
          return assigned;
        } catch (fallbackErr) {
          error.value = `已按规则集安排 ${assigned} 人，随后遇到阻断：${describeError(fallbackErr)}`;
          return assigned;
        }
      }
      error.value = describeError(err);
      return 0;
    } finally {
      busy.value = false;
    }
  }

  /**
   * 按当前配置的轻量分座规则顺序下发 AssignSeat 命令，
   * 支持桌台部门绑定、VIP 前排桌范围与同部门聚拢。
   */
  async function runRuleBasedAssign(limit = 50) {
    const client = api();
    const eventId = options.eventId.value;
    if (!client || !eventId || !activePlan.value || !projection.value || !options.canEdit.value) return 0;
    const pairs = planRuleBasedAssignments(projection.value, ruleConfig.value, limit);
    if (!pairs.length) {
      message.value = '当前规则下没有可自动试排的待排人员或可用空席。';
      return 0;
    }
    busy.value = true;
    error.value = '';
    conflictNeedsReload.value = false;
    pendingCommandId.value = undefined;
    let assigned = 0;
    try {
      for (const pair of pairs) {
        const current = activePlan.value;
        if (!current) break;
        const result = await client.executeCommand(eventId, current.planId, {
          type: 'AssignSeat',
          commandId: nextId('rule'),
          baseRevision: current.planRevision,
          personId: pair.personId,
          seatId: pair.seatId,
        });
        activePlan.value = result.state;
        assigned += 1;
      }
      plans.value = await client.plans(eventId);
      message.value = `已按分座规则完成 ${assigned} 位人员试排。`;
      return assigned;
    } catch (err) {
      error.value = `已按规则安排 ${assigned} 人，随后遇到阻断：${describeError(err)}`;
      return assigned;
    } finally {
      busy.value = false;
    }
  }

  async function publishCurrentPlan(releaseName: string) {
    const client = api();
    const eventId = options.eventId.value;
    const current = activePlan.value;
    if (!client || !eventId || !current || !options.canEdit.value) return null;
    busy.value = true;
    error.value = '';
    conflictNeedsReload.value = false;
    pendingCommandId.value = undefined;
    try {
      const reply = await client.publishRelease(eventId, {
        releaseId: nextId('rel'),
        commandId: nextId('pub'),
        planId: current.planId,
        baseRevision: current.planRevision,
        name: releaseName.trim() || `${current.name} · 正式发布版`,
      });
      const releaseReply = await client.releases(eventId);
      releases.value = releaseReply.items;
      activeReleaseId.value = releaseReply.activeReleaseId;
      message.value = `已发布不可变排座版本 v${reply.summary.versionNumber}（${reply.summary.assignedCount}/${reply.summary.seatCount} 席）。`;
      return reply.summary;
    } catch (err) {
      error.value = describeError(err);
      return null;
    } finally {
      busy.value = false;
    }
  }

  watch(
    () => [options.eventId.value, options.active.value] as const,
    ([eventId, active]) => {
      cancelPendingRuleAutoSave();
      overviewLoaded.value = false;
      autoInitAttemptedKey.value = '';
      if (!eventId) {
        plans.value = [];
        activePlan.value = null;
        releases.value = [];
        activeReleaseId.value = null;
        selectedSeatId.value = undefined;
        selectedPersonId.value = undefined;
        swapSourceSeatId.value = undefined;
        return;
      }
      if (active) void refreshOverview();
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
    runAutoAssign,
    runTableAutoAssign,
    clearTableAssignments,
    setTableLock,
    ruleConfig,
    ruleSetV1,
    ruleSetRevision,
    ruleSyncStatus,
    serverValidationIssues,
    updateRuleSetV1,
    saveRuleSetToServer,
    validateRuleSetOnServer,
    runRuleSetBasedAssign,
    runRuleBasedAssign,
    publishCurrentPlan,
    lookupPendingCommand,
  };
}
