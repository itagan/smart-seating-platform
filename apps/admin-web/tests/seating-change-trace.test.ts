import { describe, expect, it } from 'vitest';
import { diffPlanChanges } from '../src/seating/seating-change-trace';
import { findSeatingTargets } from '../src/seating/seat-lookup';
import { projectSeatingState } from '../src/seating/seating-projection';
import type { PlanState } from '../src/seating/seating-types';

function makePlan(): PlanState {
  return {
    planId: 'plan-5b',
    name: '变更追溯测试',
    draftId: 'draft-5b',
    draftRevision: 1,
    planRevision: 1,
    updatedAt: '2026-12-14T00:00:00Z',
    activeReleaseId: null,
    document: {
      schemaVersion: 2,
      sceneId: 'scene-5b',
      coordinateSystem: 'Y_UP_METERS',
      origin: 'NORTHWEST_FLOOR',
      room: { roomId: 'r1', name: '主厅', width: 20, depth: 20, height: 5, source: { kind: 'SYNTHETIC', detail: '5b' } },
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
            { slot: '3', code: '1-3', x: 0, z: 0.5, seatId: 's-3', anchorId: 'a-3', locked: false },
          ],
        },
      ],
      features: [],
    },
    people: [
      { personId: 'p-1', externalId: 'A01', name: '王伟', department: '研发', title: '代表', vipLevel: 'NONE', status: 'CONFIRMED' },
      { personId: 'p-2', externalId: 'A02', name: '王伟', department: '市场', title: '代表', vipLevel: 'NONE', status: 'CONFIRMED' },
      { personId: 'p-3', externalId: 'A03', name: '赵敏', department: '产品', title: '代表', vipLevel: 'NONE', status: 'CONFIRMED' },
    ],
    assignments: [
      { personId: 'p-1', seatId: 's-1', locked: false },
      { personId: 'p-2', seatId: 's-2', locked: false },
    ],
    seatStates: [],
  };
}

describe('变更追溯与同名/改编号检索（5B）', () => {
  it('准确区分新增、换座、退回未排，同名与改编号按稳定 personId 对照', () => {
    const base = makePlan();
    // p-1 换座到 s-3，p-2 退回未排，p-3 新增到 s-2，且 p-1 改编号为 A01-NEW
    const next: PlanState = {
      ...base,
      people: base.people.map(p => (p.personId === 'p-1' ? { ...p, externalId: 'A01-NEW' } : p)),
      assignments: [
        { personId: 'p-1', seatId: 's-3', locked: false },
        { personId: 'p-3', seatId: 's-2', locked: false },
      ],
    };
    const projection = projectSeatingState(next);
    const trace = diffPlanChanges(base.assignments, projection, next.people, []);
    expect(trace.added.map(i => i.person.personId)).toEqual(['p-3']);
    expect(trace.moved.map(i => [i.person.personId, i.fromSeatId, i.toSeat.seatId])).toEqual([['p-1', 's-1', 's-3']]);
    expect(trace.returned.map(i => [i.person.personId, i.fromSeatId])).toEqual([['p-2', 's-2']]);
    expect(trace.hasSeatChanges).toBe(true);

    // 撤销恢复到基线分配后变更为零
    const reverted = diffPlanChanges(base.assignments, projectSeatingState(base), base.people, []);
    expect(reverted.hasSeatChanges).toBe(false);
  });

  it('findSeatingTargets 支持按编号区分同名已排人员并定位到稳定 seatId', () => {
    const plan = makePlan();
    const seats = projectSeatingState(plan).seats;
    const byName = findSeatingTargets(seats, '王伟');
    expect(byName.map(s => s.seatId)).toEqual(['s-1', 's-2']);
    const byExt = findSeatingTargets(seats, 'A02');
    expect(byExt.map(s => s.seatId)).toEqual(['s-2']);
  });
});
