import { expect, test } from "vitest";
import { commitRoom, syntheticRoom, undoRoom, type RoomState } from "../src/room-core";
import { commitObject, createObject, previewObject, validateObjects, type ObjectCommand } from "../src/room-objects";
import { configuredEntity, tableConfiguration, tableSlots } from "../src/table-configuration";
import { activeActivity, emptyTemplateWorkspace, replaceActiveScene, commitTemplate, type TemplateWorkspace, type TemplateIntent } from "../src/template-core";
import { editFence, previewVenueEdit, commitVenueEdit, tableSeatImpact } from "../src/venue-editing";
import { activityCommand, commitActivity, operationsOf, seatCatalog, lookupPublished, rosterFixture } from "../src/activity-core";
function fixture(kind: "圆桌" | "长桌" = "圆桌") {
  let w = emptyTemplateWorkspace();
  let s = commitRoom(activeActivity(w).scene, { type: "ConfigureRoom", baseRevision: 0, room: syntheticRoom("room") }, true);
  s = commitObject(s, { type: "CreateObject", baseRevision: s.revision, object: createObject(kind, "table") }, true);
  return replaceActiveScene(w, { ...s, revision: 1 });
}
const scene = (w: TemplateWorkspace) => activeActivity(w).scene;
const entity = (w: TemplateWorkspace, id = "table") => scene(w).objects.find(o => o.entityId === id)!.entity!;
function command(s: RoomState, patch: Partial<ReturnType<typeof tableConfiguration>>, seed = "new"): Extract<ObjectCommand, {type:"ConfigureTable"}> {
  const e = s.objects[0].entity!, c = { ...tableConfiguration(e), ...patch };
  return { type: "ConfigureTable", entityId: s.objects[0].entityId, baseRevision: s.revision, configuration: c,
    newAnchorIds: Object.fromEntries(tableSlots(e.kind, c).map(s => [s.slot, `${seed}-${s.slot}`])) };
}
const configure = (w: TemplateWorkspace, patch: Partial<ReturnType<typeof tableConfiguration>>, seed = "new") => commitVenueEdit(w, editFence(w, command(scene(w), patch, seed)), true);
const template = (w: TemplateWorkspace, intent: TemplateIntent) => commitTemplate(w, { ...intent, activityId: w.activeId, baseRevision: w.revision, baseSceneRevision: scene(w).revision }, true);
const save = (w: TemplateWorkspace, n = 1, kind: "TABLE" | "VENUE" = "TABLE") => template(w, { type: "SaveTemplate", kind, entityId: "table", templateId: kind, versionId: `${kind}-v${n}`, expectedVersion: n - 1, name: "配置模板" });
const place = (w: TemplateWorkspace, id = "copy") => template(w, { type: "PlaceTable", entityId: id, versionId: "TABLE-v1", x: 12, z: 5 });
const op = (w: TemplateWorkspace, c: Parameters<typeof activityCommand>[1], role: Parameters<typeof commitActivity>[2] = "排座人员") => commitActivity(w, activityCommand(w, c), role);

test("round preview isolated; golden geometry/labels preserve legacy identities, assignments, locks and undo", () => {
  let w = fixture(); const s = scene(w), seats = entity(w).seats;
  s.assignments = [{ personId: "person", seatId: seats[0].seatId, locked: true }]; seats[0].locked = true;
  const c = command(s, { width: 2.4, depth: 2.4, seatsA: 12, numberPrefix: "R-", numberStart: 21 });
  const frozen = structuredClone(w), p = previewVenueEdit(w, editFence(w, c));
  expect(w).toEqual(frozen);
  const e = p.objects[0].entity!; expect(e.seats).toHaveLength(12);
  expect(e.seats[0]).toMatchObject({ seatId: "table:anchor-1", anchorId: "anchor-1", slot: "ring-1", code: "R-21", x: 1.5, z: 0, locked: true });
  expect(e.seats[3].x).toBeCloseTo(0); expect(e.seats[3].z).toBeCloseTo(1.5);
  w = commitVenueEdit(w, editFence(w, c), true);
  expect(entity(w).seats.slice(0, 10).map(s => s.seatId)).toEqual(seats.map(s => s.seatId));
  const u = undoRoom(scene(w), true);
  expect(u.objects).toEqual(s.objects); expect(u.assignments).toEqual(s.assignments); expect(u.revision).toBe(scene(w).revision + 1);
});

