/** Session clipboard memory only. Snapshots never touch a scene; paste produces a command for the preview-confirm pipeline. */
import type { RoomEntity, RoomObject, RoomState } from "./room-core";
import type { ObjectCommand } from "./room-objects";
import type { Point } from "./venue-editing";

/** One copied object: source identity plus a deep snapshot of its entity. */
export type ClipboardEntry = { sourceId: string; entity: RoomEntity };
export type VenueClipboard = readonly ClipboardEntry[];

/** Snapshot the selected, unlocked objects. Locked or entity-less objects are skipped. */
export function copySelection(
  objects: readonly RoomObject[],
  selectedIds: readonly string[],
): VenueClipboard {
  const wanted = new Set(selectedIds);
  return objects
    .filter((o) => wanted.has(o.entityId) && o.entity && !o.entity.locked)
    .map((o) => ({ sourceId: o.entityId, entity: structuredClone(o.entity!) }));
}

/** Centroid of snapshot positions; null when the clipboard is empty. */
export function clipboardCentroid(clipboard: VenueClipboard): Point | null {
  if (!clipboard.length) return null;
  const x =
    clipboard.reduce((sum, e) => sum + e.entity.x, 0) / clipboard.length;
  const z =
    clipboard.reduce((sum, e) => sum + e.entity.z, 0) / clipboard.length;
  return { x, z };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Build a paste command: fresh identities, re-anchored seat identities and a
 * "副本" name, preserving each snapshot's relative arrangement. With an anchor
 * the selection centroid lands on it; without, paste offsets +0.5m to avoid
 * silently stacking on the source. Identity and bounds stay with previewObject.
 */
export function pasteCommand(
  state: Pick<RoomState, "revision">,
  clipboard: VenueClipboard,
  anchor: Point | null,
  newId: () => string,
): Extract<ObjectCommand, { type: "PasteObjects" }> {
  if (!clipboard.length) throw Error("剪贴板为空");
  const center = clipboardCentroid(clipboard)!;
  const dx = anchor ? round(anchor.x - center.x) : 0.5;
  const dz = anchor ? round(anchor.z - center.z) : 0.5;
  return {
    type: "PasteObjects",
    baseRevision: state.revision,
    items: clipboard.map((entry) => {
      const id = newId();
      const entity: RoomEntity = {
        ...structuredClone(entry.entity),
        name: `${entry.entity.name.slice(0, 70)} 副本`,
        x: round(entry.entity.x + dx),
        z: round(entry.entity.z + dz),
        locked: false,
        seats: entry.entity.seats.map((s) => ({
          ...s,
          seatId: `${id}:${s.anchorId}`,
          locked: false,
        })),
      };
      return { sourceId: entry.sourceId, newId: id, entity };
    }),
  };
}
