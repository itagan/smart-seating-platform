import { describe, expect, it } from 'vitest';
import { inside } from '@itagan/venue-engine/geometry';
import {
  pointInVenueFeature,
  toSdkSpatialFeature,
} from '../../shared/spatial-feature-projection';

describe('spatial-feature-projection (SDK inside() & VenueSpatialFeature)', () => {
  const concaveU = {
    featureId: 'zone-u',
    kind: 'ZONE',
    name: 'U形贵宾引导区',
    x: 5,
    z: 4,
    width: 10,
    depth: 8,
    outline: [
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 0, z: 0 },
      { x: 10, y: 0, z: 8 },
      { x: 7, y: 0, z: 8 },
      { x: 7, y: 0, z: 3 },
      { x: 3, y: 0, z: 3 },
      { x: 3, y: 0, z: 8 },
      { x: 0, y: 0, z: 8 },
    ],
    style: { fill: '#2563eb', fillAlpha: 0, stroke: '#2563eb', strokeWidth: 2, dashed: true },
    showLabel: false,
    locked: true,
  };

  it('凹多边形精确命中实心区域并排除外接框内的凹口点', () => {
    expect(pointInVenueFeature(1.5, 6, concaveU, inside)).toBe(true);
    expect(pointInVenueFeature(8.5, 6, concaveU, inside)).toBe(true);
    expect(pointInVenueFeature(5, 1.5, concaveU, inside)).toBe(true);
    // 位于外接矩形 [0..10]×[0..8] 内，但在 U 形凹口 (3..7)×(3..8) 中，必须返回 false
    expect(pointInVenueFeature(5, 6, concaveU, inside)).toBe(false);
    // 轮廓外部
    expect(pointInVenueFeature(12, 4, concaveU, inside)).toBe(false);
  });

  it('无 outline 的旧版矩形参考区保持包围盒语义', () => {
    const legacy = {
      featureId: 'zone-rect',
      kind: 'ZONE',
      name: '旧矩形区',
      x: 5,
      z: 4,
      width: 10,
      depth: 8,
    };
    expect(pointInVenueFeature(5, 6, legacy, inside)).toBe(true);
    expect(pointInVenueFeature(11, 4, legacy, inside)).toBe(false);

    const projected = toSdkSpatialFeature(legacy, 'f1');
    expect('outline' in projected).toBe(false);
    expect('style' in projected).toBe(false);
    expect('showLabel' in projected).toBe(false);
    expect('locked' in projected).toBe(false);
    expect(projected.role).toBe('zone');
  });

  it('toSdkSpatialFeature 无损透传 outline / style / showLabel / locked', () => {
    const projected = toSdkSpatialFeature(concaveU, 'f1');
    expect(projected.outline).toEqual(concaveU.outline);
    expect(projected.style).toEqual(concaveU.style);
    expect(projected.showLabel).toBe(false);
    expect(projected.locked).toBe(true);
  });
});
