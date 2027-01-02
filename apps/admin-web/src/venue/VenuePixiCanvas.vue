<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElButton } from '../ep';
import type { PlacementInput } from './venue-draft-api';
import { buildPlacementHoverPreview } from './pixi-overlays';
import type {
  CanvasFrame,
  CanvasTools,
  CanvasDraft,
  CanvasInstance,
  CanvasActions,
  EditorMarker,
  EditorPreviewShape,
  GestureBase,
  ProjectedEditorMarker,
} from './pixi-runtime';

const props = withDefaults(
  defineProps<{
    frame?: CanvasFrame;
    enabled: boolean;
    selectable?: boolean;
    snap: boolean;
    tools: CanvasTools;
    locating?: boolean;
    placementSource?: PlacementInput;
    previews?: readonly EditorPreviewShape[];
    markers?: readonly EditorMarker[];
  }>(),
  {
    selectable: true,
    locating: false,
  },
);

const emit = defineEmits<{
  select: [ids: string[]];
  commit: [intent: Parameters<CanvasActions['commit']>[0]];
  draft: [event: CanvasDraft];
  place: [base: GestureBase, x: number, z: number];
  error: [hint: { code: string; message: string; layerId?: string }];
}>();

const surface = ref<HTMLElement>();
const host = ref<HTMLElement>();
const ready = ref(false);
const renderError = ref<string>();
const projectedMarkers = ref<ProjectedEditorMarker[]>([]);
const hoverPoint = ref<{ x: number; z: number }>();
const lastPointerWorld = ref<{ x: number; z: number }>();
const contextMenu = ref<{ x: number; y: number }>();
const spaceHeld = ref(false);
const spaceGrabbing = ref(false);

let editor: CanvasInstance | undefined;
let disposed = false;
let mountToken = 0;
let panSession:
  | {
      pointerId: number;
      startX: number;
      startY: number;
      centerX: number;
      centerZ: number;
      scaleX: number;
      scaleZ: number;
    }
  | undefined;

function isEditableOrControlTarget(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest('input, textarea, select, [contenteditable="true"], [role="combobox"], button, a, summary')
  );
}

function endSpacePan() {
  if (panSession && host.value?.hasPointerCapture?.(panSession.pointerId)) {
    try {
      host.value.releasePointerCapture(panSession.pointerId);
    } catch {
      // 忽略已释放的指针捕获
    }
  }
  panSession = undefined;
  spaceGrabbing.value = false;
}

function clearSpaceState() {
  endSpacePan();
  spaceHeld.value = false;
}

function onHostPointerDownCapture(event: PointerEvent) {
  if (event.button === 2 && !spaceHeld.value) {
    // 阻止右键事件传入 Pixi 触发空白处清空选择，但保留原生 contextmenu 事件打开右键菜单。
    event.stopPropagation();
    return;
  }
  if (!spaceHeld.value || event.button !== 0 || !editor || !ready.value || !host.value) return;
  const p0 = editor.screenPoint(0, 0);
  const p1 = editor.screenPoint(1, 1);
  const scaleX = p1.x - p0.x;
  const scaleZ = p1.y - p0.y;
  if (!Number.isFinite(scaleX) || !Number.isFinite(scaleZ) || Math.abs(scaleX) < 1e-6 || Math.abs(scaleZ) < 1e-6) {
    return;
  }
  const viewport = editor.getViewport();
  event.preventDefault();
  event.stopPropagation();
  panSession = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    centerX: viewport.center.x,
    centerZ: viewport.center.z,
    scaleX,
    scaleZ,
  };
  spaceGrabbing.value = true;
  if (event.isTrusted) {
    try {
      host.value.setPointerCapture(event.pointerId);
    } catch {
      // 忽略不支持捕获的合成事件
    }
  }
}

function onHostPointerMoveCapture(event: PointerEvent) {
  if (!panSession || panSession.pointerId !== event.pointerId || !editor || !ready.value) return;
  event.preventDefault();
  event.stopPropagation();
  const dxMeters = (event.clientX - panSession.startX) / panSession.scaleX;
  const dzMeters = (event.clientY - panSession.startY) / panSession.scaleZ;
  editor.setViewport({
    center: {
      x: panSession.centerX - dxMeters,
      z: panSession.centerZ - dzMeters,
    },
  });
}

function onHostPointerEndCapture(event: PointerEvent) {
  if (!panSession || panSession.pointerId !== event.pointerId) return;
  event.preventDefault();
  event.stopPropagation();
  endSpacePan();
}

function closeContextMenu() {
  contextMenu.value = undefined;
}

