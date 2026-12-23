<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Graphics } from 'pixi.js';
import {
  createPixiViewer,
  type ProjectedLabel2D,
  type SeatOverlay,
} from '@itagan/venue-engine/viewer';
import { ElButton } from '../ep';
import { seatStatusLabel } from './seat-lookup';
import {
  meetingDocumentWithStates,
  type MeetingStatus,
} from '../venue/meeting-sdk-document';
import { drawMeetingEquipment, MEETING_ROOM_THEME } from '../venue/pixi-equipment';
import type { DraftState } from '../venue/venue-draft-api';
import type { ProjectedSeat } from './seating-projection';

/**
 * 2D 交互分座画布：
 * 直接基于 `@itagan/venue-engine/viewer`（`createPixiViewer`）渲染会场底图与四态席位，
 * 使用 0.14 原生 `focusSeats` / `focusSelection` 完成席位群与选区聚焦，
 * 并通过 `setSeatStates` / `setSeatOverlays` / `registerLayer` 实现零文档重建增量着色与高亮。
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

const host = ref<HTMLElement>();
const ready = ref(false);
const renderError = ref('');
const zoomPercent = ref(100);
const showGrid = ref(true);
const projectedLabels = ref<ProjectedLabel2D[]>([]);
const hoveredSeatId = ref<string>();
const dragOverSeatId = ref<string>();
const dragSourceSeatId = ref<string>();

let viewer: ReturnType<typeof createPixiViewer> | undefined;
let highlightLayer: { invalidate(): void; dispose(): void } | undefined;
let disposed = false;
let mountToken = 0;
let dragOrigin: { seatId: string; x: number; y: number; moved: boolean } | null = null;
let suppressNextClick = false;

const UNITS_PER_METER = 40; // 1 / metersPerUnit (0.025)

/**
 * O(1) 席位索引映射，避免万席规模下指针悬停与拖拽命中触发线性扫描。
 */
const seatById = computed(() => {
  const map = new Map<string, ProjectedSeat>();
  for (const seat of props.seats) map.set(seat.seatId, seat);
  return map;
});

const hoveredSeat = computed(() =>
  hoveredSeatId.value ? seatById.value.get(hoveredSeatId.value) : undefined,
);

const zoneFeatures = computed(() =>
  props.document.features.filter((f) => f.kind === 'ZONE'),
);

const highlightedZoneFeatures = computed(() => {
  if (!props.highlightedZoneIds?.length) return [];
  const set = new Set(props.highlightedZoneIds);
  return props.document.features.filter((f) => f.kind === 'ZONE' && set.has(f.featureId));
});

const highlightedEntities = computed(() => {
  if (!props.highlightedEntityIds?.length) return [];
  const set = new Set(props.highlightedEntityIds);
  return props.document.entities.filter((e) => set.has(e.entityId));
});

const conflictEntities = computed(() => {
  if (!props.conflictEntityIds?.length) return [];
  const set = new Set(props.conflictEntityIds);
  return props.document.entities.filter((e) => set.has(e.entityId));
});

function buildStatusMap(): Map<string, MeetingStatus> {
  const map = new Map<string, MeetingStatus>();
  for (const seat of props.seats) {
    map.set(seat.seatId, seat.status);
  }
  return map;
}

function buildSeatOverlays(): Map<string, SeatOverlay> {
  const overlays = new Map<string, SeatOverlay>();
  for (const seat of props.seats) {
    const label = seat.person?.name || seat.code;
    let ringColor: string | undefined;
    if (seat.seatId === dragOverSeatId.value) ringColor = '#059669';
    else if (seat.seatId === props.swapSourceSeatId || seat.seatId === dragSourceSeatId.value) ringColor = '#7c3aed';
    else if (seat.seatId === props.selectedSeatId) ringColor = '#0f172a';
    else if (seat.seatId === props.highlightedSeatId) ringColor = '#059669';
    if (label || ringColor) {
      overlays.set(seat.seatId, {
        label,
        ringColor,
        badgeColor: seat.status === 'locked' ? '#f59e0b' : undefined,
      });
    }
  }
  return overlays;
}

function syncStatesAndOverlays() {
  if (!viewer || disposed) return;
  const states: Record<string, { colorKey: MeetingStatus }> = {};
  for (const seat of props.seats) {
    states[seat.seatId] = { colorKey: seat.status };
  }
  viewer.setSeatStates(states);
  viewer.setSeatOverlays(buildSeatOverlays());
  viewer.select(props.selectedSeatId ? [props.selectedSeatId] : []);
}

