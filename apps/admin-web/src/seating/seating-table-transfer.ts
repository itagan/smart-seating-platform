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
