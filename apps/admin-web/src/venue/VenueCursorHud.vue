<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';

/**
 * 2D 画布实时光标坐标 HUD（只读）：
 * 独立持有坐标状态与 rAF 节流，直接监听画布 SVG 指针事件，
 * 避免 60–120Hz 指针移动触发 VenueRoomCanvas 全量重渲染。
 */
const props = defineProps<{
  svg?: SVGSVGElement;
  roomWidth: number;
  roomDepth: number;
  enabled: boolean;
  withBottomTools?: boolean;
  aboveViewportTools?: boolean;
}>();

const coords = ref<{ x: number; z: number }>();
let pendingFrame = 0;
let lastClient: { x: number; y: number } | undefined;

function flushCoords() {
  pendingFrame = 0;
  if (!props.enabled || !props.svg || !lastClient) {
    coords.value = undefined;
    return;
  }
  const matrix = props.svg.getScreenCTM();
  if (!matrix) return;
  const point = new DOMPoint(lastClient.x, lastClient.y).matrixTransform(matrix.inverse());
  if (![point.x, point.y].every(Number.isFinite) || point.x < 0 || point.y < 0 ||
      point.x > props.roomWidth || point.y > props.roomDepth) {
    coords.value = undefined;
    return;
  }
  coords.value = { x: point.x, z: point.y };
}

function onPointerMove(event: PointerEvent) {
  if (!props.enabled) return;
  lastClient = { x: event.clientX, y: event.clientY };
  if (!pendingFrame) pendingFrame = requestAnimationFrame(flushCoords);
}

function clearCoords() {
  lastClient = undefined;
  if (pendingFrame) {
    cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
  }
  coords.value = undefined;
}

watch(() => props.svg, (next, prev) => {
  if (prev) {
    prev.removeEventListener('pointermove', onPointerMove, { capture: true });
    prev.removeEventListener('pointerleave', clearCoords);
  }
  if (next) {
    next.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    next.addEventListener('pointerleave', clearCoords);
  }
}, { immediate: true });

watch(() => [props.enabled, props.roomWidth, props.roomDepth], ([enabled]) => {
  if (!enabled) clearCoords();
});

onBeforeUnmount(() => {
  if (props.svg) {
    props.svg.removeEventListener('pointermove', onPointerMove, { capture: true });
    props.svg.removeEventListener('pointerleave', clearCoords);
  }
  clearCoords();
});
</script>

<template>
  <div v-if="enabled && coords"
       class="cursor-coords" :class="{ 'with-bottom-tools': withBottomTools, 'above-viewport-tools': aboveViewportTools }"
       data-cursor-coords aria-hidden="true">
    X {{ coords.x.toFixed(1) }} · Z {{ coords.z.toFixed(1) }} 米
  </div>
</template>

<style scoped>
.cursor-coords {
  position: absolute;
  z-index: 6;
  bottom: 12px;
  left: 12px;
  padding: 3px 8px;
  border: 1px solid #d4e2f6;
  border-radius: 8px;
  background: rgba(247, 251, 255, 0.92);
  backdrop-filter: blur(8px);
  color: #415372;
  font-size: 11px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.06);
}
.cursor-coords.with-bottom-tools {
  bottom: 58px;
}
.cursor-coords.above-viewport-tools {
  bottom: 88px;
}
</style>
