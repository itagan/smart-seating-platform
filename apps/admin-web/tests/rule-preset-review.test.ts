import { crossEventFields, mapCrossEventRules, unmappedPresetFields } from '../src/seating/cross-event-rule-mapping';
import { expect, it } from 'vitest';
import { presetChanges, presetReferenceChoices, presetReferences } from '../src/seating/rule-preset-review';
import type { FixedSeatRule, PlanState, RuleSetV1 } from '../src/seating/seating-types';

it('空名单阻断固定人员，重选席位仅修改候选副本', () => {
  const rule: FixedSeatRule = {type:'FIXED_SEAT', id:'r', name:'主讲', enabled:true, strength:'HARD',
    priorityTier:1, weight:1, params:{personId:'p0', seatId:'old'}};
  const plan = {people:[], document:{entities:[{name:'主桌',entityId:'t',anchors:[{seatId:'new',code:'A1'}]}],features:[]}} as unknown as PlanState;
  const slots = presetReferences(rule,presetReferenceChoices(plan));
  expect(slots.filter(s => !s.choices.some(c => c.id === s.id))).toHaveLength(2);
  const updated = slots[0].replace('new');
  expect(rule.params.seatId).toBe('old');
  const set = (r: typeof updated): RuleSetV1 => ({schemaVersion:1,rules:[r]});
  expect(presetChanges(set(rule),set(updated))[0].label).toBe('修改');
  expect(presetChanges(set(rule),set({...rule, params:{seatId:'old',personId:'p0'}}))).toEqual([]);
});

it('跨活动中相同的桌台 ID 也须显式选择，可交换两个引用且保持来源只读', () => {
  const source: RuleSetV1 = {schemaVersion:1,rules:[{id:'domain',name:'嘉宾范围',type:'RESTRICT_DOMAIN',
    strength:'HARD',enabled:true,priorityTier:1,weight:100,selector:{kind:'ALL'},
    params:{allowedEntityIds:['A','B'],allowedZoneIds:[]}}]};
  const target = {people:[],document:{features:[],entities:['A','B'].map(id =>
    ({entityId:id,name:id,anchors:[{seatId:id+'1',code:id+'1'}]}))}} as unknown as PlanState;
  const fields = crossEventFields(source,target);
  expect(mapCrossEventRules(source,fields,{})).toBeNull();
  expect(unmappedPresetFields(source)).toEqual([]);
  const extended = JSON.parse(JSON.stringify(source));
  extended.rules[0].params.groupMemberIds = ['来源人员'];
  expect(unmappedPresetFields(extended)).toEqual(['嘉宾范围.params.groupMemberIds']);
  expect(mapCrossEventRules(source,fields,{[fields[0].key]:'A',[fields[1].key]:'已移除'})).toBeNull();
  const mapped = mapCrossEventRules(source,fields,{[fields[0].key]:'B',[fields[1].key]:'A'});
  expect(mapped?.rules[0].params).toMatchObject({allowedEntityIds:['B','A']});
  expect(source.rules[0].params).toMatchObject({allowedEntityIds:['A','B']});
});
