<script setup lang="ts">
import { computed } from "vue";
import { VanButton, VanPopup } from "../lib/vant";
import type { SeatingProjection } from "../lib/seating-projection";

/**
 * 工作人员全场上座率按分区统计弹窗（Vant 底部弹出层）：
 * 展示总上座率、空闲可排、锁定与停用席位，并支持点击分区行快速聚焦画布。
 */
const props = defineProps<{
  open: boolean;
  overallOccupancyPct: number;
  projection: SeatingProjection | null;
}>();

const unzonedSummary = computed(() => {
  const proj = props.projection;
  if (!proj) return null;
  let totalSeats = 0;
  let occupiedSeats = 0;
  for (const s of proj.seats) {
    if (!s.zoneId) {
      totalSeats += 1;
      if (s.person) occupiedSeats += 1;
    }
  }
  return totalSeats > 0 ? { totalSeats, occupiedSeats } : null;
});

const emit = defineEmits<{
  "update:open": [value: boolean];
  selectZone: [featureId: string];
  selectUnzoned: [];
}>();
</script>

<template>
  <VanPopup
    :show="open"
    position="bottom"
    round
    closeable
    safe-area-inset-bottom
    class="h5-stats-popup"
    teleport="body"
    @update:show="emit('update:open', Boolean($event))"
  >
    <div v-if="projection" class="stats-dialog">
      <h3 class="stats-title">全场上座率统计</h3>
      <p class="stats-overall">
        总上座率 <strong>{{ overallOccupancyPct }}%</strong>（已排 {{ projection.totals.occupiedSeats }} /
        {{ projection.totals.totalSeats }} 席 · 空闲可用 {{ projection.totals.availableSeats }} · 锁定
        {{ projection.totals.lockedSeats }} · 不可用 {{ projection.totals.disabledSeats }}）
      </p>
      <ul v-if="projection.zones.length || unzonedSummary" class="stats-zone-list">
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
                :class="{ 'is-full': zone.totalSeats > 0 && zone.occupiedSeats >= zone.totalSeats }"
                :style="{
                  width: `${zone.totalSeats ? Math.round((zone.occupiedSeats / zone.totalSeats) * 100) : 0}%`,
                }"
              />
            </div>
          </button>
        </li>
        <li v-if="unzonedSummary" class="stats-unzoned-item">
          <button type="button" class="stats-zone-btn" @click="emit('selectUnzoned')">
            <div class="stats-zone-row">
              <strong>未分区桌台</strong>
              <span>
                {{ unzonedSummary.occupiedSeats }}/{{ unzonedSummary.totalSeats }} ({{
                  Math.round((unzonedSummary.occupiedSeats / unzonedSummary.totalSeats) * 100)
                }}%)
              </span>
            </div>
            <div class="stats-bar">
              <div
                class="stats-bar-fill"
                :class="{ 'is-full': unzonedSummary.occupiedSeats >= unzonedSummary.totalSeats }"
                :style="{
                  width: `${Math.round((unzonedSummary.occupiedSeats / unzonedSummary.totalSeats) * 100)}%`,
                }"
              />
            </div>
          </button>
        </li>
      </ul>
      <p v-else class="stats-empty">当前方案暂无席位数据。</p>
      <VanButton block size="small" @click="emit('update:open', false)">关闭</VanButton>
    </div>
  </VanPopup>
</template>

<style scoped>
.stats-dialog {
  display: grid;
  gap: 10px;
  padding: 16px 16px calc(16px + env(safe-area-inset-bottom, 0px));
  max-height: 78dvh;
  box-sizing: border-box;
  overflow: auto;
}

.stats-title {
  margin: 0;
  font-size: 16px;
  color: var(--van-text-color, #0f172a);
}

.stats-overall {
  margin: 0;
  font-size: 13px;
  color: var(--van-text-color-2, #334155);
}

.stats-zone-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
  max-height: 45vh;
  overflow: auto;
}

.stats-zone-btn {
  width: 100%;
  box-sizing: border-box;
  display: grid;
  gap: 5px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--van-border-color, #e2e8f0);
  background: var(--van-background, #f8fafc);
  text-align: left;
  cursor: pointer;
}

.stats-zone-btn:active {
  background: var(--van-active-color, #eff6ff);
}

.stats-empty {
  margin: 0;
  font-size: 13px;
  color: var(--van-text-color-2, #64748b);
}

.stats-zone-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--van-text-color, #1e293b);
}
.stats-zone-row strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.stats-zone-row span {
  flex-shrink: 0;
  white-space: nowrap;
}

.stats-bar {
  height: 6px;
  border-radius: 999px;
  background: var(--van-border-color, #e2e8f0);
  overflow: hidden;
}

.stats-bar-fill {
  height: 100%;
  background: #1989fa;
  border-radius: 999px;
}

.stats-bar-fill.is-full {
  background: #07c160;
}
</style>
