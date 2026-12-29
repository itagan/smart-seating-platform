import { createUuid } from '../../../shared/uuid';
import { parseColumnNames } from './person-fields';
import { footprintBounds } from '../venue/venue-footprint';
import type { PersonSummary, PlanState, RuleSetV1 } from './seating-types';
import type { VenueFeature } from '../venue/venue-features';
import type { VenueEntity } from '../venue/venue-draft-api';
import { evaluateRuleHits, evaluateRuleSetConflicts } from './seating-rules';
import { projectSeatingState } from './seating-projection';

/**
 * 从表格粘贴的编号用于识别同一行，候选人员另取本次预览专用身份。
 * 编辑或重新排序保留身份；重复、缺项及多余列须先修复再预检。
 */
export function previewRoster(text: string, identities: Map<string,string>, columns = '') {
  const people: PersonSummary[] = [];
  const seen = new Set<string>();
  const {names,errors} = parseColumnNames(columns);
  if (errors.length) return {people,errors,names:[],columnError:true};
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const cells = line.split('\t').map(value => value.trim());
    const [externalId, name, department = '', title = '', vipLevel = '', status = ''] = cells;
    if (!externalId || !name || cells.length > 6 + names.length || seen.has(externalId)) {
      errors.push('第 ' + (index + 1) + ' 行' + (seen.has(externalId) ? '人员编号重复' : '请核对编号、姓名和列数'));
      continue;
    }
    // 固定列缺失时仍从第七列读取，不根据行长移动字段，避免误用职务或等级。
    const customFields = Object.fromEntries(names.map((key,i) => [key,cells[i+6] ?? '']));
    const invalid = names.find(key => customFields[key].length > 120 || /[\u0000-\u001f\u007f-\u009f]/.test(customFields[key]));
    if (invalid) {
      errors.push('第 ' + (index + 1) + ' 行「' + invalid + '」最多 120 字，不能含控制字符。');
      continue;
    }
    seen.add(externalId);
    const personId = identities.get(externalId) ?? createUuid();
    identities.set(externalId, personId);
    people.push({personId, externalId, name, department, title, vipLevel, status, ...(names.length ? {customFields} : {})});
  }
  return {people, errors, names, columnError:false};
}

/** 用两个端点桌组的实际占地包围分区，席位和旋转均沿用会场画布的计算。 */
export function previewZone(id: string, name: string, a: VenueEntity, b: VenueEntity): VenueFeature {
  const start = footprintBounds(a, a.anchors, a.x, a.z, a.rotationY);
  const end = footprintBounds(b, b.anchors, b.x, b.z, b.rotationY);
  const left = Math.min(start.minX, end.minX);
  const right = Math.max(start.maxX, end.maxX);
  const top = Math.min(start.minZ, end.minZ);
  const bottom = Math.max(start.maxZ, end.maxZ);
  return {featureId:id, kind:'ZONE', name, x:(left+right)/2, z:(top+bottom)/2,
    width:right-left, depth:bottom-top, source:{kind:'USER_UNVERIFIED', detail:'活动模板候选分区'}, channelThreshold:null};
}

/** 除常规容量诊断，还检查尚未分座的固定人员是否落在其每条硬限定范围内。 */
export function inspectPreview(plan: PlanState, rules: RuleSetV1) {
  const projection = projectSeatingState(plan);
  const hits = evaluateRuleHits(projection, rules, plan.document);
  const issues = [...evaluateRuleSetConflicts(projection, rules, plan.document)];
  if (plan.people.length > projection.seats.length) {
    issues.push({ruleId:'system-capacity', ruleName:'全场容量', severity:'ERROR',
      message:'全场共 ' + projection.seats.length + ' 席，名单超出 ' + (plan.people.length-projection.seats.length) + ' 人',
      suggestion:'请核对名单或改选容量足够的场馆版本。'});
  }
  const hard = rules.rules.filter(rule => rule.enabled && rule.strength === 'HARD');
  for (const fixed of hard) {
    if (fixed.type !== 'FIXED_SEAT') continue;
    for (const scope of hard) {
      if (scope.type !== 'RESTRICT_DOMAIN') continue;
      const hit = hits[scope.id];
      if (hit.matchedPersonIds.includes(fixed.params.personId) && !hit.matchedSeatIds.includes(fixed.params.seatId)) {
        issues.push({ruleId:fixed.id, ruleName:fixed.name, severity:'ERROR', personId:fixed.params.personId,
          seatId:fixed.params.seatId, message:'固定席「' + fixed.name + '」落在「' + scope.name + '」允许范围外',
          suggestion:'重选固定席或调整限定分区后重新检查。'});
      }
    }
  }
  return {hits, issues};
}
