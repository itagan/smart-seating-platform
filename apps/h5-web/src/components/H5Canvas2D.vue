<script setup lang="ts">
import { Application, Container, Graphics } from "pixi.js";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { interpolateCamera2D, type CameraState2D } from "../lib/camera-tween";
import {
  buildSeatSpatialGrid,
  gridStep,
  isVipPerson,
  maxZoomForRoom,
  pickNearestSeatFromGrid,
  seatMatchesLegendFilter,
  type EntranceGuide,
  type LegendFilter,
  type ProjectedSeat,
} from "../lib/seating-projection";
import type { VenueSceneDocument } from "../types/seating";

type ProjectedLabel = Readonly<{
  key: string;
  x: number;
  y: number;
  text: string;
  kind: "zone" | "feature" | "entity" | "seat" | "selected" | "mine";
}>;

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
    /** 移动端底部抽屉打开时预留的底部安全像素高度，避免聚焦/适应全场落到抽屉后面。 */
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
}>();

const host = ref<HTMLElement>();
const minimapCanvas = ref<HTMLCanvasElement>();
const size = ref({ width: 0, height: 0 });
const camera = ref({ x: 0, z: 0, scale: 10 });
const rendererKind = ref<"pixi" | "fallback-2d">("pixi");

let pixiApp: Application | null = null;
let sceneLayer: Graphics | null = null;
let seatLayer: Graphics | null = null;
let overlayLayer: Graphics | null = null;
let fallbackCanvas: HTMLCanvasElement | null = null;
let minimapCacheCanvas: HTMLCanvasElement | null = null;
let minimapCacheKey = "";
let resizeObserver: ResizeObserver | undefined;
let drawQueued = 0;
let cameraTweenRaf = 0;

/** 触摸与鼠标指针追踪，支持单指拖动平移、双指捏合缩放和点击容差选座。 */
const pointers = new Map<number, { x: number; y: number }>();
let pointerOrigin: { x: number; y: number; moved: boolean } | null = null;
let lastPinch: { distance: number; centerX: number; centerY: number } | null = null;

/** 为万席级会场构建 O(1) 空间散列检索索引，保证点击拾取亚毫秒完成。 */
const spatialGrid = computed(() => buildSeatSpatialGrid(props.seats, 4));
const peerSet = computed(() => new Set(props.peerSeatIds ?? []));
const highlightedSet = computed(() => new Set(props.highlightedSeatIds ?? []));

const maxZoomFactor = computed(() =>
  maxZoomForRoom(props.document.room.width, props.document.room.depth),
);

function baseFitScale(): number {
  const { width, height } = size.value;
  if (!width || !height) return 10;
  const inset = Math.min(height * 0.65, Math.max(0, props.bottomInset ?? 0));
  const padW = Math.max(width - 42, 120);
  const padH = Math.max(height - inset - 42, 100);
  return Math.min(padW / props.document.room.width, padH / props.document.room.depth);
}

const zoomPercent = computed(() =>
  Math.max(25, Math.round((camera.value.scale / Math.max(0.01, baseFitScale())) * 100)),
);

const showMinimap = computed(
  () => zoomPercent.value >= 155 && size.value.width >= 260 && size.value.height >= 260,
);

defineExpose({ fitRoom, focusSeat, focusZone, zoomBy, showMinimap });

function clampScale(nextScale: number): number {
  const fit = baseFitScale();
  return Math.max(fit * 0.4, Math.min(fit * maxZoomFactor.value, nextScale));
}

function visibleCenterY(): number {
  const { height } = size.value;
  const inset = Math.min(height * 0.65, Math.max(0, props.bottomInset ?? 0));
  return Math.max(40, (height - inset) / 2);
}

function cancelCameraTween() {
  if (!cameraTweenRaf) return;
  cancelAnimationFrame(cameraTweenRaf);
  cameraTweenRaf = 0;
}

/**
 * 以 260ms 三次缓出平移动画切换 2D 视口（居中 + 对数缩放）；
 * 初次加载、小地图拖拽或滚轮/捏合缩放传 smooth=false 立即生效，并在触控介入时立刻中断补间。
 */
function animateCameraTo(target: CameraState2D, smooth = true) {
  cancelCameraTween();
  const { width, height } = size.value;
  if (!smooth || !width || !height) {
    camera.value = target;
    return;
  }
  const from = { ...camera.value };
  const startMs = performance.now();
  const durationMs = 260;

  const tick = (now: number) => {
    const elapsed = now - startMs;
    const progress = elapsed / durationMs;
    camera.value = interpolateCamera2D(from, target, progress, width, height);
    if (progress < 1) {
      cameraTweenRaf = requestAnimationFrame(tick);
    } else {
      cameraTweenRaf = 0;
      camera.value = target;
    }
  };
  cameraTweenRaf = requestAnimationFrame(tick);
}

