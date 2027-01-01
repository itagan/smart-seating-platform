import { describe, expect, it, vi } from 'vitest';
import {
  buildH5VenueDocument,
  drawH5EquipmentEntity,
} from '../src/lib/venue-sdk-viewer';
import type { EntityRenderContext } from '@itagan/venue-engine/viewer';
import { scene, seats } from './sdk-scene';

function makeMockGraphics() {
  const g: any = {
    rect: vi.fn(() => g),
    roundRect: vi.fn(() => g),
    circle: vi.fn(() => g),
    fill: vi.fn(() => g),
    stroke: vi.fn(() => g),
  };
  return g;
}

describe('venue-sdk-viewer', () => {
  it('直出 v2 VenueDocument、x-* 设备语义、英文 tableShape、原生 room/features 与四态映射', () => {
    const { document, seatStates } = buildH5VenueDocument(scene, seats);
    expect(document.schemaVersion).toBe(2);

    const boundaries = document.entities.filter((e) => e.kind === 'boundary');
    expect(boundaries).toHaveLength(0);
    expect(document.room?.width).toBe(scene.room.width);
    expect(document.features?.length).toBe(scene.features.length);

    const round = document.entities.find((e) => e.id === 'rt-1');
    const rect = document.entities.find((e) => e.id === 'lt-1');
    expect(round?.appearance?.tableShape).toBe('circle');
    expect(rect?.appearance?.tableShape).toBe('rect');

    const stage = document.entities.find((e) => e.id === 'stage-1');
    expect(stage?.kind).toBe('stage');
    expect(stage?.extension).toBeUndefined();

    const screen = document.entities.find((e) => e.id === 'scr-1');
    expect(screen?.kind).toBe('x-screen');
    expect(screen?.extension?.type).toBe('meeting-equipment');
    expect(screen?.extension?.fields.objectType).toBe('SCREEN');

    expect(seatStates.get('s-1')).toEqual({ colorKey: 'assigned' });
    expect(seatStates.get('s-2')).toEqual({ colorKey: 'locked' });
  });

  it('drawH5EquipmentEntity 对 x-* 设备返回 true 并绘制差异化轮廓，对普通实体返回 false', () => {
    for (const kind of [
      'x-screen',
      'x-podium',
      'x-av-desk',
      'x-camera',
      'x-light',
      'x-barrier',
      'x-reception',
    ]) {
      const g = makeMockGraphics();
      const handled = drawH5EquipmentEntity({
        entity: { id: 'e-1', kind, name: '', x: 0, y: 0, rotation: 0, w: 40, h: 20 } as any,
        color: '#314d69',
        width: 40,
        height: 20,
        graphics: g,
      } as EntityRenderContext);
      expect(handled).toBe(true);
    }

    const g = makeMockGraphics();
    const handledTable = drawH5EquipmentEntity({
      entity: { id: 't-1', kind: 'table', name: '', x: 0, y: 0, rotation: 0, w: 40, h: 40 } as any,
      color: '#314d69',
      width: 40,
      height: 40,
      graphics: g,
    } as EntityRenderContext);
    expect(handledTable).toBe(false);
  });

  it('无损透传 REQ-020 多边形参考区的 outline / style / showLabel / locked，旧矩形不写入多余键', () => {
    const polygonFeature = {
      featureId: 'zone-poly-1',
      kind: 'ZONE' as const,
      name: '凹多边形引导区',
      x: 6,
      z: 5,
      width: 8,
      depth: 6,
      source: { kind: 'USER_UNVERIFIED' as const, detail: '测试' },
      channelThreshold: null,
      outline: [
        { x: 2, y: 0, z: 2 },
        { x: 10, y: 0, z: 2 },
        { x: 10, y: 0, z: 8 },
        { x: 6, y: 0, z: 4 },
        { x: 2, y: 0, z: 8 },
      ],
      style: { fill: '#ef4444', fillAlpha: 0, stroke: '#ef4444', strokeWidth: 2, dashed: true, dashPx: 8, gapPx: 4 },
      showLabel: false,
      locked: true,
    };
    const { document } = buildH5VenueDocument({
      ...scene,
      features: [...scene.features, polygonFeature],
    }, seats);
    const legacy = document.features?.find((f) => f.id === scene.features[0]?.featureId);
    expect(legacy && 'outline' in legacy).toBe(false);
    const poly = document.features?.find((f) => f.id === 'zone-poly-1');
    expect(poly?.outline).toEqual(polygonFeature.outline);
    expect(poly?.style).toEqual(polygonFeature.style);
    expect(poly?.showLabel).toBe(false);
    expect(poly?.locked).toBe(true);
  });
});
