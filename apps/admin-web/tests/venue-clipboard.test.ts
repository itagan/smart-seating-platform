import { describe, it, expect, beforeEach } from "vitest";
import { copySelection, clipboardCentroid, pasteCommand } from "../src/venue-clipboard";
import { projectEdit, previewVenueEdit, commitVenueEdit, editFence } from "../src/venue-editing";
import { emptyTemplateWorkspace, activeActivity, replaceActiveScene } from "../src/template-core";
import { syntheticRoom, commitRoom } from "../src/room-core";
import { createObject } from "../src/room-objects";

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
const scene = (w: W) => activeActivity(w).scene;
const objects = (w: W) => scene(w).objects;
let pasteSeq = 0;
const nextPasteId = () => `paste-${++pasteSeq}`;
// 每个用例重置粘贴身份序号，保证断言的 paste-1 与命令一致。
beforeEach(() => { pasteSeq = 0; });

describe("copySelection", () => {
  it("快照所选对象实体，锁定对象跳过", () => {
    const w = fixture();
    const list = objects(w);
    list[0].entity!.locked = true;
    const clip = copySelection(list, [list[0].entityId, list[1].entityId]);
    expect(clip.length).toBe(1);
    expect(clip[0].sourceId).toBe(list[1].entityId);
    expect(clip[0].entity.kind).toBe("圆桌");
  });
  it("剪贴板是深快照，源对象后续变化不影响剪贴板", () => {
    const w = fixture();
    const list = objects(w);
    const clip = copySelection(list, [list[0].entityId]);
    list[0].entity!.x = 999;
    list[0].entity!.seats[0].locked = true;
    expect(clip[0].entity.x).not.toBe(999);
    expect(clip[0].entity.seats[0].locked).toBe(false);
  });
});

describe("clipboardCentroid", () => {
  it("空剪贴板返回 null，多物品取平均", () => {
    expect(clipboardCentroid([])).toBeNull();
    const w = fixture();
    const clip = copySelection(objects(w), objects(w).map(o => o.entityId));
    const c = clipboardCentroid(clip)!;
    expect(c.x).toBeCloseTo((5 + 12) / 2, 6);
    expect(c.z).toBeCloseTo(7, 6);
  });
});

describe("pasteCommand", () => {
  it("单物品粘贴以锚点为落点，新身份、席号重新锚定、无锁定", () => {
    const w = fixture();
    const clip = copySelection(objects(w), [objects(w)[0].entityId]);
    const command = pasteCommand(scene(w), clip, { x: 9, z: 4 }, nextPasteId);
    expect(command.type).toBe("PasteObjects");
    expect(command.baseRevision).toBe(scene(w).revision);
    expect(command.items.length).toBe(1);
    const item = command.items[0];
    expect(item.sourceId).toBe(objects(w)[0].entityId);
    expect(item.newId).toBe("paste-1");
    expect(item.entity.x).toBe(9);
    expect(item.entity.z).toBe(4);
    expect(item.entity.locked).toBe(false);
    expect(item.entity.name.endsWith("副本")).toBe(true);
    expect(item.entity.seats.length).toBeGreaterThan(0);
    for (const s of item.entity.seats) {
      expect(s.seatId).toBe(`paste-1:${s.anchorId}`);
      expect(s.locked).toBe(false);
    }
  });
  it("多物品粘贴保持相对排布（统一位移到锚点）", () => {
    const w = fixture();
    const clip = copySelection(objects(w), objects(w).map(o => o.entityId));
    const command = pasteCommand(scene(w), clip, { x: 10, z: 5 }, nextPasteId);
    const [a, b] = command.items;
    expect(b.entity.x - a.entity.x).toBeCloseTo(12 - 5, 6);
    expect(b.entity.z - a.entity.z).toBeCloseTo(0, 6);
    const centroid = clipboardCentroid(command.items.map(i => ({ sourceId: i.sourceId, entity: i.entity })))!;
    expect(centroid.x).toBeCloseTo(10, 3);
    expect(centroid.z).toBeCloseTo(5, 3);
  });
  it("指针不在画布时按源位置偏移0.5米，避免叠在源对象上", () => {
    const w = fixture();
    const clip = copySelection(objects(w), [objects(w)[0].entityId]);
    const command = pasteCommand(scene(w), clip, null, nextPasteId);
    expect(command.items[0].entity.x).toBeCloseTo(5.5, 6);
    expect(command.items[0].entity.z).toBeCloseTo(7.5, 6);
  });
});

