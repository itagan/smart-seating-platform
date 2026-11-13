import { describe, it, expect } from "vitest";
import { projectVenueView, type VenueView, type ViewInput } from "../src/venue/venue-view-projection";
import type { ObjectPreset, PlacementInput, PresetSlot, VenueEntity } from "../src/venue/venue-draft-api";
import type { BatchPreview } from "../src/venue/venue-batch";
import type { FeaturePreview, VenueFeature } from "../src/venue/venue-features";
import type { MeetingProposal } from "../src/venue/venue-meeting";
import type { LayoutGhost, TemplateFeature } from "../src/venue/venue-templates";

/**
 * V5A-T03：同源只读投影 projectVenueView 的行为测试。
 * 只断言业务边界（身份稳定性、候选与确认态分离、计数口径、未保存标记），
 * 不镜像实现内部公式，也不做快照式整树对比。
 */

/** 房间参数只进入渲染几何；source 语义留在草稿会话，不属于本投影契约。 */
const room = { name: "主会场", width: 30, depth: 20, height: 4 } satisfies ViewInput["room"];

type Anchor = VenueEntity["anchors"][number];

/** 确认态圆桌：席位锚点身份与 entityId 绑定，供保留槽位/锁定断言复用。 */
function confirmedEntity(id: string, options: { locked?: boolean; anchors?: readonly Anchor[] } = {}): VenueEntity {
  return {
    entityId: id, templateVersionId: `tpl-${id}`, kind: "ROUND_TABLE", name: `确认圆桌 ${id}`,
    width: 1.8, depth: 1.8, height: 0.75, x: 5, z: 4, rotationY: 0, assetVersionId: null,
    locked: options.locked ?? false,
    anchors: options.anchors ?? [
      { slot: "A", code: "01", x: -0.5, z: 0, seatId: `seat-${id}-A`, anchorId: `anchor-${id}-A`, locked: false },
      { slot: "B", code: "02", x: 0.5, z: 0, seatId: `seat-${id}-B`, anchorId: `anchor-${id}-B`, locked: false },
    ],
  };
}

/** 确认态空间要素：featureId 是唯一业务身份，作为“渲染键不伪装业务键”的基线。 */
function confirmedFeature(id: string): VenueFeature {
  return { featureId: `feature-${id}`, kind: "ZONE", name: `分区 ${id}`, x: 10, z: 8, width: 4, depth: 3,
    source: { kind: "USER_UNVERIFIED", detail: "现场草图" }, channelThreshold: null };
}

/** 服务端批量预览的最小合法载荷；ghosts/removedIds 才是投影消费的语义字段。 */
function batchPreview(ghosts: BatchPreview["ghosts"], removedIds: readonly string[] = []): BatchPreview {
  return { baseRevision: 7, modeLabel: "批量调整", affectedCount: ghosts.length + removedIds.length,
    objectDelta: 0, seatDelta: 0, affectedNames: [], ghosts, removedIds };
}

/** 服务端空间要素预览载荷；feature 几何按契约回显（删除时也保留红色展示几何）。 */
function featurePreview(type: FeaturePreview["type"], featureId: string | null, name: string): FeaturePreview {
  return { baseRevision: 5, type, featureId,
    feature: { kind: "ZONE", name, x: 11, z: 9, width: 3.5, depth: 2.5,
      source: { kind: "USER_UNVERIFIED", detail: "现场复核" }, channelThreshold: null },
    beforeCount: 1, afterCount: type === "CreateSpaceFeature" ? 2 : 1, objectCount: 1, seatCount: 2 };
}

const confirmedInput = (entities: readonly VenueEntity[], features: readonly VenueFeature[],
  extra: Partial<ViewInput> = {}): ViewInput => ({ room, entities, features, ...extra });

const confirmedObject = (view: VenueView, entityId: string) =>
  view.objects.find(item => item.businessId === entityId);
const previewObjects = (view: VenueView) => view.objects.filter(item => item.preview);
const seatOf = (object: VenueView["objects"][number], slot: string) =>
  object.entity!.seats.find(seat => seat.slot === slot);