function fitRoom(smooth = true) {
  const { width, height } = size.value;
  if (!width || !height) return;
  const scale = baseFitScale();
  const room = props.document.room;
  animateCameraTo(
    {
      x: room.width / 2 - width / (2 * scale),
      z: room.depth / 2 - visibleCenterY() / scale,
      scale,
    },
    smooth,
  );
}

function focusWorldPoint(worldX: number, worldZ: number, targetScale?: number, smooth = true) {
  const { width, height } = size.value;
  if (!width || !height) return;
  const scale = clampScale(targetScale ?? Math.max(camera.value.scale, baseFitScale() * 2.8));
  animateCameraTo(
    {
      x: worldX - width / (2 * scale),
      z: worldZ - visibleCenterY() / scale,
      scale,
    },
    smooth,
  );
}

function focusSeat(seatId: string, smooth = true) {
  const seat = props.seats.find(item => item.seatId === seatId);
  if (!seat) return;
  const targetScale = props.seats.length >= 2000
    ? Math.max(camera.value.scale, Math.max(baseFitScale() * 8, 18))
    : Math.max(camera.value.scale, Math.max(baseFitScale() * 3.2, 24));
  focusWorldPoint(seat.x, seat.z, targetScale, smooth);
}

function focusZone(featureId: string, smooth = true) {
  const feature = props.document.features.find(item => item.featureId === featureId);
  if (!feature) {
    fitRoom(smooth);
    return;
  }
  const { width, height } = size.value;
  if (!width || !height) return;
  const inset = Math.min(height * 0.65, Math.max(0, props.bottomInset ?? 0));
  const fitScale = Math.min(
    Math.max(width - 56, 120) / Math.max(1, feature.width),
    Math.max(height - inset - 56, 100) / Math.max(1, feature.depth),
  );
  focusWorldPoint(feature.x, feature.z, fitScale, smooth);
}

function zoomBy(factor: number, clientX?: number, clientY?: number, smooth = clientX === undefined && clientY === undefined) {
  const rect = host.value?.getBoundingClientRect();
  const px = clientX !== undefined && rect ? clientX - rect.left : size.value.width / 2;
  const pz = clientY !== undefined && rect ? clientY - rect.top : size.value.height / 2;
  const old = camera.value;
  const worldX = old.x + px / old.scale;
  const worldZ = old.z + pz / old.scale;
  const nextScale = clampScale(old.scale * factor);
  animateCameraTo(
    {
      x: worldX - px / nextScale,
      z: worldZ - pz / nextScale,
      scale: nextScale,
    },
    smooth,
  );
}

function screenToWorld(clientX: number, clientY: number): { x: number; z: number } | null {
  const rect = host.value?.getBoundingClientRect();
  if (!rect) return null;
  const sx = clientX - rect.left;
  const sy = clientY - rect.top;
  return {
    x: camera.value.x + sx / camera.value.scale,
    z: camera.value.z + sy / camera.value.scale,
  };
}

function worldToScreen(worldX: number, worldZ: number): { x: number; y: number } {
  return {
    x: (worldX - camera.value.x) * camera.value.scale,
    y: (worldZ - camera.value.z) * camera.value.scale,
  };
}

function seatColorHex(seat: ProjectedSeat): number {
  const isDark = props.theme === "dark";
  if (seat.disabled) return isDark ? 0x475569 : 0xcbd5e1;
  if (seat.locked) return 0xf59e0b;
  if (seat.person) {
    return isVipPerson(seat.person.vipLevel) ? 0x3b82f6 : 0x10b981;
  }
  return isDark ? 0x94a3b8 : 0xffffff;
}

function seatStrokeHex(seat: ProjectedSeat): number {
  const isDark = props.theme === "dark";
  if (seat.disabled) return isDark ? 0x334155 : 0x94a3b8;
  if (seat.locked) return 0xb45309;
  if (seat.person) {
    return isVipPerson(seat.person.vipLevel) ? 0x1d4ed8 : 0x059669;
  }
  return isDark ? 0x64748b : 0x64748b;
}

function drawRotatedBox(
  g: Graphics,
  cx: number,
  cz: number,
  w: number,
  d: number,
  rotationY: number,
  fill: number,
  fillAlpha: number,
  stroke: number,
  strokeWidth: number,
) {
  const cos = Math.cos(rotationY);
  const sin = Math.sin(rotationY);
  const hw = w / 2;
  const hd = d / 2;
  const corners = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ].map(([lx, lz]) => worldToScreen(cx + cos * lx + sin * lz, cz - sin * lx + cos * lz));
  g.poly(corners.flatMap(pt => [pt.x, pt.y]), true);
  g.fill({ color: fill, alpha: fillAlpha });
  if (strokeWidth > 0) {
    g.stroke({ color: stroke, width: strokeWidth });
  }
}

