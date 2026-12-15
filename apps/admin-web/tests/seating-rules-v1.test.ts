import { ruleOverlaps } from "../src/seating/rule-overlap";
import { domainCapacity } from "../src/seating/rule-capacity";
import { planRuleTrial } from '../src/seating/rule-candidate';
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
import type { PlanState, RuleSetV1, SeatingRule } from '../src/seating/seating-types';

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

describe('可用席位竞争与试排说明', () => {
  const base = {enabled:true, strength:'HARD', priorityTier:1, weight:100} as const;
  function restrict(personId:string, ...allowedEntityIds:string[]):SeatingRule {
    return {...base, id:personId, name:'限区-' + personId, type:'RESTRICT_DOMAIN',
      selector:{kind:'PERSON',personId}, params:{allowedEntityIds,allowedZoneIds:[]}};
  }

  function trial(plan:PlanState, rules:SeatingRule[], options = {}) {
    return planRuleTrial(projectSeatingState(plan), {schemaVersion:1,rules}, plan.document, options);
  }

  const plan = makePlanState();
  const two = {...plan, people:plan.people.slice(0,2)};
  const disabled = (seatId:string) => ({seatId,locked:false,disabled:true});

  it('普通人员的唯一可用席优先于 VIP 软偏好，无法满足的偏好可追溯', () => {
    const result = trial({...two,seatStates:['s-2','s-4'].map(disabled)}, [
      {...base,id:'vip',name:'礼宾前排',strength:'SOFT',type:'VIP_FRONT_TABLES',params:{frontTableCount:1}},
      restrict('p-2','table-1'),
    ]);
    expect(result.pairs.map(p => [p.personId,p.seatId])).toEqual([['p-2','s-1'],['p-1','s-3']]);
    expect(result.relaxed).toMatchObject([{person:{personId:'p-1'},ruleId:'vip'}]);
  });

  it('三人各有两个候选席，沿交替路径把第一人从 A 移至 B 后能排满', () => {
    const [a,b] = plan.document.entities;
    const document = {...plan.document,entities:[a,b,{...b,entityId:'table-3',name:'T3',z:15,
      anchors:[{...b.anchors[0],seatId:'s-5',anchorId:'a-5',code:'C1'}]}]};
    const result = trial({...plan,document,seatStates:['s-2','s-4'].map(disabled)},[
      restrict('p-1','table-1','table-2'),restrict('p-2','table-1','table-3'),restrict('p-3','table-1','table-3'),
    ]);
    expect(result.unseated).toEqual([]);
    expect(result.pairs.find(p => p.personId === 'p-1')?.seatId).toBe('s-3');
    expect(result.pairs.map(p => p.seatId).sort()).toEqual(['s-1','s-3','s-5']);
  });

  it('穷举三人三席的 343 种非空限定域，按独立枚举结果核对最大入座数', () => {
    const [a,b] = plan.document.entities;
    const tables = [a,b,{...b,entityId:'table-3',name:'T3',z:15}].map((t,i) => ({
      ...t,anchors:[{...t.anchors[0],seatId:'seat-' + i,anchorId:'anchor-' + i,code:'S' + i}],
    }));
    const sample = {...plan,document:{...plan.document,entities:tables}};
    // 对每人独立枚举未入座及三个席位，不复用候选的匹配或排序代码。
    const choices = [-1,0,1,2];
    const permutations = choices.flatMap(x => choices.flatMap(y => choices.map(z => [x,y,z])))
      .filter(row => new Set(row.filter(i => i >= 0)).size === row.filter(i => i >= 0).length);
    for (let index = 0; index < 343; index++) {
      const masks = [1,7,49].map(divisor => 1 + Math.floor(index / divisor) % 7);
      const rules = plan.people.map((p,i) => restrict(p.personId,...tables
        .filter((_,j) => masks[i] & (1 << j)).map(t => t.entityId)));
      const expected = Math.max(...permutations.filter(row => row.every((j,i) => j < 0 || (masks[i] & (1 << j))))
        .map(row => row.filter(j => j >= 0).length));
      const result = trial(sample,rules);
      const actual = plan.people.map(p => {
        const pair = result.pairs.find(row => row.personId === p.personId);
        return pair ? tables.findIndex(t => t.anchors[0].seatId === pair.seatId) : -1;
      });
      expect(result.pairs.length).toBe(expected);
      expect(result.unseated.length).toBe(3 - expected);
      expect(new Set(actual.filter(j => j >= 0)).size).toBe(expected);
      expect(actual.every((j,i) => j < 0 || (masks[i] & (1 << j)))).toBe(true);
    }
  });

  it('只有一桌时软避让和软保留让步，改成强制时分别阻断并提示对应规则', () => {
    const one = {...two,seatStates:['s-3','s-4'].map(disabled)};
    const rules:SeatingRule[] = [
      {...base,id:'avoid',name:'不同桌',type:'AVOID_PAIRS',params:{deptA:'市场部',deptB:'研发部'}},
      {...base,id:'keep',name:'保留桌',type:'RESERVED_SEAT_POLICY',selector:{kind:'VIP'},
        params:{tableEntityIds:['table-1'],requireVip:true}},
    ];
    for (const hard of rules) {
      const result = trial(one,[hard]);
      expect(result.pairs).toHaveLength(1);
      expect(result.unseated).toMatchObject([{person:{personId:'p-2'},ruleId:hard.id}]);
      expect(result.unseated[0].reason).toContain(hard.name);
    }
    const result = trial(one,rules.map(r => ({...r,strength:'SOFT'})));
    expect(result.pairs).toHaveLength(2);
    expect(result.relaxed.filter(i => i.person.personId === 'p-2').map(i => i.ruleId)).toEqual(['avoid','keep']);
  });

  it('同级偏好按权重选择，高层级优先于高权重，硬约束不能被偏好覆盖', () => {
    const first = {...restrict('p-1','table-1'),id:'a',strength:'SOFT',weight:1} as const;
    const second = {...restrict('p-1','table-2'),id:'b',strength:'SOFT'} as const;
    expect(trial(two,[first,second]).pairs[0].seatId).toBe('s-3');
    expect(trial(two,[first,{...second,priorityTier:2}]).pairs[0].seatId).toBe('s-1');
    expect(trial(two,[second,restrict('p-1','table-1')]).pairs[0].seatId).toBe('s-1');
  });

  it('硬限定内仅有禁用和锁定席时保留未排，取消人员不参与竞争', () => {
    const result = trial({...two,people:[two.people[0],{...two.people[1],status:'CANCELLED'}],
      seatStates:[disabled('s-1'),{seatId:'s-2',disabled:false,locked:true}]},[restrict('p-1','table-1')]);
    expect(result.pairs).toHaveLength(0);
    expect(result.unseated).toMatchObject([{ruleId:'p-1',reason:expect.stringContaining('扩大')},
      {person:{personId:'p-2'},reason:expect.stringContaining('取消')}]);
    expect(result.timedOut).toBe(false);
  });

  it('旧规则缺省时仍启用硬限定和软偏好，计算不改写来源', () => {
    const legacy = JSON.parse(JSON.stringify([restrict('p-1','table-2'),
      {...restrict('p-2','table-2'),strength:'SOFT'}]));
    for (const rule of legacy) {
      delete rule.enabled;
      delete rule.weight;
      delete rule.priorityTier;
    }
    delete legacy[0].strength;
    expect(trial(two,legacy).pairs.map(p => p.seatId).sort()).toEqual(['s-3','s-4']);
    expect(legacy[0]).not.toHaveProperty('enabled');
    expect(legacy[1]).not.toHaveProperty('weight');
  });

  it('同层同权重规则调序不改变人席，同层偏好按未满足的权重和比较', () => {
    const a = {...restrict('p-1','table-1'),id:'a',strength:'SOFT',weight:60} as const;
    const b = {...restrict('p-1','table-2'),id:'b',strength:'SOFT',weight:60} as const;
    expect(trial(two,[b,a]).pairs).toEqual(trial(two,[a,b]).pairs);
    expect(trial(two,[{...a,weight:100},b,{...b,id:'c'}]).pairs[0].seatId).toBe('s-3');
  });

  it('严格聚拢优先选择能容纳整组的桌台，已有跨桌时诊断指出部门', () => {
    const same = {...two,people:two.people.map(p => ({...p,department:'甲'})),seatStates:[disabled('s-2')]};
    const cluster = {...base,id:'strict',name:'整组',type:'CLUSTER_BY_DEPARTMENT',params:{strictSameTable:true}} as const;
    expect(trial(same,[cluster]).pairs.map(p => p.seatId).sort()).toEqual(['s-3','s-4']);
    const projection = projectSeatingState({...same,assignments:[{personId:'p-1',seatId:'s-1',locked:false},
      {personId:'p-2',seatId:'s-3',locked:false}]});
    const avoid = {...base,id:'avoid',name:'分开',type:'AVOID_PAIRS',params:{deptA:'甲',deptB:'甲'}} as const;
    expect(evaluateRuleSetConflicts(projection,{schemaVersion:1,rules:[cluster,avoid]})).toMatchObject([{ruleId:'strict'}]);
  });

  it('限定域容量扣除锁定空席和锁给其他部门的席位', () => {
    const projection = projectSeatingState({...two,assignments:[{seatId:'s-2',personId:'p-2',locked:true}],
      seatStates:[{seatId:'s-1',locked:true,disabled:false}]});
    const issues = evaluateRuleSetConflicts(projection,{schemaVersion:1,rules:[restrict('p-1','table-1')]});
    expect(issues[0].message).toContain('缺口 1');
  });

  it('保留锁定座次，同等偏好就原座，超时不输出部分候选', () => {
    const assigned = {...two,assignments:[{personId:'p-1',seatId:'s-4',locked:false},
      {personId:'p-2',seatId:'s-2',locked:true}]};
    expect(trial(assigned,[],{clearUnlocked:true}).pairs).toMatchObject([{personId:'p-1',seatId:'s-4'}]);
    expect(trial(assigned,[],{clearUnlocked:true,timeoutMs:0})).toEqual({timedOut:true,pairs:[],unseated:[],relaxed:[]});
    expect(assigned.assignments[0].seatId).toBe('s-4');
  });
});

