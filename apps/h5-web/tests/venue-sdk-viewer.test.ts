import { describe, expect, it, vi } from 'vitest';
import {
  buildH5VenueDocument,
  drawH5EquipmentEntity,
  seatColorKey,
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

  it('为 U_SHAPE / CLASSROOM / VIP_SOFA 生成与 PC 一致的 appearance.parts，避免 H5 失真为实心方块', () => {
    const { document } = buildH5VenueDocument({
      ...scene,
      entities: [
        {
          ...scene.entities[1]!,
          entityId: 'u-1',
          kind: 'U_SHAPE',
          name: 'U形桌',
          width: 4,
          depth: 1.2,
          rotationY: 0,
        },
        {
          ...scene.entities[1]!,
          entityId: 'cls-1',
          kind: 'CLASSROOM',
          name: '课桌',
          width: 4,
          depth: 1.2,
          rotationY: 0,
        },
        {
          ...scene.entities[1]!,
          entityId: 'sofa-1',
          kind: 'VIP_SOFA',
          name: 'VIP沙发',
          width: 2.4,
          depth: 0.95,
          rotationY: 0,
        },
      ],
    }, []);
    expect(document.entities.find((e) => e.id === 'u-1')?.appearance?.parts).toHaveLength(3);
    expect(document.entities.find((e) => e.id === 'cls-1')?.appearance?.parts).toHaveLength(2);
    expect(document.entities.find((e) => e.id === 'sofa-1')?.appearance?.parts).toHaveLength(1);
  });

  it('圆桌席位按 SDK -Z 正向朝向桌心输出 rotation，剧院排座与 U 形桌保持行向对齐', () => {
    const { document } = buildH5VenueDocument(scene, seats);
    // SDK 椅模靠背在 +Z、正面朝 -Z：rt-1 位于 (6, 6)，
    // s-1 在东侧 (6.9, 6) 应朝西（rotation = -90°），s-2 在西侧 (5.1, 6) 应朝东（rotation = +90°）
    const s1 = document.seats.find((s) => s.id === 's-1');
    const s2 = document.seats.find((s) => s.id === 's-2');
    expect(s1?.rotation).toBe(-90);
    expect(s2?.rotation).toBe(90);

    const { document: theaterDoc } = buildH5VenueDocument(
      {
        ...scene,
        entities: [
          ...scene.entities,
          {
            ...scene.entities[1]!,
            entityId: 'th-1',
            kind: 'THEATER',
            name: '剧院排座',
            x: 16,
            z: 10,
            rotationY: 0,
          },
        ],
      },
      [
        {
          ...seats[0]!,
          seatId: 'th-s-1',
          anchorId: 'th-a-1',
          entityId: 'th-1',
          entityKind: 'THEATER',
          x: 18,
          z: 10,
        },
      ],
    );
    expect(theaterDoc.seats.find((s) => s.id === 'th-s-1')?.rotation).toBe(0);
  });

  it('seatColorKey 在 VIP、普通已排、锁定、停用与空座之间保持统一映射', () => {
    const base = seats[0]!;
    expect(seatColorKey({ ...base, status: 'available', person: null })).toBe('available');
    expect(seatColorKey({ ...base, status: 'occupied', person: null })).toBe('assigned');
    expect(seatColorKey({
      ...base,
      status: 'occupied',
      person: { personId: 'p1', externalId: 'E1', name: '甲', department: 'D', title: 'T', vipLevel: 'VIP1', status: 'CONFIRMED' },
    })).toBe('vip');
    expect(seatColorKey({ ...base, status: 'locked', locked: true })).toBe('locked');
    expect(seatColorKey({ ...base, status: 'disabled', disabled: true })).toBe('disabled');
  });

  it('showZones: false 时从 H5 3D/2D 文档中过滤 ZONE 参考区，保留入口等非分区要素', () => {
    const withZone = {
      ...scene,
      features: [
        ...scene.features,
        {
          featureId: 'zone-hide-1',
          kind: 'ZONE' as const,
          name: '主宾区',
          x: 6,
          z: 6,
          width: 4,
          depth: 4,
          source: { kind: 'USER_UNVERIFIED' as const, detail: '测试' },
          channelThreshold: null,
        },
      ],
    };
    const visible = buildH5VenueDocument(withZone, seats, { showZones: true });
    expect(visible.document.features?.some((f) => f.id === 'zone-hide-1')).toBe(true);

    const hidden = buildH5VenueDocument(withZone, seats, { showZones: false });
    expect(hidden.document.features?.some((f) => f.id === 'zone-hide-1')).toBe(false);
    expect(hidden.document.features?.some((f) => f.role === 'entrance')).toBe(
      scene.features.some((f) => f.kind === 'ENTRANCE'),
    );
  });
});
