<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { ProjectedLabel2D, SeatOverlay } from "@itagan/venue-engine/viewer";
import { buildH5VenueDocument, createCompactH5Viewer } from "../lib/venue-sdk-viewer";
import type { EntranceGuide, LegendFilter, ProjectedSeat } from "../lib/seating-projection";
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
    showZones?: boolean;
    legendFilter?: LegendFilter;
    bottomInset?: number;
  }>(),
  {
    theme: "light",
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
const labels = ref<ProjectedLabel2D[]>([]);
const showMinimap = false;

let viewer: ReturnType<typeof createCompactH5Viewer> | null = null;
let unsubs: (() => void)[] = [];
let disposed = false;
/**
 * 保存上次标记身份，取消选择或换座时显式删除。内容去重由 SDK 执行。
 */
let overlayIds = new Set<string>();
let generation = 0;

function themeColors() {
  return props.theme === "dark"
    ? { background: "#0f172a", gridColor: "#243247" }
    : { background: "#f8fafc", gridColor: "#dce5f2" };
}

function buildOverlays() {
  const overlays = new Map<string, SeatOverlay>();
  for (const id of props.highlightedSeatIds ?? []) {
    overlays.set(id, { ringColor: "#7c3aed" });
  }
  for (const id of props.peerSeatIds ?? []) {
    overlays.set(id, { ringColor: "#0ea5e9", badgeColor: "#0ea5e9" });
  }
  if (props.swapSourceSeatId) {
    overlays.set(props.swapSourceSeatId, { ringColor: "#f59e0b", label: "原" });
  }
  if (props.mySeatId) {
    const me = props.seats.find((s) => s.seatId === props.mySeatId);
    const label = me?.person?.name ? `我 · ${me.person.name}` : "我";
    overlays.set(props.mySeatId, { ringColor: "#e11d48", badgeColor: "#e11d48", label });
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

function syncRoutes() {
  if (!viewer) return;
  const g = props.entranceGuide;
  if (!g) {
    viewer.setRouteOverlays([]);
    return;
  }
  viewer.setRouteOverlays([
    {
      id: "entrance-guide",
      floorId: props.document.room.roomId,
      points: [
        { x: g.fromX, z: g.fromZ },
        { x: g.toX, z: g.toZ },
      ],
      color: "#1769ed",
      width: 2.5,
      dashed: true,
      startMarker: true,
      endMarker: true,
    },
  ]);
}

function refreshLabels() {
  if (!viewer || disposed) return;
  labels.value = viewer.projectLabels({ limit: 100 }).filter(
    (item) => !(item.kind === "feature" && item.role === "zone" && !props.showZones),
  );
}

function cleanupViewer() {
  generation++;
  overlayIds.clear();
  for (const unsub of unsubs) unsub();
  unsubs = [];
  labels.value = [];
  if (viewer) {
    viewer.destroy();
    viewer = null;
  }
}

function triggerFallback(error: unknown) {
  if (disposed) return;
  ready.value = false;
  cleanupViewer();
  emit("fallback", error instanceof Error ? error.message : "SDK 2D 渲染不可用");
}

function syncVisualStates(seatStates?: ReturnType<typeof buildH5VenueDocument>["seatStates"]) {
  if (!viewer) return;
  if (seatStates) viewer.setSeatStates(seatStates);
  const next = buildOverlays();
  const changes = new Map<string, SeatOverlay | null>(next);
  for (const id of overlayIds) if (!next.has(id)) changes.set(id, null);
  viewer.patchSeatOverlays(changes);
  overlayIds = new Set(next.keys());
  viewer.select(props.selectedSeatId ? [props.selectedSeatId] : []);
  refreshLabels();
}

async function mountViewer() {
  if (!host.value || disposed) return;
  ready.value = false;
  cleanupViewer();
  const current = generation;
  try {
    const { document: vDoc, seatStates } = buildH5VenueDocument(props.document, props.seats);
    const instance = createCompactH5Viewer(vDoc, {
      grid: true,
      theme: themeColors(),
    });
    unsubs.push(
      instance.onPick((seatId) => {
        if (!disposed) emit("selectSeat", seatId);
      }),
      instance.onPickEntity((entityId, kind) => {
        if (!disposed && kind !== "boundary") emit("selectTable", entityId);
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
      instance.destroy();
      return;
    }
    viewer = instance;
    syncVisualStates(seatStates);
    syncRoutes();
    instance.fit();
    refreshLabels();
    ready.value = true;
  } catch (err) {
    if (current === generation) triggerFallback(err);
  }
}

function fitRoom() {
  viewer?.fit();
  refreshLabels();
}

function zoomBy(factor: number) {
  viewer?.scale(factor);
}

function focusSeat(seatId: string) {
  viewer?.focusSeat(seatId, { bottomInset: props.bottomInset });
}

function focusZone(featureId: string) {
  if (!viewer) return;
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
  () => [props.document, props.seats] as const,
  () => {
    if (!disposed) void mountViewer();
  },
);

watch(
  () => props.theme,
  () => {
    viewer?.setTheme(themeColors());
  },
);

watch(
  () => props.entranceGuide,
  () => {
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
    <div v-if="ready && labels.length" class="h5-sdk-labels" aria-hidden="true">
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
  </section>
</template>

<style scoped>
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
.h5-sdk-pill.seat {
  transform: translate(-50%, -140%);
  background: #e11d48;
  color: #ffffff;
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
