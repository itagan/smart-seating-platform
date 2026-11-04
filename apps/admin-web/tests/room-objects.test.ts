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
test("batch array is one atomic checkpoint, creates stable identities and is undoable", () => {
  const s = add(room(), "source"),
    before = JSON.stringify(s),
    command = {
      type: "ArrangeObjects",
      baseRevision: s.revision,
      entityId: "source",
      x: 2,
      z: 2,
      rows: 2,
      columns: 3,
      spacingX: 3,
      spacingZ: 3,
      newIds: ["a", "b", "c", "d", "e"],
    } satisfies ObjectCommand;
  const projection = previewObject(s, command);
  expect(projection.revision).toBe(s.revision);
  expect(projection.objects).toHaveLength(6);
  expect(JSON.stringify(s)).toBe(before);
  const next = commitObject(s, command, true);
  expect(next.objects.map((o) => o.entityId)).toEqual([
    "source", "a", "b", "c", "d", "e",
  ]);
  expect(next.objects.map((o) => o.entity!.x)).toEqual([2, 5, 8, 2, 5, 8]);
  expect(next.objects.map((o) => o.entity!.z)).toEqual([2, 2, 2, 5, 5, 5]);
  expect(
    new Set(next.objects.flatMap((o) => o.entity!.seats.map((s) => s.seatId)))
      .size,
  ).toBe(60);
  const undone = undoRoom(next, true);
  expect(undone.objects.map((o) => o.entityId)).toEqual(["source"]);
  expect(undone.objects[0].entity).toMatchObject({ x: 5, z: 5 });
  expect(() =>
    commitObject(undone, { ...command, baseRevision: undone.revision }, true),
  ).toThrow("身份");
});
test("batch transforms move all selected objects atomically and reject any locked or missing item", () => {
  let s = add(room(), "one");
  s = commitObject(s, {
    type: "CreateObject",
    baseRevision: s.revision,
    object: createObject("长桌", "two", 10, 8),
  }, true);
  const before = JSON.stringify(s),
    moves = s.objects.map((o) => ({
      entityId: o.entityId,
      name: o.entity!.name,
      x: o.entity!.x + 1,
      z: o.entity!.z + 1,
      rotationY: o.entity!.rotationY,
    }));
  const next = commitObject(s, {
    type: "BatchTransformObject",
    baseRevision: s.revision,
    moves,
  }, true);
  expect(next.objects.map((o) => o.entity!.x)).toEqual([6, 11]);
  expect(undoRoom(next, true).objects.map((o) => o.entity!.x)).toEqual([5, 10]);
  const locked = cloneState(s);
  locked.objects[1].entity!.locked = true;
  expect(() =>
    commitObject(locked, {
      type: "BatchTransformObject",
      baseRevision: locked.revision,
      moves,
    }, true),
  ).toThrow("锁定");
  expect(() =>
    commitObject(s, {
      type: "BatchTransformObject",
      baseRevision: s.revision,
      moves: [...moves.slice(0, 1), { ...moves[1], entityId: "missing" }],
    }, true),
  ).toThrow("不存在");
  expect(JSON.stringify(s)).toBe(before);
});
function cloneState(s: RoomState) {
  return structuredClone(s);
}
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

test('batch bounds errors name the offending object and keep the whole confirmed scene unchanged', () => {
  let s=add(room(),'first');
  s=commitObject(s,{type:'CreateObject',baseRevision:s.revision,object:createObject('讲台','device',15,2)},true);
  const before=JSON.stringify(s), c:ObjectCommand={type:'BatchTransformObject',baseRevision:s.revision,
    moves:s.objects.map(o=>({entityId:o.entityId,name:o.entity!.name,x:o.entity!.x+3,z:o.entity!.z,rotationY:0}))};
  expect(()=>commitObject(s,c,true)).toThrow(/讲台.*device/);
  expect(JSON.stringify(s)).toBe(before);
});
test('locked batch errors expose the stable source identity without a partial move', () => {
  let s=add(room(),'locked-table');
  s=commitObject(s,{type:'CreateObject',baseRevision:s.revision,object:createObject('讲台','other',12,3)},true);
  s.objects[0].entity!.locked=true;
  const before=JSON.stringify(s), c:ObjectCommand={type:'BatchTransformObject',baseRevision:s.revision,
    moves:s.objects.map(o=>({entityId:o.entityId,name:o.entity!.name,x:o.entity!.x+1,z:o.entity!.z,rotationY:0}))};
  expect(()=>commitObject(s,c,true)).toThrow(/已锁定.*locked-table/);
  expect(JSON.stringify(s)).toBe(before);
});

test('batch delete removes every selected object in one revision and rejects bad inputs', () => {
  let s=add(room(),'one');
  s=commitObject(s,{type:'CreateObject',baseRevision:s.revision,object:createObject('长桌','two',10,8)},true);
  const ids=s.objects.map(o=>o.entityId), before=JSON.stringify(s);
  const next=commitObject(s,{type:'BatchDeleteObjects',baseRevision:s.revision,entityIds:ids},true);
  expect(next.objects).toHaveLength(0);
  expect(next.revision).toBe(s.revision+1);
  expect(JSON.stringify(s)).toBe(before);
  expect(()=>previewObject(s,{type:'BatchDeleteObjects',baseRevision:s.revision,entityIds:[ids[0]!,'missing']})).toThrow('不存在');
  expect(()=>previewObject(s,{type:'BatchDeleteObjects',baseRevision:s.revision,entityIds:[ids[0]!,ids[0]!]})).toThrow('重复');
  expect(()=>previewObject(s,{type:'BatchDeleteObjects',baseRevision:s.revision,entityIds:[]})).toThrow('不能为空');
  const undone=undoRoom(next,true);
  expect(undone.objects.map(o=>o.entityId)).toEqual(ids);
});
test('batch delete is blocked whole by locked objects or assigned seats', () => {
  let s=add(room(),'one');
  s=commitObject(s,{type:'CreateObject',baseRevision:s.revision,object:createObject('长桌','two',10,8)},true);
  const ids=s.objects.map(o=>o.entityId);
  const locked=structuredClone(s) as typeof s;
  locked.objects[0].entity!.locked=true;
  expect(()=>commitObject(locked,{type:'BatchDeleteObjects',baseRevision:locked.revision,entityIds:ids},true)).toThrow(/已锁定.*one/);
  const seatId=s.objects[0].entity!.seats[0]!.seatId;
  const assigned={...s,assignments:[{personId:'p1',seatId,locked:false}]};
  expect(()=>commitObject(assigned,{type:'BatchDeleteObjects',baseRevision:assigned.revision,entityIds:ids},true)).toThrow('不能删除已分配');
});
