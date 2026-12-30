<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { createSceneSync } from "@itagan/venue-engine/scene";
import type { ProjectedMarker, SceneAppearance, VenueMarker } from "@itagan/venue-engine/profiles";
import type { ProjectedLabel2D, SeatOverlay } from "@itagan/venue-engine/viewer";
import { buildH5VenueDocument, createCompactH5Viewer } from "../lib/venue-sdk-viewer";
import { resolveEntranceGuideRoute } from "../lib/venue-routing";
import {
  seatMatchesLegendFilter,
  type EntranceGuide,
  type LegendFilter,
  type ProjectedSeat,
} from "../lib/seating-projection";
import type { VenueDocument, SeatVisualState } from "@itagan/venue-engine";
import type { VenueSceneDocument } from "../types/seating";

const props = withDefaults(
  defineProps<{
    document: VenueSceneDocument;
    seats: readonly ProjectedSeat[];
    selectedSeatId?: string | null;
    mySeatId?: string | null;
    peerSeatIds?: readonly string[];
    swapSourceSeatId?: string | null;
    highlightedSeatIds?: readonly string[];
    activeZoneId?: string | null;
    entranceGuide?: EntranceGuide | null;
    theme?: "light" | "dark";
    /** 仅控制世界图层，入口和个人标记仍可独立使用。 */
    showRoutes?: boolean;
    showSeatHints?: boolean;
    showZones?: boolean;
    legendFilter?: LegendFilter;
    bottomInset?: number;
  }>(),
  {
    theme: "light",
    showRoutes: true,
    showSeatHints: true,
    showZones: true,
    legendFilter: null,
    bottomInset: 0,
  },
);

const emit = defineEmits<{
  selectSeat: [seatId: string | null];
  selectTable: [entityId: string];
  fallback: [reason: string];
}>();

const host = ref<HTMLElement>();
const ready = ref(false);
const cursor = ref<{ x: number; y: number; label: string }>();
const markers = ref<ProjectedMarker[]>([]);
const labels = ref<ProjectedLabel2D[]>([]);
const showMinimap = false;

let viewer: ReturnType<typeof createCompactH5Viewer> | null = null;
let currentVenueDoc: VenueDocument | null = null;
let lastRouteKey = "";
let unsubs: (() => void)[] = [];
let disposed = false;
/**
 * 深链接和视图切换可能在 WebGL 就绪前请求定位。
 * 仅保留当前文档最后一次定位，切图或主动适应全场时清除。
 */
let pendingFocus: (() => void) | undefined;
let appearanceDirty = false;
/** 保存当前实例的标记快照，取消选择或换座时显式删除。 */
let sceneSync: ReturnType<typeof createSceneSync> | null = null;
let generation = 0;

/**
 * 初始化与运行时使用同一份外观覆盖，切主题时保留相机、席位与标记身份。
 */
function appearance(): SceneAppearance {
  const dark = props.theme === "dark";
  return {
    layers: { routes: props.showRoutes, overlays: props.showSeatHints },
    theme: dark
      ? {
          background: "#0f172a",
          gridColor: "#243247",
          room: { stroke: "#475569", fill: "#1e293b", fillAlpha: 0.25 },
          seat: {
            disabled: { color: "#475569", strike: true, showNote: false },
          },
          features: {
            zone: { stroke: "#60a5fa", fill: "#1d4ed8", fillAlpha: 0.14 },
            entrance: { stroke: "#f59e0b", fill: "#b45309", fillAlpha: 0.22 },
            exit: { stroke: "#34d399", fill: "#047857", fillAlpha: 0.22 },
            corridor: { stroke: "#fbbf24", fill: "#d97706", fillAlpha: 0.12 },
          },
        }
      : {
          background: "#f8fafc",
          gridColor: "#dce5f2",
          room: { stroke: "#99aabb", fill: "#ffffff", fillAlpha: 0.6 },
          seat: {
            disabled: { color: "#64748b", strike: true, showNote: false },
          },
          features: {
            zone: { stroke: "#7096ce", fill: "#dbeafe", fillAlpha: 0.28 },
            entrance: { stroke: "#d97706", fill: "#fef3c7", fillAlpha: 0.35 },
            exit: { stroke: "#15803d", fill: "#dcfce7", fillAlpha: 0.35 },
            corridor: { stroke: "#ca8a04", fill: "#fef08a", fillAlpha: 0.25 },
          },
        },
    markers: {
      labelMode: "external",
      styles: {
        personal: dark
          ? { background: "#fda4af", color: "#4c0519" }
          : { background: "#e11d48", color: "#ffffff" },
      },
    },
  };
}

