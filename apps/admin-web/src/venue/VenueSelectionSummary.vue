<script setup lang="ts">
import { computed } from "vue";
import type { VenueEntity } from "./venue-draft-api";
import { angleLabel } from "./venue-footprint";
import { venueKindLabels } from "./venue-view-projection";
/**
 * 只展示工作台传入的确认选择。候选投影可改变物品位姿或席位，
 * 此处的主选、构成及锁定说明仍来自已确认文档。
 */
const props = defineProps<{
  inventory: { tables: number; equipment: number; seats: number };
  primaryName?: string;
  locked?: boolean;
  protection?: { objects: number; seats: number };
  accessibleName?: string;
  single?: boolean;
  objects?: readonly VenueEntity[];
}>();

/**
 * 多选只显示所有已确认对象共有的值。分别核对 X、Z 和朝向，
 * 至少一个字段不同时保留各字段的真实差异。
 */
const common = computed(() => {
  const objects = props.objects;
  const first = objects?.[0];
  if (!objects || objects.length < 2 || !first) return;
  const type = objects.every(item => item.kind === first.kind) ? venueKindLabels[first.kind] : "混合";
  const dimensions = objects.every(item =>
    item.width === first.width && item.depth === first.depth && item.height === first.height)
    ? `${first.width} × ${first.depth} × ${first.height} 米` : "不同值";
  const x = objects.every(item => item.x === first.x) ? `${first.x} 米` : "不同值";
  const z = objects.every(item => item.z === first.z) ? `${first.z} 米` : "不同值";
  const yaw = objects.every(item => item.rotationY === first.rotationY) ? `${angleLabel(first.rotationY)}°` : "不同值";
  return { type, dimensions, x, z, yaw };
});
</script>

<template>
  <div class="object-selection-summary" :class="{ single }" role="group" :aria-label="accessibleName ?? '当前选择摘要'">
    <p v-if="primaryName"><strong>主选</strong> {{ primaryName }}</p>
    <p class="selection-inventory">{{ inventory.tables }} 桌组 · {{ inventory.equipment }} 设备 · {{ inventory.seats }} 席</p>
    <p v-if="common">类型 {{ common.type }} · 尺寸 {{ common.dimensions }}</p>
    <p v-if="common">X {{ common.x }} · Z {{ common.z }} · 朝向 {{ common.yaw }}</p>
    <div v-if="protection" class="selection-protection">
      <p>{{ protection.objects }} 件锁定物品 · {{ protection.seats }} 个锁定席位</p>
      <p v-if="inventory.seats">分配上下文未加载</p>
    </div>
    <p v-else-if="locked">选择包含已锁定物品</p>
  </div>
</template>

<style scoped>
.object-selection-summary { display:grid; gap:4px; padding:8px; background:#f2f6fc; color:#415372; font-size:12px; overflow-wrap:anywhere; }
.object-selection-summary p { margin:0; }
.selection-protection { display:grid; gap:4px; color:#52617b; }
.single { gap:8px; padding:0; background:transparent; }
.single .selection-inventory { padding:9px; border:1px solid #dbe5f2; border-radius:5px; background:#f6f9fd; }
.single .selection-protection { padding:8px; background:#edf3fc; }
</style>
