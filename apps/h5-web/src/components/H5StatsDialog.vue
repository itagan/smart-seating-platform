<script setup lang="ts">
import { ElButton, ElDialog } from "../lib/ep";
import type { SeatingProjection } from "../lib/seating-projection";

/**
 * 工作人员全场上座率按分区统计弹窗：
 * 展示总上座率、空闲可排、锁定与停用席位，并支持点击分区行快速聚焦画布。
 */
defineProps<{
  open: boolean;
  overallOccupancyPct: number;
  projection: SeatingProjection | null;
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
  selectZone: [featureId: string];
}>();
</script>

<template>
  <ElDialog
    :model-value="open"
    title="全场上座率统计"
    width="min(92vw, 420px)"
    @update:model-value="emit('update:open', Boolean($event))"
  >
    <div v-if="projection" class="stats-dialog">
      <p class="stats-overall">
        总上座率 <strong>{{ overallOccupancyPct }}%</strong>（已排 {{ projection.totals.occupiedSeats }} /
        {{ projection.totals.totalSeats }} 席 · 空闲可排 {{ projection.totals.availableSeats }} · 锁定
        {{ projection.totals.lockedSeats }} · 停用 {{ projection.totals.disabledSeats }}）
      </p>
      <ul class="stats-zone-list">
        <li v-for="zone in projection.zones" :key="zone.featureId">
          <button type="button" class="stats-zone-btn" @click="emit('selectZone', zone.featureId)">
            <div class="stats-zone-row">
              <strong>{{ zone.name }}</strong>
              <span>
                {{ zone.occupiedSeats }}/{{ zone.totalSeats }} ({{
                  zone.totalSeats ? Math.round((zone.occupiedSeats / zone.totalSeats) * 100) : 0
                }}%)
              </span>
            </div>
            <div class="stats-bar">
              <div
                class="stats-bar-fill"
                :style="{
                  width: `${zone.totalSeats ? Math.round((zone.occupiedSeats / zone.totalSeats) * 100) : 0}%`,
                }"
              />
            </div>
          </button>
        </li>
      </ul>
    </div>
    <template #footer>
      <ElButton @click="emit('update:open', false)">关闭</ElButton>
    </template>
  </ElDialog>
</template>

<style scoped>
.stats-dialog {
  display: grid;
  gap: 10px;
}

.stats-overall {
  margin: 0;
  font-size: 13px;
  color: #334155;
}

.stats-zone-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
  max-height: 280px;
  overflow: auto;
}

.stats-zone-btn {
  width: 100%;
  display: grid;
  gap: 5px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  text-align: left;
  cursor: pointer;
}

.stats-zone-row {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: #1e293b;
}

.stats-bar {
  height: 6px;
  border-radius: 999px;
  background: #e2e8f0;
  overflow: hidden;
}

.stats-bar-fill {
  height: 100%;
  background: #2563eb;
  border-radius: 999px;
}
</style>
