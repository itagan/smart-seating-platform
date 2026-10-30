import { describe, it, expect } from "vitest";
import {
  emptyTemplateWorkspace,
  activeActivity,
  replaceActiveScene,
  commitTemplate,
} from "../src/template-core";
import { syntheticRoom, commitRoom, undoRoom } from "../src/room-core";
import { createObject, commitObject } from "../src/room-objects";
import {
  activityCommand,
  commitActivity,
  previewActivity,
  operationsOf,
  rosterFixture,
  lookupPublished,
  seatCatalog,
  activitySnapshot,
  activityIssues,
  type ActivityIntent,
  type ActivityRole,
} from "../src/activity-core";
const copy = <T>(x: T): T => structuredClone(x);
function fixture() {
  let w = emptyTemplateWorkspace();
  let s = commitRoom(
    activeActivity(w).scene,
    { type: "ConfigureRoom", baseRevision: 0, room: syntheticRoom("room") },
    true,
  );
  for (const [kind, id, x, z] of [
    ["圆桌", "table-a", 5, 7],
    ["圆桌", "table-b", 12, 7],
    ["舞台", "stage", 9, 2],
  ] as const)
    s = commitObject(
      s,
      {
        type: "CreateObject",
        baseRevision: s.revision,
        object: createObject(kind, id, x, z),
      },
      true,
    );
  w = replaceActiveScene(w, { ...s, revision: 1 });
  return w;
}
type W = ReturnType<typeof fixture>;
const apply = (w: W, c: ActivityIntent, role: ActivityRole = "排座人员") =>
  commitActivity(w, activityCommand(w, c), role);
const imported = () =>
  apply(fixture(), { type: "ImportRoster", rows: rosterFixture("正常") });