describe("确认态基线投影", () => {
  it("空输入返回空视图且不标记未保存", () => {
    // 边界：空会场仍是一份合法确认态，不能凭空产生对象或预览标记。
    const view = projectVenueView({ room, entities: [], features: [] });
    expect(view.objects).toEqual([]);
    expect(view.features).toEqual([]);
    expect(view.objectCount).toBe(0);
    expect(view.seatCount).toBe(0);
    expect(view.featureCount).toBe(0);
    expect(view.preview).toBe(false);
  });

  it("确认对象保留 entityId、按 slot 关联的席位身份与计数", () => {
    // 业务边界：稳定 entityId/seatId/anchorId 是 2D/3D 共享命令的前提，投影不得重编号。
    const e1 = confirmedEntity("e1");
    const view = projectVenueView(confirmedInput([e1], [confirmedFeature("f1")]));
    expect(view.objectCount).toBe(1);
    expect(view.seatCount).toBe(2);
    expect(view.featureCount).toBe(1);
    expect(view.preview).toBe(false);
    const object = confirmedObject(view, "e1")!;
    expect(object.entityId).toBe("e1");
    expect(object.preview || object.muted || object.removing).toBe(false);
    expect(seatOf(object, "A")).toMatchObject({ seatId: "seat-e1-A", anchorId: "anchor-e1-A", locked: false });
    expect(seatOf(object, "B")).toMatchObject({ seatId: "seat-e1-B", anchorId: "anchor-e1-B", locked: false });
  });

  it("锁定输入逐席位保留锁定标记，对象级锁定同步呈现", () => {
    // 业务边界：锁定是提交校验依据，投影只能呈现不能丢失或放大。
    const lockedAnchor: Anchor = { slot: "A", code: "01", x: -0.5, z: 0, seatId: "seat-e1-A", anchorId: "anchor-e1-A", locked: true };
    const e1 = confirmedEntity("e1", { locked: true, anchors: [lockedAnchor,
      { slot: "B", code: "02", x: 0.5, z: 0, seatId: "seat-e1-B", anchorId: "anchor-e1-B", locked: false }] });
    const view = projectVenueView(confirmedInput([e1], []));
    const object = confirmedObject(view, "e1")!;
    expect(object.entity!.locked).toBe(true);
    expect(seatOf(object, "A")!.locked).toBe(true);
    expect(seatOf(object, "B")!.locked).toBe(false);
  });

  it("投影是纯函数：冻结输入后运行不抛错且输入逐字段不变", () => {
    // 业务边界：候选只是派生视图，写坏确认态输入会污染后续命令的 baseRevision。
    const e1 = confirmedEntity("e1");
    const input = confirmedInput([e1], [confirmedFeature("f1")], {
      selectedId: e1.entityId,
      transform: { name: "确认圆桌 e1 移动", x: 6, z: 7, rotationY: Math.PI / 2 },
      batch: batchPreview([{ sourceId: e1.entityId, x: 8, z: 9, rotationY: 0, copy: true }]),
      featurePreview: featurePreview("CreateSpaceFeature", null, "新分区"),
    });
    const before = structuredClone(input);
    const deepFreeze = (value: unknown): void => {
      if (value && typeof value === "object") {
        Object.freeze(value);
        for (const child of Object.values(value)) deepFreeze(child);
      }
    };
    deepFreeze(input);
    expect(() => projectVenueView(input)).not.toThrow();
    expect(input).toEqual(before);
  });
});

