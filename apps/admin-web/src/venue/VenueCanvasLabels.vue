<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { compactObjectName, DISPLAY_POLICY, shortLabel, visibleLabelKeys, type CanvasDisplay, type LabelBox } from '../venue-display';
import type { VenueEntity } from './venue-draft-api';
import { SEAT_GLYPH_RADIUS } from './venue-footprint';
import type { VenueFeature } from './venue-features';

/**
 * 标签键只关联既有物品、席位或空间身份；不作为新领域身份写回服务。
 */
type LabelEntity = Pick<VenueEntity, 'entityId' | 'name' | 'width' | 'x' | 'z' | 'rotationY'> & {
  anchors: readonly Pick<VenueEntity['anchors'][number], 'seatId' | 'code' | 'x' | 'z'>[];
};
type DisplayLabel = { key: string; kind: 'name' | 'seat'; text: string; title: string; x: number; z: number;
  entity?: LabelEntity; featureId?: string };

/**
 * 标签是已确认或冻结候选几何的只读投影；视口尺寸、选择与显示偏好都不是业务修订。
 * 手势进行中保留上次避让结果，结束后再执行一次真实文字包围盒测量。
 */
const props = defineProps<{
  entities: readonly LabelEntity[]; display: CanvasDisplay; pixelsPerWorld: number;
  selectedId?: string; selectedIds?: readonly string[]; hoveredId?: string;
  features?: readonly VenueFeature[]; selectedFeatureId?: string;
  viewKey: string; active: boolean; busy: boolean;
}>();
/**
 * 所有文本在SVG根坐标绘制，席位反转物品旋转后仍保持水平可读。
 */
const labels = computed<DisplayLabel[]>(() => [...props.entities.flatMap<DisplayLabel>(entity => [
  { key: `${entity.entityId}:name`, kind: 'name' as const, text: shortLabel(compactObjectName(entity.name)),
    title: entity.name, x: entity.x, z: entity.z, entity },
  ...entity.anchors.map(seat => ({ key: `${entity.entityId}:seat:${seat.seatId}`, kind: 'seat' as const,
    text: seat.code, title: seat.code,
    x: entity.x + Math.cos(entity.rotationY) * seat.x + Math.sin(entity.rotationY) * seat.z,
    z: entity.z - Math.sin(entity.rotationY) * seat.x + Math.cos(entity.rotationY) * seat.z, entity })),
]), ...(props.features ?? []).map(feature => ({ key: `${feature.featureId}:name`, kind: 'name' as const,
  text: shortLabel(feature.name), title: feature.name, x: feature.x, z: feature.z, featureId: feature.featureId }))]);
/**
 * 字号从实际屏幕比例反算，保持与原型相同的11 CSS像素下限。
 */
const fontSize = computed(() => DISPLAY_POLICY.fontPx / Math.max(.001, props.pixelsPerWorld));
/**
 * 根节点只承载装饰文本，不拦截指针或提供额外焦点入口。
 */
const root = ref<SVGGElement>();
/**
 * 可见键一次替换，避免逐文本写入触发多轮Vue更新。
 */
const visible = shallowRef<ReadonlySet<string>>(new Set());
/**
 * 同一帧最多测量一次；卸载后取消以免访问已销毁的SVG。
 */
let pendingFrame = 0;

/**
 * 按文字真实屏幕包围盒复用原型避让规则。
 * 优先主选、悬停、多选，再普通物品；隐藏模式与屏外文字不占预算。
 */
