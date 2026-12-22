<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type {
  CanvasFrame,
  CanvasTools,
  CanvasDraft,
  CanvasInstance,
  CanvasActions,
  EditorMarker,
  EditorPreviewShape,
  ProjectedEditorMarker,
} from './pixi-runtime';

const props = defineProps<{
  frame: CanvasFrame;
  enabled: boolean;
  snap: boolean;
  tools: CanvasTools;
  previews?: readonly EditorPreviewShape[];
  markers?: readonly EditorMarker[];
}>();
const emit = defineEmits<{
  select: [ids: string[]];
  commit: [intent: Parameters<CanvasActions['commit']>[0]];
  fallback: [];
  draft: [event: CanvasDraft];
  error: [hint: { code: string; message: string; layerId?: string }];
}>();
const host = ref<HTMLElement>();
const ready = ref(false);
const projectedMarkers = ref<ProjectedEditorMarker[]>([]);
let editor: CanvasInstance | undefined;
let disposed = false;

/**
 * 渲染失败只退回原画布，不能取消、重发或清空待查回命令。
 * 旧画布的异步挂载即使晚到，也不再拥有提交权限。
 */
async function reportAndFallback(cause?: unknown) {
  if (cause) {
    try {
      const { describeSdkError } = await import('./meeting-sdk-space');
      const hint = describeSdkError(cause);
      if (hint && !disposed) emit('error', hint);
    } catch {
      // 忽略辅助错误分类加载失败，确保回退路径可靠。
    }
  }
  fallback();
}
function fallback() {
  if (!disposed) {
    ready.value = false;
    projectedMarkers.value = [];
    emit('fallback');
  }
}
function enabled() {
  return !disposed && ready.value && props.enabled;
}
function applyPreviews() {
  if (!editor || disposed) return;
  try {
    editor.setPreviewShapes(props.previews ?? []);
  } catch (cause) {
    void reportAndFallback(cause);
  }
}
function applyMarkers() {
  if (!editor || disposed) return;
  try {
    editor.setMarkers(props.markers ?? []);
    projectedMarkers.value = editor.projectMarkers();
  } catch (cause) {
    void reportAndFallback(cause);
  }
}
onMounted(async () => {
  try {
    const { mount } = await import('./pixi-runtime');
    if (disposed || !host.value) return;
    const start = props.frame;
    const instance = await mount(host.value, start, {
      enabled,
      snap: () => props.snap,
      tools: () => props.tools,
      draft: (event) => {
        if (enabled()) emit('draft', event);
      },
      select: (ids) => {
        if (enabled()) emit('select', ids);
      },
      commit: (intent) => {
        if (enabled()) emit('commit', intent);
      },
      onMarkers: (items) => {
        if (!disposed) projectedMarkers.value = items;
      },
    });
    if (disposed) {
      instance.destroy();
      return;
    }
    editor = instance;
    if (
      start.document !== props.frame.document ||
      start.revision !== props.frame.revision
    )
      editor.update(props.frame);
    editor.select(props.frame.selection);
    applyPreviews();
    applyMarkers();
    ready.value = true;
  } catch (cause) {
    void reportAndFallback(cause);
  }
});
/**
 * 选择变化不重复转换整场。新修订及图层切换必须取消旧手势，
 * 防止在最新物品上套用旧的按下位置。
 */
watch(
  () => props.frame,
  (frame, previous) => {
    if (!editor) return;
    try {
      if (
        frame.document !== previous.document ||
        frame.revision !== previous.revision ||
        frame.draftId !== previous.draftId
      ) {
        editor.update(frame);
        projectedMarkers.value = editor.projectMarkers();
      } else {
        editor.cancel();
        editor.select(frame.selection);
      }
    } catch (cause) {
      void reportAndFallback(cause);
    }
  },
);
watch(() => props.previews, applyPreviews);
watch(() => props.markers, applyMarkers);
watch(
  () => props.enabled,
  (enabled) => {
    if (!enabled) editor?.cancel();
  },
  { flush: 'sync' },
);
/**
 * 更换工具或图层锁时丢弃在途预览，避免用旧参数写入当前草稿。
 */
watch([() => props.tools, () => props.snap], () => editor?.syncTool(), {
  flush: 'sync',
});
onBeforeUnmount(() => {
  disposed = true;
  projectedMarkers.value = [];
  editor?.destroy();
  editor = undefined;
});
defineExpose({
  fit: () => editor?.fit(),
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
    class="pixi-surface"
    aria-label="会场平面"
    :aria-busy="!ready"
    :data-revision="frame.revision"
    @webglcontextlost.capture="fallback"
  >
    <div
      ref="host"
      class="pixi-host"
      :class="{ aiming: tools.measure || tools.draw || tools.preset }"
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
    <span v-if="!ready" class="pixi-status" role="status">正在加载共享画布…</span>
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
