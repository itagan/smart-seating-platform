import { describe, expect, it } from "vitest";
import { buildInstancedChairGeometry, computeSeatFacingYaw } from "../src/lib/three-furniture";
import type { VenueEntity } from "../src/types/seating";

function dummyEntity(kind: VenueEntity["kind"], x: number, z: number, rotationY = 0): VenueEntity {
  return {
    entityId: "ent-1",
    kind,
    name: "测试桌",
    x,
    z,
    rotationY,
    width: 4,
    depth: 1.2,
    height: 0.75,
    templateVersionId: "t-v1",
    assetVersionId: null,
    locked: false,
    anchors: [],
  };
}

describe("H5 3D furniture & chair orientation helpers", () => {
  it("builds a complete merged chair geometry with vertex color shading", () => {
    const geo = buildInstancedChairGeometry();
    const pos = geo.getAttribute("position");
    const color = geo.getAttribute("color");
    expect(pos.count).toBeGreaterThan(100);
    expect(color.count).toBe(pos.count);
    // 确保包含亮色坐垫(1.0)与暗色椅腿(0.36)顶点明暗对比。
    const arr = Array.from(color.array);
    expect(Math.max(...arr)).toBeCloseTo(1.0, 4);
    expect(Math.min(...arr)).toBeCloseTo(0.36, 4);
    geo.dispose();
  });

  it("faces round table seats inward toward table center", () => {
    const table = dummyEntity("ROUND_TABLE", 10, 10);
    const northSeatYaw = computeSeatFacingYaw({ x: 10, z: 8.8 }, table, undefined);
    // 坐在 -Z 处应面向 +Z (yaw = 0)
    expect(northSeatYaw).toBeCloseTo(0, 4);
    const southSeatYaw = computeSeatFacingYaw({ x: 10, z: 11.2 }, table, undefined);
    expect(Math.abs(southSeatYaw)).toBeCloseTo(Math.PI, 4);
  });

  it("faces theater seats radially toward the central stage", () => {
    const stand = dummyEntity("THEATER", 112, 30);
    const stage = { x: 112, z: 94 };
    const yaw = computeSeatFacingYaw({ x: 112, z: 32 }, stand, stage);
    expect(yaw).toBeCloseTo(0, 4);
  });
});
