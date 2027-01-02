import { describe, expect, it } from "vitest";
import {
  computeHorizontalCenterPose,
  computeMirrorCopyPlan,
  computeMultiMirrorCopyPlan,
  findSameKindEntityIds,
} from "../src/venue/venue-arrange-helpers";
import type { VenueEntity, VenueRoom } from "../src/venue/venue-draft-api";

const room: VenueRoom = {
  roomId: "room-1",
  name: "主会场",
  width: 20,
  depth: 12,
  height: 4,
  source: { kind: "SYNTHETIC", detail: "测试" },
};

function makeEntity(overrides: Partial<VenueEntity> = {}): VenueEntity {
  return {
    entityId: "e-1",
    kind: "SCREEN",
    name: "辅屏",
    templateVersionId: "tv-1",
    assetVersionId: null,
    x: 4,
    z: 3,
    rotationY: 15,
    width: 2,
    depth: 0.4,
    height: 2,
    locked: false,
    anchors: [],
    ...overrides,
  };
}

describe("venue-arrange-helpers", () => {
  it("水平居中保持 Z 与旋转角不变", () => {
    const pose = computeHorizontalCenterPose(makeEntity({ x: 3.3, z: 4.5, rotationY: -30 }), 20);
    expect(pose).toEqual({ name: "辅屏", x: 10, z: 4.5, rotationY: -30 });
  });

  it("镜像复制在合法边界内返回对称位移与反向偏航角", () => {
    const plan = computeMirrorCopyPlan(makeEntity({ x: 4, rotationY: 15 }), room, 5, 200);
    expect(plan).toEqual({ ok: true, dx: 12, mirrorX: 16, mirrorYaw: -15 });
  });

  it("已在中线附近或超限、越界时阻断镜像复制", () => {
    const centered = computeMirrorCopyPlan(makeEntity({ x: 10.02 }), room, 5, 200);
    expect(centered.ok).toBe(false);
    if (!centered.ok) expect(centered.kind).toBe("notice");

    const full = computeMirrorCopyPlan(makeEntity({ x: 4 }), room, 200, 200);
    expect(full.ok).toBe(false);
    if (!full.ok) expect(full.kind).toBe("error");

    const oob = computeMirrorCopyPlan(makeEntity({ x: 0.2, width: 2 }), room, 5, 200);
    expect(oob.ok).toBe(false);
  });

  it("同类筛选保持原始顺序并精确匹配 kind", () => {
    const list = [
      makeEntity({ entityId: "a", kind: "SCREEN" }),
      makeEntity({ entityId: "b", kind: "ROUND_TABLE" }),
      makeEntity({ entityId: "c", kind: "SCREEN" }),
    ];
    expect(findSameKindEntityIds(list, list[0]!)).toEqual(["a", "c"]);
  });

  it("多选镜像复制计算整体包围盒中心位移并校验边界与对称", () => {
    const leftGroup = [
      makeEntity({ entityId: "t1", x: 3, width: 2, rotationY: 0 }),
      makeEntity({ entityId: "t2", x: 7, width: 2, rotationY: 0 }),
    ];
    // 左翼外接范围 [2, 8]，中心 5 -> 镜像中心 15，位移 dx = +10
    const plan = computeMultiMirrorCopyPlan(leftGroup, room, 4, 200);
    expect(plan).toEqual({ ok: true, dx: 10 });

    const sym = [
      makeEntity({ entityId: "t1", x: 5, width: 2, rotationY: 0 }),
      makeEntity({ entityId: "t2", x: 15, width: 2, rotationY: 0 }),
    ];
    const symPlan = computeMultiMirrorCopyPlan(sym, room, 4, 200);
    expect(symPlan.ok).toBe(false);
    if (!symPlan.ok) expect(symPlan.kind).toBe("notice");
  });
});
