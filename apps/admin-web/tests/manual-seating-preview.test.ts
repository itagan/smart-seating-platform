import { describe, expect, it } from 'vitest';
import { previewManualAssign, previewManualSwap } from '../src/seating/manual-seating-preview';
import { projectSeatingState } from '../src/seating/seating-projection';
import type { PlanState, RuleSetV1 } from '../src/seating/seating-types';

function makePlan(): PlanState {
  return {
    planId: 'plan-5a',
    name: '手工调整测试',
    draftId: 'draft-5a',
    draftRevision: 1,
    planRevision: 1,
    updatedAt: '2026-12-14T00:00:00Z',
    activeReleaseId: null,
    document: {
      schemaVersion: 2,
      sceneId: 'scene-5a',
      coordinateSystem: 'Y_UP_METERS',
      origin: 'NORTHWEST_FLOOR',
      room: { roomId: 'r1', name: '主厅', width: 20, depth: 20, height: 5, source: { kind: 'SYNTHETIC', detail: '5a' } },
      entities: [
        {
          templateVersionId: 'round-10',
          kind: 'ROUND_TABLE',
          name: '01号桌',
          width: 2,
          depth: 2,
          height: 0.75,
          entityId: 't-1',
          x: 5,
          z: 5,
          rotationY: 0,
          assetVersionId: null,
          locked: false,
          anchors: [
            { slot: '1', code: '1-1', x: -0.5, z: 0, seatId: 's-1', anchorId: 'a-1', locked: false },
            { slot: '2', code: '1-2', x: 0.5, z: 0, seatId: 's-2', anchorId: 'a-2', locked: false },
          ],
        },
        {
          templateVersionId: 'round-10',
          kind: 'ROUND_TABLE',
          name: '02号桌',
          width: 2,
          depth: 2,
          height: 0.75,
          entityId: 't-2',
          x: 15,
          z: 5,
          rotationY: 0,
          assetVersionId: null,
          locked: false,
          anchors: [
            { slot: '1', code: '2-1', x: -0.5, z: 0, seatId: 's-3', anchorId: 'a-3', locked: false },
          ],
        },
      ],
      features: [],
    },
    people: [
      { personId: 'p-1', externalId: 'E1', name: '张一', department: '嘉宾组', title: '代表', vipLevel: 'VIP', status: 'CONFIRMED' },
      { personId: 'p-2', externalId: 'E2', name: '李二', department: '媒体组', title: '记者', vipLevel: 'NONE', status: 'CONFIRMED' },
      { personId: 'p-3', externalId: 'E3', name: '王三', department: '媒体组', title: '记者', vipLevel: 'NONE', status: 'ABSENT' },
    ],
    assignments: [
      { personId: 'p-1', seatId: 's-1', locked: false },
      { personId: 'p-2', seatId: 's-3', locked: false },
    ],
    seatStates: [],
  };
}

describe('手工调整影响预览（5A）', () => {
  const restrictGuests: RuleSetV1 = {
    schemaVersion: 1,
    rules: [
      {
        id: 'r-domain',
        name: '嘉宾仅限01号桌',
        type: 'RESTRICT_DOMAIN',
        strength: 'HARD',
        enabled: true,
        priorityTier: 1,
        weight: 100,
        selector: { kind: 'DEPARTMENT', department: '嘉宾组' },
        params: { allowedZoneIds: [], allowedEntityIds: ['t-1'] },
      },
    ],
  };

  it('一人移至合法空席：列出原席与目标席，无阻断', () => {
    const plan = makePlan();
    const impact = previewManualAssign(plan, projectSeatingState(plan), restrictGuests, 'p-1', 's-2');
    expect(impact.blockedReason).toBeUndefined();
    expect(impact.summary).toContain('01号桌·1-1');
    expect(impact.summary).toContain('01号桌·1-2');
  });

  it('跨区硬限制：移至或互换到允许域外时阻断并指出规则', () => {
    const plan = makePlan();
    const swapImpact = previewManualSwap(plan, projectSeatingState(plan), restrictGuests, 's-1', 's-3');
    expect(swapImpact.blockedReason).toContain('嘉宾仅限01号桌');
    expect(swapImpact.hardConflicts.length).toBeGreaterThan(0);
    expect(swapImpact.moves).toHaveLength(2);
  });

  it('缺席或取消人员手工入座与自动排座保持一致阻断，不自行放开', () => {
    const plan = makePlan();
    const impact = previewManualAssign(plan, projectSeatingState(plan), { schemaVersion: 1, rules: [] }, 'p-3', 's-2');
    expect(impact.blockedReason).toContain('缺席');
  });

  it('锁定或占用席位给出明确阻断提示', () => {
    const plan: PlanState = { ...makePlan(), seatStates: [{ seatId: 's-2', locked: true, disabled: false }] };
    const lockImpact = previewManualAssign(plan, projectSeatingState(plan), { schemaVersion: 1, rules: [] }, 'p-1', 's-2');
    expect(lockImpact.blockedReason).toContain('已锁定');
    const swapLocked = previewManualSwap(plan, projectSeatingState(plan), { schemaVersion: 1, rules: [] }, 's-1', 's-2');
    expect(swapLocked.blockedReason).toContain('已锁定');
  });
});
