import type { ProjectedSeat, SeatingProjection } from './seating-projection';
import type { PersonSummary, PlanState, RuleValidationIssue } from './seating-types';

export type PlanChangeTrace = Readonly<{
  added: readonly { person: PersonSummary; toSeat: ProjectedSeat }[];
  moved: readonly { person: PersonSummary; fromSeat: ProjectedSeat | null; fromSeatId: string; toSeat: ProjectedSeat }[];
  returned: readonly { person: PersonSummary; fromSeat: ProjectedSeat | null; fromSeatId: string }[];
  unresolvedConflicts: readonly RuleValidationIssue[];
  unassignedCount: number;
  hasSeatChanges: boolean;
}>;

/**
 * 以稳定 personId 对照基准分配与当前投影，标出本次新增、换座、退回未排与未解决冲突。
 * 同名人员与改编号后仍按 personId 精确匹配；撤销恢复到基准时自动归零。
 */
export function diffPlanChanges(
  baselineAssignments: PlanState['assignments'],
  projection: SeatingProjection,
  people: readonly PersonSummary[],
  conflicts: readonly RuleValidationIssue[],
): PlanChangeTrace {
  const baselineByPerson = new Map(baselineAssignments.map(item => [item.personId, item.seatId]));
  const peopleById = new Map(people.map(person => [person.personId, person]));
  const added: { person: PersonSummary; toSeat: ProjectedSeat }[] = [];
  const moved: { person: PersonSummary; fromSeat: ProjectedSeat | null; fromSeatId: string; toSeat: ProjectedSeat }[] = [];
  const returned: { person: PersonSummary; fromSeat: ProjectedSeat | null; fromSeatId: string }[] = [];

  for (const [personId, toSeat] of projection.seatByPersonId) {
    const person = peopleById.get(personId) ?? toSeat.person;
    if (!person) continue;
    const fromSeatId = baselineByPerson.get(personId);
    if (!fromSeatId) {
      added.push({ person, toSeat });
    } else if (fromSeatId !== toSeat.seatId) {
      moved.push({
        person,
        fromSeat: projection.seatsById.get(fromSeatId) ?? null,
        fromSeatId,
        toSeat,
      });
    }
  }

  for (const [personId, fromSeatId] of baselineByPerson) {
    if (projection.seatByPersonId.has(personId)) continue;
    const person = peopleById.get(personId);
    if (!person) continue;
    returned.push({
      person,
      fromSeat: projection.seatsById.get(fromSeatId) ?? null,
      fromSeatId,
    });
  }

  return {
    added,
    moved,
    returned,
    unresolvedConflicts: conflicts,
    unassignedCount: projection.counts.unassignedPeople,
    hasSeatChanges: added.length > 0 || moved.length > 0 || returned.length > 0,
  };
}
