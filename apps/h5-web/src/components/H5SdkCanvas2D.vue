<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { createSceneSync } from "@itagan/venue-engine/scene";
import type { ProjectedMarker, SceneAppearance, VenueMarker } from "@itagan/venue-engine/profiles";
import type { ProjectedLabel2D, SeatOverlay } from "@itagan/venue-engine/viewer";
import { buildH5VenueDocument, createCompactH5Viewer, seatColorKey } from "../lib/venue-sdk-viewer";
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
const renderFailure = ref("");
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
          showTableLabels: false,
          tableFill: "#1e293b",
          tableStroke: "#64748b",
          tableLabelColor: "#e2e8f0",
          rowLabelColor: "#94a3b8",
          room: { stroke: "#475569", fill: "#1e293b", fillAlpha: 0.25 },
          seat: {
            labelColor: "#f8fafc",
            disabled: { color: "#475569", strike: true, showNote: false },
          },
          features: {
            zone: { stroke: "#60a5fa", fill: "#1d4ed8", fillAlpha: 0.14 },
            entrance: { stroke: "#f59e0b", fill: "#b45309", fillAlpha: 0.22 },
            exit: { stroke: "#34d399", fill: "#047857", fillAlpha: 0.22 },
            corridor: { stroke: "#fbbf24", fill: "#d97706", fillAlpha: 0.12 },
            obstacle: { stroke: "#94a3b8", fill: "#334155", fillAlpha: 0.5 },
          },
        }
      : {
          background: "#f8fafc",
          gridColor: "#dce5f2",
          showTableLabels: false,
          room: { stroke: "#99aabb", fill: "#ffffff", fillAlpha: 0.6 },
          seat: {
            disabled: { color: "#64748b", strike: true, showNote: false },
          },
          features: {
            zone: { stroke: "#7096ce", fill: "#dbeafe", fillAlpha: 0.28 },
            entrance: { stroke: "#d97706", fill: "#fef3c7", fillAlpha: 0.35 },
            exit: { stroke: "#15803d", fill: "#dcfce7", fillAlpha: 0.35 },
            corridor: { stroke: "#ca8a04", fill: "#fef08a", fillAlpha: 0.25 },
            obstacle: { stroke: "#64748b", fill: "#cbd5e1", fillAlpha: 0.45 },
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

function isVerticalFeature(item: ProjectedLabel2D): boolean {
  if (item.kind !== "feature") return false;
  const f = props.document.features.find((feat) => feat.featureId === item.id);
  if (!f || (f.outline && f.outline.length >= 3)) return false;
  return f.depth > f.width * 1.4;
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
   * 主题已设置 showTableLabels: false 关闭 SDK 原生桌名，此处由应用呈现桌名胶囊；
   * 空间要素（出口/入口/通道/分区）以无背景边框的轻文字置于对应区域内（窄长矩形自动竖排）。
   */
  labels.value = viewer.projectLabels({
    limit: 100,
    reservedAreas: markers.value,
    avoidOverlap: true,
    gap: 4,
    priority: item => {
      if (tableVisible && item.kind === "entity" && item.id === tableId) return false;
      if (item.kind === "feature" && item.role === "zone" && !props.showZones) return false;
      if (item.role === "entrance" && item.id === entranceId) return false;
      return item.role === "entrance" ? 1 : 0;
    },
    measure: item => {
      // 区分 ASCII 半角与中文全角字符宽度，减少胶囊碰撞误判。
      let textWidth = 0;
      for (const ch of item.text) {
        textWidth += ch.charCodeAt(0) <= 0x7f ? 7 : 12;
      }
      return { width: Math.min(160, textWidth + 16), height: 24 };
    },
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
  const reason = error instanceof Error ? error.message : "SDK 2D 渲染不可用";
  renderFailure.value = reason;
  cleanupViewer();
  emit("fallback", reason);
}

function docGeometrySignature(doc: VenueSceneDocument): string {
  return [
    doc.room.roomId,
    doc.room.width,
    doc.room.depth,
    doc.entities.length,
    doc.features.length,
    ...doc.entities.map(e => `${e.entityId}:${e.x},${e.z},${e.rotationY},${e.width}x${e.depth}:${e.anchors.length}`),
    ...doc.features.map(f => `${f.featureId}:${f.kind}:${f.x},${f.z},${f.width}x${f.depth}:${f.outline?.length ?? 0}`),
  ].join("|");
}
let lastDocSig = "";

/**
 * 按当前图例筛选生成席位状态；筛选激活时将非匹配席位半透明弱化，便于高亮目标状态。
 */
function buildFilteredSeatStates(baseStates?: Map<string, SeatVisualState>): Map<string, SeatVisualState> {
  const source =
    baseStates ??
    new Map<string, SeatVisualState>(
      props.seats.map((seat) => [seat.seatId, { colorKey: seatColorKey(seat) }]),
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
    lastDocSig = docGeometrySignature(props.document);
    lastRouteKey = "";
    renderFailure.value = "";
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
  if (!viewer) return;
  /**
   * 始终按完整房间包围盒（含入口、出口、柱体与边缘桌椅）与 bottomInset 适配，
   * 避免默认 viewer.fit() 将场馆边缘要素裁切出视口或被底部抽屉遮挡。
   */
  const { width, depth } = props.document.room;
  if (Number.isFinite(width) && width > 0 && Number.isFinite(depth) && depth > 0) {
    viewer.focusBounds(
      { minX: 0, minZ: 0, maxX: width, maxZ: depth },
      { padding: 20, bottomInset: props.bottomInset },
    );
  } else {
    viewer.fit();
  }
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
    if (feature.outline && feature.outline.length >= 3) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const p of feature.outline) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      viewer.focusBounds({ minX, maxX, minZ, maxZ }, { bottomInset: props.bottomInset });
    } else {
      viewer.focusBounds(
        {
          minX: feature.x - feature.width / 2,
          maxX: feature.x + feature.width / 2,
          minZ: feature.z - feature.depth / 2,
          maxZ: feature.z + feature.depth / 2,
        },
        { bottomInset: props.bottomInset },
      );
    }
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
     * 人员、锁定与禁用状态变更仅走增量着色，不重建 WebGL 实例，
     * 从而在工作人员调座后保持用户当前的缩放与视野焦点。
     * 通过几何签名（而非严格引用相等）兼容服务端返回的新 JSON 文档对象。
     */
    const nextSig = docGeometrySignature(doc);
    if (
      viewer &&
      (doc === previous || nextSig === lastDocSig) &&
      seats.length === oldSeats.length &&
      seats.every((seat, index) => {
        const old = oldSeats[index];
        return seat.seatId === old.seatId && seat.anchorId === old.anchorId && seat.code === old.code &&
          seat.entityId === old.entityId && seat.x === old.x && seat.z === old.z;
      })
    ) {
      syncVisualStates(new Map(seats.map(seat => [seat.seatId, { colorKey: seatColorKey(seat) }])));
      return;
    }
    void mountViewer();
  },
);

watch(() => props.showZones, () => {
  if (viewer) {
    viewer.patchAppearance({
      theme: {
        features: props.showZones
          ? appearance().theme?.features
          : {
              zone: { stroke: "transparent", fill: "transparent", fillAlpha: 0 },
            },
      },
    });
  }
  refreshLabels();
});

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
        :class="[
          item.kind === 'feature' ? `feat-${item.role === 'zone' ? 'zone' : item.role === 'exit' ? 'exit' : item.role === 'entrance' ? 'entrance' : 'feature'}` : item.kind,
          { 'is-vertical': isVerticalFeature(item) },
        ]"
        :style="{ left: `${item.x}px`, top: `${item.y}px` }"
      >
        {{ item.text }}
      </span>
    </div>
    <div v-if="renderFailure" class="h5-sdk-error" role="alert">
      <p>2D 平面图加载失败：{{ renderFailure }}</p>
      <button type="button" class="h5-sdk-retry-btn" @click="renderFailure = ''; mountViewer()">重试加载 2D</button>
    </div>
    <span v-else-if="!ready" class="h5-sdk-loading" role="status">正在加载平面席位图…</span>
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
  max-width: 160px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
.h5-sdk-pill.feat-zone,
.h5-sdk-pill.feat-entrance,
.h5-sdk-pill.feat-exit,
.h5-sdk-pill.feat-feature {
  background: transparent;
  border: none;
  box-shadow: none;
  padding: 0;
  font-size: 11px;
  font-weight: 600;
  text-shadow: 0 0 3px rgba(255, 255, 255, 0.92), 0 0 1px rgba(255, 255, 255, 0.95);
}
.h5-sdk-pill.is-vertical {
  writing-mode: vertical-rl;
  letter-spacing: 0.14em;
  line-height: 1.1;
}
.h5-sdk-pill.feat-zone {
  color: #1d4ed8;
}
.h5-sdk-pill.feat-entrance {
  color: #b45309;
}
.h5-sdk-pill.feat-exit {
  color: #15803d;
}
.h5-sdk-pill.feat-feature {
  color: #64748b;
}
.h5-sdk-canvas.dark .h5-sdk-pill.feat-zone,
.h5-sdk-canvas.dark .h5-sdk-pill.feat-entrance,
.h5-sdk-canvas.dark .h5-sdk-pill.feat-exit,
.h5-sdk-canvas.dark .h5-sdk-pill.feat-feature {
  background: transparent;
  border: none;
  box-shadow: none;
  text-shadow: 0 0 3px rgba(15, 23, 42, 0.92);
}
.h5-sdk-canvas.dark .h5-sdk-pill.feat-zone {
  color: #93c5fd;
}
.h5-sdk-canvas.dark .h5-sdk-pill.feat-entrance {
  color: #fcd34d;
}
.h5-sdk-canvas.dark .h5-sdk-pill.feat-exit {
  color: #6ee7b7;
}
.h5-sdk-canvas.dark .h5-sdk-pill.feat-feature {
  color: #cbd5e1;
}
.h5-sdk-loading {
  position: absolute;
  top: 46%;
  width: 100%;
  text-align: center;
  font-size: 13px;
  color: #52617b;
}
.h5-sdk-canvas.dark .h5-sdk-loading {
  color: #cbd5e1;
}
.h5-sdk-error {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  gap: 10px;
  padding: 20px;
  text-align: center;
  font-size: 13px;
  color: #b91c1c;
  background: rgba(254, 242, 242, 0.96);
}
.h5-sdk-canvas.dark .h5-sdk-error {
  color: #fca5a5;
  background: rgba(15, 23, 42, 0.94);
}
.h5-sdk-retry-btn {
  justify-self: center;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid #2563eb;
  background: #2563eb;
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
</style>
