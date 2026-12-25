import { constrainDrag, editorCommand } from "@itagan/venue-engine/interaction";
import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from "vue";
import type { ObjectPose, VenueEntity } from "./venue-draft-api";
import { footprintBounds, selectionBounds, withinSelection, type RoomBounds, type RoomPoint } from "./venue-footprint";

import { pickVenueEntity } from './venue-picking';
import type { EntitySpatialGrid } from './venue-spatial-index';
import { normalizeAngle, pointerRotation } from "@itagan/venue-engine/geometry";
import type { AlignmentGuideLine, DragSnapResult } from './venue-guides';

/**
 * copy只在指针按下时冻结；拖动中松开Alt不会把复制变成移动。
 * 键盘微调不传该标记，继续使用既有移动命令。
 */
export type GestureBase = Readonly<{ draftId: string; revision: number; copy?: boolean }>;
type PointerStart = GestureBase & { pointerId: number; screenX: number; screenY: number; start: RoomPoint };
/**
 * 手势种类互斥；旋转额外冻结实际投影，其他分支保持既有框选/位移语义。
 */
type PointerSession = PointerStart & ({ kind: "frame" } | { kind: "move"; copy: boolean; projection: readonly number[]; hit: string; entities: readonly VenueEntity[] }
  | { kind: "rotate"; entity: VenueEntity; projection: readonly number[] });
type Ghost = { entity: VenueEntity; pose: ObjectPose };

/**
 * 单一指针所有权覆盖框选、移动及旋转；临时投影不写入确认草稿。
 * 旋转复用同一取消/修订边界，一次有效松手只转交一次既有变换命令。
 */
