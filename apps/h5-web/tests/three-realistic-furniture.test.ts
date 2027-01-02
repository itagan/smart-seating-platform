import { describe, expect, it } from 'vitest';
import {
  buildRealisticChairGeometry,
  buildRealisticRectTableGeometry,
  buildRealisticRoundTableGeometry,
  createRealisticFurnitureAssets,
} from '../src/lib/three-realistic-furniture';

function assertUnitBounds(name: string, geo: ReturnType<typeof buildRealisticChairGeometry>) {
  geo.computeBoundingBox();
  const box = geo.boundingBox!;
  expect(box.min.y, `${name} min.y`).toBeCloseTo(-0.5, 2);
  expect(box.max.y, `${name} max.y`).toBeGreaterThanOrEqual(0.45);
  expect(box.max.y, `${name} max.y`).toBeLessThanOrEqual(0.55);
  expect(box.min.x, `${name} min.x`).toBeGreaterThanOrEqual(-0.51);
  expect(box.max.x, `${name} max.x`).toBeLessThanOrEqual(0.51);
  expect(box.min.z, `${name} min.z`).toBeGreaterThanOrEqual(-0.51);
  expect(box.max.z, `${name} max.z`).toBeLessThanOrEqual(0.51);
  expect(geo.getAttribute('normal').count).toBe(geo.getAttribute('position').count);
  expect(geo.getAttribute('color').count).toBe(geo.getAttribute('position').count);
}

describe('three-realistic-furniture', () => {
  it('宴会椅、圆桌、长桌单位模型均归一化至 [-0.5, 0.5] 且精确接地', () => {
    const chair = buildRealisticChairGeometry();
    const round = buildRealisticRoundTableGeometry();
    const rect = buildRealisticRectTableGeometry();

    assertUnitBounds('chair', chair);
    assertUnitBounds('round-table', round);
    assertUnitBounds('rect-table', rect);

    chair.dispose();
    round.dispose();
    rect.dispose();
  });

  it('createRealisticFurnitureAssets 返回三套资产并支持确定性释放', () => {
    const bundle = createRealisticFurnitureAssets();
    expect(bundle.assets.has('banquet-chair')).toBe(true);
    expect(bundle.assets.has('round-table')).toBe(true);
    expect(bundle.assets.has('rect-table')).toBe(true);
    expect(bundle.stageMaterial).toBeDefined();
    expect(bundle.partMaterial).toBeDefined();
    bundle.dispose();
    expect(bundle.assets.size).toBe(0);
  });
});
