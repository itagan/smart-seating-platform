import { expect, test } from "vitest";
import {
  marqueeSelect,
  quantizeRotation,
  shiftConstraint,
  type MarqueeMode,
} from "../src/venue-gesture";
import { createObject } from "../src/room-objects";

const DEG = Math.PI / 180;

test("shiftConstraint locks the non-dominant axis (ties count as horizontal)", () => {
  // 主位移为 X：锁定 Z。
  expect(shiftConstraint({ x: 5, z: 5 }, { x: 7.3, z: 6.1 })).toEqual({ x: 7.3, z: 5 });
  // 主位移为 Z：锁定 X。
  expect(shiftConstraint({ x: 5, z: 5 }, { x: 5.4, z: 9.2 })).toEqual({ x: 5, z: 9.2 });
  // 相等位移视为水平。
  expect(shiftConstraint({ x: 0, z: 0 }, { x: 2, z: 2 })).toEqual({ x: 2, z: 0 });
  // 原地不动保持原位。
  expect(shiftConstraint({ x: 3, z: 4 }, { x: 3, z: 4 })).toEqual({ x: 3, z: 4 });
});

test("quantizeRotation rounds to the nearest 15-degree step", () => {
  expect(quantizeRotation(0, 15)).toBe(0);
  expect(quantizeRotation(7 * DEG, 15)).toBeCloseTo(0, 12);
  expect(quantizeRotation(8 * DEG, 15)).toBeCloseTo(15 * DEG, 12);
  expect(quantizeRotation(-8 * DEG, 15)).toBeCloseTo(-15 * DEG, 12);
  expect(quantizeRotation(22 * DEG, 15)).toBeCloseTo(15 * DEG, 12);
  expect(quantizeRotation(23 * DEG, 15)).toBeCloseTo(30 * DEG, 12);
  expect(quantizeRotation(174 * DEG, 15)).toBeCloseTo(180 * DEG, 12);
});

const table = (id: string, x: number, z: number) => createObject("圆桌", id, x, z);
const rect = (x: number, z: number, width: number, depth: number) => ({ x, z, width, depth });

test.each<[MarqueeMode]>([["contain"], ["intersect"]])("marqueeSelect (%s) keeps visible containment or crossing semantics", (mode) => {
  const a = table("a", 5, 5);   // AABB 3.55–6.45 × 3.55–6.45（含座位 padding）
  const b = table("b", 12, 5);
  const objects = [a, b];
  const aabb = { minX: 5 - 1.45, maxX: 5 + 1.45, minZ: 5 - 1.3912678195541845, maxZ: 5 + 1.3912678195541845 };
  // 框只穿过 a 的右缘：包含式不选，相交式选中。
  const crossing = rect(aabb.maxX - 0.5, aabb.minZ + 0.2, 1, aabb.maxZ - aabb.minZ - 0.4);
  expect(marqueeSelect(objects, crossing, mode === "contain" ? "contain" : "intersect"))
    .toEqual(mode === "contain" ? [] : ["a"]);
  // 完整包住 a：两种模式都选。
  const covering = rect(aabb.minX - 1, aabb.minZ - 1, (aabb.maxX - aabb.minX) + 2, (aabb.maxZ - aabb.minZ) + 2);
  expect(marqueeSelect(objects, covering, mode)).toEqual(["a"]);
  // 不接触任何对象的框。
  expect(marqueeSelect(objects, rect(7.5, 3, 1, 1), mode)).toEqual([]);
  // 同时覆盖 a、b 的框。
  expect(marqueeSelect(objects, rect(3, 2, 12, 6), mode).sort()).toEqual(["a", "b"]);
});
