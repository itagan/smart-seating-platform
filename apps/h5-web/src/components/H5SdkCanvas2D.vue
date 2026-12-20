<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { SeatOverlay } from "@itagan/venue-engine/viewer";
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
const showMinimap = false;

let viewer: ReturnType<typeof createCompactH5Viewer> | null = null;
let unsubs: (() => void)[] = [];
let disposed = false;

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
    overlays.set(props.mySeatId, { ringColor: "#0f9a78", badgeColor: "#0f9a78", label: "我" });
  }
  if (props.selectedSeatId) {
    overlays.set(props.selectedSeatId, { ringColor: "#1769ed", badgeColor: "#1769ed" });
  }
  return overlays;
}

function cleanupViewer() {
  for (const unsub of unsubs) unsub();
  unsubs = [];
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
  viewer.setSeatOverlays(buildOverlays());
  viewer.select(props.selectedSeatId ? [props.selectedSeatId] : []);
}

async function mountViewer() {
  if (!host.value || disposed) return;
  ready.value = false;
  cleanupViewer();
  try {
    const { document: vDoc, seatStates } = buildH5VenueDocument(props.document, props.seats);
    const instance = createCompactH5Viewer(vDoc);
    unsubs.push(
      instance.onPick((seatId) => {
        if (!disposed) emit("selectSeat", seatId);
      }),
      instance.onPickEntity((entityId, kind) => {
        if (!disposed && kind !== "boundary") emit("selectTable", entityId);
      }),
      instance.onRenderError((err) => {
        triggerFallback(err);
      }),
    );
    await instance.mount(host.value);
    if (disposed) {
      instance.destroy();
      return;
    }
    viewer = instance;
    syncVisualStates(seatStates);
    instance.fit();
    ready.value = true;
  } catch (err) {
    triggerFallback(err);
  }
}

function fitRoom() {
  viewer?.fit();
}

function zoomBy(factor: number) {
  viewer?.scale(factor);
}

function focusSeat(seatId: string) {
  viewer?.focusSeat(seatId);
}

function focusZone(featureId: string) {
  if (!viewer) return;
  const feature = props.document.features.find((f) => f.featureId === featureId);
  if (feature) {
    viewer.moveCenter(feature.x, feature.z);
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
    <span v-if="!ready" class="h5-sdk-loading" role="status">正在加载 SDK 紧凑画布…</span>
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
.h5-sdk-loading {
  position: absolute;
  top: 46%;
  width: 100%;
  text-align: center;
  font-size: 13px;
  color: #52617b;
}
</style>
