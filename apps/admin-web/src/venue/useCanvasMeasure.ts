import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';
import { pointDistance, type MeasureState } from '../venue-measure';
import type { RoomPoint } from './venue-footprint';

/** 纯视图取点；不触发草稿命令，几何修订变化后清除，撤销也不复活旧标注。 */
export function useCanvasMeasure(context: () => string, enabled: () => boolean, revision: () => number | undefined) {
  const active = shallowRef(false), first = shallowRef<RoomPoint>();
  const result = shallowRef<MeasureState>();
  const hint = computed(() => active.value ? first.value ? '请选择第二点 · Esc 取消' : '请选择第一点 · Esc 取消' : '');
  function cancel() { active.value = false; first.value = undefined; }
  function toggle() { if (!enabled()) return; if (active.value) cancel(); else { active.value = true; first.value = undefined; } }
  function point(value: RoomPoint) {
    const base = revision();
    if (!active.value || !enabled() || base === undefined) return;
    if (!first.value) { first.value = value; return; }
    result.value = { revision: base, points: [first.value, value], distance: pointDistance(first.value, value) };
    cancel();
  }
  const hidden = () => { if (document.hidden) cancel(); };
  watch(context, () => { cancel(); result.value = undefined; });
  watch(enabled, value => { if (!value) cancel(); });
  onMounted(() => { window.addEventListener('blur', cancel); document.addEventListener('visibilitychange', hidden); });
  onBeforeUnmount(() => { window.removeEventListener('blur', cancel); document.removeEventListener('visibilitychange', hidden); });
  return { active, first, result, hint, toggle, point, cancel, clear: () => { cancel(); result.value = undefined; } };
}