describe("单件放置候选", () => {
  it("设备类预设不产生席位，且保留服务提供的真实高度与模板版本", () => {
    // 业务边界：大屏/舞台等设备的 height/templateVersionId 来自服务预设，
    // 投影不得用渲染默认值覆盖，也不得为无席位设备虚构席位。
    const screen: ObjectPreset = { templateVersionId: "preset-screen-v4", kind: "SCREEN", name: "主屏",
      width: 5, depth: 0.5, height: 2.6, slots: [] };
    const placement: PlacementInput = { preset: screen, x: 15, z: 0.5, rotationY: 0 };
    const view = projectVenueView(confirmedInput([confirmedEntity("e1")], [], { placement }));
    expect(view.objectCount).toBe(2);
    expect(view.seatCount).toBe(2); // 只有确认圆桌的两个席位，设备贡献 0。
    expect(view.preview).toBe(true);
    const candidate = view.objects.find(item => item.entity?.name === "主屏")!;
    expect(candidate.entity!.seats).toEqual([]);
    expect(candidate.entity!.height).toBe(2.6);
    expect(candidate.entity!.templateVersionId).toBe("preset-screen-v4");
    expect(candidate.businessId).toBeUndefined();
    expect(candidate.entityId.startsWith("view:")).toBe(true);
  });

  it("带席位的预设备获得 view: 临时席位引用，不可被当成确认身份", () => {
    // 业务边界：候选席位只有 view: 网格寻址引用；拾取不得把临时引用回传成 seatId。
    const preset: ObjectPreset = { templateVersionId: "preset-round-v2", kind: "ROUND_TABLE", name: "新圆桌",
      width: 1.8, depth: 1.8, height: 0.75,
      slots: [{ slot: "A", code: "01", x: -0.5, z: 0 }, { slot: "B", code: "02", x: 0.5, z: 0 }] };
    const view = projectVenueView(confirmedInput([confirmedEntity("e1")], [], { placement: { preset, x: 2, z: 2 } }));
    const candidate = view.objects.find(item => item.entity?.name === "新圆桌")!;
    expect(candidate.entity!.seats).toHaveLength(2);
    for (const seat of candidate.entity!.seats) {
      expect(seat.seatId.startsWith("view:")).toBe(true);
      expect(seat.anchorId.startsWith("view:")).toBe(true);
      expect(seat.locked).toBe(false);
    }
    expect(view.seatCount).toBe(4); // 确认 2 + 候选 2。
    expect(view.objects.filter(item => item.preview).every(item => item.businessId === undefined)).toBe(true);
  });
});

describe("对象变换候选", () => {
  it("原对象变暗、候选复用稳定席位身份，计数不因替换漂移", () => {
    // 业务边界：移动是替换不是新增；保留槽位的 seatId/anchorId 必须原样跟随，
    // 否则确认时会造成错座或身份重建。
    const e1 = confirmedEntity("e1");
    const view = projectVenueView(confirmedInput([e1], [confirmedFeature("f1")], {
      selectedId: e1.entityId,
      transform: { name: "确认圆桌 e1 移动", x: 6, z: 7, rotationY: Math.PI / 2 },
    }));
    const original = confirmedObject(view, "e1")!;
    expect(original.muted).toBe(true);
    expect(original.removing).toBe(false); // 变暗是替换提示，不是删除。
    expect(original.entity!.x).toBe(5); // 原几何保留供取消恢复对照。
    const candidate = previewObjects(view).find(item => item.sourceEntityId === "e1")!;
    expect(candidate.businessId).toBeUndefined();
    expect(candidate.entity).toMatchObject({ name: "确认圆桌 e1 移动", x: 6, z: 7, rotationY: Math.PI / 2 });
    expect(seatOf(candidate, "A")).toMatchObject({ seatId: "seat-e1-A", anchorId: "anchor-e1-A" });
    expect(seatOf(candidate, "B")).toMatchObject({ seatId: "seat-e1-B", anchorId: "anchor-e1-B" });
    expect(view.objectCount).toBe(1); // 一物换一物。
    expect(view.seatCount).toBe(2);
    expect(view.preview).toBe(true);
  });

  it("取消变换后回到原始确认几何、计数与身份", () => {
    // 业务边界：预览不写入确认态；取消不得残留候选或变暗标记。
    const e1 = confirmedEntity("e1");
    const withTransform: ViewInput = { room, entities: [e1], features: [],
      selectedId: e1.entityId, transform: { name: "确认圆桌 e1 移动", x: 6, z: 7, rotationY: 0 } };
    expect(projectVenueView(withTransform).preview).toBe(true);
    const cancelled = projectVenueView({ room, entities: [e1], features: [] });
    expect(cancelled.preview).toBe(false);
    expect(previewObjects(cancelled)).toEqual([]);
    const object = confirmedObject(cancelled, "e1")!;
    expect(object.muted || object.removing).toBe(false);
    expect(object.entity).toMatchObject({ x: 5, z: 4, rotationY: 0, name: "确认圆桌 e1" });
    expect(seatOf(object, "A")!.seatId).toBe("seat-e1-A");
    expect(cancelled.objectCount).toBe(1);
    expect(cancelled.seatCount).toBe(2);
  });

  it("未选中或选中失效时变换输入不产生候选", () => {
    // 边界：transform 与 selectedId 是两个独立输入，缺一方时不得对确认态做任何标记。
    const e1 = confirmedEntity("e1");
    const transform = { name: "孤儿变换", x: 6, z: 7, rotationY: 0 };
    for (const input of [confirmedInput([e1], [], { transform }),
      confirmedInput([e1], [], { selectedId: "missing", transform })]) {
      const view = projectVenueView(input);
      expect(previewObjects(view)).toEqual([]);
      expect(confirmedObject(view, "e1")!.muted).toBe(false);
      expect(view.preview).toBe(false);
    }
  });
});

