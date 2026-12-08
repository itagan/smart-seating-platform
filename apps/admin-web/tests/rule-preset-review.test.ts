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