test("long sides use semantic slots; equal-total redistribution removes only respective tails", () => {
  let w = configure(fixture("长桌"), { width: 6, depth: 1.6, seatsA: 5, seatsB: 3, numberStart: 10 });
  const seats = entity(w).seats;
  expect(seats.map(s => s.anchorId)).toEqual(["anchor-1", "anchor-2", "anchor-3", "anchor-4", "new-A-5", "anchor-5", "anchor-6", "anchor-7"]);
  expect(seats[0].x).toBeCloseTo(-2.4); expect(seats[0].z).toBeCloseTo(-1.1);
  expect(seats[5].x).toBeCloseTo(2); expect(seats[5].z).toBeCloseTo(1.1);
  const impact = tableSeatImpact(w, command(scene(w), { seatsA: 3, seatsB: 5 }, "other"));
  expect(impact.added).toHaveLength(2); expect(impact.removed.map(s => s.slot)).toEqual(["A-4", "A-5"]); expect(impact.retained).toHaveLength(6);
});

test.each(["assignment", "seat-lock", "policy", "layout-lock"])("dangerous shrink %s locates target and fails atomically", type => {
  let w = fixture(); const s = scene(w), tail = entity(w).seats[9];
  if (type === "assignment") s.assignments = [{ personId: "protected-person", seatId: tail.seatId, locked: true }];
  if (type === "seat-lock") tail.locked = true;
  if (type === "policy") w = op(w, { type: "SetPolicy", seatId: tail.seatId, policy: { reserved: true, disabled: false } });
  if (type === "layout-lock") entity(w).locked = true;
  const c = command(scene(w), { seatsA: 9 }), before = structuredClone(w), impact = tableSeatImpact(w, c);
  expect(impact.removed[0].seatId).toBe(tail.seatId);
  if (type !== "layout-lock") expect(impact.removed[0].reasons.length).toBeGreaterThan(0);
  expect(() => commitVenueEdit(w, editFence(w, c), true)).toThrow(); expect(w).toEqual(before);
});

test("retained policy/VIP allows resizing; adding again after undo uses fresh identities", () => {
  let w = fixture(); const tail = entity(w).seats[9].seatId;
  w = op(w, { type: "SetRules", rules: { vip: true, vipEntityIds: ["table"] } });
  w = op(w, { type: "SetPolicy", seatId: tail, policy: { reserved: true, disabled: false } });
  w = configure(w, { width: 2, depth: 2, numberPrefix: "嘉宾" });
  expect(operationsOf(activeActivity(w)).policies[tail].reserved).toBe(true); expect(entity(w).seats[9].seatId).toBe(tail);
  let clean = configure(fixture(), { seatsA: 12 }, "first"); const retired = entity(clean).seats[11].seatId;
  clean = replaceActiveScene(clean, undoRoom(scene(clean), true));
  expect(() => configure(clean, { seatsA: 12 }, "first")).toThrow("未用过");
  clean = configure(clean, { seatsA: 12 }, "second"); expect(entity(clean).seats[11].seatId).not.toBe(retired);
});

test("undo addition checks current lock and policy references", () => {
  let w = configure(fixture(), { seatsA: 12 }); const seat = entity(w).seats[11]; seat.locked = true;
  expect(() => undoRoom(scene(w), true)).toThrow("锁定"); seat.locked = false;
  w = op(w, { type: "SetPolicy", seatId: seat.seatId, policy: { reserved: true, disabled: false } });
  const before = structuredClone(w); expect(() => replaceActiveScene(w, undoRoom(scene(w), true))).toThrow("引用"); expect(w).toEqual(before);
});

