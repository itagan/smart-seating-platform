import { describe, expect, it } from "vitest";
import { easeOutCubic, interpolateCamera2D, stepCameraTween3D } from "../src/lib/camera-tween";

describe("H5 camera transitions (H5-1)", () => {
  it("clamps easeOutCubic cleanly across [0, 1]", () => {
    expect(easeOutCubic(-0.5)).toBe(0);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 6);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(2)).toBe(1);
  });

  it("interpolates 2D center & log scale smoothly without drifting", () => {
    const from = { x: 0, z: 0, scale: 4 };
    const to = { x: 20, z: 10, scale: 16 };
    const mid = interpolateCamera2D(from, to, 0.5, 400, 800);
    expect(mid.scale).toBeGreaterThan(4);
    expect(mid.scale).toBeLessThan(16);
    expect(interpolateCamera2D(from, to, 1, 400, 800)).toEqual(to);
  });

  it("converges 3D position and target exponentially to exact goal", () => {
    let pos = { x: 40, y: 35, z: 60 };
    let target = { x: 25, y: 0, z: 23 };
    const goalPos = { x: 10, y: 5, z: 12 };
    const goalTarget = { x: 8, y: 1, z: 10 };

    let done = false;
    for (let i = 0; i < 120 && !done; i += 1) {
      const next = stepCameraTween3D(pos, target, goalPos, goalTarget, 1 / 60);
      pos = next.pos;
      target = next.target;
      done = next.done;
    }

    expect(done).toBe(true);
    expect(pos).toEqual(goalPos);
    expect(target).toEqual(goalTarget);
  });
});
