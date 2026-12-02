import { describe, expect, it } from 'vitest';
import { projectSeatingState } from '../src/seating/seating-projection';
import { createDefaultRuleConfig, evaluateRuleConflicts, loadPlanRules, planRuleBasedAssignments, savePlanRules } from '../src/seating/seating-rules';
import type { PlanState } from '../src/seating/seating-types';

const mockPlan: PlanState = {
  planId: 'plan-rules-1',
  name: '规则测试方案',
  draftId: 'draft-1',
  draftRevision: 1,
  planRevision: 1,
  updatedAt: '2026-12-02T00:00:00Z',
  activeReleaseId: null,
  document: {
    schemaVersion: 2,
    sceneId: 'sc-1',
    coordinateSystem: 'Y_UP_METERS',
    origin: 'NORTHWEST_FLOOR',
    room: {
      roomId: 'rm-1',
      name: '规则演示厅',
      width: 30,
      depth: 20,
      height: 5,
      source: { kind: 'SYNTHETIC', detail: 'test' },
    },
    features: [],
    entities: [
      {
        entityId: 'tbl-front',
        templateVersionId: 't1',
        kind: 'ROUND_TABLE',
        name: '01号前排桌',
        x: 8,
        z: 6,
        rotationY: 0,
        width: 2,
        depth: 2,
        height: 0.75,
        assetVersionId: null,
        locked: false,
        anchors: [
          { seatId: 's-1', anchorId: 'a-1', slot: '01', code: '01', x: -0.8, z: 0, locked: false },
          { seatId: 's-2', anchorId: 'a-2', slot: '02', code: '02', x: 0.8, z: 0, locked: false },
        ],
      },
      {
        entityId: 'tbl-back',
        templateVersionId: 't1',
        kind: 'ROUND_TABLE',
        name: '02号后排桌',
        x: 8,
        z: 14,
        rotationY: 0,
        width: 2,
        depth: 2,
        height: 0.75,
        assetVersionId: null,
        locked: false,
        anchors: [
          { seatId: 's-3', anchorId: 'a-3', slot: '01', code: '01', x: -0.8, z: 0, locked: false },
          { seatId: 's-4', anchorId: 'a-4', slot: '02', code: '02', x: 0.8, z: 0, locked: false },
        ],
      },
    ],
  },
  people: [
    { personId: 'p-1', externalId: 'E1', name: '甲', department: '市场商务', title: '专员', vipLevel: 'STANDARD', status: 'ACTIVE' },
    { personId: 'p-2', externalId: 'E2', name: '乙', department: '研发中心', title: '总监', vipLevel: 'VIP', status: 'ACTIVE' },
    { personId: 'p-3', externalId: 'E3', name: '丙', department: '市场商务', title: '经理', vipLevel: 'STANDARD', status: 'ACTIVE' },
  ],
  assignments: [],
  seatStates: [],
};

describe('seating rules engine', () => {
  it('assigns bound department to bound table first and places remaining VIPs in front tables', () => {
    const projection = projectSeatingState(mockPlan);
    const rules = {
      ...createDefaultRuleConfig(),
      tableDepartmentBindings: { 'tbl-back': '市场商务' },
      vipFrontTableCount: 1,
    };

    const plan = planRuleBasedAssignments(projection, rules, 10);
    expect(plan).toEqual([
      { personId: 'p-3', seatId: 's-3', reason: '桌台绑定「市场商务」' },
      { personId: 'p-1', seatId: 's-4', reason: '桌台绑定「市场商务」' },
      { personId: 'p-2', seatId: 's-1', reason: 'VIP 优先前排' },
    ]);
  });

  it('detects table department binding, avoidPairs, and VIP front-table conflicts', () => {
    // 测试一个前排混桌冲突 + 一个后排 VIP 冲突。
    const backVipPlan: PlanState = {
      ...mockPlan,
      people: [
        ...mockPlan.people,
        { personId: 'p-4', externalId: 'E4', name: '丁', department: '市场商务', title: 'VP', vipLevel: 'VIP', status: 'ACTIVE' },
      ],
      assignments: [
        { seatId: 's-1', personId: 'p-1', locked: false },
        { seatId: 's-2', personId: 'p-2', locked: false },
        { seatId: 's-3', personId: 'p-4', locked: false },
      ],
    };
    const projection = projectSeatingState(backVipPlan);
    const conflicts = evaluateRuleConflicts(projection, {
      ...createDefaultRuleConfig(),
      tableDepartmentBindings: { 'tbl-front': '市场商务' },
      vipFrontTableCount: 1,
      avoidPairs: [{ deptA: '市场商务', deptB: '研发中心' }],
    });

    expect(conflicts.map(item => item.message)).toEqual([
      '01号前排桌 绑定「市场商务」，当前已入座其他部门 1 人',
      '01号前排桌 同时包含避让部门「市场商务」与「研发中心」',
      '02号后排桌 位于前 1 桌之外，当前入座 VIP 1 人',
    ]);
  });

  it('persists and restores per-plan seating rules safely', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
    };
    const config = {
      tableDepartmentBindings: { 'tbl-front': '市场商务' },
      vipFrontTableCount: 3,
      clusterByDepartment: false,
      avoidPairs: [{ deptA: '市场商务', deptB: '研发中心' }],
    };

    savePlanRules('plan-1', config, storage);
    expect(loadPlanRules('plan-1', storage)).toEqual(config);

    map.set('venue-seating-rules:broken', '{invalid-json');
    expect(loadPlanRules('broken', storage)).toEqual(createDefaultRuleConfig());
  });
});
