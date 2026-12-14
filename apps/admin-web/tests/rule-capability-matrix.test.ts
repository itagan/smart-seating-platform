import { describe, expect, it } from 'vitest';
import { planRuleTrial } from '../src/seating/rule-candidate';
import { enabledTrialRules, matchesSelector } from '../src/seating/rule-matching';
import { projectSeatingState } from '../src/seating/seating-projection';
import {
  evaluateRuleSetConflicts,
  parseRuleSetV1Json,
  summarizeRuleStructured,
} from '../src/seating/seating-rules';
import type { PlanState, RuleSetV1, SeatingRule } from '../src/seating/seating-types';

/**
 * 4B 六类规则能力矩阵与边界测试：
 * 用同一套人员、字段与桌席夹具覆盖表单/摘要、旧 JSON 读入、冲突校验、试排与采纳后复核。
 */
function makeMatrixPlan(): PlanState {
  return {
    planId: 'plan-matrix',
    name: '六类规则矩阵方案',
    draftId: 'draft-matrix',
    draftRevision: 1,
    planRevision: 1,
    updatedAt: '2026-12-14T00:00:00Z',
    activeReleaseId: null,
    document: {
      schemaVersion: 2,
      sceneId: 'scene-matrix',
      coordinateSystem: 'Y_UP_METERS',
      origin: 'NORTHWEST_FLOOR',
      room: {
        roomId: 'room-matrix',
        name: '矩阵主厅',
        width: 24,
        depth: 20,
        height: 5,
        source: { kind: 'SYNTHETIC', detail: 'matrix-test' },
      },
      entities: [
        {
          templateVersionId: 'round-10',
          kind: 'ROUND_TABLE',
          name: '01号桌',
          width: 2,
          depth: 2,
          height: 0.75,
          entityId: 't-1',
          x: 6,
          z: 4,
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
          x: 16,
          z: 4,
          rotationY: 0,
          assetVersionId: null,
          locked: false,
          anchors: [
            { slot: '1', code: '2-1', x: -0.5, z: 0, seatId: 's-3', anchorId: 'a-3', locked: false },
            { slot: '2', code: '2-2', x: 0.5, z: 0, seatId: 's-4', anchorId: 'a-4', locked: false },
          ],
        },
        {
          templateVersionId: 'round-10',
          kind: 'ROUND_TABLE',
          name: '03号桌',
          width: 2,
          depth: 2,
          height: 0.75,
          entityId: 't-3',
          x: 11,
          z: 14,
          rotationY: 0,
          assetVersionId: null,
          locked: false,
          anchors: [
            { slot: '1', code: '3-1', x: -0.5, z: 0, seatId: 's-5', anchorId: 'a-5', locked: false },
            { slot: '2', code: '3-2', x: 0.5, z: 0, seatId: 's-6', anchorId: 'a-6', locked: false },
          ],
        },
      ],
      features: [
        {
          featureId: 'zone-front',
          kind: 'ZONE',
          name: '前排区',
          x: 6,
          z: 4,
          width: 5,
          depth: 5,
          source: { kind: 'SYNTHETIC', detail: 'matrix-test' },
          channelThreshold: null,
        },
      ],
    },
    people: [
      { personId: 'p-1', externalId: 'M1', name: '赵一', department: '嘉宾组', title: '代表', vipLevel: 'VIP', status: 'CONFIRMED', customFields: { 代表团: '华东团' } },
      { personId: 'p-2', externalId: 'M2', name: '钱二', department: '嘉宾组', title: '代表', vipLevel: 'NONE', status: 'CONFIRMED', customFields: { 代表团: '华东团' } },
      { personId: 'p-3', externalId: 'M3', name: '孙三', department: '媒体组', title: '记者', vipLevel: 'NONE', status: 'CONFIRMED', customFields: { 代表团: '' } },
      { personId: 'p-4', externalId: 'M4', name: '李四', department: '媒体组', title: '记者', vipLevel: 'VIP', status: 'CONFIRMED' },
    ],
    assignments: [],
    seatStates: [],
  };
}

function adopt(plan: PlanState, rules: SeatingRule[]) {
  const ruleSet: RuleSetV1 = { schemaVersion: 1, rules };
  const trial = planRuleTrial(projectSeatingState(plan), ruleSet, plan.document);
  const next: PlanState = {
    ...plan,
    assignments: trial.pairs.map(p => ({ seatId: p.seatId, personId: p.personId, locked: false })),
  };
  return { trial, conflicts: evaluateRuleSetConflicts(projectSeatingState(next), ruleSet, next.document), next };
}

