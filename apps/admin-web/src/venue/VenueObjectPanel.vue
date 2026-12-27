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
  <div v-if="!findSeat || objectZones.length" class="resource-search object-zone-filter">
    <div class="zone-filter-row">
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
        显示 {{ listedEntities.length }}/{{ entities.length }} 件 · 已选 {{ selectedIds.length }} 件
        <template v-if="filteredSelectionCount">（{{ filteredSelectionCount }} 件在筛选外）</template>
      </span>
      <span v-if="objectZone">按已确认占地相交筛选</span>
    </p>
    <div class="placed-selection-tools">
      <ElButton
        size="small"
        :disabled="!canSelectObject || !listedEntities.length"
        @click="emit('selectMany', listedEntities.map((entity) => entity.entityId))"
      >
        全选结果
      </ElButton>
      <ElButton size="small" :disabled="!canSelectObject || !selectedIds.length" @click="emit('selectObject')">
        清空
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
          <span class="obj-name" :title="entity.name">
            {{ entity.name }}<em v-if="!entityDisplayed(entity, displayLayers)" class="obj-flag">隐藏</em>
          </span>
          <span class="obj-meta">
            <span v-if="entity.locked" class="obj-lock" title="已锁定">锁</span>
            <span>{{ entity.anchors.length }} 席</span>
          </span>
        </ElButton>
      </li>
    </ul>
    <ElButton v-if="listedEntities.length > objectLimit" size="small" plain
      @click="objectLimit += OBJECT_PAGE">
      显示更多（剩 {{ listedEntities.length - objectLimit }} 件）
    </ElButton>
  </template>
</template>

<style scoped>
.zone-filter-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
  align-items: center;
}
.zone-filter-row :deep(.el-button) {
  margin: 0;
  padding: 0 10px;
  height: 28px;
  min-height: 28px;
  border-radius: 7px;
}
.placed-filter-status {
  display: grid;
  gap: 2px;
  margin: 0;
  font-size: 11.5px;
  color: #52617b;
}
.placed-selection-tools {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.placed-selection-tools :deep(.el-button) {
  margin: 0;
  padding: 0 6px;
  height: 28px;
  min-height: 28px;
  border-radius: 7px;
  font-size: 11.5px;
  min-width: 0;
}
.placed-options {
  padding: 0 2px 0 0;
  margin: 0;
  list-style: none;
  display: grid;
  gap: 4px;
}
.placed-options .placed-option {
  justify-content: flex-start;
  width: 100%;
  height: auto;
  text-align: left;
  white-space: normal;
  padding: 5px 8px;
  min-height: 32px;
  border-radius: 8px;
  border-color: #e6edf7;
}
.placed-options .placed-option:hover:not(:disabled) {
  border-color: #bfd4f6;
  background: #f6faff;
}
.placed-options .placed-option :deep(> span) {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-width: 0;
}
.placed-options .placed-option[aria-pressed='true'] {
  background: #eef5ff;
  border-color: #b7d2fa;
  color: #1e3a6e;
}
.placed-options .placed-option.primary-object {
  border-inline-start: 2.5px solid var(--blue);
  background: #e7f0ff;
}
.placed-check {
  flex: none;
  display: grid;
  place-items: center;
  width: 14px;
  height: 14px;
  border: 1px solid #a9bad3;
  border-radius: 4px;
  font-size: 10px;
  line-height: 1;
}
.placed-option[aria-pressed='true'] .placed-check {
  background: var(--blue);
  border-color: var(--blue);
  color: #fff;
}
.obj-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 500;
  color: #1e293b;
}
.obj-flag {
  margin-left: 4px;
  font-style: normal;
  font-size: 10.5px;
  color: #94a3b8;
}
.obj-meta {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: #64748b;
  font-variant-numeric: tabular-nums;
}
.obj-lock {
  padding: 0 4px;
  border-radius: 4px;
  background: #fef3c7;
  color: #92400e;
  font-size: 10px;
  font-weight: 600;
}
</style>
