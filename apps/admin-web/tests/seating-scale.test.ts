import { describe, expect, it } from 'vitest';
import {
  projectSeatingState,
  summarizeDepartmentProgress,
  summarizeTableSeats,
} from '../src/seating/seating-projection';
import {
  createDefaultRuleConfig,
  evaluateRuleConflicts,
  planRuleBasedAssignments,
} from '../src/seating/seating-rules';
import type { PlanState } from '../src/seating/seating-types';

function buildLargePlan(tableCount = 500, seatsPerTable = 10): PlanState {
  const departments = ['市场商务', '研发中心', '产品运营', '战略合作', '职能支持'];
  const entities: PlanState['document']['entities'][number][] = [];
  const people: PlanState['people'][number][] = [];
  const assignments: PlanState['assignments'][number][] = [];

  for (let t = 0; t < tableCount; t += 1) {
    const col = t % 25;
    const row = Math.floor(t / 25);
    const entityId = `tbl-${t + 1}`;
    const anchors = [];
    for (let s = 0; s < seatsPerTable; s += 1) {
      const seatId = `seat-${t + 1}-${s + 1}`;
      const angle = (s / seatsPerTable) * Math.PI * 2;
      anchors.push({
        seatId,
        anchorId: `anc-${t + 1}-${s + 1}`,
        slot: String(s + 1).padStart(2, '0'),
        code: String(s + 1).padStart(2, '0'),
        x: Math.cos(angle) * 0.9,
        z: Math.sin(angle) * 0.9,
        locked: false,
      });

      const idx = t * seatsPerTable + s;
      const personId = `p-${idx + 1}`;
      people.push({
        personId,
        externalId: `EMP-${idx + 1}`,
        name: `成员${idx + 1}`,
        department: departments[idx % departments.length],
        title: idx % 20 === 0 ? 'VP' : '成员',
        vipLevel: idx % 20 === 0 ? 'VIP' : 'STANDARD',
        status: 'ACTIVE',
      });
      // 前 60% 席位预排入座，保留 40% 空席供规则试排。
      if (s < 6) {
        assignments.push({ seatId, personId, locked: false });
      }
    }
    entities.push({
      entityId,
      templateVersionId: 'tpl-round-10',
      kind: 'ROUND_TABLE',
      name: `${String(t + 1).padStart(3, '0')}号桌`,
      x: 6 + col * 5,
      z: 6 + row * 5,
      rotationY: 0,
      width: 2.2,
      depth: 2.2,
      height: 0.75,
      assetVersionId: null,
      locked: false,
      anchors,
    });
  }

  return {
    planId: 'plan-scale-5000',
    name: '五千席压测方案',
    draftId: 'draft-scale-5000',
    draftRevision: 1,
    planRevision: 1,
    updatedAt: '2026-12-02T00:00:00Z',
    activeReleaseId: null,
    document: {
      schemaVersion: 2,
      sceneId: 'scene-scale-5000',
      coordinateSystem: 'Y_UP_METERS',
      origin: 'NORTHWEST_FLOOR',
      room: {
        roomId: 'room-scale-5000',
        name: '万人合成主会场',
        width: 140,
        depth: 120,
        height: 8,
        source: { kind: 'SYNTHETIC', detail: 'scale-test' },
      },
      features: [],
      entities,
    },
    people,
    assignments,
    seatStates: [],
  };
}

describe('seating 5000-seat scale baseline', () => {
  it('projects 5,000 seats, summarizes departments, and runs rules within bounded time', () => {
    const plan = buildLargePlan(500, 10);
    const start = performance.now();

    const projection = projectSeatingState(plan);
    const progress = summarizeDepartmentProgress(plan.people, projection);
    const tableSummary = summarizeTableSeats(projection, 'tbl-1');
    const rules = {
      ...createDefaultRuleConfig(),
      tableDepartmentBindings: { 'tbl-1': '市场商务' },
      avoidPairs: [{ deptA: '市场商务', deptB: '研发中心' }],
    };
    const conflicts = evaluateRuleConflicts(projection, rules);
    const planned = planRuleBasedAssignments(projection, rules, 200);

    const elapsedMs = performance.now() - start;

    expect(projection.counts.totalSeats).toBe(5000);
    expect(projection.counts.assignedSeats).toBe(3000);
    expect(projection.counts.availableSeats).toBe(2000);
    expect(progress.length).toBe(5);
    expect(tableSummary?.assignedUnlocked).toBe(6);
    expect(conflicts.length).toBeGreaterThan(0);
    expect(planned.length).toBe(200);
    expect(elapsedMs).toBeLessThan(2000);
  });
});
