import { expect, test } from "vitest";
import { createState } from "../src/domain";
import {
  emptyRoomState,
  syntheticRoom,
  previewRoom,
  commitRoom,
  undoRoom,
  roomCheckLabel,
  type RoomCommand,
} from "../src/room-core";
import { commitSpaceFeature } from "../src/space-features";
const command = (baseRevision = 0): RoomCommand => ({
  type: "ConfigureRoom",
  baseRevision,
  room: syntheticRoom("room-r7-1"),
});
test("preview is serializable and leaves confirmed empty state unchanged", () => {
  const state = emptyRoomState(),
    before = JSON.stringify(state),
    preview = previewRoom(state, command());
  expect(preview.width).toBe(18);
  expect(JSON.stringify(state)).toBe(before);
  expect(state.history).toHaveLength(0);
  expect(JSON.parse(JSON.stringify(preview))).toEqual(preview);
});
test("create and edit keep room identity, fixed source version and prior snapshot", () => {
  const first = commitRoom(emptyRoomState(), command(), true),
    frozen = JSON.stringify(first);
  const second = commitRoom(
    first,
    {
      ...command(1),
      room: {
        ...first.room!,
        width: 24,
        source: "USER_UNVERIFIED",
        sourceDetail: "用户录入的场地草图，尚未核验",
      },
    },
    true,
  );
  expect(second.revision).toBe(2);
  expect(second.room?.roomId).toBe(first.room?.roomId);
  expect(second.room?.templateVersionId).toBe("synthetic-room-v1");
  expect(JSON.stringify(first)).toBe(frozen);
  expect(second.history[1]?.room?.width).toBe(18);
});
test("read-only and stale revisions reject atomically and can re-preview preserved intent", () => {
  const state = commitRoom(emptyRoomState(), command(), true),
    before = JSON.stringify(state);
  expect(() => commitRoom(state, command(1), false)).toThrow("只读");
  expect(() => commitRoom(state, command(), true)).toThrow("修订");
  expect(JSON.stringify(state)).toBe(before);
  expect(previewRoom(state, command(state.revision)).roomId).toBe("room-r7-1");
});
test("invalid numeric dimensions and missing source details never partially commit", () => {
  const state = emptyRoomState();
  for (const patch of [
    { width: 0 },
    { depth: 201 },
    { height: 31 },
    { height: NaN },
    { width: Infinity },
    { name: " " },
    { sourceDetail: " " },
    { source: "SURVEYED" },
    { origin: "OTHER" },
    { coordinateSystem: "PIXELS" },
  ]) {
    expect(() =>
      commitRoom(
        state,
        {
          ...command(),
          room: { ...command().room, ...patch } as RoomCommand["room"],
        },
        true,
      ),
    ).toThrow();
    expect(state).toEqual(emptyRoomState());
  }
});
test("shrink checks object horizontal extent and height without deleting or moving objects", () => {
  const first = commitRoom(emptyRoomState(), command(), true);
  const state = {
    ...first,
    objects: [
      {
        entityId: "existing-object",
        minX: 1,
        maxX: 17,
        minZ: 1,
        maxZ: 11,
        topY: 4,
      },
    ],
  };
  const before = JSON.stringify(state);
  for (const patch of [{ width: 16 }, { depth: 10 }, { height: 3 }])
    expect(() =>
      commitRoom(
        state,
        { ...command(1), room: { ...first.room!, ...patch } },
        true,
      ),
    ).toThrow("不会自动删除");
  expect(JSON.stringify(state)).toBe(before);
  const expanded = commitRoom(
    state,
    { ...command(1), room: { ...first.room!, width: 24 } },
    true,
  );
  expect(expanded.objects).toEqual(state.objects);
});

test("room geometry changes recheck entrance boundary contracts on all four edges", () => {
  const base = commitRoom(emptyRoomState(), command(), true);
  const cases = [
    {
      edge: "west",
      entrance: { x: 0.5, z: 6, width: 1, depth: 2 },
      patch: { depth: 1.8 },
    },
    {
      edge: "east",
      entrance: { x: 17.5, z: 6, width: 1, depth: 2 },
      patch: { width: 20 },
    },
    {
      edge: "north",
      entrance: { x: 9, z: 0.5, width: 2, depth: 1 },
      patch: { width: 1.8 },
    },
    {
      edge: "south",
      entrance: { x: 9, z: 12, width: 2, depth: 1 },
      patch: { depth: 14 },
    },
  ] as const;

  for (const { edge, entrance, patch } of cases) {
    let state = commitSpaceFeature(
      base,
      {
        type: "CreateSpaceFeature",
        baseRevision: base.revision,
        feature: {
          featureId: `${edge}-entrance`,
          kind: "ENTRANCE",
          name: `${edge}门`,
          source: "SYNTHETIC",
          ...entrance,
        },
      },
      true,
    );
    const before = JSON.stringify(state);
    expect(() =>
      commitRoom(
        state,
        {
          ...command(state.revision),
          room: { ...state.room!, ...patch },
        },
        true,
      ),
    ).toThrow(new RegExp(`${edge}-entrance|${edge}门`));
    expect(JSON.stringify(state)).toBe(before);
  }
});
test("undo creates a new revision and cannot erase a populated room", () => {
  const first = commitRoom(emptyRoomState(), command(), true),
    second = commitRoom(
      first,
      { ...command(1), room: { ...first.room!, width: 24 } },
      true,
    );
  const restored = undoRoom(second, true);
  expect(restored.revision).toBe(3);
  expect(restored.room).toEqual(first.room);
  expect(undoRoom(restored, true)).toMatchObject({ revision: 4, room: null });
  expect(() =>
    undoRoom(
      {
        ...first,
        objects: [
          { entityId: "object", minX: 0, maxX: 1, minZ: 0, maxZ: 1, topY: 1 },
        ],
      },
      true,
    ),
  ).toThrow("已有对象");
  expect(() => undoRoom(second, false)).toThrow("只读");
});
test("room commands preserve existing R6 identities, assignments, locks and version history", () => {
  const legacy = createState(),
    before = JSON.stringify(legacy);
  const room = commitRoom(emptyRoomState(), command(), true);
  commitRoom(room, { ...command(1), room: { ...room.room!, width: 12 } }, true);
  expect(legacy.seats).toHaveLength(5500);
  expect(JSON.stringify(legacy)).toBe(before);
});
test("unverified dimensions cannot claim physical validation and identity cannot be replaced", () => {
  const first = commitRoom(emptyRoomState(), command(), true);
  expect(roomCheckLabel({ ...first.room!, source: "USER_UNVERIFIED" })).toBe(
    "尺寸待核验 · 物理检查未执行",
  );
  expect(roomCheckLabel(first.room!)).not.toContain("通过");
  expect(() =>
    commitRoom(
      first,
      { ...command(1), room: { ...first.room!, roomId: "replaced" } },
      true,
    ),
  ).toThrow("身份");
});
