import { describe, expect, it } from "vitest";
import type { VenueEntity } from "../src/venue/venue-draft-api";
import { computeDragSnapAndGuides } from "../src/venue/venue-guides";
import { footprintBounds } from "../src/venue/venue-footprint";
import { pickVenueEntity } from "../src/venue/venue-picking";
import { buildEntitySpatialGrid, queryEntitySpatialGrid } from "../src/venue/venue-spatial-index";

function makeRoundTable(index: number, x: number, z: number, radius = 0.9): VenueEntity {
  const anchors = Array.from({ length: 10 }, (_, seatIndex) => {
    const angle = (seatIndex * Math.PI * 2) / 10;
    return {
      seatId: `seat-${index}-${seatIndex}`,
      anchorId: `anchor-${index}-${seatIndex}`,
      slot: `ring-${seatIndex + 1}`,
      code: `T${String(index + 1).padStart(4, "0")}-${String(seatIndex + 1).padStart(2, "0")}`,
      x: Math.cos(angle) * (radius + 0.3),
      z: Math.sin(angle) * (radius + 0.3),
      locked: false,
    };
  });
  return {
    entityId: `table-${String(index + 1).padStart(4, "0")}`,
    templateVersionId: "round-v1",
    kind: "ROUND_TABLE",
    name: `T${String(index + 1).padStart(4, "0")}`,
    width: radius * 2,
    depth: radius * 2,
    height: 0.75,
    x,
    z,
    rotationY: 0,
    assetVersionId: null,
    locked: false,
    anchors,
  };
}

describe("2D spatial grid acceleration (PC-1a)", () => {
  const gridCols = 40;
  const gridRows = 25;
  const entities: VenueEntity[] = [];
  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      entities.push(makeRoundTable(r * gridCols + c, 6 + c * 4.5, 6 + r * 4.5));
    }
  }
  const spatialGrid = buildEntitySpatialGrid(entities);

  it("indexes 1,000 tables (10,000 seats) and queries tiny neighborhoods accurately", () => {
    expect(spatialGrid.entries).toHaveLength(1000);
    const hit = pickVenueEntity(entities, { x: 6 + 15 * 4.5, z: 6 + 12 * 4.5 }, 12, undefined, spatialGrid);
    expect(hit).toBe("table-0496");
    const miss = pickVenueEntity(entities, { x: 2.0, z: 2.0 }, 12, undefined, spatialGrid);
    expect(miss).toBeUndefined();

    const nearby = queryEntitySpatialGrid(spatialGrid, { minX: 5, maxX: 11, minZ: 5, maxZ: 11 });
    expect(nearby.map(item => item.entity.entityId)).toContain("table-0001");
    expect(nearby.length).toBeLessThan(10);
  });

  it("matches brute-force alignment snap & guides on 1,000-table layout", () => {
    const moving = entities[520]!;
    const excludeIds = new Set([moving.entityId]);
    const stationary = entities.filter(item => item.entityId !== moving.entityId);
    const movingBounds = footprintBounds(moving, moving.anchors, moving.x, moving.z, moving.rotationY);

    const accelerated = computeDragSnapAndGuides({
      roomWidth: 200,
      roomDepth: 140,
      movingBounds,
      movingCenter: { x: moving.x, z: moving.z },
      rawDx: 0.08,
      rawDz: -0.09,
      entityGrid: spatialGrid,
      excludeIds,
      snapEnabled: true,
    });
    const baseline = computeDragSnapAndGuides({
      roomWidth: 200,
      roomDepth: 140,
      movingBounds,
      movingCenter: { x: moving.x, z: moving.z },
      rawDx: 0.08,
      rawDz: -0.09,
      stationaryEntities: stationary,
      snapEnabled: true,
    });

    expect(accelerated.dx).toBe(baseline.dx);
    expect(accelerated.dz).toBe(baseline.dz);
    expect(accelerated.guides).toEqual(baseline.guides);
  });
});
