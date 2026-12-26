<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { createPixiViewer } from '@itagan/venue-engine/viewer';
import VenueSceneViewport from './VenueSceneViewport.vue';
import { meetingDocumentWithStates } from './meeting-sdk-document';
import { MEETING_ROOM_THEME, meetingEntityRegistry } from './pixi-equipment';
import { featureKinds, type FeatureKind } from './venue-features';
import { projectVenueView } from './venue-view-projection';
import type { ReviewDetail } from './venue-review-version';

const props = defineProps<{ detail: ReviewDetail }>();
// 此选择只属于固定版本，不与主工作台共享可写 ref 或编辑命令。
const selectedId = ref<string>();
const selectedSeatId = ref<string>();
const featureId = ref<string>();
const host = ref<HTMLElement>();
const ready = ref(false);
const renderError = ref('');

let viewer: ReturnType<typeof createPixiViewer> | undefined;
let disposed = false;
let mountToken = 0;

const document = computed(() => props.detail.snapshot.document);
const layers = Object.keys(featureKinds) as FeatureKind[];
const view = computed(() =>
  projectVenueView({
    room: document.value.room,
    entities: document.value.entities,
    features: document.value.features,
  }),
);
const selection = computed(() => ({
  entityId: selectedId.value,
  entityIds: selectedId.value ? [selectedId.value] : [],
  seatId: selectedSeatId.value,
  featureId: featureId.value,
  enabled: true,
}));
const selected = computed(() =>
  document.value.entities.find((item) => item.entityId === selectedId.value),
);
const seat = computed(() =>
  selected.value?.anchors.find((item) => item.seatId === selectedSeatId.value),
);
const feature = computed(() =>
  document.value.features.find((item) => item.featureId === featureId.value),
);

function selectObject(id?: string) {
  if (id && !document.value.entities.some((item) => item.entityId === id)) return;
  selectedId.value = id;
  selectedSeatId.value = featureId.value = undefined;
}
function selectFeature(id?: string) {
  if (id && !document.value.features.some((item) => item.featureId === id)) return;
  featureId.value = id;
  selectedId.value = selectedSeatId.value = undefined;
}
function selectThree(value: { entityId: string; seatId?: string } | { featureId: string }) {
  if ('featureId' in value) selectFeature(value.featureId);
  else {
    selectObject(value.entityId);
    if (selected.value?.anchors.some((item) => item.seatId === value.seatId)) {
      selectedSeatId.value = value.seatId;
    }
  }
}

function teardownViewer() {
  mountToken += 1;
  ready.value = false;
  if (viewer) {
    try {
      viewer.destroy();
    } catch {
      // 忽略 PixiJS ResizePlugin 快速卸载异常
    }
    viewer = undefined;
  }
}

async function mountViewer() {
  teardownViewer();
  renderError.value = '';
  if (!host.value || disposed) return;
  const token = ++mountToken;
  let instance: ReturnType<typeof createPixiViewer> | undefined;
  try {
    const { document: sdkDoc, seatStates } = meetingDocumentWithStates(document.value, new Map());
    instance = createPixiViewer(sdkDoc, {
      showRoom: true,
      showFeatures: true,
      theme: MEETING_ROOM_THEME,
      entityRegistry: meetingEntityRegistry,
    });
    instance.onPick((pickedSeatId) => {
      if (disposed || token !== mountToken) return;
      const owner = document.value.entities.find((e) =>
        e.anchors.some((a) => a.seatId === pickedSeatId),
      );
      if (owner) {
        selectedId.value = owner.entityId;
        selectedSeatId.value = pickedSeatId;
        featureId.value = undefined;
      }
    });
    instance.onPickEntity((pickedEntityId) => {
      if (disposed || token !== mountToken) return;
      selectObject(pickedEntityId);
    });
    instance.onRenderError((err) => {
      if (disposed || token !== mountToken) return;
      renderError.value = err instanceof Error ? err.message : '只读评审画布渲染异常';
    });
    await instance.mount(host.value);
    if (disposed || token !== mountToken) {
      try {
        instance.destroy();
      } catch {
        // 忽略竞态卸载异常
      }
      return;
    }
    viewer = instance;
    instance.setSeatStates(seatStates);
    instance.fit();
    ready.value = true;
  } catch (err) {
    if (instance) {
      try {
        instance.destroy();
      } catch {
        // 忽略挂载失败清理异常
      }
    }
    if (token === mountToken && !disposed) {
      renderError.value = err instanceof Error ? err.message : '只读评审画布加载失败';
    }
  }
}

watch(
  () => props.detail.summary.reviewId,
  () => {
    selectedId.value = selectedSeatId.value = featureId.value = undefined;
    void mountViewer();
  },
);

watch(selectedSeatId, (seatId) => {
  viewer?.select(seatId ? [seatId] : []);
});

onMounted(() => {
  void mountViewer();
});

onBeforeUnmount(() => {
  disposed = true;
  teardownViewer();
});
</script>

<template>
  <section class="review-scene" aria-label="固定评审布局" :data-review-id="detail.summary.reviewId">
    <VenueSceneViewport
      :view="view"
      :selection="selection"
      :visible-kinds="layers"
      :context-key="detail.summary.reviewId"
      :revision="detail.summary.baseRevision"
      :source-label="document.room.source.detail"
      :readonly="true"
      @select="selectThree"
    >
      <template #default="{ active }">
        <div class="review-pixi-surface" :aria-busy="active && !ready && !renderError">
          <div ref="host" class="review-pixi-host"></div>
          <button
            v-if="ready"
            type="button"
            class="review-fit-btn"
            @click="viewer?.fit()"
          >适应全场</button>
          <p v-if="renderError" class="review-error" role="alert">{{ renderError }}</p>
          <span v-else-if="!ready" class="review-status" role="status">正在加载只读布局…</span>
        </div>
      </template>
    </VenueSceneViewport>
    <!-- 状态行预留固定高度，选择不会拉高画布；完整稳定身份可经 title 阅读。 -->
    <p class="selection" role="status" :title="seat?.seatId ?? selectedId ?? featureId">
      {{ selected ? `${selected.name}${seat ? ` · 席位 ${seat.code}` : ''}` : feature?.name ?? '固定只读布局 · 点选仅查看，不修改草稿' }}
    </p>
  </section>
</template>

<style scoped>
.review-scene { display:flex; flex-direction:column; flex:1; min-width:0; min-height:384px; }
.review-scene :deep(.venue-viewport) { min-height:360px; }
.review-pixi-surface { position:relative; flex:1; min-width:0; min-height:320px; background:#fff; overflow:hidden; }
.review-pixi-host { position:absolute; inset:0; touch-action:none; }
.review-fit-btn { position:absolute; top:8px; right:8px; z-index:4; padding:4px 10px; border:1px solid #cbd5e1; border-radius:6px; background:rgba(255,255,255,0.92); color:#1e293b; font-size:12px; cursor:pointer; }
.review-fit-btn:hover { background:#f1f5f9; }
.review-status, .review-error { position:absolute; top:48%; width:100%; margin:0; text-align:center; font-size:13px; color:#506982; }
.review-error { color:#991b1b; }
.selection { height:24px; margin:0; line-height:24px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#52617b; font-size:12px; }
</style>
