<script setup lang="ts">
import { computed } from "vue";
import { ElButton, ElInput } from "../ep";
import type { PlacementInput } from "./venue-draft-api";

const props = defineProps<{ placement: PlacementInput; disabled: boolean; canPreview: boolean }>();
const emit = defineEmits<{ locate: [x: number, z: number]; preview: []; cancel: [] }>();

// Empty input remains invalid until filled. Both fields write through the same path as canvas clicks.
function coordinate(axis: "x" | "z") {
  return computed<number | "">({
    get: () => Number.isFinite(props.placement[axis]) ? props.placement[axis] : "",
    set: value => {
      const number = typeof value === "number" ? value : Number.NaN;
      emit("locate", axis === "x" ? number : props.placement.x, axis === "z" ? number : props.placement.z);
    },
  });
}
const x = coordinate("x");
const z = coordinate("z");
</script>

<template>
  <form class="placement-form" novalidate @submit.prevent="canPreview && emit('preview')">
    <div class="coordinates">
      <label for="venue-placement-x">X 坐标（米）</label>
      <label for="venue-placement-z">Z 坐标（米）</label>
      <ElInput id="venue-placement-x" v-model.number="x" type="number" step="0.001" :disabled="disabled" />
      <ElInput id="venue-placement-z" v-model.number="z" type="number" step="0.001" :disabled="disabled" />
    </div>
    <div class="actions">
      <ElButton native-type="submit" type="primary" :disabled="!canPreview">预览放置</ElButton>
      <ElButton :disabled="disabled" @click="emit('cancel')">取消放置</ElButton>
    </div>
  </form>
</template>

<style scoped>
.placement-form { display:grid; gap:14px; }
.coordinates { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px 12px; }
.coordinates label { color:#485770; font-size:13px; }
.actions { display:flex; gap:8px; flex-wrap:wrap; }
</style>
