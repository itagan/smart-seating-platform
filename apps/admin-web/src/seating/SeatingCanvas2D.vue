<script setup lang="ts">
import { computed, ref } from 'vue';
import { seatStatusLabel } from './seat-lookup';
import VenueRoomCanvas from '../venue/VenueRoomCanvas.vue';
import type { DraftState } from '../venue/venue-draft-api';
import type { ProjectedSeat } from './seating-projection';

/**
 * 新版 2D 交互分座画布：
 * 直接复用 VenueRoomCanvas 作为 2D 渲染底座（继承网格、标尺、实时坐标 HUD、
 * 80+ 物体视口裁剪、分区快跳条与鸟瞰小地图），通过 `#svg-overlay` 叠加四态席位，文字交给共享画布统一避让。
 */
const props = defineProps<{
  document: DraftState['document'];
  planId: string;
  revision: number;
  seats: readonly ProjectedSeat[];
  selectedSeatId?: string;
  highlightedSeatId?: string;
  swapSourceSeatId?: string;
  canEdit?: boolean;
  tablePickMode?: boolean;
  highlightedEntityIds?: readonly string[];
  conflictEntityIds?: readonly string[];
  highlightedZoneIds?: readonly string[];
}>();

const emit = defineEmits<{
  selectSeat: [seatId: string];
  selectEntity: [entityId: string];
  dropPerson: [personId: string, seatId: string];
  dragSwap: [seatA: string, seatB: string];
}>();

const hoveredSeatId = ref<string>();
const dragOverSeatId = ref<string>();
const dragSourceSeatId = ref<string>();
let dragOrigin: { seatId: string; x: number; y: number; moved: boolean } | null = null;
let suppressNextClick = false;

/**
 * O(1) 席位索引映射，避免万席规模下指针悬停与拖拽命中触发线性扫描。
 */
const seatById = computed(() => {
  const map = new Map<string, ProjectedSeat>();
  for (const seat of props.seats) map.set(seat.seatId, seat);
  return map;
});

function seatAtPoint(clientX: number, clientY: number): string | undefined {
  const el = document.elementFromPoint(clientX, clientY);
  return el?.closest<HTMLElement | SVGElement>('[data-seat-id]')?.dataset.seatId;
}

function onPersonDragOver(event: DragEvent) {
  if (!props.canEdit) return;
  const targetId = seatAtPoint(event.clientX, event.clientY);
  const target = targetId ? seatById.value.get(targetId) : undefined;
  dragOverSeatId.value = target?.status === 'available' ? target.seatId : undefined;
}

function onPersonDrop(event: DragEvent) {
  const targetId = dragOverSeatId.value ?? seatAtPoint(event.clientX, event.clientY);
  dragOverSeatId.value = undefined;
  if (!props.canEdit || !targetId) return;
  const personId = event.dataTransfer?.getData('application/x-seating-person');
  if (!personId) return;
  const target = seatById.value.get(targetId);
  if (target?.status === 'available') emit('dropPerson', personId, targetId);
}

function onSeatPointerDown(event: PointerEvent, seat: ProjectedSeat) {
  if (!props.canEdit || event.button !== 0 || seat.status !== 'assigned') return;
  dragOrigin = { seatId: seat.seatId, x: event.clientX, y: event.clientY, moved: false };
}

function onHostPointerMove(event: PointerEvent) {
  if (!dragOrigin) return;
  if (!dragOrigin.moved && Math.hypot(event.clientX - dragOrigin.x, event.clientY - dragOrigin.y) > 8) {
    dragOrigin.moved = true;
    dragSourceSeatId.value = dragOrigin.seatId;
  }
  if (!dragOrigin.moved) return;
  const targetId = seatAtPoint(event.clientX, event.clientY);
  const target = targetId && targetId !== dragOrigin.seatId
    ? seatById.value.get(targetId)
    : undefined;
  dragOverSeatId.value = target && !target.disabled && !target.locked ? target.seatId : undefined;
}

function onHostPointerUp(event: PointerEvent) {
  if (!dragOrigin) return;
  const origin = dragOrigin;
  dragOrigin = null;
  dragSourceSeatId.value = undefined;
  const targetId = dragOverSeatId.value ?? seatAtPoint(event.clientX, event.clientY);
  dragOverSeatId.value = undefined;
  if (!origin.moved) return;
  suppressNextClick = true;
  if (targetId && targetId !== origin.seatId) {
    const target = seatById.value.get(targetId);
    if (target && !target.disabled && !target.locked) {
      emit('dragSwap', origin.seatId, targetId);
    }
  }
}