test("stale/readonly and malformed or unsupported configurations cannot bypass checks", () => {
  let w = fixture(); const c = command(scene(w), { seatsA: 12 }), request = editFence(w, c);
  expect(() => commitVenueEdit(w, request, false)).toThrow("只读");
  w = { ...w, revision: w.revision + 1 }; expect(() => commitVenueEdit(w, request, true)).toThrow("修订");
  const s = scene(w), bad = structuredClone(previewObject(s, c).objects); bad[0].entity!.seats[0].x = 999;
  expect(() => validateObjects(s, bad)).toThrow("不一致");
  expect(() => configuredEntity("u", createObject("U 型", "u").entity!, c.configuration, () => "x")).toThrow("固定预设");
  for (const patch of [{ width: NaN }, { seatsA: 1.5 }, { width: 4, depth: 3 }]) expect(() => previewObject(s, { ...c, configuration: { ...c.configuration, ...patch } })).toThrow();
  expect(() => previewObject(s, { ...c, newAnchorIds: {} })).toThrow();
});

test("table/venue templates freeze configured parameters and instantiate without personnel or locks", () => {
  let w = configure(fixture("长桌"), { width: 6, seatsA: 5, seatsB: 3, numberPrefix: "L" });
  const first = entity(w), parameters = structuredClone(first.tableConfiguration); first.seats[0].locked = true;
  scene(w).assignments = [{ personId: "p", seatId: first.seats[0].seatId, locked: true }];
  w = save(w); const version = w.templates[0]; w = place(w);
  expect(entity(w, "copy").tableConfiguration).toEqual(parameters);
  expect(entity(w, "copy").seats.every(s => !s.locked && !first.seats.some(n => n.seatId === s.seatId))).toBe(true);
  w = configure(w, { seatsA: 6 }, "second"); expect(version.items[0].tableConfiguration).toEqual(parameters);
  w = save(w, 1, "VENUE"); const venue = w.templates.at(-1)!;
  w = template(w, { type: "CreateActivity", versionId: "VENUE-v1", activityIdNew: "activity-b", roomId: "b-room", name: "B", entityIds: Object.fromEntries(venue.items.map(i => [i.key, `b-${i.key}`])) });
  expect(scene(w).assignments).toHaveLength(0); expect(entity(w, "b-table").tableConfiguration?.seatsA).toBe(6);
});

test("explicit upgrade from fixed v1 preserves seats and overrides; reset and unsafe upgrade obey protection", () => {
  let w = place(save(fixture())); const binding = scene(w).bindings[0], original = entity(w, "copy").seats.map(s => s.seatId);
  w = configure(w, { seatsA: 12, width: 2, depth: 2, numberPrefix: "N" }); w = save(w, 2);
  expect(entity(w, "copy").seats.map(s => s.seatId)).toEqual(original);
  w = template(w, { type: "UpgradeTemplate", bindingId: binding.id, versionId: "TABLE-v2", entityIds: {} });
  expect(entity(w, "copy").seats.slice(0, 10).map(s => s.seatId)).toEqual(original); expect(entity(w, "copy").seats).toHaveLength(12);
  const c = command({ ...scene(w), objects: [scene(w).objects[1]] }, { numberPrefix: "实例" }); w = commitVenueEdit(w, editFence(w, c), true);
  expect(scene(w).bindings[0].overrides.items.table?.tableConfiguration?.numberPrefix).toBe("实例");
  w = template(w, { type: "ResetOverrides", bindingId: binding.id }); expect(entity(w, "copy").tableConfiguration!.numberPrefix).toBe("N");
  entity(w, "copy").seats[11].locked = true; w = configure(w, { seatsA: 9 }); w = save(w, 3);
  const before = structuredClone(w); expect(() => template(w, { type: "UpgradeTemplate", bindingId: binding.id, versionId: "TABLE-v3", entityIds: {} })).toThrow("锁定"); expect(w).toEqual(before);
});

