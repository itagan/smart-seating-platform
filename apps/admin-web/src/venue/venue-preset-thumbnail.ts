import type { CustomObjectPreset } from "./venue-custom-presets";
import type { EntityKind, ObjectPreset, PresetSlot } from "./venue-draft-api";
import { SEAT_GLYPH_RADIUS } from "./venue-footprint";

/**
 * 物品库缩略图画布尺寸（与 SVG viewBox="0 0 90 52" 一致）。
 */
export const THUMB_VIEWBOX_WIDTH = 90;
export const THUMB_VIEWBOX_HEIGHT = 52;
const THUMB_PAD_X = 8;
const THUMB_PAD_Y = 6;
const THUMB_USABLE_W = THUMB_VIEWBOX_WIDTH - THUMB_PAD_X * 2;
const THUMB_USABLE_H = THUMB_VIEWBOX_HEIGHT - THUMB_PAD_Y * 2;
const THUMB_CENTER_X = THUMB_VIEWBOX_WIDTH / 2;
const THUMB_CENTER_Y = THUMB_VIEWBOX_HEIGHT / 2;

export type ThumbRect = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
  rx?: number;
  kind: "body" | "footprint" | "accent" | "detail";
}>;

export type ThumbEllipse = Readonly<{
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  kind: "body" | "detail";
}>;

export type ThumbLine = Readonly<{
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: "detail" | "accent" | "dashed";
}>;

export type ThumbPath = Readonly<{
  d: string;
  kind: "detail" | "dashed";
}>;

export type ThumbSeat = Readonly<{
  cx: number;
  cy: number;
  r: number;
}>;

/**
 * 归一化后的物品库缩略图矢量图元集合，供纯展示渲染，不参与命中或业务几何。
 */
export type PresetThumbnailGeometry = Readonly<{
  rects: readonly ThumbRect[];
  ellipses: readonly ThumbEllipse[];
  lines: readonly ThumbLine[];
  paths: readonly ThumbPath[];
  seats: readonly ThumbSeat[];
}>;

const round2 = (value: number) => Math.round(value * 100) / 100;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * 为不同类型的物品设定最大缩放上限（px/m），使同类型不同尺寸的预设
 * （如 1.5m 小圆桌 vs 2.2m 大宴会圆桌、4m 小舞台 vs 10m 主舞台、4m 大屏 vs 8m 超宽屏）
 * 在缩略图中保留直观的相对体量差异，同时保证小件（讲台、双人课桌）不至于过小。
 */
function maxScaleForKind(kind: EntityKind): number {
  switch (kind) {
    case "PODIUM":
      return 26;
    case "RECEPTION_DESK":
      return 22;
    case "CAMERA_SPOT":
    case "AV_BOOTH":
      return 18;
    case "STAGE":
    case "SCREEN":
      return 11;
    case "CLASSROOM":
      return 17;
    case "ROUND_TABLE":
    case "LONG_TABLE":
    case "U_SHAPE":
    case "THEATER":
    case "VIP_SOFA":
    default:
      return 15;
  }
}

/**
 * 根据预设的宽高、类型与席位列表生成等比俯视矢量图元。
 * 统一以物品本体外包框与席位外包框的并集做居中缩放，避免椅位被裁切。
 */
