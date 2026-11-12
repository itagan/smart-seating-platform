import { expect, it } from 'vitest';
import { pickVenueEntity, venueHitDistance } from '../src/venue/venue-picking';
import type { VenueEntity } from '../src/venue/venue-draft-api';
const source: VenueEntity = { entityId: 'screen', kind: 'SCREEN', name: '屏幕', x: 0, z: 0, width: 4, depth: .1, height: 2,
  rotationY: 0, locked: false, anchors: [], templateVersionId: 'screen-v1', assetVersionId: null };
it('细线外侧4px容差不改变几何，随真实缩放变化', () => {
  const frozen = structuredClone(source);
  expect(pickVenueEntity([source], { x: 0, z: .4 }, 10)).toBe('screen');
  expect(pickVenueEntity([source], { x: 0, z: .5 }, 10)).toBeUndefined();
  expect(pickVenueEntity([source], { x: 0, z: .4 }, 20)).toBeUndefined(); expect(source).toEqual(frozen);
});
it('U型空腔不填实，外侧仍有窄轮廓容差', () => {
  const u = { ...source, kind: 'U_SHAPE' as const, width: 2.65, depth: 1.2 };
  expect(venueHitDistance(u, { x: 0, z: 0 })).toBe(Infinity);
  expect(pickVenueEntity([u], { x: 1.05, z: 0 }, 10)).toBeUndefined();
  expect(pickVenueEntity([u], { x: 1.4, z: 0 }, 10)).toBe('screen');
});
it('旋转坐标、实形优先与稳定身份平局不取决于数组下标', () => {
  expect(venueHitDistance({ ...source, rotationY: Math.PI / 2 }, { x: 0, z: 1 })).toBe(0);
  const other = { ...source, entityId: 'other' };
  expect(pickVenueEntity([source, other], { x: 0, z: 0 }, 10, 'screen')).toBe('screen');
  expect(pickVenueEntity([other, source], { x: 0, z: 0 }, 10, 'screen')).toBe('screen');
  expect(pickVenueEntity([source], { x: 0, z: 0 }, 0)).toBeUndefined();
});

it('非圆椭圆按真实欧氏距离计算，不用短轴缩放近似外侧容差', () => {
  const oval = { ...source, kind: 'ROUND_TABLE' as const, width: 4, depth: 2 };
  expect(venueHitDistance(oval, { x: 3, z: 0 })).toBeCloseTo(1, 8);
  expect(venueHitDistance(oval, { x: 0, z: 2 })).toBeCloseTo(1, 8);
});
