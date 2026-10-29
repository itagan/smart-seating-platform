import { describe, it, expect } from "vitest";
import {
  createState,
  makeSeats,
  counts,
  snapshot,
  assign,
  undo,
  toggleLock,
  makeDefinition,
  definitionIssues,
  saveTemplate,
  instantiate,
  upgradeInstances,
  createTask,
  advanceTask,
  cancelTask,
  adopt,
  saveVersion,
  publish,
  rollback,
  commitImport,
  importFixture,
  relations,
  setPersonStatus,
  precheck,
} from "../src/domain";
function complete() {
  const s = createState();
  createTask(s, "完整可行");
  for (let i = 0; i < 3; i++) advanceTask(s);
  adopt(s, s.candidate!);
  return s;
}
describe("deterministic demonstration data and atomic edits", () => {
  it("derives counts and basic consistency from records", () => {
    const s = createState();
    expect(s.people).toHaveLength(5000);
    expect(s.seats).toHaveLength(5500);
    expect(counts(s)).toEqual({
      required: 5000,
      assigned: 4982,
      unassigned: 18,
    });
    expect(precheck(s, s.seats)).toEqual([]);
  });
  it("rejects a whole batch without leaving its first row", () => {
    const s = createState(),
      before = snapshot(s);
    expect(() =>
      assign(
        s,
        [
          { person: "P-0421", seat: "S201" },
          { person: "P-0673", seat: "S1" },
        ],
        s.revision,
      ),
    ).toThrow("重复占用");
    expect(snapshot(s)).toEqual(before);
  });
  it("rejects stale previews and locked moves", () => {
    const s = createState();
    expect(() => assign(s, [{ person: "P-0421", seat: "S201" }], 27)).toThrow(
      "修订",
    );
    expect(() => assign(s, [{ person: "P-0001", seat: "S201" }], 28)).toThrow(
      "锁定",
    );
  });
  it("undo restores layout catalog and keeps revision monotonic", () => {
    const s = createState();
    s.template.checked = true;
    saveTemplate(s);
    instantiate(s, 2, s.revision);
    expect(s.seats).toHaveLength(5516);
    const rev = s.revision;
    undo(s);
    expect(s.seats).toHaveLength(5500);
    expect(s.revision).toBe(rev + 1);
  });
  it("excludes absent persons explicitly and rejects bypassing locks", () => {
    const s = createState();
    expect(() => setPersonStatus(s, "P-0001", "缺席")).toThrow("解锁");
    setPersonStatus(s, "P-0002", "缺席");
    expect(s.assignments["P-0002"]).toBeUndefined();
    expect(counts(s).required).toBe(4999);
  });
});
describe("templates and topology", () => {
  it("keeps saved definitions independent of edits", () => {
    const s = createState();
    s.template.checked = true;
    saveTemplate(s);
    s.template.anchors[0].code = "A";
    expect(s.templateVersions[0].anchors[0].code).toBe("01");
  });
  it("blocks overlap/duplicate numbering/cross-side edges", () => {
    const t = makeDefinition();
    t.anchors[1] = { ...t.anchors[0] };
    t.extraEdge = true;
    expect(definitionIssues(t).length).toBeGreaterThan(1);
  });
  it("uses circular closure, U corners, theater aisle and classroom groups", () => {
    expect(relations(makeDefinition("圆桌")).adjacent).toHaveLength(10);
    expect(relations(makeDefinition("U 型")).adjacent).toHaveLength(7);
    expect(relations(makeDefinition("剧院式")).adjacent).toHaveLength(8);
    expect(relations(makeDefinition("课桌式")).adjacent).toHaveLength(4);
    expect(relations(makeDefinition("长桌")).opposite).toHaveLength(4);
  });
  it("retains identity during renumbering and blocks removing occupied anchors", () => {
    const s = createState();
    s.template.checked = true;
    saveTemplate(s);
    instantiate(s, 1, s.revision);
    const x = s.seats.at(-1)!;
    assign(s, [{ person: "P-0421", seat: x.id }], s.revision);
    s.template.anchors.at(-1)!.code = "99";
    s.template.checked = true;
    saveTemplate(s);
    upgradeInstances(s, s.revision);
    expect(s.assignments["P-0421"]).toBe(x.id);
    expect(s.seats.find((a) => a.id === x.id)!.code).toContain("99");
    s.template.anchors.pop();
    saveTemplate(s);
    expect(() => upgradeInstances(s, s.revision)).toThrow("已分配");
  });
});
describe("task states and release isolation", () => {
  it("cancels without adopting and preserves current assignments", () => {
    const s = createState();
    createTask(s, "完整可行");
    advanceTask(s);
    cancelTask(s);
    expect(s.task!.state).toBe("运行中");
    advanceTask(s);
    expect(s.task!.state).toBe("已取消");
    expect(counts(s).unassigned).toBe(18);
    expect(s.candidate).toBeNull();
  });
  it.each(["无解", "超时无候选", "执行失败"])(
    "does not invent a candidate for %s",
    (outcome) => {
      const s = createState();
      createTask(s, outcome);
      for (let i = 0; i < 3; i++) advanceTask(s);
      expect(s.task!.candidate).toBeNull();
      expect(counts(s).unassigned).toBe(18);
    },
  );
  it("rejects stale candidates, allows partial drafts and blocks their publication", () => {
    const s = createState();
    createTask(s, "部分结果");
    for (let i = 0; i < 3; i++) advanceTask(s);
    expect(s.candidate!.partial).toBe(true);
    s.revision++;
    expect(() => adopt(s, s.candidate!)).toThrow("旧输入");
    s.revision--;
    adopt(s, s.candidate!);
    const v = saveVersion(s, "部分");
    expect(() => publish(s, v, true, true)).toThrow("全部入座");
  });
  it("freezes input and catalog and publishes/rolls back fixed snapshots", () => {
    const s = complete();
    const v = saveVersion(s, "完整");
    expect(() => publish(s, v, false, true)).toThrow("审核");
    const r = publish(s, v, true, true);
    const code = r.data.seatCatalog[0].code;
    s.seats[0].code = "changed";
    s.people[0].name = "changed";
    expect(r.data.seatCatalog[0].code).toBe(code);
    expect(r.data.people[0].name).not.toBe("changed");
    publish(s, v, true, true);
    rollback(s, r.id);
    expect(s.activeRelease).toBe("R-3");
    expect(s.releases[2].versionId).toBe(v.id);
  });
});
describe("import updates", () => {
  it("blocks erroneous rows atomically", () => {
    const s = createState();
    expect(() => commitImport(s, importFixture("错误样例"), 28)).toThrow();
    expect(s.people).toHaveLength(5000);
    expect(s.revision).toBe(28);
  });
  it("does not merge same names or delete absent rows", () => {
    const s = createState();
    commitImport(s, importFixture("合法样例"), 28);
    expect(s.people).toHaveLength(5002);
    expect(s.people.filter((p) => p.name === "周宁")).toHaveLength(4);
    const s2 = createState();
    commitImport(s2, importFixture("增量样例"), 28);
    expect(s2.people).toHaveLength(5001);
    expect(s2.people.find((p) => p.id === "P-0001")!.department).toBe("技术部");
    expect(() => commitImport(s2, importFixture("增量样例"), 28)).toThrow(
      "修订",
    );
  });
});