export function buildPresetThumbnail(
  kind: EntityKind,
  width: number,
  depth: number,
  slots: readonly Pick<PresetSlot, "x" | "z">[],
): PresetThumbnailGeometry {
  const safeW = Math.max(0.2, Number.isFinite(width) ? width : 1);
  const safeD = Math.max(0.2, Number.isFinite(depth) ? depth : 1);

  let minX = -safeW / 2;
  let maxX = safeW / 2;
  let minZ = -safeD / 2;
  let maxZ = safeD / 2;
  for (const slot of slots) {
    minX = Math.min(minX, slot.x - SEAT_GLYPH_RADIUS);
    maxX = Math.max(maxX, slot.x + SEAT_GLYPH_RADIUS);
    minZ = Math.min(minZ, slot.z - SEAT_GLYPH_RADIUS);
    maxZ = Math.max(maxZ, slot.z + SEAT_GLYPH_RADIUS);
  }

  const spanX = Math.max(0.4, maxX - minX);
  const spanZ = Math.max(0.4, maxZ - minZ);
  const fitScale = Math.min(THUMB_USABLE_W / spanX, THUMB_USABLE_H / spanZ);
  const scale = Math.min(fitScale, maxScaleForKind(kind));

  const centerWorldX = (minX + maxX) / 2;
  const centerWorldZ = (minZ + maxZ) / 2;
  const toSvgX = (wx: number) => round2(THUMB_CENTER_X + (wx - centerWorldX) * scale);
  const toSvgY = (wz: number) => round2(THUMB_CENTER_Y + (wz - centerWorldZ) * scale);

  const rects: ThumbRect[] = [];
  const ellipses: ThumbEllipse[] = [];
  const lines: ThumbLine[] = [];
  const paths: ThumbPath[] = [];

  const bodyW = round2(safeW * scale);
  const bodyH = round2(safeD * scale);
  const bodyX = round2(toSvgX(-safeW / 2));
  const bodyY = round2(toSvgY(-safeD / 2));

  if (kind === "ROUND_TABLE") {
    const rx = round2((safeW / 2) * scale);
    const ry = round2((safeD / 2) * scale);
    const cx = toSvgX(0);
    const cy = toSvgY(0);
    ellipses.push({ cx, cy, rx, ry, kind: "body" });
    if (rx >= 8 && ry >= 8) {
      ellipses.push({ cx, cy, rx: round2(rx * 0.62), ry: round2(ry * 0.62), kind: "detail" });
    }
  } else if (kind === "THEATER") {
    rects.push({ x: bodyX, y: bodyY, width: bodyW, height: bodyH, rx: 2, kind: "footprint" });
  } else if (kind === "U_SHAPE") {
    const armW = round2(Math.max(3.2, safeW * 0.14 * scale));
    const barH = round2(Math.max(3.2, safeD * 0.22 * scale));
    const armH = round2(Math.max(4, bodyH - barH));
    rects.push({ x: bodyX, y: bodyY, width: armW, height: armH, rx: 1, kind: "body" });
    rects.push({ x: round2(bodyX + bodyW - armW), y: bodyY, width: armW, height: armH, rx: 1, kind: "body" });
    rects.push({ x: bodyX, y: round2(bodyY + bodyH - barH), width: bodyW, height: barH, rx: 1, kind: "body" });
  } else if (kind === "CLASSROOM") {
    // 课桌式按纵深区分双排或单排课桌（如 1.6×0.8 双人课桌为单排，4×1.2 课桌式为双排）
    const twoRows = safeD >= 1.0 && slots.length > 2;
    if (twoRows) {
      const deskH = round2(Math.max(3.2, 0.3 * scale));
      const row1Y = round2(toSvgY(-safeD / 2 + 0.05));
      const row2Y = round2(toSvgY(safeD / 2 - 0.35));
      rects.push({ x: bodyX, y: row1Y, width: bodyW, height: deskH, rx: 1, kind: "body" });
      rects.push({ x: bodyX, y: row2Y, width: bodyW, height: deskH, rx: 1, kind: "body" });
    } else {
      const deskH = round2(Math.max(3.5, Math.min(bodyH * 0.52, 0.36 * scale)));
      rects.push({ x: bodyX, y: bodyY, width: bodyW, height: deskH, rx: 1, kind: "body" });
    }
  } else if (kind === "VIP_SOFA") {
    rects.push({ x: bodyX, y: bodyY, width: bodyW, height: bodyH, rx: 3, kind: "body" });
    const insetX = clamp(bodyW * 0.12, 2.5, 5);
    const insetY = clamp(bodyH * 0.24, 2.5, 5);
    paths.push({
      d: `M ${round2(bodyX + insetX)} ${round2(bodyY + bodyH - 1.5)} V ${round2(bodyY + insetY)} H ${round2(bodyX + bodyW - insetX)} V ${round2(bodyY + bodyH - 1.5)}`,
      kind: "detail",
    });
  } else if (kind === "STAGE") {
    rects.push({ x: bodyX, y: bodyY, width: bodyW, height: bodyH, rx: 2, kind: "body" });
    const stepY = round2(bodyY + bodyH - clamp(bodyH * 0.22, 2.5, 4.5));
    lines.push({ x1: round2(bodyX + 2), y1: stepY, x2: round2(bodyX + bodyW - 2), y2: stepY, kind: "detail" });
    const tickX = round2(THUMB_CENTER_X);
    lines.push({ x1: round2(tickX - 5), y1: round2(bodyY + 3), x2: round2(tickX + 5), y2: round2(bodyY + 3), kind: "accent" });
  } else if (kind === "SCREEN") {
    const screenH = round2(Math.max(4, bodyH));
    const screenY = round2(THUMB_CENTER_Y - screenH / 2 - 2.5);
    rects.push({ x: bodyX, y: screenY, width: bodyW, height: screenH, rx: 1.5, kind: "accent" });
    // 屏幕下方增加轻量化朝向/视域虚线提示，直观区分大屏与普通长桌
    const fovY = round2(screenY + screenH + 7);
    paths.push({
      d: `M ${round2(bodyX + 4)} ${round2(screenY + screenH + 1)} L ${round2(bodyX + bodyW * 0.24)} ${fovY} H ${round2(bodyX + bodyW * 0.76)} L ${round2(bodyX + bodyW - 4)} ${round2(screenY + screenH + 1)}`,
      kind: "dashed",
    });
  } else if (kind === "PODIUM") {
    rects.push({ x: bodyX, y: bodyY, width: bodyW, height: bodyH, rx: 2, kind: "body" });
    const pad = clamp(Math.min(bodyW, bodyH) * 0.2, 2, 4);
    rects.push({
      x: round2(bodyX + pad),
      y: round2(bodyY + pad),
      width: round2(Math.max(4, bodyW - pad * 2)),
      height: round2(Math.max(4, bodyH - pad * 2)),
      rx: 1,
      kind: "detail",
    });
    ellipses.push({ cx: round2(THUMB_CENTER_X), cy: round2(bodyY + pad + 2.2), rx: 1.3, ry: 1.3, kind: "detail" });
  } else if (kind === "RECEPTION_DESK") {
    rects.push({ x: bodyX, y: bodyY, width: bodyW, height: bodyH, rx: 2, kind: "body" });
    lines.push({ x1: round2(bodyX + 2), y1: round2(bodyY + bodyH - 1.5), x2: round2(bodyX + bodyW - 2), y2: round2(bodyY + bodyH - 1.5), kind: "accent" });
    lines.push({ x1: round2(bodyX + 5), y1: round2(bodyY + bodyH * 0.45), x2: round2(bodyX + bodyW - 5), y2: round2(bodyY + bodyH * 0.45), kind: "detail" });
  } else if (kind === "AV_BOOTH") {
    rects.push({ x: bodyX, y: bodyY, width: bodyW, height: bodyH, rx: 2, kind: "body" });
    const monW = round2(Math.max(6, bodyW * 0.26));
    const monH = round2(Math.max(5, bodyH * 0.34));
    const monY = round2(bodyY + bodyH * 0.24);
    rects.push({ x: round2(bodyX + bodyW * 0.16), y: monY, width: monW, height: monH, rx: 1, kind: "detail" });
    rects.push({ x: round2(bodyX + bodyW * 0.58), y: monY, width: monW, height: monH, rx: 1, kind: "detail" });
    lines.push({ x1: round2(bodyX + bodyW * 0.2), y1: round2(bodyY + bodyH * 0.76), x2: round2(bodyX + bodyW * 0.8), y2: round2(bodyY + bodyH * 0.76), kind: "accent" });
  } else if (kind === "CAMERA_SPOT") {
    const r = round2(clamp(Math.min(bodyW, bodyH) * 0.34, 6, 11));
    const cy = round2(THUMB_CENTER_Y + 3);
    ellipses.push({ cx: THUMB_CENTER_X, cy, rx: r, ry: r, kind: "body" });
    ellipses.push({ cx: THUMB_CENTER_X, cy, rx: round2(r * 0.38), ry: round2(r * 0.38), kind: "detail" });
    paths.push({
      d: `M ${round2(THUMB_CENTER_X - r * 0.9)} ${round2(cy - r - 1)} L ${THUMB_CENTER_X} ${round2(cy - r - 8)} L ${round2(THUMB_CENTER_X + r * 0.9)} ${round2(cy - r - 1)}`,
      kind: "dashed",
    });
  } else {
    rects.push({ x: bodyX, y: bodyY, width: bodyW, height: bodyH, rx: 2, kind: "body" });
  }

  const seatR = round2(clamp(SEAT_GLYPH_RADIUS * scale, 1.6, 3.0));
  const seats: ThumbSeat[] = slots.map((slot) => ({
    cx: toSvgX(slot.x),
    cy: toSvgY(slot.z),
    r: seatR,
  }));

  return { rects, ellipses, lines, paths, seats };
}

