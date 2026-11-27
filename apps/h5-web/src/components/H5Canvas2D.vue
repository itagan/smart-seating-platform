<script setup lang="ts">
import { Application, Container, Graphics } from "pixi.js";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { gridStep, maxZoomForRoom, type EntranceGuide, type ProjectedSeat } from "../lib/seating-projection";
import type { VenueSceneDocument } from "../types/seating";

type ProjectedLabel = Readonly<{
  key: string;
  x: number;
  y: number;
  text: string;
  kind: "zone" | "feature" | "entity" | "seat" | "selected";
}>;

const props = defineProps<{
  document: VenueSceneDocument;
  seats: readonly ProjectedSeat[];
  selectedSeatId?: string | null;
  swapSourceSeatId?: string | null;
  highlightedSeatIds?: readonly string[];
  activeZoneId?: string | null;
  entranceGuide?: EntranceGuide | null;
  /** 移动端底部抽屉打开时预留的底部安全像素高度，避免聚焦/适应全场落到抽屉后面。 */
  bottomInset?: number;
}>();

const emit = defineEmits<{
  selectSeat: [seatId: string | null];
}>();

const host = ref<HTMLElement>();
const size = ref({ width: 0, height: 0 });
const camera = ref({ x: 0, z: 0, scale: 10 });
const rendererKind = ref<"pixi" | "fallback-2d">("pixi");

let pixiApp: Application | null = null;
let sceneLayer: Graphics | null = null;
let seatLayer: Graphics | null = null;
let overlayLayer: Graphics | null = null;
let fallbackCanvas: HTMLCanvasElement | null = null;
let resizeObserver: ResizeObserver | undefined;
let drawQueued = 0;

/** 触摸与鼠标指针追踪，支持单指拖动平移、双指捏合缩放和点击容差选座。 */
const pointers = new Map<number, { x: number; y: number }>();
let pointerOrigin: { x: number; y: number; moved: boolean } | null = null;
let lastPinch: { distance: number; centerX: number; centerY: number } | null = null;

const maxZoomFactor = computed(() =>
  maxZoomForRoom(props.document.room.width, props.document.room.depth),
);

/** 计算当前房间“适应全屏”时的世界比例尺（像素/米），扣除底部抽屉占位。 */
function baseFitScale(): number {
  const { width, height } = size.value;
  if (!width || !height) return 10;
  const inset = Math.min(height * 0.65, Math.max(0, props.bottomInset ?? 0));
  const padW = Math.max(width - 28, 120);
  const padH = Math.max(height - inset - 36, 100);
  return Math.min(padW / props.document.room.width, padH / props.document.room.depth);
}

const zoomPercent = computed(() =>
  Math.max(25, Math.round((camera.value.scale / Math.max(0.01, baseFitScale())) * 100)),
);

function clampScale(nextScale: number): number {
  const fit = baseFitScale();
  return Math.max(fit * 0.4, Math.min(fit * maxZoomFactor.value, nextScale));
}

function visibleCenterY(): number {
  const { height } = size.value;
  const inset = Math.min(height * 0.65, Math.max(0, props.bottomInset ?? 0));
  return Math.max(40, (height - inset) / 2);
}

function fitRoom() {
  const { width, height } = size.value;
  if (!width || !height) return;
  const scale = baseFitScale();
  const room = props.document.room;
  camera.value = {
    x: room.width / 2 - width / (2 * scale),
    z: room.depth / 2 - visibleCenterY() / scale,
    scale,
  };
}

function focusWorldPoint(worldX: number, worldZ: number, targetScale?: number) {
  const { width, height } = size.value;
  if (!width || !height) return;
  const scale = clampScale(targetScale ?? Math.max(camera.value.scale, baseFitScale() * 2.8));
  camera.value = {
    x: worldX - width / (2 * scale),
    z: worldZ - visibleCenterY() / scale,
    scale,
  };
}

function focusSeat(seatId: string) {
  const seat = props.seats.find(item => item.seatId === seatId);
  if (!seat) return;
  focusWorldPoint(seat.x, seat.z, Math.max(camera.value.scale, Math.max(baseFitScale() * 3.2, 24)));
}

function focusZone(featureId: string) {
  const feature = props.document.features.find(item => item.featureId === featureId);
  if (!feature) {
    fitRoom();
    return;
  }
  const { width, height } = size.value;
  if (!width || !height) return;
  const inset = Math.min(height * 0.65, Math.max(0, props.bottomInset ?? 0));
  const fitScale = Math.min(
    Math.max(width - 48, 120) / Math.max(1, feature.width),
    Math.max(height - inset - 56, 100) / Math.max(1, feature.depth),
  );
  focusWorldPoint(feature.x, feature.z, fitScale);
}

