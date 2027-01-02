<script setup lang="ts">
import * as THREE from "three";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { createSceneSync } from "@itagan/venue-engine/scene";
import { type VenueMarker } from "@itagan/venue-engine/profiles";
import {
  mountThreeVenue,
  type ProjectedThreeMarker,
  type ThreeVenueMount,
} from "@itagan/venue-three";
import { type SeatVisualState, type VenueDocument } from "@itagan/venue-engine";
import { buildH5VenueDocument, seatColorKey } from "../lib/venue-sdk-viewer";
import { createRealisticFurnitureAssets } from "../lib/three-realistic-furniture";
import { resolveEntranceGuideRoute } from "../lib/venue-routing";
import {
  seatMatchesLegendFilter,
  type EntranceGuide,
  type LegendFilter,
  type ProjectedSeat,
} from "../lib/seating-projection";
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
    eventTitle?: string;
    bottomInset?: number;
  }>(),
  {
    theme: "light",
    showZones: true,
    legendFilter: null,
    eventTitle: "",
    bottomInset: 0,
  },
);

const emit = defineEmits<{
  selectSeat: [seatId: string | null];
  failed: [reason: string];
}>();

const host = ref<HTMLElement>();
const activeCameraMode = ref<"overview" | "seat" | "stage">("overview");
const webglError = ref("");
const markers = ref<ProjectedThreeMarker[]>([]);
/** 参考区投影标签（REQ-037），独立于座位/标记避免挤占 limit。 */
const featureLabels = ref<{ id: string; text: string; x: number; y: number }[]>([]);

let mount: ThreeVenueMount | null = null;
let sceneSync: ReturnType<typeof createSceneSync> | null = null;
let currentDoc: VenueDocument | null = null;
let routeGroup: THREE.Group | null = null;
let routeDisposables: { dispose(): void }[] = [];
let screenGroup: THREE.Group | null = null;
let screenTextures = new Map<string, { sig: string; mesh: THREE.Mesh; texture: THREE.CanvasTexture }>();
let furnitureAssets: ReturnType<typeof createRealisticFurnitureAssets> | null = null;
let disposed = false;

const seatById = computed(() => {
  const map = new Map<string, ProjectedSeat>();
  for (const s of props.seats) map.set(s.seatId, s);
  return map;
});

function syncMarkersAndSelection() {
  if (!mount || !sceneSync) return;
  const map = new Map<string, VenueMarker>();
  if (props.mySeatId) {
    const me = seatById.value.get(props.mySeatId);
    map.set("personal", {
      id: "personal",
      anchor: { kind: "seat", id: props.mySeatId },
      label: me?.person?.name ? `我 · ${me.person.name}` : "我",
      style: "personal",
      priority: 100,
    });
  }
  if (props.entranceGuide) {
    map.set("entrance", {
      id: "entrance",
      anchor: { kind: "point", floorId: props.document.room.roomId, x: props.entranceGuide.fromX, z: props.entranceGuide.fromZ },
      label: props.entranceGuide.entranceName || "入口",
      style: "guide",
      priority: 75,
    });
  }
  if (props.swapSourceSeatId && props.swapSourceSeatId !== props.mySeatId) {
    map.set("source", {
      id: "source",
      anchor: { kind: "seat", id: props.swapSourceSeatId },
      label: "原",
      style: "source",
      priority: 95,
    });
  }
  if (props.selectedSeatId && props.selectedSeatId !== props.mySeatId) {
    const seat = seatById.value.get(props.selectedSeatId);
    map.set("selected", {
      id: "selected",
      anchor: { kind: "seat", id: props.selectedSeatId },
      label: seat?.person?.name || seat?.code || "已选",
      style: "located",
      priority: 90,
    });
  }
  sceneSync.markers.update(map);
  syncProjectedMarkers();
}

function syncProjectedMarkers() {
  if (!mount) {
    markers.value = [];
    featureLabels.value = [];
    return;
  }
  markers.value = mount.projectMarkers(20);
  featureLabels.value = mount.labels(40, "feature");
}

/**
 * 切换 3D 展示楼层（REQ-037），省略 `floorId` 时显示全部楼层。
 * 切换后立即刷新参考区与标记投影，确保多楼层标签与当前可见楼层同步。
 */
function switchFloor(floorId?: string): boolean {
  if (disposed || !mount) return false;
  const ok = mount.switchFloor(floorId);
  if (ok) syncProjectedMarkers();
  return ok;
}

