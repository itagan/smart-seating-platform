import { describe, it, expect } from "vitest";
import { focusViewport as focusArea, fitCandidateViewport, visibleSvgViewport } from "../src/venue-viewport";
import {
  beginGesture,
  updateGesture,
  finishGesture,
} from "../src/venue-gesture";
import {
  fitViewport,
  screenPoint,
  zoomViewport,
  panViewport,
  focusViewport,
  transformFromPointer,
  normalizeAngle,
  projectEdit,
  placeCommand,
  editFence,
  previewVenueEdit,
  commitVenueEdit,
} from "../src/venue-editing";
import {
  emptyTemplateWorkspace,
  activeActivity,
  replaceActiveScene,
} from "../src/template-core";
import { syntheticRoom, commitRoom, undoRoom } from "../src/room-core";
import { createObject, worldPoint, objectKinds } from "../src/room-objects";
import {
  activityCommand,
  commitActivity,
  operationsOf,
  rosterFixture,
} from "../src/activity-core";
const clone = <T>(x: T): T => structuredClone(x);
function fixture() {
  let w = emptyTemplateWorkspace();
  w = replaceActiveScene(
    w,
    commitRoom(
      activeActivity(w).scene,
      { type: "ConfigureRoom", baseRevision: 0, room: syntheticRoom("room") },
      true,
    ),
  );
  for (const [id, x] of [
    ["one", 5],
    ["two", 12],
  ] as const)
    w = commitVenueEdit(
      w,
      editFence(w, {
        type: "CreateObject",
        baseRevision: activeActivity(w).scene.revision,
        object: createObject("圆桌", id, x, 7),
      }),
      true,
    );
  return w;
}
type W = ReturnType<typeof fixture>;
function move(w: W, x = 6, z = 6) {
  const s = activeActivity(w).scene,
    e = s.objects[0].entity!;
  return editFence(w, {
    type: "TransformObject",
    baseRevision: s.revision,
    entityId: "one",
    name: e.name,
    x,
    z,
    rotationY: e.rotationY,
  });
}
const act = (
  w: W,
  c: Parameters<typeof activityCommand>[1],
  role: Parameters<typeof commitActivity>[2] = "排座人员",
) => commitActivity(w, activityCommand(w, c), role);
function allocated() {
  let w = fixture();
  w = act(w, { type: "ImportRoster", rows: rosterFixture("正常") });
  w = act(w, { type: "StartTask", outcome: "完成" });
  for (let i = 0; i < 3; i++) w = act(w, { type: "AdvanceTask" });
  return act(w, {
    type: "AdoptCandidate",
    candidateId: operationsOf(activeActivity(w)).task!.candidate!.id,
  });
}
describe("venue viewport and gesture math", () => {
  it("inverts real SVG affine transforms, including offsets, nonuniform scales and rotation", () => {
    for (const m of [
      { a: 32, b: 0, c: 0, d: 32, e: 300, f: 150 },
      { a: 0, b: 18, c: -24, d: 0, e: 490, f: 220 },
      { a: 15, b: 2, c: 3, d: 17, e: -80, f: 40 },
    ]) {
      const p = { x: 5.7, z: 8.2 };
      const q = screenPoint(
        m,
        m.a * p.x + m.c * p.z + m.e,
        m.b * p.x + m.d * p.z + m.f,
      );
      expect(q.x).toBeCloseTo(p.x);
      expect(q.z).toBeCloseTo(p.z);
    }
    expect(() =>
      screenPoint({ a: 0, b: 0, c: 0, d: 0, e: 0, f: 0 }, 1, 2),
    ).toThrow("画布");
  });
  it("keeps the pointer world anchor stable while zooming, clamps zoom and pans without business writes", () => {
    const w = fixture(),
      before = clone(w),
      fit = fitViewport(18, 12.5),
      anchor = { x: 5, z: 7 };
    const next = zoomViewport(fit, fit, anchor, 2);
    expect((anchor.x - next.x) / next.width).toBeCloseTo(
      (anchor.x - fit.x) / fit.width,
    );
    expect((anchor.z - next.z) / next.depth).toBeCloseTo(
      (anchor.z - fit.z) / fit.depth,
    );
    expect(fit.width / zoomViewport(next, fit, anchor, 999).width).toBe(8);
    expect(fit.width / zoomViewport(next, fit, anchor, 0.00001).width).toBe(
      0.25,
    );
    expect(panViewport(next, { x: 4, z: 6 }, { x: 5, z: 8 })).toMatchObject({
      x: next.x - 1,
      z: next.z - 2,
    });
    focusViewport(fit, activeActivity(w).scene.objects[0]);
    expect(w).toEqual(before);
  });
  it("fits a candidate above an expanded overlay using the remaining height", () => {
    const rect = { top: 100, bottom: 500, width: 500, height: 400 };
    const bounds = { minX: 3, maxX: 12, minZ: 2, maxZ: 10 };
    const overlayTop = 200;
    const room = fitViewport(18, 12.5);
    const view = fitCandidateViewport(room, bounds, rect, overlayTop)!;
    const screenY = (z: number) => rect.top + (z - view.z) * rect.height / view.depth;
    expect(screenY(bounds.minZ)).toBeGreaterThan(rect.top + 16);
    expect(screenY(bounds.maxZ)).toBeLessThan(overlayTop - 12);
    expect(fitCandidateViewport(room, bounds, rect, 120)).toBeUndefined();
  });
  it("movement preserves grab offset and heading; rotation uses right-handed Y semantics and normalizes branch cuts", () => {
    const o = createObject("圆桌", "one", 5, 7);
    const c = transformFromPointer(o, { x: 5.3, z: 7.4 }, { x: 8.1, z: 9.2 });
    expect(c.x).toBe(7.8);
    expect(c.z).toBe(8.8);
    expect(c.rotationY).toBe(0);
    const r = transformFromPointer(o, { x: 5, z: 5 }, { x: 3, z: 7 }, true);
    expect(r.rotationY).toBeCloseTo(Math.PI / 2);
    expect(worldPoint({ ...o.entity!, rotationY: r.rotationY }, 1, 0)).toEqual({
      x: 5,
      z: 6,
    });
    expect(Math.abs(normalizeAngle(Math.PI * 4 + 0.1))).toBeLessThan(0.11);
  });
});
describe("venue fenced commits reuse protected scene commands", () => {
  it("a click/no-op writes no revision; one gesture writes one checkpoint; duplicate old release is rejected", () => {
    const w = fixture(),
      before = clone(w),
      s = activeActivity(w).scene,
      e = s.objects[0].entity!;
    const no = move(w, e.x, e.z);
    expect(commitVenueEdit(w, no, true)).toBe(w);
    expect(w).toEqual(before);
    const request = move(w);
    const preview = previewVenueEdit(w, request);
    expect(preview.objects[0].entity!.x).toBe(6);
    expect(w).toEqual(before);
    const next = commitVenueEdit(w, request, true);
    expect(activeActivity(next).scene.history).toHaveLength(
      s.history.length + 1,
    );
    expect(activeActivity(next).scene.revision).toBe(s.revision + 1);
    expect(() => commitVenueEdit(next, request, true)).toThrow("修订");
  });
  it("out-of-room visual projection stays temporary and failed commit is atomic", () => {
    const w = fixture(),
      before = clone(w),
      request = move(w, -2, 6),
      ghost = projectEdit(activeActivity(w).scene, request.command);
    expect(ghost[0].minX).toBeLessThan(0);
    expect(() => commitVenueEdit(w, request, true)).toThrow("超出");
    expect(w).toEqual(before);
  });
  it("fences both activity/workspace revisions and rejects readonly or layout lock", () => {
    const w = fixture(),
      request = move(w);
    expect(() =>
      commitVenueEdit({ ...w, revision: w.revision + 1 }, request, true),
    ).toThrow("修订");
    expect(() =>
      commitVenueEdit({ ...w, activeId: "other" }, request, true),
    ).toThrow("修订");
    expect(() => commitVenueEdit(w, request, false)).toThrow("只读");
    const locked = clone(w);
    activeActivity(locked).scene.objects[0].entity!.locked = true;
    expect(() => commitVenueEdit(locked, move(locked), true)).toThrow("锁定");
  });
  it.each(objectKinds)(
    "places the fixed %s preset with new stable identity; cancelling projection does not allocate",
    (kind) => {
      let w = emptyTemplateWorkspace();
      w = replaceActiveScene(
        w,
        commitRoom(
          activeActivity(w).scene,
          {
            type: "ConfigureRoom",
            baseRevision: 0,
            room: { ...syntheticRoom("room"), width: 30, depth: 24 },
          },
          true,
        ),
      );
      const before = clone(w),
        p = { type: "create" as const, kind, token: "placed" },
        c = placeCommand(activeActivity(w).scene, p, { x: 10.5, z: 8.5 });
      projectEdit(activeActivity(w).scene, c);
      expect(w).toEqual(before);
      const next = commitVenueEdit(w, editFence(w, c), true),
        o = activeActivity(next).scene.objects[0];
      expect(o.entityId).toBe("placed");
      expect(o.entity?.seats.every((s) => s.seatId.startsWith("placed:"))).toBe(
        true,
      );
      expect(activeActivity(next).scene.revision).toBe(
        activeActivity(w).scene.revision + 1,
      );
    },
  );
  it("copy resets assignment and locks, and undo never reuses identities", () => {
    let w = allocated();
    const s = activeActivity(w).scene;
    const locked = clone(w);
    activeActivity(locked).scene.objects[0].entity!.seats[0].locked = true;
    activeActivity(locked).scene.assignments[0].locked = true;
    const request = editFence(
      locked,
      placeCommand(
        activeActivity(locked).scene,
        { type: "copy", entityId: "one", token: "copy" },
        { x: 8, z: 4 },
      ),
    );
    w = commitVenueEdit(locked, request, true);
    const copy = activeActivity(w).scene.objects.find(
      (o) => o.entityId === "copy",
    )!;
    expect(copy.entity!.seats.every((s) => !s.locked)).toBe(true);
    expect(activeActivity(w).scene.assignments).toEqual(
      activeActivity(locked).scene.assignments,
    );
    expect(
      copy.entity!.seats.some((s) =>
        activeActivity(w).scene.assignments.some((a) => a.seatId === s.seatId),
      ),
    ).toBe(false);
    w = replaceActiveScene(w, undoRoom(activeActivity(w).scene, true));
    expect(
      activeActivity(w).scene.objects.some((o) => o.entityId === "copy"),
    ).toBe(false);
    expect(() =>
      commitVenueEdit(
        w,
        editFence(w, {
          type: "CreateObject",
          baseRevision: activeActivity(w).scene.revision,
          object: createObject("圆桌", "copy", 8, 4),
        }),
        true,
      ),
    ).toThrow("使用");
    expect(s.assignments).toHaveLength(12);
  });
  it("occupied/locked deletion and VIP policy references cannot be bypassed through gesture commands", () => {
    let w = allocated();
    expect(() =>
      commitVenueEdit(
        w,
        editFence(w, {
          type: "DeleteObject",
          baseRevision: activeActivity(w).scene.revision,
          entityId: "one",
        }),
        true,
      ),
    ).toThrow("已分配");
    w = act(fixture(), {
      type: "SetRules",
      rules: { vip: true, vipEntityIds: ["one"] },
    });
    expect(() =>
      previewVenueEdit(
        w,
        editFence(w, {
          type: "DeleteObject",
          baseRevision: activeActivity(w).scene.revision,
          entityId: "one",
        }),
      ),
    ).toThrow("VIP");
  });
  it("geometry move preserves person/seat/lock facts, invalidates old candidate and isolates published snapshot", () => {
    let w = allocated();
    w = act(w, {
      type: "ToggleLock",
      personId: operationsOf(activeActivity(w)).people[0].id,
    });
    w = act(w, { type: "SaveVersion", name: "fixed" });
    const id = operationsOf(activeActivity(w)).versions[0].id;
    w = act(w, { type: "ReviewVersion", versionId: id }, "审核人员");
    w = act(w, { type: "PrepareRelease", versionId: id });
    w = act(w, { type: "Publish", versionId: id }, "活动负责人");
    const before = clone(activeActivity(w).scene.assignments),
      frozen = clone(operationsOf(activeActivity(w)).releases[0]);
    w = act(w, { type: "StartTask", outcome: "完成" });
    for (let i = 0; i < 3; i++) w = act(w, { type: "AdvanceTask" });
    const candidate = operationsOf(activeActivity(w)).task!.candidate!.id;
    w = commitVenueEdit(w, move(w), true);
    expect(activeActivity(w).scene.assignments).toEqual(before);
    expect(operationsOf(activeActivity(w)).releases[0]).toEqual(frozen);
    expect(() =>
      act(w, { type: "AdoptCandidate", candidateId: candidate }),
    ).toThrow("旧输入");
    w = replaceActiveScene(w, undoRoom(activeActivity(w).scene, true));
    expect(activeActivity(w).scene.assignments).toEqual(before);
  });
});