function buildOverlays() {
  const overlays = new Map<string, SeatOverlay>();
  if (props.legendFilter === "available") {
    for (const seat of props.seats) {
      if (!seat.disabled && !seat.locked && !seat.person) {
        overlays.set(seat.seatId, { ringColor: "#0ea5e9" });
      }
    }
  }
  for (const id of props.highlightedSeatIds ?? []) {
    overlays.set(id, { ringColor: "#7c3aed" });
  }
  for (const id of props.peerSeatIds ?? []) {
    overlays.set(id, { ringColor: "#0ea5e9", badgeColor: "#0ea5e9" });
  }
  if (props.swapSourceSeatId) {
    overlays.set(props.swapSourceSeatId, { ringColor: "#f59e0b" });
  }
  if (props.mySeatId) {
    overlays.set(props.mySeatId, { ringColor: "#e11d48", badgeColor: "#e11d48" });
  }
  if (props.selectedSeatId) {
    const existing = overlays.get(props.selectedSeatId);
    overlays.set(props.selectedSeatId, {
      ...existing,
      ringColor: "#1769ed",
      badgeColor: "#1769ed",
    });
  }
  return overlays;
}

/**
 * 个人、换座来源、当前桌和入口使用各自的标记身份。
 * 座位圈仍走分块覆盖层，服务端席位状态和标记互不覆盖。
 */
function syncMarkers() {
  if (!viewer) return;
  const next: VenueMarker[] = [];
  const me = props.mySeatId && viewer.getSeat(props.mySeatId);
  if (me) {
    const name = props.seats.find(s => s.seatId === me.id)?.person?.name;
    next.push({ id: "personal", anchor: { kind: "seat", id: me.id },
      label: name ? `我 · ${name.replace(/\s+/g, " ").trim()}` : "我", priority: 100, style: "personal", interactive: true });
  }
  if (props.swapSourceSeatId && viewer.getSeat(props.swapSourceSeatId)) {
    next.push({ id: "source", anchor: { kind: "seat", id: props.swapSourceSeatId },
      label: "原", priority: 90, style: "source" });
  }
  const selected = props.selectedSeatId && viewer.getSeat(props.selectedSeatId);
  if (selected) {
    const table = props.document.entities.find(e => e.entityId === selected.entityId);
    if (table?.name.trim()) next.push({ id: "table", anchor: { kind: "entity", id: table.entityId },
      label: table.name.replace(/\s+/g, " ").trim(), priority: 50, offset: { x: 0, y: -24 } });
  }
  const guide = props.entranceGuide;
  if (guide) next.push({ id: "entrance", style: "guide", priority: 70,
    anchor: { kind: "point", floorId: props.document.room.roomId, x: guide.fromX, z: guide.fromZ },
    label: guide.entranceName?.replace(/\s+/g, " ").trim() || "入口" });
  const snapshot = new Map(next.map(item => [item.id, item]));
  sceneSync?.markers.update(snapshot);
}

function syncRoutes() {
  if (!viewer) return;
  const g = props.entranceGuide;
  if (!g || !currentVenueDoc) {
    lastRouteKey = "";
    viewer.setRouteOverlays([]);
    return;
  }
  const key = `${generation}:${props.document.room.roomId}:${currentVenueDoc.id}:${g.fromX},${g.fromZ}->${g.toX},${g.toZ}`;
  if (key === lastRouteKey) return;
  const resolved = resolveEntranceGuideRoute(currentVenueDoc, g, {}, props.document.room.roomId);
  viewer.setRouteOverlays([
    {
      id: "entrance-guide",
      floorId: props.document.room.roomId,
      points: resolved.points,
      color: resolved.routed ? "#1769ed" : "#64748b",
      width: 2.5,
      dashed: !resolved.routed,
      startMarker: true,
      endMarker: true,
    },
  ]);
  lastRouteKey = key;
}