import { createCsv } from "../src/export";
describe("fixed export and independent scale fixture", () => {
  it("renders ten thousand records without altering business capacity", () => {
    const s = createState();
    expect(makeSeats(10000)).toHaveLength(10000);
    expect(s.seats).toHaveLength(5500);
  });
  it("exports the frozen source with formula escaping and zone filters", () => {
    const s = createState();
    s.people[0].name = "=1+1";
    const data = snapshot(s);
    s.seats[0].code = "later";
    const text = createCsv(data, { name: "V-1", type: "草稿版本", zone: "A" });
    expect(text).toContain("'=1+1");
    expect(text).toContain("A-001-01");
    expect(text).not.toContain("later");
    expect(text).not.toContain("B-001-01");
    expect(text).toContain("草稿版本");
    expect(
      createCsv(data, { name: "V-1", type: "草稿版本", zone: "全场" }).split(
        "\r\n",
      ),
    ).toHaveLength(5001);
  });
});

it("undo restores template origin and treats lock edits as their own command", () => {
  const s = createState();
  s.template.checked = true;
  saveTemplate(s);
  instantiate(s, 1, s.revision);
  undo(s);
  expect(s.instanceTemplate).toBe(0);
  assign(s, [{ person: "P-0421", seat: "S201" }], s.revision);
  toggleLock(s, "P-0421");
  undo(s);
  expect(s.locks).not.toContain("P-0421");
  expect(s.assignments["P-0421"]).toBe("S201");
});

