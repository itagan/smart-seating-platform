<script setup lang="ts">
import { computed, ref } from 'vue';
import { IconFocusCentered, IconMap2, IconMinimize } from '@tabler/icons-vue';
import { createMinimapProjection } from '@itagan/venue-engine/geometry';

/**
 * 大型会场 2D 鸟瞰小地图（Minimap Navigator）。
 * 纯观察与视口导航组件：仅渲染确认/预览中的房间、分区与物品缩略轮廓，不写入草稿或业务修订。
 * 单击或拖拽小地图视口框时发出世界坐标，由宿主平移 2D 视口中心到对应位置。
 */
const props = defineProps<{
  roomWidth: number;
  roomDepth: number;
  viewport: { x: number; z: number; width: number; depth: number };
  entities: readonly { entityId: string; kind: string; x: number; z: number; width: number; depth: number }[];
  features?: readonly { featureId: string; kind: string; name: string; x: number; z: number; width: number; depth: number }[];
  selectedIds?: readonly string[];
  open: boolean;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  toggle: [open: boolean];
  navigate: [x: number, z: number];
  fit: [];
}>();

const mapSvg = ref<SVGSVGElement>();
let dragging = false;

const selectedSet = computed(() => new Set(props.selectedIds ?? []));

/** 按房间长宽比计算缩略画布投影（复用 SDK createMinimapProjection），不超过 148 × 88 px。 */
const projection = computed(() =>
  createMinimapProjection(
    { x: 0, z: 0, width: Math.max(1, props.roomWidth), depth: Math.max(1, props.roomDepth) },
    148,
    88,
    68,
    46,
  ),
);
const mapSize = computed(() => ({
  width: Math.round(projection.value.width),
  height: Math.round(projection.value.height),
}));

/** 将指针在缩略 SVG 上的屏幕坐标换算为会场世界坐标（米）。 */
function pointToWorld(event: PointerEvent): { x: number; z: number } | undefined {
  const rect = mapSvg.value?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return undefined;
  const mapX = Math.max(0, Math.min(projection.value.width, ((event.clientX - rect.left) / rect.width) * projection.value.width));
  const mapY = Math.max(0, Math.min(projection.value.height, ((event.clientY - rect.top) / rect.height) * projection.value.height));
  return projection.value.toWorld(mapX, mapY);
}

function onPointerDown(event: PointerEvent) {
  if (props.disabled || event.button !== 0 || !mapSvg.value) return;
  dragging = true;
  mapSvg.value.setPointerCapture(event.pointerId);
  const pt = pointToWorld(event);
  if (pt) emit('navigate', pt.x, pt.z);
}

function onPointerMove(event: PointerEvent) {
  if (!dragging || props.disabled) return;
  const pt = pointToWorld(event);
  if (pt) emit('navigate', pt.x, pt.z);
}

function onPointerUp(event: PointerEvent) {
  if (!dragging) return;
  dragging = false;
  if (mapSvg.value?.hasPointerCapture(event.pointerId)) {
    mapSvg.value.releasePointerCapture(event.pointerId);
  }
}
</script>

