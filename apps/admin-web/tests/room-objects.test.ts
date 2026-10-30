import { expect, test } from "vitest";
import { createState } from "../src/domain";
import {
  commitRoom,
  emptyRoomState,
  syntheticRoom,
  undoRoom,
  roomCheckLabel,
  type RoomState,
} from "../src/room-core";
import {
  createObject,
  commitObject,
  previewObject,
  objectKinds,
  worldPoint,
  protectedExample,
  type ObjectCommand,
} from "../src/room-objects";
function room() {
  return commitRoom(
    emptyRoomState(),
    {
      type: "ConfigureRoom",
      baseRevision: 0,
      room: syntheticRoom("test-room"),
    },
    true,
  );
}
function add(s = room(), id = "table") {
  return commitObject(
    s,
    {
      type: "CreateObject",
      baseRevision: s.revision,
      object: createObject("圆桌", id),
    },
    true,
  );
}
function move(
  s: RoomState,
  x = 8,
): Extract<ObjectCommand, { type: "TransformObject" }> {
  return {
    type: "TransformObject",
    baseRevision: s.revision,
    entityId: s.objects[0].entityId,
    name: "会议桌",
    x,
    z: 6,
    rotationY: Math.PI / 2,
  };
}
// Golden values are engineering synthetic presets, not measurements of any actual venue.
test("eight synthetic presets reuse five table anchor definitions; identities and dimensions have explicit origin", () => {
  const counts = [10, 8, 8, 6, 12, 0, 0, 0];
  objectKinds.forEach((kind, i) => {
    const next = commitObject(
      room(),
      {
        type: "CreateObject",
        baseRevision: 1,
        object: createObject(kind, `o-${i}`),
      },
      true,
    );
    const o = next.objects[0];
    expect(o.entity?.seats.length).toBe(counts[i]);
    expect(o.entity?.source).toBe("SYNTHETIC");
    expect(o.entity?.templateVersionId).toBe(`synthetic-${kind}-v1`);
    expect(new Set(o.entity?.seats.map((s) => s.seatId)).size).toBe(counts[i]);
    expect(o.minX).toBeGreaterThanOrEqual(0);
  });
  expect(createObject("舞台", "stage")).toMatchObject({
    minX: 2,
    maxX: 8,
    minZ: 4,
    maxZ: 6,
    topY: 0.4,
  });
  expect(createObject("圆桌", "round")).toMatchObject({
    minX: 3.55,
    maxX: 6.45,
    topY: 0.9,
  });
  expect(roomCheckLabel(room().room!)).not.toContain("通过");
});
test("preview/cancel has no mutation, revision or history change and leaves legacy releases untouched", () => {
  const s = add(),
    legacy = createState(),
    frozen = JSON.stringify([s, legacy]);
  const projection = previewObject(s, move(s));
  expect(projection.objects[0].entity?.x).toBe(8);
  expect(projection.revision).toBe(s.revision);
  expect(projection.history).toEqual(s.history);
  expect(JSON.stringify([s, legacy])).toBe(frozen);
});
test("move and right-handed rotation preserve all stable seats, assignments, locks and prior snapshots", () => {
  const s = add();
  s.assignments = [
    {
      personId: "person-1",
      seatId: s.objects[0].entity!.seats[0].seatId,
      locked: true,
    },
  ];
  const before = JSON.stringify(s),
    next = commitObject(s, move(s), true);
  expect(next.objects[0].entity?.seats).toEqual(s.objects[0].entity?.seats);
  expect(next.assignments).toEqual(s.assignments);
  expect(next.objects[0].entityId).toBe("table");
  expect(next.history.at(-1)?.objects).toEqual(s.objects);
  expect(worldPoint(next.objects[0].entity!, 1, 0)).toEqual({ x: 8, z: 5 });
  expect(JSON.stringify(s)).toBe(before);
});
test("copy creates fresh entity and seat identities and carries no people or seat locks", () => {
  const s = protectedExample(room(), true),
    old = s.objects[0];
  const next = commitObject(
      s,
      {
        type: "CopyObject",
        baseRevision: s.revision,
        entityId: old.entityId,
        newId: "copy",
        x: 10,
        z: 5,
      },
      true,
    ),
    copy = next.objects[1];
  expect(next.assignments).toEqual(s.assignments);
  expect(
    copy.entity?.seats.every(
      (a) => !a.locked && !old.entity?.seats.some((b) => b.seatId === a.seatId),
    ),
  ).toBe(true);
  expect(copy.entity?.templateVersionId).toBe(old.entity?.templateVersionId);
  expect(copy.entity?.locked).toBe(false);
  expect(() =>
    commitObject(
      next,
      {
        type: "CopyObject",
        baseRevision: next.revision,
        entityId: old.entityId,
        newId: "copy",
        x: 12,
        z: 5,
      },
      true,
    ),
  ).toThrow("身份");
});
test("deleting occupied, assignment-locked, empty-seat-locked or geometry-locked objects rejects atomically", () => {
  for (const protect of ["occupied", "assignment", "seat", "entity"]) {
    const s = add(),
      e = s.objects[0].entity!;
    if (protect === "seat") e.seats[0].locked = true;
    else if (protect === "entity") e.locked = true;
    else
      s.assignments = [
        {
          personId: "p",
          seatId: e.seats[0].seatId,
          locked: protect === "assignment",
        },
      ];
    const before = JSON.stringify(s);
    expect(() =>
      commitObject(
        s,
        { type: "DeleteObject", entityId: "table", baseRevision: s.revision },
        true,
      ),
    ).toThrow("锁定");
    expect(JSON.stringify(s)).toBe(before);
  }
});
test("undo is a new revision, restores deleted geometry and never rolls current assignments back", () => {
  const s = add(),
    moved = commitObject(s, move(s), true);
  moved.assignments = [
    {
      personId: "new-person",
      seatId: moved.objects[0].entity!.seats[1].seatId,
      locked: true,
    },
  ];
  moved.objects[0].entity!.seats[1].locked = true;
  const restored = undoRoom(moved, true);
  expect(restored.revision).toBe(moved.revision + 1);
  expect(restored.objects[0].entity).toMatchObject({
    x: 5,
    z: 5,
    rotationY: 0,
  });
  expect(restored.objects[0].entity?.seats[1].locked).toBe(true);
  expect(s.objects[0].entity?.seats[1].locked).toBe(false);
  expect(restored.assignments).toEqual(moved.assignments);
  expect(() => undoRoom(restored, true)).toThrow("分配");
  const removed = commitObject(
    s,
    { type: "DeleteObject", entityId: "table", baseRevision: s.revision },
    true,
  );
  expect(removed.objects).toHaveLength(0);
  expect(undoRoom(removed, true).objects).toEqual(s.objects);
});
test("stale input and read-only confirmation cannot overwrite newer state; explicit re-preview recovers", () => {
  const s = add(),
    c = move(s),
    newer = commitObject(s, { ...c, x: 9 }, true),
    before = JSON.stringify(newer);
  expect(() => commitObject(newer, c, true)).toThrow("过期");
  expect(() => commitObject(s, c, false)).toThrow("只读");
  expect(() => undoRoom(newer, false)).toThrow("只读");
  expect(JSON.stringify(newer)).toBe(before);
  expect(
    commitObject(newer, { ...c, baseRevision: newer.revision }, true).objects[0]
      .entity?.x,
  ).toBe(8);
});
test("invalid poses, unsupported preset edits, duplicate identity and out-of-room extents reject without partial writes", () => {
  const s = add(),
    before = JSON.stringify(s);
  for (const patch of [
    { x: NaN },
    { z: Infinity },
    { x: -1 },
    { x: 18 },
    { rotationY: Math.PI * 2 },
    { name: " " },
  ])
    expect(() => commitObject(s, { ...move(s), ...patch }, true)).toThrow();
  for (const patch of [{ width: 100 }, { templateVersionId: "unknown" }]) {
    const o = createObject("圆桌", "new");
    Object.assign(o.entity!, patch);
    expect(() =>
      commitObject(
        s,
        { type: "CreateObject", baseRevision: s.revision, object: o },
        true,
      ),
    ).toThrow();
  }
  expect(() =>
    commitObject(
      s,
      {
        type: "CreateObject",
        baseRevision: s.revision,
        object: createObject("圆桌", "table"),
      },
      true,
    ),
  ).toThrow("身份");
  expect(JSON.stringify(s)).toBe(before);
});
test("bounds are recalculated from geometry; forged cached bounds cannot bypass room checks", () => {
  const s = room(),
    o = createObject("圆桌", "outside", 100);
  Object.assign(o, { minX: 1, maxX: 2, minZ: 1, maxZ: 2 });
  expect(() =>
    commitObject(s, { type: "CreateObject", baseRevision: 1, object: o }, true),
  ).toThrow("超出");
  const stage = commitObject(
    s,
    {
      type: "CreateObject",
      baseRevision: 1,
      object: createObject("舞台", "stage", 14, 5),
    },
    true,
  );
  expect(() =>
    commitRoom(
      stage,
      {
        type: "ConfigureRoom",
        baseRevision: stage.revision,
        room: { ...stage.room!, width: 16 },
      },
      true,
    ),
  ).toThrow("不会自动删除");
});
test("retired entity IDs cannot be reused after deletion or undo; old geometry remains immutable", () => {
  const s = add(),
    before = JSON.stringify(s),
    restored = undoRoom(s, true);
  expect(() => add(restored, "table")).toThrow("身份");
  expect(JSON.stringify(s)).toBe(before);
});
test("empty room and protection fixture guardrails do not overwrite user work", () => {
  expect(() =>
    commitObject(
      emptyRoomState(),
      {
        type: "CreateObject",
        baseRevision: 0,
        object: createObject("圆桌", "x"),
      },
      true,
    ),
  ).toThrow("房间");
  expect(() => protectedExample(room(), false)).toThrow("空房间");
  expect(() => protectedExample(add(), true)).toThrow("空房间");
  const s = protectedExample(room(), true);
  expect(() => undoRoom(s, true)).toThrow("分配");
});
