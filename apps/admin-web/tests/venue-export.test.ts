import { describe, expect, it } from "vitest";
import { buildFloorplanSvg } from "../src/venue/venue-export";
import type { VenueEntity } from "../src/venue/venue-draft-api";

describe("venue-export floorplan SVG (PC-3)", () => {
  it("exports confirmed room dimensions, scale bar, entities and seat circles", () => {
    const entities: VenueEntity[] = [
      {
        entityId: "t1",
        templateVersionId: "round-v1",
        kind: "ROUND_TABLE",
        name: "01号圆桌",
        width: 1.8,
        depth: 1.8,
        height: 0.75,
        x: 10,
        z: 10,
        rotationY: 0,
        assetVersionId: null,
        locked: false,
        anchors: [
          { seatId: "s1", anchorId: "a1", slot: "ring-1", code: "T01-01", x: 0, z: 1.2, locked: false },
        ],
      },
    ];
    const { svg, fileName } = buildFloorplanSvg({ name: "百人宴会厅", width: 38, depth: 30 }, entities, []);
    expect(svg).toContain("<svg");
    expect(svg).toContain("百人宴会厅");
    expect(svg).toContain("01号圆桌");
    expect(svg).toContain("<ellipse");
    expect(svg).toContain("<circle");
    expect(fileName).toBe("floorplan-百人宴会厅.svg");
  });
});
