<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  meetingColors,
  meetingDocumentWithStates,
} from './meeting-sdk-document';
import { createPixiViewer } from '@itagan/venue-engine/viewer';
import { ElButton, ElAlert, ElSelect, ElOption } from '../../src/ep';
import SeatingCanvas2D from '../../src/seating/SeatingCanvas2D.vue';
import { meetingInput } from '../../src/seating/meeting-sdk-adapter';
import { projectSeatingState } from '../../src/seating/seating-projection';
import type { PlanState } from '../../src/seating/seating-types';

const props = defineProps<{ plan: PlanState }>();
const host = ref<HTMLElement>();
const selected = ref<string>();
const error = ref('');
const ready = ref(false);
const projection = computed(() => projectSeatingState(props.plan));
const current = computed(() =>
  projection.value.seatsById.get(selected.value ?? ''),
);
const labels = {
  available: '空闲',
  assigned: '已分配',
  locked: '锁定',
  disabled: '停用',
};
let viewer: ReturnType<typeof createPixiViewer> | undefined;

/**
 * 双向选择仅作检查，锁定、停用席位同样可以查看，永远不派发分座命令。
 */
function select(id?: string) {
  selected.value = id || undefined;
  viewer?.select(id ? [id] : []);
}

/**
 * 每个方案快照独立挂载，先逐席核对再宣告通过。
 * 清理旧实例，避免异步初始化完成后覆盖新方案或留下指针监听。
 */
watch(
  [host, projection],
  async ([el, p], _, cleanup) => {
    if (!el) return;
    ready.value = false;
    selected.value = undefined;
    error.value = '';
    let active = true;
    cleanup(() => {
      active = false;
      viewer?.destroy();
      viewer = undefined;
    });
    try {
      const input = meetingInput(props.plan, p);
      const { document: doc, seatStates } = meetingDocumentWithStates(
        input.scene,
        input.status,
      );
      if (doc.seats.length !== p.seats.length)
        throw new Error('席位数量不一致');
      for (const s of doc.seats) {
        const source = p.seatsById.get(s.id);
        const state = seatStates.get(s.id)?.colorKey;
        if (
          !source ||
          source.entityId !== s.entityId ||
          source.code !== s.seatLabel ||
          source.status !== state ||
          Math.hypot(source.x - s.position.x, source.z - s.position.z) > 1e-6
        )
          throw new Error('席位投影不一致 ' + s.id);
      }
      viewer = createPixiViewer(doc, { minHitRadiusPx: 10 });
      viewer.setSeatStates(seatStates);
      viewer.onPick(select);
      await viewer.mount(el);
      if (active) ready.value = true;
    } catch (e) {
      if (active) {
        viewer?.destroy();
        viewer = undefined;
        error.value = e instanceof Error ? e.message : '画布加载失败';
      }
    }
  },
  { flush: 'post' },
);
</script>
<template>
  <div class="compare">
    <div class="meeting-heading">
      <a style="order: 3; color: #1769ed" href="?edit">桌椅布局编辑 ↗</a>
      <div>
        <h1>会务座位核对</h1>
        <p>
          {{ plan.document.room.name }} · {{ plan.document.room.width }} ×
          {{ plan.document.room.depth }} 米 · 合成数据，只读预览
        </p>
      </div>
      <strong v-if="ready" class="verified"
        >{{ projection.seats.length }} 席核对通过</strong
      >
    </div>
    <div v-if="error" class="failure">
      <ElAlert type="error" :closable="false" :title="error" /><a href="./"
        >重新加载示例</a
      >
    </div>
    <div v-show="!error">
      <div class="controls">
        <ElSelect
          aria-label="查找席位"
          placeholder="按桌名或席号查找"
          style="width: 214px"
          filterable
          clearable
          :model-value="selected"
          @change="select"
        >
          <ElOption
            v-for="s in projection.seats"
            :key="s.seatId"
            :data-seat-id="s.seatId"
            :value="s.seatId"
            :label="s.entityName + ' · ' + s.code + ' 号'"
          />
        </ElSelect>
        <ElButton
          type="primary"
          :disabled="!ready || !selected"
          @click="selected && viewer?.focusSeat(selected)"
          >定位 SDK 席位</ElButton
        >
        <ElButton :disabled="!selected" @click="select()">清除选择</ElButton>
        <output aria-live="polite" :data-id="selected">{{
          current
            ? labels[current.status] + ' · ' + current.seatId
            : '点击任一画布中的座位，两侧同步高亮'
        }}</output>
      </div>
      <div class="panels">
        <div class="pane">
          <div class="bar"><strong>会务分座画布</strong><small>PixiJS</small></div>
          <SeatingCanvas2D
            v-if="!error"
            :document="plan.document"
            :plan-id="plan.planId"
            :revision="plan.planRevision"
            :seats="projection.seats"
            :selected-seat-id="selected"
            @select-seat="select"
          />
        </div>
        <div class="pane">
          <div class="bar">
            <strong>共享画布</strong><small>PixiJS</small
            ><ElButton
              style="margin-left: auto"
              size="small"
              @click="viewer?.fit()"
              >适应全场</ElButton
            >
          </div>
          <div class="viewer" ref="host"></div>
          <div class="meeting-key">
            <span v-for="(color, key) in meetingColors" :key="key"
              ><i :style="{ background: color }"></i>{{ labels[key] }}</span
            >
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
<style scoped lang="less">
.compare {
  .verified {
    color: #05665c;
    background: #ddf5ed;
    padding: 8px 14px;
    border-radius: 8px;
    font-size: 14px;
  }
  padding: 26px 3vw;
  background: #f4f7fb;
  color: #152d49;
  min-height: 100vh;
  h1 {
    font-size: 24px;
    font-weight: 700;
    margin: 0;
  }
  p,
  output,
  small {
    color: #546984;
    font-size: 13px;
    margin: 4px 0 0;
  }
  .meeting-heading,
  .controls,
  .bar,
  .meeting-key,
  .failure {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .meeting-heading {
    justify-content: space-between;
    margin-bottom: 20px;
  }
  .controls {
    margin-bottom: 16px;
    flex-wrap: wrap;
    .el-button {
      margin: 0;
    }
  }
  .panels {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }
  .pane {
    display: flex;
    flex-direction: column;
    height: max(480px, calc(100vh - 205px));
    border-radius: 12px;
    border: 1px solid #dae2ed;
    background: white;
    overflow: hidden;
  }
  .bar,
  .meeting-key {
    height: 52px;
    flex: none;
    padding: 0 18px;
    border-bottom: 1px solid #e3e9f1;
  }
  .viewer {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    touch-action: none;
  }
  .meeting-key {
    border-top: 1px solid #e3e9f1;
    justify-content: center;
    gap: 20px;
    font-size: 13px;
    i {
      display: inline-block;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      margin-right: 6px;
    }
  }
  .failure a {
    white-space: nowrap;
    color: #1769ed;
  }
  @media (max-width: 1100px) {
    .panels {
      grid-template-columns: 1fr;
    }
  }
}
</style>
