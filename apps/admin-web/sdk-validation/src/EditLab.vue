<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { mountObjectEditor, type ObjectIntent } from '@itagan/venue-engine/objects';
import { meetingDocument } from './meeting-sdk-document';
import {
  ElButton,
  ElCheckbox,
  ElOption,
  ElSelect,
  ElAlert,
} from '../../src/ep';
import VenueRoomCanvas from '../../src/venue/VenueRoomCanvas.vue';
import { useVenueDraft } from '../../src/venue/useVenueDraft';
import { dispatchObjectEdit } from '../../src/venue/dispatch-object-edit';
import { fixture, localTransport } from './fixture';

/**
 * 两种画布共享真实草稿会话，验证环境只替换服务传输，刷新丢弃本地历史。
 */
const large = new URLSearchParams(location.search).has('large');
const session = useVenueDraft(localTransport(fixture(large)));
const {
  state,
  selectedIds,
  selectedId,
  lockedNavigation,
  error,
  runHistory,
  selectObject,
  selectMany,
  commitGesture,
  commitBatchGesture,
} = session;
const renderer = ref<'svg' | 'sdk'>(large ? 'sdk' : 'svg');
const host = ref<HTMLElement>();
const snap = ref(true);
const coordinate = ref('取点');
const ready = ref(false);
const notice = ref('');
const seatCount = computed(() =>
  state.value?.document.entities.reduce((n, e) => n + e.anchors.length, 0),
);
const chosen = computed(
  () =>
    state.value?.document.entities.filter((e) =>
      selectedIds.value.includes(e.entityId),
    ) ?? [],
);
let editor: Awaited<ReturnType<typeof mountObjectEditor>> | undefined;

/**
 * 选择回调先于意图到达。重新核对修订，失败后显示确认态。
 */
async function commit(intent: ObjectIntent) {
  notice.value = (await dispatchObjectEdit(session, intent)) ?? '';
}
function snapshot() {
  const draft = state.value!;
  return {
    draftId: draft.draftId,
    revision: draft.revision,
    document: meetingDocument(draft.document),
    selection: selectedIds.value,
    locked: draft.document.entities
      .filter((e) => e.locked)
      .map((e) => e.entityId),
  };
}

/**
 * 切换渲染器不重建会话。慢初始化完成后检查挂载归属，
 * 避免切回 SVG 后旧实例继续处理事件。普通修订只更新图层。
 */
