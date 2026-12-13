import type { TemplateDetail, TemplateObject } from '../venue/venue-templates';
import type { PresetSlot, VenueEntity } from '../venue/venue-draft-api';
import type { EventTemplateVersion, PersonSummary, PlanState, RuleSetV1, SeatingRule } from './seating-types';
import { presetChanges, presetReferenceChoices, presetReferences } from './rule-preset-review';
import { projectSeatingState } from './seating-projection';
import { describeConditions } from './person-fields';
import { isVip, matchesSelector } from './rule-matching';

/**
 * 场馆模板的局部键只在同一场馆内有效。计划快照中的实体和锚点则按本场稳定 ID 读取。
 * 声明完整的槽位键，避免用编号、序号、名称或显示位置作为映射依据。
 */
type RoomObject = Omit<TemplateObject,'slots'> & Pick<VenueEntity,'assetVersionId'|'numbering'> & {
  slots: readonly (PresetSlot & {key:string})[];
};
type Source = {
  template: EventTemplateVersion;
  room: Omit<TemplateDetail['snapshot'],'objects'> & {objects:readonly RoomObject[]};
  rules: readonly SeatingRule[];
};
type Keys = Readonly<Record<string,string>>;
export type ImpactReport = {available:false} | {
  available:true; baseline:string; fixed:Source; next?:Source; latest:number; plan: PlanState;
  keys:{entities:Keys; seats:Keys; features:Keys};
  initialRules: RuleSetV1; ruleRevision:number; currentRules:RuleSetV1;
};
type Snapshot = Extract<ImpactReport,{available:true}>;
type Delta = {name:string; detail:string};
type SeatRow = {place:string; person:string; occupied:boolean; locked:boolean; reason:string; removed:boolean};

/**
 * 可读的字段级摘要。来源活动的人员和桌席 ID 不能直接解释成本场姓名或桌号，
 * 只标明这些引用需要核对，条件变化则直接展示原值和新值。
 */
function ruleDetail(entry:ReturnType<typeof presetChanges>[number]) {
  const {before,after} = entry;
  if (!before || !after || entry.label === '顺序调整') return entry.label + '规则';
  const labels: Record<string,string> = {
    personId:'指定人员',seatId:'固定席',allowedZoneIds:'限定分区',allowedEntityIds:'限定桌台',
    tableEntityIds:'保留桌台',requireVip:'嘉宾资格',frontTableCount:'前排桌数',
    department:'部门',strictSameTable:'严格同桌',deptA:'避让部门一',deptB:'避让部门二',
  };
  const fields: string[] = [];
  if (before.name !== after.name) fields.push('名称「' + before.name + '」→「' + after.name + '」');
  if (before.type !== after.type) fields.push('规则类型');
  if ((before.enabled !== false) !== (after.enabled !== false)) fields.push(after.enabled === false ? '停用' : '启用');
  if ((before.strength ?? 'HARD') !== (after.strength ?? 'HARD')) fields.push(after.strength === 'SOFT' ? '改为尽量满足' : '改为必须满足');
  if (before.priorityTier !== after.priorityTier) fields.push('优先级');
  if (before.weight !== after.weight) fields.push('权重');
  const left = 'selector' in before ? before.selector : undefined;
  const right = 'selector' in after ? after.selector : undefined;
  if (left && right && left.kind === 'MATCH' && right.kind === 'MATCH') {
    if (describeConditions(left) !== describeConditions(right) || left.matchMode !== right.matchMode) {
      fields.push(describeConditions(left) + ' → ' + describeConditions(right));
    }
  } else if (left?.kind !== right?.kind || (left?.kind === 'PERSON' && right?.kind === 'PERSON'
    && left.personId !== right.personId) || (left?.kind === 'DEPARTMENT' && right?.kind === 'DEPARTMENT'
    && left.department !== right.department)) fields.push('适用人员');
  const old:Record<string,unknown> = before.params;
  const updated:Record<string,unknown> = after.params;
  for (const key of new Set([...Object.keys(old),...Object.keys(updated)])) {
    if (JSON.stringify(old[key]) === JSON.stringify(updated[key])) continue;
    fields.push((labels[key] ?? key) + (key === 'frontTableCount' ? ' ' + old[key] + ' → ' + updated[key] : ''));
  }
  return '修改规则' + (fields.length ? ' · ' + fields.join('、') : '');
}

