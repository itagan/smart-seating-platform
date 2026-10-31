import { expect, test } from "vitest";
import {
  emptyRoomState,
  syntheticRoom,
  commitRoom,
  undoRoom,
  type RoomState,
  type SpaceFeature,
} from "../src/room-core";
import { commitObject, createObject } from "../src/room-objects";
import {
  commitSpaceFeature,
  previewSpaceFeature,
  runSpaceChecks,
  spaceReportStale,
} from "../src/space-features";

function room() {
  return commitRoom(
    emptyRoomState(),
    {
      type: "ConfigureRoom",
      baseRevision: 0,
      room: syntheticRoom("space-room"),
    },
    true,
  );
}
function feature(
  state: RoomState,
  value: Omit<SpaceFeature, "source"> & Partial<SpaceFeature>,
) {
  return commitSpaceFeature(
    state,
    {
      type: "CreateSpaceFeature",
      baseRevision: state.revision,
      feature: { source: "USER_UNVERIFIED", ...value } as SpaceFeature,
    },
    true,
  );
}
test("space features are previewed atomically, undoable and keep seat identities", () => {
  let s = room();
  s = commitObject(
    s,
    {
      type: "CreateObject",
      baseRevision: s.revision,
      object: createObject("圆桌", "space-table", 4, 4),
    },
    true,
  );
  const seatIds = s.objects[0].entity!.seats.map((s) => s.seatId);
  const zone: SpaceFeature = {
    featureId: "zone-a",
    kind: "ZONE",
    name: "A区",
    x: 5,
    z: 4,
    width: 5,
    depth: 4,
    source: "USER_UNVERIFIED",
  };
  const preview = previewSpaceFeature(s, {
    type: "CreateSpaceFeature",
    baseRevision: s.revision,
    feature: zone,
  });
  expect(preview.revision).toBe(s.revision);
  expect(preview.objects[0].entity!.seats.map((s) => s.seatId)).toEqual(seatIds);
  const next = commitSpaceFeature(
    s,
    { type: "CreateSpaceFeature", baseRevision: s.revision, feature: zone },
    true,
  );
  expect(next.features).toHaveLength(1);
  expect(next.revision).toBe(s.revision + 1);
  expect(() =>
    previewSpaceFeature(next, {
      type: "CreateSpaceFeature",
      baseRevision: next.revision,
      feature: zone,
    }),
  ).toThrow("身份");
  const undone = undoRoom(next, true);
  expect(undone.features).toHaveLength(0);
  expect(undone.objects[0].entity!.seats.map((s) => s.seatId)).toEqual(seatIds);
  expect(() =>
    previewSpaceFeature(undone, {
      type: "CreateSpaceFeature",
      baseRevision: undone.revision,
      feature: zone,
    }),
  ).toThrow("身份");
});

test("feature edits are read-only gated and room shrink checks feature bounds", () => {
  let s = room();
  expect(() =>
    commitSpaceFeature(
      s,
      {
        type: "CreateSpaceFeature",
        baseRevision: s.revision,
        feature: {
          featureId: "zone-read-only",
          kind: "ZONE",
          name: "A区",
          x: 5,
          z: 5,
          width: 4,
          depth: 4,
          source: "USER_UNVERIFIED",
        },
      },
      false,
    ),
  ).toThrow("只读");
  s = feature(s, {
    featureId: "zone-wide",
    kind: "ZONE",
    name: "A区",
    x: 9,
    z: 5,
    width: 6,
    depth: 4,
  });
  expect(() =>
    commitRoom(
      s,
      {
        type: "ConfigureRoom",
        baseRevision: s.revision,
        room: { ...s.room!, width: 11 },
      },
      true,
    ),
  ).toThrow("空间要素超出范围");
});

test("feature validation rejects ambiguous zones, interior entrances and unsupported thresholds", () => {
  const s = room();
  const base: SpaceFeature = {
    featureId: "f",
    kind: "ZONE",
    name: "A",
    x: 5,
    z: 5,
    width: 3,
    depth: 3,
    source: "USER_UNVERIFIED",
  };
  const one = feature(s, base);
  expect(() =>
    previewSpaceFeature(one, {
      type: "CreateSpaceFeature",
      baseRevision: one.revision,
      feature: { ...base, featureId: "b", name: "B" },
    }),
  ).toThrow("分区不能重叠");
  expect(() =>
    previewSpaceFeature(s, {
      type: "CreateSpaceFeature",
      baseRevision: s.revision,
      feature: {
        ...base,
        featureId: "entrance",
        kind: "ENTRANCE",
        name: "内门",
        x: 5,
        z: 5,
        width: 1,
        depth: 1,
      },
    }),
  ).toThrow("入口须接触房间边界");
  expect(() =>
    previewSpaceFeature(s, {
      type: "CreateSpaceFeature",
      baseRevision: s.revision,
      feature: {
        ...base,
        featureId: "channel",
        kind: "CHANNEL",
        name: "主通道",
        width: 2,
        depth: 1,
        minimumWidth: 1.5,
        thresholdSource: "",
      },
    }),
  ).toThrow("阈值");
});

