import { describe, it, expect } from "vitest";
import { ghostObject, type PoseDraft } from "../src/venue-ghost";
import { createObject } from "../src/room-objects";

function fixture() {
  const table = createObject("圆桌", "one", 5, 5);
  return { objects: [table, createObject("讲台", "two", 12, 3)] };
}
const draft: PoseDraft = { entityId: "one", x: 8, z: 6, degrees: 0, name: "圆桌 123456" };
const idle = { busy: false, interactive: false };

describe("ghostObject", () => {
  it("位置变化返回新位姿投影，旋转按弧度换算", () => {
    const g = ghostObject(fixture(), draft, idle)!;
    expect(g.entityId).toBe("one");
    expect(g.entity!.x).toBe(8);
    expect(g.entity!.z).toBe(6);
    expect(g.minX).toBeLessThanOrEqual(g.maxX);
  });
  it("朝向变化（度→弧度）产生幽灵", () => {
    const g = ghostObject(fixture(), { ...draft, x: 5, z: 5, degrees: 90 }, idle)!;
    expect(g.entity!.rotationY).toBeCloseTo(Math.PI / 2, 9);
  });
  it("与确认态一致时返回 null（无几何变化；名称变化不算）", () => {
    expect(ghostObject(fixture(), { ...draft, x: 5, z: 5, degrees: 0 }, idle)).toBeNull();
    expect(ghostObject(fixture(), { ...draft, x: 5, z: 5, degrees: 0, name: "改名" }, idle)).toBeNull();
  });
  it("非有限输入返回 null", () => {
    expect(ghostObject(fixture(), { ...draft, x: Number.NaN }, idle)).toBeNull();
    expect(ghostObject(fixture(), { ...draft, z: Number.NaN, degrees: Number.NaN }, idle)).toBeNull();
  });
  it("候选/手势进行中与缺失对象返回 null", () => {
    expect(ghostObject(fixture(), draft, { busy: true, interactive: false })).toBeNull();
    expect(ghostObject(fixture(), draft, { busy: false, interactive: true })).toBeNull();
    expect(ghostObject(fixture(), { ...draft, entityId: "gone" }, idle)).toBeNull();
    expect(ghostObject(fixture(), null, idle)).toBeNull();
  });
});
