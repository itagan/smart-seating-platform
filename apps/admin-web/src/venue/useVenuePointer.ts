import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from "vue";
import type { ObjectPose, VenueEntity } from "./venue-draft-api";
import { footprintBounds, selectionBounds, withinSelection, type RoomBounds, type RoomPoint } from "./venue-footprint";

import { pickVenueEntity } from './venue-picking';

export type GestureBase = Readonly<{ draftId: string; revision: number }>;
type PointerStart = GestureBase & { pointerId: number; screenX: number; screenY: number; start: RoomPoint };
type PointerSession = PointerStart & ({ kind: "frame" } | { kind: "move"; hit: string; entities: readonly VenueEntity[] });
type Ghost = { entity: VenueEntity; pose: ObjectPose };

/** Single pointer ownership; preview overlays never change the draft or its selection before release. */
export function useVenuePointer(svg: Ref<SVGSVGElement | undefined>, options: {
  draftId: () => string | undefined;
  revision: () => number | undefined;
  selectable: () => boolean;
  editable: () => boolean;
  entities: () => readonly VenueEntity[];
  selection: () => readonly string[];
  select: (id?: string, toggle?: boolean) => void;
  selectMany: (ids: readonly string[]) => void;
  fits: (item: Ghost) => boolean;
  reject: (message: string) => void;
  commit: (id: string, revision: number, pose: ObjectPose) => void;
  commitBatch: (base: GestureBase, ids: readonly string[], dx: number, dz: number) => void;
}) {
  let session: PointerSession | undefined;
  const drag = shallowRef<{ ghosts: readonly Ghost[]; issue: string }>();
  const frame = shallowRef<{ bounds: RoomBounds; crossing: boolean }>();

  /** Invert letterboxing and zoom along with the SVG's world transform. */
  function world(event: MouseEvent): RoomPoint | undefined {
    const matrix = svg.value?.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (Number.isFinite(point.x) && Number.isFinite(point.y)) return { x: point.x, z: point.y };
  }

  function cancel() {
    const owner = session;
    session = undefined;
    drag.value = frame.value = undefined;
    if (owner && svg.value?.hasPointerCapture(owner.pointerId)) svg.value.releasePointerCapture(owner.pointerId);
  }

  function crossing(event: PointerEvent) { return event.ctrlKey || event.metaKey; }
  function moved(owner: PointerStart, event: PointerEvent) {
    return Math.hypot(event.clientX - owner.screenX, event.clientY - owner.screenY) >= 4;
  }

  /**
   * 按确认轮廓选择稳定身份；只读点选无需草稿，写手势必须冻结真实草稿与修订。
   */
  function down(event: PointerEvent) {
    if (session || event.button !== 0 || !event.isPrimary || !options.selectable()) return;
    /*
     * 同次按下冻结世界落点与真实SVG投影，用于像素容差换算。
     */
    const start = world(event), matrix = svg.value?.getScreenCTM();
    /*
     * 所有指针从同一确认集合选最近轮廓；不能让DOM层叠顺序或预览幽灵抢走稳定身份。
     */
    const id = start && matrix ? pickVenueEntity(options.entities(), start, Math.hypot(matrix.a, matrix.b), options.selection()[0]) : undefined;
    const entity = options.entities().find(item => item.entityId === id);
    // 固定评审没有可写草稿上下文，但稳定物品仍可点选以观察/定位。
    // 只读点选不持有手势、不发命令；写入手势仍在下方要求真实draftId和revision。
    if (entity && !options.editable()) { options.select(entity.entityId, crossing(event)); return; }
    const draftId = options.draftId(), revision = options.revision();
    if (!start || !draftId || revision === undefined || !svg.value) return;
    const base = { draftId, revision, pointerId: event.pointerId, screenX: event.clientX, screenY: event.clientY, start };
    if (entity) {
      if (crossing(event)) { options.select(entity.entityId, true); return; }
      const selected = options.selection();
      const keepGroup = selected.includes(entity.entityId);
      if (!keepGroup) options.select(entity.entityId);
      const entities = keepGroup ? options.entities().filter(item => selected.includes(item.entityId)) : [entity];
      session = { ...base, kind: "move", hit: entity.entityId, entities };
    } else {
      session = { ...base, kind: "frame" };
    }
    svg.value.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function translation(owner: Extract<PointerSession, { kind: "move" }>, point: RoomPoint, constrain: boolean) {
    const round = (value: number) => Math.round(value * 1000) / 1000;
    let dx = point.x - owner.start.x, dz = point.z - owner.start.z;
    if (constrain) {
      if (Math.abs(dx) >= Math.abs(dz)) dz = 0;
      else dx = 0;
    }
    dx = round(dx); dz = round(dz);
    const ghosts = owner.entities.map(entity => ({
      entity, pose: { name: entity.name, x: entity.x + dx, z: entity.z + dz, rotationY: entity.rotationY },
    }));
    const locked = owner.entities.find(entity => entity.locked);
    const outside = locked ? undefined : ghosts.find(item => !options.fits(item));
    return { dx, dz, ghosts, issue: locked ? `物品已锁定：${locked.name}` : outside ? `物品或座位超出房间：${outside.entity.name}` : "" };
  }

  function move(event: PointerEvent) {
    if (!session || session.pointerId !== event.pointerId) return;
    const point = moved(session, event) ? world(event) : undefined;
    if (session.kind === "frame") {
      frame.value = point ? { bounds: selectionBounds(session.start, point), crossing: crossing(event) } : undefined;
    } else {
      drag.value = point ? translation(session, point, event.shiftKey) : undefined;
    }
  }

  function end(event: PointerEvent) {
    const owner = session;
    if (!owner || owner.pointerId !== event.pointerId) return;
    // Sample the actual release position, even when no pointermove preceded it.
    const point = moved(owner, event) ? world(event) : undefined;
    cancel();
    if (options.draftId() !== owner.draftId || options.revision() !== owner.revision || !options.selectable()) return;
    if (owner.kind === "frame") {
      if (!point) { options.select(); return; }
      const bounds = selectionBounds(owner.start, point);
      options.selectMany(options.entities().filter(entity => withinSelection(
        footprintBounds(entity, entity.anchors, entity.x, entity.z, entity.rotationY), bounds, crossing(event)))
        .map(entity => entity.entityId));
    } else if (!point) {
      options.select(owner.hit);
    } else if (options.editable()) {
      const result = translation(owner, point, event.shiftKey);
      if (result.issue) { options.reject(result.issue); return; }
      if (!result.dx && !result.dz) return;
      if (result.ghosts.length === 1) options.commit(owner.hit, owner.revision, result.ghosts[0].pose);
      else options.commitBatch(owner, owner.entities.map(entity => entity.entityId), result.dx, result.dz);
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

  watch([options.draftId, options.revision, options.editable, options.selectable], cancel, { flush: "sync" });
  watch(options.selection, ids => {
    if (session?.kind !== "move") return;
    const frozen = session.entities;
    if (ids.length !== frozen.length || frozen.some(item => !ids.includes(item.entityId))) cancel();
  }, { flush: "sync" });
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
  // 只暴露拥有权查询供键盘互斥；其他输入源不可接管或改写指针会话。
  return { drag, frame, world, down, move, end, interrupt, active: () => session !== undefined };
}
