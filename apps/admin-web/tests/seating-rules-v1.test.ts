import { describe, expect, it } from 'vitest';
import { projectSeatingState } from '../src/seating/seating-projection';
import {
  countSelectorMatches,
  estimateTrialConflictDelta,
  evaluateRuleHits,
  evaluateRuleSetConflicts,
  findRuleStaleReferences,
  migrateLegacyRulesToV1,
  parseRuleSetV1Json,
  planRuleSetAssignments,
  rebaseRuleSetToDocument,
  RULE_SCENARIO_PRESETS,
  summarizeRulePlain,
  toLegacyRuleConfig,
} from '../src/seating/seating-rules';
import type { PlanState, RuleSetV1 } from '../src/seating/seating-types';

function makePlanState(): PlanState {
  return {
    planId: 'plan-rules-v1',
    name: '规则平台测试方案',
    draftId: 'draft-1',
    draftRevision: 1,
    planRevision: 1,
    updatedAt: '2026-12-02T00:00:00Z',
    activeReleaseId: null,
    document: {
      schemaVersion: 2,
      sceneId: 'scene-1',
      coordinateSystem: 'Y_UP_METERS',
      origin: 'NORTHWEST_FLOOR',
      room: {
        roomId: 'room-1',
        name: '主会场',
        width: 24,
        depth: 18,
        height: 5,
        source: { kind: 'SYNTHETIC', detail: 'test' },
      },
      entities: [
        {
          templateVersionId: 'round-10',
          kind: 'ROUND_TABLE',
          name: 'T1',
          width: 2,
          depth: 2,
          height: 0.75,
          entityId: 'table-1',
          x: 6,
          z: 4,
          rotationY: 0,
          assetVersionId: null,
          locked: false,
          anchors: [
            { slot: '1', code: 'A1', x: -0.5, z: -0.5, seatId: 's-1', anchorId: 'a-1', locked: false },
            { slot: '2', code: 'A2', x: 0.5, z: -0.5, seatId: 's-2', anchorId: 'a-2', locked: false },
          ],
        },
        {
          templateVersionId: 'round-10',
          kind: 'ROUND_TABLE',
          name: 'T2',
          width: 2,
          depth: 2,
          height: 0.75,
          entityId: 'table-2',
          x: 16,
          z: 10,
          rotationY: 0,
          assetVersionId: null,
          locked: false,
          anchors: [
            { slot: '1', code: 'B1', x: -0.5, z: -0.5, seatId: 's-3', anchorId: 'a-3', locked: false },
            { slot: '2', code: 'B2', x: 0.5, z: -0.5, seatId: 's-4', anchorId: 'a-4', locked: false },
          ],
        },
      ],
      features: [
        {
          featureId: 'zone-vip',
          kind: 'ZONE',
          name: '前排区',
          x: 6,
          z: 4,
          width: 6,
          depth: 5,
          source: { kind: 'SYNTHETIC', detail: 'test' },
          channelThreshold: null,
        },
      ],
    },
    people: [
      { personId: 'p-1', externalId: 'E1', name: '张总', department: '市场部', title: 'VP', vipLevel: 'VIP', status: 'CONFIRMED' },
      { personId: 'p-2', externalId: 'E2', name: '李明', department: '研发部', title: '工程师', vipLevel: 'NONE', status: 'CONFIRMED' },
      { personId: 'p-3', externalId: 'E3', name: '王芳', department: '财务部', title: '总监', vipLevel: 'NONE', status: 'CONFIRMED' },
    ],
    assignments: [],
    seatStates: [],
  };
}