function zoomBy(factor: number, clientX?: number, clientY?: number) {
  const rect = host.value?.getBoundingClientRect();
  const px = clientX !== undefined && rect ? clientX - rect.left : size.value.width / 2;
  const pz = clientY !== undefined && rect ? clientY - rect.top : size.value.height / 2;
  const old = camera.value;
  const worldX = old.x + px / old.scale;
  const worldZ = old.z + pz / old.scale;
  const nextScale = clampScale(old.scale * factor);
  camera.value = {
    x: worldX - px / nextScale,
    z: worldZ - pz / nextScale,
    scale: nextScale,
  };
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
  if (seat.disabled) return 0xcbd5e1;
  if (seat.locked) return 0xf59e0b;
  if (seat.person) {
    return seat.person.vipLevel && seat.person.vipLevel !== "NORMAL" ? 0x2563eb : 0x10b981;
  }
  return 0xffffff;
}

function seatStrokeHex(seat: ProjectedSeat): number {
  if (seat.disabled) return 0x94a3b8;
  if (seat.locked) return 0xb45309;
  if (seat.person) {
    return seat.person.vipLevel && seat.person.vipLevel !== "NORMAL" ? 0x1d4ed8 : 0x059669;
  }
  return 0x64748b;
}

/** 绘制旋转后的矩形桌体或舞台边界。 */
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
  g.stroke({ color: stroke, width: strokeWidth });
}

