import { describe, expect, it } from "vitest";
import { batchInput, batchIssue, newBatchForm } from "../src/venue/venue-batch";

describe("venue-batch helpers (PC-1b)", () => {
  it("omits numbering keys for legacy batch modes to preserve idempotency shape", () => {
    const move = newBatchForm("move");
    const payload = batchInput(move, ["e1", "e2"]);
    expect(payload).not.toHaveProperty("prefix");
    expect(payload).not.toHaveProperty("start");
    expect(payload.mode).toBe("MOVE");
  });

  it("serializes prefix/start for numbering and validates bounds", () => {
    const numbering = { ...newBatchForm("numbering"), prefix: " VIP ", start: 5 };
    expect(batchIssue(numbering, 10)).toBe("");
    expect(batchInput(numbering, ["e1", "e2"])).toMatchObject({
      mode: "NUMBERING",
      entityIds: ["e1", "e2"],
      prefix: "VIP",
      start: 5,
    });
    expect(batchIssue({ ...numbering, prefix: "   " }, 2)).toContain("前缀");
    expect(batchIssue({ ...numbering, prefix: "ABCDEFGHI" }, 2)).toContain("前缀");
    expect(batchIssue({ ...numbering, start: 9998 }, 5)).toContain("9999");
  });

  it("allows lock and unlock with any positive selection", () => {
    expect(batchIssue(newBatchForm("lock"), 1)).toBe("");
    expect(batchIssue(newBatchForm("unlock"), 3)).toBe("");
    expect(batchInput(newBatchForm("lock"), ["e1"]).mode).toBe("LOCK");
    expect(batchInput(newBatchForm("unlock"), ["e1"]).mode).toBe("UNLOCK");
  });
});