function onSeatClick(seatId: string) {
  if (suppressNextClick) {
    suppressNextClick = false;
    return;
  }
  emit('selectSeat', seatId);
}

/**
 * 只传递可显示文字。空席使用席号，人员显示名不作为定位或提交身份。
 */
const seatCaptions = computed(() => new Map(props.seats.map(seat => [seat.seatId, seat.person?.name || seat.code])));

const seatRadius = computed(() =>
  Math.max(0.16, Math.min(0.21, Math.min(props.document.room.width, props.document.room.depth) * 0.01)),
);

const hoveredSeat = computed(() =>
  hoveredSeatId.value ? seatById.value.get(hoveredSeatId.value) : undefined,
);

const customSelectedBounds = computed(() => {
  const targetId = props.selectedSeatId ?? props.highlightedSeatId;
  const target = targetId ? seatById.value.get(targetId) : undefined;
  if (!target) return undefined;
  // 同桌席位使用投影后的世界坐标，旋转或改号也不影响定位。
  // 对超长排椅只保留目标附近的范围，避免为了显示整排而缩小到看不清席号。
  const bounds = {minX:target.x - 1, maxX:target.x + 1, minZ:target.z - 1, maxZ:target.z + 1};
  for (const seat of props.seats) {
    if (seat.entityId !== target.entityId || Math.abs(seat.x - target.x) > 4 || Math.abs(seat.z - target.z) > 4) continue;
    bounds.minX = Math.min(bounds.minX,seat.x);
    bounds.maxX = Math.max(bounds.maxX,seat.x);
    bounds.minZ = Math.min(bounds.minZ,seat.z);
    bounds.maxZ = Math.max(bounds.maxZ,seat.z);
  }
  return bounds;
});

/**
 * 大场视口裁剪：当总席位超过 150 个时仅渲染当前视口包围盒（外扩 1.5m）内的席位，
 * 并始终保留选中、高亮或正在互换拖拽的席位。
 */
function visibleSeatsForBounds(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }): readonly ProjectedSeat[] {
  if (props.seats.length <= 150) return props.seats;
  const margin = 1.5;
  const minX = bounds.minX - margin;
  const maxX = bounds.maxX + margin;
  const minZ = bounds.minZ - margin;
  const maxZ = bounds.maxZ + margin;
  return props.seats.filter(seat =>
    (seat.x >= minX && seat.x <= maxX && seat.z >= minZ && seat.z <= maxZ)
    || seat.seatId === props.selectedSeatId
    || seat.seatId === props.highlightedSeatId
    || seat.seatId === props.swapSourceSeatId
    || seat.seatId === dragSourceSeatId.value
    || seat.seatId === dragOverSeatId.value,
  );
}

/** 宿主只请求观察当前稳定席位，视口计算、缩放限制和渲染仍由会场画布负责。 */
const roomCanvas = ref<InstanceType<typeof VenueRoomCanvas>>();
defineExpose({locateSelection:() => roomCanvas.value?.locateSelection()});

const highlightedZoneFeatures = computed(() => {
  if (!props.highlightedZoneIds?.length) return [];
  const set = new Set(props.highlightedZoneIds);
  return props.document.features.filter(f => f.kind === 'ZONE' && set.has(f.featureId));
});

const highlightedEntities = computed(() => {
  if (!props.highlightedEntityIds?.length) return [];
  const set = new Set(props.highlightedEntityIds);
  return props.document.entities.filter(e => set.has(e.entityId));
});

const conflictEntities = computed(() => {
  if (!props.conflictEntityIds?.length) return [];
  const set = new Set(props.conflictEntityIds);
  return props.document.entities.filter(e => set.has(e.entityId));
});

const pickableTables = computed(() =>
  props.tablePickMode ? props.document.entities.filter(e => e.anchors.length > 0) : [],
);

function tableTransform(entity: DraftState['document']['entities'][number]): string | undefined {
  if (!entity.rotationY) return undefined;
  const deg = (entity.rotationY * 180) / Math.PI;
  return `rotate(${deg} ${entity.x} ${entity.z})`;
}
</script>

