import type { ObjectPose, PresetSlot, VenueRoom } from "./venue-draft-api";

const EPSILON = 1e-9;

/** Immediate feedback for the same conservative body and seat checks used by Java. */
export function fitsVenueRoom(room: VenueRoom, body: { width: number; depth: number; height: number },
  seats: readonly PresetSlot[], x: number, z: number, yaw: number) {
  if (![x, z, yaw].every(Number.isFinite) || Math.max(body.height, seats.length ? 0.9 : 0) > room.height) return false;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const ac = Math.abs(cos);
  const as = Math.abs(sin);
  const fits = (cx: number, cz: number, hx: number, hz: number) =>
    cx - hx >= -EPSILON && cx + hx <= room.width + EPSILON && cz - hz >= -EPSILON && cz + hz <= room.depth + EPSILON;
  const half = (ac + as) * 0.25;
  return fits(x, z, (ac * body.width + as * body.depth) / 2, (as * body.width + ac * body.depth) / 2) &&
    seats.every(seat => fits(x + cos * seat.x + sin * seat.z, z - sin * seat.x + cos * seat.z, half, half));
}

export function angleLabel(radians: number) {
  return Math.round(radians * (180 / Math.PI) * 1_000_000) / 1_000_000;
}

export function samePose(a: ObjectPose, b: ObjectPose) {
  return a.name === b.name && a.x === b.x && a.z === b.z && a.rotationY === b.rotationY;
}

export function stepYaw(radians: number, deltaDegrees: number) {
  const angle = angleLabel(radians) + deltaDegrees;
  return (((angle + 180) % 360 + 360) % 360 - 180) * Math.PI / 180;
}