function renderPixi() {
  if (!sceneLayer || !seatLayer || !overlayLayer || !size.value.width || !size.value.height) return;
  const room = props.document.room;
  const { scale } = camera.value;
  sceneLayer.clear();
  seatLayer.clear();
  overlayLayer.clear();

  // 1. 绘制场馆地坪与自适应米制网格
  const topLeft = worldToScreen(0, 0);
  const bottomRight = worldToScreen(room.width, room.depth);
  const rw = bottomRight.x - topLeft.x;
  const rd = bottomRight.y - topLeft.y;
  sceneLayer.rect(topLeft.x, topLeft.y, rw, rd);
  sceneLayer.fill({ color: 0xffffff, alpha: 1 });
  sceneLayer.stroke({ color: 0x64748b, width: 1.75 });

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
  sceneLayer.stroke({ color: 0xe8eef7, width: 1 });

  // 2. 绘制平层空间要素（分区、入口、通道、柱体与禁放区）
  for (const feature of props.document.features) {
    const tl = worldToScreen(feature.x - feature.width / 2, feature.z - feature.depth / 2);
    const fw = Math.max(4, feature.width * scale);
    const fd = Math.max(4, feature.depth * scale);
    if (feature.kind === "ZONE") {
      const active = props.activeZoneId === feature.featureId;
      sceneLayer.roundRect(tl.x, tl.y, fw, fd, 8);
      sceneLayer.fill({ color: active ? 0x3b82f6 : 0xeff6ff, alpha: active ? 0.14 : 0.45 });
      sceneLayer.stroke({ color: active ? 0x2563eb : 0x93c5fd, width: active ? 2 : 1.25 });
    } else if (feature.kind === "ENTRANCE") {
      sceneLayer.roundRect(tl.x, tl.y, fw, fd, 4);
      sceneLayer.fill({ color: 0xdcfce7, alpha: 0.95 });
      sceneLayer.stroke({ color: 0x16a34a, width: 1.5 });
    } else if (feature.kind === "CHANNEL") {
      sceneLayer.rect(tl.x, tl.y, fw, fd);
      sceneLayer.fill({ color: 0xf8fafc, alpha: 0.7 });
      sceneLayer.stroke({ color: 0xcbd5e1, width: 1 });
    } else if (feature.kind === "COLUMN") {
      sceneLayer.rect(tl.x, tl.y, fw, fd);
      sceneLayer.fill({ color: 0x94a3b8, alpha: 0.85 });
    } else {
      sceneLayer.rect(tl.x, tl.y, fw, fd);
      sceneLayer.fill({ color: 0xfee2e2, alpha: 0.5 });
      sceneLayer.stroke({ color: 0xfca5a5, width: 1 });
    }
  }

  // 3. 绘制桌体与舞台设备底框
  for (const entity of props.document.entities) {
    const center = worldToScreen(entity.x, entity.z);
    if (entity.kind === "ROUND_TABLE") {
      sceneLayer.ellipse(center.x, center.y, (entity.width / 2) * scale, (entity.depth / 2) * scale);
      sceneLayer.fill({ color: 0xf1f5f9, alpha: 0.95 });
      sceneLayer.stroke({ color: 0x94a3b8, width: 1.2 });
    } else if (entity.kind === "STAGE" || entity.kind === "SCREEN" || entity.kind === "PODIUM") {
      drawRotatedBox(
        sceneLayer,
        entity.x,
        entity.z,
        entity.width,
        entity.depth,
        entity.rotationY,
        entity.kind === "SCREEN" ? 0x1e293b : 0xe2e8f0,
        0.95,
        0x475569,
        1.4,
      );
    } else if (entity.kind === "THEATER") {
      drawRotatedBox(sceneLayer, entity.x, entity.z, entity.width, entity.depth, entity.rotationY, 0xf8fafc, 0.5, 0xcbd5e1, 1);
    } else {
      drawRotatedBox(sceneLayer, entity.x, entity.z, entity.width, entity.depth, entity.rotationY, 0xf1f5f9, 0.95, 0x94a3b8, 1.2);
    }
  }

  // 4. 批量绘制全部席位（万席场景下保持轻量几何提交）
  const seatRadiusPx = Math.max(2.6, Math.min(12, 0.21 * scale));
  const highlighted = new Set(props.highlightedSeatIds ?? []);
  const viewMinX = camera.value.x - 1;
  const viewMaxX = camera.value.x + size.value.width / scale + 1;
  const viewMinZ = camera.value.z - 1;
  const viewMaxZ = camera.value.z + size.value.height / scale + 1;

  for (const seat of props.seats) {
    if (seat.x < viewMinX || seat.x > viewMaxX || seat.z < viewMinZ || seat.z > viewMaxZ) continue;
    const pt = worldToScreen(seat.x, seat.z);
    const dimmed = props.activeZoneId && seat.zoneId !== props.activeZoneId;
    seatLayer.circle(pt.x, pt.y, seatRadiusPx);
    seatLayer.fill({ color: seatColorHex(seat), alpha: dimmed ? 0.3 : 0.96 });
    seatLayer.stroke({ color: seatStrokeHex(seat), width: seatRadiusPx >= 5 ? 1.25 : 0.8, alpha: dimmed ? 0.35 : 1 });

    if (seat.seatId === props.selectedSeatId || seat.seatId === props.swapSourceSeatId || highlighted.has(seat.seatId)) {
      const ringColor = seat.seatId === props.swapSourceSeatId ? 0xd97706 : 0x1d4ed8;
      overlayLayer.circle(pt.x, pt.y, seatRadiusPx + 5);
      overlayLayer.stroke({ color: ringColor, width: 2.5 });
    }
  }

  // 5. 发布查看时的入口到席位导览路径线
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
      overlayLayer.stroke({ color: 0x2563eb, width: 2.2, alpha: 0.85 });
      overlayLayer.circle(from.x, from.y, 5).fill({ color: 0x16a34a });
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

  const room = props.document.room;
  const tl = worldToScreen(0, 0);
  const br = worldToScreen(room.width, room.depth);
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#64748b";
  ctx.lineWidth = 1.5;
  ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

  const r = Math.max(2.6, Math.min(11, 0.21 * camera.value.scale));
  for (const seat of props.seats) {
    const pt = worldToScreen(seat.x, seat.z);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    ctx.fillStyle = seat.disabled ? "#cbd5e1" : seat.locked ? "#f59e0b" : seat.person ? "#10b981" : "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function scheduleDraw() {
  if (drawQueued) return;
  drawQueued = requestAnimationFrame(() => {
    drawQueued = 0;
    if (rendererKind.value === "pixi") renderPixi();
    else renderFallbackCanvas();
  });
}

/** 在当前屏幕比例下挑选高价值的只读悬浮文字标签，避免万人全景下 DOM 文本拥堵。 */
const visibleLabels = computed<ProjectedLabel[]>(() => {
  const { width, height } = size.value;
  const { scale } = camera.value;
  if (!width || !height) return [];
  const items: ProjectedLabel[] = [];
  const fits = (x: number, y: number) => x >= 8 && y >= 8 && x <= width - 8 && y <= height - 8;

  for (const feature of props.document.features) {
    if (feature.kind !== "ZONE" && feature.kind !== "ENTRANCE") continue;
    const pt = worldToScreen(feature.x, feature.kind === "ZONE" ? feature.z - feature.depth / 2 : feature.z);
    const y = feature.kind === "ZONE" ? pt.y + 14 : pt.y;
    if (fits(pt.x, y)) {
      items.push({ key: `f:${feature.featureId}`, x: pt.x, y, text: feature.name, kind: feature.kind === "ZONE" ? "zone" : "feature" });
    }
  }

  for (const entity of props.document.entities) {
    const isEquip = !entity.anchors.length;
    if (!isEquip && scale < 16) continue;
    const pt = worldToScreen(entity.x, entity.z);
    if (fits(pt.x, pt.y)) {
      items.push({ key: `e:${entity.entityId}`, x: pt.x, y: pt.y, text: entity.name, kind: isEquip ? "feature" : "entity" });
    }
    if (items.length > 56) break;
  }

  const prioritized = new Set<string>(props.highlightedSeatIds ?? []);
  if (props.selectedSeatId) prioritized.add(props.selectedSeatId);
  if (props.swapSourceSeatId) prioritized.add(props.swapSourceSeatId);

  for (const seat of props.seats) {
    const important = prioritized.has(seat.seatId);
    if (!important && scale < 28) continue;
    const pt = worldToScreen(seat.x, seat.z);
    if (!fits(pt.x, pt.y)) continue;
    items.push({
      key: `s:${seat.seatId}`,
      x: pt.x,
      y: pt.y - (important ? 18 : 11),
      text: important && seat.person ? `${seat.person.name} · ${seat.code}` : seat.person ? seat.person.name : seat.code,
      kind: important ? "selected" : "seat",
    });
    if (items.length >= 72) break;
  }
  return items;
});

function hitSeatAt(clientX: number, clientY: number): ProjectedSeat | null {
  const world = screenToWorld(clientX, clientY);
  if (!world) return null;
  const maxDistanceMeters = Math.max(0.45, 22 / Math.max(1, camera.value.scale));
  let best: ProjectedSeat | null = null;
  let bestDist = maxDistanceMeters;
  for (const seat of props.seats) {
    const dist = Math.hypot(seat.x - world.x, seat.z - world.z);
    if (dist <= bestDist) {
      best = seat;
      bestDist = dist;
    }
  }
  return best;
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 && event.pointerType === "mouse") return;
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
  const wasSingleTap = pointers.size === 1 && pointerOrigin && !pointerOrigin.moved;
  pointers.delete(event.pointerId);
  if (pointers.size < 2) lastPinch = null;
  if (wasSingleTap) {
    const hit = hitSeatAt(event.clientX, event.clientY);
    emit("selectSeat", hit?.seatId ?? null);
  }
  if (pointers.size === 0) pointerOrigin = null;
}