function objectChanges(old:RoomObject, item:RoomObject | VenueEntity) {
  const fields = [];
  if (item.kind !== old.kind) fields.push('类型');
  if (item.name !== old.name) fields.push('名称改为「' + item.name + '」');
  if (item.x !== old.x || item.z !== old.z) fields.push('位置');
  if (item.rotationY !== old.rotationY) fields.push('朝向');
  if (item.width !== old.width || item.height !== old.height || item.depth !== old.depth) fields.push('尺寸');
  if (item.templateVersionId !== old.templateVersionId || item.assetVersionId !== old.assetVersionId) fields.push('样式');
  if (item.numbering?.prefix !== old.numbering?.prefix || item.numbering?.start !== old.numbering?.start) fields.push('编号规则');
  return fields;
}

function slotChange(old:PresetSlot, target:PresetSlot) {
  if (old.x !== target.x || old.z !== target.z || old.slot !== target.slot) return '席位调整';
  if (old.code !== target.code) return '席号改为 ' + target.code;
  return '';
}

/** 仅统计已有方案中能明确对应到规则的人员。新版尚未映射的目标另列，不能推断成没有影响。 */
function involves(rule:SeatingRule, person:PersonSummary, table:string) {
  if (rule.enabled === false) return false;
  switch (rule.type) {
    case 'FIXED_SEAT': return person.personId === rule.params.personId;
    case 'RESTRICT_DOMAIN': return matchesSelector(person,rule.selector);
    case 'RESERVED_SEAT_POLICY': return rule.params.tableEntityIds.includes(table);
    case 'VIP_FRONT_TABLES': return isVip(person);
    case 'CLUSTER_BY_DEPARTMENT': return !rule.params.department || person.department === rule.params.department;
    case 'AVOID_PAIRS': return [rule.params.deptA,rule.params.deptB].includes(person.department);
  }
}

/**
 * 模板之间按原始预设比较，活动覆盖按建场时已经映射的规则比较。
 * 将两次比较分开，避免把建场人员、桌席、地区的新 ID 当作人为修改。
 */