function refreshLabels() {
  if (!viewer || disposed) return;
  const raw = viewer.projectLabels({ limit: 80 });
  const prioritySeatIds = new Set<string>(
    [
      props.selectedSeatId,
      props.highlightedSeatId,
      props.swapSourceSeatId,
      dragOverSeatId.value,
      dragSourceSeatId.value,
    ].filter((id): id is string => Boolean(id)),
  );
  const showSeatNames = zoomPercent.value >= 150;
  // 优先保留实体/分区与选中态座位标签，低缩放隐藏普通姓名标签并做屏幕空间避让防重叠。
  const ordered = raw
    .filter((item) => item.kind !== 'seat' || showSeatNames || prioritySeatIds.has(item.id))
    .sort((a, b) => {
      const rank = (item: ProjectedLabel2D) =>
        item.kind === 'seat' && prioritySeatIds.has(item.id)
          ? 0
          : item.kind === 'entity'
            ? 1
            : item.kind === 'feature'
              ? 2
              : 3;
      return rank(a) - rank(b);
    });
  const placed: Array<{ left: number; right: number; top: number; bottom: number }> = [];
  const accepted: ProjectedLabel2D[] = [];
  for (const item of ordered) {
    const halfW = Math.max(24, item.text.length * 5.8 + 8);
    const halfH = item.kind === 'seat' ? 10 : 12;
    const box = {
      left: item.x - halfW,
      right: item.x + halfW,
      top: item.y - halfH,
      bottom: item.y + halfH,
    };
    const isPriority = item.kind === 'seat' && prioritySeatIds.has(item.id);
    if (
      !isPriority &&
      placed.some(
        (p) =>
          box.left < p.right + 4 &&
          box.right > p.left - 4 &&
          box.top < p.bottom + 3 &&
          box.bottom > p.top - 3,
      )
    ) {
      continue;
    }
    placed.push(box);
    accepted.push(item);
    if (accepted.length >= 36) break;
  }
  projectedLabels.value = accepted;
}

function drawHighlightLayer(layer: { removeChildren: () => unknown; addChild: (child: Graphics) => unknown }) {
  layer.removeChildren();
  if (
    !highlightedZoneFeatures.value.length &&
    !highlightedEntities.value.length &&
    !conflictEntities.value.length
  ) {
    return;
  }
  const g = new Graphics();
  const s = UNITS_PER_METER;
  for (const zone of highlightedZoneFeatures.value) {
    g.rect(
      (zone.x - zone.width / 2) * s,
      (zone.z - zone.depth / 2) * s,
      zone.width * s,
      zone.depth * s,
    );
    g.fill({ color: 0x10b981, alpha: 0.08 });
    g.stroke({ color: 0x059669, width: 2, pixelLine: true });
  }
  for (const entity of highlightedEntities.value) {
    const pad = 0.16;
    g.roundRect(
      (entity.x - entity.width / 2 - pad) * s,
      (entity.z - entity.depth / 2 - pad) * s,
      (entity.width + pad * 2) * s,
      (entity.depth + pad * 2) * s,
      0.14 * s,
    );
    g.stroke({ color: 0x10b981, width: 2.2, pixelLine: true });
  }
  for (const entity of conflictEntities.value) {
    const pad = 0.22;
    g.roundRect(
      (entity.x - entity.width / 2 - pad) * s,
      (entity.z - entity.depth / 2 - pad) * s,
      (entity.width + pad * 2) * s,
      (entity.depth + pad * 2) * s,
      0.16 * s,
    );
    g.fill({ color: 0xef4444, alpha: 0.08 });
    g.stroke({ color: 0xdc2626, width: 2.4, pixelLine: true });
  }
  layer.addChild(g);
}

function teardownViewer() {
  mountToken += 1;
  ready.value = false;
  projectedLabels.value = [];
  highlightLayer?.dispose();
  highlightLayer = undefined;
  viewer?.destroy();
  viewer = undefined;
}

