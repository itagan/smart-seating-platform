import type { PersonSummary, PlanState, ReleaseSummary } from './seating-types';

/**
 * 历史发布快照对比所需最小只读结构，与 seating-api.releaseSnapshot 返回对齐。
 */
export interface ReleaseSnapshotComparable {
  readonly summary: ReleaseSummary;
  readonly document: PlanState['document'];
  readonly people: readonly PersonSummary[];
  readonly assignments: readonly PlanState['assignments'][number][];
}

export interface ReleaseSeatDiffItem {
  readonly personId: string;
  readonly personName: string;
  readonly externalId: string;
  readonly fromSeatLabel?: string;
  readonly toSeatLabel?: string;
}

export interface ReleaseSnapshotDiff {
  readonly baseVersion: number;
  readonly targetVersion: number;
  readonly added: readonly ReleaseSeatDiffItem[];
  readonly moved: readonly ReleaseSeatDiffItem[];
  readonly removed: readonly ReleaseSeatDiffItem[];
  readonly unchangedCount: number;
}

function buildSeatLabels(document: PlanState['document']): Map<string, string> {
  const labels = new Map<string, string>();
  for (const entity of document.entities) {
    for (const anchor of entity.anchors) {
      labels.set(anchor.seatId, `${entity.name} · ${anchor.code}`);
    }
  }
  return labels;
}

/**
 * 计算两个不可变发布快照之间的人员落座差异（新增入座、换座调整、退回未排与保持不变人数）。
 */
export function diffReleaseSnapshots(
  base: ReleaseSnapshotComparable,
  target: ReleaseSnapshotComparable,
): ReleaseSnapshotDiff {
  const baseLabels = buildSeatLabels(base.document);
  const targetLabels = buildSeatLabels(target.document);
  const baseByPerson = new Map(base.assignments.map(a => [a.personId, a.seatId]));
  const targetByPerson = new Map(target.assignments.map(a => [a.personId, a.seatId]));
  const peopleById = new Map<string, PersonSummary>();
  for (const person of base.people) peopleById.set(person.personId, person);
  for (const person of target.people) peopleById.set(person.personId, person);

  const added: ReleaseSeatDiffItem[] = [];
  const moved: ReleaseSeatDiffItem[] = [];
  const removed: ReleaseSeatDiffItem[] = [];
  let unchangedCount = 0;

  const allPersonIds = new Set([...baseByPerson.keys(), ...targetByPerson.keys()]);
  for (const personId of allPersonIds) {
    const fromSeatId = baseByPerson.get(personId);
    const toSeatId = targetByPerson.get(personId);
    const person = peopleById.get(personId);
    const personName = person?.name ?? personId;
    const externalId = person?.externalId ?? '';

    if (!fromSeatId && toSeatId) {
      added.push({ personId, personName, externalId, toSeatLabel: targetLabels.get(toSeatId) ?? toSeatId });
    } else if (fromSeatId && !toSeatId) {
      removed.push({ personId, personName, externalId, fromSeatLabel: baseLabels.get(fromSeatId) ?? fromSeatId });
    } else if (fromSeatId && toSeatId) {
      const fromLabel = baseLabels.get(fromSeatId) ?? fromSeatId;
      const toLabel = targetLabels.get(toSeatId) ?? toSeatId;
      if (fromSeatId === toSeatId && fromLabel === toLabel) {
        unchangedCount += 1;
      } else {
        moved.push({ personId, personName, externalId, fromSeatLabel: fromLabel, toSeatLabel: toLabel });
      }
    }
  }

  return {
    baseVersion: base.summary.versionNumber,
    targetVersion: target.summary.versionNumber,
    added,
    moved,
    removed,
    unchangedCount,
  };
}
