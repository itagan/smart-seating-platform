import { describe, expect, it } from "vitest";
import { buildFeatureFormFromPreset, featureInputIssue, SPACE_PRESETS } from "../src/venue/venue-features";

describe("space feature presets (canvas builder)", () => {
  it("provides presets for entrance, channel, zone, column and no-placement", () => {
    const kinds = SPACE_PRESETS.map(item => item.kind);
    expect(kinds).toEqual(["ENTRANCE", "EMERGENCY_EXIT", "CHANNEL", "ZONE", "COLUMN", "NO_PLACEMENT"]);
  });

  it("builds valid feature forms with sequential non-colliding names", () => {
    const entrancePreset = SPACE_PRESETS.find(item => item.kind === "ENTRANCE")!;
    const channelPreset = SPACE_PRESETS.find(item => item.kind === "CHANNEL")!;
    const form1 = buildFeatureFormFromPreset(entrancePreset, [], 12.34, 28.91);
    expect(form1.name).toBe("入口 1");
    expect(form1.x).toBe(12.3);
    expect(form1.z).toBe(28.9);
    expect(featureInputIssue(form1)).toBe("");

    const channelForm = buildFeatureFormFromPreset(channelPreset, [], 15, 10);
    expect(channelForm.minimumWidth).toBe(2);
    expect(featureInputIssue(channelForm)).toBe("");
  });
});
