import { previewManualAssign } from './manual-seating-preview';
import { projectSeatingState, type ProjectedSeat, type SeatingProjection } from './seating-projection';
import type { PlanState, RuleSetV1 } from './seating-types';

export interface TableTransferPlan {
  readonly pairs: readonly { readonly personId: string; readonly seatId: string; readonly reason: string }[];
  readonly blockedReason?: string;
}

/**
 * 规划将源桌台全部未锁定已排人员打包迁移至目标桌台：
 * 先校验目标桌台空余席位是否充足，再在移除源桌台待迁人员后的模拟方案上逐一核验硬规则，
 * 避免生成提交即触发 HTTP 422 的跨区或避让冲突方案。
 */
export function planTableTransfer(
  plan: PlanState,
  projection: SeatingProjection,
  ruleSet: RuleSetV1,
  sourceEntityId: string,
  targetEntityId: string,
): TableTransferPlan {
  if (!sourceEntityId || !targetEntityId || sourceEntityId === targetEntityId) {
    return { pairs: [], blockedReason: '请选择与当前桌台不同的目标桌台。' };
  }
  const movers: ProjectedSeat[] = projection.seats.filter(
    s => s.entityId === sourceEntityId && Boolean(s.person) && !s.locked,
  );
  if (!movers.length) {
    return { pairs: [], blockedReason: '当前桌台没有可迁移的未锁定人员。' };
  }
  const targetSeats: ProjectedSeat[] = projection.seats.filter(
    s => s.entityId === targetEntityId && s.status === 'available',
  );
  if (targetSeats.length < movers.length) {
    return {
      pairs: [],
      blockedReason: `目标桌台仅有 ${targetSeats.length} 个可用空席，不足以容纳 ${movers.length} 位待迁移人员。`,
    };
  }

  const moverPersonIds = new Set(movers.map(m => m.person!.personId));
  let simPlan: PlanState = {
    ...plan,
    assignments: plan.assignments.filter(a => !moverPersonIds.has(a.personId)),
  };
  let simProjection = projectSeatingState(simPlan);
  const targetName = targetSeats[0]?.entityName ?? targetEntityId;
  const pairs: { personId: string; seatId: string; reason: string }[] = [];

  for (let i = 0; i < movers.length; i++) {
    const person = movers[i].person!;
    const seat = targetSeats[i];
    const impact = previewManualAssign(simPlan, simProjection, ruleSet, person.personId, seat.seatId);
    if (impact.blockedReason) {
      return {
        pairs: [],
        blockedReason: `「${person.name}」迁至 ${targetName} 受阻：${impact.blockedReason}`,
      };
    }
    pairs.push({
      personId: person.personId,
      seatId: seat.seatId,
      reason: `整桌迁移至 ${targetName}`,
    });
    simPlan = {
      ...simPlan,
      assignments: [...simPlan.assignments, { personId: person.personId, seatId: seat.seatId, locked: false }],
    };
    simProjection = projectSeatingState(simPlan);
  }

  return { pairs };
}

export interface TableSwapPlan {
  readonly pairs: readonly { readonly personId: string; readonly seatId: string; readonly reason: string }[];
  readonly sourceCount: number;
  readonly targetCount: number;
  readonly blockedReason?: string;
}

/**
 * 规划两张已排桌台的整桌未锁定人员原子互换：
 * 双方目标可用席位数（当前空席 + 对方未锁定占座）均须容纳己方待迁人数，
 * 在一次性移除双方待迁人员后的模拟方案上逐一复核硬约束，确保提交不触发半批或 422 冲突。
 */
