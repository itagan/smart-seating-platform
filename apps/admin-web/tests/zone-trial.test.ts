import { describe, expect, it } from 'vitest';
import { planRuleTrial } from '../src/seating/rule-candidate';
import { projectSeatingState } from '../src/seating/seating-projection';
import type { PlanState } from '../src/seating/seating-types';

describe('zone-scoped partial rule trial', () => {
  it('仅重排 clearEntityIds 指定桌台内的未锁定人员，其余桌台占位保持不动', () => {
    const plan: PlanState = {
      planId: 'p-zone',
      name: '局部重排测试',
      draftId: 'd-1',
      draftRevision: 1,
      planRevision: 1,
      updatedAt: '2027-01-02T00:00:00Z',
      activeReleaseId: null,
      document: {
        schemaVersion: 2,
        sceneId: 's-1',
        coordinateSystem: 'Y_UP_METERS',
        origin: 'NORTHWEST_FLOOR',
        room: { roomId: 'r-1', name: '大厅', width: 20, depth: 12, height: 6, source: { kind: 'SYNTHETIC', detail: '测试' } },
        features: [],
        entities: [
          {
            entityId: 't1', templateVersionId: 'round-v1', kind: 'ROUND_TABLE', name: '1桌',
            x: 5, z: 5, rotationY: 0, width: 1.8, depth: 1.8, height: 0.75, assetVersionId: null, locked: false,
            anchors: [
              { seatId: 's1', anchorId: 'a1', slot: '1', code: 'A1', x: 0, z: 1.2, locked: false },
              { seatId: 's2', anchorId: 'a2', slot: '2', code: 'A2', x: 1.2, z: 0, locked: false },
            ],
          },
          {
            entityId: 't2', templateVersionId: 'round-v1', kind: 'ROUND_TABLE', name: '2桌',
            x: 12, z: 5, rotationY: 0, width: 1.8, depth: 1.8, height: 0.75, assetVersionId: null, locked: false,
            anchors: [
              { seatId: 's3', anchorId: 'a3', slot: '1', code: 'B1', x: 0, z: 1.2, locked: false },
            ],
          },
        ],
      },
      people: [
        { personId: 'p1', externalId: 'E1', name: '甲', department: '研发', title: '', vipLevel: 'STANDARD', status: 'CONFIRMED' },
        { personId: 'p2', externalId: 'E2', name: '乙', department: '市场', title: '', vipLevel: 'STANDARD', status: 'CONFIRMED' },
      ],
      assignments: [
        { seatId: 's1', personId: 'p1', locked: false },
        { seatId: 's3', personId: 'p2', locked: false },
      ],
      seatStates: [],
    };
    const proj = projectSeatingState(plan);
    const trial = planRuleTrial(
      proj,
      { schemaVersion: 1, rules: [] },
      plan.document,
      { clearUnlocked: false, clearEntityIds: new Set(['t1']) },
    );
    expect(trial.timedOut).toBe(false);
    expect(trial.clearedPersonIds).toEqual(['p1']);
    expect(trial.pairs.map(p => p.personId)).toEqual(['p1']);
    expect(trial.pairs.some(p => p.seatId === 's3')).toBe(false);
  });
});
