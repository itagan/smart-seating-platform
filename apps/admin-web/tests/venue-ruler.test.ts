import { describe, it, expect } from "vitest";
import { rulerTicks, formatMeter } from "../src/venue-ruler";

describe("formatMeter", () => {
  it("最多一位小数并去除尾零", () => {
    expect(formatMeter(3)).toBe("3");
    expect(formatMeter(3.5)).toBe("3.5");
    expect(formatMeter(2.25)).toBe("2.3");
    expect(formatMeter(12.5001)).toBe("12.5");
  });
});

describe("rulerTicks", () => {
  it("按视口范围生成主刻度并带标签", () => {
    // 18 米视口、64 px/米 → 步距 1 米（1×64≥48），主刻度 0..18
    const ticks = rulerTicks(0, 18, 64);
    const majors = ticks.filter(t => t.major);
    expect(majors.length).toBe(19);
    expect(majors[0].label).toBe("0");
    expect(majors.at(-1)!.label).toBe("18");
  });
  it("起止非整步距时向上取整对齐步距", () => {
    // 视口 1.2..17.8 → 主刻度从 2 开始
    const ticks = rulerTicks(1.2, 17.8, 64);
    expect(ticks.filter(t => t.major)[0].value).toBe(2);
    expect(ticks.every(t => t.value >= 1.2)).toBe(true);
  });
  it("小屏距升档步距；副刻度在屏距允许时出现", () => {
    // 3 px/米 → 须步距×3 ≥ 48，即步距 20 米
    const ticks = rulerTicks(0, 20, 3);
    expect(ticks.filter(t => t.major).map(t => t.value)).toEqual([0, 20]);
    expect(ticks.every(t => !t.major)).toBe(false);
    // 200 px/米 → 步距 0.5（0.2×200=40<48）；副刻度 0.1×200=20px ≥ 9px → 有副刻度
    const fine = rulerTicks(0, 1, 200, 48, 9);
    expect(fine.filter(t => t.major).map(t => t.value)).toEqual([0, 0.5, 1]);
    expect(fine.some(t => !t.major)).toBe(true);
    // 500 px/米 → 步距 0.1；副刻度 0.02×500=10px ≥ 9px → 有副刻度
    const zoomed = rulerTicks(0, 0.3, 500);
    expect(zoomed.some(t => !t.major)).toBe(true);
  });
  it("非法输入返回空数组", () => {
    expect(rulerTicks(0, 0, 64)).toEqual([]);
    expect(rulerTicks(5, 1, 64)).toEqual([]);
    expect(rulerTicks(0, 18, 0)).toEqual([]);
    expect(rulerTicks(0, 18, Number.NaN)).toEqual([]);
  });
});

import { viewportCull } from "../src/venue-display";

describe("viewportCull", () => {
  const view = { x: 0, z: 0, width: 10, depth: 10 };
  const makeBox = (entityId: string, cx: number, cz: number) => ({
    entityId, minX: cx - 1.4, maxX: cx + 1.4, minZ: cz - 1.4, maxZ: cz + 1.4,
  });
  const objects = [
    makeBox("in", 5, 5),      // 完全在视口内
    makeBox("edge", 10.2, 5), // 中心在视口外但占地与余量相交
    makeBox("far", 60, 60),   // 远离视口
  ];
  it("剔除远离视口的对象，保留视口内与余量相交者", () => {
    const kept = viewportCull(objects, view).map(o => o.entityId);
    expect(kept).toContain("in");
    expect(kept).toContain("edge");
    expect(kept).not.toContain("far");
  });
  it("余量默认 25%，边界相交即保留", () => {
    // 视口 10m、余量 2.5m → x∈[-2.5,12.5]；"edge" 在 x≈9.3-11.1 相交
    const kept = viewportCull(objects, view);
    expect(kept.length).toBe(2);
  });
  it("非法视口原样返回", () => {
    expect(viewportCull(objects, { x: 0, z: 0, width: -1, depth: 10 })).toBe(objects);
    expect(viewportCull(objects, { x: Number.NaN, z: 0, width: 10, depth: 10 })).toBe(objects);
  });
});