function onSurfaceContextMenu(event: MouseEvent) {
  if (!props.frame?.selection.length || !surface.value) {
    closeContextMenu();
    return;
  }
  const rect = surface.value.getBoundingClientRect();
  const menuW = 196;
  const estMenuH = 360;
  const toolsEl = surface.value.querySelector<HTMLElement>('.canvas-tools');
  const bottomReserve = toolsEl ? toolsEl.offsetHeight + 24 : 16;
  const maxX = Math.max(8, rect.width - menuW - 8);
  const maxY = Math.max(8, rect.height - bottomReserve - estMenuH);
  const relX = event.clientX - rect.left;
  const relY = event.clientY - rect.top;
  const x = Math.max(8, Math.min(relX, maxX));
  const rawY = relY + estMenuH > rect.height - bottomReserve ? relY - estMenuH : relY;
  const y = Math.max(8, Math.min(rawY, maxY));
  contextMenu.value = { x, y };
  void nextTick(() => {
    const menuEl = surface.value?.querySelector<HTMLElement>('.pixi-context-menu');
    if (menuEl && surface.value) {
      const actualH = menuEl.offsetHeight || estMenuH;
      const adjustedMaxY = Math.max(8, rect.height - bottomReserve - actualH);
      const nextY = relY + actualH > rect.height - bottomReserve ? relY - actualH : relY;
      contextMenu.value = { x, y: Math.max(8, Math.min(nextY, adjustedMaxY)) };
      menuEl.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]):not([aria-disabled="true"])')?.focus();
    }
  });
}

function onHostPointerMove(event: PointerEvent) {
  if (!editor || !ready.value) return;
  const pt = editor.worldPointFromClient(event.clientX, event.clientY);
  if (!pt) return;
  lastPointerWorld.value = pt;
  if (!props.locating) return;
  hoverPoint.value = pt;
  applyPreviews();
}

function onHostPointerLeave() {
  lastPointerWorld.value = undefined;
  if (!hoverPoint.value) return;
  hoverPoint.value = undefined;
  applyPreviews();
}

function onHostClick(event: MouseEvent) {
  if (!props.locating || !editor || !ready.value || !props.frame || event.button !== 0) return;
  const pt = editor.worldPointFromClient(event.clientX, event.clientY);
  if (!pt) return;
  emit(
    'place',
    { draftId: props.frame.draftId, revision: props.frame.revision },
    pt.x,
    pt.z,
  );
}

function onWindowPointerDown(event: PointerEvent) {
  if (!contextMenu.value) return;
  if (event.target instanceof Element && event.target.closest('.pixi-context-menu')) return;
  closeContextMenu();
}

function onWindowKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (contextMenu.value) closeContextMenu();
    if (spaceHeld.value || panSession) clearSpaceState();
    return;
  }
  if (event.code !== 'Space' || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
  if (!ready.value || !editor || document.querySelector('.el-overlay:not([style*="display: none"])')) return;
  if (isEditableOrControlTarget(event.target)) return;
  event.preventDefault();
  spaceHeld.value = true;
}

function onWindowKeyUp(event: KeyboardEvent) {
  if (event.code === 'Space') {
    clearSpaceState();
  }
}

function onWindowBlur() {
  clearSpaceState();
}

async function reportRenderError(cause?: unknown, fallbackMessage = '共享画布渲染失败，可点击重试恢复。') {
  if (disposed) return;
  ready.value = false;
  projectedMarkers.value = [];
  hoverPoint.value = undefined;
  let message = fallbackMessage;
  if (cause) {
    try {
      const { describeSdkError } = await import('./meeting-sdk-space');
      const hint = describeSdkError(cause);
      if (hint && !disposed) {
        message = hint.message;
        emit('error', hint);
      }
    } catch {
      // 忽略辅助错误分类加载失败
    }
  }
  if (!disposed) renderError.value = message;
}

function isEnabled() {
  return !disposed && ready.value && props.enabled;
}

function isSelectable() {
  return !disposed && ready.value && props.selectable;
}

function buildEffectivePreviews(): readonly EditorPreviewShape[] {
  const base = props.previews ?? [];
  if (!props.locating || !props.placementSource || !hoverPoint.value || !props.frame) {
    return base;
  }
  const hoverShape = buildPlacementHoverPreview(
    props.frame.document.room.roomId,
    props.placementSource,
    hoverPoint.value,
  );
  return [...base, hoverShape];
}

function applyPreviews() {
  if (!editor || disposed) return;
  try {
    editor.setPreviewShapes(buildEffectivePreviews());
  } catch (cause) {
    void reportRenderError(cause);
  }
}