describe("桌型席位增减候选", () => {
  it("保留槽位的席位身份不随顺序漂移，新增槽位只有 view: 临时引用", () => {
    // 业务边界：席位身份按 slot 关联而非数组下标；增删席不得重编号幸存席位。
    const e1 = confirmedEntity("e1", { anchors: [
      { slot: "A", code: "01", x: -0.5, z: 0, seatId: "seat-e1-A", anchorId: "anchor-e1-A", locked: true },
      { slot: "B", code: "02", x: 0.5, z: 0, seatId: "seat-e1-B", anchorId: "anchor-e1-B", locked: false }] });
    const slots: readonly PresetSlot[] = [
      { slot: "C", code: "03", x: 0, z: 0.9 }, // 新增槽位
      { slot: "B", code: "02", x: 0.5, z: 0 }, // 顺序被打乱
      { slot: "A", code: "01", x: -0.5, z: 0 },
    ];
    const view = projectVenueView(confirmedInput([e1], [], {
      selectedId: e1.entityId,
      table: { baseRevision: 7, width: 2.4, depth: 2.4, slots, retained: 2, added: 1, removed: 0 },
    }));
    expect(confirmedObject(view, "e1")!.muted).toBe(true);
    const candidate = previewObjects(view).find(item => item.sourceEntityId === "e1")!;
    expect(candidate.businessId).toBeUndefined();
    expect(candidate.entity!.width).toBe(2.4);
    expect(candidate.entity!.templateVersionId).toBe("tpl-e1"); // 桌型调整不更换模板版本引用。
    expect(seatOf(candidate, "A")).toMatchObject({ seatId: "seat-e1-A", anchorId: "anchor-e1-A", locked: true });
    expect(seatOf(candidate, "B")).toMatchObject({ seatId: "seat-e1-B", anchorId: "anchor-e1-B", locked: false });
    expect(seatOf(candidate, "C")!.seatId.startsWith("view:")).toBe(true);
    expect(seatOf(candidate, "C")!.locked).toBe(false);
    expect(view.objectCount).toBe(1);
    expect(view.seatCount).toBe(3);
  });

  it("减少席位时只有保留槽位带着原身份进入候选计数", () => {
    // 业务边界：被移除的席位不得以临时身份复活，也不得继续计入展示计数。
    const e1 = confirmedEntity("e1");
    const view = projectVenueView(confirmedInput([e1], [], {
      selectedId: e1.entityId,
      table: { baseRevision: 7, width: 1.8, depth: 1.8,
        slots: [{ slot: "A", code: "01", x: -0.5, z: 0 }], retained: 1, added: 0, removed: 1 },
    }));
    const candidate = previewObjects(view).find(item => item.sourceEntityId === "e1")!;
    expect(candidate.entity!.seats).toHaveLength(1);
    expect(seatOf(candidate, "A")!.seatId).toBe("seat-e1-A");
    expect(view.seatCount).toBe(1);
    expect(view.objectCount).toBe(1);
  });
});

