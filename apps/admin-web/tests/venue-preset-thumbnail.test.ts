import { describe, expect, it } from "vitest";
import { buildCustomPresetSlots, buildPresetThumbnail, THUMB_VIEWBOX_HEIGHT, THUMB_VIEWBOX_WIDTH, thumbnailForCustomPreset } from "../src/venue/venue-preset-thumbnail";

describe("venue-preset-thumbnail", () => {
  it("按尺寸比例区分同类型预设（小圆桌 vs 大圆桌、小舞台 vs 主舞台、大屏 vs 超宽屏）", () => {
    const smallRound = buildPresetThumbnail("ROUND_TABLE", 1.5, 1.5, [
      { x: 0, z: -1.05 }, { x: 0.91, z: -0.52 }, { x: 0.91, z: 0.52 },
      { x: 0, z: 1.05 }, { x: -0.91, z: 0.52 }, { x: -0.91, z: -0.52 },
    ]);
    const largeRound = buildPresetThumbnail("ROUND_TABLE", 2.2, 2.2, Array.from({ length: 12 }, (_, i) => {
      const angle = (Math.PI * 2 * i) / 12;
      return { x: Math.cos(angle) * 1.4, z: Math.sin(angle) * 1.4 };
    }));
    expect(smallRound.seats).toHaveLength(6);
    expect(largeRound.seats).toHaveLength(12);
    expect(smallRound.ellipses[0].rx).toBeLessThan(largeRound.ellipses[0].rx);

    const smallStage = buildPresetThumbnail("STAGE", 4, 1.6, []);
    const largeStage = buildPresetThumbnail("STAGE", 10, 3.2, []);
    expect(smallStage.rects[0].width).toBeLessThan(largeStage.rects[0].width);

    const normalScreen = buildPresetThumbnail("SCREEN", 4, 0.3, []);
    const wideScreen = buildPresetThumbnail("SCREEN", 8, 0.4, []);
    expect(normalScreen.rects[0].width).toBeLessThan(wideScreen.rects[0].width);
  });

  it("所有生成的席位点位都落在 90×52 视图边界内", () => {
    const theater = buildPresetThumbnail("THEATER", 5, 3, Array.from({ length: 15 }, (_, i) => ({
      x: -2 + (i % 5),
      z: -1 + Math.floor(i / 5),
    })));
    expect(theater.rects[0].kind).toBe("footprint");
    expect(theater.seats).toHaveLength(15);
    for (const seat of theater.seats) {
      expect(seat.cx - seat.r).toBeGreaterThanOrEqual(0);
      expect(seat.cx + seat.r).toBeLessThanOrEqual(THUMB_VIEWBOX_WIDTH);
      expect(seat.cy - seat.r).toBeGreaterThanOrEqual(0);
      expect(seat.cy + seat.r).toBeLessThanOrEqual(THUMB_VIEWBOX_HEIGHT);
    }
  });

  it("U 型与课桌式按形态生成对应桌面结构", () => {
    const uShape = buildPresetThumbnail("U_SHAPE", 4, 1.2, [{ x: 0, z: -1 }]);
    expect(uShape.rects).toHaveLength(3);

    const twoRowClassroom = buildPresetThumbnail("CLASSROOM", 4, 1.2, [
      { x: -1, z: -0.9 }, { x: 0, z: -0.9 }, { x: 1, z: -0.9 },
      { x: -1, z: 0 }, { x: 0, z: 0 }, { x: 1, z: 0 },
    ]);
    expect(twoRowClassroom.rects).toHaveLength(2);

    const singleRowClassroom = buildPresetThumbnail("CLASSROOM", 1.6, 0.8, [
      { x: -0.4, z: 0.4 }, { x: 0.4, z: 0.4 },
    ]);
    expect(singleRowClassroom.rects).toHaveLength(1);
  });

  it("我的常用自定义配方能正确推导席位并生成缩略图", () => {
    const roundSlots = buildCustomPresetSlots({ kind: "ROUND_TABLE", width: 1.8, depth: 1.8, seatsA: 10, seatsB: 0 });
    expect(roundSlots).toHaveLength(10);

    const longThumb = thumbnailForCustomPreset({
      id: "c1",
      name: "08号长桌（常用）",
      baseTemplateVersionId: "t1",
      kind: "LONG_TABLE",
      width: 5,
      depth: 1.2,
      height: 0.75,
      seatsA: 6,
      seatsB: 5,
      numberPrefix: "T",
      numberStart: 1,
    });
    expect(longThumb.seats).toHaveLength(11);
    expect(longThumb.rects).toHaveLength(1);
  });
});
