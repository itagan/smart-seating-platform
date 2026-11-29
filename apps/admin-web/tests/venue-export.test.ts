import { describe, expect, it } from "vitest";
import { buildFloorplanSvg } from "../src/venue/venue-export";
import type { VenueEntity } from "../src/venue/venue-draft-api";
import type { VenueFeature } from "../src/venue/venue-features";

describe("buildFloorplanSvg", () => {
  it("includes room summary, scale bar, feature names, and legend bar", () => {
    const entities: VenueEntity[] = [
      {
        entityId: "e-stage",
        templateVersionId: "tpl-stage",
        assetVersionId: "asset-stage",
        kind: "STAGE",
        name: "主舞台",
        x: 24,
        z: 3,
        rotationY: 0,
        width: 12,
        depth: 3,
        height: 0.6,
        locked: false,
        anchors: [],
      },
      {
        entityId: "e-t1",
        templateVersionId: "tpl-round",
        assetVersionId: "asset-round",
        kind: "ROUND_TABLE",
        name: "01号圆桌",
        x: 12,
        z: 14,
        rotationY: 0,
        width: 1.8,
        depth: 1.8,
        height: 0.75,
        locked: false,
        anchors: [{ seatId: "s-1", anchorId: "a-1", slot: "1", code: "1", x: 0.8, z: 0, locked: false }],
      },
    ];
    const source = { kind: "USER_UNVERIFIED" as const, detail: "test" };
    const features: VenueFeature[] = [
      { featureId: "f-ent", kind: "ENTRANCE", name: "南主入口", x: 24, z: 31, width: 4, depth: 1, channelThreshold: null, source },
      { featureId: "f-exit", kind: "EMERGENCY_EXIT", name: "东疏散口", x: 47.5, z: 16, width: 1, depth: 3, channelThreshold: null, source },
      { featureId: "f-np", kind: "NO_PLACEMENT", name: "消防栓禁放", x: 2, z: 2, width: 2, depth: 2, channelThreshold: null, source },
    ];
    const { svg, fileName } = buildFloorplanSvg({ name: "合成活动会场", width: 48, depth: 32 }, entities, features);
    expect(fileName).toBe("floorplan-合成活动会场.svg");
    expect(svg).toContain("48 × 32 米 · 2 件物品 · 1 席");
    expect(svg).toContain("10 米");
    expect(svg).toContain("南主入口");
    expect(svg).toContain("东疏散口");
    expect(svg).toContain("#fecdd3");
    expect(svg).toContain('class="floorplan-legend"');
    expect(svg).toContain("单位：米 · 比例尺见右上");
  });
});
