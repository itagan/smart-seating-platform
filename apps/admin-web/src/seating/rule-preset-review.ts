import { conditionFields } from './person-fields';
import type { SeatingRule, RuleSetV1, PlanState } from './seating-types';

/** MySQL JSON 读回时对象键顺序可能改变，规则数组及条件顺序仍属于配置。 */
function comparable(rule: SeatingRule) {
  return JSON.stringify(rule, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
}

export function presetChanges(current: RuleSetV1, next: RuleSetV1) {
  const previous = new Map(current.rules.map((rule, index) => [rule.id, {rule, index}]));
  const changes: {label: string; before?: SeatingRule; after?: SeatingRule}[] = [];
  next.rules.forEach((rule, index) => {
    const old = previous.get(rule.id);
    previous.delete(rule.id);
    if (!old) changes.push({label: '新增', after: rule});
    else if (comparable(rule) !== comparable(old.rule)) changes.push({label: '修改', before: old.rule, after: rule});
    else if (old.index !== index) changes.push({label: '顺序调整', before: old.rule, after: rule});
  });
  for (const {rule} of previous.values()) changes.push({label: '移除', before: rule});
  return changes;
}

/** 引用槽位基于类型与稳定身份。替换只生成预览副本，取消时无需回滚。 */
export function presetReferenceChoices(plan: PlanState) {
  const people = plan.people.map(p => ({id: p.personId, name: p.name}));
  const tables = plan.document.entities.filter(e => e.anchors.length).map(e => ({id:e.entityId, name:e.name}));
  const seats = plan.document.entities.flatMap(e => e.anchors.map(a => ({id:a.seatId, name:e.name + ' · ' + a.code})));
  const zones = plan.document.features.filter(f => f.kind === 'ZONE').map(f => ({id:f.featureId, name:f.name}));
  return {people, tables, seats, zones, columns:conditionFields(plan.people)};
}

/** 同一次预览共用当前方案的引用清单，重新选择时保持原预设版本只读。 */
export function presetReferences(rule: SeatingRule, {people, tables, seats, zones, columns}: ReturnType<typeof presetReferenceChoices>) {
  const slots: {label: string; id: string; choices: typeof people; replace: (id: string) => SeatingRule}[] = [];
  if (rule.type === 'FIXED_SEAT') {
    slots.push({label:'固定席', id:rule.params.seatId, choices:seats, replace: seatId => ({...rule, params:{...rule.params, seatId}})},
      {label:'指定人员', id:rule.params.personId, choices:people, replace:personId => ({...rule, params:{...rule.params, personId}})});
  }
  if (rule.type === 'RESTRICT_DOMAIN' || rule.type === 'RESERVED_SEAT_POLICY') {
    // 本场预设也是冻结的版本。改名后原键可能已失效，必须显式选新列，比较值和运算符不变。
    const selector = rule.selector;
    if (selector.kind === 'MATCH') {
      for (const field of new Set(selector.conditions.map(condition => condition.field))) {
        if (!field.startsWith('custom:')) continue;
        slots.push({label:'名单字段', id:field, choices:columns, replace:id => {
          const column = columns.find(item => item.id === id);
          if (!column) return rule;
          return {...rule, selector:{...selector, conditions:selector.conditions.map(condition =>
            condition.field === field ? {...condition,field:column.id} : condition)}};
        }});
      }
    }
    if (rule.selector.kind === 'PERSON') slots.push({label:'适用人员', id:rule.selector.personId, choices:people,
      replace:personId => ({...rule, selector:{kind:'PERSON', personId}})});
  }
  if (rule.type === 'RESTRICT_DOMAIN') {
    for (const field of ['allowedEntityIds','allowedZoneIds'] as const) {
      const values = rule.params[field];
      for (const id of values) slots.push({label:field === 'allowedEntityIds' ? '限定桌台' : '限定分区', id,
        choices:field === 'allowedEntityIds' ? tables : zones, replace:next => ({...rule,
          params:{...rule.params, [field]:[...new Set(values.map(v => v === id ? next : v))]}})});
    }
  }
  if (rule.type === 'RESERVED_SEAT_POLICY') {
    for (const id of rule.params.tableEntityIds) slots.push({label:'保留桌台', id, choices:tables,
      replace:next => ({...rule, params:{...rule.params,
        tableEntityIds:[...new Set(rule.params.tableEntityIds.map(v => v === id ? next : v))]}})});
  }
  return slots;
}