function completed() {
  let w = imported();
  w = apply(w, {
    type: "SetRules",
    rules: { vip: true, vipEntityIds: ["table-a"] },
  });
  w = apply(w, { type: "StartTask", outcome: "完成" });
  for (let i = 0; i < 3; i++) w = apply(w, { type: "AdvanceTask" });
  return w;
}
const candidate = (w: W) => operationsOf(activeActivity(w)).task!.candidate!;
const placed = () => {
  const w = completed();
  return apply(w, { type: "AdoptCandidate", candidateId: candidate(w).id });
};
const person = (w: W, n = 0) => operationsOf(activeActivity(w)).people[n];
const seat = (w: W, n = 0) => seatCatalog(activeActivity(w).scene)[n].seatId;
describe("R10 activity operations on synthetic meter configuration", () => {
  it("golden journey derives 20 seats; previews cancel without writes; import preserves identity on increment", () => {
    let w = fixture();
    expect(seatCatalog(activeActivity(w).scene)).toHaveLength(20);
    const before = copy(w),
      cmd = activityCommand(w, {
        type: "ImportRoster",
        rows: rosterFixture("正常"),
      });
    const p = previewActivity(w, cmd, "排座人员");
    expect(w).toEqual(before);
    expect(
      operationsOf(activeActivity(p)).people.filter((p) => p.vip),
    ).toHaveLength(2);
    w = commitActivity(w, cmd, "排座人员");
    const id = person(w, 2).id;
    w = apply(w, { type: "ImportRoster", rows: rosterFixture("增量") });
    expect(person(w, 2).id).toBe(id);
    expect(person(w, 2).name).toContain("更新");
    expect(operationsOf(activeActivity(w)).people).toHaveLength(13);
  });
  it("invalid import is atomic, stale fences and readonly are rejected", () => {
    const w = imported(),
      b = copy(w);
    expect(() =>
      apply(w, { type: "ImportRoster", rows: rosterFixture("错误") }),
    ).toThrow("名单");
    expect(w).toEqual(b);
    const cmd = activityCommand(w, {
      type: "SetRules",
      rules: { vip: false, vipEntityIds: [] },
    });
    expect(() =>
      commitActivity({ ...w, revision: w.revision + 1 }, cmd, "排座人员"),
    ).toThrow("修订");
    expect(() => commitActivity(w, cmd, "审核人员")).toThrow("权限");
  });
  it("explicit VIP ids validate and do not use legacy A zone", () => {
    let w = imported();
    expect(() =>
      apply(w, { type: "SetRules", rules: { vip: true, vipEntityIds: [] } }),
    ).toThrow("选择");
    expect(() =>
      apply(w, {
        type: "SetRules",
        rules: { vip: true, vipEntityIds: ["stage"] },
      }),
    ).toThrow("引用");
    w = apply(w, {
      type: "SetRules",
      rules: { vip: true, vipEntityIds: ["table-b"] },
    });
    expect(() =>
      apply(w, {
        type: "Assign",
        pairs: [{ personId: person(w).id, seatId: seat(w) }],
      }),
    ).toThrow("VIP");
  });
  it("duplicate occupation and half batch never commit", () => {
    const w = imported(),
      before = copy(w);
    expect(() =>
      apply(w, {
        type: "Assign",
        pairs: [
          { personId: person(w).id, seatId: seat(w) },
          { personId: person(w, 1).id, seatId: seat(w) },
        ],
      }),
    ).toThrow("重复");
    expect(w).toEqual(before);
    expect(() =>
      apply(w, {
        type: "Assign",
        pairs: [
          { personId: person(w).id, seatId: seat(w) },
          { personId: "missing", seatId: seat(w, 1) },
        ],
      }),
    ).toThrow("应排");
    expect(w).toEqual(before);
  });
  it("disabled/reserved seats and status changes enforce eligibility", () => {
    let w = imported();
    w = apply(w, {
      type: "SetPolicy",
      seatId: seat(w),
      policy: { disabled: true, reserved: false },
    });
    expect(() =>
      apply(w, {
        type: "Assign",
        pairs: [{ personId: person(w).id, seatId: seat(w) }],
      }),
    ).toThrow("禁用");
    w = apply(w, {
      type: "SetPolicy",
      seatId: seat(w),
      policy: { disabled: false, reserved: true },
    });
    expect(() =>
      apply(w, {
        type: "Assign",
        pairs: [{ personId: person(w, 2).id, seatId: seat(w) }],
      }),
    ).toThrow("资格");
    w = apply(w, {
      type: "Assign",
      pairs: [{ personId: person(w).id, seatId: seat(w) }],
    });
    w = apply(w, { type: "SetStatus", personId: person(w).id, status: "缺席" });
    expect(activeActivity(w).scene.assignments).toHaveLength(0);
  });
  it("candidate generation, adoption and manual swap obey VIP and preserve locks", () => {
    let w = placed();
    expect(activeActivity(w).scene.assignments).toHaveLength(12);
    const p = person(w).id;
    w = apply(w, { type: "ToggleLock", personId: p });
    const old = activeActivity(w).scene.assignments.find(
      (a) => a.personId === p,
    )!;
    expect(() =>
      apply(w, { type: "SetStatus", personId: p, status: "缺席" }),
    ).toThrow("锁定");
    expect(() => apply(w, { type: "RemoveAssignment", personId: p })).toThrow(
      "锁定",
    );
    w = apply(w, { type: "StartTask", outcome: "完成" });
    for (let i = 0; i < 3; i++) w = apply(w, { type: "AdvanceTask" });
    expect(candidate(w).assignments.find((a) => a.personId === p)).toEqual(old);
  });
  it.each(["people", "rules", "geometry"] as const)(
    "old candidate blocked after %s changes",
    (kind) => {
      let w = completed();
      const id = candidate(w).id;
      if (kind === "people")
        w = apply(w, { type: "ImportRoster", rows: rosterFixture("增量") });
      else if (kind === "rules")
        w = apply(w, {
          type: "SetRules",
          rules: { vip: false, vipEntityIds: [] },
        });
      else
        w = replaceActiveScene(w, {
          ...activeActivity(w).scene,
          revision: activeActivity(w).scene.revision + 1,
        });
      expect(() =>
        apply(w, { type: "AdoptCandidate", candidateId: id }),
      ).toThrow("旧输入");
    },
  );
  it("cancelled tasks cannot finish; partial and timeout are not complete arrangements", () => {
    let w = imported();
    w = apply(w, { type: "StartTask", outcome: "完成" });
    w = apply(w, { type: "CancelTask" });
    expect(() => apply(w, { type: "AdvanceTask" })).toThrow("结束");
    w = apply(w, { type: "StartTask", outcome: "部分结果" });
    for (let i = 0; i < 3; i++) w = apply(w, { type: "AdvanceTask" });
    expect(candidate(w).partial).toBe(true);
    w = apply(w, { type: "AdoptCandidate", candidateId: candidate(w).id });
    w = apply(w, { type: "SaveVersion", name: "partial" });
    const v = operationsOf(activeActivity(w)).versions[0];
    expect(() =>
      apply(w, { type: "ReviewVersion", versionId: v.id }, "审核人员"),
    ).toThrow("全部入座");
  });
  it("geometry move/rotate retains assignment ids; VIP reference and occupied deletion protected", () => {
    let w = placed(),
      s = activeActivity(w).scene;
    const assignments = copy(s.assignments);
    s = commitObject(
      s,
      {
        type: "TransformObject",
        baseRevision: s.revision,
        entityId: "table-a",
        name: "VIP桌",
        x: 5,
        z: 6,
        rotationY: Math.PI / 2,
      },
      true,
    );
    w = replaceActiveScene(w, s);
    expect(activeActivity(w).scene.assignments).toEqual(assignments);
    expect(() =>
      commitObject(
        s,
        { type: "DeleteObject", baseRevision: s.revision, entityId: "table-a" },
        true,
      ),
    ).toThrow("已分配");
    let empty = imported();
    empty = apply(empty, {
      type: "SetRules",
      rules: { vip: true, vipEntityIds: ["table-a"] },
    });
    const e = activeActivity(empty).scene;
    const next = commitObject(
      e,
      { type: "DeleteObject", baseRevision: e.revision, entityId: "table-a" },
      true,
    );
    expect(() => replaceActiveScene(empty, next)).toThrow("VIP桌组引用");
    expect(() => replaceActiveScene(empty, undoRoom(e, true))).not.toThrow();
  });
  it("undo respects current locks and monotonic revisions, allows legal restoration", () => {
    let w = imported();
    w = apply(w, {
      type: "Assign",
      pairs: [{ personId: person(w).id, seatId: seat(w) }],
    });
    const rev = activeActivity(w).scene.revision;
    w = apply(w, { type: "Undo" });
    expect(activeActivity(w).scene.assignments).toHaveLength(0);
    expect(activeActivity(w).scene.revision).toBeGreaterThan(rev);
    w = apply(w, {
      type: "Assign",
      pairs: [{ personId: person(w).id, seatId: seat(w) }],
    });
    w = apply(w, { type: "ToggleLock", personId: person(w).id });
    expect(() => apply(w, { type: "Undo" })).toThrow("锁定");
  });
  it("activity switching and template creation never copy operations or accept foreign commands", () => {
    let w = placed();
    const a = activeActivity(w);
    const save = {
      type: "SaveTemplate" as const,
      activityId: a.id,
      baseRevision: w.revision,
      baseSceneRevision: a.scene.revision,
      templateId: "venue",
      versionId: "v1",
      kind: "VENUE" as const,
      name: "布局",
      expectedVersion: 0,
    };
    w = commitTemplate(w, save, true);
    const cmd = activityCommand(w, {
      type: "SetRules",
      rules: { vip: false, vipEntityIds: [] },
    });
    const v = w.templates[0];
    w = commitTemplate(
      w,
      {
        type: "CreateActivity",
        activityId: a.id,
        baseRevision: w.revision,
        baseSceneRevision: a.scene.revision,
        versionId: v.versionId,
        activityIdNew: "second",
        roomId: "room2",
        name: "活动B",
        entityIds: Object.fromEntries(
          v.items.map((x, i) => [x.key, `new-${i}`]),
        ),
      },
      true,
    );
    expect(operationsOf(activeActivity(w)).people).toHaveLength(0);
    expect(activeActivity(w).scene.assignments).toHaveLength(0);
    expect(
      w.activities.find((x) => x.id === a.id)?.scene.assignments,
    ).toHaveLength(12);
    expect(() => commitActivity(w, cmd, "排座人员")).toThrow("活动");
  });
  it("frozen approval/release survives draft mutations and lookup cannot read draft", () => {
    let w = placed();
    w = apply(w, { type: "SaveVersion", name: "交付v1" });
    const v = operationsOf(activeActivity(w)).versions[0];
    const frozen = copy(v.data);
    expect(() =>
      apply(w, { type: "Publish", versionId: v.id }, "活动负责人"),
    ).toThrow("审核");
    expect(() => apply(w, { type: "ReviewVersion", versionId: v.id })).toThrow(
      "权限",
    );
    w = apply(w, { type: "ReviewVersion", versionId: v.id }, "审核人员");
    w = apply(w, { type: "PrepareRelease", versionId: v.id });
    w = apply(w, { type: "Publish", versionId: v.id }, "活动负责人");
    expect(
      Object.isFrozen(operationsOf(activeActivity(w)).releases[0].data.scene),
    ).toBe(true);
    w = apply(w, { type: "ImportRoster", rows: rosterFixture("增量") });
    expect(operationsOf(activeActivity(w)).releases[0].data).toEqual(frozen);
    expect(operationsOf(activeActivity(w)).versions[0].data).toEqual(frozen);
    expect(() =>
      apply(w, { type: "Publish", versionId: v.id }, "活动负责人"),
    ).toThrow("输入已变化");
  });
  it("capacity diagnostics use actual new seats and reserved constraints", () => {
    let w = imported();
    for (const s of seatCatalog(activeActivity(w).scene).slice(0, 12))
      w = apply(w, {
        type: "SetPolicy",
        seatId: s.seatId,
        policy: { disabled: true, reserved: false },
      });
    expect(activityIssues(activeActivity(w)).join()).toContain("不足");
    const s = activitySnapshot(activeActivity(w));
    expect(s.scene.room?.source).toBe("SYNTHETIC");
    expect(s.scene.room?.coordinateSystem).toBe("Y_UP_METERS");
  });
});
describe("R10 defensive boundaries", () => {
  it("adoption independently rejects a forged result with duplicate seats or moved locks", () => {
    let w = completed(),
      c = candidate(w);
    let bad = copy(w);
    bad.activities.find(
      (a) => a.id === bad.activeId,
    )!.operations!.task!.candidate!.assignments[1].seatId =
      c.assignments[0].seatId;
    expect(() =>
      apply(bad, { type: "AdoptCandidate", candidateId: c.id }),
    ).toThrow("重复");
    w = apply(w, { type: "AdoptCandidate", candidateId: c.id });
    w = apply(w, { type: "ToggleLock", personId: person(w).id });
    w = apply(w, { type: "StartTask", outcome: "完成" });
    for (let i = 0; i < 3; i++) w = apply(w, { type: "AdvanceTask" });
    bad = copy(w);
    bad.activities.find(
      (a) => a.id === bad.activeId,
    )!.operations!.task!.candidate!.assignments[0].seatId = seat(w, 19);
    expect(() =>
      apply(bad, { type: "AdoptCandidate", candidateId: candidate(w).id }),
    ).toThrow("锁定");
  });
  it("reserved seats are preferred for VIP without falsely losing normal capacity", () => {
    let w = imported();
    for (const s of seatCatalog(activeActivity(w).scene).slice(10))
      w = apply(w, {
        type: "SetPolicy",
        seatId: s.seatId,
        policy: { disabled: false, reserved: true },
      });
    w = apply(w, { type: "StartTask", outcome: "完成" });
    for (let i = 0; i < 3; i++) w = apply(w, { type: "AdvanceTask" });
    expect(candidate(w).partial).toBe(false);
    expect(candidate(w).assignments).toHaveLength(12);
  });
  it("special external keys remain stable identities and undo does not recycle ids", () => {
    let w = fixture();
    const row = { ...rosterFixture("正常")[0], external: "__proto__" };
    w = apply(w, { type: "ImportRoster", rows: [row] });
    const id = person(w).id;
    w = apply(w, { type: "Undo" });
    w = apply(w, { type: "ImportRoster", rows: [{ ...row, name: "更新" }] });
    expect(person(w).id).toBe(id);
    expect(operationsOf(activeActivity(w)).people).toHaveLength(1);
  });
  it("scene handlers cannot replace allocations and policies cannot lose references", () => {
    let w = placed(),
      s = activeActivity(w).scene;
    expect(() =>
      replaceActiveScene(w, {
        ...s,
        revision: s.revision + 1,
        assignments: [],
      }),
    ).toThrow("不能改变活动分配");
    w = imported();
    const id = seat(w, 10);
    w = apply(w, {
      type: "SetPolicy",
      seatId: id,
      policy: { disabled: true, reserved: false },
    });
    s = activeActivity(w).scene;
    const next = commitObject(
      s,
      { type: "DeleteObject", baseRevision: s.revision, entityId: "table-b" },
      true,
    );
    expect(() => replaceActiveScene(w, next)).toThrow("引用不存在");
  });
  it("frozen snapshots do not share mutable draft objects and approvals belong to one version", () => {
    let w = placed();
    w = apply(w, { type: "SaveVersion", name: "one" });
    let o = operationsOf(activeActivity(w));
    w = apply(
      w,
      { type: "ReviewVersion", versionId: o.versions[0].id },
      "审核人员",
    );
    w = apply(w, { type: "SaveVersion", name: "two" });
    o = operationsOf(activeActivity(w));
    expect(o.versions[0].approved).toBe(true);
    expect(o.versions[1].approved).toBe(false);
    expect(o.versions[0].data.people).not.toBe(o.people);
    expect(Object.isFrozen(o.versions[0].data.scene.objects)).toBe(true);
  });
});