function refreshLabels() {
  if (!viewer || disposed) return;
  markers.value = viewer.projectMarkers();
  const tableId = props.selectedSeatId && viewer.getSeat(props.selectedSeatId)?.entityId;
  const tableVisible = markers.value.some(m => m.id === "table");
  const guide = props.entranceGuide;
  const entranceId = guide && markers.value.some(m => m.id === "entrance")
    ? props.document.features.find(f =>
        f.kind === "ENTRANCE" && f.x === guide.fromX && f.z === guide.fromZ)?.featureId
    : undefined;
  /**
   * 放大后画布已原生绘制旋转桌名，此时隐藏实体胶囊标签避免双重重叠；
   * SDK 使用与胶囊相同的中心坐标和 CSS 像素，先排除已由标记呈现的语义。
   */
  const zoom = viewer.getViewportMetrics().zoom;
  labels.value = viewer.projectLabels({
    limit: 100,
    reservedAreas: markers.value,
    avoidOverlap: true,
    gap: 0,
    priority: item => {
      if (item.kind === "entity" && zoom >= 150) return false;
      if (tableVisible && item.kind === "entity" && item.id === tableId) return false;
      if (item.kind === "feature" && item.role === "zone" && !props.showZones) return false;
      if (item.role === "entrance" && item.id === entranceId) return false;
      return item.role === "entrance" ? 1 : 0;
    },
    measure: item => ({ width: item.text.length * 12 + 16, height: 24 }),
  });
}

function cleanupViewer() {
  cursor.value = undefined;
  generation++;
  pendingFocus = undefined;
  appearanceDirty = false;
  sceneSync?.reset();
  sceneSync = null;
  currentVenueDoc = null;
  lastRouteKey = "";
  for (const unsub of unsubs) unsub();
  unsubs = [];
  labels.value = [];
  markers.value = [];
  if (viewer) {
    try {
      viewer.destroy();
    } catch {
      // 忽略 PixiJS ResizePlugin 在快速卸载时可能触发的 _cancelResize 空引用
    }
    viewer = null;
  }
}

function triggerFallback(error: unknown) {
  if (disposed) return;
  ready.value = false;
  cleanupViewer();
  emit("fallback", error instanceof Error ? error.message : "SDK 2D 渲染不可用");
}

/**
 * 按当前图例筛选生成席位状态；筛选激活时将非匹配席位半透明弱化，便于高亮目标状态。
 */
function buildFilteredSeatStates(baseStates?: Map<string, SeatVisualState>): Map<string, SeatVisualState> {
  const source = baseStates ?? new Map<string, SeatVisualState>(
    props.seats.map((seat) => {
      const isVip =
        seat.status === "occupied" &&
        Boolean(seat.person?.vipLevel && seat.person.vipLevel !== "NORMAL" && seat.person.vipLevel !== "STANDARD");
      const colorKey = isVip ? "vip" : seat.status === "occupied" ? "assigned" : seat.status;
      return [seat.seatId, { colorKey }];
    }),
  );
  if (!props.legendFilter) return source;
  const seatMap = new Map(props.seats.map((s) => [s.seatId, s]));
  const filtered = new Map<string, SeatVisualState>();
  for (const [id, state] of source) {
    const seat = seatMap.get(id);
    if (seat && !seatMatchesLegendFilter(seat, props.legendFilter)) {
      filtered.set(id, { ...state, alpha: 0.22 });
    } else {
      filtered.set(id, { ...state, alpha: 1 });
    }
  }
  return filtered;
}

function syncVisualStates(seatStates?: ReturnType<typeof buildH5VenueDocument>["seatStates"]) {
  if (!viewer) return;
  sceneSync?.seatStates.update(buildFilteredSeatStates(seatStates));
  const next = buildOverlays();
  /**
   * 高亮或同行人变化时只传递实际改变的席位覆盖层，避免触发主体重绘。
   */
  sceneSync?.seatOverlays?.update(next);
  syncMarkers();
  const selected = props.selectedSeatId || undefined;
  if (viewer.selection[0] !== selected) viewer.select(selected ? [selected] : []);
  refreshLabels();
}

