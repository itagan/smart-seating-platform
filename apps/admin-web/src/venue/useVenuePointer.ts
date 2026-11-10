import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from "vue";
import type { ObjectPose, VenueEntity } from "./venue-draft-api";

type RoomPoint = { x: number; z: number };
type PointerSession = {
  pointerId: number; entity: VenueEntity; revision: number;
  screenX: number; screenY: number; start: RoomPoint;
};

/** Only a single primary pointer can own a gesture. The canvas ghost is never a scene mutation. */
export function useVenuePointer(svg: Ref<SVGSVGElement | undefined>, options: {
  revision: () => number | undefined;
  selectable: () => boolean;
  editable: () => boolean;
  findEntity: (id: string) => VenueEntity | undefined;
  select: (id?: string, toggle?: boolean) => void;
  commit: (id: string, revision: number, pose: ObjectPose) => void;
}) {
  let session: PointerSession | undefined;
  const ghost = shallowRef<{ entity: VenueEntity; pose: ObjectPose }>();

  // Invert letterboxing and zoom along with the SVG's world transform.
  function world(event: MouseEvent): RoomPoint | undefined {
    const matrix = svg.value?.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (Number.isFinite(point.x) && Number.isFinite(point.y)) return { x: point.x, z: point.y };
  }

  function cancel() {
    const owner = session;
    session = undefined;
    ghost.value = undefined;
    if (owner && svg.value?.hasPointerCapture(owner.pointerId)) svg.value.releasePointerCapture(owner.pointerId);
  }

  function down(event: PointerEvent) {
    if (session || event.button !== 0 || !event.isPrimary || !options.selectable()) return;
    const id = event.target instanceof Element
      ? event.target.closest("[data-venue-entity]")?.getAttribute("data-venue-entity") ?? undefined
      : undefined;
    const toggle = event.shiftKey || event.metaKey || event.ctrlKey;
    options.select(id, toggle);
    if (toggle) return;
    const entity = id && options.findEntity(id);
    const revision = options.revision();
    const start = world(event);
    if (!options.editable() || !entity || entity.locked || revision === undefined || !start || !svg.value) return;
    session = { pointerId: event.pointerId, entity, revision, screenX: event.clientX, screenY: event.clientY, start };
    svg.value.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function poseAt(owner: PointerSession, event: PointerEvent): ObjectPose | undefined {
    if (Math.hypot(event.clientX - owner.screenX, event.clientY - owner.screenY) < 4) return;
    const current = world(event);
    if (!current) return;
    const { x, z, name, rotationY } = owner.entity;
    const round = (value: number) => Math.round(value * 1000) / 1000;
    return { name, x: round(x + current.x - owner.start.x), z: round(z + current.z - owner.start.z), rotationY };
  }

  function move(event: PointerEvent) {
    if (!session || session.pointerId !== event.pointerId) return;
    const pose = poseAt(session, event);
    ghost.value = pose ? { entity: session.entity, pose } : undefined;
  }

  function end(event: PointerEvent) {
    const owner = session;
    if (!owner || owner.pointerId !== event.pointerId) return;
    // Sample the release coordinates, even when there was no final pointermove.
    const pose = poseAt(owner, event);
    cancel();
    if (pose && options.editable() && options.revision() === owner.revision) {
      options.commit(owner.entity.entityId, owner.revision, pose);
    }
  }

  function interrupt(event: PointerEvent) {
    if (session?.pointerId === event.pointerId) cancel();
  }

  function keydown(event: KeyboardEvent) {
    const history = (event.metaKey || event.ctrlKey) && !event.altKey && ["z", "y"].includes(event.key.toLowerCase());
    if (!session || (event.key !== "Escape" && !history)) return;
    cancel();
    event.preventDefault();
    event.stopPropagation();
  }

  watch([options.revision, options.editable, options.selectable], cancel, { flush: "sync" });
  onMounted(() => {
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("resize", cancel);
    document.addEventListener("visibilitychange", cancel);
  });
  onBeforeUnmount(() => {
    cancel();
    window.removeEventListener("keydown", keydown, true);
    window.removeEventListener("blur", cancel);
    window.removeEventListener("resize", cancel);
    document.removeEventListener("visibilitychange", cancel);
  });
  return { ghost, world, down, move, end, interrupt };
}