describe('未排人员的结构化原因与争用纠错（4A）', () => {
  const base = {enabled:true, strength:'HARD', priorityTier:1, weight:100} as const;
  const plan = makePlanState();
  /** A 桌两个空席，B 桌仅剩 s-3；甲组 p-1/p-2，乙组 p-3。 */
  const groups = {...plan,
    people:plan.people.map((p,i) => ({...p,department:i < 2 ? '甲组' : '乙组'})),
    seatStates:[{seatId:'s-4',locked:false,disabled:true}]};
  const dept = (id:string, department:string, ...allowedEntityIds:string[]):SeatingRule => ({...base,id,
    name:id === 'jia' ? '甲组限 A' : '乙组限 A',type:'RESTRICT_DOMAIN',selector:{kind:'DEPARTMENT',department},
    params:{allowedEntityIds,allowedZoneIds:[]}});
  const run = (state:PlanState, rules:SeatingRule[], options = {}) =>
    planRuleTrial(projectSeatingState(state),{schemaVersion:1,rules},state.document,options);

  it('两组争用 A 桌：最多排 2 人，未排人员带争用类别、双方规则和 A 桌，且不会被安排到 B', () => {
    for (const rules of [[dept('jia','甲组','table-1'),dept('yi','乙组','table-1')],
        [dept('yi','乙组','table-1'),dept('jia','甲组','table-1')]]) {
      const result = run(groups,rules);
      expect(result.pairs).toHaveLength(2);
      expect(result.pairs.every(pair => ['s-1','s-2'].includes(pair.seatId))).toBe(true);
      expect(result.pairs.map(pair => pair.seatId)).not.toContain('s-3');
      expect(result.unseated).toHaveLength(1);
      const [missing] = result.unseated;
      expect(missing).toMatchObject({category:'CONTENTION',tableIds:['table-1']});
      expect([...missing.ruleIds].sort()).toEqual(['jia','yi']);
      // 对手恰是已占着 A 桌的两位候选人，用稳定 personId 表达，不依赖中文提示。
      expect([...missing.competitorIds].sort()).toEqual(result.pairs.map(pair => pair.personId).sort());
    }
  });

  it('明确把乙组范围扩到 B 后三人入座，甲组仍留在 A，原候选不被修改', () => {
    const before = run(groups,[dept('jia','甲组','table-1'),dept('yi','乙组','table-1')]);
    const after = run(groups,[dept('jia','甲组','table-1'),dept('yi','乙组','table-1','table-2')]);
    expect(after.unseated).toEqual([]);
    expect(after.pairs).toHaveLength(3);
    const seatOf = (personId:string) => after.pairs.find(pair => pair.personId === personId)?.seatId;
    expect(['s-1','s-2']).toContain(seatOf('p-1'));
    expect(['s-1','s-2']).toContain(seatOf('p-2'));
    expect(seatOf('p-3')).toBe('s-3');
    expect(before.unseated).toHaveLength(1);
  });

  it('同名不同编号人员各自生成独立原因，按 personId 区分', () => {
    const twins = {...groups,people:[{...groups.people[0],personId:'t-1',externalId:'X1',name:'王明'},
      {...groups.people[0],personId:'t-2',externalId:'X2',name:'王明'},
      {...groups.people[0],personId:'t-3',externalId:'X3',name:'王明'}],seatStates:[]};
    const result = run(twins,[dept('jia','甲组','table-1')]);
    expect(result.pairs).toHaveLength(2);
    expect(result.unseated.map(i => i.person.personId)).toHaveLength(1);
    expect(['t-1','t-2','t-3']).toContain(result.unseated[0].person.personId);
  });

  it('范围无共同桌、固定席被锁、范围内全被锁定占用、名单资格各有独立类别', () => {
    const noCommon = run(groups,[dept('jia','甲组','table-1'),{...dept('jia2','甲组','table-2')}]);
    expect(noCommon.unseated.filter(i => i.person.department === '甲组')).toMatchObject([
      {category:'SCOPE_DISJOINT',ruleIds:['jia','jia2']},{category:'SCOPE_DISJOINT'}]);
    const lockedFixed = run({...groups,seatStates:[{seatId:'s-1',locked:true,disabled:false}]},[{...base,id:'host',
      name:'主持固定席',type:'FIXED_SEAT',params:{personId:'p-1',seatId:'s-1'}}]);
    expect(lockedFixed.unseated).toMatchObject([{person:{personId:'p-1'},category:'FIXED_SEAT_UNAVAILABLE',
      seatIds:['s-1'],tableIds:['table-1'],ruleIds:['host']}]);
    const full = run({...groups,seatStates:[{seatId:'s-1',locked:true,disabled:false},
      {seatId:'s-2',locked:false,disabled:true}]},[dept('jia','甲组','table-1')]);
    expect(full.unseated.filter(i => i.person.department === '甲组')).toMatchObject([
      {category:'SCOPE_FULL',tableIds:['table-1'],seatBlocks:{disabled:1,locked:1,occupied:0,reserved:0}},{category:'SCOPE_FULL'}]);
    const absent = run({...groups,people:[{...groups.people[0],status:'ABSENT'}]},[]);
    expect(absent.unseated).toMatchObject([{category:'ELIGIBILITY',ruleIds:[]}]);
  });

  it('未锁定的已有分配在保留模式下计入占用，重排时释放；锁定空席不被候选使用', () => {
    const assigned = {...groups,assignments:[{personId:'p-3',seatId:'s-1',locked:false}],
      seatStates:[{seatId:'s-4',locked:false,disabled:true},{seatId:'s-3',locked:true,disabled:false}]};
    const keep = run(assigned,[dept('jia','甲组','table-1')]);
    expect(keep.pairs.map(p => p.seatId)).toEqual(['s-2']);
    // 全场仅剩一个空席，用尽后归为容量用尽；这不是范围问题。
    expect(keep.unseated).toMatchObject([{category:'CAPACITY_FULL'}]);
    const crowded = run({...groups,assignments:[{personId:'p-3',seatId:'s-1',locked:false}],
      seatStates:[{seatId:'s-2',locked:false,disabled:true},{seatId:'s-4',locked:false,disabled:true}]},
    [dept('jia','甲组','table-1')]);
    expect(crowded.pairs).toEqual([]);
    expect(crowded.unseated).toMatchObject([{category:'SCOPE_FULL',seatBlocks:{occupied:1,disabled:1}},{category:'SCOPE_FULL'}]);
    const clear = run(assigned,[dept('jia','甲组','table-1')],{clearUnlocked:true});
    expect(clear.pairs.every(p => ['s-1','s-2'].includes(p.seatId))).toBe(true);
    expect(clear.pairs.map(p => p.seatId)).not.toContain('s-3');
  });

  it('同桌避让阻断归为 SAME_TABLE 并带规则和桌台；批量上限与容量用尽独立归类', () => {
    const single = {...groups,seatStates:[{seatId:'s-3',locked:false,disabled:true},{seatId:'s-4',locked:false,disabled:true}]};
    const avoid:SeatingRule = {...base,id:'avoid',name:'甲乙分开',type:'AVOID_PAIRS',params:{deptA:'甲组',deptB:'乙组'}};
    const blocked = run({...single,people:single.people.slice(1,3)},[avoid]);
    expect(blocked.unseated).toMatchObject([{category:'SAME_TABLE',ruleId:'avoid',tableIds:expect.arrayContaining(['table-1'])}]);
    expect(run(groups,[],{limit:1}).unseated.map(i => i.category)).toEqual(['BATCH_LIMIT','BATCH_LIMIT']);
    expect(run(groups,[]).unseated).toEqual([]);
    expect(run({...groups,seatStates:[{seatId:'s-1',locked:false,disabled:true},{seatId:'s-2',locked:false,disabled:true},
      {seatId:'s-3',locked:true,disabled:false},{seatId:'s-4',locked:false,disabled:true}]},[]).unseated.map(i => i.category)).toEqual(['NO_VACANCY','NO_VACANCY','NO_VACANCY']);
  });

  it('偏好未满足归为 PREFERENCE，超时仍整份丢弃', () => {
    const soft = {...dept('soft','甲组','table-2'),strength:'SOFT'} as const;
    const result = run({...groups,seatStates:[]},[soft]);
    expect(result.relaxed.every(i => i.category === 'PREFERENCE' && i.ruleIds[0] === 'soft')).toBe(true);
    expect(run(groups,[dept('jia','甲组','table-1')],{timeoutMs:0}))
      .toEqual({timedOut:true,pairs:[],unseated:[],relaxed:[]});
  });
});