export function useVenuePointer(svg: Ref<SVGSVGElement | undefined>, options: {
  draftId: () => string | undefined;
  revision: () => number | undefined;
  selectable: () => boolean;
  editable: () => boolean;
  entities: () => readonly VenueEntity[];
  pickGrid?: () => EntitySpatialGrid;
  selection: () => readonly string[];
  select: (id?: string, toggle?: boolean) => void;
  selectMany: (ids: readonly string[]) => void;
  fits: (item: Ghost) => boolean;
  snap?: (moving: readonly VenueEntity[], rawDx: number, rawDz: number) => DragSnapResult;
  reject: (message: string) => void;
  commit: (id: string, revision: number, pose: ObjectPose) => void;
  commitBatch: (base: GestureBase, ids: readonly string[], dx: number, dz: number) => void;
}) {
  let session: PointerSession | undefined;
  /**
   * 临时几何只用于画布；kind区别旋转说明，不进入请求或确认文档。
   */
  const drag = shallowRef<{
    ghosts: readonly Ghost[];
    issue: string;
    kind?: 'move' | 'copy' | 'rotate';
    guides?: readonly AlignmentGuideLine[];
  }>();
  const frame = shallowRef<{ bounds: RoomBounds; crossing: boolean }>();

  /** Invert letterboxing and zoom along with the SVG's world transform. */
  function world(event: MouseEvent): RoomPoint | undefined {
    const matrix = svg.value?.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (Number.isFinite(point.x) && Number.isFinite(point.y)) return { x: point.x, z: point.y };
  }

  /**
   * 点选和右键均按确认轮廓命中，使用同一屏幕像素容差和稳定 ID。
   */
  function pick(point: RoomPoint, matrix: DOMMatrix) {
    return pickVenueEntity(
      options.entities(),
      point,
      Math.hypot(matrix.a, matrix.b),
      options.selection()[0],
      options.pickGrid?.(),
    );
  }
  function objectAt(event: MouseEvent) {
    const point = world(event), matrix = svg.value?.getScreenCTM();
    return point && matrix ? pick(point, matrix) : undefined;
  }

  /**
   * 先清除所有权再释放捕获，避免lostpointercapture重入以及晚到松手再次提交。
   */
  function cancel() {
    const owner = session;
    session = undefined;
    drag.value = frame.value = undefined;
    if (owner && svg.value?.hasPointerCapture(owner.pointerId)) svg.value.releasePointerCapture(owner.pointerId);
  }

  function crossing(event: PointerEvent) { return event.ctrlKey || event.metaKey; }
  function toggleSelect(event: PointerEvent) { return event.shiftKey || event.ctrlKey || event.metaKey; }
  function moved(owner: PointerStart, event: PointerEvent) {
    return Math.hypot(event.clientX - owner.screenX, event.clientY - owner.screenY) >= 4;
  }

  /**
   * 按确认轮廓选择稳定身份；只读点选无需草稿，写手势必须冻结真实草稿与修订。
   * 手柄可显式传入当前单选身份，但仍核对可见集合、锁定、权限与选择，不能伪造引用。
   */
  function down(event: PointerEvent, rotateId?: string) {
    if (session || event.button !== 0 || !event.isPrimary || !options.selectable()) return;
    /*
     * 同次按下冻结世界落点与真实SVG投影，用于像素容差换算。
     */
    const start = world(event), matrix = svg.value?.getScreenCTM();
    /*
     * 所有指针从同一确认集合选最近轮廓；不能让DOM层叠顺序或预览幽灵抢走稳定身份。
     */
    const id = rotateId ?? (start && matrix ? pick(start, matrix) : undefined);
    const entity = options.entities().find(item => item.entityId === id);
    // 固定评审没有可写草稿上下文，但稳定物品仍可点选以观察/定位。
    // 只读点选不持有手势、不发命令；写入手势仍在下方要求真实draftId和revision。
    if (entity && !options.editable()) { options.select(entity.entityId, toggleSelect(event)); return; }
    const draftId = options.draftId(), revision = options.revision();
    if (!start || !draftId || revision === undefined || !svg.value) return;
    const base = { draftId, revision, pointerId: event.pointerId, screenX: event.clientX, screenY: event.clientY, start };
    if (rotateId) {
      /*
       * 手柄只属于当前单选且可编辑的确认物品，不据渲染对象或下标创建业务身份。
       */
      const ids = options.selection();
      if (!options.editable() || !entity || entity.locked || ids.length !== 1 || ids[0] !== rotateId) return;
      session = { ...base, kind: 'rotate', entity, projection: screenProjection() };
    } else if (entity) {
      if (toggleSelect(event)) { options.select(entity.entityId, true); return; }
      const selected = options.selection();
      const keepGroup = selected.includes(entity.entityId);
      if (!keepGroup) options.select(entity.entityId);
      const entities = keepGroup ? options.entities().filter(item => selected.includes(item.entityId)) : [entity];
      session = { ...base, kind: "move", copy: event.altKey, projection: screenProjection(), hit: entity.entityId, entities };
    } else {
      session = { ...base, kind: "frame" };
    }
    svg.value.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  /**
   * 冻结实际投影及窗口尺寸；即使resize事件晚于松手到达，也不能用旧矩阵提交旋转。
   */
  function screenProjection() {
    /*
     * CTM包含缩放、平移与letterbox，窗口/DPR覆盖浏览器布局刚变化的过渡时刻。
     */
    const matrix = svg.value?.getScreenCTM();
    return matrix ? [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f, innerWidth, innerHeight, devicePixelRatio] : [];
  }

  /**
   * 从冻结中心与起始角度求旋转投影；临近中心没有稳定方向，拒绝该次采样。
   * 完整占地含既有席位，角度变化不生成席位或锚点身份。
   */
  function rotation(owner: Extract<PointerSession, { kind: 'rotate' }>, point: RoomPoint, snap: boolean) {
    /*
     * 实际CSS像素比例使中心保护不随缩放改变；正常手柄距离中心至少24px。
     */
    const matrix = svg.value?.getScreenCTM();
    const nearCenter = !matrix || Math.hypot(point.x - owner.entity.x, point.z - owner.entity.z) * Math.hypot(matrix.a, matrix.b) < 4;
    /*
     * 保留中心/名称与业务引用，只替换朝向；近中心时展示原朝向并阻止提交。
     */
    const pose: ObjectPose = { name: owner.entity.name, x: owner.entity.x, z: owner.entity.z,
      rotationY: nearCenter ? owner.entity.rotationY : pointerRotation(owner.entity, owner.start, point, snap) };
    const ghost = { entity: owner.entity, pose };
    return { ghosts: [ghost], kind: 'rotate' as const,
      issue: nearCenter ? '指针过于靠近旋转中心，请移至手柄外圈。'
        : owner.entity.locked ? `物品已锁定：${owner.entity.name}`
          : !options.fits(ghost) ? `物品或座位超出房间：${owner.entity.name}` : '' };
  }

  function translation(owner: Extract<PointerSession, { kind: "move" }>, point: RoomPoint, constrain: boolean) {
    const round = (value: number) => Math.round(value * 1000) / 1000;
    /**
     * 与 PixiJS 共享主轴规则。吸附只作用在允许移动的轴上，
     * 防止另一方向的参考线把物品拉离原来的行或列。
     */
    const delta = constrainDrag(point.x - owner.start.x, point.z - owner.start.z, constrain);
    let dx = round(delta.x), dz = round(delta.y);
    const locked = owner.entities.find(entity => entity.locked);
    const snapped = !locked && options.snap ? options.snap(owner.entities, dx, dz) : undefined;
    if (snapped) {
      if (delta.axis !== 'y') dx = snapped.dx;
      if (delta.axis !== 'x') dz = snapped.dz;
    }
    const ghosts = owner.entities.map(entity => ({
      entity, pose: { name: entity.name, x: round(entity.x + dx), z: round(entity.z + dz), rotationY: entity.rotationY },
    }));
    const outside = locked ? undefined : ghosts.find(item => !options.fits(item));
    return {
      dx,
      dz,
      ghosts,
      guides: snapped?.guides.filter(guide => !delta.axis || guide.axis === (delta.axis === 'x' ? 'x' : 'z')) ?? [],
      issue: locked ? `物品已锁定：${locked.name}` : outside ? `物品或座位超出房间：${outside.entity.name}` : "",
    };
  }

  /**
   * 仅所有者指针更新对应预览分支，不修改确认物品或分配新的席位身份。
   */
  function move(event: PointerEvent) {
    if (!session || session.pointerId !== event.pointerId) return;
    const point = moved(session, event) ? world(event) : undefined;
    if (session.kind === "frame") {
      frame.value = point ? { bounds: selectionBounds(session.start, point), crossing: crossing(event) } : undefined;
    } else if (session.kind === 'rotate') {
      drag.value = point ? rotation(session, point, event.shiftKey) : undefined;
    } else {
      drag.value = point ? { ...translation(session, point, event.shiftKey), kind: session.copy ? "copy" : "move" } : undefined;
    }
  }

  /**
   * 松手重新采样并先取消所有权，再按分支复核上下文；失败时不发任何业务意图。
   */
  function end(event: PointerEvent) {
    const owner = session;
    if (!owner || owner.pointerId !== event.pointerId) return;
    /*
     * 即使没有最后一次pointermove，也以真实松手位置为准，避免保存滞后的预览。
     */
    const point = moved(owner, event) ? world(event) : undefined;
    cancel();
    if (options.draftId() !== owner.draftId || options.revision() !== owner.revision || !options.selectable()) return;
    if (owner.kind === "frame") {
      if (!point) { options.select(); return; }
      const bounds = selectionBounds(owner.start, point);
      options.selectMany(options.entities().filter(entity => withinSelection(
        footprintBounds(entity, entity.anchors, entity.x, entity.z, entity.rotationY), bounds, crossing(event)))
        .map(entity => entity.entityId));
    } else if (owner.kind === 'rotate') {
      /*
       * 松手重新采样最终指针与Shift状态，并核对仍为同一单选；空手势不产生撤销项。
       */
      const ids = options.selection();
      if (!point || !options.editable() || ids.length !== 1 || ids[0] !== owner.entity.entityId) return;
      /*
       * 不能仅依赖异步resize监听：松手时同步复核全部投影字段，失败则整次取消。
       */
      const currentProjection = screenProjection();
      if (currentProjection.length !== owner.projection.length || currentProjection.some((value, index) =>
        Math.abs(value - owner.projection[index]!) > 1e-5)) return;
      const result = rotation(owner, point, event.shiftKey);
      if (result.issue) { options.reject(result.issue); return; }
      if (Math.abs(normalizeAngle(result.ghosts[0]!.pose.rotationY - owner.entity.rotationY)) < 1e-9) return;
      options.commit(owner.entity.entityId, owner.revision, result.ghosts[0]!.pose);
    } else if (!point) {
      options.select(owner.hit);
    } else if (options.editable()) {
      /*
       * 复制不能在窗口/矩阵变化与异步resize取消之间的空隙提交旧落点。
       * 松手同步核对冻结投影，取消时不产生副本或新的业务身份。
       */
      if (owner.copy) {
        const current = screenProjection();
        if (current.length !== owner.projection.length || current.some((value, index) =>
          Math.abs(value - owner.projection[index]!) > 1e-5)) return;
      }
      const result = translation(owner, point, event.shiftKey);
      if (result.issue) { options.reject(result.issue); return; }
      if (!result.dx && !result.dz) return;
      if (!owner.copy && result.ghosts.length === 1) options.commit(owner.hit, owner.revision, result.ghosts[0].pose);
      else options.commitBatch(owner, owner.entities.map(entity => entity.entityId), result.dx, result.dz);
    }
  }

  function interrupt(event: PointerEvent) {
    if (session?.pointerId === event.pointerId) cancel();
  }

  function keydown(event: KeyboardEvent) {
    const command = editorCommand(event);
    if (!session || (command !== "cancel" && command !== "undo" && command !== "redo")) return;
    cancel();
    event.preventDefault();
    event.stopPropagation();
  }

  watch([options.draftId, options.revision, options.editable, options.selectable], cancel, { flush: "sync" });
  watch(options.selection, ids => {
    if (session?.kind === 'rotate') {
      if (ids.length !== 1 || ids[0] !== session.entity.entityId) cancel();
      return;
    }
    if (session?.kind !== "move") return;
    const frozen = session.entities;
    if (ids.length !== frozen.length || frozen.some(item => !ids.includes(item.entityId))) cancel();
  }, { flush: "sync" });
  /**
   * 旋转按下前父层已聚焦画布；其后任何键盘焦点迁移都取消所有权，晚到松手不保存。
   */
  function focusChanged() { if (session?.kind === 'rotate') cancel(); }
  onMounted(() => {
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("resize", cancel);
    document.addEventListener("visibilitychange", cancel);
    document.addEventListener('focusin', focusChanged, true);
  });
  onBeforeUnmount(() => {
    cancel();
    window.removeEventListener("keydown", keydown, true);
    window.removeEventListener("blur", cancel);
    window.removeEventListener("resize", cancel);
    document.removeEventListener("visibilitychange", cancel);
    document.removeEventListener('focusin', focusChanged, true);
  });
  // 只暴露拥有权查询供键盘互斥；其他输入源不可接管或改写指针会话。
  return { drag, frame, world, objectAt, down, move, end, interrupt, cancel, active: () => session !== undefined };
}