function renderPixi() {
  if (!sceneLayer || !seatLayer || !overlayLayer || !size.value.width || !size.value.height) return;
  const isDark = props.theme === "dark";
  const room = props.document.room;
  const { scale } = camera.value;
  sceneLayer.clear();
  seatLayer.clear();
  overlayLayer.clear();

  // 1. 场馆地坪与自适应米制网格
  const topLeft = worldToScreen(0, 0);
  const bottomRight = worldToScreen(room.width, room.depth);
  const rw = bottomRight.x - topLeft.x;
  const rd = bottomRight.y - topLeft.y;
  sceneLayer.rect(topLeft.x, topLeft.y, rw, rd);
  sceneLayer.fill({ color: isDark ? 0x121826 : 0xffffff, alpha: 1 });
  sceneLayer.stroke({ color: isDark ? 0x334155 : 0x64748b, width: 1.75 });

  const step = gridStep(1 / Math.max(0.05, scale));
  for (let gx = step; gx < room.width; gx += step) {
    const p1 = worldToScreen(gx, 0);
    const p2 = worldToScreen(gx, room.depth);
    sceneLayer.moveTo(p1.x, p1.y).lineTo(p2.x, p2.y);
  }
  for (let gz = step; gz < room.depth; gz += step) {
    const p1 = worldToScreen(0, gz);
    const p2 = worldToScreen(room.width, gz);
    sceneLayer.moveTo(p1.x, p1.y).lineTo(p2.x, p2.y);
  }
  sceneLayer.stroke({ color: isDark ? 0x1e293b : 0xe8eef7, width: 1 });

  // 2. 空间分区与出入口（支持通过浮动开关控制分区遮罩显隐）
  for (const feature of props.document.features) {
    const tl = worldToScreen(feature.x - feature.width / 2, feature.z - feature.depth / 2);
    const fw = Math.max(4, feature.width * scale);
    const fd = Math.max(4, feature.depth * scale);
    if (feature.kind === "ZONE") {
      if (!props.showZones) continue;
      const active = props.activeZoneId === feature.featureId;
      sceneLayer.roundRect(tl.x, tl.y, fw, fd, 8);
      sceneLayer.fill({
        color: isDark ? (active ? 0x2563eb : 0x1e293b) : active ? 0x3b82f6 : 0xeff6ff,
        alpha: active ? (isDark ? 0.28 : 0.16) : isDark ? 0.35 : 0.45,
      });
      sceneLayer.stroke({ color: active ? 0x3b82f6 : isDark ? 0x3b82f6 : 0x93c5fd, width: active ? 2 : 1, alpha: isDark ? 0.4 : 0.9 });
    } else if (feature.kind === "ENTRANCE") {
      sceneLayer.roundRect(tl.x, tl.y, fw, fd, 4);
      sceneLayer.fill({ color: isDark ? 0x065f46 : 0xdcfce7, alpha: 0.92 });
      sceneLayer.stroke({ color: 0x10b981, width: 1.5 });
    } else if (feature.kind === "CHANNEL") {
      sceneLayer.rect(tl.x, tl.y, fw, fd);
      sceneLayer.fill({ color: isDark ? 0x1e293b : 0xf8fafc, alpha: 0.55 });
      sceneLayer.stroke({ color: isDark ? 0x334155 : 0xcbd5e1, width: 1 });
    } else if (feature.kind === "COLUMN") {
      sceneLayer.rect(tl.x, tl.y, fw, fd);
      sceneLayer.fill({ color: isDark ? 0x64748b : 0x94a3b8, alpha: 0.85 });
    } else if (feature.kind === "EMERGENCY_EXIT") {
      sceneLayer.roundRect(tl.x, tl.y, fw, fd, 4);
      sceneLayer.fill({ color: isDark ? 0x064e3b : 0xd1fae5, alpha: 0.88 });
      sceneLayer.stroke({ color: 0x059669, width: 1.5 });
    } else {
      sceneLayer.rect(tl.x, tl.y, fw, fd);
      sceneLayer.fill({ color: 0xef4444, alpha: isDark ? 0.25 : 0.35 });
      sceneLayer.stroke({ color: 0xf87171, width: 1 });
    }
  }

  // 3. 桌体、看台排框与舞台设施（千件以上实体缩放过小时省略次要边框以保持流畅）
  const denseOverview = props.document.entities.length > 150 && scale < 4.5;
  for (const entity of props.document.entities) {
    const center = worldToScreen(entity.x, entity.z);
    if (entity.kind === "ROUND_TABLE") {
      sceneLayer.ellipse(center.x, center.y, (entity.width / 2) * scale, (entity.depth / 2) * scale);
      sceneLayer.fill({ color: isDark ? 0x263147 : 0xf1f5f9, alpha: 0.95 });
      sceneLayer.stroke({ color: isDark ? 0x475569 : 0x94a3b8, width: 1.1 });
    } else if (entity.kind === "STAGE" || entity.kind === "SCREEN" || entity.kind === "PODIUM" || entity.kind === "AV_BOOTH" || entity.kind === "CAMERA_SPOT" || entity.kind === "RECEPTION_DESK") {
      drawRotatedBox(
        sceneLayer,
        entity.x,
        entity.z,
        entity.width,
        entity.depth,
        entity.rotationY,
        entity.kind === "SCREEN" ? 0x1e293b : isDark ? 0x334155 : 0xe2e8f0,
        0.95,
        isDark ? 0x64748b : 0x475569,
        1.4,
      );
    } else if (!denseOverview) {
      drawRotatedBox(
        sceneLayer,
        entity.x,
        entity.z,
        entity.width,
        entity.depth,
        entity.rotationY,
        isDark ? 0x1e293b : 0xf8fafc,
        0.55,
        isDark ? 0x334155 : 0xcbd5e1,
        entity.kind === "THEATER" ? 0.7 : 1.1,
      );
    }
  }

  // 4. 批量绘制视口内席位（万席远景按轻量化几何提速并支持图例过滤高亮）
  const seatRadiusPx = Math.max(1.9, Math.min(12, 0.21 * scale));
  const useLightRect = seatRadiusPx < 3.4;
  const viewMinX = camera.value.x - 1.5;
  const viewMaxX = camera.value.x + size.value.width / scale + 1.5;
  const viewMinZ = camera.value.z - 1.5;
  const viewMaxZ = camera.value.z + size.value.height / scale + 1.5;

  for (const seat of props.seats) {
    if (seat.x < viewMinX || seat.x > viewMaxX || seat.z < viewMinZ || seat.z > viewMaxZ) continue;
    const pt = worldToScreen(seat.x, seat.z);
    const zoneDimmed = Boolean(props.activeZoneId && seat.zoneId !== props.activeZoneId);
    const filterMatch = seatMatchesLegendFilter(seat, props.legendFilter ?? null);
    const dimmed = zoneDimmed || !filterMatch;
    const drawSize = dimmed && props.legendFilter ? Math.max(1.3, seatRadiusPx * 0.52) : seatRadiusPx;
    const alpha = dimmed ? 0.24 : 0.96;

    if (useLightRect) {
      seatLayer.rect(pt.x - drawSize, pt.y - drawSize, drawSize * 2, drawSize * 2);
      seatLayer.fill({ color: seatColorHex(seat), alpha });
    } else {
      seatLayer.circle(pt.x, pt.y, drawSize);
      seatLayer.fill({ color: seatColorHex(seat), alpha });
      seatLayer.stroke({
        color: seatStrokeHex(seat),
        width: drawSize >= 5 ? 1.2 : 0.75,
        alpha: dimmed ? 0.3 : 1,
      });
    }

    if (seat.seatId === props.mySeatId) {
      overlayLayer.circle(pt.x, pt.y, Math.max(6, seatRadiusPx + 6));
      overlayLayer.stroke({ color: 0xff3366, width: 2.8 });
      overlayLayer.circle(pt.x, pt.y, Math.max(10, seatRadiusPx + 11));
      overlayLayer.stroke({ color: 0xff3366, width: 1.4, alpha: 0.45 });
    } else if (peerSet.value.has(seat.seatId)) {
      overlayLayer.circle(pt.x, pt.y, Math.max(4.5, seatRadiusPx + 4));
      overlayLayer.stroke({ color: 0x06b6d4, width: 2 });
    }

    if (
      seat.seatId !== props.mySeatId &&
      (seat.seatId === props.selectedSeatId ||
        seat.seatId === props.swapSourceSeatId ||
        highlightedSet.value.has(seat.seatId))
    ) {
      const ringColor = seat.seatId === props.swapSourceSeatId ? 0xd97706 : 0x3b82f6;
      overlayLayer.circle(pt.x, pt.y, Math.max(5, seatRadiusPx + 5));
      overlayLayer.stroke({ color: ringColor, width: 2.5 });
    }
  }

  // 5. 入口到目标席位的粉色虚线路径指引
  if (props.entranceGuide) {
    const from = worldToScreen(props.entranceGuide.fromX, props.entranceGuide.fromZ);
    const to = worldToScreen(props.entranceGuide.toX, props.entranceGuide.toZ);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length > 6) {
      const stepPx = 10;
      for (let dist = 0; dist < length; dist += stepPx * 2) {
        const t0 = dist / length;
        const t1 = Math.min(1, (dist + stepPx) / length);
        overlayLayer.moveTo(from.x + dx * t0, from.y + dy * t0).lineTo(from.x + dx * t1, from.y + dy * t1);
      }
      overlayLayer.stroke({ color: 0xff3366, width: 2.4, alpha: 0.92 });
      overlayLayer.circle(from.x, from.y, 5.5).fill({ color: 0x10b981 });
      overlayLayer.circle(from.x, from.y, 5.5).stroke({ color: 0xffffff, width: 1.5 });
    }
  }
}