async function mountViewer() {
  if (!host.value || disposed) return;
  ready.value = false;
  cleanupViewer();
  const current = generation;
  let instance: ReturnType<typeof createCompactH5Viewer> | null = null;
  try {
    const { document: vDoc, seatStates } = buildH5VenueDocument(props.document, props.seats);
    instance = createCompactH5Viewer(vDoc, {
      config: appearance(),
    });
    /**
     * 长按只定位，抬手由 SDK 抑制选择。焦点提示与业务选中状态分离，
     * 确认操作仍由 onPickTarget 统一处理。
     */
    const sdk = instance;
    unsubs.push(sdk.onInteraction("longPress", ({ target }) => {
      const anchor = target?.kind === "marker" ? target.anchor : target;
      if (anchor?.kind === "seat") focusSeat(anchor.id);
    }));
    unsubs.push(sdk.onInteraction("focus", ({ x, y, target }) => {
      const anchor = target?.kind === "marker" ? target.anchor : target;
      const seat = anchor?.kind === "seat" ? sdk.getSeat(anchor.id) : undefined;
      const label = seat ? [seat.rowLabel, seat.seatLabel].join(" ") : target?.id;
      cursor.value = label ? { x, y, label } : undefined;
    }));
    unsubs.push(
      /**
       * 同一点击只派发一个业务目标。个人标记携带投影时的座位身份，
       * 座位命中时不再继续触发其所属桌的选择。
       */
      instance.onPickTarget(hit => {
        if (disposed || current !== generation) return;
        if (hit.kind === "marker") {
          if (hit.id === "personal" && hit.anchor.kind === "seat") emit("selectSeat", hit.anchor.id);
        } else if (hit.kind === "seat") {
          emit("selectSeat", hit.id);
        } else {
          emit("selectTable", hit.id);
        }
      }),
      instance.onViewportChange(() => {
        refreshLabels();
      }),
      instance.onRenderError((err) => {
        if (current === generation) triggerFallback(err);
      }),
    );
    await instance.mount(host.value);
    if (disposed || current !== generation) {
      try {
        instance.destroy();
      } catch {
        // 忽略竞态销毁时的 PixiJS ResizePlugin 异常
      }
      return;
    }
    viewer = instance;
    sceneSync = createSceneSync(instance);
    currentVenueDoc = vDoc;
    lastRouteKey = "";
    if (appearanceDirty) instance.patchAppearance(appearance());
    syncVisualStates(seatStates);
    syncRoutes();
    const focus = pendingFocus;
    pendingFocus = undefined;
    if (focus) focus();
    else fitRoom();
    refreshLabels();
    ready.value = true;
  } catch (err) {
    if (instance) {
      try {
        instance.destroy();
      } catch {
        // 忽略挂载失败后的清理异常
      }
    }
    if (current === generation) triggerFallback(err);
  }
}

function fitRoom() {
  pendingFocus = undefined;
  /**
   * 入口可能在最外侧桌椅之外。导航时按完整房间适配，保留入口锚点。
   */
  if (viewer && props.entranceGuide) {
    const { width, depth } = props.document.room;
    viewer.focusBounds({ minX: 0, minZ: 0, maxX: width, maxZ: depth }, { padding: 16, bottomInset: props.bottomInset });
  } else viewer?.fit();
  refreshLabels();
}

function zoomBy(factor: number) {
  viewer?.scale(factor);
}

function focusSeat(seatId: string) {
  if (!viewer) {
    pendingFocus = () => focusSeat(seatId);
    return;
  }
  if (viewer.getSeat(seatId)) viewer.focusSeat(seatId, { bottomInset: props.bottomInset });
  else viewer.fit();
}

function focusZone(featureId: string) {
  if (!viewer) {
    pendingFocus = () => focusZone(featureId);
    return;
  }
  const feature = props.document.features.find((f) => f.featureId === featureId);
  if (feature) {
    viewer.focusBounds(
      {
        minX: feature.x - feature.width / 2,
        maxX: feature.x + feature.width / 2,
        minZ: feature.z - feature.depth / 2,
        maxZ: feature.z + feature.depth / 2,
      },
      { bottomInset: props.bottomInset },
    );
  } else {
    viewer.fit();
  }
}

onMounted(() => {
  void mountViewer();
});

watch(
  [() => props.document, () => props.seats] as const,
  ([doc, seats], [previous, oldSeats]) => {
    if (disposed) return;
    /**
     * 人员与锁定变化只同步四态。相同数量的换席或改号仍必须更新几何。
     */
    if (viewer && doc === previous && seats.length === oldSeats.length && seats.every((seat, index) => {
      const old = oldSeats[index];
      return seat.seatId === old.seatId && seat.anchorId === old.anchorId && seat.code === old.code &&
        seat.entityId === old.entityId && seat.x === old.x && seat.z === old.z;
    })) {
      syncVisualStates(new Map(seats.map(seat => [seat.seatId, { colorKey: seat.status === "occupied" ? "assigned" : seat.status }])));
      return;
    }
    void mountViewer();
  },
);

watch(() => props.showZones, refreshLabels);

/**
 * 显隐变更保留路线与席位提示记录，切回时直接使用最新数据。
 */
