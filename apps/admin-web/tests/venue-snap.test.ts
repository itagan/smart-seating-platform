import { expect, test } from "vitest";
import {
  applySnap,
  beginGesture,
  computeSnapGuides,
  MARQUEE_MIN_DRAG_PX,
  SNAP_TOLERANCE_PX,
  updateGesture,
  worldSnapThreshold,
  type SnapGuide,
} from "../src/venue-gesture";
import { createObject } from "../src/room-objects";
import { emptyRoomState, syntheticRoom, commitRoom, type RoomObject } from "../src/room-core";
import type { Matrix, Viewport } from "../src/venue-editing";

const room = () =>
  commitRoom(
    emptyRoomState(),
    { type: "ConfigureRoom", baseRevision: 0, room: syntheticRoom("snap-room") },
    true,
  );
const obj = (id: string, x: number, z: number) => createObject("圆桌", id, x, z);

test("worldSnapThreshold converts screen pixels via the current CTM scale", () => {
  // 6px 在 48.15px/米（fit）下约为 0.125 米，而不是 6/(米/px) 的数百米。
  expect(worldSnapThreshold(SNAP_TOLERANCE_PX, 48.14814682541746)).toBeCloseTo(6 / 48.14814682541746, 12);
  // 阈值随缩放变化：放大 4 倍 → 世界半径缩为 1/4。
  expect(worldSnapThreshold(SNAP_TOLERANCE_PX, 192.59)).toBeCloseTo(6 / 192.59, 12);
  expect(worldSnapThreshold(4, 1)).toBe(4);
  // 非法缩放不产生有限吸附半径（避免退化为全图吸附）。
  expect(worldSnapThreshold(6, 0)).toBe(Infinity);
  expect(worldSnapThreshold(6, Number.NaN)).toBe(Infinity);
  expect(SNAP_TOLERANCE_PX).toBe(6);
  expect(MARQUEE_MIN_DRAG_PX).toBe(4);
});

test("computeSnapGuides collects other objects' edges, centers and room lines, excluding self", () => {
  const state = room();
  const a = obj("a", 4, 4);
  const guides = computeSnapGuides([a, obj("b", 10, 8)], ["a"], {
    width: state.room!.width,
    depth: state.room!.depth,
  });
  const values = (axis: "x" | "z") =>
    guides.filter(g => g.axis === axis).map(g => g.value);
  // a 被排除；b（合成圆桌含椅子代理，AABB 半宽 1.45）的边与中心 + 房间线。
  expect(values("x")).toContain(10 - 1.45);
  expect(values("x")).toContain(10 + 1.45);
  expect(values("x")).toContain(10);
  expect(values("z")).toContain(8);
  expect(values("x")).toContain(0);
  expect(values("x")).toContain(state.room!.width / 2);
  expect(values("x")).toContain(state.room!.width);
  expect(values("z")).toContain(state.room!.depth);
  expect(values("x")).not.toContain(4);
});

test("applySnap aligns edges and centers within threshold and stays free outside", () => {
  const guides: SnapGuide[] = [
    { axis: "x", value: 10, kind: "edge" },
    { axis: "x", value: 8, kind: "center" },
    { axis: "z", value: 6, kind: "room" },
  ];
  const half = 1;
  // 中心线吸附：x=7.9 距中心 8 为 0.1，阈值 0.5 内 → x=8。
  expect(applySnap(7.9, 20, half, half, { guides, threshold: 0.5 })).toMatchObject({ x: 8, z: 20 });
  // 左侧边界吸附：x=9.4，guide 10 在右侧，对齐右边缘 → x=9。
  expect(applySnap(9.4, 20, half, half, { guides, threshold: 0.5 })).toMatchObject({ x: 9 });
  // 右侧边界吸附：x=10.9，guide 10 在左侧，对齐左边缘 → x=11。
  expect(applySnap(10.9, 20, half, half, { guides, threshold: 0.5 })).toMatchObject({ x: 11 });
  // 房间线 6：z=6.5 → guide 在左，对齐左边缘 minZ → z=7（恰在阈值边界）。
  expect(applySnap(20, 6.5, half, half, { guides, threshold: 0.5 })).toMatchObject({ z: 7 });
  // 阈值外保持原值且无参考线。
  const free = applySnap(12, 20, half, half, { guides, threshold: 0.5 });
  expect(free).toMatchObject({ x: 12, z: 20 });
  expect(free.guides).toEqual([]);
  // 阈值内返回命中的参考线。
  const snapped = applySnap(8.1, 20, half, half, { guides, threshold: 0.5 });
  expect(snapped.guides).toEqual([{ axis: "x", value: 8, kind: "center" }]);
});

const matrix: Matrix = { a: 40, b: 0, c: 0, d: 40, e: 0, f: 0 };
const view: Viewport = { x: 0, z: 0, width: 20, depth: 20 };
const world = (x: number, z: number): { pointerId: number; clientX: number; clientY: number } => ({
  pointerId: 1,
  clientX: x * 40,
  clientY: z * 40,
});

test("move gesture snaps onto a neighbour edge and reports the guide; Alt bypass keeps raw position", () => {
  const state = room();
  (state.objects as RoomObject[]).push(obj("mover", 5, 5), obj("peer", 10, 5));
  const guides = computeSnapGuides(state.objects, ["mover"], { width: 24, depth: 16 });
  const gesture = beginGesture(
    { mode: "move", object: state.objects.find(o => o.entityId === "mover")! },
    world(5, 5),
    matrix,
    view,
    { activityId: "a", workspaceRevision: 1, revision: state.revision },
    { guides, threshold: 0.3 },
  );
  // 目标 x=7.2：peer 左边界 8.55 在右侧，对齐 mover 右边缘 → x = 8.55 − 1.45 = 7.1。
  const projection = updateGesture(gesture, world(7.2, 6), false);
  expect(projection).toBeTruthy();
  const command = projection!.command!;
  expect(command.type).toBe("TransformObject");
  if (command.type !== "TransformObject") return;
  expect(command.x).toBeCloseTo(7.1, 6);
  expect(command.z).toBeCloseTo(6, 6);
  expect(projection!.snapLines!.some(g => g.axis === "x" && g.value === 8.55)).toBe(true);
  // Alt bypass：同点位不吸附。
  const raw = updateGesture(gesture, world(7.2, 6), true)!;
  const rawCommand = raw.command!;
  if (rawCommand.type !== "TransformObject") return;
  expect(rawCommand.x).toBeCloseTo(7.2, 6);
  expect(raw.snapLines).toEqual([]);
});

test("rotate and place gestures never snap", () => {
  const state = room();
  (state.objects as RoomObject[]).push(obj("mover", 5, 5), obj("peer", 10, 5));
  const guides = computeSnapGuides(state.objects, ["mover"], { width: 24, depth: 16 });
  const gesture = beginGesture(
    { mode: "rotate", object: state.objects.find(o => o.entityId === "mover")! },
    world(5, 5),
    matrix,
    view,
    { activityId: "a", workspaceRevision: 1, revision: state.revision },
    { guides, threshold: 1 },
  );
  const projection = updateGesture(gesture, world(7, 5), false)!;
  const command = projection.command!;
  if (command.type !== "TransformObject") return;
  expect(command.x).toBe(5);
  expect(command.z).toBe(5);
  expect(projection.snapLines).toEqual([]);
});
