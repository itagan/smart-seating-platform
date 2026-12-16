import { describe, expect, it } from 'vitest';
import { diffReleaseSnapshots, type ReleaseSnapshotComparable } from '../src/seating/release-diff';

function makeSnapshot(versionNumber: number, assignments: { personId: string; seatId: string }[]): ReleaseSnapshotComparable {
  return {
    summary: {
      releaseId: `rel-${versionNumber}`,
      planId: 'plan-1',
      planRevision: versionNumber,
      planVersionId: `pv-${versionNumber}`,
      versionNumber,
      name: `v${versionNumber}`,
      seatCount: 2,
      assignedCount: assignments.length,
      publishedBy: 'editor',
      publishedAt: '2026-12-16T00:00:00Z',
    },
    document: {
      schemaVersion: 2,
      sceneId: 'scene-1',
      coordinateSystem: 'Y_UP_METERS',
      origin: 'NORTHWEST_FLOOR',
      room: { roomId: 'r1', name: '主厅', width: 20, depth: 12, height: 4, source: { kind: 'SYNTHETIC', detail: 'test' } },
      features: [],
      entities: [
        {
          entityId: 't1',
          templateVersionId: 'p1',
          kind: 'ROUND_TABLE',
          name: '01号圆桌',
          x: 5,
          z: 5,
          rotationY: 0,
          width: 1.8,
          depth: 1.8,
          height: 0.75,
          assetVersionId: null,
          locked: false,
          anchors: [
            { seatId: 's1', anchorId: 'a1', slot: '1', code: 'A01', x: 0, z: 1, locked: false },
            { seatId: 's2', anchorId: 'a2', slot: '2', code: 'A02', x: 1, z: 0, locked: false },
          ],
        },
      ],
    },
    people: [
      { personId: 'p1', externalId: 'E01', name: '张三', department: '研发', title: '工程师', vipLevel: 'NONE', status: 'CONFIRMED' },
      { personId: 'p2', externalId: 'E02', name: '李四', department: '市场', title: '经理', vipLevel: 'VIP', status: 'CONFIRMED' },
      { personId: 'p3', externalId: 'E03', name: '王五', department: '市场', title: '专员', vipLevel: 'NONE', status: 'CONFIRMED' },
    ],
    assignments: assignments.map(a => ({ ...a, locked: false })),
  };
}

describe('release-diff', () => {
  it('能准确对比两个发布快照的新增入座、换座调整、退回未排与保持不变人数', () => {
    const v1 = makeSnapshot(1, [
      { personId: 'p1', seatId: 's1' },
      { personId: 'p2', seatId: 's2' },
    ]);
    const v2 = makeSnapshot(2, [
      { personId: 'p1', seatId: 's1' },
      { personId: 'p3', seatId: 's2' },
    ]);

    const diff = diffReleaseSnapshots(v1, v2);
    expect(diff.baseVersion).toBe(1);
    expect(diff.targetVersion).toBe(2);
    expect(diff.unchangedCount).toBe(1);
    expect(diff.added).toEqual([{ personId: 'p3', personName: '王五', externalId: 'E03', toSeatLabel: '01号圆桌 · A02' }]);
    expect(diff.removed).toEqual([{ personId: 'p2', personName: '李四', externalId: 'E02', fromSeatLabel: '01号圆桌 · A02' }]);
    expect(diff.moved).toEqual([]);
  });
});
