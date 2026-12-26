import { describe, expect, it } from "vitest";
import type { VenueEntity } from "../src/venue/venue-draft-api";
import { summarizeMeetingClearTargets } from "../src/venue/venue-meeting";

function makeEntity(overrides: Partial<VenueEntity> & Pick<VenueEntity, "entityId" | "kind" | "name">): VenueEntity {
  return {
    x: 2,
    z: 2,
    rotationY: 0,
    width: 1.8,
    depth: 1.8,
    height: 0.75,
    templateVersionId: "tpl-v1",
    assetVersionId: null,
    locked: false,
    anchors: [],
    ...overrides,
  };
}

describe("summarizeMeetingClearTargets", () => {
  it("separates unlocked furniture from reusable equipment and skips locked items", () => {
    const entities: VenueEntity[] = [
      makeEntity({ entityId: "t1", kind: "ROUND_TABLE", name: "圆桌 1" }),
      makeEntity({
        entityId: "t2",
        kind: "LONG_TABLE",
        name: "长桌 2",
        anchors: [{ seatId: "s1", anchorId: "a1", slot: "1", code: "S1", x: 0, z: 0, locked: true }],
      }),
      makeEntity({ entityId: "t3", kind: "CLASSROOM", name: "课桌 3", locked: true }),
      makeEntity({ entityId: "eq1", kind: "STAGE", name: "主舞台" }),
      makeEntity({ entityId: "eq2", kind: "SCREEN", name: "大屏", locked: true }),
    ];

    expect(summarizeMeetingClearTargets(entities)).toEqual({
      totalCount: 5,
      furnitureCount: 3,
      equipmentCount: 2,
      lockedCount: 3,
      lockedFurnitureCount: 2,
      furnitureClearableIds: ["t1"],
      allClearableIds: ["t1", "eq1"],
    });
  });

  it("returns empty lists when the room has no objects", () => {
    expect(summarizeMeetingClearTargets([])).toEqual({
      totalCount: 0,
      furnitureCount: 0,
      equipmentCount: 0,
      lockedCount: 0,
      lockedFurnitureCount: 0,
      furnitureClearableIds: [],
      allClearableIds: [],
    });
  });
});
