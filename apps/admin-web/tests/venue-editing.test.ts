import { describe, it, expect } from "vitest";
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