function clearScreens() {
  for (const item of screenTextures.values()) {
    item.mesh.geometry.dispose();
    (item.mesh.material as THREE.Material).dispose();
    item.texture.dispose();
  }
  screenTextures.clear();
  if (screenGroup) {
    screenGroup.clear();
    mount?.overlayGroup.remove(screenGroup);
    screenGroup = null;
  }
}

/**
 * 为 3D LED 大屏绘制高分辨率活动标题 CanvasTexture（对齐 PC 管理端 SdkThreeEngine）：
 * - 精准贴合 `buildRealisticScreenGeometry()` 的显示面板（宽 0.95、高 0.76、中心 y=0.59、前表面 z=+0.165）；
 * - 随主题与活动标题变化按签名增量重绘，销毁时确定性释放纹理与材质。
 */
function syncScreens() {
  if (!mount) return;
  if (!screenGroup) {
    screenGroup = new THREE.Group();
    mount.overlayGroup.add(screenGroup);
  }
  const dark = props.theme === "dark";
  const activeIds = new Set<string>();
  for (const e of props.document.entities) {
    if (e.kind !== "SCREEN") continue;
    activeIds.add(e.entityId);
    const title = (props.eventTitle?.trim() || props.document.room.name || e.name || "主大屏").slice(0, 26);
    const subtitle = e.name && (props.eventTitle?.trim() || props.document.room.name) ? e.name : "";
    const sig = `${props.theme}|${title}|${subtitle}|${e.width}|${e.depth}|${e.height}|${e.x}|${e.z}|${e.rotationY}`;
    const existing = screenTextures.get(e.entityId);
    if (existing && existing.sig === sig) continue;
    if (existing) {
      screenGroup.remove(existing.mesh);
      existing.mesh.geometry.dispose();
      (existing.mesh.material as THREE.Material).dispose();
      existing.texture.dispose();
    }

    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = 384;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
      grad.addColorStop(0, dark ? "#0b192c" : "#0f2544");
      grad.addColorStop(1, dark ? "#143054" : "#1d3d6a");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#60a5fa";
      ctx.fillRect(0, canvas.height - 10, canvas.width, 10);
      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const maxW = canvas.width - 96;
      let fontSize = 72;
      ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
      while (fontSize > 34 && ctx.measureText(title).width > maxW) {
        fontSize -= 2;
        ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
      }
      ctx.fillText(title, canvas.width / 2, subtitle ? 168 : 192, maxW);
      if (subtitle) {
        ctx.fillStyle = "#cbd5e1";
        ctx.font = "500 36px system-ui, -apple-system, sans-serif";
        ctx.fillText(subtitle, canvas.width / 2, 260, maxW);
      }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const geo = new THREE.PlaneGeometry(Math.max(0.8, e.width * 0.93), Math.max(0.5, e.height * 0.74));
    const mat = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    const offset = e.depth * 0.165 + 0.025;
    mesh.position.set(
      e.x + Math.sin(e.rotationY) * offset,
      e.height * 0.59,
      e.z + Math.cos(e.rotationY) * offset,
    );
    mesh.rotation.y = e.rotationY;
    screenGroup.add(mesh);
    screenTextures.set(e.entityId, { sig, mesh, texture });
  }
  for (const [id, item] of screenTextures) {
    if (activeIds.has(id)) continue;
    screenGroup.remove(item.mesh);
    item.mesh.geometry.dispose();
    (item.mesh.material as THREE.Material).dispose();
    item.texture.dispose();
    screenTextures.delete(id);
  }
  mount.redraw();
}

function clearRouteGroup() {
  if (routeGroup && mount) {
    mount.overlayGroup.remove(routeGroup);
  }
  for (const d of routeDisposables) d.dispose();
  routeDisposables = [];
  routeGroup = null;
}

