import { conditionFields, fieldLabel } from './person-fields';
import type { PlanState, RuleSetV1 } from './seating-types';
import { presetReferenceChoices } from './rule-preset-review';

type Choice = {id: string; name: string};
type Field = {
  key: string; ruleName: string; ruleIndex: number; path: (string | number)[];
  label: string; source: string; choices?: readonly Choice[];
};

/** 旧版本允许在 JSON 中附带扩展字段。跨活动时应明确提示无法映射的字段，
 * 避免将来源活动特有的身份或扩展条件直接复制到目标规则集。
 */
export function unmappedPresetFields(source: RuleSetV1): string[] {
  const params = {
    FIXED_SEAT:['personId','seatId'], RESTRICT_DOMAIN:['allowedEntityIds','allowedZoneIds'],
    RESERVED_SEAT_POLICY:['tableEntityIds','requireVip'], CLUSTER_BY_DEPARTMENT:['department','strictSameTable'],
    VIP_FRONT_TABLES:['frontTableCount'], AVOID_PAIRS:['deptA','deptB'],
  };
  const selectors = {ALL:[], VIP:[], DEPARTMENT:['department'], PERSON:['personId'], MATCH:['matchMode','conditions']};
  const messages: string[] = [];
  function check(object: object, allowed: readonly string[], location: string) {
    for (const key of Object.keys(object)) {
      if (!allowed.includes(key)) messages.push(location + '.' + key);
    }
  }
  check(source,['schemaVersion','rules'],'规则集');
  for (const rule of source.rules) {
    const supportsSelector = rule.type === 'RESTRICT_DOMAIN' || rule.type === 'RESERVED_SEAT_POLICY';
    const keys = ['id','name','type','enabled','strength','weight','priorityTier','params'];
    if (supportsSelector) keys.push('selector');
    check(rule,keys,rule.name);
    check(rule.params,params[rule.type] ?? [],rule.name + '.params');
    if (supportsSelector) {
      const selector = rule.selector;
      check(selector,['kind',...selectors[selector.kind]],rule.name + '.selector');
      if (selector.kind === 'MATCH') selector.conditions.forEach((condition,i) =>
        check(condition,['field','op','value'],rule.name + '.conditions[' + i + ']'));
    }
  }
  return messages;
}

/** 所有跨活动身份都重新选择，包括文字恰好相同的部门以及两个活动中恰好相同的 ID。 */
export function crossEventFields(source: RuleSetV1, target: PlanState): Field[] {
  const { people, seats, zones, tables } = presetReferenceChoices(target);
  const columns = conditionFields(target.people);
  const departments = [...new Set(target.people.map(p => p.department).filter(Boolean))].sort().map(id => ({id, name:id}));
  const fields: Field[] = [];
  source.rules.forEach((rule, ruleIndex) => {
    function add(path: Field['path'], label: string, value: string, choices?: readonly Choice[]) {
      fields.push({key:JSON.stringify([rule.id,...path]), ruleIndex, ruleName:rule.name, path, label, source:value, choices});
    }
    if (rule.type === 'FIXED_SEAT') {
      add(['params','personId'], '指定人员', rule.params.personId, people);
      add(['params','seatId'], '固定席', rule.params.seatId, seats);
    }
    if (rule.type === 'CLUSTER_BY_DEPARTMENT' && rule.params.department) {
      add(['params','department'], '聚拢部门', rule.params.department, departments);
    }
    if (rule.type === 'AVOID_PAIRS') {
      add(['params','deptA'], '避让部门 A', rule.params.deptA, departments);
      add(['params','deptB'], '避让部门 B', rule.params.deptB, departments);
    }
    if (rule.type === 'RESTRICT_DOMAIN') {
      rule.params.allowedEntityIds.forEach((id,i) => add(['params','allowedEntityIds',i], '限定桌台', id, tables));
      rule.params.allowedZoneIds.forEach((id,i) => add(['params','allowedZoneIds',i], '限定分区', id, zones));
    }
    if (rule.type === 'RESERVED_SEAT_POLICY') {
      rule.params.tableEntityIds.forEach((id,i) => add(['params','tableEntityIds',i], '保留桌台', id, tables));
    }
    if ('selector' in rule) {
      const selector = rule.selector;
      if (selector.kind === 'PERSON') add(['selector','personId'], '适用人员', selector.personId, people);
      if (selector.kind === 'DEPARTMENT') add(['selector','department'], '适用部门', selector.department, departments);
      if (selector.kind === 'MATCH') selector.conditions.forEach((condition,i) => {
        add(['selector','conditions',i,'field'], '条件字段', fieldLabel(condition.field), columns);
        add(['selector','conditions',i,'value'], '条件值', condition.value);
      });
    }
  });
  return fields;
}

/**
 * 跨活动重选和本场升级共享同一判断，避免表单标记已完成但组装候选时仍被拒绝。
 */
export function validMapping(field: Field, value: string | undefined) {
  return !!value?.trim() && (!field.choices || field.choices.some(choice => choice.id === value));
}

/** 路径仅由上面的六类规则枚举生成。对新副本一次性映射，保留数组顺序以支持 A、B 互换。 */
export function mapCrossEventRules(source: RuleSetV1, fields: Field[], values: Record<string,string>): RuleSetV1 | null {
  const copy = JSON.parse(JSON.stringify(source));
  for (const field of fields) {
    const value = values[field.key];
    if (!validMapping(field, value)) return null;
    let parent = copy.rules[field.ruleIndex];
    for (const part of field.path.slice(0,-1)) parent = parent[part];
    parent[field.path[field.path.length - 1]] = value;
  }
  return copy;
}
