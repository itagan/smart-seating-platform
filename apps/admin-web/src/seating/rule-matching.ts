import { inside as sdkInside } from '@itagan/venue-engine/geometry';
import type { DraftState } from '../venue/venue-draft-api';
import { pointInVenueFeature } from '../../../shared/spatial-feature-projection';
import type { ProjectedSeat, SeatingProjection } from './seating-projection';
import type { PersonSummary, RuleCondition, RulePersonSelector, RuleSetV1, SeatingRule } from './seating-types';

/**
 * 已保存的旧规则可能省略启用标记、强度和软目标数值。
 * 前两项与 Java 诊断的默认值一致。后两项只在本次计算中兜底，避免使用 NaN 比较，
 * 不改写原始 JSON、模板版本或供提交核对的规则修订。
 */
export function enabledTrialRules(ruleSet:RuleSetV1):SeatingRule[] {
  return ruleSet.rules.filter(r => r.enabled !== false).map(rule => ({
    ...rule,
    enabled:true,
    strength:rule.strength ?? 'HARD',
    priorityTier:Number.isFinite(rule.priorityTier) ? rule.priorityTier : 1,
    weight:Number.isFinite(rule.weight) ? rule.weight : 100,
  }));
}

/** 选择器命中、区域和前排顺序由诊断与试排共用，保持与服务端语义一致。 */
export function isVip(person: PersonSummary): boolean {
  const level = (person.vipLevel || '').trim().toUpperCase();
  return level !== '' && level !== 'NONE' && level !== 'NORMAL' && level !== 'STANDARD'
    && level !== '普通' && level !== '一般' && level !== '无';
}

export function tableCenterZ(seats: readonly ProjectedSeat[]): number {
  if (!seats.length) return Number.POSITIVE_INFINITY;
  // 按 0.1mm（1e-4）取整，消除三角函数浮点末位误差导致的同行桌台排序与服务端不一致。
  const avg = seats.reduce((sum, seat) => sum + seat.z, 0) / seats.length;
  return Math.round(avg * 10000) / 10000;
}

function evalCondition(person: PersonSummary, cond: RuleCondition): boolean {
  const target = cond.value.trim();
  const field = cond.field;
  let raw: string;
  if (field === 'department' || field === 'title' || field === 'vipLevel' || field === 'status') {
    raw = person[field] ?? '';
  } else {
    // 缺值不能因“不等于”获得资格。空目标只允许旧的内置字段语义。
    const name = field.slice('custom:'.length);
    if (!field.startsWith('custom:') || !target || !person.customFields || !Object.hasOwn(person.customFields, name)) return false;
    raw = person.customFields[name];
    if (!raw.trim()) return false;
  }
  if (!target) return true;
  if (cond.op === 'EQUALS') return raw.toLowerCase() === target.toLowerCase();
  if (cond.op === 'NOT_EQUALS') return raw.toLowerCase() !== target.toLowerCase();
  return raw.toLowerCase().includes(target.toLowerCase());
}

export function matchesSelector(person: PersonSummary, selector: RulePersonSelector): boolean {
  if (selector.kind === 'ALL') return true;
  if (selector.kind === 'VIP') return isVip(person);
  if (selector.kind === 'DEPARTMENT') return person.department === selector.department;
  if (selector.kind === 'PERSON') return person.personId === selector.personId;
  if (!selector.conditions.length) return false;
  return selector.matchMode === 'ALL'
    ? selector.conditions.every(c => evalCondition(person, c))
    : selector.conditions.some(c => evalCondition(person, c));
}

export function resolveZoneEntityIds(
  zoneIds: readonly string[],
  document?: DraftState['document'] | null,
): Set<string> {
  const result = new Set<string>();
  if (!document || !zoneIds.length) return result;
  const zoneSet = new Set(zoneIds);
  const zones = document.features.filter(f => f.kind === 'ZONE' && zoneSet.has(f.featureId));
  if (!zones.length) return result;
  for (const entity of document.entities) {
    if (!entity.anchors.length) continue;
    /* 委托 shared/spatial-feature-projection（底层使用 SDK inside()），精确排除凹多边形凹口外侧实体。 */
    if (zones.some(zone => pointInVenueFeature(entity.x, entity.z, zone, sdkInside, 0))) {
      result.add(entity.entityId);
    }
  }
  return result;
}

function compareTableKey(left: string, right: string) {
  // 与服务端 String.compareTo 保持一致，同深度的前排边界在不同语言环境下也稳定。
  return left < right ? -1 : left > right ? 1 : 0;
}

export function orderedTablesFromProjection(projection: SeatingProjection) {
  const byTable = new Map<string, ProjectedSeat[]>();
  for (const seat of projection.seats) {
    const list = byTable.get(seat.entityId) ?? [];
    list.push(seat);
    byTable.set(seat.entityId, list);
  }
  return Array.from(byTable.entries())
    .map(([entityId, seats]) => ({
      entityId,
      entityName: seats[0]?.entityName ?? entityId,
      centerZ: tableCenterZ(seats),
      seats,
    }))
    .sort((a, b) => a.centerZ - b.centerZ || compareTableKey(a.entityName, b.entityName) || compareTableKey(a.entityId, b.entityId));
}
