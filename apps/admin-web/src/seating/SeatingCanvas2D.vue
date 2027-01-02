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
import { isVip } from './rule-matching';
import type { SeatingColorLens } from './seating-lens';
import {
  meetingDocumentWithStates,
  type MeetingStatus,
} from '../venue/meeting-sdk-document';
import { MEETING_ROOM_THEME, meetingEntityRegistry } from '../venue/pixi-equipment';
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
  /** 部门筛选等联动需要批量高亮的席位 ID 集合。 */
  highlightedSeatIds?: readonly string[];
  /** 2D 画布染色视图模式（状态 / 部门 / VIP）。 */
  colorLens?: SeatingColorLens;
  /** 部门到色板 HEX 的稳定映射，在 department 染色模式下消费。 */
  departmentColors?: ReadonlyMap<string, string>;
  swapSourceSeatId?: string;
  canEdit?: boolean;
  tablePickMode?: boolean;
  /** 快速点选排座模式开启且当前选中未排人员姓名，用于在悬停空席时明确预告点击即排入。 */
  quickAssignPersonName?: string;
  highlightedEntityIds?: readonly string[];
  conflictEntityIds?: readonly string[];
  highlightedZoneIds?: readonly string[];
}>();

const emit = defineEmits<{
  selectSeat: [seatId: string];
  selectEntity: [entityId: string];
  dropPerson: [personId: string, seatId: string];
  dragSwap: [seatA: string, seatB: string];
  dropRejected: [reason: string];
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

function buildSeatOverlays(seats: readonly ProjectedSeat[] = props.seats): Map<string, SeatOverlay> {
  const overlays = new Map<string, SeatOverlay>();
  const batchHighlightSet = new Set(props.highlightedSeatIds ?? []);
  const lens = props.colorLens ?? 'status';
  for (const seat of seats) {
    const label = seat.person?.name || seat.code;
    const isVipAssigned = !!seat.person && isVip(seat.person);
    const isLockedOccupied = seat.status === 'locked' && !!seat.person;
    let ringColor: string | undefined;
    let badgeColor: string | undefined;
    if (seat.seatId === dragOverSeatId.value) ringColor = '#059669';
    else if (seat.seatId === props.swapSourceSeatId || seat.seatId === dragSourceSeatId.value) ringColor = '#7c3aed';
    else if (seat.seatId === props.selectedSeatId) ringColor = '#0f172a';
    else if (seat.seatId === props.highlightedSeatId) ringColor = '#059669';
    else if (batchHighlightSet.has(seat.seatId)) ringColor = '#2563eb';
    else if (lens === 'department' && seat.person && !seat.disabled) {
      const deptColor = props.departmentColors?.get(seat.person.department.trim()) ?? '#2563eb';
      ringColor = deptColor;
      badgeColor = deptColor;
    } else if (lens === 'vip' && seat.person && !seat.disabled) {
      if (isVipAssigned) {
        ringColor = '#d97706';
        badgeColor = '#d97706';
      } else {
        ringColor = '#94a3b8';
      }
    } else if (isVipAssigned && seat.status === 'assigned') {
      ringColor = '#d97706';
    }
    if (!badgeColor) {
      badgeColor = seat.status === 'locked'
        ? (isLockedOccupied ? '#b45309' : '#fbbf24')
        : isVipAssigned ? '#d97706' : undefined;
    }
    if (label || ringColor || badgeColor) {
      overlays.set(seat.seatId, {
        label,
        ringColor,
        badgeColor,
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
  refreshLabels();
}

function refreshLabels() {
  if (!viewer || disposed) return;
  const prioritySeatIds = new Set<string>(
    [
      props.selectedSeatId,
      props.highlightedSeatId,
      props.swapSourceSeatId,
      dragOverSeatId.value,
      dragSourceSeatId.value,
      ...(props.highlightedSeatIds ?? []),
    ].filter((id): id is string => Boolean(id)),
  );
  const showSeatNames = zoomPercent.value >= 150;
  /**
   * 先在完整可见候选中保留交互目标，再由 SDK 排除冲突并补足名额。
   * 低缩放隐藏普通姓名，选中席位仍可定位。业务状态不写入空间文档。
   */
  projectedLabels.value = viewer.projectLabels({
    // 放大核对人名时放宽标签上限至 120，避免百人会场局部审阅姓名被 36 截断。
    limit: zoomPercent.value >= 150 ? 120 : 48,
    avoidOverlap: true,
    gap: 4,
    priorityIds: [...prioritySeatIds],
    priority: item => {
      // 放大状态下由 PixiJS 原生文本绘制桌台名，避免高倍缩放时 DOM 浮标与画布文本双重重叠。
      if (item.kind === 'entity') return zoomPercent.value < 150 ? 2 : false;
      if (item.kind === 'feature') return 1;
      return showSeatNames || prioritySeatIds.has(item.id) ? 0 : false;
    },
    measure: item => ({
      width: Math.max(48, item.text.length * 12 + 16),
      height: item.kind === 'seat' ? 20 : 24,
    }),
  });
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
  if (viewer) {
    try {
      viewer.destroy();
    } catch {
      // 忽略 PixiJS ResizePlugin 快速卸载异常
    }
    viewer = undefined;
  }
}

async function mountViewer() {
  teardownViewer();
  renderError.value = '';
  if (!host.value || disposed) return;
  const token = ++mountToken;
  let instance: ReturnType<typeof createPixiViewer> | undefined;
  try {
    const { document: sdkDoc, seatStates } = meetingDocumentWithStates(
      props.document,
      buildStatusMap(),
    );
    instance = createPixiViewer(sdkDoc, {
      grid: showGrid.value,
      showRoom: true,
      showFeatures: true,
      theme: MEETING_ROOM_THEME,
      entityRegistry: meetingEntityRegistry,
      overlayLabelMode: 'external',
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
      try {
        instance.destroy();
      } catch {
        // 忽略竞态卸载异常
      }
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
    if (instance) {
      try {
        instance.destroy();
      } catch {
        // 忽略挂载失败清理异常
      }
    }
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
  if (!target) return;
  if (target.status === 'available') {
    emit('dropPerson', personId, targetId);
  } else if (target.disabled) {
    emit('dropRejected', `「${target.entityName} · ${target.code}」不可用，请选择其他空席。`);
  } else if (target.locked) {
    emit('dropRejected', `「${target.entityName} · ${target.code}」已锁定，请先解锁后再排入。`);
  } else if (target.person) {
    emit('dropRejected', `「${target.entityName} · ${target.code}」已排给 ${target.person.name}，如需调换请先取消排座或使用互换。`);
  }
}

function onHostPointerDown(event: PointerEvent) {
  if (!props.canEdit || event.button !== 0 || props.tablePickMode) return;
  const seatId = seatAtPoint(event.clientX, event.clientY);
  if (!seatId) return;
  const seat = seatById.value.get(seatId);
  if (seat?.status !== 'assigned') return;
  dragOrigin = { seatId: seat.seatId, x: event.clientX, y: event.clientY, moved: false };
  // 拦截指针事件冒泡至 PixiJS 画布平移控制器，避免拖拽席位互换时整张地图跟着漂移。
  event.stopPropagation();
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

watch([() => props.planId, () => props.document], () => {
  void mountViewer();
});

watch(() => props.seats, syncStatesAndOverlays);
watch([() => props.colorLens, () => props.departmentColors], syncStatesAndOverlays);

/**
 * 拖过和选择最多改动前后两组标记，不再为指针移动重建整场四态。
 */
watch(
  [
    () => props.selectedSeatId,
    () => props.highlightedSeatId,
    () => props.swapSourceSeatId,
    dragSourceSeatId,
    dragOverSeatId,
  ],
  (next, previous) => {
    if (!viewer || disposed) return;
    const changes = new Map<string, SeatOverlay | null>();
    for (const id of new Set([...previous, ...next])) {
      if (!id) continue;
      const seat = seatById.value.get(id);
      changes.set(id, seat ? buildSeatOverlays([seat]).get(id) ?? null : null);
    }
    viewer.patchSeatOverlays(changes);
    if (next[0] !== previous[0]) viewer.select(props.selectedSeatId ? [props.selectedSeatId] : []);
    refreshLabels();
  },
);

watch(
  () => props.highlightedSeatIds,
  (next, previous) => {
    if (!viewer || disposed) return;
    const changes = new Map<string, SeatOverlay | null>();
    for (const id of new Set([...(previous ?? []), ...(next ?? [])])) {
      if (!id) continue;
      const seat = seatById.value.get(id);
      changes.set(id, seat ? buildSeatOverlays([seat]).get(id) ?? null : null);
    }
    if (changes.size) viewer.patchSeatOverlays(changes);
    refreshLabels();
  },
);

watch(
  [() => props.highlightedZoneIds, () => props.highlightedEntityIds, () => props.conflictEntityIds],
  () => {
    highlightLayer?.invalidate();
  },
);

let resizeObserver: ResizeObserver | undefined;
let lastHostWidth = 0;
let lastHostHeight = 0;

onMounted(() => {
  void mountViewer();
  if (host.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const grewFromZero = (lastHostWidth === 0 || lastHostHeight === 0) && rect.width > 0 && rect.height > 0;
      lastHostWidth = rect.width;
      lastHostHeight = rect.height;
      if (grewFromZero && viewer) {
        viewer.fit();
        refreshLabels();
      }
    });
    resizeObserver.observe(host.value);
  }
});

onBeforeUnmount(() => {
  disposed = true;
  resizeObserver?.disconnect();
  resizeObserver = undefined;
  teardownViewer();
});

defineExpose({ locateSelection });
</script>

<template>
    <div class="seating-canvas-host"
      aria-label="2D 分座画布"
      @dragover.prevent="onPersonDragOver"
      @dragleave="dragOverSeatId = undefined"
      @drop.prevent="onPersonDrop"
      @pointerdown.capture="onHostPointerDown"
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
      <div ref="host" class="seating-pixi-host" :class="{ 'table-pick': tablePickMode, 'quick-assign-armed': !tablePickMode && !!quickAssignPersonName && hoveredSeat?.status === 'available' }"></div>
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
      <span>{{ document.room.name }} · {{ document.room.width }} × {{ document.room.depth }} 米 · {{ seats.length }} 席</span>
      <slot name="legend" />
    </div>

    <div v-if="hoveredSeat" class="seat-hover-tip" role="status">
      <strong>{{ hoveredSeat.entityName }} · {{ hoveredSeat.code }} 号席</strong>
      <span>{{ seatStatusLabel(hoveredSeat) }}</span>
      <span v-if="hoveredSeat.person?.department">{{ hoveredSeat.person.department }}</span>
      <span v-if="quickAssignPersonName && hoveredSeat.status === 'available'" class="quick-assign-hint">
        点击立即排入：{{ quickAssignPersonName }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.seating-canvas-host {
  position: relative;
  container-type: inline-size;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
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
  display: inline-flex;
  align-items: center;
  height: 24px;
  min-height: 24px;
  padding: 0 9px;
  border: 1px solid #dbe2ee;
  border-radius: 6px;
  background: #f8fafd;
  color: #334155;
  font-size: 12px;
  line-height: 1;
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
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.seating-pixi-host {
  position: absolute;
  inset: 0;
  touch-action: none;
}
.seating-pixi-host.table-pick,
.seating-pixi-host.quick-assign-armed {
  cursor: pointer;
}
.quick-assign-hint {
  padding: 1px 6px;
  border-radius: 999px;
  background: #dbeafe;
  color: #1d4ed8;
  font-weight: 600;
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
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 12px;
  padding: 4px 10px;
  border-top: 1px solid #eef2f8;
  background: #f8fafc;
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