function rebuildGuideLine() {
  clearRouteGroup();
  if (!mount || !currentDoc || !props.entranceGuide) return;
  const resolved = resolveEntranceGuideRoute(currentDoc, props.entranceGuide, {}, props.document.room.roomId);
  if (resolved.points.length < 2) return;

  const group = new THREE.Group();
  const vecs = resolved.points.map((pt) => new THREE.Vector3(pt.x, 0.22, pt.z));
  const curve = new THREE.CatmullRomCurve3(vecs);
  const tubeGeo = new THREE.TubeGeometry(curve, Math.max(16, vecs.length * 6), 0.1, 8, false);
  const tubeMat = new THREE.MeshBasicMaterial({
    color: resolved.routed ? 0x0ea5e9 : 0x10b981,
    transparent: true,
    opacity: 0.9,
  });
  group.add(new THREE.Mesh(tubeGeo, tubeMat));
  routeDisposables.push(tubeGeo, tubeMat);

  const originGeo = new THREE.RingGeometry(0.32, 0.52, 20);
  const originMat = new THREE.MeshBasicMaterial({
    color: 0x10b981,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(originGeo, originMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(props.entranceGuide.fromX, 0.05, props.entranceGuide.fromZ);
  group.add(ring);
  routeDisposables.push(originGeo, originMat);

  mount.overlayGroup.add(group);
  routeGroup = group;
  mount.redraw();
}

function fitRoom(animate = true) {
  if (!mount) return;
  activeCameraMode.value = "overview";
  const { width, depth } = props.document.room;
  const fovRad = ((mount.camera.fov || 45) * Math.PI) / 180;
  const aspect = Math.max(0.3, mount.camera.aspect || 0.6);
  const halfH = Math.tan(fovRad / 2);
  const halfW = halfH * aspect;
  const dist = Math.max((width * 0.65) / halfW, (depth * 0.65) / halfH, 12);
  mount.setCamera(
    { x: width * 0.5, y: dist * 0.74, z: depth * 0.5 + dist * 0.66 },
    { x: width * 0.5, y: 0, z: depth * 0.5 },
    animate,
  );
}

function focusSeat(seatId: string) {
  if (!mount) return;
  activeCameraMode.value = "seat";
  mount.focus(seatId, true);
}

function focusZone(featureId: string) {
  if (!mount) return;
  const feature = props.document.features.find((f) => f.featureId === featureId);
  if (!feature) {
    fitRoom(true);
    return;
  }
  activeCameraMode.value = "overview";
  const span = Math.max(feature.width, feature.depth, 6);
  mount.setCamera(
    { x: feature.x, y: span * 0.85, z: feature.z + span * 0.85 },
    { x: feature.x, y: 0, z: feature.z },
    true,
  );
}

function stageView(seatId?: string | null) {
  if (!mount) return;
  const stage =
    props.document.entities.find((e) => e.kind === "STAGE") ??
    props.document.entities.find((e) => e.kind === "SCREEN");
  if (!stage) {
    fitRoom(true);
    return;
  }
  activeCameraMode.value = "stage";
  const targetSeat = seatId ? seatById.value.get(seatId) : props.mySeatId ? seatById.value.get(props.mySeatId) : undefined;
  const { width, depth } = props.document.room;
  const camX = targetSeat ? targetSeat.x : width * 0.5;
  const camZ = targetSeat ? targetSeat.z : depth * 0.85;
  const camY = targetSeat ? 1.35 : Math.max(4, depth * 0.32);
  mount.setCamera(
    { x: camX, y: camY, z: camZ },
    { x: stage.x, y: Math.max(0.8, stage.height * 0.65), z: stage.z },
    true,
  );
}

function zoomBy(factor: number) {
  if (!mount) return;
  const target = mount.controls.target;
  const pos = mount.camera.position;
  const offset = pos.clone().sub(target);
  const scale = factor > 0 ? 1 / factor : 1;
  offset.multiplyScalar(Math.max(0.4, Math.min(2.2, scale)));
  const len = offset.length();
  const minD = 3;
  const maxD = Math.max(props.document.room.width, props.document.room.depth, 20) * 2.5;
  if (len < minD) offset.setLength(minD);
  else if (len > maxD) offset.setLength(maxD);
  mount.setCamera(
    { x: target.x + offset.x, y: Math.max(1.2, target.y + offset.y), z: target.z + offset.z },
    { x: target.x, y: target.y, z: target.z },
    true,
  );
}

/**
 * 3D 筛选与禁用席着色（适配 @itagan/venue-three@0.50.0）：
 * - 禁用席交由 mountThreeVenue 的 `theme.seat.disabled.color` 统一兜底着色，避免硬编码覆盖；
 * - 浅色模式下默认空闲席 `#cbd5e1` 与地板几乎融为一体，这里显式提升 3D 空闲席对比度（`#8896a6`）；
 * - 图例筛选激活时使用逐席 `SeatVisualState.alpha` 弱化非匹配席位，清空筛选后恢复 `alpha: 1`。
 */
function buildFilteredSeatStates(
  baseStates: Map<string, SeatVisualState>,
): Map<string, SeatVisualState> {
  const next = new Map<string, SeatVisualState>();
  const availableColor = props.theme === "dark" ? "#94a3b8" : "#8896a6";
  for (const [id, state] of baseStates) {
    const seat = seatById.value.get(id);
    const isDisabled = state.colorKey === "disabled" || Boolean(seat?.disabled);
    const isAvailable = state.colorKey === "available";
    const muted = Boolean(props.legendFilter && seat && !seatMatchesLegendFilter(seat, props.legendFilter));
    const alpha = props.legendFilter ? (muted ? 0.22 : 1) : 1;
    if (isDisabled) {
      next.set(id, { alpha });
    } else if (isAvailable) {
      next.set(id, { ...state, color: availableColor, alpha });
    } else {
      next.set(id, { ...state, alpha });
    }
  }
  return next;
}

function resolveRoomShell(theme: "light" | "dark") {
  return theme === "dark"
    ? undefined
    : {
        floorColor: "#f1f5f9",
        gridColor: "#d5dde7",
        gridCenterColor: "#94a3b8",
        wallColor: "#cbd5e1",
        wallOpacity: 0.5,
        edgeColor: "#94a3b8",
        showEdges: true,
        hideNearWall: true,
      };
}

function mountScene() {
  if (!host.value || disposed) return;
  disposeScene();
  webglError.value = "";
  try {
    const { document: vDoc, seatStates } = buildH5VenueDocument(props.document, props.seats, {
      showZones: props.showZones,
    });
    currentDoc = vDoc;
    const assetsBundle = createRealisticFurnitureAssets();
    furnitureAssets = assetsBundle;
    const instance = mountThreeVenue(host.value, vDoc, {
      antialias: true,
      maxPixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      showRoom: true,
      hideNearWall: true,
      roomShell: resolveRoomShell(props.theme),
      occlusion: false,
      assets: assetsBundle.assets,
      assetKey: (source) => {
        if ("seatLabel" in source) return "banquet-chair";
        if (source.kind === "stage") return "stage";
        if (source.kind.startsWith("x-") && assetsBundle.assets.has(source.kind)) {
          return source.kind;
        }
        if (source.kind === "table") {
          const objType = source.appearance?.objectType;
          if (objType === "U_SHAPE" || objType === "CLASSROOM" || objType === "VIP_SOFA") {
            return undefined;
          }
          return source.appearance?.tableShape === "circle" ? "round-table" : "rect-table";
        }
        return undefined;
      },
      entityMaterial: (entity) => {
        if (entity.kind === "stage") return assetsBundle.stageMaterial;
        if (entity.kind === "table") {
          const objType = entity.appearance?.objectType;
          if (objType === "U_SHAPE" || objType === "CLASSROOM" || objType === "VIP_SOFA") {
            return assetsBundle.partMaterial;
          }
        }
        return undefined;
      },
      theme: {
        seat: {
          disabled: {
            color: "#334155",
          },
        },
      },
      lighting: props.theme === "dark" ? "dark" : "light",
      ariaLabel: "移动会场 3D 立体席位图",
      input: {
        enabled: () => !disposed,
        mouseTapSlop: 6,
      },
      onContextLost: () => {
        if (disposed) return;
        webglError.value = "3D 图形上下文已丢失，已回退 2D 视图。";
        emit("failed", webglError.value);
      },
      onPickTarget: (hit) => {
        if (disposed) return;
        if (hit.kind === "seat") {
          emit("selectSeat", hit.id);
        } else if (hit.kind === "marker" && hit.anchor.kind === "seat") {
          emit("selectSeat", hit.anchor.id);
        } else {
          emit("selectSeat", null);
        }
      },
      onRender: () => {
        syncProjectedMarkers();
      },
    });
    mount = instance;
    sceneSync = createSceneSync(instance);
    sceneSync.seatStates.update(buildFilteredSeatStates(seatStates));
    syncMarkersAndSelection();
    syncScreens();
    rebuildGuideLine();
    fitRoom(false);
    if (props.selectedSeatId) {
      focusSeat(props.selectedSeatId);
    }
  } catch (err) {
    disposeScene();
    const message = err instanceof Error ? err.message : "3D 视图初始化失败";
    webglError.value = message;
    emit("failed", message);
  }
}

function disposeScene() {
  clearRouteGroup();
  clearScreens();
  sceneSync?.reset();
  sceneSync = null;
  currentDoc = null;
  markers.value = [];
  featureLabels.value = [];
  if (mount) {
    mount.dispose();
    mount = null;
  }
  if (furnitureAssets) {
    furnitureAssets.dispose();
    furnitureAssets = null;
  }
}

onMounted(() => {
  mountScene();
});

onBeforeUnmount(() => {
  disposed = true;
  disposeScene();
});

watch(
  () => [props.document, props.showZones],
  () => {
    mountScene();
  },
);

watch(
  () => [props.theme, props.eventTitle],
  (next, prev) => {
    if (!mount) return;
    const theme = next[0] as "light" | "dark";
    if (theme !== prev?.[0]) {
      mount.setLighting(theme === "dark" ? "dark" : "light");
      const shell = resolveRoomShell(theme);
      if (shell) mount.setRoomShellOptions(shell);
      if (sceneSync) {
        const baseStates = new Map<string, SeatVisualState>(
          props.seats.map((seat) => [seat.seatId, { colorKey: seatColorKey(seat) }]),
        );
        sceneSync.seatStates.update(buildFilteredSeatStates(baseStates));
      }
    }
    syncScreens();
  },
);

watch(
  () => [props.seats, props.legendFilter],
  () => {
    if (!mount || !sceneSync) return;
    // 直接映射四态避免切换图例筛选时全量重建 VenueDocument
    const baseStates = new Map<string, SeatVisualState>(
      props.seats.map((seat) => [seat.seatId, { colorKey: seatColorKey(seat) }]),
    );
    sceneSync.seatStates.update(buildFilteredSeatStates(baseStates));
  },
);

watch(
  () => [props.selectedSeatId, props.mySeatId, props.peerSeatIds, props.swapSourceSeatId, props.highlightedSeatIds],
  () => {
    syncMarkersAndSelection();
  },
);

watch(
  () => [props.entranceGuide, props.selectedSeatId],
  () => {
    rebuildGuideLine();
  },
);

defineExpose({
  fitRoom,
  focusSeat,
  focusZone,
  stageView,
  zoomBy,
  switchFloor,
  showMinimap: false,
});
</script>

<template>
  <section
    ref="host"
    class="h5-canvas-3d"
    :class="theme === 'dark' ? 'theme-dark' : 'theme-light'"
    aria-label="移动会场 3D 立体席位图"
    data-h5-renderer="three-3d"
    :data-h5-camera-mode="activeCameraMode"
    :data-h5-seat-count="seats.length"
    :data-h5-selected-seat="selectedSeatId || ''"
    :data-h5-my-seat="mySeatId || ''"
  >
    <div v-if="featureLabels.length" class="h5-3d-feature-labels" aria-hidden="true">
      <span
        v-for="label in featureLabels"
        :key="label.id"
        class="h5-3d-feature-label"
        :data-feature-label="label.id"
        :style="{ left: `${label.x}px`, top: `${label.y}px` }"
      >{{ label.text }}</span>
    </div>
    <div v-if="markers.length" class="h5-3d-labels" aria-hidden="true">
      <span
        v-for="marker in markers"
        :key="marker.id"
        class="h5-3d-label"
        :class="marker.id === 'personal' ? 'mine' : marker.id === 'source' ? 'source' : 'table'"
        :style="{ left: `${marker.x}px`, top: `${marker.y}px` }"
      >{{ marker.label }}</span>
    </div>
    <div v-if="webglError" class="h5-3d-error">{{ webglError }}</div>
  </section>
</template>

<style scoped>
.h5-canvas-3d {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  touch-action: none;
}

.h5-canvas-3d :deep(canvas) {
  width: 100%;
  height: 100%;
  display: block;
}

.h5-3d-feature-labels {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 2;
}

.h5-3d-feature-label {
  position: absolute;
  transform: translate(-50%, -50%);
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  line-height: 15px;
  white-space: nowrap;
  color: #1e293b;
  background: rgba(255, 255, 255, 0.84);
  border: 1px solid rgba(100, 116, 139, 0.28);
}

.theme-dark .h5-3d-feature-label {
  color: #e2e8f0;
  background: rgba(15, 23, 42, 0.76);
  border-color: rgba(148, 163, 184, 0.35);
}

.h5-3d-labels {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 4;
}

.h5-3d-label {
  position: absolute;
  transform: translate(-50%, -100%);
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.22);
}

.h5-3d-label.mine {
  background: #e11d48;
  color: #ffffff;
}

.h5-3d-label.source {
  background: #f59e0b;
  color: #ffffff;
}

.h5-3d-label.table {
  background: rgba(15, 23, 42, 0.85);
  color: #f8fafc;
}

.h5-3d-error {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 20px;
  font-size: 13px;
  color: #b91c1c;
  background: rgba(254, 242, 242, 0.9);
}
</style>
