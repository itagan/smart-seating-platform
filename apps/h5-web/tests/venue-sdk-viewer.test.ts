import { describe, expect, it } from 'vitest';
import { buildH5VenueDocument } from '../src/lib/venue-sdk-viewer';
import type { VenueSceneDocument } from '../src/types/seating';
import type { ProjectedSeat } from '../src/lib/seating-projection';

const scene: VenueSceneDocument = {
  schemaVersion: 2,
  sceneId: 'scene-h5',
  coordinateSystem: 'Y_UP_METERS',
  origin: 'NORTHWEST_FLOOR',
  room: {
    roomId: 'room-1',
    name: '主会场',
    width: 24,
    depth: 16,
    height: 5,
    source: { kind: 'SYNTHETIC', detail: 'test' },
  },
  features: [
    {
      featureId: 'zone-a',
      kind: 'ZONE',
      name: 'A区',
      x: 12,
      z: 8,
      width: 20,
      depth: 12,
      source: { kind: 'SYNTHETIC', detail: 'test' },
      channelThreshold: null,
    },
  ],
  entities: [
    {
      entityId: 'rt-1',
      templateVersionId: 'tv-1',
      kind: 'ROUND_TABLE',
      name: '1号圆桌',
      x: 6,
      z: 6,
      rotationY: 0,
      width: 1.8,
      depth: 1.8,
      height: 0.75,
      assetVersionId: null,
      locked: false,
      anchors: [],
    },
    {
      entityId: 'lt-1',
      templateVersionId: 'tv-2',
      kind: 'LONG_TABLE',
      name: '2号长桌',
      x: 14,
      z: 6,
      rotationY: Math.PI / 2,
      width: 2.4,
      depth: 0.8,
      height: 0.75,
      assetVersionId: null,
      locked: false,
      anchors: [],
    },
  ],
};

const seats: ProjectedSeat[] = [
  {
    seatId: 's-1',
    anchorId: 'a-1',
    slot: 'A1',
    code: '01',
    entityId: 'rt-1',
    entityName: '1号圆桌',
    entityKind: 'ROUND_TABLE',
    zoneId: 'zone-a',
    zoneName: 'A区',
    x: 6.9,
    z: 6,
    locked: false,
    disabled: false,
    person: null,
    status: 'occupied',
  },
  {
    seatId: 's-2',
    anchorId: 'a-2',
    slot: 'A2',
    code: '02',
    entityId: 'rt-1',
    entityName: '1号圆桌',
    entityKind: 'ROUND_TABLE',
    zoneId: 'zone-a',
    zoneName: 'A区',
    x: 5.1,
    z: 6,
    locked: true,
    disabled: false,
    person: null,
    status: 'locked',
  },
];

describe('venue-sdk-viewer', () => {
  it('转换 v2 VenueDocument、英文 tableShape、pickable: false 边界与四态映射', () => {
    const { document, seatStates } = buildH5VenueDocument(scene, seats);
    expect(document.schemaVersion).toBe(2);

    const boundaries = document.entities.filter((e) => e.kind === 'boundary');
    expect(boundaries).toHaveLength(2);
    expect(boundaries.every((b) => b.spatial?.pickable === false)).toBe(true);

    const round = document.entities.find((e) => e.id === 'rt-1');
    const rect = document.entities.find((e) => e.id === 'lt-1');
    expect(round?.appearance?.tableShape).toBe('circle');
    expect(rect?.appearance?.tableShape).toBe('rect');

    expect(seatStates.get('s-1')).toEqual({ colorKey: 'assigned' });
    expect(seatStates.get('s-2')).toEqual({ colorKey: 'locked' });
  });
});
