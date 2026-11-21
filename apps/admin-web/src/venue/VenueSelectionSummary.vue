<script setup lang="ts">
/**
 * 只展示工作台传入的确认选择。候选投影可改变物品位姿或席位，
 * 此处的主选、构成及锁定说明仍来自已确认文档。
 */
defineProps<{
  inventory: { tables: number; equipment: number; seats: number };
  primaryName?: string;
  locked?: boolean;
}>();
</script>

<template>
  <div class="object-selection-summary" role="group" aria-label="当前选择摘要">
    <p v-if="primaryName"><strong>主选</strong> {{ primaryName }}</p>
    <p>{{ inventory.tables }} 桌组 · {{ inventory.equipment }} 设备 · {{ inventory.seats }} 席</p>
    <p v-if="locked">选择包含已锁定物品</p>
  </div>
</template>

<style scoped>
.object-selection-summary { display:grid; gap:4px; padding:8px; background:#f2f6fc; color:#415372; font-size:12px; overflow-wrap:anywhere; }
.object-selection-summary p { margin:0; }
</style>
