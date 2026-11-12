import { expect, it } from 'vitest';
import { normalizeAngle, pointerRotation } from '../src/venue-rotation';

it('旋转方向沿业务Y轴，冻结原始中心且不修改输入', () => {
  const pose = { x: 9, z: 6, rotationY: 0 }, before = { ...pose };
  expect(pointerRotation(pose, { x: 9, z: 4 }, { x: 11, z: 6 })).toBeCloseTo(-Math.PI / 2);
  expect(pointerRotation(pose, { x: 9, z: 4 }, { x: 7, z: 6 })).toBeCloseTo(Math.PI / 2);
  expect(pose).toEqual(before);
});

it('Shift吸附目标绝对角度到15度，松开恢复0.1度自由投影', () => {
  const pose = { x: 0, z: 0, rotationY: 0 };
  expect(pointerRotation(pose, { x: 0, z: -1 }, { x: 1, z: -2 }, true) * 180 / Math.PI).toBeCloseTo(-30);
  expect(pointerRotation(pose, { x: 0, z: -1 }, { x: 1, z: -2 }) * 180 / Math.PI).toBeCloseTo(-26.6);
});

it('跨越角度边界保持等价朝向，回到起点不产生净变化', () => {
  expect(normalizeAngle(Math.PI * 5)).toBeCloseTo(-Math.PI);
  const pose = { x: 1, z: 1, rotationY: .3 };
  expect(pointerRotation(pose, { x: 2, z: 1 }, { x: 2, z: 1 })).toBeCloseTo(normalizeAngle(.3));
});