function onWheel(event: WheelEvent) {
  event.preventDefault();
  zoomBy(event.deltaY < 0 ? 1.14 : 1 / 1.14, event.clientX, event.clientY);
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
    if (first) fitRoom();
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

  fitRoom();
  scheduleDraw();
});

onBeforeUnmount(() => {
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
    props.swapSourceSeatId,
    props.highlightedSeatIds,
    props.activeZoneId,
    props.entranceGuide,
    camera.value,
  ],
  scheduleDraw,
);

watch(
  () => `${props.document.sceneId}:${props.document.room.width}:${props.document.room.depth}`,
  () => {
    fitRoom();
    scheduleDraw();
  },
);

defineExpose({ fitRoom, focusSeat, focusZone, zoomBy });
</script>

<template>
  <section
    ref="host"
    class="h5-canvas"
    aria-label="移动会场席位图"
    :data-h5-renderer="rendererKind"
    :data-h5-seat-count="seats.length"
    :data-h5-zoom="zoomPercent"
    :data-h5-selected-seat="selectedSeatId || ''"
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
  background: #f1f5fa radial-gradient(#cfd9e8 1px, transparent 1px);
  background-size: 16px 16px;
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
  color: #1e293b;
  text-shadow: 0 1px 2px #fff, 0 -1px 2px #fff, 1px 0 2px #fff, -1px 0 2px #fff;
}

.h5-label.zone {
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(239, 246, 255, 0.9);
  border: 1px solid #bfdbfe;
  color: #1d4ed8;
  font-weight: 600;
}

.h5-label.feature {
  font-weight: 600;
  color: #0f172a;
}

.h5-label.entity {
  color: #475569;
  font-size: 10px;
}

.h5-label.seat {
  color: #334155;
  font-size: 10px;
}

.h5-label.selected {
  padding: 2px 8px;
  border-radius: 999px;
  background: #1d4ed8;
  color: #ffffff;
  font-weight: 600;
  text-shadow: none;
  box-shadow: 0 3px 10px rgba(29, 78, 216, 0.28);
}
</style>
