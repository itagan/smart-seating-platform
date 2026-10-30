import { expect, test } from "vitest";
import { commitRoom, undoRoom, roomCheckLabel } from "../src/room-core";
import { commitObject, createObject } from "../src/room-objects";
import { createState } from "../src/domain";
import {
  emptyTemplateWorkspace,
  activeActivity,
  replaceActiveScene,
  switchActivity,
  commitTemplate,
  previewTemplate,
  protectTemplateInstance,
  versionById,
  type TemplateWorkspace,
  type TemplateCommand,
  type TemplateIntent,
} from "../src/template-core";
import { syntheticRoom } from "../src/room-core";
function scene(w: TemplateWorkspace) {
  return activeActivity(w).scene;
}
function command(
  w: TemplateWorkspace,
  intent: TemplateIntent,
): TemplateCommand {
  return {
    ...intent,
    activityId: w.activeId,
    baseRevision: w.revision,
    baseSceneRevision: scene(w).revision,
  };
}
function run(w: TemplateWorkspace, intent: TemplateIntent) {
  return commitTemplate(w, command(w, intent), true);
}
function initial() {
  let w = emptyTemplateWorkspace();
  w = replaceActiveScene(
    w,
    commitRoom(
      scene(w),
      { type: "ConfigureRoom", baseRevision: 0, room: syntheticRoom("room-a") },
      true,
    ),
  );
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "CreateObject",
        baseRevision: scene(w).revision,
        object: createObject("圆桌", "table-a"),
      },
      true,
    ),
  );
  return w;
}
function save(
  w: TemplateWorkspace,
  family = "venue",
  kind: "VENUE" | "TABLE" = "VENUE",
  entityId = "table-a",
) {
  const n = w.templates.filter((v) => v.templateId === family).length;
  return run(w, {
    type: "SaveTemplate",
    templateId: family,
    versionId: `${family}-v${n + 1}`,
    expectedVersion: n,
    kind,
    name: `模板${family}`,
    entityId,
  });
}
function instantiate(w: TemplateWorkspace, id = "b", versionId = "venue-v1") {
  const v = versionById(w, versionId);
  return run(w, {
    type: "CreateActivity",
    versionId,
    activityIdNew: id,
    roomId: `room-${id}`,
    entityIds: Object.fromEntries(
      v.items.map((i) => [i.key, `${id}-${i.key}`]),
    ),
    name: `活动${id}`,
  });
}
function move(
  w: TemplateWorkspace,
  x: number,
  id = scene(w).objects[0].entityId,
  name = scene(w).objects.find((o) => o.entityId === id)!.entity!.name,
) {
  const e = scene(w).objects.find((o) => o.entityId === id)!.entity!;
  return replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "TransformObject",
        baseRevision: scene(w).revision,
        entityId: id,
        name,
        x,
        z: e.z,
        rotationY: e.rotationY,
      },
      true,
    ),
  );
}
function upgrade(
  w: TemplateWorkspace,
  versionId: string,
  bindingId = scene(w).bindings[0].id,
) {
  const b = scene(w).bindings.find((b) => b.id === bindingId)!,
    v = versionById(w, versionId);
  return run(w, {
    type: "UpgradeTemplate",
    bindingId,
    versionId,
    entityIds: Object.fromEntries(
      v.items
        .filter((i) => !b.itemIds[i.key])
        .map((i) => [i.key, `new-${versionId}-${i.key}`]),
    ),
  });
}
function protect(w: TemplateWorkspace, type: "assigned" | "seat" | "layout") {
  const s = structuredClone(scene(w)),
    e = s.objects.find((o) => o.entity?.seats.length)!.entity!;
  if (type === "assigned")
    s.assignments = [
      { personId: "person-current", seatId: e.seats[0].seatId, locked: true },
    ];
  if (type === "seat") e.seats[0].locked = true;
  if (type === "layout") e.locked = true;
  s.revision++;
  return replaceActiveScene(w, s);
}
test("save preview is non-mutating; published template is a frozen whitelist without runtime people, locks or permissions", () => {
  let w = protect(initial(), "assigned");
  const s = scene(w);
  s.objects[0].entity!.locked = true;
  s.objects[0].entity!.seats[0].locked = true;
  Object.assign(s.room!, { permissions: ["admin"] });
  const before = JSON.stringify(w),
    c = command(w, {
      type: "SaveTemplate",
      templateId: "venue",
      versionId: "venue-v1",
      expectedVersion: 0,
      kind: "VENUE",
      name: "场馆",
    }),
    p = previewTemplate(w, c);
  expect(JSON.stringify(w)).toBe(before);
  expect(w.templates).toHaveLength(0);
  expect(p.version?.items[0]).toEqual({
    key: "table-a",
    kind: "圆桌",
    name: s.objects[0].entity!.name,
    x: 5,
    z: 5,
    rotationY: 0,
    presetVersionId: "synthetic-圆桌-v1",
  });
  expect(JSON.stringify(p.version)).not.toMatch(
    /person-current|seatId|assignments|locked|permission|roomId/,
  );
  w = commitTemplate(w, c, true);
  expect(Object.isFrozen(w.templates[0].items)).toBe(true);
  expect(() => {
    w.templates[0].items[0].name = "mutated";
  }).toThrow();
  expect(scene(w)).toEqual(s);
});
test("new activity rebuilds room/entity/seat IDs, excludes all locks and assignments, and preserves the original activity", () => {
  const w = save(protect(initial(), "assigned")),
    original = JSON.stringify(activeActivity(w));
  const next = instantiate(w),
    s = scene(next);
  expect(s.room?.roomId).not.toBe(scene(w).room?.roomId);
  expect(s.objects[0].entityId).toBe("b-table-a");
  expect(
    s.objects[0].entity?.seats.every(
      (a) =>
        !scene(w).objects[0].entity?.seats.some((b) => b.seatId === a.seatId),
    ),
  ).toBe(true);
  expect(s.assignments).toEqual([]);
  expect(s.objects[0].entity?.locked).toBe(false);
  expect(s.objects[0].entity?.seats.every((s) => !s.locked)).toBe(true);
  expect(JSON.stringify(next.activities[0])).toBe(original);
  expect(s.bindings[0].versionId).toBe("venue-v1");
  expect(
    previewTemplate(
      w,
      command(w, {
        type: "CreateActivity",
        versionId: "venue-v1",
        activityIdNew: "c",
        roomId: "room-c",
        entityIds: { "table-a": "c-table-a" },
        name: "C",
      }),
    ).impact.removed,
  ).toHaveLength(0);
  expect(() => instantiate(w, "initial-activity")).toThrow("身份");
});
test("instances and library snapshots do not alias; local overrides persist when the source catches up and later changes again", () => {
  let w = instantiate(save(initial()));
  w = move(w, 7);
  expect(scene(w).bindings[0].overrides.items["table-a"]).toEqual({ x: 7 });
  w = switchActivity(w, "initial-activity");
  w = save(move(w, 7));
  w = switchActivity(w, "b");
  w = upgrade(w, "venue-v2");
  expect(scene(w).objects[0].entity?.x).toBe(7);
  expect(scene(w).bindings[0].overrides.items["table-a"]).toEqual({ x: 7 });
  w = switchActivity(w, "initial-activity");
  w = save(move(w, 9));
  w = switchActivity(w, "b");
  w = upgrade(w, "venue-v3");
  expect(scene(w).objects[0].entity?.x).toBe(7);
  expect(versionById(w, "venue-v1").items[0].x).toBe(5);
  expect(versionById(w, "venue-v2").items[0].x).toBe(7);
  expect(versionById(w, "venue-v3").items[0].x).toBe(9);
});
test("reset preview clears explicit overrides only on confirmation, retains local additions, and undo restores provenance and current locks", () => {
  let w = instantiate(save(initial()));
  w = move(w, 7);
  const s = scene(w);
  w = replaceActiveScene(
    w,
    commitRoom(
      s,
      {
        type: "ConfigureRoom",
        baseRevision: s.revision,
        room: { ...s.room!, name: "活动覆盖名" },
      },
      true,
    ),
  );
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "CreateObject",
        baseRevision: scene(w).revision,
        object: createObject("讲台", "local-podium", 12, 8),
      },
      true,
    ),
  );
  const c = command(w, {
      type: "ResetOverrides",
      bindingId: scene(w).bindings[0].id,
    }),
    before = JSON.stringify(w),
    p = previewTemplate(w, c);
  expect(p.impact.cleared).toBe(2);
  expect(JSON.stringify(w)).toBe(before);
  expect(p.scene.objects.some((o) => o.entityId === "local-podium")).toBe(true);
  expect(
    p.scene.objects.find((o) => o.entityId === "b-table-a")?.entity?.x,
  ).toBe(5);
  w = commitTemplate(w, c, true);
  w = protect(w, "seat");
  const lockedId = scene(w).objects[0].entity!.seats[0].seatId;
  const undone = undoRoom(scene(w), true);
  expect(undone.room?.name).toBe("活动覆盖名");
  expect(undone.bindings[0].overrides.items["table-a"]).toEqual({ x: 7 });
  expect(
    undone.objects
      .flatMap((o) => o.entity?.seats || [])
      .find((s) => s.seatId === lockedId)?.locked,
  ).toBe(true);
});
test("upgrade preserves surviving identities, allocates new IDs only for additions, and undo restores the old pinned source", () => {
  let w = instantiate(save(initial()));
  const oldId = scene(w).objects[0].entityId,
    seatIds = scene(w).objects[0].entity!.seats.map((s) => s.seatId);
  w = switchActivity(w, "initial-activity");
  w = move(w, 6);
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "CreateObject",
        baseRevision: scene(w).revision,
        object: createObject("大屏", "screen-a", 12, 10),
      },
      true,
    ),
  );
  w = save(w);
  w = switchActivity(w, "b");
  w = upgrade(w, "venue-v2");
  expect(scene(w).objects[0].entityId).toBe(oldId);
  expect(scene(w).objects[0].entity?.seats.map((s) => s.seatId)).toEqual(
    seatIds,
  );
  expect(scene(w).objects).toHaveLength(2);
  expect(scene(w).objects[1].entityId).toBe("new-venue-v2-screen-a");
  const undo = undoRoom(scene(w), true);
  expect(undo.bindings[0].versionId).toBe("venue-v1");
  expect(undo.objects).toHaveLength(1);
  expect(undo.objects[0].entity?.x).toBe(5);
  w = replaceActiveScene(w, undo);
  w = upgrade(w, "venue-v2");
  expect(scene(w).objects[1].entityId).toBe("new-venue-v2-screen-a");
});
test("upgrade deletion of assigned, seat-locked or layout-locked objects fails atomically", () => {
  for (const protection of ["assigned", "seat", "layout"] as const) {
    let w = instantiate(save(initial()));
    w = protect(w, protection);
    w = switchActivity(w, "initial-activity");
    w = replaceActiveScene(
      w,
      commitObject(
        scene(w),
        {
          type: "DeleteObject",
          entityId: "table-a",
          baseRevision: scene(w).revision,
        },
        true,
      ),
    );
    w = save(w);
    w = switchActivity(w, "b");
    const before = JSON.stringify(w);
    expect(() => upgrade(w, "venue-v2")).toThrow(/分配|锁定/);
    expect(JSON.stringify(w)).toBe(before);
  }
});
test("source deletions with local field overrides require explicit reset; occupied deletion remains blocked after reset", () => {
  let w = instantiate(save(initial()));
  w = move(w, 7);
  w = protect(w, "assigned");
  w = switchActivity(w, "initial-activity");
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "DeleteObject",
        entityId: "table-a",
        baseRevision: scene(w).revision,
      },
      true,
    ),
  );
  w = save(w);
  w = switchActivity(w, "b");
  expect(() => upgrade(w, "venue-v2")).toThrow("局部覆盖");
  w = run(w, { type: "ResetOverrides", bindingId: scene(w).bindings[0].id });
  expect(scene(w).assignments).toHaveLength(1);
  expect(() => upgrade(w, "venue-v2")).toThrow("分配");
});
test("local source deletion is an explicit override; upgrades keep it deleted and reset restores the same stable identity", () => {
  let w = instantiate(save(initial())),
    id = scene(w).objects[0].entityId;
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      { type: "DeleteObject", entityId: id, baseRevision: scene(w).revision },
      true,
    ),
  );
  expect(scene(w).bindings[0].overrides.items["table-a"]).toBeNull();
  w = switchActivity(w, "initial-activity");
  w = save(move(w, 6));
  w = switchActivity(w, "b");
  w = upgrade(w, "venue-v2");
  expect(scene(w).objects).toHaveLength(0);
  w = run(w, { type: "ResetOverrides", bindingId: scene(w).bindings[0].id });
  expect(scene(w).objects[0].entityId).toBe(id);
  expect(scene(w).objects[0].entity?.x).toBe(6);
});
test("current layout locks and room bounds block source updates and reset without partial library or geometry writes", () => {
  let w = instantiate(save(initial()));
  w = protect(w, "layout");
  w = switchActivity(w, "initial-activity");
  w = save(move(w, 6));
  w = switchActivity(w, "b");
  const before = JSON.stringify(w);
  expect(() => upgrade(w, "venue-v2")).toThrow("锁定");
  expect(JSON.stringify(w)).toBe(before);
  w = instantiate(save(initial()));
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "CreateObject",
        object: createObject("舞台", "local-stage", 14, 9),
        baseRevision: scene(w).revision,
      },
      true,
    ),
  );
  w = switchActivity(w, "initial-activity");
  w = replaceActiveScene(
    w,
    commitRoom(
      scene(w),
      {
        type: "ConfigureRoom",
        baseRevision: scene(w).revision,
        room: { ...scene(w).room!, width: 10 },
      },
      true,
    ),
  );
  w = save(w);
  w = switchActivity(w, "b");
  expect(() => upgrade(w, "venue-v2")).toThrow("超出");
});
test("read-only, stale revisions, changed activity and reused identities reject before state replacement", () => {
  const w = save(initial()),
    intent: TemplateIntent = {
      type: "CreateActivity",
      versionId: "venue-v1",
      activityIdNew: "b",
      roomId: "room-b",
      entityIds: { "table-a": "b-table-a" },
      name: "B",
    },
    c = command(w, intent),
    before = JSON.stringify(w);
  expect(() => commitTemplate(w, c, false)).toThrow("只读");
  const newer = move(w, 6);
  expect(() => commitTemplate(newer, c, true)).toThrow("过期");
  const created = commitTemplate(w, c, true);
  expect(() =>
    commitTemplate(
      created,
      {
        ...c,
        baseRevision: created.revision,
        baseSceneRevision: scene(created).revision,
      },
      true,
    ),
  ).toThrow("过期");
  expect(JSON.stringify(w)).toBe(before);
});
test("fixed table templates normalize placement, preserve source versions and copies have fresh IDs without assignments or locks", () => {
  let w = save(initial(), "table-family", "TABLE");
  const v = versionById(w, "table-family-v1");
  expect(v.room).toBeNull();
  expect(v.items[0].x).toBe(0);
  expect(v.items[0].z).toBe(0);
  w = run(w, {
    type: "PlaceTable",
    versionId: v.versionId,
    entityId: "placed-table",
    x: 10,
    z: 5,
  });
  const original = scene(w).objects.find((o) => o.entityId === "placed-table")!;
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "CopyObject",
        baseRevision: scene(w).revision,
        entityId: "placed-table",
        newId: "table-copy",
        x: 10,
        z: 9,
      },
      true,
    ),
  );
  const b = scene(w).bindings.find((b) =>
    Object.values(b.itemIds).includes("table-copy"),
  )!;
  expect(b.versionId).toBe(v.versionId);
  expect(
    scene(w)
      .objects.find((o) => o.entityId === "table-copy")
      ?.entity?.seats.some((s) =>
        original.entity?.seats.some((n) => n.seatId === s.seatId),
      ),
  ).toBe(false);
  expect(scene(w).assignments).toHaveLength(0);
  expect(() =>
    run(w, {
      type: "PlaceTable",
      versionId: v.versionId,
      entityId: "out",
      x: 0,
      z: 0,
    }),
  ).toThrow("超出");
});
test("unsupported table kinds, identity collisions and source type changes cannot be published", () => {
  let w = initial();
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "CreateObject",
        baseRevision: scene(w).revision,
        object: createObject("舞台", "stage", 12, 9),
      },
      true,
    ),
  );
  expect(() => save(w, "bad", "TABLE", "stage")).toThrow("五类");
  w = save(w, "table-family", "TABLE");
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "CreateObject",
        baseRevision: scene(w).revision,
        object: createObject("长桌", "long", 10, 5),
      },
      true,
    ),
  );
  expect(() => save(w, "table-family", "TABLE", "long")).toThrow("类型");
  expect(() =>
    run(w, {
      type: "PlaceTable",
      versionId: "table-family-v1",
      entityId: "table-a",
      x: 10,
      z: 9,
    }),
  ).toThrow("身份");
  const frozen = JSON.stringify(w);
  expect(() =>
    run(w, {
      type: "SaveTemplate",
      templateId: "blank",
      versionId: "blank-v1",
      expectedVersion: 0,
      kind: "VENUE",
      name: " ",
    }),
  ).toThrow("名称");
  expect(() =>
    run(w, {
      type: "PlaceTable",
      versionId: "table-family-v1",
      entityId: "nan-table",
      x: NaN,
      z: 5,
    }),
  ).toThrow();
  expect(JSON.stringify(w)).toBe(frozen);
});
test("unverified dimensions remain unverified through snapshots and new activity; legacy versions never change", () => {
  let w = initial(),
    legacy = createState(),
    old = JSON.stringify(legacy);
  w = replaceActiveScene(
    w,
    commitRoom(
      scene(w),
      {
        type: "ConfigureRoom",
        baseRevision: scene(w).revision,
        room: {
          ...scene(w).room!,
          source: "USER_UNVERIFIED",
          sourceDetail: "运营录入草图，待核验",
        },
      },
      true,
    ),
  );
  w = instantiate(save(w));
  expect(roomCheckLabel(scene(w).room!)).toContain("待核验");
  expect(roomCheckLabel(scene(w).room!)).not.toContain("通过");
  expect(JSON.stringify(legacy)).toBe(old);
});
test("table template upgrades preserve instance placement and explicit fields; reset follows the pinned new version", () => {
  let w = save(initial(), "table-family", "TABLE");
  w = run(w, {
    type: "PlaceTable",
    versionId: "table-family-v1",
    entityId: "placed",
    x: 10,
    z: 5,
  });
  w = move(w, 10, "placed", "实例桌名");
  const e = scene(w).objects.find((o) => o.entityId === "table-a")!.entity!;
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "TransformObject",
        baseRevision: scene(w).revision,
        entityId: "table-a",
        name: "来源新桌名",
        x: e.x,
        z: e.z,
        rotationY: Math.PI / 4,
      },
      true,
    ),
  );
  w = save(w, "table-family", "TABLE");
  const binding = scene(w).bindings.find((b) =>
    Object.values(b.itemIds).includes("placed"),
  )!;
  w = upgrade(w, "table-family-v2", binding.id);
  let placed = scene(w).objects.find((o) => o.entityId === "placed")!;
  expect(placed.entity).toMatchObject({
    x: 10,
    z: 5,
    name: "实例桌名",
    rotationY: Math.PI / 4,
  });
  const seatId = placed.entity!.seats[0].seatId;
  w = run(w, { type: "ResetOverrides", bindingId: binding.id });
  placed = scene(w).objects.find((o) => o.entityId === "placed")!;
  expect(placed.entity?.name).toBe("来源新桌名");
  expect(placed.entity?.seats[0].seatId).toBe(seatId);
  expect(
    scene(w).bindings.find((b) => b.id === binding.id)?.overrides.items,
  ).toEqual({});
});
test("template publication compares the expected latest version even after command revision is rebased", () => {
  let w = save(initial());
  const c = command(w, {
    type: "SaveTemplate",
    templateId: "venue",
    versionId: "new-version",
    kind: "VENUE",
    expectedVersion: 1,
    name: "stale snapshot",
  });
  w = save(move(w, 6));
  const before = JSON.stringify(w);
  expect(() =>
    commitTemplate(
      w,
      { ...c, baseRevision: w.revision, baseSceneRevision: scene(w).revision },
      true,
    ),
  ).toThrow("最新版本");
  expect(JSON.stringify(w)).toBe(before);
});
test("a multi-object source deletion cannot partially remove the unoccupied object when another is occupied", () => {
  let w = initial();
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "CreateObject",
        baseRevision: scene(w).revision,
        object: createObject("长桌", "second-table", 10, 5),
      },
      true,
    ),
  );
  w = instantiate(save(w));
  const s = structuredClone(scene(w));
  s.assignments = [
    {
      personId: "p",
      seatId: s.objects[1].entity!.seats[0].seatId,
      locked: false,
    },
  ];
  s.revision++;
  w = replaceActiveScene(w, s);
  w = switchActivity(w, "initial-activity");
  for (const id of ["table-a", "second-table"])
    w = replaceActiveScene(
      w,
      commitObject(
        scene(w),
        { type: "DeleteObject", baseRevision: scene(w).revision, entityId: id },
        true,
      ),
    );
  w = save(w);
  w = switchActivity(w, "b");
  const before = JSON.stringify(w);
  expect(() => upgrade(w, "venue-v2")).toThrow("分配");
  expect(scene(w).objects).toHaveLength(2);
  expect(JSON.stringify(w)).toBe(before);
});
test("duplicate local activity names and duplicate template family names require an explicit different name", () => {
  const w = save(initial());
  expect(() =>
    run(w, {
      type: "SaveTemplate",
      templateId: "other-family",
      versionId: "other-v1",
      expectedVersion: 0,
      kind: "VENUE",
      name: "模板venue",
    }),
  ).toThrow("同名模板");
  const b = instantiate(w);
  expect(() =>
    run(b, {
      type: "CreateActivity",
      versionId: "venue-v1",
      activityIdNew: "c",
      roomId: "room-c",
      entityIds: { "table-a": "c-table-a" },
      name: "活动b",
    }),
  ).toThrow("同名活动");
});
test("explicit source protection fixture is scoped to the current instance, rejects read-only and never overwrites allocations", () => {
  let w = instantiate(save(initial()));
  const b = scene(w).bindings[0],
    before = JSON.stringify(w);
  expect(() => protectTemplateInstance(w, b.id, false)).toThrow("只读");
  expect(JSON.stringify(w)).toBe(before);
  w = protectTemplateInstance(w, b.id, true);
  expect(scene(w).assignments).toHaveLength(1);
  expect(scene(w).objects[0].entity?.seats[0].locked).toBe(true);
  expect(w.activities[0].scene.assignments).toHaveLength(0);
  expect(() => protectTemplateInstance(w, b.id, true)).toThrow("无分配");
});
test("resetting room overrides cannot strand local additions outside the template room", () => {
  let w = instantiate(save(initial()));
  const s = scene(w);
  w = replaceActiveScene(
    w,
    commitRoom(
      s,
      {
        type: "ConfigureRoom",
        baseRevision: s.revision,
        room: { ...s.room!, width: 24 },
      },
      true,
    ),
  );
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "CreateObject",
        baseRevision: scene(w).revision,
        object: createObject("舞台", "local-stage", 21, 9),
      },
      true,
    ),
  );
  const before = JSON.stringify(w);
  expect(() =>
    run(w, { type: "ResetOverrides", bindingId: scene(w).bindings[0].id }),
  ).toThrow("超出");
  expect(JSON.stringify(w)).toBe(before);
});
test("publishing instance-local table into a venue version adopts its identity instead of duplicating it; undo restores independent ownership", () => {
  let w = save(initial(), "table-family", "TABLE");
  w = instantiate(save(w));
  w = run(w, {
    type: "PlaceTable",
    versionId: "table-family-v1",
    entityId: "local-table",
    x: 10,
    z: 9,
  });
  const tableBinding = scene(w).bindings.find((b) => b.scope === "TABLE")!;
  w = protectTemplateInstance(w, tableBinding.id, true);
  const seatIds = scene(w)
    .objects.find((o) => o.entityId === "local-table")!
    .entity!.seats.map((s) => s.seatId);
  w = save(w);
  const b = scene(w).bindings.find((b) => b.scope === "VENUE")!,
    c = command(w, {
      type: "UpgradeTemplate",
      bindingId: b.id,
      versionId: "venue-v2",
      entityIds: { "local-table": "unused-new-identity" },
    });
  expect(previewTemplate(w, c).impact.adopted).toHaveLength(1);
  w = commitTemplate(w, c, true);
  expect(scene(w).objects).toHaveLength(2);
  expect(
    scene(w)
      .objects.find((o) => o.entityId === "local-table")
      ?.entity?.seats.map((s) => s.seatId),
  ).toEqual(seatIds);
  expect(scene(w).assignments).toHaveLength(1);
  expect(scene(w).bindings).toHaveLength(1);
  expect(scene(w).bindings[0].itemIds["local-table"]).toBe("local-table");
  w = replaceActiveScene(w, undoRoom(scene(w), true));
  expect(
    scene(w).bindings.find((b) => b.scope === "VENUE")?.keys,
  ).not.toContain("local-table");
  expect(scene(w).bindings.find((b) => b.scope === "TABLE")).toBeDefined();
  w = move(w, 10, "local-table", "撤销后的桌名");
  expect(
    scene(w).bindings.find((b) => b.scope === "VENUE")?.overrides.items[
      "local-table"
    ],
  ).toBeUndefined();
  w = upgrade(w, "venue-v2");
  expect(scene(w).objects).toHaveLength(2);
  expect(
    scene(w).objects.find((o) => o.entityId === "local-table")?.entity?.name,
  ).toBe("撤销后的桌名");
  expect(scene(w).assignments[0].seatId).toBe(seatIds[0]);
});
test("promoting an ordinary local object into a new venue version preserves its identity and current values", () => {
  let w = instantiate(save(initial()));
  w = replaceActiveScene(
    w,
    commitObject(
      scene(w),
      {
        type: "CreateObject",
        baseRevision: scene(w).revision,
        object: createObject("讲台", "podium-b", 12, 9),
      },
      true,
    ),
  );
  w = save(w);
  w = move(w, 13, "podium-b");
  w = upgrade(w, "venue-v2");
  expect(scene(w).objects).toHaveLength(2);
  expect(
    scene(w).objects.find((o) => o.entityId === "podium-b")?.entity?.x,
  ).toBe(13);
  expect(scene(w).bindings[0].itemIds["podium-b"]).toBe("podium-b");
  expect(scene(w).bindings[0].overrides.items["podium-b"]).toMatchObject({
    x: 13,
  });
});