/**
 * 为本地保存的“我的常用”自定义配方推导近似席位点位，使常用卡片与目录卡片保持同款俯视渲染。
 */
export function buildCustomPresetSlots(custom: Pick<CustomObjectPreset, "kind" | "width" | "depth" | "seatsA" | "seatsB">): PresetSlot[] {
  const total = Math.max(0, Math.round(custom.seatsA) + Math.round(custom.seatsB));
  if (total === 0) return [];

  const slots: PresetSlot[] = [];
  const w = Math.max(0.4, custom.width);
  const d = Math.max(0.4, custom.depth);

  if (custom.kind === "ROUND_TABLE") {
    const r = Math.max(w, d) / 2 + 0.32;
    for (let i = 0; i < total; i += 1) {
      const angle = (Math.PI * 2 * i) / total - Math.PI / 2;
      slots.push({ slot: `S${i + 1}`, code: `${i + 1}`, x: Math.cos(angle) * r, z: Math.sin(angle) * r });
    }
    return slots;
  }

  if (custom.kind === "THEATER") {
    const cols = Math.max(1, Math.min(total, Math.round(Math.sqrt(total * (w / d)))));
    const rows = Math.max(1, Math.ceil(total / cols));
    let idx = 0;
    for (let r = 0; r < rows && idx < total; r += 1) {
      for (let c = 0; c < cols && idx < total; c += 1) {
        const x = cols === 1 ? 0 : -w * 0.38 + (w * 0.76 * c) / (cols - 1);
        const z = rows === 1 ? 0 : -d * 0.35 + (d * 0.7 * r) / (rows - 1);
        slots.push({ slot: `S${idx + 1}`, code: `${idx + 1}`, x, z });
        idx += 1;
      }
    }
    return slots;
  }

  const pushSide = (count: number, z: number) => {
    for (let i = 0; i < count; i += 1) {
      const x = count === 1 ? 0 : -w * 0.4 + (w * 0.8 * i) / (count - 1);
      slots.push({ slot: `S${slots.length + 1}`, code: `${slots.length + 1}`, x, z });
    }
  };
  if (custom.seatsA > 0) pushSide(Math.round(custom.seatsA), -d / 2 - 0.3);
  if (custom.seatsB > 0) pushSide(Math.round(custom.seatsB), d / 2 + 0.3);
  return slots;
}

/**
 * 直接从 ObjectPreset 构建缩略图，供模板循环复用。
 */
export function thumbnailForPreset(preset: Pick<ObjectPreset, "kind" | "width" | "depth" | "slots">): PresetThumbnailGeometry {
  return buildPresetThumbnail(preset.kind, preset.width, preset.depth, preset.slots);
}

/**
 * 直接从 CustomObjectPreset 构建缩略图。
 */
export function thumbnailForCustomPreset(custom: CustomObjectPreset): PresetThumbnailGeometry {
  return buildPresetThumbnail(custom.kind, custom.width, custom.depth, buildCustomPresetSlots(custom));
}