describe("R10 local lookup index", () => {
  it("prepares an actual frozen index, retains duplicate names, and reads only published input", () => {
    let w = placed();
    const rows = rosterFixture("正常");
    rows[1].name = rows[0].name;
    w = apply(w, { type: "ImportRoster", rows });
    w = apply(w, { type: "SaveVersion", name: "lookup" });
    let o = operationsOf(activeActivity(w));
    const id = o.versions[0].id;
    w = apply(w, { type: "ReviewVersion", versionId: id }, "审核人员");
    w = apply(w, { type: "PrepareRelease", versionId: id });
    o = operationsOf(activeActivity(w));
    expect(o.versions[0].lookupIndex?.byName[rows[0].name]).toHaveLength(2);
    w = apply(w, { type: "Publish", versionId: id }, "活动负责人");
    const release = operationsOf(activeActivity(w)).releases[0];
    expect(Object.isFrozen(release.lookupIndex.byName)).toBe(true);
    expect(lookupPublished(release, "合成嘉宾01")).toHaveLength(2);
    expect(lookupPublished(release, "DEMO-02")).toHaveLength(1);
    expect(lookupPublished(release, "")).toHaveLength(0);
    rows[0].name = "草稿新名";
    w = apply(w, { type: "ImportRoster", rows });
    expect(
      lookupPublished(operationsOf(activeActivity(w)).releases[0], "DEMO-01")[0]
        .name,
    ).toBe("合成嘉宾01");
  });
});
describe("R10 task terminal scenarios", () => {
  it.each([
    ["超时有候选", "超时", true],
    ["超时无候选", "超时", false],
    ["执行失败", "失败", false],
  ] as const)(
    "%s keeps the frozen input and does not write allocations",
    (outcome, state, hasCandidate) => {
      let w = imported();
      w = apply(w, { type: "StartTask", outcome });
      const source = copy(operationsOf(activeActivity(w)).task!.source);
      for (let i = 0; i < 3; i++) w = apply(w, { type: "AdvanceTask" });
      const task = operationsOf(activeActivity(w)).task!;
      expect(task.state).toBe(state);
      expect(!!task.candidate).toBe(hasCandidate);
      expect(task.source).toEqual(source);
      expect(activeActivity(w).scene.assignments).toHaveLength(0);
      expect(() => apply(w, { type: "AdvanceTask" })).toThrow("结束");
    },
  );
});
