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
    <div v-if="protection" class="selection-protection" :class="{ quiet: !protection.objects && !protection.seats }">
      <p>{{ protection.objects }} 件锁定物品 · {{ protection.seats }} 个锁定席位<template v-if="inventory.seats"> · <span class="nowrap-phrase" title="当前处于会场搭建视图，未加载排座名单；删除前请留意席位锁定状态">分配上下文未加载</span></template></p>
    </div>
    <p v-else-if="locked">选择包含已锁定物品</p>
  </div>
</template>

<style scoped>
.object-selection-summary { display:grid; gap:5px; padding:10px; border-radius:10px; background:#f6f9fe; border:1px solid #e4ebf5; color:#415372; font-size:12px; overflow-wrap:break-word; }
.nowrap-phrase { white-space:nowrap; }
.object-selection-summary p { margin:0; }
.selection-protection { display:grid; gap:4px; color:#52617b; }
.single { gap:6px; padding:0; background:transparent; border:0; border-radius:0; }
.single .selection-inventory { padding:8px 10px; border:1px solid #e1e9f5; border-radius:10px; background:#f7fafe; font-weight:500; color:#1e293b; }
.single .selection-protection { padding:7px 10px; background:#edf3fc; border-radius:10px; }
.single .selection-protection.quiet { padding:0 2px; background:transparent; font-size:11px; color:#586a84; }
</style>
