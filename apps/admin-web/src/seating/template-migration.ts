import type { ImpactReport } from './template-impact';
import type { PlanState, RuleSetV1, RuleValidationIssue, SeatingRule } from './seating-types';
import { crossEventFields, mapCrossEventRules, unmappedPresetFields, validMapping } from './cross-event-rule-mapping';
import { projectSeatingState } from './seating-projection';

/** 迁移选择只携带固定版本、基线与选择结果。几何、席位锁和名单均从服务端重建。 */
export type MigrationSource = Extract<ImpactReport,{available:true}>;
export type MigrationInput = {
  version:number; planRevision:number; ruleRevision:number; followRoom:boolean;
  adoptKeys:string[]; removeIds:string[]; moves:{personId:string; seatId:string}[]; ruleSet:RuleSetV1|null;
};
export type MigrationPreview = {
  document:PlanState['document']; assignments:PlanState['assignments']; displaced:string[];
  capacity:number; issues:RuleValidationIssue[];
};

/** 终审以输入副本和服务端指纹组成，采纳时不能从仍可编辑的表单重新取值。 */
export type MigrationSelection = {name:string; baseline:string; candidate:MigrationInput; followRules:string[]};
export type MigrationReview = {preview:MigrationPreview; fingerprint:string};
export type MigrationCommand = {commandId:string; selection:MigrationSelection; fingerprint:string};
export type MigrationReceipt = {commandId:string; name:string; planId:string; draftId:string; version:number};
export type MigrationActions = {
  review:(selection:MigrationSelection) => Promise<MigrationReview>;
  apply:(command:MigrationCommand) => Promise<MigrationReceipt>;
  enter:(receipt:MigrationReceipt) => Promise<void>;
};

type ObjectOption = {id:string; local:string; incoming:string; removeId?:string; adoptKey?:string; locked:number; assigned:number};

/**
 * 只有同一场馆模板中的既有键才能配成一行。跨场馆的同号桌须分别选择移除和新增。
 * 建场后自行新增且没有来源键的物品始终保留，不参与批量跟随。
 */
export function layoutOptions(source:MigrationSource) {
  const {plan,keys,fixed,next} = source;
  const rows:ObjectOption[] = [];
  if (!next) return rows;
  const projection = projectSeatingState(plan);
  const same = fixed.template.roomId === next.template.roomId;
  const remaining = new Map(next.room.objects.map(item => [item.key,item]));
  for (const table of plan.document.entities) {
    const key = keys.entities[table.entityId];
    if (!key) continue;
    const item = same ? remaining.get(key) : undefined;
    if (item) remaining.delete(key);
    const places = table.anchors.map(a => projection.seatsById.get(a.seatId)!);
    rows.push({id:'local:' + table.entityId,local:table.name + ' · ' + places.length + ' 席',
      incoming:item ? item.name + ' · ' + item.slots.length + ' 席' : '移除',
      adoptKey:item?.key,removeId:item ? undefined : table.entityId,
      assigned:places.filter(s => !!s.person).length,locked:places.filter(s => s.locked).length});
  }
  for (const item of remaining.values()) rows.push({id:'new:' + item.key,local:'不新增',
    incoming:item.name + ' · ' + item.slots.length + ' 席',adoptKey:item.key,assigned:0,locked:0});
  return rows.sort((a,b) => b.locked-a.locked);
}

export function layoutRequest(source:MigrationSource, rows:ObjectOption[], selection:Set<string>, followRoom:boolean):MigrationInput {
  const chosen = rows.filter(row => selection.has(row.id));
  return {version:source.next!.template.version,planRevision:source.plan.planRevision,ruleRevision:source.ruleRevision,
    followRoom,adoptKeys:chosen.flatMap(row => row.adoptKey ?? []),removeIds:chosen.flatMap(row => row.removeId ?? []),
    moves:[],ruleSet:null};
}

type RuleOption = {id:string; local?:SeatingRule; incoming?:SeatingRule};

/** 同一规则若已在本场修改则保留两个版本供用户取舍。没有本场版本时，默认跳过新增。 */
export function ruleOptions(source:MigrationSource) {
  const rows = new Map<string,RuleOption>();
  // 预设更换后同号规则也不代表同一业务来源，必须分别核对新增与移除。
  const same = source.fixed.template.presetName === source.next?.template.presetName;
  for (const local of source.currentRules.rules) {
    const id = same ? local.id : 'local:' + local.id;
    rows.set(id,{id,local});
  }
  for (const incoming of source.next?.rules ?? []) {
    const id = same ? incoming.id : 'new:' + incoming.id;
    rows.set(id,{...rows.get(id),id,incoming});
  }
  return [...rows.values()];
}

/**
 * 混合采用以本场顺序为准，新增规则排在末尾。全部跟随时采用新版完整顺序。
 * 只有保留本场规则才可沿用原映射。引用不存在时必须重选，切换来源不能串用映射。
 */
export function migrationRules(source:MigrationSource, target:PlanState, selected:Set<string>) {
  const options = ruleOptions(source);
  const byRule = new Map<SeatingRule,string>();
  const chosen = options.flatMap(row => {
    const rule = selected.has(row.id) ? row.incoming : row.local;
    if (!rule) return [];
    byRule.set(rule,row.id);
    return [rule];
  });
  const rules:RuleSetV1 = {schemaVersion:1,rules:selected.size === options.length ? source.next!.rules : chosen};
  const origins = rules.rules.map(rule => byRule.get(rule)!);
  const seen = new Set<string>();
  const conflicts:string[] = [];
  for (const rule of rules.rules) {
    if (seen.has(rule.id)) conflicts.push(rule.name);
    seen.add(rule.id);
  }
  const people = new Map(target.people.map(p => [p.personId,p.name + ' · ' + p.externalId]));
  const fields = crossEventFields(rules,target).map(item => {
    const rule = rules.rules[item.ruleIndex];
    const rowId = origins[item.ruleIndex];
    const incoming = selected.has(rowId);
    const path = item.path;
    let raw = item.source;
    if (path.at(-1) === 'field' && 'selector' in rule && rule.selector.kind === 'MATCH') {
      raw = rule.selector.conditions[Number(path[2])].field;
    }
    const choices = path.at(-1) === 'personId'
      ? item.choices?.map(choice => ({...choice,name:people.get(choice.id) ?? choice.name})) : item.choices;
    const initial = incoming || (choices && !choices.some(choice => choice.id === raw)) ? '' : raw;
    return {...item,rowId,choices,initial,incoming,key:JSON.stringify([incoming,item.key])};
  });
  return {rules,fields,origins,conflicts,unsupported:unmappedPresetFields(rules)};
}

/**
 * 旧方案允许空的条件比较值，原样保留时无需重填。采用新版时一律重新确认。
 * 待处理清单与候选共用字段筛选和可选项校验，不能按显示名称推断引用有效。
 */
export function migrationMapping(config:ReturnType<typeof migrationRules>, edits:Record<string,string>) {
  const values:Record<string,string> = {};
  const fields = config.fields.filter(field => {
    values[field.key] = edits[field.key] ?? field.initial;
    return field.incoming || field.choices || field.initial || values[field.key];
  });
  const missing = fields.filter(field => !validMapping(field, values[field.key]));
  const rules = config.conflicts.length || config.unsupported.length || missing.length
    ? null : mapCrossEventRules(config.rules,fields,values);
  return {missing,rules};
}
