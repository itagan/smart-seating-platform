import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue';
import type { PlacementInput } from './venue-draft-api';
import type { GestureBase } from './useVenuePointer';
import type { AlignmentGuideLine, PointSnapResult } from './venue-guides';

/**
 * 放置手势只拥有指针与投影，不保存确认文档或预分配业务身份。
 * 按下时冻结上下文和屏幕矩阵，后续任何失效都使迟到松手失去提交权。
 */
type PlacementPress = GestureBase & {
  pointerId: number; x: number; y: number; context: string; projection: readonly number[]; moved: boolean;
};

/**
 * 画布放置的唯一指针出口。悬停不改表单，单击只转交一次命令意图；
 * 数值表单继续使用宿主已有的预览/确认流程，不与悬停双向同步。
 */
export function useVenuePlacementPointer(svg: Ref<SVGSVGElement | undefined>, stage: Ref<HTMLElement | undefined>, options: {
  enabled: () => boolean;
  source: () => PlacementInput | undefined;
  draftId: () => string | undefined;
  revision: () => number | undefined;
  inside: (x: number, z: number) => boolean;
  snapPoint?: (source: PlacementInput, rawX: number, rawZ: number) => PointSnapResult;
  fits: (input: PlacementInput) => boolean;
  place: (base: GestureBase, x: number, z: number) => void;
  reject: (message: string) => void;
}) {
  /**
   * 只有当前画布内的指针影像，离开或保护状态改变立即清除。
   */
  const hover = shallowRef<{ input: PlacementInput; valid: boolean; guides: readonly AlignmentGuideLine[] }>();
  /**
   * 只允许一个主指针持有创建权；移动一旦达到4 CSS px就不能退回单击。
   */
  let press: PlacementPress | undefined;

  /**
   * 稳定预设/固定模板来源与草稿修订决定此次意图，表单坐标不是身份。
   */
  function context() {
    const source = options.source();
    return JSON.stringify([options.draftId(), options.revision(), source?.preset.templateVersionId,
      source?.template?.templateId, source?.template?.version, source?.rotationY ?? 0]);
  }

  /**
   * 同时记录CTM与窗口/DPR，覆盖resize事件尚未派发但布局已改变的间隙。
   */
  function projection() {
    const matrix = svg.value?.getScreenCTM();
    return matrix ? [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f,
      window.innerWidth, window.innerHeight, window.devicePixelRatio] : [];
  }

  /**
   * 反算当前真实投影，保留毫米精度；letterbox外不提供有效落点。
   */
  function input(event: PointerEvent) {
    const source = options.source(), matrix = svg.value?.getScreenCTM();
    if (!options.enabled() || !source || !matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const rawX = Math.round(point.x * 1000) / 1000, rawZ = Math.round(point.y * 1000) / 1000;
    if (![rawX, rawZ].every(Number.isFinite) || !options.inside(rawX, rawZ)) return;
    const snapped = options.snapPoint ? options.snapPoint(source, rawX, rawZ) : undefined;
    const x = snapped ? snapped.x : rawX;
    const z = snapped ? snapped.z : rawZ;
    return { next: { ...source, x, z }, guides: snapped?.guides ?? [] };
  }

  /**
   * 先销毁所有权再释放捕获，lostpointercapture重入也不能再次提交。
   */
  function cancel() {
    const owner = press;
    press = undefined; hover.value = undefined;
    if (owner && svg.value?.hasPointerCapture(owner.pointerId)) svg.value.releasePointerCapture(owner.pointerId);
  }

  /**
   * 普通悬停只投影；非所有者指针和按着其他按钮的移动不更新影像。
   */
  function move(event: PointerEvent) {
    if (!options.enabled() || !event.isPrimary || (press && press.pointerId !== event.pointerId)) return false;
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 4) press.moved = true;
    if (!press && event.buttons !== 0) { hover.value = undefined; return true; }
    const computed = input(event);
    hover.value = computed ? { input: computed.next, valid: options.fits(computed.next), guides: computed.guides } : undefined;
    return true;
  }

  /**
   * 起点必须来自本SVG的主左键按下，不能将侧栏拖入后的松手解释为创建。
   */
  function down(event: PointerEvent) {
    if (!options.enabled() || press || !event.isPrimary || event.button !== 0 || event.buttons !== 1) return false;
    const draftId = options.draftId(), revision = options.revision(), computed = input(event);
    if (!draftId || revision === undefined || !computed || !svg.value) return false;
    stage.value?.focus({ preventScroll: true });
    press = { draftId, revision, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      context: context(), projection: projection(), moved: false };
    hover.value = { input: computed.next, valid: options.fits(computed.next), guides: computed.guides };
    svg.value.setPointerCapture(event.pointerId);
    event.preventDefault();
    return true;
  }

  /**
   * 松手重新采样并检查完整占地；中途移动、上下文或投影变化一律零提交。
   * 有效单击先释放所有权再通知宿主，浏览器随后产生的click不承载放置行为。
   */
  function end(event: PointerEvent) {
    const owner = press;
    if (!owner || owner.pointerId !== event.pointerId) return false;
    /*
     * 第一步：用松手位置重新反算，不信任最后一次move；投影必须仍等于按下快照。
     */
    const computed = input(event), currentProjection = projection();
    const valid = event.isPrimary && event.button === 0 && event.buttons === 0 && !owner.moved
      && Math.hypot(event.clientX - owner.x, event.clientY - owner.y) < 4
      && owner.context === context() && owner.projection.length === 9
      && owner.projection.every((value, index) => value === currentProjection[index]);
    /*
     * 第二步：先撤销所有权再释放捕获；后续lostpointercapture及click均没有创建权。
     */
    cancel();
    if (!valid || !computed) return true;
    /*
     * 第三步：完整物品/席位占地通过后才转交宿主；服务端继续核验真实修订与权限。
     */
    if (!options.fits(computed.next)) { options.reject('物品或座位超出房间，请调整放置位置。'); return true; }
    options.place({ draftId: owner.draftId, revision: owner.revision }, computed.next.x, computed.next.z);
    return true;
  }

  /**
   * 指针取消只影响所有者；其他指针的取消不能吞掉当前手势。
   */
  function interrupt(event: PointerEvent) { if (press?.pointerId === event.pointerId) cancel(); }

  /**
   * 离开画布隐藏影像，不把旧悬停点留在新位置或下一次保存之后。
   */
  function leave() { cancel(); }

  /**
   * Esc/历史意图取消临时手势，继续冒泡给宿主处理放置模式或专注模式。
   */
  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase()))) cancel();
  }

  /**
   * 进入数值表单或其他界面后，旧画布按下不再有权在稍后松手时创建。
   */
  function focusChanged() { if (!stage.value?.contains(document.activeElement)) cancel(); }
  watch(context, cancel, { flush: 'sync' });
  watch(options.enabled, enabled => { if (!enabled) cancel(); }, { flush: 'sync' });
  onMounted(() => {
    window.addEventListener('blur', cancel); window.addEventListener('resize', cancel);
    window.addEventListener('keydown', keydown, true);
    document.addEventListener('visibilitychange', cancel); document.addEventListener('focusin', focusChanged, true);
  });
  onBeforeUnmount(() => {
    cancel(); window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel);
    window.removeEventListener('keydown', keydown, true);
    document.removeEventListener('visibilitychange', cancel); document.removeEventListener('focusin', focusChanged, true);
  });
  return { hover, down, move, end, interrupt, cancel, leave };
}