describe("precise numerical edits", () => {
  it("retains sub-tenth-degree numeric edits instead of treating them as a no-op", () => {
    const w = fixture(),
      r = move(w, 5, 7);
    if (r.command.type !== "TransformObject") throw Error("fixture");
    r.command.rotationY = (0.02 * Math.PI) / 180;
    const next = commitVenueEdit(w, r, true);
    expect(activeActivity(next).scene.revision).toBe(
      activeActivity(w).scene.revision + 1,
    );
    expect(activeActivity(next).scene.objects[0].entity!.rotationY).toBeCloseTo(
      (0.02 * Math.PI) / 180,
      10,
    );
  });
});

describe("venue pointer sequences", () => {
  const matrix = { a: 20, b: 0, c: 0, d: 20, e: 100, f: 50 };
  const pointer = (x: number, z: number, pointerId = 1) => ({
    pointerId,
    clientX: 100 + x * 20,
    clientY: 50 + z * 20,
  });
  function gesture(w: W, mode: "move" | "rotate" | "pan" = "move") {
    const state = activeActivity(w).scene;
    return beginGesture(
      mode === "pan" ? { mode } : { mode, object: state.objects[0] },
      pointer(5, 7),
      matrix,
      fitViewport(18, 12.5),
      {
        activityId: w.activeId,
        workspaceRevision: w.revision,
        revision: state.revision,
      },
    );
  }
  it("moves a multi-selection as one batch command with one undo checkpoint", () => {
    const w = fixture(),
      state = activeActivity(w).scene,
      g = beginGesture(
        { mode: "move-many", objects: state.objects },
        pointer(5, 7),
        matrix,
        fitViewport(18, 12.5),
        {
          activityId: w.activeId,
          workspaceRevision: w.revision,
          revision: state.revision,
        },
      ),
      moving = updateGesture(g, pointer(7, 8))!;
    expect(moving.command?.type).toBe("BatchTransformObject");
    const completed = finishGesture(moving.gesture, pointer(8, 9))!;
    const next = commitVenueEdit(w, completed.edit!, true),
      after = activeActivity(next).scene;
    expect(after.objects.map((o) => o.entity)).toMatchObject([
      { x: 8, z: 9 },
      { x: 15, z: 9 },
    ]);
    expect(after.history).toHaveLength(state.history.length + 1);
    const undone = undoRoom(after, true);
    expect(undone.objects.map((o) => o.entity)).toMatchObject([
      { x: 5, z: 7 },
      { x: 12, z: 7 },
    ]);
  });
  it("uses the release point even without a final move, commits once and preserves assignments", () => {
    const w = allocated(),
      state = activeActivity(w).scene;
    const g = gesture(w);
    const moving = updateGesture(g, pointer(6, 6))!;
    expect(activeActivity(w).scene).toBe(state);
    const completed = finishGesture(moving.gesture, pointer(7, 5))!;
    const next = commitVenueEdit(w, completed.edit!, true);
    const after = activeActivity(next).scene;
    expect(after.objects[0].entity).toMatchObject({ x: 7, z: 5 });
    expect(after.assignments).toEqual(state.assignments);
    expect(after.history).toHaveLength(state.history.length + 1);
    expect(() => commitVenueEdit(next, completed.edit!, true)).toThrow("修订");
  });
  it("does not require a pointermove to recognize a release beyond the drag threshold", () => {
    const w = fixture(),
      g = gesture(w);
    const completed = finishGesture(g, pointer(6, 6))!;
    expect(completed.edit).not.toBeNull();
    expect(
      activeActivity(commitVenueEdit(w, completed.edit!, true)).scene.objects[0]
        .entity,
    ).toMatchObject({ x: 6, z: 6 });
  });
  it("rejects jitter clicks and a drag returned to its original position", () => {
    const w = fixture(),
      g = gesture(w),
      before = clone(w);
    expect(finishGesture(g, pointer(5.1, 7.1))!.edit).toBeNull(); // <4 CSS pixels.
    const moving = updateGesture(g, pointer(8, 7))!;
    expect(finishGesture(moving.gesture, pointer(5, 7))!.edit).toBeNull();
    expect(w).toEqual(before);
  });
  it("drag-copy commits a CopyObject with fresh identity; unchanged release stays a click and shift locks the axis", () => {
    const w = fixture(),
      state = activeActivity(w).scene,
      fence = {
        activityId: w.activeId,
        workspaceRevision: w.revision,
        revision: state.revision,
      };
    const g = beginGesture(
      { mode: "drag-copy", source: state.objects[0], state, newId: "copy-1" },
      pointer(5, 7),
      matrix,
      fitViewport(18, 12.5),
      fence,
    );
    const moving = updateGesture(g, pointer(7, 8))!;
    expect(moving.command).toMatchObject({
      type: "CopyObject",
      entityId: "one",
      newId: "copy-1",
      x: 7,
      z: 8,
    });
    const completed = finishGesture(moving.gesture, pointer(7, 8))!;
    expect(completed.edit).not.toBeNull();
    const after = activeActivity(commitVenueEdit(w, completed.edit!, true)).scene;
    expect(after.objects).toHaveLength(state.objects.length + 1);
    expect(after.objects.find((o) => o.entityId === "copy-1")?.entity).toMatchObject({ x: 7, z: 8 });
    // 无位移释放（<4px）不提交副本：组件侧收敛为既有 Ctrl/⌘ 单击加选/取消语义。
    const w2 = fixture(),
      state2 = activeActivity(w2).scene,
      fence2 = {
        activityId: w2.activeId,
        workspaceRevision: w2.revision,
        revision: state2.revision,
      };
    const g2 = beginGesture(
      { mode: "drag-copy", source: state2.objects[0], state: state2, newId: "copy-2" },
      pointer(5, 7),
      matrix,
      fitViewport(18, 12.5),
      fence2,
    );
    expect(finishGesture(g2, pointer(5.1, 7.1))!.edit).toBeNull();
    // Shift 锁定主位移轴：主位移为 X，副本 Z 保持源坐标。
    const g3 = beginGesture(
      { mode: "drag-copy", source: state2.objects[0], state: state2, newId: "copy-3" },
      pointer(5, 7),
      matrix,
      fitViewport(18, 12.5),
      fence2,
    );
    const moving3 = updateGesture(g3, pointer(8, 9), false, true)!;
    expect(moving3.command).toMatchObject({ type: "CopyObject", x: 8, z: 7 });
  });
  it("ignores unrelated pointers and releases after cancellation, without writing a checkpoint", () => {
    const w = fixture(),
      state = activeActivity(w).scene,
      g = gesture(w);
    expect(updateGesture(g, pointer(8, 8, 2))).toBeNull();
    expect(finishGesture(g, pointer(8, 8, 2))).toBeNull();
    // The component clears its active gesture on Escape/cancel/blur/lost capture.
    expect(finishGesture(null, pointer(8, 8))).toBeNull();
    expect(activeActivity(w).scene).toBe(state);
  });
  it("requires a matched click for placement; dragging out and back does not create", () => {
    const w = fixture(),
      state = activeActivity(w).scene;
    const g = beginGesture(
      {
        mode: "place",
        state,
        placement: { type: "create", kind: "圆桌", token: "new-table" },
      },
      pointer(9, 4),
      matrix,
      fitViewport(18, 12.5),
      {
        activityId: w.activeId,
        workspaceRevision: w.revision,
        revision: state.revision,
      },
    );
    expect(finishGesture(null, pointer(9, 4))).toBeNull(); // down began outside canvas.
    expect(finishGesture(g, pointer(9, 4, 2))).toBeNull();
    const moved = updateGesture(g, pointer(10, 4))!;
    expect(finishGesture(moved.gesture, pointer(9, 4))!.edit).toBeNull();
    expect(state.objects).toHaveLength(2);
    const clicked = finishGesture(g, pointer(9.1, 4))!;
    const next = activeActivity(commitVenueEdit(w, clicked.edit!, true)).scene;
    expect(next.objects).toHaveLength(3);
    expect(next.objects[2].entity).toMatchObject({ x: 9.1, z: 4 });
    expect(next.objects[2].entityId).toBe("new-table");
    expect(next.history).toHaveLength(state.history.length + 1);
  });
  it("keeps the original gesture revision across delayed release and rejects changed role or layout lock", () => {
    let w = fixture();
    const g = gesture(w);
    const edited = finishGesture(g, pointer(6, 6))!.edit!;
    expect(() => commitVenueEdit(w, edited, false)).toThrow("只读");
    const locked = clone(w);
    activeActivity(locked).scene.objects[0].entity!.locked = true;
    expect(() => commitVenueEdit(locked, edited, true)).toThrow("锁定");
    w = commitVenueEdit(w, move(w, 8, 4), true);
    const before = clone(w);
    expect(() => commitVenueEdit(w, edited, true)).toThrow("修订");
    expect(w).toEqual(before);
  });
  it("samples final pan coordinates without changing scene data", () => {
    const w = fixture(),
      before = clone(w),
      g = gesture(w, "pan");
    const moved = updateGesture(g, pointer(6, 8))!;
    const completed = finishGesture(moved.gesture, pointer(7, 9))!;
    expect(completed.edit).toBeNull();
    expect(completed.view.x).toBeCloseTo(g.view.x - 2);
    expect(completed.view.z).toBeCloseTo(g.view.z - 2);
    expect(w).toEqual(before);
  });
});