watch(
  host,
  async (el, _, cleanup) => {
    if (!el) return;
    let active = true;
    cleanup(() => {
      active = false;
      ready.value = false;
      editor?.destroy();
      editor = undefined;
    });
    try {
      const start = snapshot();
      const instance = await mountObjectEditor(el, start, {
        cacheBudget: { overviewBytes: 16 * 1024 ** 2, rowBytes: 12 * 1024 ** 2, releaseInactive: true },
        /**
         * 仅压测入口记录实际变换预览的 CPU 提交耗时。普通编辑无性能条目。
         */
        onRender: new URLSearchParams(location.search).has('bench')
          ? (duration, dragging) => {
              if (dragging)
                performance.measure('object-preview', {
                  end: performance.now(),
                  duration,
                });
            }
          : undefined,
        enabled: () => !lockedNavigation.value && ready.value,
        snap: () => snap.value,
        select: selectMany,
        commit,
      });
      if (!active) {
        instance.destroy();
        return;
      }
      /**
       * 验证页只读取楼层米制坐标。取点不改变当前选择，也不写入草稿历史。
       */
      instance.toolkit.register('meeting.probe', {
        end({ x, z }) {
          coordinate.value = x.toFixed(1) + ', ' + z.toFixed(1) + ' m';
          instance.toolkit.sync();
        },
      });
      editor = instance;
      if (start.revision !== state.value?.revision) editor.update(snapshot());
      editor.select(selectedIds.value);
      ready.value = true;
    } catch {
      if (active) {
        notice.value = '共享画布加载失败，已返回原画布';
        renderer.value = 'svg';
      }
    }
  },
  { flush: 'post' },
);
watch(state, () => {
  if (editor && state.value) editor.update(snapshot());
});
watch(selectedIds, (ids) => editor?.select(ids));
async function history(undo: boolean) {
  editor?.cancel();
  notice.value = '';
  await runHistory(undo);
}
function key(e: KeyboardEvent) {
  if (
    !(e.ctrlKey || e.metaKey) ||
    e.altKey ||
    e.target instanceof HTMLInputElement
  )
    return;
  const k = e.key.toLowerCase();
  if (k === 'z' || k === 'y') {
    e.preventDefault();
    void history(k === 'z' && !e.shiftKey);
  }
}
onMounted(async () => {
  window.addEventListener('keydown', key);
  await session.signIn('demo', '');
  await session.chooseEvent('demo');
  await session.openDraft('draft');
});
onBeforeUnmount(() => window.removeEventListener('keydown', key));
</script>
<template>
  <div class="lab">
    <div class="top">
      <h1>桌椅布局</h1>
      <span>合成场景 · 本地模拟服务</span>
      <a :href="large ? '?edit' : '?edit&large'">{{
        large ? '小会场' : '万人场景'
      }}</a><a href="./">座位核对</a>
    </div>
    <div v-if="state" class="tools">
      <ElSelect
        v-model="renderer"
        aria-label="二维渲染器"
        style="width: 172px"
        :disabled="lockedNavigation"
        ><ElOption value="svg" label="原画布 · SVG" /><ElOption
          value="sdk"
          label="共享画布 · PixiJS"
      /></ElSelect>
      <ElButton
        :disabled="lockedNavigation || !state.history?.undo"
        @click="history(true)"
        >撤销</ElButton
      >
      <ElButton
        :disabled="lockedNavigation || !state.history?.redo"
        @click="history(false)"
        >重做</ElButton
      >
      <template v-if="renderer === 'sdk'"
        ><ElCheckbox v-model="snap">自动吸附</ElCheckbox
        ><ElButton aria-label="取点" @click="editor?.toolkit.activate('meeting.probe')">{{ coordinate }}</ElButton
        ><ElButton @click="editor?.fit()">适应全场</ElButton></template
      >
      <span class="summary" :data-revision="state.revision"
        >{{ state.document.entities.length }} 件 · {{ seatCount }} 席 · 修订
        {{ state.revision }}</span
      >
    </div>
    <ElAlert
      v-if="error || notice"
      type="warning"
      :title="error || notice"
      @close="
        notice = '';
        error = '';
      "
    />
    <div v-if="state" class="work">
      <div
        v-if="renderer === 'sdk'"
        ref="host"
        class="surface"
        :data-ready="ready"
      ></div>
      <VenueRoomCanvas
        v-else
        :confirmed="state.document.room"
        :entities="state.document.entities"
        :features="state.document.features"
        :draft-id="state.draftId"
        :revision="state.revision"
        :selected-ids="selectedIds"
        :selected-id="selectedId"
        :selectable="!lockedNavigation"
        :editable="!lockedNavigation"
        @select="selectObject"
        @select-many="selectMany"
        @commit="commitGesture"
        @commit-batch="commitBatchGesture"
        @rotate="session.rotateSelected"
        @reject="notice = $event"
      />
    </div>
    <div class="bottom" v-if="state">
      <strong :data-count="chosen.length">选中 {{ chosen.length }} 件</strong>
      <span v-if="chosen.length" :data-id="chosen[0].entityId"
        >{{ chosen[0].name }} · X {{ chosen[0].x.toFixed(2) }} · Z
        {{ chosen[0].z.toFixed(2) }} ·
        {{ ((-chosen[0].rotationY * 180) / Math.PI).toFixed(1) }}°
        {{ chosen.some((e) => e.locked) ? '含锁定对象' : '' }}</span
      >
      <span v-if="renderer === 'sdk'"
        >空白处框选 · Shift 增减 · 拖圆点旋转 · 中键平移 · Alt 暂停吸附 · Esc
        取消</span
      >
    </div>
  </div>
</template>
<style scoped lang="less">
.lab {
  height: 100vh;
  display: flex;
  flex-direction: column;
  padding: 20px 3vw;
  gap: 12px;
  background: #f4f7fb;
  color: #17314d;
  font-size: 14px;
  .top,
  .tools,
  .bottom {
    display: flex;
    align-items: center;
    gap: 16px;
    flex-wrap: wrap;
  }
  h1 {
    font-size: 23px;
    font-weight: 700;
    margin: 0;
  }
  a {
    color: #125abc;
  }
  a:first-of-type,
  .summary,
  .bottom span:last-child {
    margin-left: auto;
  }
  .top span,
  .bottom span,
  .summary {
    color: #506982;
    font-size: 13px;
  }
  .tools,
  .bottom {
    padding: 10px 16px;
    background: white;
    border: 1px solid #dae3ed;
    border-radius: 10px;
  }
  .tools .el-button {
    margin: 0;
  }
  .work {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    flex: 1;
    min-height: 0;
    overflow: hidden;
    background: white;
    border: 1px solid #dae3ed;
    border-radius: 12px;
  }
  .surface {
    min-height: 0;
    overflow: hidden;
    touch-action: none;
  }
  .surface :deep(canvas:focus-visible) {
    outline: 2px solid #1769ed;
    outline-offset: -2px;
  }
}
</style>
