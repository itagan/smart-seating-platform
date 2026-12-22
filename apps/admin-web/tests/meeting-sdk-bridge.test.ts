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
  it('直出 v2 VenueDocument、过滤隐藏实体并映射 x-* 设备语义', () => {
    const viewWithEquip: VenueView = {
      ...sampleView,
      objects: [
        ...sampleView.objects,
        {
          entityId: 'scr-1',
          businessId: 'scr-1',
          minX: 8,
          maxX: 12,
          minZ: 1,
          maxZ: 1.5,
          topY: 3,
          preview: false,
          muted: false,
          removing: false,
          entity: {
            kind: '大屏',
            name: '主大屏',
            x: 10,
            z: 1.25,
            rotationY: 0,
            width: 4,
            depth: 0.5,
            height: 3,
            templateVersionId: 'tv-scr',
            locked: true,
            seats: [],
          },
        },
        {
          entityId: 'stage-1',
          businessId: 'stage-1',
          minX: 6,
          maxX: 14,
          minZ: 2,
          maxZ: 4,
          topY: 0.6,
          preview: false,
          muted: false,
          removing: false,
          entity: {
            kind: '舞台',
            name: '主舞台',
            x: 10,
            z: 3,
            rotationY: 0,
            width: 8,
            depth: 2,
            height: 0.6,
            templateVersionId: 'tv-stage',
            locked: false,
            seats: [],
          },
        },
      ],
    };

    const { document, seatStates } = viewToVenueDocument(viewWithEquip, {
      occupiedSeats: ['s-1'],
    });
    expect(document.schemaVersion).toBe(2);
    expect(document.entities.some((e) => e.id === 'hidden-1')).toBe(false);

    const boundaries = document.entities.filter((e) => e.kind === 'boundary');
    expect(boundaries).toHaveLength(0);
    expect(document.room).toEqual({
      width: 20,
      depth: 12,
      height: 5,
      origin: 'northwest-floor',
    });
    expect(document.features).toEqual([
      {
        id: 'zone-1',
        floorId: 'venue:floor',
        role: 'zone',
        name: 'VIP 区',
        position: { x: 10, y: 0, z: 6 },
        rotation: 0,
        width: 12,
        depth: 8,
      },
    ]);

    const round = document.entities.find((e) => e.id === 'rt-1');
    expect(round?.appearance?.tableShape).toBe('circle');
    expect(seatStates.get('s-1')).toEqual({ colorKey: 'assigned' });

    const stage = document.entities.find((e) => e.id === 'stage-1');
    expect(stage?.kind).toBe('stage');
    expect(stage?.extension).toBeUndefined();

    const screen = document.entities.find((e) => e.id === 'scr-1');
    expect(screen?.kind).toBe('x-screen');
    expect(screen?.extension).toEqual({
      type: 'meeting-equipment',
      version: 1,
      fields: {
        objectType: '大屏',
        locked: true,
        dimensions: { width: 4, depth: 0.5, height: 3 },
      },
    });
  });
});
