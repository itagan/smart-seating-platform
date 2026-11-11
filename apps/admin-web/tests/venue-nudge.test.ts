import { expect, it } from 'vitest';
import { projectNudge } from '../src/venue/venue-nudge';
import type { VenueEntity } from '../src/venue/venue-draft-api';

const source: VenueEntity = { entityId: 'round-stable', kind: 'ROUND_TABLE', name: '保留名称', x: 5.15, z: 6.25,
  width: 1.8, depth: 1.8, height: .75, templateVersionId: 'round-v1', assetVersionId: null, rotationY: Math.PI / 4,
  locked: false, anchors: [{ slot: 'A', code: '01', x: .8, z: .2, seatId: 'seat-stable', anchorId: 'anchor-stable', locked: true }] };

it('长按由起始几何计算总位移，不累计改写实体或稳定席位身份', () => {
  const frozen = structuredClone(source);
  const first = projectNudge([source], 'ArrowRight', .1, 3);
  const next = projectNudge([source], 'ArrowRight', .1, 4);
  expect(first.ghosts[0]!.pose).toEqual({ name: '保留名称', x: 5.45, z: 6.25, rotationY: Math.PI / 4 });
  expect(next.ghosts[0]!.pose.x).toBe(5.55);
  expect(first.ghosts[0]!.entity).toBe(source);
  expect(first.ghosts[0]!.entity.anchors[0]).toMatchObject({ seatId: 'seat-stable', anchorId: 'anchor-stable', locked: true });
  expect(source).toEqual(frozen);
});
it('混合桌椅和设备保持相对位置；粗步长与负方向仍不引入新席位或身份', () => {
  const podium: VenueEntity = { ...source, entityId: 'podium-stable', kind: 'PODIUM', x: 9.15, anchors: [] };
  const moved = projectNudge([source, podium], 'ArrowUp', 1, 2);
  expect(moved.dx).toBe(0); expect(moved.dz).toBe(-2);
  expect(moved.ghosts.map(item => [item.pose.x, item.pose.z])).toEqual([[5.15, 4.25], [9.15, 4.25]]);
  expect(moved.ghosts.map(item => item.entity.entityId)).toEqual(['round-stable', 'podium-stable']);
  expect(moved.ghosts[1]!.entity.anchors).toEqual([]);
});
