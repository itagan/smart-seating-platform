<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type {
  CanvasFrame,
  CanvasTools,
  CanvasDraft,
  CanvasInstance,
  CanvasActions,
} from './pixi-runtime';

const props = defineProps<{
  frame: CanvasFrame;
  enabled: boolean;
  snap: boolean;
  tools: CanvasTools;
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
let editor: CanvasInstance | undefined;
let disposed = false;

/**
 * 渲染失败只退回原画布，不能取消、重发或清空待查回命令。
 * 旧画布的异步挂载即使晚到，也不再拥有提交权限。
 */
async function reportAndFallback(cause?: unknown) {
  if (cause) {
    try {
      const { describeSdkError } = await import('../../sdk-validation/src/meeting-sdk-space');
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
    emit('fallback');
  }
}
function enabled() {
  return !disposed && ready.value && props.enabled;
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
      )
        editor.update(frame);
      else {
        editor.cancel();
        editor.select(frame.selection);
      }
    } catch (cause) {
      void reportAndFallback(cause);
    }
  },
);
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
watch([() => props.tools, () => props.snap], () => editor?.cancel(), {
  flush: 'sync',
});
onBeforeUnmount(() => {
  disposed = true;
  editor?.destroy();
  editor = undefined;
});
defineExpose({ fit: () => editor?.fit() });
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
    <span v-if="!ready" role="status">正在加载共享画布…</span>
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
  span {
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