test("selected SP checks localize failures and stale after geometry changes", () => {
  let s = room();
  s = feature(s, {
    featureId: "zone-b",
    kind: "ZONE",
    name: "B区",
    x: 10.5,
    z: 6,
    width: 3,
    depth: 4,
  });
  s = feature(s, {
    featureId: "door-west",
    kind: "ENTRANCE",
    name: "西门",
    x: 0.5,
    z: 6,
    width: 1,
    depth: 2,
  });
  s = feature(s, {
    featureId: "main-channel",
    kind: "CHANNEL",
    name: "主通道",
    x: 5,
    z: 5.5,
    width: 8,
    depth: 1.8,
    minimumWidth: 1.8,
    thresholdSource: "合成场务要求",
    source: "SYNTHETIC",
  });
  const before = runSpaceChecks(s);
  expect(before.issues.find((i) => i.checkId === "SP03")?.status).toBe("PASS");
  expect(before.issues.find((i) => i.checkId === "SP04")?.status).toBe("PASS");
  s = { ...s, spaceReport: before };
  s = feature(s, {
    featureId: "wall-gap",
    kind: "NO_PLACEMENT",
    name: "固定隔离带",
    x: 9,
    z: 6.25,
    width: 1,
    depth: 12.5,
  });
  expect(spaceReportStale(s)).toBe(true);
  const blocked = runSpaceChecks(s);
  expect(blocked.issues.find((i) => i.checkId === "SP02")?.status).toBe("PASS");
  expect(blocked.issues.find((i) => i.checkId === "SP04")?.status).toBe("FAIL");
  expect(blocked.issues.find((i) => i.checkId === "SP04")?.featureIds).toEqual(["zone-b"]);
  s = { ...s, spaceReport: blocked };
  s = commitObject(
    s,
    {
      type: "CreateObject",
      baseRevision: s.revision,
      object: createObject("讲台", "channel-podium", 5, 5.5),
    },
    true,
  );
  const occupied = runSpaceChecks(s);
  const channel = occupied.issues.find(
    (i) => i.checkId === "SP03" && i.status === "FAIL",
  );
  expect(channel?.objectIds).toEqual(["channel-podium"]);
  expect(channel?.featureIds).toEqual(["main-channel", "wall-gap"]);
});

test("SP03 treats supported columns and no-placement zones as channel blockers", () => {
  let s = room();
  for (const blocker of [
    {
      featureId: "main-channel",
      kind: "CHANNEL",
      name: "主通道",
      x: 9,
      z: 6,
      width: 2,
      depth: 10,
      minimumWidth: 1.8,
      thresholdSource: "合成场务要求",
      source: "SYNTHETIC",
    },
    {
      featureId: "east-column",
      kind: "COLUMN",
      name: "中柱",
      x: 9,
      z: 6,
      width: 2,
      depth: 2,
      source: "SYNTHETIC",
    },
  ] as const satisfies (Omit<SpaceFeature, "source"> & Partial<SpaceFeature>)[])
    s = feature(s, blocker);

  const report = runSpaceChecks(s),
    channel = report.issues.find(
      (issue) => issue.checkId === "SP03" && issue.status === "FAIL",
    );
  expect(channel?.title).toContain("主通道冲突");
  expect(channel?.detail).toContain("中柱");
  expect(channel?.featureIds).toEqual(["main-channel", "east-column"]);
  expect(channel?.objectIds).toEqual([]);

  const noPlacement = runSpaceChecks({
      ...s,
      features: [
        s.features![0],
        { ...s.features![1], kind: "NO_PLACEMENT", featureId: "service-strip" },
      ],
    }).issues.find((issue) => issue.checkId === "SP03" && issue.status === "FAIL");
  expect(noPlacement?.featureIds).toEqual(["main-channel", "service-strip"]);

  const unsupported = {
      ...s,
      features: [
        s.features![0],
        { ...s.features![1], kind: "RAMP" as SpaceFeature["kind"] },
      ] as SpaceFeature[],
    },
    unknown = runSpaceChecks(unsupported).issues.find(
      (issue) => issue.checkId === "SP03" && issue.status === "UNKNOWN",
    );
  expect(unknown?.detail).toContain("未支持要素");
});