describe('限定范围核对', () => {
  it('分区和单独指定的同一桌只计一次，容量与空席区分，范围外按实际可用席位列出', () => {
    const plan = makePlanState();
    const projection = projectSeatingState({...plan,assignments:[
      {personId:'p-1',seatId:'s-1',locked:true},{personId:'p-2',seatId:'s-2',locked:false},
    ],seatStates:[{seatId:'s-3',disabled:true,locked:false}]});
    const rules:RuleSetV1 = {schemaVersion:1,rules:[{id:'vip',name:'前排',type:'RESTRICT_DOMAIN',
      enabled:true,priorityTier:1,weight:100,strength:'HARD',selector:{kind:'VIP'},
      params:{allowedEntityIds:['table-1'],allowedZoneIds:['zone-vip']}}]};
    const hit = evaluateRuleHits(projection,rules,plan.document).vip;
    const result = domainCapacity(projection.seats,hit.matchedPersonIds,hit.matchedEntityIds);
    expect(result).toMatchObject({total:1,usable:2,free:0,seated:1,shortfall:0});
    expect(result.options).toEqual([{entityId:'table-2',name:'T2',usable:1,free:1,matched:0}]);
  });

  it('扣除其他人员锁定席和锁定空席，不推荐没有容量的桌台', () => {
    const projection = projectSeatingState({...makePlanState(),assignments:[
      {personId:'p-1',seatId:'s-1',locked:true},{personId:'p-2',seatId:'s-3',locked:true},
    ],seatStates:[{seatId:'s-2',disabled:false,locked:true},{seatId:'s-4',disabled:true,locked:false}]});
    expect(domainCapacity(projection.seats,['p-3'],['table-1'])).toMatchObject({
      total:1,usable:0,excluded:2,shortfall:1,options:[],
    });
  });
});

