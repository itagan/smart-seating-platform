import { test, expect } from "vitest";
import { syntheticRoom, commitRoom, emptyRoomState } from "../src/room-core";
import { createObject, commitObject, previewObject } from "../src/room-objects";

function fixture200() {
  let s: any = commitRoom(emptyRoomState(), { type: "ConfigureRoom", baseRevision: 0, room: { ...syntheticRoom("perf"), width: 100, depth: 80 } }, true);
  const base = Array.from({ length: 200 }, (_, i) => createObject("圆桌", `t${i}`, 0, 0));
  s = { ...s, objects: base.map((o, i) => ({
    entityId: `t${i}`,
    entity: { ...o.entity!, x: 2 + (i % 20) * 4.5, z: 2 + Math.floor(i / 20) * 7.5 },
    minX: 0, maxX: 10, minZ: 0, maxZ: 10, topY: 1,
  })) };
  return s;
}
const move = (s: any) => ({ type: "TransformObject", baseRevision: s.revision, entityId: "t0", name: s.objects[0].entity!.name, x: s.objects[0].entity!.x + 1, z: s.objects[0].entity!.z, rotationY: s.objects[0].entity!.rotationY } as const);

test("未变对象在提交后保持引用，被修改对象实体与席位全新", () => {
  const s0 = fixture200();
  const before = s0.objects;
  const s1 = commitObject(s0, move(s0), true);
  expect(s1.objects.length).toBe(200);
  expect(s1.objects[0]).not.toBe(before[0]);
  expect(s1.objects[0].entity).not.toBe(before[0].entity);
  expect(s1.objects[0].entity!.seats[0]).not.toBe(before[0].entity!.seats[0]);
  for (let i = 1; i < 200; i++) expect(s1.objects[i]).toBe(before[i]);
});

test("预览态与确认态共享未变对象引用（候选不脱离场景）", () => {
  const s0 = fixture200();
  const preview = previewObject(s0, move(s0));
  expect(preview.objects[0]).not.toBe(s0.objects[0]);
  for (let i = 1; i < 200; i++) expect(preview.objects[i]).toBe(s0.objects[i]);
});

test("历史快照与确认态隔离：共享引用下提交不回写历史", () => {
  const s0 = fixture200();
  const s1 = commitObject(s0, move(s0), true);
  const snapshot = s1.history.at(-1)!;
  expect(snapshot.objects[0].entity!.x).toBe(s0.objects[0].entity!.x);
  expect(snapshot.objects[1]).not.toBe(s1.objects[1]); // 快照深拷贝，与确认态隔离
  // 再提交一次修改 t1：历史第二条（200 对象预态快照）不受影响
  const s2 = commitObject(s1, { type: "TransformObject", baseRevision: s1.revision, entityId: "t1", name: s1.objects[1].entity!.name, x: s1.objects[1].entity!.x + 1, z: s1.objects[1].entity!.z, rotationY: 0 }, true);
  expect(s2.history[1].objects[0].entity!.x).toBe(s0.objects[0].entity!.x);
  expect(s2.history[1].objects[1].entity!.x).toBe(s0.objects[1].entity!.x);
});
