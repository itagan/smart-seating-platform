<script setup lang="ts">
import { ref, watch } from 'vue';
import { ElButton, ElOption, ElSelect } from '../ep';
import VenueSeatFinder from './VenueSeatFinder.vue';
import VenueSelectionSummary from './VenueSelectionSummary.vue';
import type { VenueLayers } from '../venue-layers';
import { entityDisplayed } from './venue-display-state';
import type { VenueEntity } from './venue-draft-api';
import type { VenueFeature } from './venue-features';

/**
 * 会场左栏「场景对象」资源导航与多选列表面板：
 * 负责分区筛选、按席号检索、已选摘要与多选/单选交互，
 * 所有状态变更通过事件回传至 ProductionVenue，不直接写草稿或旁路命令。
 */
const props = defineProps<{
  entities: readonly VenueEntity[];
  zoneEntities: readonly VenueEntity[];
  listedEntities: readonly VenueEntity[];
  objectZones: readonly VenueFeature[];
  objectZoneMatches: ReadonlyMap<string, ReadonlySet<string>>;
  objectZone?: VenueFeature;
  objectZoneId: string;
  findSeat: boolean;
  seatQuery: string;
  selectedSeatId?: string;
  canSelectObject: boolean;
  selectedIds: readonly string[];
  filteredSelectionCount: number;
  selectedObjects: readonly VenueEntity[];
  selectedInventory: { tables: number; seats: number; equipment: number };
  primarySelection?: VenueEntity;
  selectedHasLocks: boolean;
  displayLayers: VenueLayers;
  rowSelection: (entityId: string) => string | undefined;
}>();

const emit = defineEmits<{
  'update:objectZoneId': [value: string];
  locateObjectZone: [];
  locateVenueSeat: [entityId: string, seatId: string];
  selectMany: [entityIds: string[]];
  selectObject: [entityId?: string, toggle?: boolean];
}>();

const seatFinder = ref<InstanceType<typeof VenueSeatFinder>>();
const OBJECT_PAGE = 100;
const objectLimit = ref(OBJECT_PAGE);
watch([() => props.listedEntities.length, () => props.objectZoneId], () => {
  objectLimit.value = OBJECT_PAGE;
});

function locateUniqueSeat(event: Event) {
  seatFinder.value?.locateUnique(event as KeyboardEvent);
}

defineExpose({ locateUniqueSeat });
</script>