test("published numbering and lookup remain frozen; changed scene invalidates old candidate", () => {
  let w = configure(fixture(), { seatsA: 12 }); w = op(w, { type: "ImportRoster", rows: rosterFixture("正常") });
  w = op(w, { type: "StartTask", outcome: "完成" }); for (let i = 0; i < 3; i++) w = op(w, { type: "AdvanceTask" });
  const candidateId = operationsOf(activeActivity(w)).task!.candidate!.id, old = structuredClone(w);
  w = configure(w, { numberPrefix: "新", numberStart: 31 }); expect(() => op(w, { type: "AdoptCandidate", candidateId })).toThrow();
  w = op(old, { type: "AdoptCandidate", candidateId }); w = op(w, { type: "SaveVersion", name: "固定配置" });
  const versionId = operationsOf(activeActivity(w)).versions[0].id;
  w = op(w, { type: "ReviewVersion", versionId }, "审核人员"); w = op(w, { type: "PrepareRelease", versionId }, "活动负责人"); w = op(w, { type: "Publish", versionId }, "活动负责人");
  const published = structuredClone(operationsOf(activeActivity(w)).releases[0]), result = lookupPublished(operationsOf(activeActivity(w)).releases[0], "DEMO-01");
  w = configure(w, { numberPrefix: "草稿", width: 2.4, depth: 2.4 }); expect(seatCatalog(scene(w))[0].name).toContain("草稿");
  expect(operationsOf(activeActivity(w)).releases[0]).toEqual(published); expect(lookupPublished(operationsOf(activeActivity(w)).releases[0], "DEMO-01")).toEqual(result);
});

test("shrink then re-add cannot recycle retired IDs; protected long side cannot be hidden by equal total count", () => {
  let w = configure(fixture(), { seatsA: 12 }, "allocation");
  w = configure(w, { seatsA: 10 });
  expect(() => configure(w, { seatsA: 12 }, "allocation")).toThrow("未用过");
  w = fixture("长桌"); entity(w).seats[7].locked = true;
  const before = structuredClone(w);
  expect(() => configure(w, { seatsA: 5, seatsB: 3 })).toThrow("锁定");
  expect(w).toEqual(before);
});

test("commit rechecks current protection after a valid preview; no-op config and out of room are atomic", () => {
  const w = fixture(), c = command(scene(w), { seatsA: 9 }), request = editFence(w, c);
  previewVenueEdit(w, request); entity(w).seats[9].locked = true;
  const before = structuredClone(w); expect(() => commitVenueEdit(w, request, true)).toThrow("锁定"); expect(w).toEqual(before);
  expect(configure(w, {})).toBe(w);
  const nearWall = structuredClone(w); const o = scene(nearWall).objects[0];
  o.entity!.x = 1.6;
  expect(() => configure(nearWall, { width: 4, depth: 4 })).toThrow("超出范围");
});

test("configured copy retains binding overrides and fresh identities; reset cannot remove newly referenced seat", () => {
  let w = place(save(fixture()));
  const c = command({ ...scene(w), objects: [scene(w).objects[1]] }, { seatsA: 12, numberPrefix: "副" });
  w = commitVenueEdit(w, editFence(w, c), true);
  w = commitVenueEdit(w, editFence(w, { type: "TransformObject", baseRevision: scene(w).revision, entityId: "copy", name: entity(w, "copy").name, x: 11, z: 5, rotationY: 0 }), true);
  w = commitVenueEdit(w, editFence(w, { type: "CopyObject", baseRevision: scene(w).revision, entityId: "copy", newId: "copy-two", x: 12, z: 9 }), true);
  expect(entity(w, "copy-two").tableConfiguration).toEqual(entity(w, "copy").tableConfiguration);
  const b = scene(w).bindings.find(b => b.itemIds.table === "copy-two")!;
  expect(b.overrides.items.table?.tableConfiguration?.seatsA).toBe(12);
  expect(b.overrides.items.table?.x).toBeUndefined();
  w = template(w, { type: "ResetOverrides", bindingId: b.id });
  expect(entity(w, "copy-two").x).toBe(12); expect(entity(w, "copy-two").z).toBe(9);
  const configuredCopy = command({ ...scene(w), objects: [scene(w).objects.find(o => o.entityId === "copy-two")!] }, { seatsA: 12 }, "post-reset");
  w = commitVenueEdit(w, editFence(w, configuredCopy), true);
  const extra = entity(w, "copy-two").seats[11].seatId;
  w = op(w, { type: "SetPolicy", seatId: extra, policy: { reserved: true, disabled: false } });
  const before = structuredClone(w);
  expect(() => template(w, { type: "ResetOverrides", bindingId: b.id })).toThrow("引用"); expect(w).toEqual(before);
});