describe("删除与批量候选", () => {
  it("单件删除保留红色几何但把它从展示计数中排除", () => {
    // 业务边界：删除候选必须同时可见（红）且不可计入最终布局，二者缺一都会误导验收。
    const e1 = confirmedEntity("e1");
    const view = projectVenueView(confirmedInput([e1], [confirmedFeature("f1")], { removing: e1.entityId }));
    const marked = confirmedObject(view, "e1")!;
    expect(marked.removing).toBe(true);
    expect(marked.muted).toBe(false); // 删除用红色提示，不是变暗替换。
    expect(view.objectCount).toBe(0);
    expect(view.seatCount).toBe(0);
    expect(view.featureCount).toBe(1);
    expect(view.preview).toBe(true);
  });

  it("批量移动替换原物品：原对象变暗，候选落在目标位姿且计数不增", () => {
    // 业务边界：移动是替换语义；显示计数不得把变暗原物品重复计入。
    const e1 = confirmedEntity("e1");
    const view = projectVenueView(confirmedInput([e1], [], {
      batch: batchPreview([{ sourceId: e1.entityId, x: 9, z: 9, rotationY: Math.PI, copy: false }]) }));
    expect(confirmedObject(view, "e1")!.muted).toBe(true);
    const candidate = previewObjects(view).find(item => item.sourceEntityId === "e1")!;
    expect(candidate.businessId).toBeUndefined();
    expect(candidate.entity).toMatchObject({ x: 9, z: 9, rotationY: Math.PI });
    expect(seatOf(candidate, "A")!.seatId).toBe("seat-e1-A");
    expect(view.objectCount).toBe(1);
    expect(view.seatCount).toBe(2);
    expect(view.preview).toBe(true);
  });

  it("批量复制保留原物品并按副本增加计数", () => {
    // 业务边界：复制是新增语义；原物品不得被变暗，计数必须体现最终候选布局。
    const e1 = confirmedEntity("e1");
    const view = projectVenueView(confirmedInput([e1], [], {
      batch: batchPreview([{ sourceId: e1.entityId, x: 9, z: 9, rotationY: 0, copy: true }]) }));
    expect(confirmedObject(view, "e1")!.muted).toBe(false);
    expect(previewObjects(view).find(item => item.sourceEntityId === "e1")!.businessId).toBeUndefined();
    expect(view.objectCount).toBe(2);
    expect(view.seatCount).toBe(4);
  });

  it("批量删除把原物品标记为红色几何并从计数排除", () => {
    const e1 = confirmedEntity("e1");
    const e2 = confirmedEntity("e2");
    const view = projectVenueView(confirmedInput([e1, e2], [], {
      batch: batchPreview([], [e2.entityId]) }));
    expect(confirmedObject(view, "e2")!.removing).toBe(true);
    expect(confirmedObject(view, "e1")!.removing).toBe(false);
    expect(view.objectCount).toBe(1);
    expect(view.seatCount).toBe(2);
  });

  it("缺失 sourceId 的 ghost 被整体忽略，不产生幽灵候选也不翻转预览标记", () => {
    // 边界：批量预览引用的物品可能已被并发命令删除；投影只能跳过，不能虚构几何。
    const e1 = confirmedEntity("e1");
    const view = projectVenueView(confirmedInput([e1], [], {
      batch: batchPreview([{ sourceId: "gone-404", x: 9, z: 9, rotationY: 0, copy: false }]) }));
    expect(view.objects).toHaveLength(1);
    expect(previewObjects(view)).toEqual([]);
    expect(view.objectCount).toBe(1);
    expect(view.preview).toBe(false);
  });

  it("移动加复制的组合计数只反映最终候选，不重复计入变暗原物品", () => {
    // 业务边界：这是“展示计数=提交后布局”口径的守卫；重复计数会掩盖真实的容量结论。
    const e1 = confirmedEntity("e1");
    const e2 = confirmedEntity("e2");
    const view = projectVenueView(confirmedInput([e1, e2], [], {
      batch: batchPreview([
        { sourceId: e1.entityId, x: 9, z: 9, rotationY: 0, copy: false },
        { sourceId: e2.entityId, x: 12, z: 9, rotationY: 0, copy: true },
      ]) }));
    expect(view.objectCount).toBe(3); // e1 被替换、e2 保留并多一个副本。
    expect(view.seatCount).toBe(6);
    expect(view.objects.filter(item => item.muted).map(item => item.businessId)).toEqual(["e1"]);
    expect(view.objects.filter(item => item.preview).every(item => item.businessId === undefined)).toBe(true);
  });
});

