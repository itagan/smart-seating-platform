import type { PersonSummary, RuleConditionField, RulePersonSelector } from './seating-types';

/** 固定字段沿用原有键。自定义列的显示名也是本场引用键，改名时同步迁移，跨活动必须显式重选。 */
const builtIns = [
  {id:'department', name:'部门'}, {id:'title', name:'职务'},
  {id:'vipLevel', name:'嘉宾等级'}, {id:'status', name:'状态'},
] as const;
const reserved = new Set(['编号','姓名','VIP等级','personId','externalId','name','constructor','prototype',
  ...builtIns.flatMap(field => [field.id,field.name])]);

/** 列名白名单与 PersonFields.java 同步。空项也报错，防止后续列错位。 */
export function parseColumnNames(raw: string): {names: string[]; errors: string[]} {
  const names = raw.trim() ? raw.split(/[,，、\t]/).map(s => s.trim()) : [];
  const errors: string[] = [];
  if (names.length > 12) return {names:[], errors:['最多登记 12 个自定义字段。']};
  names.forEach((name,i) => {
    const label = '第 ' + (7+i) + ' 列';
    if (!/^[A-Za-z0-9一-鿿][A-Za-z0-9一-鿿_-]{0,23}$/.test(name)) {
      errors.push(label + '需填写 1–24 位列名，以中文、字母或数字开头，可含下划线和短横线。');
    } else if (reserved.has(name) || names.indexOf(name) !== i) {
      errors.push(label + '「' + name + '」与已有字段重名或为保留名。');
    }
  });
  return {names,errors};
}

/** 各行列集一致。空字符串也保留列定义，不能通过扫描非空属性推断列名。 */
export function conditionFields(people: readonly PersonSummary[]): {id: RuleConditionField; name: string}[] {
  return [...builtIns, ...Object.keys(people[0]?.customFields ?? {}).sort().map(name => ({
    id: `custom:${name}` as const, name,
  }))];
}

/** 映射面板、规则摘要和发布依据使用相同中文列名。 */
export function fieldLabel(field: RuleConditionField): string {
  return builtIns.find(item => item.id === field)?.name ?? field.replace(/^custom:/,'');
}

/** 仅从冻结的选择器读取，发布回看时不能查询当前活动的列名或值。 */
export function describeConditions(selector: RulePersonSelector): string {
  if (selector.kind !== 'MATCH') return '';
  const operations = {EQUALS:'等于', NOT_EQUALS:'不等于', CONTAINS:'包含'};
  return selector.conditions.map(({field,op,value}) => {
    if (!value.trim()) return fieldLabel(field) + (field.startsWith('custom:') ? ' 待填比较值' : ' 不限');
    return fieldLabel(field) + ' ' + operations[op] + '「' + value + '」';
  }).join(selector.matchMode === 'ALL' ? ' 且 ' : ' 或 ');
}