async function mountViewer() {
  teardownViewer();
  renderError.value = '';
  if (!host.value || disposed) return;
  const token = ++mountToken;
  try {
    const { document: sdkDoc, seatStates } = meetingDocumentWithStates(
      props.document,
      buildStatusMap(),
    );
    const instance = createPixiViewer(sdkDoc, {
      grid: showGrid.value,
      showRoom: true,
      showFeatures: true,
      theme: MEETING_ROOM_THEME,
      renderHooks: { drawEntity: drawMeetingEquipment },
      lod: { overlayLabelMinScale: Number.POSITIVE_INFINITY },
      cacheBudget: {
        overviewBytes: 16 * 1024 ** 2,
        rowBytes: 12 * 1024 ** 2,
        releaseInactive: true,
      },
    });
    instance.onPick((seatId) => {
      if (disposed || token !== mountToken) return;
      if (suppressNextClick) {
        suppressNextClick = false;
        return;
      }
      if (props.tablePickMode) {
        const seat = seatById.value.get(seatId);
        if (seat) {
          emit('selectEntity', seat.entityId);
          return;
        }
      }
      emit('selectSeat', seatId);
    });
    instance.onPickEntity((entityId) => {
      if (disposed || token !== mountToken) return;
      if (props.tablePickMode) emit('selectEntity', entityId);
    });
    instance.onHover((seatId) => {
      if (disposed || token !== mountToken) return;
      hoveredSeatId.value = seatId;
    });
    instance.onViewportChange((vp) => {
      if (disposed || token !== mountToken) return;
      zoomPercent.value = Math.round(vp.zoom);
      refreshLabels();
    });
    instance.onRenderError((err) => {
      if (disposed || token !== mountToken) return;
      renderError.value = err instanceof Error ? err.message : '2D 分座画布渲染异常';
    });

    await instance.mount(host.value);
    if (disposed || token !== mountToken) {
      instance.destroy();
      return;
    }
    viewer = instance;
    highlightLayer = instance.registerLayer('seating-highlights', {
      before: 'overlays',
      draw: (layer) => drawHighlightLayer(layer),
    });
    instance.setSeatStates(seatStates);
    instance.setSeatOverlays(buildSeatOverlays());
    instance.select(props.selectedSeatId ? [props.selectedSeatId] : []);
    instance.fit();
    refreshLabels();
    ready.value = true;
  } catch (err) {
    if (token === mountToken && !disposed) {
      renderError.value = err instanceof Error ? err.message : '2D 分座画布加载失败';
    }
  }
}