export function planTableSwap(
  plan: PlanState,
  projection: SeatingProjection,
  ruleSet: RuleSetV1,
  sourceEntityId: string,
  targetEntityId: string,
): TableSwapPlan {
  if (!sourceEntityId || !targetEntityId || sourceEntityId === targetEntityId) {
    return { pairs: [], sourceCount: 0, targetCount: 0, blockedReason: '请选择与当前桌台不同的目标桌台。' };
  }
  const sourceMovers = projection.seats.filter(
    s => s.entityId === sourceEntityId && Boolean(s.person) && !s.locked,
  );
  const targetMovers = projection.seats.filter(
    s => s.entityId === targetEntityId && Boolean(s.person) && !s.locked,
  );
  if (!sourceMovers.length && !targetMovers.length) {
    return { pairs: [], sourceCount: 0, targetCount: 0, blockedReason: '两张桌台均没有可互换的未锁定人员。' };
  }
  if (!targetMovers.length) {
    const fallback = planTableTransfer(plan, projection, ruleSet, sourceEntityId, targetEntityId);
    return {
      pairs: fallback.pairs,
      sourceCount: sourceMovers.length,
      targetCount: 0,
      blockedReason: fallback.blockedReason,
    };
  }
  const sourceSlots = projection.seats.filter(
    s => s.entityId === sourceEntityId && !s.disabled && !s.locked,
  );
  const targetSlots = projection.seats.filter(
    s => s.entityId === targetEntityId && !s.disabled && !s.locked,
  );
  if (targetSlots.length < sourceMovers.length) {
    return {
      pairs: [],
      sourceCount: sourceMovers.length,
      targetCount: targetMovers.length,
      blockedReason: `目标桌台仅提供 ${targetSlots.length} 个未锁定可用席位，不足以容纳源桌 ${sourceMovers.length} 位人员。`,
    };
  }
  if (sourceSlots.length < targetMovers.length) {
    return {
      pairs: [],
      sourceCount: sourceMovers.length,
      targetCount: targetMovers.length,
      blockedReason: `当前桌台仅提供 ${sourceSlots.length} 个未锁定可用席位，不足以容纳目标桌 ${targetMovers.length} 位人员。`,
    };
  }

  const moverPersonIds = new Set([
    ...sourceMovers.map(m => m.person!.personId),
    ...targetMovers.map(m => m.person!.personId),
  ]);
  let simPlan: PlanState = {
    ...plan,
    assignments: plan.assignments.filter(a => !moverPersonIds.has(a.personId)),
  };
  let simProjection = projectSeatingState(simPlan);
  const sourceName = sourceMovers[0]?.entityName ?? sourceEntityId;
  const targetName = targetMovers[0]?.entityName ?? targetEntityId;
  const pairs: { personId: string; seatId: string; reason: string }[] = [];

  for (let i = 0; i < sourceMovers.length; i++) {
    const person = sourceMovers[i].person!;
    const seat = targetSlots[i];
    const impact = previewManualAssign(simPlan, simProjection, ruleSet, person.personId, seat.seatId);
    if (impact.blockedReason) {
      return {
        pairs: [],
        sourceCount: sourceMovers.length,
        targetCount: targetMovers.length,
        blockedReason: `「${person.name}」互换至 ${targetName} 受阻：${impact.blockedReason}`,
      };
    }
    pairs.push({ personId: person.personId, seatId: seat.seatId, reason: `整桌互换：${sourceName} ⇄ ${targetName}` });
    simPlan = {
      ...simPlan,
      assignments: [...simPlan.assignments, { personId: person.personId, seatId: seat.seatId, locked: false }],
    };
    simProjection = projectSeatingState(simPlan);
  }

  for (let i = 0; i < targetMovers.length; i++) {
    const person = targetMovers[i].person!;
    const seat = sourceSlots[i];
    const impact = previewManualAssign(simPlan, simProjection, ruleSet, person.personId, seat.seatId);
    if (impact.blockedReason) {
      return {
        pairs: [],
        sourceCount: sourceMovers.length,
        targetCount: targetMovers.length,
        blockedReason: `「${person.name}」互换至 ${sourceName} 受阻：${impact.blockedReason}`,
      };
    }
    pairs.push({ personId: person.personId, seatId: seat.seatId, reason: `整桌互换：${targetName} ⇄ ${sourceName}` });
    simPlan = {
      ...simPlan,
      assignments: [...simPlan.assignments, { personId: person.personId, seatId: seat.seatId, locked: false }],
    };
    simProjection = projectSeatingState(simPlan);
  }

  return { pairs, sourceCount: sourceMovers.length, targetCount: targetMovers.length };
}