export function compareImpact(report:Snapshot) {
  const {fixed, next, keys, plan, currentRules} = report;
  if (!next) return;
  const sameRoom = fixed.template.roomId === next.template.roomId;
  const samePreset = fixed.template.presetName === next.template.presetName;
  const previous = new Map(fixed.room.objects.map(item => [item.key,item]));
  const incoming = new Map(next.room.objects.map(item => [item.key,item]));
  const changes: Delta[] = [];
  const overrides: Delta[] = [];
  const references: Delta[] = [];
  const seats: SeatRow[] = [];
  const removedSeats = new Set<string>();
  const removedTables = new Set<string>();
  const fromRules = {schemaVersion:1 as const,rules:fixed.rules};
  const toRules = {schemaVersion:1 as const,rules:next.rules};
  const ruleChanges = samePreset ? presetChanges(fromRules,toRules) : [
    ...presetChanges(fromRules,{schemaVersion:1,rules:[]}), ...presetChanges({schemaVersion:1,rules:[]},toRules),
  ];
  const affected = new Set<string>();
  for (const entry of ruleChanges) {
    const rule = (entry.before ?? entry.after)!;
    changes.push({name:rule.name,detail:ruleDetail(entry)});
    affected.add(rule.id);
  }
  for (const entry of presetChanges(report.initialRules,currentRules)) {
    const rule = (entry.after ?? entry.before)!;
    overrides.push({name:rule.name, detail:'本场' + ruleDetail(entry) + (affected.has(rule.id) ? ' · 新版也有变化' : '')});
  }

  // 来源新增与本场增加是两件事。跨场馆即使局部键碰巧相同，也只能列为移除和新增。
  for (const old of previous.values()) {
    const target = sameRoom ? incoming.get(old.key) : undefined;
    if (!target) {
      changes.push({name:old.name,detail:'移除物品 · ' + old.slots.length + ' 席'});
      continue;
    }
    const fields = objectChanges(old,target);
    const slots = new Map(target.slots.map(item => [item.key,item]));
    if (old.slots.length !== target.slots.length || old.slots.some(slot => {
      const replacement = slots.get(slot.key);
      return !replacement || slotChange(slot,replacement);
    })) fields.push('席位配置 ' + old.slots.length + ' → ' + target.slots.length + ' 席');
    if (fields.length) changes.push({name:old.name,detail:fields.join('、')});
  }
  for (const item of incoming.values()) {
    if (!sameRoom || !previous.has(item.key)) changes.push({name:item.name,detail:'新增物品 · ' + item.slots.length + ' 席'});
  }
  const roomSize = (room:Source['room']['room'] | PlanState['document']['room']) =>
    room ? [room.width,room.depth,room.height].join(' × ') : '未知';
  if (roomSize(fixed.room.room) !== roomSize(next.room.room)) changes.push({name:'房间尺寸',
    detail:roomSize(fixed.room.room) + ' → ' + roomSize(next.room.room)});
  if (roomSize(fixed.room.room) !== roomSize(plan.document.room)) {
    overrides.push({name:'本场房间尺寸',detail:roomSize(plan.document.room)});
  }

  // 与二维、三维工作台共用投影，显式解锁优先于锚点默认值，人员锁独立生效。
  const projection = projectSeatingState(plan);
  const linkedTables = new Set<string>();
  const linkedSeats = new Set<string>();
  const existing = new Set<string>();
  const relevant = currentRules.rules.filter(rule => affected.has(rule.id));
  for (const table of plan.document.entities) {
    const key = keys.entities[table.entityId];
    const old = previous.get(key);
    const target = old && sameRoom ? incoming.get(key) : undefined;
    const fields = old ? objectChanges(old,table) : ['本场独立物品'];
    if (old) existing.add(key);
    if (target) linkedTables.add(key);
    if (old && !target) removedTables.add(table.entityId);
    const before = new Map(old?.slots.map(item => [item.key,item]));
    const after = new Map(target?.slots.map(item => [item.key,item]));
    const tableChange = target && old ? objectChanges(old,target).join('、') : '';
    let localSlots = old && old.slots.length !== table.anchors.length;
    for (const seat of table.anchors) {
      const seatKey = keys.seats[seat.seatId];
      const base = before.get(seatKey);
      const updated = after.get(seatKey);
      if (old && (!base || slotChange(base,seat))) localSlots = true;
      const removed = !!old && (!target || (!!base && !updated));
      if (removed) removedSeats.add(seat.seatId);
      if (base && updated) linkedSeats.add(seatKey);
      const {person,locked} = projection.seatsById.get(seat.seatId)!;
      if (!person && !locked) continue;
      const reasons = [];
      if (removed) reasons.push(target ? '新版移除席位' : '新版移除桌台');
      else if (!base) reasons.push('本场独立席位，保留');
      else {
        if (tableChange) reasons.push('桌台' + tableChange);
        if (updated && slotChange(base,updated)) reasons.push(slotChange(base,updated));
      }
      if (person) for (const rule of relevant) {
        if (involves(rule,person,table.entityId)) reasons.push('复核「' + rule.name + '」');
      }
      if (reasons.length) seats.push({occupied:!!person,place:table.name + ' · ' + seat.code,
        person:person ? person.name + ' · ' + person.externalId : '空席', locked, removed, reason:reasons.join('、')});
    }
    if (localSlots) fields.push('席位配置');
    if (fields.length) overrides.push({name:table.name,detail:fields.join('、')});
  }
  for (const old of previous.values()) {
    if (!existing.has(old.key)) overrides.push({name:old.name,detail:'本场未采用此来源物品'});
  }
  // 本场规则引用被移除的席位必须单列，不能用同号席位代换。
  const choices = presetReferenceChoices(plan);
  for (const rule of currentRules.rules) {
    for (const slot of presetReferences(rule,choices)) {
      const subject = slot.choices.find(choice => choice.id === slot.id);
      if (!subject || (slot.choices === choices.seats && removedSeats.has(slot.id))
        || (slot.choices === choices.tables && removedTables.has(slot.id))) {
        references.push({name:rule.name,detail:slot.label + '「' + (subject?.name ?? slot.id) + '」失效，需重选'});
      }
    }
  }
  const labels = {PERSON:'人员',SEAT:'固定席',TABLE:'桌台',ZONE:'分区',CONDITION:'人员条件',DEPARTMENT:'部门'};
  for (const binding of next.template.bindings) {
    const kind = binding.kind;
    const mapped = sameRoom && binding.sourceKey && (kind === 'SEAT' || kind === 'TABLE')
      && (kind === 'SEAT' ? linkedSeats : linkedTables).has(binding.sourceKey);
    if (!mapped) references.push({name:binding.ruleName,detail:'新版' + labels[kind] + '需在本场核对映射'});
  }
  seats.sort((a,b) => Number(b.locked)-Number(a.locked) || Number(b.removed)-Number(a.removed));
  return {changes,overrides,references,seats,sameRoom,
    locked:seats.filter(row => row.locked).length, assigned:seats.filter(row => row.occupied).length};
}
