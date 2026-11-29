import { describe, expect, it } from "vitest";
import { evaluateClearanceWarnings } from "../src/venue/venue-clearance";

describe("evaluateClearanceWarnings", () => {
  const entrance = { featureId: "f-ent", kind: "ENTRANCE" as const, name: "南主入口", x: 10, z: 19.5, width: 4, depth: 1 };
  const exit = { featureId: "f-exit", kind: "EMERGENCY_EXIT" as const, name: "东疏散口", x: 29.5, z: 10, width: 1, depth: 3 };
  const channel = { featureId: "f-ch", kind: "CHANNEL" as const, name: "中轴通道", x: 15, z: 10, width: 2, depth: 12 };

  it("emits entrance warning when moving footprint is within 1.2m", () => {
    const warnings = evaluateClearanceWarnings(
      [{ minX: 9, maxX: 11, minZ: 17.4, maxZ: 18.4 }],
      [entrance, exit],
      { width: 30, depth: 20 },
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.featureId).toBe("f-ent");
    expect(warnings[0]?.distance).toBe(0.6);
    expect(warnings[0]?.label).toContain("距南主入口 0.60m");
  });

  it("emits emergency exit warning within 1.5m and sorts closest first", () => {
    const warnings = evaluateClearanceWarnings(
      [{ minX: 27.6, maxX: 28.8, minZ: 9, maxZ: 11 }],
      [entrance, exit],
      { width: 30, depth: 20 },
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.kind).toBe("EMERGENCY_EXIT");
    expect(warnings[0]?.distance).toBe(0.2);
  });

  it("reports overlap on channel and ignores far features", () => {
    const warnings = evaluateClearanceWarnings(
      [{ minX: 14.5, maxX: 15.5, minZ: 9.5, maxZ: 10.5 }],
      [entrance, channel],
      { width: 30, depth: 20 },
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.kind).toBe("CHANNEL");
    expect(warnings[0]?.distance).toBe(0);
    expect(warnings[0]?.label).toContain("压占中轴通道");
  });
});