<template>
  <div class="seating-canvas-host" aria-label="2D 分座画布"
       @dragover.prevent="onPersonDragOver"
       @dragleave="dragOverSeatId = undefined"
       @drop.prevent="onPersonDrop"
       @pointermove="onHostPointerMove"
       @pointerup="onHostPointerUp"
       @pointercancel="dragOrigin = null; dragSourceSeatId = undefined; dragOverSeatId = undefined">
    <VenueRoomCanvas ref="roomCanvas"
      :draft-id="`seating:${planId}`"
      :revision="revision"
      :confirmed="document.room"
      :entities="document.entities"
      :features="document.features"
      :custom-selected-bounds="customSelectedBounds"
      :seat-captions="seatCaptions"
      show-seat-focus
      hide-seats
      hide-help
      reviewable
    >
      <template #svg-overlay="{ bounds }">
        <g class="seating-layer">
          <rect v-for="zone in highlightedZoneFeatures" :key="`hz-${zone.featureId}`"
                :x="zone.x - zone.width / 2" :y="zone.z - zone.depth / 2"
                :width="zone.width" :height="zone.depth"
                fill="#10b981" fill-opacity="0.08" stroke="#059669" stroke-width="2"
                stroke-dasharray="6 4" vector-effect="non-scaling-stroke" pointer-events="none" />
          <rect v-for="entity in highlightedEntities" :key="`he-${entity.entityId}`"
                :x="entity.x - entity.width / 2 - 0.16" :y="entity.z - entity.depth / 2 - 0.16"
                :width="entity.width + 0.32" :height="entity.depth + 0.32" rx="0.14"
                fill="none" stroke="#10b981" stroke-width="2.2"
                stroke-dasharray="5 3" vector-effect="non-scaling-stroke" pointer-events="none" />
          <rect v-for="entity in conflictEntities" :key="`ce-${entity.entityId}`"
                :x="entity.x - entity.width / 2 - 0.22" :y="entity.z - entity.depth / 2 - 0.22"
                :width="entity.width + 0.44" :height="entity.depth + 0.44" rx="0.16"
                fill="#ef4444" fill-opacity="0.08" stroke="#dc2626" stroke-width="2.4"
                vector-effect="non-scaling-stroke" pointer-events="none" />
          <rect v-for="entity in pickableTables" :key="`tp-${entity.entityId}`"
                :data-pick-entity="entity.entityId"
                :x="entity.x - entity.width / 2" :y="entity.z - entity.depth / 2"
                :width="entity.width" :height="entity.depth" rx="0.12"
                :transform="tableTransform(entity)"
                fill="transparent" pointer-events="all" style="cursor: pointer"
                @click.stop="emit('selectEntity', entity.entityId)" />
          <g v-for="seat in visibleSeatsForBounds(bounds)" :key="seat.seatId" class="seat-node"
             :data-seat-id="seat.seatId"
             :class="[seat.status, {
               selected: seat.seatId === selectedSeatId,
               highlighted: seat.seatId === highlightedSeatId,
               swapping: seat.seatId === swapSourceSeatId || seat.seatId === dragSourceSeatId,
               'drag-target': seat.seatId === dragOverSeatId,
             }]"
             role="button" tabindex="-1"
             :aria-label="`${seat.entityName} ${seat.code}号席 · ${seatStatusLabel(seat)}`"
             @pointerdown="onSeatPointerDown($event, seat)"
             @click.stop="onSeatClick(seat.seatId)"
             @pointerenter="hoveredSeatId = seat.seatId"
             @pointerleave="hoveredSeatId = undefined">
            <circle :cx="seat.x" :cy="seat.z" :r="seatRadius * 1.45" class="seat-hit" />
            <circle :cx="seat.x" :cy="seat.z" :r="seatRadius" class="seat-dot" vector-effect="non-scaling-stroke" />
            <circle v-if="seat.seatId === selectedSeatId || seat.seatId === highlightedSeatId || seat.seatId === swapSourceSeatId || seat.seatId === dragSourceSeatId || seat.seatId === dragOverSeatId"
                    :cx="seat.x" :cy="seat.z" :r="seatRadius * 1.32" class="seat-ring" vector-effect="non-scaling-stroke" />
            <text v-if="(bounds.maxX - bounds.minX) < 14"
                  :x="seat.x" :y="seat.z + seatRadius * 1.65"
                  text-anchor="middle" class="seat-zoom-label">
              {{ (bounds.maxX - bounds.minX) < 8 && seat.person ? `${seat.code}·${seat.person.name}` : seat.code }}
            </text>
            <title v-if="seats.length <= 300">{{ seat.entityName }} · {{ seat.code }}号席（{{ seatStatusLabel(seat) }}）</title>
          </g>
        </g>
      </template>
    </VenueRoomCanvas>

    <div v-if="hoveredSeat" class="seat-hover-tip" role="status">
      <strong>{{ hoveredSeat.entityName }} · {{ hoveredSeat.code }} 号席</strong>
      <span>{{ seatStatusLabel(hoveredSeat) }}</span>
      <span v-if="hoveredSeat.person?.department">{{ hoveredSeat.person.department }}</span>
    </div>
  </div>