describe("标准会议与模板布局候选", () => {
  it("会议候选保留服务提供的真实高度与模板版本，设备不产生席位", () => {
    // 业务边界：GenerateMeetingLayout 的服务结论（几何、版本、席位）只能被呈现，
    // 投影不得替服务做席位派生，候选也不能携带可拾取的业务身份。
    const proposal: MeetingProposal = {
      density: "BALANCED",
      objects: [
        { key: "row-1", name: "剧院式排椅", kind: "THEATER", x: 12, z: 6, rotationY: 0,
          width: 4, depth: 1, height: 0.9, templateVersionId: "meeting-theater-v3",
          slots: [{ slot: "R1", code: "01", x: -1, z: 0 }, { slot: "R2", code: "02", x: 1, z: 0 }] },
        { key: "stage-1", name: "主舞台", kind: "STAGE", x: 12, z: 1, rotationY: 0,
          width: 8, depth: 2, height: 0.6, templateVersionId: "meeting-stage-v2", slots: [] },
      ],
      itemCount: 2, tableCount: 0, equipmentCount: 1, seatCount: 2, canGenerate: true,
      bounds: { minX: 8, maxX: 16, minZ: 0, maxZ: 7 }, risks: [],
      direction: "NORTH", directionSource: "DEFAULT", reusedEquipmentIds: [],
      targetRegionLabel: "主通道北侧", avoidedFeatureCount: 0 };
    const view = projectVenueView(confirmedInput([], [], { meeting: proposal }));
    expect(view.objectCount).toBe(2);
    expect(view.seatCount).toBe(2); // 舞台贡献 0 席。
    expect(view.preview).toBe(true);
    const stage = view.objects.find(item => item.entity?.name === "主舞台")!;
    expect(stage.entity!.seats).toEqual([]);
    expect(stage.entity!.height).toBe(0.6);
    expect(stage.entity!.templateVersionId).toBe("meeting-stage-v2");
    const row = view.objects.find(item => item.entity?.name === "剧院式排椅")!;
    expect(row.entity!.height).toBe(0.9);
    expect(row.entity!.templateVersionId).toBe("meeting-theater-v3");
    expect(row.entity!.seats).toHaveLength(2);
    // 会议候选的席位同样只有 view: 临时引用，不能被拾取回传成确认 seatId。
    expect(row.entity!.seats.every(seat => seat.seatId.startsWith("view:"))).toBe(true);
    expect(view.objects.filter(item => item.preview).every(item => item.businessId === undefined)).toBe(true);
  });
});