function applyMarkers() {
  if (!editor || disposed) return;
  try {
    editor.setMarkers(props.markers ?? []);
    projectedMarkers.value = editor.projectMarkers();
  } catch (cause) {
    void reportRenderError(cause);
  }
}

function teardownEditor() {
  mountToken += 1;
  ready.value = false;
  projectedMarkers.value = [];
  hoverPoint.value = undefined;
  clearSpaceState();
  closeContextMenu();
  editor?.destroy();
  editor = undefined;
}

async function mountEditor() {
  teardownEditor();
  renderError.value = undefined;
  const start = props.frame;
  if (!start || !host.value || disposed) return;
  const token = ++mountToken;
  try {
    const { mount } = await import('./pixi-runtime');
    if (disposed || token !== mountToken || !host.value || !props.frame) return;
    const instance = await mount(host.value, start, {
      enabled: isEnabled,
      snap: () => props.snap,
      tools: () => props.tools,
      draft: (event) => {
        if (isEnabled()) emit('draft', event);
      },
      select: (ids) => {
        if (isSelectable()) emit('select', ids);
      },
      commit: (intent) => {
        if (isEnabled()) emit('commit', intent);
      },
      onMarkers: (items) => {
        if (!disposed && token === mountToken) projectedMarkers.value = items;
      },
      onPlaceHover: (point) => {
        if (disposed || token !== mountToken) return;
        hoverPoint.value = point;
        applyPreviews();
      },
      onPlaceClick: (point) => {
        if (disposed || token !== mountToken || !props.locating || !props.frame) return;
        emit(
          'place',
          { draftId: props.frame.draftId, revision: props.frame.revision },
          point.x,
          point.z,
        );
      },
    });
    if (disposed || token !== mountToken) {
      instance.destroy();
      return;
    }
    editor = instance;
    if (
      props.frame &&
      (start.document !== props.frame.document ||
        start.revision !== props.frame.revision ||
        start.draftId !== props.frame.draftId)
    ) {
      editor.update(props.frame);
    }
    if (props.frame) {
      editor.select(props.frame.selection);
    }
    editor.setPlacingMode(props.locating);
    applyPreviews();
    applyMarkers();
    ready.value = true;
  } catch (cause) {
    if (token === mountToken) void reportRenderError(cause);
  }
}

onMounted(() => {
  window.addEventListener('pointerdown', onWindowPointerDown);
  window.addEventListener('keydown', onWindowKeyDown);
  window.addEventListener('keyup', onWindowKeyUp);
  window.addEventListener('blur', onWindowBlur);
  if (props.frame) void mountEditor();
});

watch(
  () => props.frame,
  (frame, previous) => {
    closeContextMenu();
    if (!frame) {
      teardownEditor();
      return;
    }
    if (!editor) {
      void mountEditor();
      return;
    }
    try {
      if (
        !previous ||
        frame.document !== previous.document ||
        frame.revision !== previous.revision ||
        frame.draftId !== previous.draftId
      ) {
        editor.update(frame);
        applyPreviews();
        projectedMarkers.value = editor.projectMarkers();
      } else {
        editor.cancel();
        editor.select(frame.selection);
      }
    } catch (cause) {
      void reportRenderError(cause);
    }
  },
);

watch(() => props.previews, applyPreviews);
watch(() => props.placementSource, applyPreviews);
watch(() => props.markers, applyMarkers);

watch(
  () => props.locating,
  (locating) => {
    if (!locating) hoverPoint.value = undefined;
    editor?.setPlacingMode(locating);
    applyPreviews();
  },
  { flush: 'sync' },
);

watch(
  () => props.enabled,
  (enabled) => {
    if (!enabled) editor?.cancel();
  },
  { flush: 'sync' },
);

watch([() => props.tools, () => props.snap], () => editor?.syncTool(), {
  flush: 'sync',
});

onBeforeUnmount(() => {
  disposed = true;
  clearSpaceState();
  window.removeEventListener('pointerdown', onWindowPointerDown);
  window.removeEventListener('keydown', onWindowKeyDown);
  window.removeEventListener('keyup', onWindowKeyUp);
  window.removeEventListener('blur', onWindowBlur);
  teardownEditor();
});

function onContextLost() {
  teardownEditor();
  void reportRenderError(undefined, 'WebGL 渲染上下文已丢失，可点击重新加载恢复画布。');
}

function isValidBounds(value: unknown): value is { minX: number; maxX: number; minZ: number; maxZ: number } {
  if (!value || typeof value !== 'object') return false;
  const b = value as Record<string, unknown>;
  return (
    typeof b.minX === 'number' && Number.isFinite(b.minX) &&
    typeof b.maxX === 'number' && Number.isFinite(b.maxX) &&
    typeof b.minZ === 'number' && Number.isFinite(b.minZ) &&
    typeof b.maxZ === 'number' && Number.isFinite(b.maxZ)
  );
}

