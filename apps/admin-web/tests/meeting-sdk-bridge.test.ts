import { describe, expect, it } from 'vitest';
import { viewToVenueDocument } from '../src/venue/meeting-sdk-bridge';
import type { VenueView } from '../src/venue/venue-view-projection';

const sampleView: VenueView = {
  room: { name: '主厅', width: 20, depth: 12, height: 5 },
  objectCount: 2,
  seatCount: 1,
  featureCount: 1,
  preview: false,
  features: [
    {
      renderKey: 'zone-1',
      businessId: 'zone-1',
      kind: 'ZONE',
      name: 'VIP 区',
      x: 10,
      z: 6,
      width: 12,
      depth: 8,
      preview: false,
      muted: false,
      removing: false,
    },
  ],
  objects: [
    {
      entityId: 'rt-1',
      businessId: 'rt-1',
      minX: 5,
      maxX: 7,
      minZ: 5,
      maxZ: 7,
      topY: 0.9,
      preview: false,
      muted: false,
      removing: false,
      entity: {
        kind: '圆桌',
        name: '1号圆桌',
        x: 6,
        z: 6,
        rotationY: 0,
        width: 1.8,
        depth: 1.8,
        height: 0.75,
        templateVersionId: 'tv-1',
        locked: false,
        seats: [
          {
            seatId: 's-1',
            anchorId: 'a-1',
            slot: 'A1',
            code: '01',
            x: 0.9,
            z: 0,
            locked: false,
          },
        ],
      },
    },
    {
      entityId: 'hidden-1',
      businessId: 'hidden-1',
      minX: 0,
      maxX: 1,
      minZ: 0,
      maxZ: 1,
      topY: 0.9,
      preview: false,
      muted: true,
      removing: false,
      entity: {
        kind: '长桌',
        name: '隐藏桌',
        x: 1,
        z: 1,
        rotationY: 0,
        width: 2,
        depth: 0.8,
        height: 0.75,
        templateVersionId: 'tv-2',
        locked: false,
        seats: [],
      },
    },
  ],
};

describe('meeting-sdk-bridge', () => {
  it('转换 VenueView 为 v2 VenueDocument 并过滤隐藏实体', () => {
    const { document, seatStates } = viewToVenueDocument(sampleView, {
      occupiedSeats: ['s-1'],
    });
    expect(document.schemaVersion).toBe(2);
    expect(document.entities.some((e) => e.id === 'hidden-1')).toBe(false);

    const boundaries = document.entities.filter((e) => e.kind === 'boundary');
    expect(boundaries).toHaveLength(2);
    expect(boundaries.every((b) => b.spatial?.pickable === false)).toBe(true);

    const round = document.entities.find((e) => e.id === 'rt-1');
    expect(round?.appearance?.tableShape).toBe('circle');
    expect(seatStates.get('s-1')).toEqual({ colorKey: 'assigned' });
  });
});
