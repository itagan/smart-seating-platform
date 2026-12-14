import { ruleOverlaps } from './rule-overlap';
import type { SeatingProjection } from './seating-projection';
import { evaluateRuleHits, evaluateRuleSetConflicts } from './seating-rules';
import type { PlanState, ReleaseSummary, RuleSetV1, RuleValidationIssue } from './seating-types';

export type PublishMode = 'FIRST_PUBLISH' | 'REPUBLISH_SAME_PLAN' | 'SWITCH_PLAN';
export type ValidationSourceKind = 'SERVER_SYNCED' | 'SERVER_STALE' | 'LOCAL_ONLY' | 'UNSAVED';

export type PublishRiskItem = Readonly<{
  code: string;
  message: string;
  ruleId?: string;
  seatId?: string;
  personId?: string;
}>;

export type PublishPreflight = Readonly<{
  mode: PublishMode;
  planName: string;
  planRevision: number;
  assignedCount: number;
  totalSeats: number;
  unassignedCount: number;
  liveVersionLabel: string;
  ruleRevision: number;
  validationSource: ValidationSourceKind;
  validationSourceLabel: string;
  blockers: readonly PublishRiskItem[];
  warnings: readonly PublishRiskItem[];
  canPublish: boolean;
}>;

const VALIDATION_SOURCE_LABELS: Readonly<Record<ValidationSourceKind, string>> = {
  SERVER_SYNCED: '服务端已校验（最新）',
  SERVER_STALE: '旧校验已过期（座次或规则已变化）',
  LOCAL_ONLY: '仅本地分析（尚未执行服务端校验）',
  UNSAVED: '规则草稿未保存',
};

/**
 * 汇总发布前核对清单：
 * 严格遵循现行产品与服务端契约区分阻断与提醒——
 * 仅规则未保存/未就绪与硬规则冲突（ERROR）阻断发布；
 * 未排人员、软偏好（WARN）、旧校验过期与本地范围分析仅作提醒，不擅自升级为发布禁令。
 */
export function buildPublishPreflight(input: {
  plan: PlanState;
  projection: SeatingProjection;
  liveRelease?: ReleaseSummary;
  livePlanName?: string;
  ruleSet: RuleSetV1;
  ruleRevision: number;
  ruleBaselineReady: boolean;
  ruleSyncStatus: string;
  serverValidationIssues?: readonly RuleValidationIssue[];
  validationStale: boolean;
}): PublishPreflight {
  const {
    plan,
    projection,
    liveRelease,
    livePlanName,
    ruleSet,
    ruleRevision,
    ruleBaselineReady,
    ruleSyncStatus,
    serverValidationIssues,
    validationStale,
  } = input;

  const mode: PublishMode = !liveRelease
    ? 'FIRST_PUBLISH'
    : liveRelease.planId === plan.planId
      ? 'REPUBLISH_SAME_PLAN'
      : 'SWITCH_PLAN';

  const liveVersionLabel = liveRelease
    ? `v${liveRelease.versionNumber} · ${livePlanName || liveRelease.planId} r${liveRelease.planRevision}`
    : '首次发布（当前无查座生效版本）';

  const rulesPending = !ruleBaselineReady || !['synced', 'local-only'].includes(ruleSyncStatus);
  const validationSource: ValidationSourceKind = rulesPending
    ? 'UNSAVED'
    : serverValidationIssues !== undefined
      ? 'SERVER_SYNCED'
      : validationStale
        ? 'SERVER_STALE'
        : 'LOCAL_ONLY';

  const blockers: PublishRiskItem[] = [];
  const warnings: PublishRiskItem[] = [];

  if (rulesPending) {
    blockers.push({ code: 'RULES_UNSAVED', message: '规则尚未读取完成或仍有未保存改动，请先保存规则。' });
  }

  const effectiveIssues = serverValidationIssues
    ?? evaluateRuleSetConflicts(projection, ruleSet, plan.document);

  for (const issue of effectiveIssues) {
    const item: PublishRiskItem = {
      code: issue.severity === 'ERROR' ? 'HARD_RULE_CONFLICT' : 'RULE_WARN',
      message: `${issue.ruleName}：${issue.message}`,
      ...(issue.ruleId ? { ruleId: issue.ruleId } : {}),
      ...(issue.seatId ? { seatId: issue.seatId } : {}),
      ...(issue.personId ? { personId: issue.personId } : {}),
    };
    if (issue.severity === 'ERROR') blockers.push(item);
    else warnings.push(item);
  }

  if (projection.counts.unassignedPeople > 0) {
    warnings.push({
      code: 'UNASSIGNED_PEOPLE',
      message: `仍有 ${projection.counts.unassignedPeople} 名应排人员未入座（允许作为草稿/阶段版本发布）。`,
    });
  }

  if (validationSource === 'SERVER_STALE') {
    warnings.push({
      code: 'VALIDATION_STALE',
      message: '座次或规则在最近一次服务端校验后发生变化，建议重新执行服务端校验。',
    });
  }

  const hits = evaluateRuleHits(projection, ruleSet, plan.document);
  const overlaps = ruleOverlaps(ruleSet, hits, plan.people, projection);
  for (const overlap of overlaps) {
    const shortfall = Math.max(0, overlap.people.length - overlap.capacity);
    warnings.push({
      code: 'LOCAL_OVERLAP',
      message: `本地范围核对：${overlap.limits.map(r => r.name).join(' + ')} 共同可用席缺 ${shortfall} 席。`,
      ruleId: overlap.limits[0]?.id,
    });
  }

  return {
    mode,
    planName: plan.name,
    planRevision: plan.planRevision,
    assignedCount: projection.counts.assignedPeople,
    totalSeats: projection.counts.totalSeats,
    unassignedCount: projection.counts.unassignedPeople,
    liveVersionLabel,
    ruleRevision,
    validationSource,
    validationSourceLabel: VALIDATION_SOURCE_LABELS[validationSource],
    blockers,
    warnings,
    canPublish: blockers.length === 0,
  };
}