</template>

<style scoped>
.seating-canvas-host {
  position: relative;
  container-type:inline-size;
  flex: 1;
  min-height: 0;
  display: grid;
  overflow: hidden;
}
/* 排座与规则两处共享停靠布局。让工具和分区占用独立行，所有席位都在实际 SVG 视口内适配。 */
.seating-canvas-host :deep(.room-canvas) {
  grid-template-columns:minmax(0,max-content) minmax(0,1fr);
  grid-template-rows:auto minmax(0,1fr) auto;
}
.seating-canvas-host :deep(.room-canvas > svg) { grid-row:2; grid-column:1 / -1; }
.seating-canvas-host :deep(.canvas-observation) {
  grid-area:1/1; display:flex; align-items:center; background:white; min-width:0; overflow-x:auto;
}
.seating-canvas-host :deep(.viewport-tools), .seating-canvas-host :deep(.review-tools),
.seating-canvas-host :deep(.zone-jump-bar), .seating-canvas-host :deep(.room-caption) {
  position:static; max-width:none; border:0; border-radius:0; box-shadow:none;
}
.seating-canvas-host :deep(.zone-jump-bar) { grid-area:1/2; min-width:0; }
.seating-canvas-host :deep(.room-caption) { grid-row:3; grid-column:1/-1; font-size:11px; background:white; padding:2px; }
.seating-canvas-host :deep(.venue-viewport-toolbar) { flex-wrap:nowrap; border:0; padding:3px; }
.seating-canvas-host :deep(.canvas-observation .el-button) { padding:0 6px; height:28px; min-height:28px; }
/* 笔记本优先完整展示两个常用分区，更多分区沿用横向滚动和 Tab 聚焦。 */
@container (max-width:660px) {
  /* 保留完整的读屏名称和按钮提示，为聚焦桌席及分区入口留出空间。 */
  .seating-canvas-host :deep(.pan-text),
  .seating-canvas-host :deep(.measure-prefix) { display:none; }
}
@container (max-width:720px) {
  .seating-canvas-host :deep(.canvas-observation .el-button) { padding:0 4px; }
  .seating-canvas-host :deep(.zone-jump-bar button) { padding:0 4px; }
  .seating-canvas-host :deep(.viewport-tools [aria-label="定位所选"] span span) { display:none; }
}
@container (max-width:560px) {
  .seating-canvas-host :deep(.venue-viewport-toolbar),
  .seating-canvas-host :deep(.review-tools),
  .seating-canvas-host :deep(.zone-jump-bar) { gap:2px; padding:2px; }
  .seating-canvas-host :deep(.zoom-value) { min-width:36px; }
  .seating-canvas-host :deep(.canvas-observation .el-button) { padding:0 3px; }
}
.seat-node { cursor: pointer; }
/* Chromium 会对 SVG 鼠标焦点按世界坐标放大绘制原生 outline，必须显式抑制并改用屏幕像素环。 */
.seat-node:focus { outline: none; }
.seat-hit { fill: transparent; }
.seat-dot { stroke-width: 1.5; transition: stroke-width 0.12s ease; }
.seat-node:hover .seat-dot { stroke-width: 2.3; }
.seat-node.available .seat-dot { fill: #ffffff; stroke: #2563eb; }
.seat-node.assigned .seat-dot { fill: #2563eb; stroke: #1e40af; }
.seat-node.locked .seat-dot { fill: #f59e0b; stroke: #b45309; }
.seat-node.disabled .seat-dot { fill: #cbd5e1; stroke: #64748b; stroke-dasharray: 3 2; }
.seat-ring { fill: none; stroke-width: 2.2; pointer-events: none; }
.seat-node.highlighted .seat-ring { stroke: #059669; }
.seat-node.selected .seat-ring { stroke: #0f172a; }
.seat-node.swapping .seat-ring { stroke: #7c3aed; stroke-dasharray: 4 2; }
.seat-node.drag-target .seat-ring { stroke: #059669; stroke-width: 2.8; }
.seat-zoom-label {
  font-size: 0.13px;
  fill: #1e293b;
  font-weight: 600;
  paint-order: stroke;
  stroke: rgba(255, 255, 255, 0.94);
  stroke-width: 0.04px;
  pointer-events: none;
  user-select: none;
}
.seat-node:focus-visible .seat-ring { stroke: #1d4ed8; stroke-width: 2.5; }
.seat-hover-tip {
  position: absolute;
  top: 48px;
  right: 12px;
  z-index: 9;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.95);
  font-size: 12px;
  color: #1e293b;
  pointer-events: none;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08);
}
</style>