describe('六类规则能力矩阵与结构化摘要（4B）', () => {
  const base = { enabled: true, strength: 'HARD', priorityTier: 1, weight: 100 } as const;

  it('1. 固定席：验证一人多席冲突、锁定阻断与试排采纳闭环', () => {
    const plan = makeMatrixPlan();
    const one: SeatingRule = { ...base, id: 'f1', name: '赵一固定', type: 'FIXED_SEAT', params: { personId: 'p-1', seatId: 's-1' } };
    const two: SeatingRule = { ...base, id: 'f2', name: '赵一重设', type: 'FIXED_SEAT', params: { personId: 'p-1', seatId: 's-3' } };
    expect(evaluateRuleSetConflicts(projectSeatingState(plan), { schemaVersion: 1, rules: [one, two] }, plan.document).length).toBeGreaterThan(0);

    const lockedPlan: PlanState = { ...plan, seatStates: [{ seatId: 's-1', locked: true, disabled: false }] };
    const lockedTrial = planRuleTrial(projectSeatingState(lockedPlan), { schemaVersion: 1, rules: [one] }, lockedPlan.document);
    expect(lockedTrial.unseated[0]?.category).toBe('FIXED_SEAT_UNAVAILABLE');

    const { trial, conflicts } = adopt(plan, [one]);
    expect(trial.pairs.find(p => p.personId === 'p-1')?.seatId).toBe('s-1');
    expect(conflicts).toEqual([]);
  });

  it('2. 限定范围：验证分区+桌台并集与多条硬规则交集', () => {
    const plan = makeMatrixPlan();
    // z-front 覆盖 t-1，并集含 t-2；另一条仅限 t-2 与 t-3，交集为 t-2
    const r1: SeatingRule = {
      ...base, id: 'd1', name: '嘉宾并集', type: 'RESTRICT_DOMAIN',
      selector: { kind: 'DEPARTMENT', department: '嘉宾组' },
      params: { allowedZoneIds: ['zone-front'], allowedEntityIds: ['t-2'] },
    };
    const r2: SeatingRule = {
      ...base, id: 'd2', name: '嘉宾交集', type: 'RESTRICT_DOMAIN',
      selector: { kind: 'DEPARTMENT', department: '嘉宾组' },
      params: { allowedZoneIds: [], allowedEntityIds: ['t-2', 't-3'] },
    };
    const { trial, conflicts } = adopt(plan, [r1, r2]);
    expect(conflicts).toEqual([]);
    for (const pid of ['p-1', 'p-2']) {
      const seatId = trial.pairs.find(p => p.personId === pid)?.seatId;
      expect(['s-3', 's-4']).toContain(seatId);
    }
  });

  it('3. VIP 前排：验证按 Z 轴与稳定桌名排序的桌序边界', () => {
    const plan = makeMatrixPlan();
    // t-1 与 t-2 都在 z=4，frontTableCount=1 时仅按名称排序取 t-1（01号桌）
    const vipRule: SeatingRule = { ...base, id: 'v1', name: 'VIP前1桌', type: 'VIP_FRONT_TABLES', params: { frontTableCount: 1 } };
    const { trial, conflicts } = adopt(plan, [vipRule]);
    expect(conflicts).toEqual([]);
    for (const vipId of ['p-1', 'p-4']) {
      expect(['s-1', 's-2']).toContain(trial.pairs.find(p => p.personId === vipId)?.seatId);
    }
  });

  it('4. 同组聚拢：验证严格同桌、偏好让步与不支持组合标记', () => {
    const plan = makeMatrixPlan();
    const unsupported: SeatingRule = { ...base, id: 'c0', name: '硬聚拢未开严格', type: 'CLUSTER_BY_DEPARTMENT', params: { strictSameTable: false } };
    expect(summarizeRuleStructured(unsupported, projectSeatingState(plan), plan.document).capabilityNote).toContain('严格同桌');

    const strict: SeatingRule = { ...base, id: 'c1', name: '嘉宾严格同桌', type: 'CLUSTER_BY_DEPARTMENT', params: { department: '嘉宾组', strictSameTable: true } };
    const twoGuests = { ...plan, people: plan.people.slice(0, 2) };
    const { trial, conflicts, next } = adopt(twoGuests, [strict]);
    expect(trial.unseated).toEqual([]);
    expect(conflicts).toEqual([]);
    const projected = projectSeatingState(next);
    expect(projected.seatByPersonId.get('p-1')?.entityId).toBe(projected.seatByPersonId.get('p-2')?.entityId);

    const soft: SeatingRule = { ...base, strength: 'SOFT', id: 'c2', name: '偏好聚拢', type: 'CLUSTER_BY_DEPARTMENT', params: { strictSameTable: false } };
    const crowded: PlanState = {
      ...plan,
      seatStates: [
        { seatId: 's-2', locked: false, disabled: true },
        { seatId: 's-4', locked: false, disabled: true },
        { seatId: 's-6', locked: false, disabled: true },
      ],
    };
    const softRes = adopt(crowded, [soft]);
    expect(softRes.trial.pairs).toHaveLength(3);
    expect(softRes.trial.relaxed.some(i => i.ruleId === 'c2')).toBe(true);
  });

  it('5. 同桌避让：验证跨组与同组自避让', () => {
    const plan = makeMatrixPlan();
    const cross: SeatingRule = { ...base, id: 'a1', name: '嘉宾媒体分开', type: 'AVOID_PAIRS', params: { deptA: '嘉宾组', deptB: '媒体组' } };
    const sameGroup: SeatingRule = { ...base, id: 'a2', name: '媒体内部避让', type: 'AVOID_PAIRS', params: { deptA: '媒体组', deptB: '媒体组' } };
    const { trial, conflicts } = adopt(plan, [cross, sameGroup]);
    expect(conflicts).toEqual([]);
    const tableOf = (pid: string) => projectSeatingState({
      ...plan,
      assignments: trial.pairs.map(p => ({ ...p, locked: false })),
    }).seatByPersonId.get(pid)?.entityId;
    expect(tableOf('p-3')).not.toBe(tableOf('p-4'));
    expect([tableOf('p-1'), tableOf('p-2')]).not.toContain(tableOf('p-3'));
  });

  it('6. 保留席资格：验证自定义选择器资格与 requireVip 联用', () => {
    const plan = makeMatrixPlan();
    const resRule: SeatingRule = {
      ...base, id: 'r1', name: '01桌保留VIP华东团', type: 'RESERVED_SEAT_POLICY',
      selector: { kind: 'MATCH', matchMode: 'ALL', conditions: [{ field: 'custom:代表团', op: 'EQUALS', value: '华东团' }] },
      params: { tableEntityIds: ['t-1'], requireVip: true },
    };
    const { trial, conflicts } = adopt(plan, [resRule]);
    expect(conflicts).toEqual([]);
    // 仅有 p-1 同时满足 华东团 + VIP，因此 p-2/p-3/p-4 不得落入 t-1
    for (const pid of ['p-2', 'p-3', 'p-4']) {
      expect(['s-1', 's-2']).not.toContain(trial.pairs.find(p => p.personId === pid)?.seatId);
    }
  });

  it('7. MATCH 全部/任一、自定义缺值、结构化摘要、旧 JSON 与非法导入', () => {
    const plan = makeMatrixPlan();
    const anySelector = {
      kind: 'MATCH' as const,
      matchMode: 'ANY' as const,
      conditions: [
        { field: 'custom:代表团' as const, op: 'NOT_EQUALS' as const, value: '华东团' },
        { field: 'vipLevel' as const, op: 'EQUALS' as const, value: 'VIP' },
      ],
    };
    // p-3 customFields.代表团='' 缺值不因 NOT_EQUALS 命中；p-4 缺 customFields 但满足 VIP，在 ANY 下命中
    expect(plan.people.filter(p => matchesSelector(p, anySelector)).map(p => p.personId)).toEqual(['p-1', 'p-4']);

    const legacyJson = JSON.stringify({
      schemaVersion: 1,
      rules: [{ id: 'leg', name: '旧规则', type: 'AVOID_PAIRS', strength: 'HARD', params: { deptA: '嘉宾组', deptB: '媒体组' } }],
    });
    const parsed = parseRuleSetV1Json(legacyJson, plan.people);
    expect(enabledTrialRules(parsed)[0].priorityTier).toBe(1);
    expect(enabledTrialRules(parsed)[0].weight).toBe(100);

    const summary = summarizeRuleStructured(parsed.rules[0], projectSeatingState(plan), plan.document);
    expect(summary.who).toContain('嘉宾组');
    expect(summary.where).toContain('禁止');
    expect(summary.strength).toContain('必须满足');
    expect(summary.fallback).toContain('不会违规');

    expect(() => parseRuleSetV1Json('{"schemaVersion":2,"rules":[]}', plan.people)).toThrow(/schemaVersion=1/);
    expect(() => parseRuleSetV1Json('{"schemaVersion":1,"rules":[{"id":"x","name":"x","type":"UNKNOWN","strength":"HARD"}]}', plan.people)).toThrow(/不受支持/);
  });
});
