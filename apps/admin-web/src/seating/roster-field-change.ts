import { parseColumnNames } from './person-fields';
import type { PersonSummary, PlanState } from './seating-types';

/**
 * 只传字段差异。空来源表示新增，空目标仅由删除操作生成。
 * 字段值通过稳定人员 ID 提交，显示编号只用于将粘贴行对应到当前活动的人。
 */
export type FieldChange = Readonly<{
  planId: string; baseRevision: number; source: string; target: string;
  values: readonly {personId: string; value: string}[];
}>;
export type FieldPreview = Readonly<{
  baseline: string; plans: number; filledBefore: number; filledAfter: number; changedValues: number;
  references: readonly {
    planId: string; planName: string; ruleRevision: number; ruleId: string; ruleName: string;
    enabled: boolean; before: number; after: number;
  }[];
  blocked: boolean;
}>;
export type FieldConfirmation = { commandId: string; baseline: string; change: FieldChange };
export type FieldReceipt = Pick<FieldConfirmation,'commandId'> & Pick<FieldChange,'source'|'target'> &
  Pick<FieldPreview,'changedValues'|'plans'> & { migratedPlans: number };

/**
 * 严格校验编号和两列边界。完全校验通过才覆盖编辑区，空行不清空任何人。
 */
export function parseFieldPaste(people: readonly PersonSummary[], raw: string) {
  const ids = new Map(people.map(person => [person.externalId, person.personId]));
  const updates = new Map<string,string>();
  raw.split(/\r?\n/).forEach((line,index) => {
    if (!line.trim()) return;
    const cells = line.split('\t');
    const row = '第 ' + (index + 1) + ' 行';
    if (cells.length !== 2) throw new Error(row + '需要编号、字段值两列，请从表格复制。');
    const id = ids.get(cells[0].trim());
    if (!id) throw new Error(row + '的编号不在本场名单。');
    if (updates.has(id)) throw new Error(row + '的编号重复。');
    const value = cells[1].trim();
    if (value.length > 120 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
      throw new Error(row + '的文本不能超过 120 字或含控制字符。');
    }
    updates.set(id,value);
  });
  if (!updates.size) throw new Error('请先粘贴编号和字段值。');
  return updates;
}

/**
 * 单列模式与建场导入使用同一命名规则。改名保留未编辑值，不能用空名称隐式删除。
 */
export function prepareFieldChange(plan: Pick<PlanState, "planId" | "planRevision" | "people">, source: string, name: string, remove: boolean,
  edits: ReadonlyMap<string,string>): FieldChange {
  const columns = Object.keys(plan.people[0]?.customFields ?? {});
  if (!plan.people.length) throw new Error('本场尚无人员，请先登记名单。');
  if (source && !columns.includes(source)) throw new Error('原字段已不存在，请重新选择。');
  const target = remove ? '' : name.trim();
  if (!remove) {
    if (!target || /[,，、\t]/.test(target)) throw new Error('请填写一个字段名称。');
    if (!source && columns.length >= 12) throw new Error('最多登记 12 个自定义字段。');
    if (target !== source && columns.includes(target)) throw new Error('本场已有同名字段，请更换名称。');
    const error = parseColumnNames(target).errors[0];
    if (error) throw new Error(error.replace(/^第 7 列/,'字段名'));
  } else if (!source) throw new Error('请选择要删除的字段。');
  const values: {personId:string; value:string}[] = [];
  const roster = new Map(plan.people.map(person => [person.personId,person]));
  if (!remove) for (const [personId, text] of edits) {
    const person = roster.get(personId);
    if (!person) throw new Error('本场名单已变化，请重新核对编号。');
    const value = text.trim();
    if (value !== (person.customFields?.[source] ?? '')) values.push({personId,value});
  }
  if (source === target && !values.length) throw new Error('字段名和人员值均未变化。');
  return {planId:plan.planId, baseRevision:plan.planRevision, source, target, values};
}