import { sceneEntities, transformScene } from '../src/scene';
import { commitSceneCommand } from '../src/domain';
describe('shared prototype scene commands', () => {
  it('previews without writing, commits once and preserves occupied/locked identities', () => {
    const s = createState(), before = snapshot(s), entity = sceneEntities(s.seats)[1];
    s.locks.push(Object.keys(s.assignments)[0]);
    const assignments = { ...s.assignments }, locks = [...s.locks];
    const command = { entityId: entity.entityId, baseRevision: s.revision, x: entity.x + 40, z: entity.z + 20, rotation: 90 };
    const preview = transformScene(s.seats, command);
    expect(snapshot(s).seatCatalog).toEqual(before.seatCatalog);
    expect(s.revision).toBe(before.revision);
    commitSceneCommand(s, command);
    expect(s.seats).toEqual(preview);
    expect(s.revision).toBe(before.revision + 1); expect(s.layout).toBe(before.layout + 1);
    expect(s.assignments).toEqual(assignments); expect(s.locks).toEqual(locks);
    expect(s.seats.map(x => x.id)).toEqual(before.seatCatalog.map(x => x.id));
    const committed = snapshot(s);
    expect(() => commitSceneCommand(s, command)).toThrow('修订'); expect(snapshot(s)).toEqual(committed);
    undo(s); expect(s.seats).toEqual(before.seatCatalog); expect(s.assignments).toEqual(assignments);
  });
  it.each([NaN, Infinity, -Infinity])('rejects non-finite geometry %s atomically', value => {
    const s = createState(), before = snapshot(s), entity = sceneEntities(s.seats)[0];
    expect(() => commitSceneCommand(s, { entityId: entity.entityId, baseRevision: s.revision, x: value, z: 200, rotation: 0 })).toThrow('有限');
    expect(snapshot(s)).toEqual(before); expect(s.history).toHaveLength(0);
  });
  it('rejects deleted entities and bounds violations without writing', () => {
    const s = createState(), before = snapshot(s), entity = sceneEntities(s.seats)[0];
    const command = { entityId: 'deleted', baseRevision: s.revision, x: 10, z: 200, rotation: 0 };
    expect(() => commitSceneCommand(s, command)).toThrow('不存在');
    expect(() => commitSceneCommand(s, { ...command, entityId: entity.entityId, x: 1800 })).toThrow('范围');
    expect(snapshot(s)).toEqual(before); expect(s.history).toHaveLength(0);
  });
  it('round trips rotation and translation without moving other groups', () => {
    const s = createState(), before = snapshot(s), entity = sceneEntities(s.seats)[1];
    commitSceneCommand(s, { entityId: entity.entityId, baseRevision: s.revision, x: 300, z: 350, rotation: 127 });
    commitSceneCommand(s, { entityId: entity.entityId, baseRevision: s.revision, x: entity.x, z: entity.z, rotation: 0 });
    s.seats.forEach((seat, i) => {
      expect(seat.x).toBeCloseTo(before.seatCatalog[i].x, 9); expect(seat.y).toBeCloseTo(before.seatCatalog[i].y, 9);
      if (!entity.seatIds.includes(seat.id)) expect(seat).toEqual(before.seatCatalog[i]);
    });
  });
  it('keeps transformed template origin and rotation through upgrade', () => {
    const s = createState(); s.template.checked = true; saveTemplate(s); instantiate(s, 1, s.revision);
    const entity = sceneEntities(s.seats).at(-1)!;
    commitSceneCommand(s, { entityId: entity.entityId, baseRevision: s.revision, x: 300, z: 400, rotation: 90 });
    const old = s.seats.filter(x => entity.seatIds.includes(x.id));
    s.template.checked = true; saveTemplate(s); upgradeInstances(s, s.revision);
    s.seats.filter(x => entity.seatIds.includes(x.id)).forEach((seat, i) => {
      expect(seat.id).toBe(old[i].id); expect(seat.entityId).toBe(old[i].entityId);
      expect(seat.x).toBeCloseTo(old[i].x, 9); expect(seat.y).toBeCloseTo(old[i].y, 9);
    });
  });
  it('freezes saved snapshots and invalidates candidates via layout revision', () => {
    const s = createState(); createTask(s, '完整可行'); for (let i=0;i<3;i++) advanceTask(s);
    const version = saveVersion(s, 'geometry before'), frozen = JSON.stringify(version), entity = sceneEntities(s.seats)[1];
    commitSceneCommand(s, { entityId: entity.entityId, baseRevision: s.revision, x: 300, z: 400, rotation: 90 });
    expect(JSON.stringify(version)).toBe(frozen); expect(() => adopt(s, s.candidate!)).toThrow();
  });
});
