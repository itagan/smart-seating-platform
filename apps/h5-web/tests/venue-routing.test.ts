import { describe, expect, it } from 'vitest';
import type { VenueDocument } from '@itagan/venue-engine';
import {
  getFloorRoutingLayout,
  resolveEntranceGuideRoute,
} from '../src/lib/venue-routing';

function makeDoc(entities: VenueDocument['entities']): VenueDocument {
  return {
    id: 'route-doc',
    name: '寻路测试厅',
    schemaVersion: 2,
    coordinates: {
      unit: 'm',
      up: 'Y',
      plane: 'XZ',
      rotation: 'clockwise-degrees',
    },
    room: { width: 20, depth: 12, height: 4, origin: 'northwest-floor' },
    floors: [{ id: 'room-1', name: '主厅', elevation: 0 }],
    entities,
    seats: [],
  };
}

describe('venue-routing', () => {
  it('通过原生 doc.room/doc.features 与 extractRoutingLayout 提取障碍并绕开真实舞台生成折线路径', () => {
    const doc = makeDoc([
      {
        id: 'stage-blocker',
        floorId: 'room-1',
        name: '舞台障碍',
        kind: 'stage',
        position: { x: 10, y: 0, z: 6 },
        width: 2,
        depth: 4,
        height: 0.6,
        rotation: 0,
      },
    ]);
    doc.features = [
      {
        id: 'zone-1',
        floorId: 'room-1',
        role: 'zone',
        name: '主宾区',
        position: { x: 10, y: 0, z: 6 },
        rotation: 0,
        width: 14,
        depth: 8,
      },
      {
        id: 'corridor-1',
        floorId: 'room-1',
        role: 'corridor',
        name: '主通道',
        position: { x: 10, y: 0, z: 2.5 },
        rotation: 0,
        width: 16,
        depth: 1.5,
      },
    ];

    const layout = getFloorRoutingLayout(doc, 'room-1');
    expect(layout.obstacles).toHaveLength(1);
    expect(layout.corridors).toHaveLength(1);

    const res = resolveEntranceGuideRoute(doc, {
      entranceName: '主入口',
      fromX: 4,
      fromZ: 6,
      toX: 16,
      toZ: 6,
      distanceMeters: 12,
    });

    expect(res.routed).toBe(true);
    expect(res.points.length).toBeGreaterThan(2);
    // 绕行后必然存在显著偏离 z=6 直线的航点
    expect(res.points.some((p) => Math.abs(p.z - 6) > 1)).toBe(true);
    expect(res.distance).toBeGreaterThan(12);
  });

  it('起点与终点被实体完全封死时优雅回退为直线提示', () => {
    const doc = makeDoc([
      {
        id: 'wall-all',
        floorId: 'room-1',
        name: '封死墙',
        kind: 'stage',
        position: { x: 10, y: 0, z: 6 },
        width: 20,
        depth: 12,
        height: 3,
        rotation: 0,
      },
    ]);

    const res = resolveEntranceGuideRoute(doc, {
      entranceName: '被封入口',
      fromX: 2,
      fromZ: 6,
      toX: 18,
      toZ: 6,
      distanceMeters: 16,
    });

    expect(res.routed).toBe(false);
    expect(res.points).toHaveLength(2);
    expect(res.points[0]).toEqual({ x: 2, z: 6 });
    expect(res.points[1]).toEqual({ x: 18, z: 6 });
  });

  it('复用 extractRoutingLayout + findRoute({ layouts }) 与无缓存寻路结果一致', () => {
    const doc = makeDoc([
      {
        id: 'stage-blocker',
        floorId: 'room-1',
        name: '舞台障碍',
        kind: 'stage',
        position: { x: 10, y: 0, z: 6 },
        width: 2,
        depth: 4,
        height: 0.6,
        rotation: 0,
      },
    ]);
    const layout = getFloorRoutingLayout(doc, 'room-1');
    const layouts = new Map([['room-1', layout]]);
    const guide = {
      entranceName: '主入口',
      fromX: 4,
      fromZ: 6,
      toX: 16,
      toZ: 6,
      distanceMeters: 12,
    };
    const withoutCache = resolveEntranceGuideRoute(doc, guide);
    const withCache = resolveEntranceGuideRoute(doc, guide, { layouts });

    expect(withCache.routed).toBe(true);
    expect(withCache.distance).toBeCloseTo(withoutCache.distance, 6);
    expect(withCache.points).toEqual(withoutCache.points);
  });
});