describe("PasteObjects 预览与提交", () => {
  function pasteEdit(w: W, anchor: { x: number; z: number } | null) {
    const clip = copySelection(objects(w), [objects(w)[0].entityId]);
    return editFence(w, pasteCommand(scene(w), clip, anchor, nextPasteId));
  }
  it("预览通过后提交：一次修订、新对象落场、身份登记", () => {
    const w = fixture();
    const before = scene(w).revision;
    const next = commitVenueEdit(w, pasteEdit(w, { x: 9, z: 4 }), true);
    expect(activeActivity(next).scene.revision).toBe(before + 1);
    const list = objects(next);
    const pasted = list.find(o => o.entityId === "paste-1")!;
    expect(pasted.entity!.name.endsWith("副本")).toBe(true);
    expect(pasted.entity!.seats.every(s => s.seatId.startsWith("paste-1:"))).toBe(true);
    expect(activeActivity(next).scene.usedEntityIds).toContain("paste-1");
    // 修订可撤销：历史多一层几何快照
    expect(activeActivity(next).scene.history.length).toBe(scene(w).history.length + 1);
  });
  it("源对象删除后仍可从剪贴板粘贴（快照语义）", () => {
    let w = fixture();
    w = commitVenueEdit(
      w,
      editFence(w, { type: "DeleteObject", baseRevision: scene(w).revision, entityId: "one" }),
      true,
    );
    expect(objects(w).some(o => o.entityId === "one")).toBe(false);
    const clip = copySelection(objects(w), objects(w).map(o => o.entityId)); // 剩余对象
    w = commitVenueEdit(
      w,
      editFence(w, pasteCommand(scene(w), clip, { x: 9, z: 4 }, nextPasteId)),
      true,
    );
    expect(objects(w).some(o => o.entityId === "paste-1")).toBe(true);
  });
  it("粘贴身份重复或复用已用身份被拒绝", () => {
    const w = fixture();
    const clip = copySelection(objects(w), [objects(w)[0].entityId]);
    const command = pasteCommand(scene(w), clip, { x: 9, z: 4 }, nextPasteId);
    const duplicated = { ...command, items: [command.items[0], { ...command.items[0], newId: command.items[0].newId }] };
    expect(() => previewVenueEdit(w, editFence(w, duplicated), undefined)).toThrow(/粘贴对象身份重复/);
    const reused = { ...command, items: [{ ...command.items[0], newId: "one" }] };
    expect(() => previewVenueEdit(w, editFence(w, reused), undefined)).toThrow(/身份已使用/);
  });
  it("席位身份未重新锚定或复用既有席位被拒绝", () => {
    const w = fixture();
    const clip = copySelection(objects(w), [objects(w)[0].entityId]);
    const command = pasteCommand(scene(w), clip, { x: 9, z: 4 }, nextPasteId);
    const staleSeat = structuredClone(command) as typeof command;
    staleSeat.items[0].entity.seats[0].seatId = `${command.items[0].sourceId}:a1`;
    expect(() => previewVenueEdit(w, editFence(w, staleSeat), undefined)).toThrow(/粘贴席位身份/);
    const reusedSeat = structuredClone(command) as typeof command;
    reusedSeat.items[0].entity.seats[0].seatId = objects(w)[1].entity!.seats[0].seatId;
    expect(() => previewVenueEdit(w, editFence(w, reusedSeat), undefined)).toThrow(/粘贴席位身份/);
  });
  it("粘贴落点越界被拒绝，无半批数据", () => {
    const w = fixture();
    const clip = copySelection(objects(w), objects(w).map(o => o.entityId));
    const command = pasteCommand(scene(w), clip, { x: 0.1, z: 0.1 }, nextPasteId);
    expect(() => previewVenueEdit(w, editFence(w, command), undefined)).toThrow();
    // 预览是纯函数：场景对象与修订不变
    expect(objects(w).length).toBe(2);
    expect(scene(w).revision).toBeGreaterThan(0);
  });
  it("携带锁定的粘贴实体被拒绝", () => {
    const w = fixture();
    const clip = copySelection(objects(w), [objects(w)[0].entityId]);
    const command = pasteCommand(scene(w), clip, { x: 9, z: 4 }, nextPasteId);
    const locked = structuredClone(command) as typeof command;
    locked.items[0].entity.locked = true;
    expect(() => previewVenueEdit(w, editFence(w, locked), undefined)).toThrow(/粘贴对象不能携带锁定/);
  });
  it("源对象带桌组模板绑定时，副本延续绑定并指向新身份", () => {
    let w = fixture();
    // 直接注入桌组绑定夹具（绑定属场景几何；replaceActiveScene 仅用于修订推进，不适合注入）
    const s = scene(w);
    w = {
      ...w,
      activities: w.activities.map(a =>
        a.id === w.activeId
          ? {
              ...a,
              scene: {
                ...s,
                bindings: [
                  {
                    id: "table:one",
                    templateId: "t1",
                    versionId: "v1",
                    version: 1,
                    scope: "TABLE" as const,
                    keys: ["key-a"],
                    itemIds: { "key-a": "one" },
                    placement: { x: 5, z: 7 },
                    overrides: { room: {}, items: {} },
                  },
                ],
              },
            }
          : a,
      ),
    };
    const next = commitVenueEdit(w, pasteEdit(w, { x: 9, z: 4 }), true);
    const bindings = activeActivity(next).scene.bindings;
    expect(bindings.length).toBe(2); // 源绑定保留 + 副本新增一条
    const copied = bindings.find(b => b.id === "table:paste-1")!;
    expect(copied.scope).toBe("TABLE");
    expect(copied.itemIds["key-a"]).toBe("paste-1");
    expect(copied.overrides.items["key-a"]?.name).toBe(objects(next).find(o => o.entityId === "paste-1")!.entity!.name);
  });
  it("projectEdit 供画布预览投影副本", () => {
    const w = fixture();
    const edit = pasteEdit(w, { x: 9, z: 4 });
    const projected = projectEdit(scene(w), edit.command);
    expect(projected.some(o => o.entityId === "paste-1")).toBe(true);
    expect(projected.length).toBe(objects(w).length + 1);
  });
});
