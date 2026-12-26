import { describe, expect, it } from "vitest";
import type { VenueEntity } from "../src/venue/venue-draft-api";
import { canConfigureTable, tableInputIssue, tableInputs } from "../src/venue/venue-table-form";

function makeEntity(overrides: Partial<VenueEntity> & Pick<VenueEntity, "kind" | "name">): VenueEntity {
  return {
    entityId: "ent-1",
    x: 4,
    z: 4,
    rotationY: 0,
    width: 2.4,
    depth: 0.8,
    height: 1.05,
    templateVersionId: "tpl-v1",
    assetVersionId: null,
    locked: false,
    anchors: [],
    ...overrides,
  };
}

describe("equipment resize support", () => {
  it("allows resizing all 6 equipment kinds while excluding U_SHAPE and THEATER", () => {
    for (const kind of ["STAGE", "SCREEN", "PODIUM", "RECEPTION_DESK", "AV_BOOTH", "CAMERA_SPOT"] as const) {
      const entity = makeEntity({ kind, name: kind });
      expect(canConfigureTable(entity)).toBe(true);
      const input = tableInputs(entity);
      expect(input.seatsA).toBe(0);
      expect(input.seatsB).toBe(0);
      expect(tableInputIssue(input, false, kind)).toBe("");
      expect(tableInputIssue({ ...input, width: 0.2 }, false, kind)).not.toBe("");
      expect(tableInputIssue({ ...input, depth: 15 }, false, kind)).not.toBe("");
    }
    expect(canConfigureTable(makeEntity({ kind: "U_SHAPE", name: "U型桌" }))).toBe(false);
    expect(canConfigureTable(makeEntity({ kind: "THEATER", name: "剧院排椅" }))).toBe(false);
  });
});