describe("continuous placement against current protected scene", () => {
  it("places distinct copies one checkpoint at a time and undoes without changing occupied identities", () => {
    let w = allocated();
    w = act(w, { type: "ToggleLock", personId: operationsOf(activeActivity(w)).people[0].id });
    const before = activeActivity(w).scene;
    for (const [token, x] of [["copy-a", 4], ["copy-b", 10]] as const) {
      const s = activeActivity(w).scene;
      const p = { type: "copy" as const, entityId: "one", token, repeat: true };
      w = commitVenueEdit(w, editFence(w, placeCommand(s, p, { x, z: 3 })), true);
    }
    const s = activeActivity(w).scene;
    expect(s.history.length).toBe(before.history.length + 2);
    expect(s.assignments).toEqual(before.assignments);
    expect(new Set(s.objects.flatMap(o => o.entity!.seats.map(seat => seat.seatId))).size).toBe(40);
    expect(s.objects.slice(2).every(o => !o.entity!.locked && o.entity!.seats.every(seat => !seat.locked))).toBe(true);
    const once = undoRoom(s, true);
    expect(once.objects.map(o => o.entityId)).toEqual(["one", "two", "copy-a"]);
    expect(once.assignments).toEqual(before.assignments);
    const twice = undoRoom(once, true);
    expect(twice.objects).toEqual(before.objects);
    expect(twice.assignments).toEqual(before.assignments);
  });

  it("rejects a suspended placement's old fence after a scene change without losing the earlier placement", () => {
    let w = fixture();
    const first = placeCommand(activeActivity(w).scene, { type: "create", kind: "讲台", token: "podium", repeat: true }, { x: 9, z: 2 });
    w = commitVenueEdit(w, editFence(w, first), true);
    const suspended = editFence(w, placeCommand(activeActivity(w).scene, { type: "create", kind: "讲台", token: "next", repeat: true }, { x: 11, z: 2 }));
    w = commitVenueEdit(w, move(w), true);
    const current = clone(w);
    expect(() => commitVenueEdit(w, suspended, true)).toThrow(/修订/);
    expect(w).toEqual(current);
    expect(activeActivity(w).scene.objects.some(o => o.entityId === "podium")).toBe(true);
    expect(activeActivity(w).scene.objects.some(o => o.entityId === "next")).toBe(false);
  });
});

