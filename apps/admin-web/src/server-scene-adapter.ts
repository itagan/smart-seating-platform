import type { Seat } from "./domain";
import { worldAnchors, type Document } from "./server-scene-core";
/** View-only mapping: 100 pixels/m. Never send this projection to the API.
 * Existing renderers use clockwise degrees, opposite world Y rotation. */
export function projectedSeats(d: Document): Seat[] {
  return worldAnchors(d).map((a, i) => ({
    id: a.seatId,
    code: `金样-${i + 1}`,
    zone: "合成房间",
    table: "合成圆桌",
    entityId: d.entity.entityId,
    tableRotation: (-d.entity.rotationY * 180) / Math.PI,
    x: a.x * 100,
    y: a.z * 100,
    kind: "圆桌",
    disabled: false,
    reserved: false,
    origin: { x: d.entity.x * 100, y: d.entity.z * 100 },
  }));
}