function layout() {
  pendingFrame = 0;
  if (!root.value || !props.active || props.busy) return;
  /*
   * 容器边界限制标签不溢出画布；CTM包含视口缩放和平移。
   */
  const svg = root.value.ownerSVGElement, matrix = root.value.getScreenCTM();
  if (!svg || !matrix) return;
  /*
   * 按稳定标签键关联当前确认物品，避免将DOM顺序用作业务身份。
   */
  const records = new Map(labels.value.map(label => [label.key, label]));
  /*
   * 仅收集本轮可见候选；字体测量使用SVG真实bbox，不按字符数猜宽度。
   */
  const boxes: LabelBox[] = [];
  for (const text of Array.from(root.value.querySelectorAll<SVGTextElement>('text[data-label-key]'))) {
    /*
     * 模式与缩放阈值先剔除，再读取布局，降低小比例场景的测量工作。
     */
    const label = records.get(text.dataset.labelKey!);
    if (!label) continue;
    const mode = label.kind === 'seat' ? props.display.seats : props.display.names;
    const preferred = !!label.entity && (label.entity.entityId === props.selectedId || label.entity.entityId === props.hoveredId);
    if (mode === 'hidden' || (mode === 'auto' && label.entity && !preferred && label.entity.width * props.pixelsPerWorld <
      (label.kind === 'seat' ? DISPLAY_POLICY.seatMinWidthPx : DISPLAY_POLICY.nameMinWidthPx))) continue;
    /*
     * 标签不旋转，屏幕坐标由CTM投影其真实bbox的两个对角点。
     */
    const box = text.getBBox();
    /*
     * 自动模式仅在完整席号能放进椅圈时显示。给白色描边留出 3 CSS px。
     * 全显模式保留完整文字供压力对照，业务席位与标签身份保持原值。
     */
    if (label.kind === 'seat' && mode === 'auto' &&
      Math.hypot(box.width, box.height) + 3 / props.pixelsPerWorld > 2 * SEAT_GLYPH_RADIUS) continue;
    const left = new DOMPoint(box.x, box.y).matrixTransform(matrix);
    const right = new DOMPoint(box.x + box.width, box.y + box.height).matrixTransform(matrix);
    boxes.push({ key: label.key, x: left.x, y: left.y, width: right.x - left.x, height: right.y - left.y,
      priority: label.entity ? label.entity.entityId === props.selectedId ? 0 : label.entity.entityId === props.hoveredId ? 1
        : props.selectedIds?.includes(label.entity.entityId) ? 2 : 4 : label.featureId === props.selectedFeatureId ? 0 : 3,
      full: mode === 'full' });
  }
  /*
   * 避让仅改变装饰文本可见键，不移除物品、不影响席位及空间检查事实。
   */
  const area = svg.getBoundingClientRect();
  visible.value = visibleLabelKeys(boxes, { x: area.x + 2, y: area.y + 2,
    width: Math.max(0, area.width - 4), height: Math.max(0, area.height - 4) }, DISPLAY_POLICY.automaticLabelLimit, true);
}

/**
 * 等待Vue应用文本/字号后合并到下一帧；手势结束的busy变化会补算。
 */
async function schedule() {
  await nextTick();
  if (root.value && !pendingFrame && props.active && !props.busy) pendingFrame = requestAnimationFrame(layout);
}
watch(() => [props.entities, props.display, props.pixelsPerWorld, props.viewKey, props.selectedId,
  props.selectedIds, props.hoveredId, props.features, props.selectedFeatureId, props.active, props.busy], schedule, { deep: true, flush: 'post' });
onMounted(schedule);
onBeforeUnmount(() => cancelAnimationFrame(pendingFrame));
</script>

<template>
  <g ref="root" class="canvas-labels" aria-hidden="true" :font-size="fontSize" :data-visible-labels="visible.size">
    <text v-for="label in labels" :key="label.key" :x="label.x" :y="label.z" :data-label-key="label.key" :data-label-kind="label.kind"
      :data-label-visible="visible.has(label.key)" :style="{ visibility: visible.has(label.key) ? 'visible' : 'hidden' }"
      text-anchor="middle" dominant-baseline="central" vector-effect="non-scaling-stroke"><title>{{ label.title }}</title>{{ label.text }}</text>
  </g>
</template>

<style scoped lang="less">
.canvas-labels { pointer-events:none; fill:#17233d; }
text { paint-order:stroke; stroke:#fff; stroke-width:3px; }
</style>
