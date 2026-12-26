<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import {
  mountObjectEditor,
  type ObjectIntent,
  type ProjectedMarker,
} from '@itagan/venue-engine/objects';
import { meetingDocument } from './meeting-sdk-document';
import { ElButton, ElCheckbox, ElAlert } from '../../src/ep';
import { useVenueDraft } from '../../src/venue/useVenueDraft';
import { dispatchObjectEdit } from '../../src/venue/dispatch-object-edit';
import { drawMeetingEquipment, MEETING_ROOM_THEME } from '../../src/venue/pixi-equipment';
import { EDITOR_MARKER_OPTIONS } from '../../src/venue/pixi-overlays';
import { fixture, localTransport } from './fixture';

/**
 * SDK 0.14 唯一 2D 编辑画布验证入口（已彻底下线旧 SVG VenueRoomCanvas）。
 * 覆盖拖拽/旋转/框选/吸附/撤销重做/自定义工具，以及 0.14 `setPreviewShapes` 与 `setMarkers`/`projectMarkers`。
 */
const large = new URLSearchParams(location.search).has('large');
const session = useVenueDraft(localTransport(fixture(large)));
const {
  state,
  selectedIds,
  lockedNavigation,
  error,
  runHistory,
  selectMany,
} = session;
const host = ref<HTMLElement>();
const snap = ref(true);
const coordinate = ref('取点');
const ready = ref(false);
const notice = ref('');
const previewOn = ref(false);
const markersOn = ref(false);
const projectedMarkers = ref<ProjectedMarker[]>([]);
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

async function commit(intent: ObjectIntent) {
  notice.value = (await dispatchObjectEdit(session, intent)) ?? '';
}

/**
 * 按会场边界居中，避免以桌椅外接框作为房间中心。
 */