function renderFallbackCanvas() {
  const canvas = fallbackCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx || !size.value.width || !size.value.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(size.value.width * dpr);
  canvas.height = Math.round(size.value.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.value.width, size.value.height);

  const isDark = props.theme === "dark";
  const room = props.document.room;
  const tl = worldToScreen(0, 0);
  const br = worldToScreen(room.width, room.depth);
  ctx.fillStyle = isDark ? "#121826" : "#ffffff";
  ctx.strokeStyle = isDark ? "#334155" : "#64748b";
  ctx.lineWidth = 1.5;
  ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

  const r = Math.max(2, Math.min(11, 0.21 * camera.value.scale));
  for (const seat of props.seats) {
    const pt = worldToScreen(seat.x, seat.z);
    if (pt.x < -8 || pt.y < -8 || pt.x > size.value.width + 8 || pt.y > size.value.height + 8) continue;
    const filterMatch = seatMatchesLegendFilter(seat, props.legendFilter ?? null);
    ctx.globalAlpha = filterMatch ? 0.96 : 0.22;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, filterMatch ? r : r * 0.55, 0, Math.PI * 2);
    ctx.fillStyle = seat.disabled
      ? "#94a3b8"
      : seat.locked
        ? "#f59e0b"
        : seat.person
          ? isVipPerson(seat.person.vipLevel)
            ? "#3b82f6"
            : "#10b981"
          : isDark
            ? "#64748b"
            : "#ffffff";
    ctx.fill();
    if (seat.seatId === props.mySeatId) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#ff3366";
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

/** 局部放大后绘制左上角鸟瞰小地图，点击可快速跳转。 */
function renderMinimap() {
  const canvas = minimapCanvas.value;
  if (!canvas || !showMinimap.value) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  const room = props.document.room;
  const pad = 6;
  const k = Math.min((W - pad * 2) / room.width, (H - pad * 2) / room.depth);
  const ox = (W - room.width * k) / 2;
  const oy = (H - room.depth * k) / 2;

  const key = `${props.document.sceneId}:${props.seats.length}:${props.theme}:${props.legendFilter ?? ""}`;
  if (minimapCacheKey !== key || !minimapCacheCanvas) {
    minimapCacheKey = key;
    minimapCacheCanvas = minimapCacheCanvas ?? document.createElement("canvas");
    minimapCacheCanvas.width = W;
    minimapCacheCanvas.height = H;
    const g = minimapCacheCanvas.getContext("2d");
    if (g) {
      g.clearRect(0, 0, W, H);
      g.fillStyle = props.theme === "dark" ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)";
      g.fillRect(ox, oy, room.width * k, room.depth * k);
      for (const seat of props.seats) {
        g.fillStyle = seat.disabled
          ? "#94a3b8"
          : seat.locked
            ? "#f59e0b"
            : seat.person
              ? isVipPerson(seat.person.vipLevel)
                ? "#3b82f6"
                : "#10b981"
              : "#cbd5e1";
        g.fillRect(ox + seat.x * k - 1, oy + seat.z * k - 1, 2, 2);
      }
    }
  }

  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(minimapCacheCanvas, 0, 0);
  if (props.mySeatId) {
    const me = props.seats.find(s => s.seatId === props.mySeatId);
    if (me) {
      ctx.fillStyle = "#ff3366";
      ctx.beginPath();
      ctx.arc(ox + me.x * k, oy + me.z * k, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const s = camera.value.scale;
  ctx.strokeStyle = "#ff3366";
  ctx.lineWidth = 2;
  ctx.strokeRect(
    ox + camera.value.x * k,
    oy + camera.value.z * k,
    (size.value.width / s) * k,
    (size.value.height / s) * k,
  );
}

function jumpFromMinimap(event: PointerEvent) {
  const canvas = minimapCanvas.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const room = props.document.room;
  const W = canvas.width;
  const H = canvas.height;
  const pad = 6;
  const k = Math.min((W - pad * 2) / room.width, (H - pad * 2) / room.depth);
  const ox = (W - room.width * k) / 2;
  const oy = (H - room.depth * k) / 2;
  const wx = (((event.clientX - rect.left) / rect.width) * W - ox) / k;
  const wz = (((event.clientY - rect.top) / rect.height) * H - oy) / k;
  focusWorldPoint(wx, wz, camera.value.scale, false);
}

function scheduleDraw() {
  if (drawQueued) return;
  drawQueued = requestAnimationFrame(() => {
    drawQueued = 0;
    if (rendererKind.value === "pixi") renderPixi();
    else renderFallbackCanvas();
    renderMinimap();
  });
}

const visibleLabels = computed<ProjectedLabel[]>(() => {
  const { width, height } = size.value;
  const { scale } = camera.value;
  if (!width || !height) return [];
  const items: ProjectedLabel[] = [];
  const rightMargin = width <= 520 ? 64 : 16;
  const fits = (x: number, y: number) => x >= 12 && y >= 8 && x <= width - rightMargin && y <= height - 8;

  for (const feature of props.document.features) {
    if (feature.kind === "ZONE" && !props.showZones) continue;
    if (feature.kind === "EMERGENCY_EXIT" && scale < 10) continue;
    if (feature.kind !== "ZONE" && feature.kind !== "ENTRANCE" && feature.kind !== "EMERGENCY_EXIT") continue;
    const pt = worldToScreen(feature.x, feature.kind === "ZONE" ? feature.z - feature.depth / 2 : feature.z);
    const y = feature.kind === "ZONE" ? pt.y + 14 : pt.y - 12;
    if (fits(pt.x, y)) {
      items.push({ key: `f:${feature.featureId}`, x: pt.x, y, text: feature.name, kind: feature.kind === "ZONE" ? "zone" : "feature" });
    }
  }

  for (const entity of props.document.entities) {
    const isEquip = !entity.anchors.length;
    if (!isEquip && scale < 16) continue;
    const pt = worldToScreen(entity.x, entity.z);
    // 主屏幕常紧贴主舞台后方，缩略视图下将屏幕标签上移避免与舞台标签重叠。
    const y = entity.kind === "SCREEN" ? pt.y - 14 : pt.y;
    if (fits(pt.x, y)) {
      items.push({ key: `e:${entity.entityId}`, x: pt.x, y, text: entity.name, kind: isEquip ? "feature" : "entity" });
    }
    if (items.length > 52) break;
  }

  const prioritized = new Set<string>(props.highlightedSeatIds ?? []);
  if (props.selectedSeatId) prioritized.add(props.selectedSeatId);
  if (props.swapSourceSeatId) prioritized.add(props.swapSourceSeatId);
  if (props.mySeatId) prioritized.add(props.mySeatId);

  for (const seat of props.seats) {
    const isMine = seat.seatId === props.mySeatId;
    const important = isMine || prioritized.has(seat.seatId);
    if (!important && scale < 28) continue;
    const pt = worldToScreen(seat.x, seat.z);
    if (!fits(pt.x, pt.y)) continue;
    items.push({
      key: `s:${seat.seatId}`,
      x: pt.x,
      y: pt.y - (isMine ? 28 : important ? 18 : 11),
      text: isMine
        ? `我 · ${seat.person?.name ?? seat.code}`
        : important && seat.person
          ? `${seat.person.name} · ${seat.code}`
          : seat.person
            ? seat.person.name
            : seat.code,
      kind: isMine ? "mine" : important ? "selected" : "seat",
    });
    if (items.length >= 68) break;
  }
  return items;
});

function hitSeatAt(clientX: number, clientY: number): ProjectedSeat | null {
  const world = screenToWorld(clientX, clientY);
  if (!world) return null;
  const maxDistanceMeters = Math.max(0.45, 22 / Math.max(1, camera.value.scale));
  return pickNearestSeatFromGrid(spatialGrid.value, world.x, world.z, maxDistanceMeters);
}

/**
 * 命中桌体中心范围（支持旋转矩形桌与圆桌），便于在移动端直接点击桌体查看整桌汇总与批量锁定。
 */
function hitTableAt(clientX: number, clientY: number) {
  const world = screenToWorld(clientX, clientY);
  if (!world) return null;
  for (const entity of props.document.entities) {
    if (!entity.anchors.length) continue;
    const dx = world.x - entity.x;
    const dz = world.z - entity.z;
    const cos = Math.cos(entity.rotationY);
    const sin = Math.sin(entity.rotationY);
    const localX = cos * dx - sin * dz;
    const localZ = sin * dx + cos * dz;
    const hw = Math.max(0.5, entity.width / 2);
    const hd = Math.max(0.5, entity.depth / 2);
    if (entity.kind === "ROUND_TABLE") {
      if ((localX / hw) ** 2 + (localZ / hd) ** 2 <= 1) return entity;
    } else if (Math.abs(localX) <= hw && Math.abs(localZ) <= hd) {
      return entity;
    }
  }
  return null;
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 && event.pointerType === "mouse") return;
  const target = event.target as Node | null;
  if (target && target !== host.value && target !== pixiApp?.canvas && target !== fallbackCanvas) {
    return;
  }
  cancelCameraTween();
  host.value?.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size === 1) {
    pointerOrigin = { x: event.clientX, y: event.clientY, moved: false };
    lastPinch = null;
  } else if (pointers.size === 2) {
    const [a, b] = Array.from(pointers.values());
    lastPinch = {
      distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      centerX: (a.x + b.x) / 2,
      centerY: (a.y + b.y) / 2,
    };
    if (pointerOrigin) pointerOrigin.moved = true;
  }
}

function onPointerMove(event: PointerEvent) {
  const prev = pointers.get(event.pointerId);
  if (!prev) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (pointers.size === 2 && lastPinch) {
    const [a, b] = Array.from(pointers.values());
    const dist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    const centerX = (a.x + b.x) / 2;
    const centerY = (a.y + b.y) / 2;
    const dx = centerX - lastPinch.centerX;
    const dy = centerY - lastPinch.centerY;
    camera.value = {
      ...camera.value,
      x: camera.value.x - dx / camera.value.scale,
      z: camera.value.z - dy / camera.value.scale,
    };
    zoomBy(dist / lastPinch.distance, centerX, centerY);
    lastPinch = { distance: dist, centerX, centerY };
    return;
  }

  if (pointers.size === 1) {
    const dx = event.clientX - prev.x;
    const dy = event.clientY - prev.y;
    if (pointerOrigin && Math.hypot(event.clientX - pointerOrigin.x, event.clientY - pointerOrigin.y) > 5) {
      pointerOrigin.moved = true;
    }
    if (pointerOrigin?.moved) {
      camera.value = {
        ...camera.value,
        x: camera.value.x - dx / camera.value.scale,
        z: camera.value.z - dy / camera.value.scale,
      };
    }
  }
}

function onPointerUp(event: PointerEvent) {
  if (!pointers.has(event.pointerId)) return;
  const wasSingleTap = pointers.size === 1 && pointerOrigin && !pointerOrigin.moved;
  pointers.delete(event.pointerId);
  if (pointers.size < 2) lastPinch = null;
  if (wasSingleTap) {
    const hit = hitSeatAt(event.clientX, event.clientY);
    if (hit) {
      emit("selectSeat", hit.seatId);
    } else if (!props.swapSourceSeatId) {
      const table = hitTableAt(event.clientX, event.clientY);
      if (table) emit("selectTable", table.entityId);
      else emit("selectSeat", null);
    } else {
      emit("selectSeat", null);
    }
  }
  if (pointers.size === 0) pointerOrigin = null;
}

function onWheel(event: WheelEvent) {
  event.preventDefault();
  cancelCameraTween();
  zoomBy(event.deltaY < 0 ? 1.14 : 1 / 1.14, event.clientX, event.clientY, false);
}

onMounted(async () => {
  const el = host.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  size.value = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };

  resizeObserver = new ResizeObserver(entries => {
    const box = entries[0]?.contentRect;
    if (!box) return;
    const first = !size.value.width || !size.value.height;
    size.value = { width: Math.max(1, box.width), height: Math.max(1, box.height) };
    pixiApp?.renderer.resize(size.value.width, size.value.height);
    if (first) fitRoom(false);
    scheduleDraw();
  });
  resizeObserver.observe(el);

  try {
    const app = new Application();
    await app.init({
      width: size.value.width,
      height: size.value.height,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
    });
    if (!host.value) {
      app.destroy(true);
      return;
    }
    pixiApp = app;
    app.canvas.style.display = "block";
    app.canvas.style.width = "100%";
    app.canvas.style.height = "100%";
    el.prepend(app.canvas);

    const rootContainer = new Container();
    sceneLayer = new Graphics();
    seatLayer = new Graphics();
    overlayLayer = new Graphics();
    rootContainer.addChild(sceneLayer, seatLayer, overlayLayer);
    app.stage.addChild(rootContainer);
    rendererKind.value = "pixi";
  } catch {
    const canvas = document.createElement("canvas");
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    el.prepend(canvas);
    fallbackCanvas = canvas;
    rendererKind.value = "fallback-2d";
  }

  fitRoom(false);
  scheduleDraw();
});

