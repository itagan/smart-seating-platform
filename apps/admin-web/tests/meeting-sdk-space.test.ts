import { describe, expect, it } from 'vitest';
import { type VenueDocument } from '@itagan/venue-engine';
import { VenueError } from '@itagan/venue-engine/scene';
import {
  checkMeetingClearance,
  checkMeetingSightlines,
  describeSdkError,
} from '../sdk-validation/src/meeting-sdk-space';

function makeDoc(entities: VenueDocument['entities']): VenueDocument {
  return {
    id: 'doc-1',
    name: '测试厅',
    schemaVersion: 2,
    coordinates: {
      unit: 'm',
      up: 'Y',
      plane: 'XZ',
      rotation: 'clockwise-degrees',
    },
    room: { width: 20, depth: 12, height: 4, origin: 'northwest-floor' },
    floors: [{ id: 'f-1', name: '主厅', elevation: 0 }],
    entities,
    seats: [],
  };
}

describe('meeting-sdk-space', () => {
  it('检测过近或重叠实体，忽略背景边界', () => {
    const doc = makeDoc([
      {
        id: 'room:f-1',
        floorId: 'f-1',
        name: '',
        kind: 'boundary',
        position: { x: 10, y: 0, z: 6 },
        width: 20,
        depth: 12,
        height: 0,
        rotation: 0,
        spatial: { pickable: false },
      },
      {
        id: 't-1',
        floorId: 'f-1',
        name: '1号桌',
        kind: 'table',
        position: { x: 5, y: 0, z: 5 },
        width: 2,
        depth: 1,
        height: 0.75,
        rotation: 0,
      },
      {
        id: 't-2',
        floorId: 'f-1',
        name: '2号桌',
        kind: 'table',
        position: { x: 7.3, y: 0, z: 5 },
        width: 2,
        depth: 1,
        height: 0.75,
        rotation: 0,
      },
    ]);
    const tight = checkMeetingClearance(doc, 0.6);
    expect(tight).toHaveLength(1);
    expect(tight[0].aId).toBe('t-1');
    expect(tight[0].bId).toBe('t-2');
    expect(checkMeetingClearance(doc, 0.2)).toHaveLength(0);
  });

  it('检测柱体/物体对显式视线的遮挡', () => {
    const doc = makeDoc([
      {
        id: 'pillar-1',
        floorId: 'f-1',
        name: '立柱',
        kind: 'stage',
        position: { x: 10, y: 0, z: 5 },
        width: 1,
        depth: 1,
        height: 3.5,
        rotation: 0,
      },
    ]);
    const blocked = checkMeetingSightlines(doc, [
      {
        id: 'eye-to-stage',
        floorId: 'f-1',
        from: { x: 5, y: 1.2, z: 5 },
        to: { x: 15, y: 1.5, z: 5 },
      },
    ]);
    expect(blocked).toHaveLength(1);
    expect(blocked[0].blockerId).toBe('pillar-1');
  });

  it('分类映射 VenueError 并识别非 SDK 错误', () => {
    const locked = describeSdkError(
      new VenueError('PART_LOCKED', 'locked', { layerId: 'layer-bg' }),
    );
    expect(locked).toEqual({
      code: 'PART_LOCKED',
      layerId: 'layer-bg',
      message: '目标所在图层（layer-bg）已锁定，请先解锁后再编辑',
    });

    const stale = describeSdkError(
      new VenueError('REVISION_MISMATCH', 'stale'),
    );
    expect(stale?.code).toBe('REVISION_MISMATCH');

    expect(describeSdkError(new Error('plain'))).toBeNull();
  });
});