function fitRoom() {
  const room = state.value?.document.room;
  if (editor && room) editor.focusBounds(
    { minX: 0, minZ: 0, maxX: room.width, maxZ: room.depth },
    { padding: 32, maxZoom: 1.5 },
  );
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

function syncPreviewAndMarkers() {
  if (!editor || !state.value) return;
  const room = state.value.document.room;
  if (previewOn.value) {
    editor.setPreviewShapes([
      {
        kind: 'rect',
        floorId: room.roomId,
        x: room.width * 0.5,
        z: room.depth * 0.5,
        width: 2.4,
        depth: 1.2,
        fill: '#156bea',
        fillAlpha: 0.18,
        stroke: '#156bea',
        strokeWidth: 2,
        dash: [6, 4],
      },
      {
        kind: 'circle',
        floorId: room.roomId,
        x: Math.min(room.width - 1.5, 4),
        z: Math.min(room.depth - 1.5, 4),
        radius: 0.9,
        fill: '#059669',
        fillAlpha: 0.14,
        stroke: '#047857',
        strokeWidth: 2,
        dash: [5, 3],
      },
    ]);
  } else {
    editor.setPreviewShapes([]);
  }

  if (markersOn.value) {
    /** 跟随可移动圆桌，不能用静止的锁定舞台检验撤销后的投影。 */
    const firstEntity = state.value.document.entities.find(e => e.kind === 'ROUND_TABLE' && !e.locked);
    editor.setMarkers([
      {
        id: 'lab:point',
        anchor: { kind: 'point', floorId: room.roomId, x: room.width * 0.5, z: 1.5 },
        label: '通道核验',
        style: 'fail',
        priority: 80,
        interactive: false,
      },
      ...(firstEntity
        ? [
            {
              id: 'lab:entity',
              anchor: { kind: 'entity' as const, id: firstEntity.entityId },
              label: `${firstEntity.name} 标记`,
              style: 'located',
              priority: 100,
              interactive: false,
            },
          ]
        : []),
    ]);
    projectedMarkers.value = editor.projectMarkers();
  } else {
    editor.setMarkers([]);
    projectedMarkers.value = [];
  }
}

watch(
  host,
  async (el, _, cleanup) => {
    if (!el) return;
    let active = true;
    cleanup(() => {
      active = false;
      ready.value = false;
      projectedMarkers.value = [];
      editor?.destroy();
      editor = undefined;
    });
    try {
      const start = snapshot();
      const instance = await mountObjectEditor(el, start, {
        showRoom: true,
        showFeatures: true,
        clearSelectionOnEscape: true,
        theme: MEETING_ROOM_THEME,
        renderHooks: { drawEntity: drawMeetingEquipment },
        markers: EDITOR_MARKER_OPTIONS,
        onViewChange: () => {
          if (active && editor && markersOn.value) {
            projectedMarkers.value = editor.projectMarkers();
          }
        },
        cacheBudget: {
          overviewBytes: 16 * 1024 ** 2,
          rowBytes: 12 * 1024 ** 2,
          releaseInactive: true,
        },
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
      instance.toolkit.register('meeting.probe', {
        end({ x, z }) {
          coordinate.value = x.toFixed(1) + ', ' + z.toFixed(1) + ' m';
          instance.toolkit.sync();
        },
      });
      editor = instance;
      fitRoom();
      if (start.revision !== state.value?.revision) editor.update(snapshot());
      editor.select(selectedIds.value);
      syncPreviewAndMarkers();
      ready.value = true;
    } catch {
      if (active) {
        notice.value = '共享画布加载失败';
      }
    }
  },
  { flush: 'post' },
);
watch(state, () => {
  if (editor && state.value) {
    editor.update(snapshot());
    if (markersOn.value) projectedMarkers.value = editor.projectMarkers();
  }
});
watch(selectedIds, (ids) => editor?.select(ids));
watch([previewOn, markersOn], syncPreviewAndMarkers);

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
      <span>合成场景 · 本地模拟服务 · SDK 0.14 PixiJS</span>
      <a :href="large ? '?edit' : '?edit&large'">{{
        large ? '小会场' : '万人场景'
      }}</a><a href="./">座位核对</a>
    </div>
    <div v-if="state" class="tools">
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
      <ElCheckbox v-model="snap">自动吸附</ElCheckbox>
      <ElButton aria-label="取点" @click="editor?.toolkit.activate('meeting.probe')">{{ coordinate }}</ElButton>
      <ElButton @click="fitRoom">适应全场</ElButton>
      <ElCheckbox v-model="previewOn">幽灵预览层</ElCheckbox>
      <ElCheckbox v-model="markersOn">冲突标记投影</ElCheckbox>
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
      <div ref="host" class="surface" :data-ready="ready"></div>
      <div v-if="projectedMarkers.length" class="lab-markers" aria-hidden="true">
        <span
          v-for="m in projectedMarkers"
          :key="m.id"
          class="lab-marker"
          :data-marker-id="m.id"
          :style="{ left: `${m.x}px`, top: `${m.y}px`, background: m.background, color: m.color }"
        >{{ m.label }}</span>
      </div>
    </div>
    <div class="bottom" v-if="state">
      <strong :data-count="chosen.length">选中 {{ chosen.length }} 件</strong>
      <span v-if="chosen.length" :data-id="chosen[0].entityId"
        >{{ chosen[0].name }} · X {{ chosen[0].x.toFixed(2) }} · Z
        {{ chosen[0].z.toFixed(2) }} ·
        {{ ((-chosen[0].rotationY * 180) / Math.PI).toFixed(1) }}°
        {{ chosen.some((e) => e.locked) ? '含锁定' : '' }}</span
      >
      <span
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
    position: relative;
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
  .lab-markers {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
  }
  .lab-marker {
    position: absolute;
    transform: translate(-50%, -50%);
    padding: 2px 6px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
  }
  .surface :deep(canvas:focus-visible) {
    outline: 2px solid #1769ed;
    outline-offset: -2px;
  }
}
</style>
