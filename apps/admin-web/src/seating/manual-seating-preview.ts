import { eligibilityIssue } from './rule-candidate';
import { projectSeatingState, type ProjectedSeat, type SeatingProjection } from './seating-projection';
import { evaluateRuleSetConflicts } from './seating-rules';
import type { PlanState, RuleSetV1, RuleValidationIssue } from './seating-types';

export type ManualSeatMove = Readonly<{
  personId: string;
  personName: string;
  fromSeatId: string | null;
  fromSeatCode: string;
  toSeatId: string;
  toSeatCode: string;
  locked: boolean;
  eligibilityError?: string;
}>;

export type ManualChangeImpact = Readonly<{
  kind: 'ASSIGN' | 'SWAP';
  summary: string;
  moves: readonly ManualSeatMove[];
  hardConflicts: readonly RuleValidationIssue[];
  softWarnings: readonly RuleValidationIssue[];
  /** 若存在锁定、禁用、参会资格不符或新增硬规则阻断，给出明确中文原因。 */
  blockedReason?: string;
}>;

function issueSignature(issue: RuleValidationIssue) {
  return `${issue.ruleId}|${issue.personId ?? ''}|${issue.entityId ?? ''}|${issue.seatId ?? ''}|${issue.message}`;
}

function diffRuleImpact(
  plan: PlanState,
  projection: SeatingProjection,
  ruleSet: RuleSetV1,
  nextAssignments: PlanState['assignments'],
) {
  const before = new Set(
    evaluateRuleSetConflicts(projection, ruleSet, plan.document).map(issueSignature),
  );
  const simulated: PlanState = { ...plan, assignments: nextAssignments };
  const after = evaluateRuleSetConflicts(projectSeatingState(simulated), ruleSet, plan.document);
  const introduced = after.filter(issue => !before.has(issueSignature(issue)));
  return {
    hardConflicts: introduced.filter(issue => issue.severity === 'ERROR'),
    softWarnings: introduced.filter(issue => issue.severity === 'WARN'),
  };
}

/**
 * 预览单人入座或移至空席的影响：
 * 核对原席、目标席、锁定状态、参会资格（与自动排座保持同一口径，不自行放开缺席/取消例外）及新增规则冲突。
 */
export function previewManualAssign(
  plan: PlanState,
  projection: SeatingProjection,
  ruleSet: RuleSetV1,
  personId: string,
  targetSeatId: string,
): ManualChangeImpact {
  const person = plan.people.find(item => item.personId === personId);
  const target = projection.seatsById.get(targetSeatId);
  const previous = projection.seatByPersonId.get(personId);
  const personName = person?.name ?? personId;
  const fromCode = previous ? `${previous.entityName}·${previous.code}` : '未排';
  const toCode = target ? `${target.entityName}·${target.code}` : targetSeatId;
  const eligibilityError = person ? eligibilityIssue(person) : '未找到该人员';

  const moves: ManualSeatMove[] = [{
    personId,
    personName,
    fromSeatId: previous?.seatId ?? null,
    fromSeatCode: fromCode,
    toSeatId: targetSeatId,
    toSeatCode: toCode,
    locked: Boolean(previous?.locked || target?.locked),
    ...(eligibilityError ? { eligibilityError } : {}),
  }];

  let blockedReason: string | undefined;
  if (!target) blockedReason = '未找到目标席位。';
  else if (target.disabled) blockedReason = `目标席位 ${target.code} 已停用。`;
  else if (target.locked) blockedReason = `目标席位 ${target.code} 已锁定，请先解锁。`;
  else if (target.person && target.person.personId !== personId) {
    blockedReason = `目标席位 ${target.code} 已被「${target.person.name}」占用，请使用互换或选择空席。`;
  } else if (previous?.locked && previous.seatId !== targetSeatId) {
    blockedReason = `原席位 ${previous.code} 已锁定，无法移动「${personName}」。`;
  } else if (eligibilityError) {
    blockedReason = `「${personName}」${eligibilityError}`;
  }

  const nextAssignments = [
    ...plan.assignments.filter(a => a.personId !== personId && a.seatId !== targetSeatId),
    { personId, seatId: targetSeatId, locked: false },
  ];
  const { hardConflicts, softWarnings } = diffRuleImpact(plan, projection, ruleSet, nextAssignments);
  if (!blockedReason && hardConflicts.length) {
    blockedReason = `违反硬规则「${hardConflicts[0].ruleName}」：${hardConflicts[0].message}`;
  }

  return {
    kind: 'ASSIGN',
    summary: previous
      ? `将「${personName}」从 ${fromCode} 移至 ${toCode}`
      : `将「${personName}」安排到 ${toCode}`,
    moves,
    hardConflicts,
    softWarnings,
    ...(blockedReason ? { blockedReason } : {}),
  };
}

