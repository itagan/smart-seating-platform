import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue';
import { panViewport, zoomViewport, focusViewport, fitCandidateViewport, type Point, type Viewport } from '../venue-viewport';
import type { RoomBounds } from './venue-footprint';

type PanSession = { pointerId: number; view: Viewport; from: Point; inverse: DOMMatrix };

/**
 * 只管理当前2D观察视口。平移与缩放不触碰确认几何、选择、候选或业务撤销栈。
 * 平移冻结按下时的矩阵，避免viewBox随指针变化后再次反算产生漂移；取消恢复手势前视口。
 * room/draft上下文重置，2D/3D往返仅取消正在进行的手势，保留已完成的观察位置。
 */
export function useVenueViewport(svg: Ref<SVGSVGElement | undefined>, stage: Ref<HTMLElement | undefined>, options: {
  fit: () => Viewport; context: () => string; enabled: () => boolean;
  blocked: () => boolean; beforeChange: () => void; selectedBounds: () => RoomBounds | undefined;
  maxZoom?: () => number;
}) {
  const view = shallowRef<Viewport>(options.fit());
  const panTool = ref(false), space = ref(false), panning = ref(false);
  let session: PanSession | undefined;
  let suppressClick = false;
  const panMode = computed(() => panTool.value || space.value || panning.value);
  const zoomLimit = computed(() => Math.max(8, options.maxZoom?.() ?? 8));
  const maxZoomPercent = computed(() => Math.round(zoomLimit.value * 100));
  const zoom = computed(() => options.fit().width / view.value.width * 100);
  const viewBox = computed(() => `${view.value.x} ${view.value.z} ${view.value.width} ${view.value.depth}`);
  function focus() { stage.value?.focus({ preventScroll: true }); }
  function cancel() {
    const owner = session; session = undefined; panning.value = false; space.value = false;
    if (owner) {
      view.value = owner.view;
      if (svg.value?.hasPointerCapture(owner.pointerId)) svg.value.releasePointerCapture(owner.pointerId);
    }
  }
  function change(next: Viewport) { options.beforeChange(); view.value = next; }
  function zoomBy(factor: number, anchor?: Point) {
    if (!options.enabled() || options.blocked() || session) return;
    const current = view.value;
    change(zoomViewport(current, options.fit(), anchor ?? {
      x: current.x + current.width / 2, z: current.z + current.depth / 2,
    }, factor, zoomLimit.value));
  }
  function fit() { if (!options.enabled() || options.blocked()) return; cancel(); change(options.fit()); focus(); }
  /**
   * 候选和普通选择分别取景。候选扣除底部浮层并保留确认按钮焦点，
   * 普通定位沿用全场宽深比例且把焦点归还画布。
   */
  function fitCandidate(bounds: RoomBounds, overlayTop: number) {
    if (!options.enabled() || options.blocked()) return false;
    const rect = svg.value?.getBoundingClientRect();
    const next = rect && fitCandidateViewport(options.fit(), bounds, rect, overlayTop, zoomLimit.value);
    if (!next) return false;
    cancel();
    change(next);
    return true;
  }
  /**
   * 按给定确认范围定位，允许分区筛选在保留对象选择的情况下共享视口定位。
   */
  function locateBounds(bounds?: RoomBounds, size?: {width:number; height:number}) {
    if (!bounds || !options.enabled() || options.blocked()) return;
    cancel();
    change(focusViewport(options.fit(), bounds, 0, zoomLimit.value, size));
    focus();
  }
  /**
   * 保持当前缩放比例，将观察视口中心直接平移到指定世界坐标。
   * 供大场鸟瞰小地图点击/拖拽快速跳转使用，不改写任何业务状态。
   */
  function panTo(x: number, z: number) {
    if (!options.enabled() || options.blocked() || !Number.isFinite(x) || !Number.isFinite(z)) return;
    cancel();
    change({ ...view.value, x: x - view.value.width / 2, z: z - view.value.depth / 2 });
  }
  function locate() { locateBounds(options.selectedBounds()); }
  /**
   * 会议预览退出时还原预览前的相机。2D 在 3D 观察期间仍挂载，
   * 可先恢复其观察位置，下一次返回 2D 时直接使用。
   */
  function restoreViewport(previous: Viewport) { cancel(); change(previous); }
  function togglePan() {
    if (!options.enabled() || options.blocked()) return;
    cancel(); options.beforeChange(); panTool.value = !panTool.value; focus();
  }
  function wheel(event: WheelEvent) {
    // 浏览器原生Ctrl/⌘缩放仍交给浏览器；普通滚轮只在SVG中接管。
    if (!options.enabled() || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const matrix = svg.value?.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    zoomBy(Math.exp(-Math.max(-200, Math.min(200, event.deltaY)) * .002), { x: point.x, z: point.y });
  }
  function down(event: PointerEvent) {
    suppressClick = false;
    if (!options.enabled() || options.blocked() || session || !event.isPrimary ||
        !(event.button === 1 || (event.button === 0 && (panTool.value || space.value)))) return false;
    const matrix = svg.value?.getScreenCTM();
    if (!matrix || !svg.value) return false;
    options.beforeChange(); focus();
    const inverse = matrix.inverse(), from = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse);
    session = { pointerId: event.pointerId, view: { ...view.value }, from: { x: from.x, z: from.y }, inverse };
    panning.value = true; suppressClick = true;
    svg.value.setPointerCapture(event.pointerId); event.preventDefault(); event.stopPropagation();
    return true;
  }
  function move(event: PointerEvent) {
    const owner = session;
    if (!owner || owner.pointerId !== event.pointerId) return false;
    const to = new DOMPoint(event.clientX, event.clientY).matrixTransform(owner.inverse);
    view.value = panViewport(owner.view, owner.from, { x: to.x, z: to.y });
    event.preventDefault(); return true;
  }
  function end(event: PointerEvent) {
    const owner = session;
    if (!owner || owner.pointerId !== event.pointerId) return false;
    move(event); session = undefined; panning.value = false;
    if (svg.value?.hasPointerCapture(owner.pointerId)) svg.value.releasePointerCapture(owner.pointerId);
    return true;
  }
  function interrupt(event: PointerEvent) { if (session?.pointerId === event.pointerId) cancel(); }
  function consumeClick(event: MouseEvent) {
    if (!suppressClick && !panMode.value) return;
    suppressClick = false; event.preventDefault(); event.stopPropagation();
  }
  function keydown(event: KeyboardEvent) {
    // 已隐藏的2D或画布外的弹窗不消费Esc/撤销；平移工具不能抢走对话框关闭键。
    if (!options.enabled() || !(event.target instanceof Node) || !stage.value?.contains(event.target)) return;
    const history = (event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase());
    if ((session || space.value || panTool.value) && (event.key === 'Escape' || (session && history))) {
      cancel(); panTool.value = false; event.preventDefault(); event.stopPropagation(); return;
    }
    /*
     * 手柄空格步进后焦点回到画布；长按重复既不重新进入平移，也不触发页面翻页。
     */
    if (event.code === 'Space' && event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey &&
        document.activeElement === stage.value) { event.preventDefault(); return; }
    if (event.code !== 'Space' || event.ctrlKey || event.metaKey || event.altKey || event.repeat ||
        document.activeElement !== stage.value || !options.enabled() || options.blocked()) return;
    options.beforeChange(); space.value = true; event.preventDefault();
  }
  function keyup(event: KeyboardEvent) { if (event.code === 'Space') space.value = false; }
  function focusChanged() {
    if (document.activeElement !== stage.value) space.value = false;
    if (session && !stage.value?.contains(document.activeElement)) cancel();
  }
  watch(options.context, () => { cancel(); panTool.value = false; view.value = options.fit(); }, { flush: 'sync' });
  watch(options.enabled, enabled => { if (!enabled) cancel(); }, { flush: 'sync' });
  onMounted(() => {
    window.addEventListener('keydown', keydown, true); window.addEventListener('keyup', keyup, true);
    window.addEventListener('blur', cancel); window.addEventListener('resize', cancel);
    document.addEventListener('visibilitychange', cancel); document.addEventListener('focusin', focusChanged, true);
  });
  onBeforeUnmount(() => {
    cancel(); window.removeEventListener('keydown', keydown, true); window.removeEventListener('keyup', keyup, true);
    window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel);
    document.removeEventListener('visibilitychange', cancel); document.removeEventListener('focusin', focusChanged, true);
  });
  return { view, viewBox, zoom, zoomLimit, maxZoomPercent, panTool, panMode, panning, zoomBy, fit, locate, locateBounds, panTo, fitCandidate, restoreViewport, togglePan, wheel,
    down, move, end, interrupt, cancel, consumeClick, focus };
}
