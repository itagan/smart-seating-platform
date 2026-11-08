import { describe, it, expect } from "vitest";
import { pointDistance, validPoint, measureLabel, sizeLabel, isMeasureCurrent, type MeasureState } from "../src/venue-measure";

describe("pointDistance", () => {
  it("轴向与斜向距离（毫米取整）", () => {
    expect(pointDistance({ x: 1, z: 1 }, { x: 4, z: 1 })).toBe(3);
    expect(pointDistance({ x: 0, z: 0 }, { x: 3, z: 4 })).toBe(5);
    expect(pointDistance({ x: 0, z: 0 }, { x: 1, z: 1 })).toBe(1.414);
  });
  it("非有限输入返回 NaN", () => {
    expect(pointDistance({ x: Number.NaN, z: 1 }, { x: 3, z: 1 })).toBeNaN();
  });
});

describe("validPoint / labels", () => {
  it("取点有效性", () => {
    expect(validPoint({ x: 1, z: 2 })).toBe(true);
    expect(validPoint({ x: Number.NaN, z: 2 })).toBe(false);
  });
  it("测量标注含起止坐标与距离（米）", () => {
    const m: MeasureState = { revision: 4, points: [{ x: 1, z: 2 }, { x: 4, z: 6 }], distance: 5 };
    expect(measureLabel(m)).toBe("X 1.000 / Z 2.000 → X 4.000 / Z 6.000 · 距离 5.000 米");
  });
  it("尺寸标注为实体几何值（毫米取整）", () => {
    expect(sizeLabel(1.8, 1.8)).toBe("宽 1.8 × 深 1.8 米");
    expect(sizeLabel(4.00004, 0.75)).toBe("宽 4 × 深 0.75 米");
  });
});

describe("isMeasureCurrent（修订过期语义）", () => {
  const m: MeasureState = { revision: 4, points: [{ x: 0, z: 0 }, { x: 1, z: 1 }], distance: 1.414 };
  it("同修订有效", () => expect(isMeasureCurrent(m, 4)).toBe(true));
  it("修订变化（含撤销/重做产生的新修订）后过期", () => expect(isMeasureCurrent(m, 5)).toBe(false));
  it("空测量不过期", () => expect(isMeasureCurrent(null, 4)).toBe(false));
});
