import { describe, expect, it } from "vitest";
import { computeDragSnapAndGuides, computePointSnapAndGuides } from "../src/venue/venue-guides";
import type { VenueEntity } from "../src/venue/venue-draft-api";

function table(entityId: string, x: number, z: number, width = 2, depth = 2): VenueEntity {
  return {
    entityId,
    templateVersionId: "tv-round",
    kind: "ROUND_TABLE",
    name: entityId,
    x,
    z,
    rotationY: 0,
    width,
    depth,
    height: 0.75,
    assetVersionId: null,
    locked: false,
    anchors: [],
  };
}

describe("2D smart alignment guides & snap", () => {
  it("preserves exact pointer offsets when snap is disabled while surfacing nearby alignment guides", () => {
    const moving = table("m1", 5, 5, 2, 2);
    const peer = table("p1", 12, 8.95, 2, 2);

    const res = computeDragSnapAndGuides({
      roomWidth: 24,
      roomDepth: 18,
      movingBounds: { minX: 4, maxX: 6, minZ: 4, maxZ: 6 },
      movingCenter: { x: 5, z: 5 },
      rawDx: 6.94,
      rawDz: 3.97,
      stationaryEntities: [peer],
      snapEnabled: false,
    });

    expect(res.dx).toBe(6.94);
    expect(res.dz).toBe(3.97);
    expect(res.guides.some(g => g.axis === "x" && g.position === 12)).toBe(true);
    expect(res.guides.some(g => g.axis === "z" && g.position === 8.95)).toBe(true);
  });

  it("snaps dragged entities onto room centerline or neighboring entity centers/edges when snapEnabled", () => {
    const moving = table("m1", 5, 5, 2, 2);
    const peer = table("p1", 18, 12, 2, 2);

    const centerSnap = computeDragSnapAndGuides({
      roomWidth: 24,
      roomDepth: 18,
      movingBounds: { minX: moving.x - 1, maxX: moving.x + 1, minZ: moving.z - 1, maxZ: moving.z + 1 },
      movingCenter: { x: moving.x, z: moving.z },
      rawDx: 6.85,
      rawDz: 6.88,
      stationaryEntities: [peer],
      snapEnabled: true,
    });

    // Moving X from 5 + 6.85 = 11.85 snaps to roomWidth/2 = 12 (dx = 7)
    // Moving Z from 5 + 6.88 = 11.88 snaps to peer Z = 12 (dz = 7)
    expect(centerSnap.dx).toBe(7);
    expect(centerSnap.dz).toBe(7);
    expect(centerSnap.guides.find(g => g.axis === "x")?.kind).toBe("room-center");
    expect(centerSnap.guides.find(g => g.axis === "z")?.kind).toBe("entity-center");
  });

  it("snaps placement points to 0.5m grid when no nearby entity target matches", () => {
    const point = computePointSnapAndGuides({
      roomWidth: 30,
      roomDepth: 20,
      footprint: { width: 2, depth: 2 },
      rawX: 6.42,
      rawZ: 4.58,
      stationaryEntities: [],
      snapEnabled: true,
    });
    expect(point.x).toBe(6.5);
    expect(point.z).toBe(4.5);
  });
});