describe('本地硬规则共同范围', () => {
  const plan = makePlanState();
  const base = {enabled:true,strength:'HARD',priorityTier:1,weight:100} as const;
  const front = {...base,id:'front',name:'前排',type:'VIP_FRONT_TABLES',params:{frontTableCount:1}} as const;
  const fixed = {...base,id:'fixed',name:'固定',type:'FIXED_SEAT',params:{personId:'p-1',seatId:'s-3'}} as const;
  const domain = {...base,id:'all',name:'限定',type:'RESTRICT_DOMAIN',selector:{kind:'ALL'},
    params:{allowedZoneIds:['zone-vip'],allowedEntityIds:[]}} as const;
  function review(rules:SeatingRule[], input=plan) {
    const set = {schemaVersion:1,rules} as const;
    const projection = projectSeatingState(input);
    return ruleOverlaps(set,evaluateRuleHits(projection,set,input.document),input.people,projection);
  }

  it('固定席与 VIP 前排没有交集时定位两条规则，停用和软偏好不参与', () => {
    expect(review([front,fixed])).toMatchObject([{capacity:0,common:0,people:[{personId:'p-1'}],
      limits:[{id:'front'},{id:'fixed'}]}]);
    expect(review([front,{...fixed,enabled:false}])).toEqual([]);
    expect(review([fixed,{...front,strength:'SOFT'}])).toEqual([]);
  });

  it('保留桌资格取补集，缺席人员不参与自动分座范围判断', () => {
    const reserved = {...base,id:'vip',name:'仅嘉宾',type:'RESERVED_SEAT_POLICY',selector:{kind:'ALL'},
      params:{tableEntityIds:['table-1'],requireVip:true}} as const;
    const people = plan.people.map(p => p.personId === 'p-3' ? {...p,status:'ABSENT'} : p);
    expect(review([domain,reserved],{...plan,people})).toMatchObject([{capacity:0,people:[{personId:'p-2'}]}]);
  });

  it('同一范围组共用容量，保留已锁给组内的席位，扣除禁用席', () => {
    const other = {...domain,id:'second',params:{allowedZoneIds:[],allowedEntityIds:['table-1','table-2']}};
    expect(review([domain,other],{...plan,seatStates:[{seatId:'s-1',locked:false,disabled:true}],
      assignments:[{seatId:'s-2',personId:'p-1',locked:true}]})).toMatchObject([{common:2,capacity:1}]);
  });

  it('配置期静态预检可识别严格同桌与同组避让、双部门单桌限定与禁止同桌的互斥组合', () => {
    const projection = projectSeatingState(plan);
    const strictCluster: SeatingRule = {
      ...base, id: 'c1', name: '市场严格同桌', type: 'CLUSTER_BY_DEPARTMENT',
      params: { department: '市场部', strictSameTable: true },
    };
    const selfAvoid: SeatingRule = {
      ...base, id: 'a1', name: '市场同组避让', type: 'AVOID_PAIRS',
      params: { deptA: '市场部', deptB: '市场部' },
    };
    const issues1 = evaluateRuleSetConflicts(projection, { schemaVersion: 1, rules: [strictCluster, selfAvoid] }, plan.document);
    expect(issues1.some(i => i.severity === 'ERROR' && i.message.includes('配置互斥') && i.message.includes('市场部'))).toBe(true);

    const domA: SeatingRule = {
      ...base, id: 'da', name: '研发限1桌', type: 'RESTRICT_DOMAIN',
      selector: { kind: 'DEPARTMENT', department: '研发部' },
      params: { allowedZoneIds: [], allowedEntityIds: ['table-1'] },
    };
    const domB: SeatingRule = {
      ...base, id: 'db', name: '市场限1桌', type: 'RESTRICT_DOMAIN',
      selector: { kind: 'DEPARTMENT', department: '市场部' },
      params: { allowedZoneIds: [], allowedEntityIds: ['table-1'] },
    };
    const crossAvoid: SeatingRule = {
      ...base, id: 'a2', name: '研发市场避让', type: 'AVOID_PAIRS',
      params: { deptA: '研发部', deptB: '市场部' },
    };
    const issues2 = evaluateRuleSetConflicts(projection, { schemaVersion: 1, rules: [domA, domB, crossAvoid] }, plan.document);
    expect(issues2.some(i => i.severity === 'ERROR' && i.message.includes('配置互斥') && i.entityId === 'table-1')).toBe(true);
  });
});