onBeforeUnmount(() => {
  cancelCameraTween();
  resizeObserver?.disconnect();
  if (drawQueued) cancelAnimationFrame(drawQueued);
  pixiApp?.destroy(true);
  pixiApp = null;
});

watch(
  () => [
    props.document,
    props.seats,
    props.selectedSeatId,
    props.mySeatId,
    props.peerSeatIds,
    props.swapSourceSeatId,
    props.highlightedSeatIds,
    props.activeZoneId,
    props.entranceGuide,
    props.theme,
    props.showZones,
    props.legendFilter,
    camera.value,
  ],
  scheduleDraw,
);

watch(
  () => `${props.document.sceneId}:${props.document.room.width}:${props.document.room.depth}`,
  () => {
    fitRoom(false);
    scheduleDraw();
  },
);
</script>

<template>
  <section
    ref="host"
    class="h5-canvas"
    :class="theme === 'dark' ? 'theme-dark' : 'theme-light'"
    aria-label="移动会场席位图"
    :data-h5-renderer="rendererKind"
    :data-h5-seat-count="seats.length"
    :data-h5-zoom="zoomPercent"
    :data-h5-selected-seat="selectedSeatId || ''"
    :data-h5-my-seat="mySeatId || ''"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @wheel="onWheel"
  >
    <div class="h5-labels" aria-hidden="true">
      <span
        v-for="label in visibleLabels"
        :key="label.key"
        class="h5-label"
        :class="label.kind"
        :style="{ left: `${label.x}px`, top: `${label.y}px` }"
      >
        {{ label.text }}
      </span>
    </div>
    <canvas
      v-if="showMinimap"
      ref="minimapCanvas"
      class="h5-minimap"
      width="200"
      height="144"
      aria-label="会场鸟瞰小地图，点击快速定位"
      @pointerdown.stop="jumpFromMinimap"
    />
    <slot name="overlay" />
  </section>