it('等比居中时，宽屏左右与窄屏上下的可见范围也参与席位裁剪，原相机保持不变', () => {
  const camera = {x:4,z:6,width:10,depth:10};
  expect(visibleSvgViewport(camera,{width:800,height:400})).toEqual({x:-1,z:6,width:20,depth:10});
  expect(visibleSvgViewport(camera,{width:400,height:800})).toEqual({x:4,z:1,width:10,depth:20});
  expect(visibleSvgViewport(camera,{width:0,height:0})).toBe(camera);
  expect(camera).toEqual({x:4,z:6,width:10,depth:10});
});

it('桌席取景利用宽屏与竖屏可见区域并保留原视口比例和缩放上限', () => {
  const fit = {x:0,z:0,width:48,depth:42};
  const area = {minX:16,maxX:32,minZ:18,maxZ:22};
  for (const size of [{width:700,height:360},{width:360,height:700}]) {
    const view = focusArea(fit,area,0,8,size);
    const visible = visibleSvgViewport(view,size);
    expect(view.width / view.depth).toBeCloseTo(48/42);
    expect(view.x + view.width/2).toBeCloseTo(24);
    expect(view.z + view.depth/2).toBeCloseTo(20);
    expect(visible.width).toBeCloseTo(16 / Math.max(.75,1 - 128 / size.width));
    expect(visible.depth).toBeGreaterThanOrEqual(5.6);
  }
  expect(focusArea(fit,{...area,maxX:16.1,maxZ:18.1},0,8,{width:700,height:360}).width).toBe(6);
});
