<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import VenueSceneViewport from './VenueSceneViewport.vue';
import VenueRoomCanvas from './VenueRoomCanvas.vue';
import { featureKinds, type FeatureKind } from './venue-features';
import { projectVenueView } from './venue-view-projection';
import type { ReviewDetail } from './venue-review-version';

const props = defineProps<{ detail: ReviewDetail }>();
// 此选择只属于固定版本，不与主工作台共享可写 ref 或编辑命令。
const selectedId = ref<string>();
const selectedSeatId = ref<string>();
const featureId = ref<string>();
const document = computed(() => props.detail.snapshot.document);
const layers = Object.keys(featureKinds) as FeatureKind[];
const view = computed(() => projectVenueView({ room: document.value.room,
  entities: document.value.entities, features: document.value.features }));
const selection = computed(() => ({ entityId: selectedId.value, entityIds: selectedId.value ? [selectedId.value] : [],
  seatId: selectedSeatId.value, featureId: featureId.value, enabled: true }));
const selected = computed(() => document.value.entities.find(item => item.entityId === selectedId.value));
const seat = computed(() => selected.value?.anchors.find(item => item.seatId === selectedSeatId.value));
const feature = computed(() => document.value.features.find(item => item.featureId === featureId.value));
watch(() => props.detail.summary.reviewId, () => { selectedId.value = selectedSeatId.value = featureId.value = undefined; });

function selectObject(id?: string) {
  if (id && !document.value.entities.some(item => item.entityId === id)) return;
  selectedId.value = id; selectedSeatId.value = featureId.value = undefined;
}
function selectFeature(id?: string) {
  if (id && !document.value.features.some(item => item.featureId === id)) return;
  featureId.value = id; selectedId.value = selectedSeatId.value = undefined;
}
function selectThree(value: { entityId: string; seatId?: string } | { featureId: string }) {
  if ('featureId' in value) selectFeature(value.featureId);
  else {
    selectObject(value.entityId);
    if (selected.value?.anchors.some(item => item.seatId === value.seatId)) selectedSeatId.value = value.seatId;
  }
}
</script>

<template>
  <section class="review-scene" aria-label="固定评审布局" :data-review-id="detail.summary.reviewId">
    <VenueSceneViewport :view="view" :selection="selection" :visible-kinds="layers" :context-key="detail.summary.reviewId"
      :revision="detail.summary.baseRevision" :source-label="document.room.source.detail" :readonly="true" @select="selectThree">
      <template #default="{ active }">
      <VenueRoomCanvas :inactive="!active" :confirmed="document.room" :entities="document.entities" :features="document.features"
        :selected-id="selectedId" :selected-ids="selection.entityIds" :selected-feature-id="featureId"
        :visible-feature-kinds="layers" :selectable="true" :feature-selectable="true" :editable="false"
        :reviewable="false" :hide-review-tools="true" @select="selectObject" @select-feature="selectFeature" />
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
.selection { height:24px; margin:0; line-height:24px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#52617b; font-size:12px; }
</style>