</template>

<style scoped>
.h5-canvas {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  touch-action: none;
}

.h5-canvas.theme-light {
  background: #f1f5fa radial-gradient(#cfd9e8 1px, transparent 1px);
  background-size: 16px 16px;
}

.h5-canvas.theme-dark {
  background: radial-gradient(ellipse at 50% 0%, #222c4a 0%, #0e1320 68%);
}

.h5-labels {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
}

.h5-label {
  position: absolute;
  transform: translate(-50%, -50%);
  white-space: nowrap;
  font-size: 11px;
  line-height: 1.2;
}

.theme-light .h5-label {
  color: #1e293b;
  text-shadow: 0 1px 2px #fff, 0 -1px 2px #fff, 1px 0 2px #fff, -1px 0 2px #fff;
}

.theme-dark .h5-label {
  color: #e2e8f0;
  text-shadow: 0 1px 3px #0b0f19, 0 -1px 3px #0b0f19;
}

.h5-label.zone {
  padding: 2px 7px;
  border-radius: 999px;
  font-weight: 600;
}

.theme-light .h5-label.zone {
  background: rgba(239, 246, 255, 0.9);
  border: 1px solid #bfdbfe;
  color: #1d4ed8;
}

.theme-dark .h5-label.zone {
  background: rgba(30, 41, 59, 0.88);
  border: 1px solid rgba(96, 165, 250, 0.4);
  color: #93c5fd;
}

.h5-label.feature {
  font-weight: 600;
}

.h5-label.entity {
  opacity: 0.85;
  font-size: 10px;
}

.h5-label.seat {
  font-size: 10px;
}

.h5-label.selected {
  padding: 2px 8px;
  border-radius: 999px;
  background: #2563eb;
  color: #ffffff;
  font-weight: 600;
  text-shadow: none;
  box-shadow: 0 3px 10px rgba(37, 99, 235, 0.32);
}

.h5-label.mine {
  padding: 3px 10px;
  border-radius: 999px;
  background: #ff3366;
  color: #ffffff;
  font-weight: 700;
  font-size: 12px;
  text-shadow: none;
  box-shadow: 0 4px 14px rgba(255, 51, 102, 0.45);
}

.h5-label.mine::after {
  content: "";
  position: absolute;
  left: 50%;
  top: 100%;
  transform: translateX(-50%);
  border: 5px solid transparent;
  border-top-color: #ff3366;
}

.h5-minimap {
  position: absolute;
  left: 10px;
  top: 10px;
  z-index: 10;
  width: 104px;
  height: 76px;
  border-radius: 10px;
  border: 1px solid rgba(148, 163, 184, 0.45);
  background: rgba(15, 23, 42, 0.78);
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.25);
  cursor: pointer;
}
</style>
