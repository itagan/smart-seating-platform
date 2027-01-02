import { describe, expect, it } from 'vitest';
import { projectSeatingState } from '../src/seating/seating-projection';
import { planTableSwap, planTableTransfer } from '../src/seating/seating-table-transfer';
import type { PlanState, RuleSetV1 } from '../src/seating/seating-types';

function makePlan(): PlanState {
  return {
    planId: 'plan-1',
    name: '测试方案',
    draftId: 'draft-1',
    draftRevision: 1,
    planRevision: 1,
    updatedAt: '2026-12-16T00:00:00Z',
    activeReleaseId: null,
    document: {
      schemaVersion: 2,
      sceneId: 'scene-1',
      coordinateSystem: 'Y_UP_METERS',
      origin: 'NORTHWEST_FLOOR',
      room: { roomId: 'r1', name: '主厅', width: 20, depth: 12, height: 4, source: { kind: 'SYNTHETIC', detail: 'test' } },
      features: [],
      entities: [
        {
          entityId: 't1', templateVersionId: 'p1', kind: 'ROUND_TABLE', name: '01号圆桌',
          x: 4, z: 5, rotationY: 0, width: 1.8, depth: 1.8, height: 0.75, assetVersionId: null, locked: false,
          anchors: [
            { seatId: 's1', anchorId: 'a1', slot: '1', code: 'A01', x: 0, z: 1, locked: false },
            { seatId: 's2', anchorId: 'a2', slot: '2', code: 'A02', x: 1, z: 0, locked: false },
          ],
        },
        {
          entityId: 't2', templateVersionId: 'p1', kind: 'ROUND_TABLE', name: '02号圆桌',
          x: 10, z: 5, rotationY: 0, width: 1.8, depth: 1.8, height: 0.75, assetVersionId: null, locked: false,
          anchors: [
            { seatId: 's3', anchorId: 'a3', slot: '1', code: 'B01', x: 0, z: 1, locked: false },
            { seatId: 's4', anchorId: 'a4', slot: '2', code: 'B02', x: 1, z: 0, locked: false },
          ],
        },
      ],
    },
    people: [
      { personId: 'p1', externalId: 'E01', name: '张三', department: '研发', title: '工程师', vipLevel: 'NONE', status: 'CONFIRMED' },
      { personId: 'p2', externalId: 'E02', name: '李四', department: '市场', title: '经理', vipLevel: 'NONE', status: 'CONFIRMED' },
    ],
    assignments: [
      { seatId: 's1', personId: 'p1', locked: false },
      { seatId: 's2', personId: 'p2', locked: false },
    ],
    seatStates: [],
  };
}

describe('seating-table-transfer', () => {
  it('能将整桌未锁定人员打包迁移到空余席位充足的目标桌台', () => {
    const plan = makePlan();
    const projection = projectSeatingState(plan);
    const rules: RuleSetV1 = { schemaVersion: 1, rules: [] };
    const result = planTableTransfer(plan, projection, rules, 't1', 't2');
    expect(result.blockedReason).toBeUndefined();
    expect(result.pairs.map(p => [p.personId, p.seatId])).toEqual([['p1', 's3'], ['p2', 's4']]);
  });

  it('目标桌台违反硬避让规则时阻断迁移并给出清晰原因', () => {
    const plan = makePlan();
    const projection = projectSeatingState(plan);
    const rules: RuleSetV1 = {
      schemaVersion: 1,
      rules: [{
        id: 'avoid-1', name: '研发市场避让', type: 'AVOID_PAIRS', strength: 'HARD', enabled: true,
        priorityTier: 1, weight: 100, params: { deptA: '研发', deptB: '市场' },
      }],
    };
    const result = planTableTransfer(plan, projection, rules, 't1', 't2');
    expect(result.pairs).toEqual([]);
    expect(result.blockedReason).toContain('02号圆桌');
  });

  it('能原子互换两张已排桌台的未锁定人员', () => {
    const base = makePlan();
    const plan: PlanState = {
      ...base,
      people: [
        ...base.people,
        { personId: 'p3', externalId: 'E03', name: '王五', department: '财务', title: '主管', vipLevel: 'NONE', status: 'CONFIRMED' },
      ],
      assignments: [
        ...base.assignments,
        { seatId: 's3', personId: 'p3', locked: false },
      ],
    };
    const projection = projectSeatingState(plan);
    const swap = planTableSwap(plan, projection, { schemaVersion: 1, rules: [] }, 't1', 't2');
    expect(swap.blockedReason).toBeUndefined();
    expect(swap.sourceCount).toBe(2);
    expect(swap.targetCount).toBe(1);
    expect(swap.pairs.map(p => [p.personId, p.seatId])).toEqual([
      ['p1', 's3'],
      ['p2', 's4'],
      ['p3', 's1'],
    ]);
  });

  it('整桌互换时若目标桌受硬规则限制则阻断并说明原因', () => {
    const base = makePlan();
    const plan: PlanState = {
      ...base,
      people: [
        ...base.people,
        { personId: 'p3', externalId: 'E03', name: '王五', department: '财务', title: '主管', vipLevel: 'NONE', status: 'CONFIRMED' },
      ],
      assignments: [
        ...base.assignments,
        { seatId: 's3', personId: 'p3', locked: false },
      ],
    };
    const projection = projectSeatingState(plan);
    const rules: RuleSetV1 = {
      schemaVersion: 1,
      rules: [{
        id: 'restrict-p1', name: '张三固定桌1', type: 'RESTRICT_DOMAIN', strength: 'HARD', enabled: true,
        priorityTier: 1, weight: 100,
        selector: { kind: 'PERSON', personId: 'p1' },
        params: { allowedZoneIds: [], allowedEntityIds: ['t1'] },
      }],
    };
    const swap = planTableSwap(plan, projection, rules, 't1', 't2');
    expect(swap.pairs).toEqual([]);
    expect(swap.blockedReason).toContain('张三');
  });
});
