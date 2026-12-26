<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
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
const contextMenu = ref<{ x: number; y: number }>();

let editor: CanvasInstance | undefined;
let disposed = false;
let mountToken = 0;

function closeContextMenu() {
  contextMenu.value = undefined;
}

function onSurfaceContextMenu(event: MouseEvent) {
  if (!props.frame?.selection.length || !surface.value) {
    closeContextMenu();
    return;
  }
  const rect = surface.value.getBoundingClientRect();
  const menuW = 190;
  const menuH = 260;
  const x = Math.max(8, Math.min(event.clientX - rect.left, Math.max(8, rect.width - menuW)));
  const y = Math.max(8, Math.min(event.clientY - rect.top, Math.max(8, rect.height - menuH)));
  contextMenu.value = { x, y };
}

function onHostPointerMove(event: PointerEvent) {
  if (!props.locating || !editor || !ready.value) return;
  const pt = editor.worldPointFromClient(event.clientX, event.clientY);
  if (!pt) return;
  hoverPoint.value = pt;
  applyPreviews();
}

function onHostPointerLeave() {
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
  if (event.key === 'Escape' && contextMenu.value) {
    closeContextMenu();
  }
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
  window.removeEventListener('pointerdown', onWindowPointerDown);
  window.removeEventListener('keydown', onWindowKeyDown);
  teardownEditor();
});

function onContextLost() {
  teardownEditor();
  void reportRenderError(undefined, 'WebGL 渲染上下文已丢失，可点击重新加载恢复画布。');
}

defineExpose({
  fit: () => editor?.fit(),
  locateSelection: () => editor?.fit(),
  locateBounds: (_bounds?: unknown) => editor?.fit(),
  fitCandidate: (_bottom?: number) => {
    if (!editor) return false;
    editor.fit();
    return true;
  },
  focusPlacement: () => {
    host.value?.querySelector<HTMLElement>('canvas')?.focus();
  },
  focusRotationHandle: () => {},
  clipboardAnchor: () => undefined as { x: number; z: number } | undefined,
  snapshotViewport: () => undefined as unknown,
  restoreViewport: (_view?: unknown) => {},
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
        :class="{ aiming: locating || tools.measure || tools.draw || tools.preset }"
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
    z-index: 15;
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
  :deep(canvas:focus-visible) {
    outline: 2px solid #1769ed;
    outline-offset: -2px;
  }
}
</style>