/**
 * 预览两席互换（支持双方都有人，或一席有人一席为空）的影响：
 * 明确双方原席、目标席、锁定状态、资格与新增规则冲突。
 */
export function previewManualSwap(
  plan: PlanState,
  projection: SeatingProjection,
  ruleSet: RuleSetV1,
  seatAId: string,
  seatBId: string,
): ManualChangeImpact {
  const seatA: ProjectedSeat | undefined = projection.seatsById.get(seatAId);
  const seatB: ProjectedSeat | undefined = projection.seatsById.get(seatBId);
  const codeA = seatA ? `${seatA.entityName}·${seatA.code}` : seatAId;
  const codeB = seatB ? `${seatB.entityName}·${seatB.code}` : seatBId;
  const moves: ManualSeatMove[] = [];

  if (seatA?.person) {
    const err = eligibilityIssue(seatA.person);
    moves.push({
      personId: seatA.person.personId,
      personName: seatA.person.name,
      fromSeatId: seatA.seatId,
      fromSeatCode: codeA,
      toSeatId: seatBId,
      toSeatCode: codeB,
      locked: seatA.locked || Boolean(seatB?.locked),
      ...(err ? { eligibilityError: err } : {}),
    });
  }
  if (seatB?.person) {
    const err = eligibilityIssue(seatB.person);
    moves.push({
      personId: seatB.person.personId,
      personName: seatB.person.name,
      fromSeatId: seatB.seatId,
      fromSeatCode: codeB,
      toSeatId: seatAId,
      toSeatCode: codeA,
      locked: seatB.locked || Boolean(seatA?.locked),
      ...(err ? { eligibilityError: err } : {}),
    });
  }

  let blockedReason: string | undefined;
  if (!seatA || !seatB) blockedReason = '未找到要互换的席位。';
  else if (seatA.seatId === seatB.seatId) blockedReason = '请选择两个不同的席位进行互换。';
  else if (seatA.disabled || seatB.disabled) blockedReason = '已停用的席位不能参与互换。';
  else if (seatA.locked || seatB.locked) blockedReason = '已锁定的席位不能直接互换，请先解锁。';
  else if (!seatA.person && !seatB.person) blockedReason = '两个空席无需互换。';
  else {
    const invalidMove = moves.find(m => m.eligibilityError);
    if (invalidMove) blockedReason = `「${invalidMove.personName}」${invalidMove.eligibilityError}`;
  }

  const nextAssignments = plan.assignments.filter(a => a.seatId !== seatAId && a.seatId !== seatBId);
  if (seatA?.person) nextAssignments.push({ seatId: seatBId, personId: seatA.person.personId, locked: false });
  if (seatB?.person) nextAssignments.push({ seatId: seatAId, personId: seatB.person.personId, locked: false });

  const { hardConflicts, softWarnings } = diffRuleImpact(plan, projection, ruleSet, nextAssignments);
  if (!blockedReason && hardConflicts.length) {
    blockedReason = `违反硬规则「${hardConflicts[0].ruleName}」：${hardConflicts[0].message}`;
  }

  return {
    kind: 'SWAP',
    summary: `互换 ${codeA}（${seatA?.person?.name ?? '空席'}）↔ ${codeB}（${seatB?.person?.name ?? '空席'}）`,
    moves,
    hardConflicts,
    softWarnings,
    ...(blockedReason ? { blockedReason } : {}),
  };
}
