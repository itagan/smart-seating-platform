import { describe, expect, it } from 'vitest';
import type { VenueDocument } from '@itagan/venue-engine';
import { resolveEntranceGuideRoute } from '../src/lib/venue-routing';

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
  it('忽略 boundary 伪实体并绕开真实舞台障碍生成折线路径', () => {
    const doc = makeDoc([
      {
        id: 'room:room-1',
        floorId: 'room-1',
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
});