watch(() => [props.showRoutes, props.showSeatHints] as const, ([routes, overlays]) => {
  if (!viewer) appearanceDirty = true;
  else viewer.patchAppearance({ layers: { routes, overlays } });
  refreshLabels();
});

watch(
  () => props.theme,
  () => {
    if (!viewer) appearanceDirty = true;
    else viewer.patchAppearance(appearance());
  },
);

watch(
  () => props.entranceGuide,
  () => {
    syncMarkers();
    syncRoutes();
  },
);

watch(
  () => [
    props.selectedSeatId,
    props.mySeatId,
    props.peerSeatIds,
    props.swapSourceSeatId,
    props.highlightedSeatIds,
    props.legendFilter,
  ] as const,
  () => {
    syncVisualStates();
  },
  { deep: true },
);

onBeforeUnmount(() => {
  disposed = true;
  cleanupViewer();
});

defineExpose({ fitRoom, zoomBy, focusSeat, focusZone, showMinimap });
</script>

<template>
  <section
    class="h5-sdk-canvas"
    :class="theme"
    aria-label="H5 紧凑模式平面图（SDK）"
    :aria-busy="!ready"
  >
    <div ref="host" class="h5-sdk-host" />
    <div v-if="ready && (labels.length || markers.length)" class="h5-sdk-labels" aria-hidden="true">
      <span
        v-for="marker in markers"
        :key="`marker:${marker.id}`"
        :data-marker="marker.id"
        class="h5-sdk-pill marker"
        :style="{
          left: marker.x + 'px', top: marker.y + 'px', width: marker.width + 'px',
          height: marker.height + 'px', background: marker.background, color: marker.color,
        }"
      >{{ marker.label }}</span>
      <span
        v-for="item in labels"
        :key="`${item.kind}:${item.id}`"
        class="h5-sdk-pill"
        :class="item.kind === 'feature' ? `feat-${item.role === 'zone' ? 'zone' : item.role === 'entrance' || item.role === 'exit' ? 'entrance' : 'feature'}` : item.kind"
        :style="{ left: `${item.x}px`, top: `${item.y}px` }"
      >
        {{ item.text }}
      </span>
    </div>
    <span v-if="!ready" class="h5-sdk-loading" role="status">正在加载 SDK 画布…</span>
    <span v-if="cursor" class="keyboard-cursor" role="status"
      :style="{ left: cursor.x + 'px', top: cursor.y + 'px' }">{{ cursor.label }}</span>
  </section>
</template>

<style scoped>
.keyboard-cursor {
  position: absolute;
  z-index: 5;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 3px solid #12365d;
  box-shadow: 0 0 0 2px white;
  transform: translate(-50%, -50%);
  pointer-events: none;
  overflow: hidden;
  white-space: nowrap;
  text-indent: 100%;
}
.h5-sdk-canvas {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 240px;
  overflow: hidden;
  background: #f8fafc;
}
.h5-sdk-canvas.dark {
  background: #0f172a;
}
.h5-sdk-host {
  position: absolute;
  inset: 0;
  touch-action: none;
}
.h5-sdk-labels {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
}
.h5-sdk-pill {
  position: absolute;
  transform: translate(-50%, -50%);
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  font-weight: 600;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.12);
}
.h5-sdk-pill.entity {
  background: rgba(255, 255, 255, 0.92);
  color: #1e293b;
  border: 1px solid rgba(148, 163, 184, 0.35);
}
.h5-sdk-canvas.dark .h5-sdk-pill.entity {
  background: rgba(15, 23, 42, 0.88);
  color: #e2e8f0;
  border-color: rgba(100, 116, 139, 0.45);
}
.h5-sdk-pill.marker {
  box-sizing: border-box;
  font: 600 12px/22px system-ui, sans-serif;
  padding: 0 6px;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
}
.h5-sdk-pill.feat-zone {
  background: rgba(239, 246, 255, 0.94);
  color: #1d4ed8;
  border: 1px solid rgba(59, 130, 246, 0.35);
}
.h5-sdk-pill.feat-entrance {
  background: rgba(255, 247, 237, 0.95);
  color: #b45309;
  border: 1px solid rgba(217, 119, 6, 0.35);
}
.h5-sdk-pill.feat-feature {
  background: rgba(248, 250, 252, 0.92);
  color: #475569;
  border: 1px solid rgba(148, 163, 184, 0.35);
}
.h5-sdk-loading {
  position: absolute;
  top: 46%;
  width: 100%;
  text-align: center;
  font-size: 13px;
  color: #52617b;
}
</style>
