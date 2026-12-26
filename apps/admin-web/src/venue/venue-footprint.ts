import { entityBounds, yawRadToClockwiseDeg } from "@itagan/venue-engine/geometry";
import type { ObjectPose, PresetSlot, VenueRoom } from "./venue-draft-api";

const EPSILON = 1e-9;

/**
 * 2D 席位圆圈的渲染半径，席号用同一尺寸判断文字是否放得下。
 */
export const SEAT_GLYPH_RADIUS = .21;

export type RoomPoint = { x: number; z: number };
export type RoomBounds = { minX: number; maxX: number; minZ: number; maxZ: number };

/**
 * 手柄外伸及命中半径使用屏幕像素。画布标注与手柄字形共享投影，
 * 缩放或旋转时仍给整个命中区留出空间。
 */
export function rotationHandleGeometry(pose: Pick<ObjectPose, "x" | "z" | "rotationY">, depth: number, pixelsPerWorld: number) {
  const scale = Number.isFinite(pixelsPerWorld) && pixelsPerWorld > 0 ? pixelsPerWorld : 1;
  const edge = -depth / 2;
  const tip = edge - 24 / scale;
  const sin = Math.sin(pose.rotationY), cos = Math.cos(pose.rotationY);
  return {
    edgeX: pose.x + sin * edge, edgeZ: pose.z + cos * edge,
    x: pose.x + sin * tip, z: pose.z + cos * tip,
    hitRadius: 12 / scale, knobRadius: 8 / scale,
  };
}

/** Rotated body plus each seat's conservative 0.5 m square; body bounds delegate to SDK entityBounds. */
export function footprintBounds(body: { width: number; depth: number },
  seats: readonly Pick<PresetSlot, "x" | "z">[], x: number, z: number, yaw: number): RoomBounds {
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const ac = Math.abs(cos), as = Math.abs(sin);
  const bodyBox = entityBounds({ x, z, width: body.width, depth: body.depth, rotation: yawRadToClockwiseDeg(yaw) });
  const bounds = { minX: bodyBox.minX, maxX: bodyBox.maxX, minZ: bodyBox.minZ, maxZ: bodyBox.maxZ };
  const half = (ac + as) * 0.25;
  for (const seat of seats) {
    const sx = x + cos * seat.x + sin * seat.z, sz = z - sin * seat.x + cos * seat.z;
    bounds.minX = Math.min(bounds.minX, sx - half);
    bounds.maxX = Math.max(bounds.maxX, sx + half);
    bounds.minZ = Math.min(bounds.minZ, sz - half);
    bounds.maxZ = Math.max(bounds.maxZ, sz + half);
  }
  return bounds;
}

export function selectionBounds(from: RoomPoint, to: RoomPoint): RoomBounds {
  return { minX: Math.min(from.x, to.x), maxX: Math.max(from.x, to.x),
    minZ: Math.min(from.z, to.z), maxZ: Math.max(from.z, to.z) };
}

export function withinSelection(shape: RoomBounds, frame: RoomBounds, crossing: boolean) {
  return crossing
    ? shape.maxX >= frame.minX && shape.minX <= frame.maxX && shape.maxZ >= frame.minZ && shape.minZ <= frame.maxZ
    : shape.minX >= frame.minX && shape.maxX <= frame.maxX && shape.minZ >= frame.minZ && shape.maxZ <= frame.maxZ;
}

/** Immediate feedback for the same conservative body and seat checks used by Java. */
export function fitsVenueRoom(room: Pick<VenueRoom, "width" | "depth" | "height">, body: { width: number; depth: number; height: number },
  seats: readonly PresetSlot[], x: number, z: number, yaw: number) {
  if (![x, z, yaw].every(Number.isFinite) || Math.max(body.height, seats.length ? 0.9 : 0) > room.height) return false;
  const b = footprintBounds(body, seats, x, z, yaw);
  return b.minX >= -EPSILON && b.maxX <= room.width + EPSILON && b.minZ >= -EPSILON && b.maxZ <= room.depth + EPSILON;
}

export function angleLabel(radians: number) {
  return Math.round(radians * (180 / Math.PI) * 1_000_000) / 1_000_000;
}

/** 界面展示与输入框回显用的坐标/角度格式化，去除 IEEE-754 浮点尾差。 */
export function formatCoord(value: number, digits = 3) {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function formatAngleDisplay(radians: number) {
  if (!Number.isFinite(radians)) return radians;
  return Math.round(radians * (180 / Math.PI) * 10) / 10;
}

export function samePose(a: ObjectPose, b: ObjectPose) {
  return a.name === b.name && a.x === b.x && a.z === b.z && a.rotationY === b.rotationY;
}

export function stepYaw(radians: number, deltaDegrees: number) {
  const angle = angleLabel(radians) + deltaDegrees;
  return (((angle + 180) % 360 + 360) % 360 - 180) * Math.PI / 180;
}

/**
 * 固定朝向下，先在原点计算完整占地，再反推可放置的中心范围。
 * 席位可能只在桌子一侧，不能用总宽度的一半估算两侧留量。
 * 只修正越界轴，向房间内取整到毫米，避免显示的数值复制后再次越界。
 * 不检查其它物品与通道，返回值仅供填写表单，仍须预览。
 */
export function suggestInsideRoom(room: Pick<VenueRoom, "width" | "depth" | "height">,
  body: {width:number; depth:number; height:number}, seats: readonly PresetSlot[], pose:ObjectPose) {
  if (![pose.x,pose.z,pose.rotationY].every(Number.isFinite) || Math.abs(pose.rotationY) > Math.PI) return;
  const b = footprintBounds(body,seats,0,0,pose.rotationY);
  const changes:Partial<RoomPoint> = {};
  const limits:string[] = [];
  for (const axis of ["x","z"] as const) {
    const min = axis === "x" ? -b.minX : -b.minZ;
    const max = axis === "x" ? room.width - b.maxX : room.depth - b.maxZ;
    if (pose[axis] >= min - EPSILON && pose[axis] <= max + EPSILON) continue;
    const lower = Math.ceil((min - EPSILON) * 1000) / 1000;
    const upper = Math.floor((max + EPSILON) * 1000) / 1000;
    if (lower > upper) return;
    changes[axis] = pose[axis] < min ? lower : upper;
    limits.push(axis.toUpperCase() + " " + lower + "～" + upper);
  }
  const next = {...pose,...changes};
  if (!limits.length || !fitsVenueRoom(room,body,seats,next.x,next.z,next.rotationY)) return;
  return {changes, range:limits.join("、") + " 米"};
}
