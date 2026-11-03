import { expect, test } from "vitest";
import { experimentalCapacity } from "../src/room-object-budget";
import {
  commitRoom,
  emptyRoomState,
  geometrySnapshot,
  redoRoom,
  syntheticRoom,
  undoRoom,
  type RoomGeometry,
  type RoomState,
} from "../src/room-core";
import {
  createObject,
  commitObject,
  type ObjectCommand,
} from "../src/room-objects";
function room() {
  return commitRoom(
    emptyRoomState(),
    {
      type: "ConfigureRoom",
      baseRevision: 0,
      room: syntheticRoom("redo-room"),
    },
    true,
  );
}
function add(s = room(), id = "table"): RoomState {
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
function move(s: RoomState, x = 9): RoomState {
  return commitObject(
    s,
    {
      type: "TransformObject",
      baseRevision: s.revision,
      entityId: s.objects[0].entityId,
      name: s.objects[0].entity!.name,
      x,
      z: s.objects[0].entity!.z,
      rotationY: s.objects[0].entity!.rotationY,
    },
    true,
  );
}
test("redo restores undone geometry with a fresh revision and rebuilds history", () => {
  const s0 = room(),
    s1 = add(s0, "t1");
  const entry: RoomGeometry = geometrySnapshot(s1);
  const undone = undoRoom(s1, true);
  expect(undone.objects).toHaveLength(0);
  expect(undone.revision).toBe(s1.revision + 1);
  const redone = redoRoom(undone, entry, true);
  expect(redone.objects.map((o) => o.entityId)).toEqual(["t1"]);
  expect(redone.revision).toBe(undone.revision + 1);
  expect(redone.history).toHaveLength(2);
  expect(redone.objects[0].entity!.seats).toEqual(s1.objects[0].entity!.seats);
  expect(undone).not.toBe(redone);
});
test("undo and redo round-trip in LIFO order across multiple steps", () => {
  const s1 = add(),
    s2 = move(s1, 9);
  const afterFirstUndo = undoRoom(s2, true);
  const entry2: RoomGeometry = geometrySnapshot(s2);
  const afterSecondUndo = undoRoom(afterFirstUndo, true);
  const entry1: RoomGeometry = geometrySnapshot(afterFirstUndo);
  expect(afterSecondUndo.objects).toHaveLength(0);
  const redone1 = redoRoom(afterSecondUndo, entry1, true);
  expect(redone1.objects.map((o) => o.entity!.x)).toEqual([5]);
  const redone2 = redoRoom(redone1, entry2, true);
  expect(redone2.objects.map((o) => o.entity!.x)).toEqual([9]);
  expect(redone2.objects.map((o) => o.entityId)).toEqual(s2.objects.map((o) => o.entityId));
  const backToStart = undoRoom(redone2, true);
  expect(backToStart.objects.map((o) => o.entity!.x)).toEqual([5]);
});
test("redo keeps current locks and refuses readonly", () => {
  const s1 = add(),
    s2 = move(s1);
  const entry: RoomGeometry = geometrySnapshot(s2);
  const undone = undoRoom(s2, true);
  // 撤销后锁定对象，重做它的几何变化必须被业务保护阻断（与撤销一致）。
  undone.objects[0].entity!.locked = true;
  expect(() => redoRoom(undone, entry, true)).toThrow("已锁定");
  // 未被该次操作移动的对象：席位锁定保持当前值，不回退到条目中的旧值。
  const undone2 = undoRoom(s2, true);
  const seatId = undone2.objects[0].entity!.seats[0].seatId;
  undone2.objects[0].entity!.seats[0].locked = true;
  const redone = redoRoom(undone2, entry, true);
  expect(redone.objects[0].entity!.seats.find(s => s.seatId === seatId)?.locked).toBe(true);
  expect(() => redoRoom(undone, entry, false)).toThrow("只读");
});
test("redo enforces the active capacity policy like undo", () => {
  const policy = experimentalCapacity("PERF-GMIX-VENUE-500");
  let s = commitRoom(
    emptyRoomState(),
    {
      type: "ConfigureRoom",
      baseRevision: 0,
      room: { ...syntheticRoom("redo-cap"), width: 160, depth: 160 },
    },
    true,
  );
  s = commitObject(
    s,
    {
      type: "CreateObject",
      baseRevision: s.revision,
      object: createObject("圆桌", "source", 5, 5),
    },
    true,
    policy,
  );
  const arrange = (tag: string): ObjectCommand => ({
    type: "ArrangeObjects",
    baseRevision: s.revision,
    entityId: "source",
    rows: 10,
    columns: 10,
    spacingX: 3,
    spacingZ: 3,
    x: 5,
    z: 5,
    newIds: Array.from({ length: 99 }, (_, i) => `${tag}${i}`),
  });
  s = commitObject(s, arrange("a"), true, policy);
  s = commitObject(s, arrange("b"), true, policy);
  expect(s.objects).toHaveLength(199);
  const copy = (id: string, base: RoomState, x: number): RoomState =>
    commitObject(
      base,
      {
        type: "CopyObject",
        baseRevision: base.revision,
        entityId: "source",
        newId: id,
        x,
        z: 6,
      },
      true,
      policy,
    );
  const committed = copy("copy", s, 65);
  const committed2 = copy("copy2", committed, 68);
  expect(committed2.objects).toHaveLength(201);
  const entry: RoomGeometry = geometrySnapshot(committed2);
  const undone = undoRoom(committed2, true, policy);
  expect(undone.objects).toHaveLength(200);
  expect(() => redoRoom(undone, entry, true)).toThrow("最多");
  const redone = redoRoom(undone, entry, true, policy);
  expect(redone.objects).toHaveLength(201);
});
