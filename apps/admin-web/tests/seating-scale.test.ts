import {inspectPreview, previewRoster, previewZone} from '../src/seating/event-template-preview';
import { describe, expect, it } from 'vitest';
import {
  projectSeatingState,
  summarizeDepartmentProgress,
  summarizeTableSeats,
} from '../src/seating/seating-projection';
import {
  createDefaultRuleConfig,
  createDefaultRuleSetV1,
  evaluateRuleConflicts,
  evaluateRuleHits,
  evaluateRuleSetConflicts,
  planRuleBasedAssignments,
  planRuleSetAssignments,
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

  it('evaluates RuleSetV1 hits, conflicts, and 1000-person batch plan on 5,000 seats within bounded time', () => {
    const plan = buildLargePlan(500, 10);
    const projection = projectSeatingState(plan);
    const ruleSet = {
      ...createDefaultRuleSetV1(),
      rules: [
        ...createDefaultRuleSetV1().rules,
        {
          id: 'scale-domain',
          name: '研发高管限前桌',
          enabled: true,
          strength: 'HARD' as const,
          priorityTier: 1,
          weight: 100,
          type: 'RESTRICT_DOMAIN' as const,
          selector: {
            kind: 'MATCH' as const,
            matchMode: 'ALL' as const,
            conditions: [
              { field: 'department' as const, op: 'EQUALS' as const, value: '研发中心' },
              { field: 'vipLevel' as const, op: 'EQUALS' as const, value: 'VIP' },
            ],
          },
          params: { allowedZoneIds: [], allowedEntityIds: ['tbl-1', 'tbl-2', 'tbl-3'] },
        },
      ],
    };
    const start = performance.now();
    const hits = evaluateRuleHits(projection, ruleSet, plan.document);
    const issues = evaluateRuleSetConflicts(projection, ruleSet, plan.document);
    const planned = planRuleSetAssignments(projection, ruleSet, plan.document, 1000);
    const elapsedMs = performance.now() - start;

    expect(hits['scale-domain'].matchedEntityIds.length).toBe(3);
    expect(issues.length).toBeGreaterThanOrEqual(0);
    expect(planned.length).toBe(1000);
    expect(elapsedMs).toBeLessThan(1500);
  });
});

it('300 席分区会议在空方案中定位越区固定席，修复后重新检查', () => {
  const base = buildLargePlan(30, 10);
  const [front, , back] = base.document.entities;
  const zone = previewZone('zone-speakers','发言区',front,front);
  const plan = {...base, assignments:[], seatStates:[], document:{...base.document,features:[zone]}};
  const personId = plan.people[0].personId;
  const scope = {id:'scope',name:'发言区限定',type:'RESTRICT_DOMAIN' as const,enabled:true,strength:'HARD' as const,
    priorityTier:1 as const,weight:1,selector:{kind:'PERSON' as const,personId},params:{allowedZoneIds:[zone.featureId],allowedEntityIds:[]}};
  const fixed = {id:'fixed',name:'发言席',type:'FIXED_SEAT' as const,enabled:true,strength:'HARD' as const,
    priorityTier:1 as const,weight:1,params:{personId,seatId:back.anchors[0].seatId}};
  const before = inspectPreview(plan,{schemaVersion:1,rules:[scope,fixed]});
  expect(before.issues.some(issue => issue.message.includes('「发言席」落在「发言区限定」允许范围外'))).toBe(true);
  const repaired = {...fixed,params:{personId,seatId:front.anchors[0].seatId}};
  expect(inspectPreview(plan,{schemaVersion:1,rules:[scope,repaired]}).issues).toEqual([]);
});

it('粘贴名单以编号稳定标识人员并定位重号行', () => {
  const ids = new Map<string,string>();
  const initial = previewRoster('a\t甲\nb\t乙',ids);
  const next = previewRoster('b\t乙\na\t甲改名\na\t丙',ids);
  expect(next.people[1].personId).toBe(initial.people[0].personId);
  expect(next.errors).toEqual(['第 3 行人员编号重复']);
});
