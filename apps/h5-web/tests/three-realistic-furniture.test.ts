import { describe, expect, it } from 'vitest';
import {
  buildRealisticAvDeskGeometry,
  buildRealisticCameraGeometry,
  buildRealisticChairGeometry,
  buildRealisticPodiumGeometry,
  buildRealisticReceptionGeometry,
  buildRealisticRectTableGeometry,
  buildRealisticRoundTableGeometry,
  buildRealisticScreenGeometry,
  buildRealisticStageGeometry,
  createRealisticFurnitureAssets,
} from '../src/lib/three-realistic-furniture';

function assertUnitBounds(name: string, geo: ReturnType<typeof buildRealisticChairGeometry>) {
  geo.computeBoundingBox();
  const box = geo.boundingBox!;
  expect(box.min.y, `${name} min.y`).toBeCloseTo(-0.5, 1);
  expect(box.max.y, `${name} max.y`).toBeGreaterThanOrEqual(0.42);
  expect(box.max.y, `${name} max.y`).toBeLessThanOrEqual(0.56);
  expect(box.min.x, `${name} min.x`).toBeGreaterThanOrEqual(-0.52);
  expect(box.max.x, `${name} max.x`).toBeLessThanOrEqual(0.52);
  expect(box.min.z, `${name} min.z`).toBeGreaterThanOrEqual(-0.52);
  expect(box.max.z, `${name} max.z`).toBeLessThanOrEqual(0.52);
  expect(geo.getAttribute('normal').count).toBe(geo.getAttribute('position').count);
  expect(geo.getAttribute('color').count).toBe(geo.getAttribute('position').count);
}

describe('three-realistic-furniture', () => {
  it('全部 9 套 3D 家具与设备单位模型均归一化至 [-0.5, 0.5] 且精确接地', () => {
    const models = [
      ['chair', buildRealisticChairGeometry()],
      ['round-table', buildRealisticRoundTableGeometry()],
      ['rect-table', buildRealisticRectTableGeometry()],
      ['stage', buildRealisticStageGeometry()],
      ['x-screen', buildRealisticScreenGeometry()],
      ['x-podium', buildRealisticPodiumGeometry()],
      ['x-av-desk', buildRealisticAvDeskGeometry()],
      ['x-camera', buildRealisticCameraGeometry()],
      ['x-reception', buildRealisticReceptionGeometry()],
    ] as const;

    for (const [name, geo] of models) {
      assertUnitBounds(name, geo);
      geo.dispose();
    }
  });

  it('createRealisticFurnitureAssets 返回全部 9 套资产并支持确定性释放', () => {
    const bundle = createRealisticFurnitureAssets();
    for (const key of [
      'banquet-chair',
      'round-table',
      'rect-table',
      'stage',
      'x-screen',
      'x-podium',
      'x-av-desk',
      'x-camera',
      'x-reception',
    ]) {
      expect(bundle.assets.has(key), `missing asset ${key}`).toBe(true);
    }
    expect(bundle.stageMaterial).toBeDefined();
    expect(bundle.partMaterial).toBeDefined();
    bundle.dispose();
    expect(bundle.assets.size).toBe(0);
  });
});