function selectionBounds() {
  const frame = props.frame;
  if (!frame?.selection.length) return undefined;
  const selected = new Set(frame.selection);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const entity of frame.document.entities) {
    if (!selected.has(entity.entityId)) continue;
    const rad = ((entity.rotationY ?? 0) * Math.PI) / 180;
    const c = Math.abs(Math.cos(rad));
    const s = Math.abs(Math.sin(rad));
    const hx = (entity.width * c + entity.depth * s) / 2;
    const hz = (entity.width * s + entity.depth * c) / 2;
    minX = Math.min(minX, entity.x - hx);
    maxX = Math.max(maxX, entity.x + hx);
    minZ = Math.min(minZ, entity.z - hz);
    maxZ = Math.max(maxZ, entity.z + hz);
  }
  return Number.isFinite(minX) ? { minX, maxX, minZ, maxZ } : undefined;
}

defineExpose({
  fit: () => editor?.fit(),
  locateSelection: () => {
    if (!editor) return;
    const ids = props.frame?.selection ?? [];
    if (ids.length === 1) {
      editor.focusEntity(ids[0], { padding: 56 });
      return;
    }
    const bounds = selectionBounds();
    if (bounds) {
      editor.focusBounds(bounds, { padding: 56 });
      return;
    }
    editor.fit();
  },
  locateBounds: (bounds?: unknown) => {
    if (!editor) return;
    if (isValidBounds(bounds)) {
      editor.focusBounds(bounds, { padding: 56 });
      return;
    }
    editor.fit();
  },
  fitCandidate: (_bottom?: number) => {
    if (!editor) return false;
    const previews = props.previews ?? [];
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const shape of previews) {
      if (shape.kind === 'polygon') {
        for (const p of shape.points) {
          if (Number.isFinite(p.x) && Number.isFinite(p.z)) {
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minZ = Math.min(minZ, p.z);
            maxZ = Math.max(maxZ, p.z);
          }
        }
      } else if (shape.kind === 'circle') {
        const r = Math.max(0.2, shape.radius);
        if (Number.isFinite(shape.x) && Number.isFinite(shape.z)) {
          minX = Math.min(minX, shape.x - r);
          maxX = Math.max(maxX, shape.x + r);
          minZ = Math.min(minZ, shape.z - r);
          maxZ = Math.max(maxZ, shape.z + r);
        }
      } else if ('width' in shape && 'depth' in shape && Number.isFinite(shape.x) && Number.isFinite(shape.z)) {
        const hx = Math.max(0.2, shape.width / 2);
        const hz = Math.max(0.2, shape.depth / 2);
        minX = Math.min(minX, shape.x - hx);
        maxX = Math.max(maxX, shape.x + hx);
        minZ = Math.min(minZ, shape.z - hz);
        maxZ = Math.max(maxZ, shape.z + hz);
      }
    }
    if (Number.isFinite(minX)) {
      editor.focusBounds({ minX, maxX, minZ, maxZ }, { padding: 64 });
      return true;
    }
    editor.fit();
    return true;
  },
  zoomBy: (factor: number) => {
    if (!editor) return;
    const vp = editor.getViewport();
    if (!vp) return;
    const nextScale = Math.max(0.15, Math.min(8, vp.scale * factor));
    editor.setViewport({ scale: nextScale, center: vp.center });
  },
  focusPlacement: () => {
    host.value?.querySelector<HTMLElement>('canvas')?.focus();
  },
  focusRotationHandle: () => {},
  clipboardAnchor: () => lastPointerWorld.value,
  snapshotViewport: () => editor?.getViewport(),
  restoreViewport: (view?: unknown) => {
    if (!editor || !view || typeof view !== 'object') return;
    const v = view as { scale?: unknown; center?: { x?: unknown; z?: unknown } };
    if (
      typeof v.scale === 'number' && Number.isFinite(v.scale) &&
      v.center && typeof v.center.x === 'number' && Number.isFinite(v.center.x) &&
      typeof v.center.z === 'number' && Number.isFinite(v.center.z)
    ) {
      editor.setViewport({ scale: v.scale, center: { x: v.center.x, z: v.center.z } });
    }
  },
  setPreviewShapes: (items: readonly EditorPreviewShape[]) => editor?.setPreviewShapes(items),
  setMarkers: (items: readonly EditorMarker[]) => {
    if (!editor) return;
    editor.setMarkers(items);
    projectedMarkers.value = editor.projectMarkers();
  },
  patchMarkers: (changes: Iterable<readonly [string, EditorMarker | null]>) => {
    if (!editor) return;
    editor.patchMarkers(changes);
    projectedMarkers.value = editor.projectMarkers();
  },
  projectMarkers: () => editor?.projectMarkers() ?? [],
});
</script>