describe("空间要素候选", () => {
  it("确认要素以 featureId 作为业务键与渲染键，且不带预览标记", () => {
    // 业务边界：确认要素可被命令引用；渲染键若偏离 featureId 会造成要素引用漂移。
    const f1 = confirmedFeature("f1");
    const view = projectVenueView(confirmedInput([], [f1]));
    const feature = view.features[0];
    expect(feature.businessId).toBe("feature-f1");
    expect(feature.renderKey).toBe("feature-f1");
    expect(feature.preview || feature.muted || feature.removing).toBe(false);
    expect(view.featureCount).toBe(1);
  });

  it("创建候选计入要素计数且不携带业务键", () => {
    const view = projectVenueView(confirmedInput([], [confirmedFeature("f1")], {
      featurePreview: featurePreview("CreateSpaceFeature", null, "新分区") }));
    const candidate = view.features.find(item => item.name === "新分区")!;
    expect(candidate.preview).toBe(true);
    expect(candidate.businessId).toBeUndefined();
    expect(candidate.renderKey.startsWith("view:")).toBe(true);
    expect(view.featureCount).toBe(2);
    expect(view.preview).toBe(true);
  });

  it("更新候选把原要素变暗并保持计数不变", () => {
    // 业务边界：更新是替换语义；原要素身份必须保留以支撑取消与提交引用。
    const f1 = confirmedFeature("f1");
    const view = projectVenueView(confirmedInput([], [f1], {
      featurePreview: featurePreview("UpdateSpaceFeature", f1.featureId, "分区 1 改名") }));
    const original = view.features.find(item => item.businessId === "feature-f1")!;
    expect(original.muted).toBe(true);
    expect(original.removing).toBe(false);
    const candidate = view.features.find(item => item.name === "分区 1 改名")!;
    expect(candidate.preview).toBe(true);
    expect(candidate.businessId).toBeUndefined();
    expect(view.featureCount).toBe(1);
  });

  it("删除候选保留红色几何并从计数排除", () => {
    // 业务边界：删除要素要同时可见与不可计入；几何保留支撑“确认删除”前的目检。
    const f1 = confirmedFeature("f1");
    const f2 = confirmedFeature("f2");
    const view = projectVenueView(confirmedInput([], [f1, f2], {
      featurePreview: featurePreview("DeleteSpaceFeature", f2.featureId, "分区 f2") }));
    const marked = view.features.find(item => item.businessId === "feature-f2")!;
    expect(marked.removing).toBe(true);
    expect(marked.muted).toBe(false);
    expect(marked.name).toBe("分区 f2");
    expect(view.featureCount).toBe(1);
    expect(view.preview).toBe(true);
  });

  it("取消要素预览不改变确认要素的状态与计数", () => {
    const f1 = confirmedFeature("f1");
    const withPreview = projectVenueView(confirmedInput([], [f1], {
      featurePreview: featurePreview("UpdateSpaceFeature", f1.featureId, "分区 1 改名") }));
    expect(withPreview.preview).toBe(true);
    const cancelled = projectVenueView(confirmedInput([], [f1]));
    expect(cancelled.preview).toBe(false);
    expect(cancelled.features.every(item => !item.preview && !item.muted && !item.removing)).toBe(true);
    expect(cancelled.featureCount).toBe(1);
  });

  it("更新引用不存在的 featureId 时不追加任何候选要素，也不改确认计数", () => {
    // 回归：失效引用（如并发提交后遗留的预览）不得被投影虚构成新增要素，
    // 也不得翻转未保存标记或改写确认要素计数。
    const f1 = confirmedFeature("f1");
    const view = projectVenueView(confirmedInput([], [f1], {
      featurePreview: featurePreview("UpdateSpaceFeature", "feature-gone", "幽灵分区") }));
    expect(view.features).toHaveLength(1);
    expect(view.features.every(item => !item.preview && !item.muted && !item.removing)).toBe(true);
    expect(view.features[0].businessId).toBe("feature-f1");
    expect(view.featureCount).toBe(1);
    expect(view.preview).toBe(false);
  });

  it("删除引用不存在的 featureId 时不追加候选要素，也不把任何确认要素标红", () => {
    // 回归：失效的删除引用不得表现为“新增候选”（旧行为），也不得误标任何确认要素。
    const f1 = confirmedFeature("f1");
    const f2 = confirmedFeature("f2");
    const view = projectVenueView(confirmedInput([], [f1, f2], {
      featurePreview: featurePreview("DeleteSpaceFeature", "feature-gone", "幽灵分区") }));
    expect(view.features).toHaveLength(2);
    expect(view.features.every(item => item.preview === false && item.muted === false && item.removing === false)).toBe(true);
    expect(view.featureCount).toBe(2);
    expect(view.preview).toBe(false);
  });
});