function seatAtPoint(clientX: number, clientY: number): string | undefined {
  return viewer?.pick({ clientX, clientY });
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

function onHostPointerDown(event: PointerEvent) {
  if (!props.canEdit || event.button !== 0 || props.tablePickMode) return;
  const seatId = seatAtPoint(event.clientX, event.clientY);
  if (!seatId) return;
  const seat = seatById.value.get(seatId);
  if (seat?.status !== 'assigned') return;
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
  const target =
    targetId && targetId !== dragOrigin.seatId ? seatById.value.get(targetId) : undefined;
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

/** 使用 0.14 原生 `focusSelection` / `focusSeat` 定位当前选中或高亮席位。 */
function locateSelection() {
  if (!viewer) return;
  if (props.selectedSeatId && viewer.focusSelection({ padding: 72, maxZoom: 2.6 })) return;
  const targetId = props.selectedSeatId ?? props.highlightedSeatId;
  if (targetId) {
    viewer.focusSeat(targetId, { minScale: 1.6 });
    return;
  }
  viewer.fit();
}

/** 使用 0.14 原生 `focusSeats` 一键聚焦全部有效桌席。 */
function focusAllSeats() {
  if (!viewer) return;
  if (!props.seats.length) {
    viewer.fit();
    return;
  }
  const focused = viewer.focusSeats(
    props.seats.map((s) => s.seatId),
    { padding: 48, maxZoom: 2.4 },
  );
  if (!focused) viewer.fit();
}

function focusZone(zone: DraftState['document']['features'][number]) {
  if (!viewer) return;
  viewer.focusBounds(
    {
      minX: zone.x - zone.width / 2,
      maxX: zone.x + zone.width / 2,
      minZ: zone.z - zone.depth / 2,
      maxZ: zone.z + zone.depth / 2,
    },
    { padding: 48, maxZoom: 2.6 },
  );
}

function zoomByFactor(factor: number) {
  viewer?.scale(factor);
}

function toggleGrid() {
  showGrid.value = !showGrid.value;
  viewer?.setGrid(showGrid.value);
}

watch([() => props.planId, () => props.revision, () => props.document], () => {
  void mountViewer();
});

watch(
  [
    () => props.seats,
    () => props.selectedSeatId,
    () => props.highlightedSeatId,
    () => props.swapSourceSeatId,
    dragSourceSeatId,
    dragOverSeatId,
  ],
  () => {
    syncStatesAndOverlays();
  },
);

watch(
  [() => props.highlightedZoneIds, () => props.highlightedEntityIds, () => props.conflictEntityIds],
  () => {
    highlightLayer?.invalidate();
  },
);

onMounted(() => {
  void mountViewer();
});

onBeforeUnmount(() => {
  disposed = true;
  teardownViewer();
});

defineExpose({ locateSelection });
</script>

<template>
  <div
    class="seating-canvas-host"
    aria-label="2D 分座画布"
    @dragover.prevent="onPersonDragOver"
    @dragleave="dragOverSeatId = undefined"
    @drop.prevent="onPersonDrop"
    @pointerdown="onHostPointerDown"
    @pointermove="onHostPointerMove"
    @pointerup="onHostPointerUp"
    @pointercancel="dragOrigin = null; dragSourceSeatId = undefined; dragOverSeatId = undefined"
  >
    <div class="seating-toolbar" role="toolbar" aria-label="2D 分座视口工具">
      <ElButton size="small" aria-label="缩小" @click="zoomByFactor(0.8)">-</ElButton>
      <span class="zoom-value">{{ zoomPercent }}%</span>
      <ElButton size="small" aria-label="放大" @click="zoomByFactor(1.25)">+</ElButton>
      <ElButton size="small" @click="viewer?.fit()">适应全场</ElButton>
      <ElButton size="small" @click="focusAllSeats">聚焦桌席</ElButton>
      <ElButton
        size="small"
        aria-label="定位所选"
        :disabled="!selectedSeatId && !highlightedSeatId"
        @click="locateSelection"
      >定位所选</ElButton>
      <ElButton size="small" :aria-pressed="showGrid" @click="toggleGrid">网格</ElButton>
    </div>

    <div v-if="zoneFeatures.length" class="zone-jump-bar" role="navigation" aria-label="分区快跳">
      <button
        v-for="zone in zoneFeatures"
        :key="zone.featureId"
        type="button"
        class="zone-jump-btn"
        @click="focusZone(zone)"
      >{{ zone.name }}</button>
    </div>

    <div class="seating-stage" :aria-busy="!ready && !renderError">
      <div ref="host" class="seating-pixi-host" :class="{ 'table-pick': tablePickMode }"></div>
      <div v-if="projectedLabels.length" class="seating-labels" aria-hidden="true">
        <span
          v-for="label in projectedLabels"
          :key="label.id"
          class="seating-label-pill"
          :class="label.kind"
          :style="{ left: `${label.x}px`, top: `${label.y}px` }"
        >{{ label.text }}</span>
      </div>
      <div v-if="renderError" class="seating-error" role="alert">
        <p>{{ renderError }}</p>
        <ElButton size="small" type="primary" @click="mountViewer">重新加载画布</ElButton>
      </div>
      <span v-else-if="!ready" class="seating-status" role="status">正在加载 2D 分座画布…</span>
    </div>

    <div class="seating-caption">
      {{ document.room.name }} · {{ document.room.width }} × {{ document.room.depth }} 米 · {{ seats.length }} 席
    </div>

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
  container-type: inline-size;
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  background: #ffffff;
  overflow: hidden;
}
.seating-toolbar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  background: #ffffff;
  border-bottom: 1px solid #eef2f8;
  overflow-x: auto;
}
.seating-toolbar :deep(.el-button) {
  margin: 0;
  padding: 0 7px;
  height: 28px;
  min-height: 28px;
  white-space: nowrap;
}
.zoom-value {
  min-width: 42px;
  text-align: center;
  font-size: 12px;
  color: #475569;
  font-variant-numeric: tabular-nums;
}
.zone-jump-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  background: #ffffff;
  border-bottom: 1px solid #eef2f8;
  overflow-x: auto;
}
.zone-jump-btn {
  padding: 2px 8px;
  border: 1px solid #dbe2ee;
  border-radius: 6px;
  background: #f8fafd;
  color: #334155;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.zone-jump-btn:hover {
  border-color: #9ebff0;
  color: #156bea;
  background: #eef5ff;
}
.seating-stage {
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.seating-pixi-host {
  position: absolute;
  inset: 0;
  touch-action: none;
}
.seating-pixi-host.table-pick {
  cursor: pointer;
}
.seating-labels {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 3;
}
.seating-label-pill {
  position: absolute;
  transform: translate(-50%, -50%);
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.88);
  color: #1e293b;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}
.seating-label-pill.feature {
  color: #1d4ed8;
  background: rgba(239, 246, 255, 0.9);
}
.seating-status,
.seating-error {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: #506982;
  font-size: 13px;
}
.seating-error {
  background: rgba(248, 250, 253, 0.94);
  color: #991b1b;
}
.seating-caption {
  padding: 2px 8px;
  border-top: 1px solid #eef2f8;
  background: #ffffff;
  color: #64748b;
  font-size: 11px;
}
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