<template>
  <div class="venue-minimap" :class="{ collapsed: !open }" aria-label="会场鸟瞰小地图">
    <button v-if="!open" type="button" class="minimap-pill" :disabled="disabled"
            aria-label="展开鸟瞰小地图" title="展开会场鸟瞰导航图" @click="emit('toggle', true)">
      <IconMap2 :size="14" aria-hidden="true" />
      <span>鸟瞰</span>
    </button>
    <div v-else class="minimap-card">
      <header class="minimap-head">
        <span>鸟瞰 · {{ Number(roomWidth.toFixed(1)) }}×{{ Number(roomDepth.toFixed(1)) }}m</span>
        <div class="minimap-actions">
          <button type="button" class="minimap-icon-btn" :disabled="disabled"
                  aria-label="小地图重置全场" title="适应全场" @click="emit('fit')">
            <IconFocusCentered :size="13" aria-hidden="true" />
          </button>
          <button type="button" class="minimap-icon-btn" :disabled="disabled"
                  aria-label="收起鸟瞰小地图" title="收起小地图" @click="emit('toggle', false)">
            <IconMinimize :size="13" aria-hidden="true" />
          </button>
        </div>
      </header>
      <svg ref="mapSvg" class="minimap-svg"
           :style="{ width: `${mapSize.width}px`, height: `${mapSize.height}px` }"
           :viewBox="`0 0 ${roomWidth} ${roomDepth}`" preserveAspectRatio="none"
           role="application" aria-label="点击或拖动可快速平移主画布视口"
           @pointerdown.stop="onPointerDown" @pointermove.stop="onPointerMove"
           @pointerup.stop="onPointerUp" @pointercancel.stop="onPointerUp">
        <rect x="0" y="0" :width="roomWidth" :height="roomDepth" fill="#ffffff" stroke="#b9c8df"
              stroke-width="1.2" vector-effect="non-scaling-stroke" />
        <rect v-for="f in features ?? []" :key="f.featureId"
              :x="f.x - f.width / 2" :y="f.z - f.depth / 2" :width="f.width" :height="f.depth"
              :fill="f.kind === 'ZONE' ? 'rgba(23, 105, 237, 0.09)' : f.kind === 'STAGE' ? 'rgba(99, 102, 241, 0.16)' : 'rgba(200, 50, 66, 0.12)'"
              :stroke="f.kind === 'ZONE' ? '#9cbcf2' : 'none'" stroke-width=".8" vector-effect="non-scaling-stroke"
              pointer-events="none" />
        <rect v-for="e in entities" :key="e.entityId"
              :x="e.x - Math.max(0.6, e.width) / 2" :y="e.z - Math.max(0.6, e.depth) / 2"
              :width="Math.max(0.6, e.width)" :height="Math.max(0.6, e.depth)"
              :fill="selectedSet.has(e.entityId) ? '#1769ed' : (e.kind === 'STAGE' || e.kind === 'SCREEN' || e.kind === 'PODIUM' || e.kind === 'AV_BOOTH' || e.kind === 'CAMERA_SPOT' || e.kind === 'RECEPTION_DESK') ? '#6366f1' : '#9fb1c8'"
              shape-rendering="optimizeSpeed" pointer-events="none" />
        <rect class="minimap-view" :x="viewport.x" :y="viewport.z"
              :width="Math.max(0.5, viewport.width)" :height="Math.max(0.5, viewport.depth)"
              vector-effect="non-scaling-stroke" pointer-events="none" />
      </svg>
    </div>
  </div>
</template>

<style scoped>
.venue-minimap { position:absolute; z-index:7; right:12px; bottom:12px; pointer-events:auto; }
.venue-minimap.with-bottom-tools { bottom:62px; }
.minimap-pill {
  display:inline-flex; align-items:center; gap:5px;
  height:30px; padding:0 10px;
  border:1px solid #dce5f2; border-radius:10px;
  background:rgba(255,255,255,0.92); backdrop-filter:blur(8px);
  box-shadow:0 4px 14px rgba(15, 23, 42, 0.08);
  color:#415372; font-size:11px; font-weight:500; cursor:pointer;
}
.minimap-pill:hover:not(:disabled) { border-color:#9ebff0; color:var(--blue, #1769ed); background:#f4f8ff; }
.minimap-card {
  display:grid; gap:3px; padding:4px 5px;
  border:1px solid #dce5f2; border-radius:10px;
  background:rgba(255,255,255,0.94); backdrop-filter:blur(10px);
  box-shadow:0 6px 18px rgba(15, 23, 42, 0.11);
}
.minimap-head { display:flex; align-items:center; justify-content:space-between; gap:6px; height:18px; padding:0 2px; font-size:10px; line-height:1; color:#52617b; }
.minimap-actions { display:flex; align-items:center; gap:2px; }
.minimap-icon-btn {
  display:grid; place-items:center; width:18px; height:18px; padding:0;
  border:0; border-radius:4px; background:transparent; color:#52617b; cursor:pointer;
}
.minimap-icon-btn:hover:not(:disabled) { background:#edf3ff; color:var(--blue, #1769ed); }
.minimap-svg { display:block; cursor:crosshair; border-radius:6px; touch-action:none; }
.minimap-view { fill:rgba(23, 105, 237, 0.12); stroke:#1769ed; stroke-width:1.5; }
</style>