describe("模板布局候选", () => {
  it("模板对象与要素按只读候选呈现，版本引用保真且不伪装活动 featureId", () => {
    // 业务边界：模板快照是展示几何；LayoutGhost/TemplateFeature 的局部键
    // 不得变成业务身份，否则模板草稿会污染正式要素引用。
    const ghost: LayoutGhost = { key: "long-1", kind: "LONG_TABLE", name: "模板长桌", x: 3, z: 9,
      rotationY: Math.PI / 2, width: 3.6, depth: 1.2, height: 0.75, templateVersionId: "tpl-room-v5",
      slots: [{ slot: "L1", code: "01", x: -1.2, z: 0 }, { slot: "L2", code: "02", x: 1.2, z: 0 }] };
    const zone: TemplateFeature = { key: "no-place-1", kind: "NO_PLACEMENT", name: "立柱禁区", x: 6, z: 5, width: 2, depth: 2 };
    const view = projectVenueView(confirmedInput([confirmedEntity("e1")], [confirmedFeature("f1")],
      { templateObjects: [ghost], templateFeatures: [zone] }));
    const object = view.objects.find(item => item.entity?.name === "模板长桌")!;
    expect(object.preview).toBe(true);
    expect(object.businessId).toBeUndefined();
    expect(object.entity!.height).toBe(0.75);
    expect(object.entity!.templateVersionId).toBe("tpl-room-v5");
    expect(object.entity!.seats.every(seat => seat.seatId.startsWith("view:"))).toBe(true);
    const feature = view.features.find(item => item.name === "立柱禁区")!;
    expect(feature.preview).toBe(true);
    expect(feature.businessId).toBeUndefined();
    expect(feature.renderKey.startsWith("view:template:")).toBe(true);
    expect(view.objectCount).toBe(2);
    expect(view.seatCount).toBe(4);
    expect(view.featureCount).toBe(2); // 确认要素 + 模板只读要素。
    expect(view.preview).toBe(true);
  });
});

describe("未保存状态标记", () => {
  it("仅显式 preview=true 的房间参数候选也要显示未保存", () => {
    // 业务边界：房间参数调整没有几何候选，唯一信号是显式标记；
    // 丢失它会让未保存的房间尺寸被误读为已确认。
    const view = projectVenueView(confirmedInput([confirmedEntity("e1")], [confirmedFeature("f1")], { preview: true }));
    expect(view.preview).toBe(true);
    expect(view.objects.every(item => !item.preview && !item.muted && !item.removing)).toBe(true);
    expect(view.objectCount).toBe(1);
    expect(view.seatCount).toBe(2);
    expect(view.featureCount).toBe(1);
  });
});


describe("frozen clipboard projection", () => {
  it("renders deleted sources and keeps modified confirmed geometry separate", () => {
    const frozen = confirmedEntity("clipboard-source");
    const latest = { ...frozen, width: 3.5, name: "latest" };
    const batch: BatchPreview = { ...batchPreview([{ sourceId: frozen.entityId, x: 12, z: 8,
      rotationY: 0, copy: true }]), sourceObjects: [frozen] };
    for (const entities of [[], [latest]]) {
      const view = projectVenueView({ room, entities, features: [], batch });
      expect(view.objects).toHaveLength(entities.length + 1);
      const ghost = view.objects.find(object => object.preview);
      expect(ghost?.entity?.width).toBe(frozen.width);
      expect(ghost?.entity?.x).toBe(12);
      if (entities.length) expect(view.objects.find(object => !object.preview)?.entity?.width).toBe(latest.width);
    }
    expect(frozen.width).toBe(1.8);
  });
});