<template>
  <h2>场景对象 · {{ entities.length }}</h2>
  <div v-if="!findSeat || objectZones.length" class="resource-search object-zone-filter">
    <div style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px;align-items:center;">
      <ElSelect
        id="venue-object-zone"
        size="small"
        :model-value="objectZoneId"
        aria-label="对象分区筛选"
        placeholder="全部分区"
        :disabled="!objectZones.length"
        @update:model-value="emit('update:objectZoneId', String($event ?? ''))"
      >
        <ElOption value="" label="全部分区" />
        <ElOption
          v-for="zone in objectZones"
          :key="zone.featureId"
          :value="zone.featureId"
          :label="`${zone.name}（${objectZoneMatches.get(zone.featureId)?.size ?? 0} 件）`"
        />
      </ElSelect>
      <ElButton size="small" :disabled="!objectZone || !canSelectObject" @click="emit('locateObjectZone')">
        定位
      </ElButton>
    </div>
  </div>
  <VenueSeatFinder
    v-if="findSeat"
    ref="seatFinder"
    :query="seatQuery"
    :entities="zoneEntities"
    :disabled="!canSelectObject"
    :selected-id="selectedSeatId"
    @locate="(entityId, seatId) => emit('locateVenueSeat', entityId, seatId)"
  />
  <template v-else>
    <p class="hint placed-filter-status" role="status">
      <span>
        显示 {{ listedEntities.length }} / {{ entities.length }} 件 · 已选 {{ selectedIds.length }} 件
        <template v-if="filteredSelectionCount"> · {{ filteredSelectionCount }} 件在筛选外</template>
      </span>
      <span v-if="objectZone">按已确认占地相交筛选。</span>
    </p>
    <div class="placed-selection-tools">
      <ElButton
        size="small"
        :disabled="!canSelectObject || !listedEntities.length"
        @click="emit('selectMany', listedEntities.map((entity) => entity.entityId))"
      >
        全选搜索结果
      </ElButton>
      <ElButton size="small" :disabled="!canSelectObject || !selectedIds.length" @click="emit('selectObject')">
        清空选择
      </ElButton>
    </div>
    <VenueSelectionSummary
      v-if="selectedObjects.length"
      accessible-name="场景对象选择摘要"
      :inventory="selectedInventory"
      :primary-name="primarySelection?.name"
      :locked="selectedHasLocks"
    />
    <p v-if="!entities.length" class="hint">草稿中还没有物品。</p>
    <p v-else-if="!listedEntities.length" class="hint">
      没有匹配的物品{{ objectZone ? '，可调整名称或分区筛选。' : '，清空搜索可查看全部。' }}
    </p>
    <ul v-else class="placed-options">
      <li v-for="entity in listedEntities.slice(0, objectLimit)" :key="entity.entityId">
        <ElButton
          class="placed-option"
          :class="{ 'primary-object': primarySelection?.entityId === entity.entityId }"
          :aria-pressed="selectedIds.includes(entity.entityId)"
          :aria-description="rowSelection(entity.entityId)"
          :disabled="!canSelectObject"
          @click="emit('selectObject', entity.entityId, true)"
        >
          <span class="placed-check" aria-hidden="true">{{ selectedIds.includes(entity.entityId) ? '✓' : '' }}</span>
          <span class="draft-entry">
            <span>{{ entity.name }}{{ !entityDisplayed(entity, displayLayers) ? ' · 已隐藏' : '' }}</span>
            <small>
              {{ entity.anchors.length }} 席{{ entity.locked ? ' · 已锁定' : '' }}
              <span v-if="rowSelection(entity.entityId)" class="placed-role" aria-hidden="true">
                · {{ rowSelection(entity.entityId) }}
              </span>
            </small>
          </span>
        </ElButton>
      </li>
    </ul>
    <ElButton v-if="listedEntities.length > objectLimit" size="small" plain
      @click="objectLimit += OBJECT_PAGE">
      显示更多对象（还有 {{ listedEntities.length - objectLimit }} 件）
    </ElButton>
  </template>
</template>

<style scoped>
.object-zone-filter :deep(.el-select),
.object-zone-filter :deep(.el-button) {
  width: 100%;
}
.placed-filter-status {
  display: grid;
  gap: 4px;
  margin: 0;
}
.placed-selection-tools {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 4px;
}
.placed-selection-tools :deep(.el-button) {
  margin: 0;
  padding: 0 6px;
  font-size: 11px;
  min-width: 0;
}
.placed-options {
  padding: 0;
  margin: 0;
  list-style: none;
  display: grid;
  gap: 6px;
  max-height: calc(100dvh - 260px);
  overflow: auto;
  padding-inline-end: 4px;
}
.placed-options .placed-option {
  justify-content: flex-start;
  width: 100%;
  height: auto;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
  gap: 8px;
  padding: 5px 7px;
  min-height: 38px;
  border-radius: 4px;
}
.placed-options .placed-option :deep(> span) {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.placed-options .placed-option[aria-pressed='true'] {
  background: #eef5ff;
  color: #263857;
}
.placed-options .placed-option.primary-object {
  border-inline-start: 2px solid var(--blue);
  background: #e7f0ff;
}
.placed-check {
  flex: none;
  display: grid;
  place-items: center;
  width: 14px;
  height: 14px;
  border: 1px solid #a9bad3;
  border-radius: 3px;
  font-size: 11px;
}
.placed-option[aria-pressed='true'] .placed-check {
  background: var(--blue);
  border-color: var(--blue);
  color: #fff;
}
.placed-role {
  color: #305a9d;
}
.draft-entry {
  display: grid;
  gap: 3px;
}
.draft-entry small {
  color: #52627e;
}
</style>