describe('RuleSetV1 DSL 引擎与诊断', () => {
  it('支持旧版 SeatingRuleConfig 与 RuleSetV1 双向无损转换', () => {
    const legacy = {
      tableDepartmentBindings: { 'table-1': '市场部' },
      vipFrontTableCount: 1,
      clusterByDepartment: true,
      avoidPairs: [{ deptA: '研发部', deptB: '财务部' }],
    };
    const v1 = migrateLegacyRulesToV1(legacy);
    expect(v1.schemaVersion).toBe(1);
    expect(v1.rules.length).toBe(4);
    expect(toLegacyRuleConfig(v1)).toEqual(legacy);
  });

  it('能够计算分区限定、固定席与 VIP 前排的实时命中范围', () => {
    const plan = makePlanState();
    const projection = projectSeatingState(plan);
    const ruleSet: RuleSetV1 = {
      schemaVersion: 1,
      rules: [
        {
          id: 'r-fixed',
          name: '张总固定席',
          enabled: true,
          strength: 'HARD',
          priorityTier: 1,
          weight: 100,
          type: 'FIXED_SEAT',
          params: { personId: 'p-1', seatId: 's-1' },
        },
        {
          id: 'r-zone',
          name: '研发部限前排区',
          enabled: true,
          strength: 'HARD',
          priorityTier: 1,
          weight: 100,
          type: 'RESTRICT_DOMAIN',
          selector: { kind: 'DEPARTMENT', department: '研发部' },
          params: { allowedZoneIds: ['zone-vip'], allowedEntityIds: [] },
        },
      ],
    };
    const hits = evaluateRuleHits(projection, ruleSet, plan.document);
    expect(hits['r-fixed'].matchedSeatIds).toEqual(['s-1']);
    expect(hits['r-zone'].matchedPersonIds).toEqual(['p-2']);
    expect(hits['r-zone'].matchedEntityIds).toEqual(['table-1']);
    expect(hits['r-zone'].matchedZoneIds).toEqual(['zone-vip']);
  });

  it('能够识别固定席重复、避让冲突与限定域容量缺口', () => {
    const plan: PlanState = {
      ...makePlanState(),
      assignments: [
        { seatId: 's-3', personId: 'p-2', locked: false },
        { seatId: 's-4', personId: 'p-3', locked: false },
      ],
    };
    const projection = projectSeatingState(plan);
    const ruleSet: RuleSetV1 = {
      schemaVersion: 1,
      rules: [
        {
          id: 'r-fix-1',
          name: '固定1',
          enabled: true,
          strength: 'HARD',
          priorityTier: 1,
          weight: 100,
          type: 'FIXED_SEAT',
          params: { personId: 'p-1', seatId: 's-1' },
        },
        {
          id: 'r-fix-2',
          name: '固定2',
          enabled: true,
          strength: 'HARD',
          priorityTier: 1,
          weight: 100,
          type: 'FIXED_SEAT',
          params: { personId: 'p-2', seatId: 's-1' },
        },
        {
          id: 'r-avoid',
          name: '研发与财务避让',
          enabled: true,
          strength: 'HARD',
          priorityTier: 1,
          weight: 100,
          type: 'AVOID_PAIRS',
          params: { deptA: '研发部', deptB: '财务部' },
        },
      ],
    };
    const issues = evaluateRuleSetConflicts(projection, ruleSet, plan.document);
    expect(issues.some(i => i.ruleId === 'fixed-seat-duplicate')).toBe(true);
    expect(issues.some(i => i.ruleId === 'r-avoid' && i.entityId === 'table-2')).toBe(true);
  });

  it('限定域无可用席时，普通补排仍须保留未排', () => {
    const plan = makePlanState();
    const projection = projectSeatingState({...plan, seatStates: ['s-1', 's-2'].map(seatId =>
      ({ seatId, locked: false, disabled: true }))});
    const rules: RuleSetV1 = {schemaVersion: 1, rules: [{id: 'domain', name: '仅一桌',
      enabled: true, strength: 'HARD', priorityTier: 1, weight: 100, type: 'RESTRICT_DOMAIN',
      selector: {kind: 'PERSON', personId: 'p-1'}, params: {allowedEntityIds: ['table-1'], allowedZoneIds: []}}]};
    expect(planRuleSetAssignments(projection, rules, plan.document).some(pair => pair.personId === 'p-1')).toBe(false);
  });

  it('按固定席 -> 限定域 -> VIP前排 -> 避让顺序执行 RuleSetV1 试排', () => {
    const plan = makePlanState();
    const projection = projectSeatingState(plan);
    const ruleSet: RuleSetV1 = {
      schemaVersion: 1,
      rules: [
        {
          id: 'r-fixed',
          name: '张总固定席',
          enabled: true,
          strength: 'HARD',
          priorityTier: 1,
          weight: 100,
          type: 'FIXED_SEAT',
          params: { personId: 'p-1', seatId: 's-2' },
        },
        {
          id: 'r-avoid',
          name: '研发与市场避让',
          enabled: true,
          strength: 'HARD',
          priorityTier: 1,
          weight: 100,
          type: 'AVOID_PAIRS',
          params: { deptA: '研发部', deptB: '市场部' },
        },
      ],
    };
    const assignments = planRuleSetAssignments(projection, ruleSet, plan.document, 10);
    const p1 = assignments.find(a => a.personId === 'p-1');
    const p2 = assignments.find(a => a.personId === 'p-2');
    expect(p1?.seatId).toBe('s-2');
    // p-2（研发部）因避让市场部（table-1），应被排入 table-2（s-3 或 s-4）
    expect(['s-3', 's-4']).toContain(p2?.seatId);
  });

  it('能够安全解析合法 RuleSetV1 JSON 并拒绝非法规则类型或版本', () => {
    const valid = parseRuleSetV1Json(JSON.stringify({
      schemaVersion: 1,
      rules: [
        {
          id: 'r1',
          name: 'VIP 前排',
          enabled: true,
          strength: 'SOFT',
          priorityTier: 1,
          weight: 100,
          type: 'VIP_FRONT_TABLES',
          params: { frontTableCount: 2 },
        },
      ],
    }));
    expect(valid.rules.length).toBe(1);
    expect(() => parseRuleSetV1Json('{"schemaVersion":2,"rules":[]}')).toThrow(/schemaVersion=1/);
    expect(() => parseRuleSetV1Json('{"schemaVersion":1,"rules":[{"id":"x","name":"bad","strength":"HARD","type":"UNKNOWN"}]}')).toThrow(/不受支持/);
  });

  it('支持 MATCH 复合条件选择器、场景预设与 clearUnlocked 全量重排', () => {
    const plan: PlanState = {
      ...makePlanState(),
      assignments: [
        { seatId: 's-1', personId: 'p-1', locked: true },
        { seatId: 's-3', personId: 'p-2', locked: false },
      ],
      seatStates: [{ seatId: 's-1', locked: true, disabled: false }],
    };
    const projection = projectSeatingState(plan);
    const matchCount = countSelectorMatches(plan.people, {
      kind: 'MATCH',
      matchMode: 'ALL',
      conditions: [
        { field: 'department', op: 'CONTAINS', value: '研发' },
        { field: 'title', op: 'EQUALS', value: '工程师' },
      ],
    });
    expect(matchCount).toBe(1);

    const preset = RULE_SCENARIO_PRESETS[0].build(['市场部', '研发部'], ['zone-vip']);
    expect(preset.schemaVersion).toBe(1);
    expect(preset.rules.length).toBeGreaterThanOrEqual(2);

    // clearUnlocked=true 时应跳过已锁定的 p-1/s-1，重排未锁定的 p-2 与未排的 p-3
    const reassigned = planRuleSetAssignments(projection, preset, plan.document, 10, true);
    expect(reassigned.some(a => a.personId === 'p-1')).toBe(false);
    expect(reassigned.some(a => a.personId === 'p-2')).toBe(true);
    expect(reassigned.some(a => a.personId === 'p-3')).toBe(true);

    const summary = summarizeRulePlain(preset.rules[0], projection, plan.document);
    expect(summary).toContain('前排区');

    const delta = estimateTrialConflictDelta(projection, preset, plan.document, reassigned, true);
    expect(delta.beforeConflicts).toBeGreaterThanOrEqual(0);
    expect(delta.afterConflicts).toBeGreaterThanOrEqual(0);
  });

  it('在同步新版会场草稿时能够检出并自动裁剪失效的席位/桌台/分区引用', () => {
    const plan = makePlanState();
    const ruleSet: RuleSetV1 = {
      schemaVersion: 1,
      rules: [
        {
          id: 'r-fixed-stale',
          name: '已删席位固定',
          enabled: true,
          strength: 'HARD',
          priorityTier: 1,
          weight: 100,
          type: 'FIXED_SEAT',
          params: { personId: 'p-1', seatId: 's-removed' },
        },
        {
          id: 'r-domain-mixed',
          name: '混合区域限定',
          enabled: true,
          strength: 'HARD',
          priorityTier: 1,
          weight: 100,
          type: 'RESTRICT_DOMAIN',
          selector: { kind: 'DEPARTMENT', department: '市场部' },
          params: {
            allowedZoneIds: ['zone-vip', 'zone-removed'],
            allowedEntityIds: ['table-1', 'table-removed'],
          },
        },
        {
          id: 'r-avoid-keep',
          name: '避让规则应保留',
          enabled: true,
          strength: 'HARD',
          priorityTier: 1,
          weight: 100,
          type: 'AVOID_PAIRS',
          params: { deptA: '市场部', deptB: '研发部' },
        },
      ],
    };

    const fixedReasons = findRuleStaleReferences(ruleSet.rules[0], plan.document, plan.people);
    expect(fixedReasons).toContain('目标固定席位已从会场移除');

    const domainReasons = findRuleStaleReferences(ruleSet.rules[1], plan.document, plan.people);
    expect(domainReasons).toContain('部分限定分区已移除');
    expect(domainReasons).toContain('部分限定桌台已移除');

    const rebased = rebaseRuleSetToDocument(ruleSet, plan.document, plan.people);
    expect(rebased.prunedCount).toBe(2);
    expect(rebased.prunedRuleNames).toEqual(['已删席位固定', '混合区域限定']);
    expect(rebased.ruleSet.rules[0].type === 'FIXED_SEAT' && rebased.ruleSet.rules[0].params.seatId).toBe('');
    expect(rebased.ruleSet.rules[1].type === 'RESTRICT_DOMAIN' && rebased.ruleSet.rules[1].params.allowedZoneIds).toEqual(['zone-vip']);
    expect(rebased.ruleSet.rules[1].type === 'RESTRICT_DOMAIN' && rebased.ruleSet.rules[1].params.allowedEntityIds).toEqual(['table-1']);
    expect(rebased.ruleSet.rules[2].type).toBe('AVOID_PAIRS');
    expect(findRuleStaleReferences(rebased.ruleSet.rules[1], plan.document, plan.people)).toEqual([]);
  });
});

it('缺席和取消的人员不进入固定席或普通补排，重排也遵守同一资格', () => {
  const plan = makePlanState();
  const projection = projectSeatingState({...plan,people:plan.people.map((person,index) => ({
    ...person,status:[' absent ','CANCELLED','CONFIRMED'][index],
  })),assignments:[{seatId:'s-2',personId:'p-2',locked:false}]});
  const rules: RuleSetV1 = {schemaVersion:1,rules:[{
    id:'host',name:'主持人',type:'FIXED_SEAT',strength:'HARD',enabled:true,priorityTier:1,weight:1,
    params:{personId:'p-1',seatId:'s-1'},
  }]};
  for (const clear of [false,true]) {
    expect(planRuleSetAssignments(projection,rules,plan.document,100,clear).map(pair => pair.personId)).toEqual(['p-3']);
  }
});