<template>
  <section
    ref="surface"
    class="pixi-surface"
    aria-label="会场平面"
    :aria-busy="!!frame && !ready && !renderError"
    :data-revision="frame?.revision ?? 0"
    @webglcontextlost.capture="onContextLost"
    @contextmenu.prevent="onSurfaceContextMenu"
  >
    <div v-if="!frame" class="pixi-empty">
      <slot name="empty" />
    </div>
    <template v-else>
      <div
        ref="host"
        class="pixi-host"
        :class="{ aiming: !spaceHeld && (locating || tools.measure || tools.draw || tools.preset), 'space-panning': spaceHeld && !spaceGrabbing, 'space-grabbing': spaceGrabbing }"
        @pointerdown.capture="onHostPointerDownCapture"
        @pointermove.capture="onHostPointerMoveCapture"
        @pointerup.capture="onHostPointerEndCapture"
        @pointercancel.capture="onHostPointerEndCapture"
        @lostpointercapture.capture="onHostPointerEndCapture"
        @pointermove="onHostPointerMove"
        @pointerleave="onHostPointerLeave"
        @click="onHostClick"
      ></div>
      <div v-if="projectedMarkers.length" class="pixi-markers" aria-hidden="true">
        <span
          v-for="marker in projectedMarkers"
          :key="marker.id"
          class="pixi-marker-badge"
          :data-marker-id="marker.id"
          :style="{
            left: `${marker.x}px`,
            top: `${marker.y}px`,
            background: marker.background,
            color: marker.color,
          }"
        >{{ marker.label }}</span>
      </div>
      <div v-if="$slots.tools" class="canvas-tools">
        <slot name="tools" />
      </div>
      <div
        v-if="contextMenu && $slots['object-context']"
        class="pixi-context-menu"
        :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      >
        <slot name="object-context" :close="closeContextMenu" />
      </div>
      <div v-if="renderError" class="pixi-error" role="alert">
        <p>{{ renderError }}</p>
        <ElButton size="small" type="primary" @click="mountEditor">重新加载画布</ElButton>
      </div>
      <span v-else-if="!ready" class="pixi-status" role="status">正在加载共享画布…</span>
    </template>
  </section>
</template>

<style scoped lang="less">
.pixi-surface {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: #fff;
  overflow: hidden;
  .pixi-empty {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 24px;
    background: linear-gradient(180deg, #f8fafd 0%, #f1f5fb 100%);
  }
  .pixi-host {
    position: absolute;
    inset: 0;
    touch-action: none;
  }
  .pixi-markers {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
    z-index: 4;
  }
  .pixi-marker-badge {
    position: absolute;
    transform: translate(-50%, -50%);
    padding: 2px 6px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.25;
    white-space: nowrap;
    box-shadow: 0 1px 4px rgba(15, 23, 42, 0.2);
  }
  .canvas-tools {
    position: absolute;
    z-index: 8;
    left: 50%;
    bottom: 12px;
    transform: translateX(-50%);
    max-width: calc(100% - 24px);
    background: rgba(255, 255, 255, 0.94);
    border: 1px solid #dce5f2;
    border-radius: 12px;
    backdrop-filter: blur(8px);
  }
  .pixi-context-menu {
    position: absolute;
    z-index: 20;
    min-width: 172px;
    padding: 4px;
    background: #fff;
    border: 1px solid #dbe4f2;
    border-radius: 10px;
    box-shadow: 0 10px 28px rgba(15, 23, 42, 0.16);
  }
  .pixi-error {
    position: absolute;
    inset: 0;
    z-index: 12;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 24px;
    background: rgba(248, 250, 253, 0.94);
    color: #7b2634;
    text-align: center;
    p {
      margin: 0;
      font-size: 13px;
    }
  }
  .pixi-status {
    position: absolute;
    top: 48%;
    width: 100%;
    text-align: center;
    color: #506982;
  }
  .aiming {
    cursor: crosshair;
  }
  .space-panning,
  .space-panning :deep(canvas) {
    cursor: grab;
  }
  .space-grabbing,
  .space-grabbing :deep(canvas) {
    cursor: grabbing;
  }
  :deep(canvas:focus-visible) {
    outline: 2px solid #1769ed;
    outline-offset: -2px;
  }
}
</style>
