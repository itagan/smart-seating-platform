import { expect, it } from 'vitest';
import { previewRoster } from '../src/seating/event-template-preview';
import { conditionFields, describeConditions } from '../src/seating/person-fields';
import { matchesSelector, parseRuleSetV1Json } from '../src/seating/seating-rules';
import { crossEventFields, mapCrossEventRules } from '../src/seating/cross-event-rule-mapping';
import type { PlanState, RulePersonSelector, RuleSetV1 } from '../src/seating/seating-types';

const roster = '01\t甲\t\t\t\t\t北区\tA1\n02\t乙';
const columns = '代表团，批次';
const selector: RulePersonSelector = {kind:'MATCH', matchMode:'ALL', conditions:[
  {field:'custom:代表团', op:'CONTAINS', value:'北'},
  {field:'custom:批次', op:'NOT_EQUALS', value:'a1'},
]};
const rules: RuleSetV1 = {schemaVersion:1, rules:[{type:'RESTRICT_DOMAIN', name:'嘉宾区', id:'g',
  enabled:true, strength:'HARD', priorityTier:1, weight:1, selector, params:{allowedEntityIds:[], allowedZoneIds:[]}}]};

it('未声明列不得静默导入，重名、非法列、超限和过长值可定位修正', () => {
  expect(previewRoster(roster,new Map()).errors[0]).toContain('第 1 行');
  for (const invalid of ['部门','代表团,代表团','__proto__','a,,b','a.b','constructor',Array(13).fill('a').join(',')]) {
    expect(previewRoster(roster,new Map(),invalid).errors.length).toBeGreaterThan(0);
  }
  expect(previewRoster(roster.replace('北区','a'.repeat(121)),new Map(),columns).errors[0]).toContain('第 1 行「代表团」');
});

it('同一编号的身份稳定，缺值不因不等于命中，组合条件与旧固定字段兼容', () => {
  const ids = new Map<string,string>();
  const {people} = previewRoster(roster,ids,columns);
  const [a,b] = people;
  expect(b.customFields).toEqual({代表团:'',批次:''});
  expect(matchesSelector(a,selector)).toBe(false);
  expect(matchesSelector(a,{...selector,matchMode:'ANY'})).toBe(true);
  expect(matchesSelector(b,{...selector,matchMode:'ANY'})).toBe(false);
  const corrected = previewRoster(roster.replace('A1','B1'),ids,columns).people[0];
  expect(corrected.personId).toBe(a.personId);
  expect(matchesSelector(corrected,selector)).toBe(true);
  expect(describeConditions(selector)).toBe('代表团 包含「北」 且 批次 不等于「a1」');
  expect(conditionFields([b]).map(f => f.name)).toContain('代表团');
});

it('JSON 导入先验本场字段，跨场重新绑定字段和值，旧映射在列名变化时失效', () => {
  const people = previewRoster(roster,new Map(),columns).people;
  expect(parseRuleSetV1Json(JSON.stringify(rules),people)).toEqual(rules);
  expect(() => parseRuleSetV1Json(JSON.stringify(rules),[])).toThrow(/嘉宾区.*第 1 个条件/);
  const target = (name:string) => ({people:previewRoster(roster,new Map(),name).people,
    document:{features:[],entities:[]}} as unknown as PlanState);
  const fields = crossEventFields(rules,target('地区,序号'));
  const values = Object.fromEntries(fields.map((field,i) => [field.key,['custom:地区','南','custom:序号','v2'][i]]));
  expect(mapCrossEventRules(rules,fields,{})).toBeNull();
  expect(mapCrossEventRules(rules,fields,values)?.rules[0]).toMatchObject({selector:{conditions:[
    {field:'custom:地区',op:'CONTAINS',value:'南'},{field:'custom:序号',op:'NOT_EQUALS',value:'v2'},
  ]}});
  expect(mapCrossEventRules(rules,crossEventFields(rules,target(columns)),values)).toBeNull();
  expect(selector.conditions[0].field).toBe('custom:代表团');
});
