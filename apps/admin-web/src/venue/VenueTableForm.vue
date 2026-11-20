<script setup lang="ts">
import { computed } from "vue";
import { ElButton, ElInput } from "../ep";
import type { TableInput } from "./venue-draft-api";

const model = defineModel<TableInput>({ required: true });
const props = defineProps<{ round: boolean; disabled: boolean; busy: boolean; dirty: boolean; frozen?: boolean; canPreview: boolean }>();
const emit = defineEmits<{ preview: []; cancel: [] }>();

type NumberField = "width" | "depth" | "seatsA" | "seatsB" | "numberStart";
function field(key: NumberField) {
  return computed({
    get: () => Number.isFinite(model.value[key]) ? model.value[key] : "",
    set: (value: number | "") => {
      // Keep an empty field invalid. The round table has one diameter and one ring.
      const numeric = typeof value === "number" ? value : NaN;
      model.value = { ...model.value, [key]: numeric, ...(props.round && key === "width" ? { depth: numeric } : {}) };
    },
  });
}
const width = field("width");
const depth = field("depth");
const seatsA = field("seatsA");
const seatsB = field("seatsB");
const start = field("numberStart");
const prefix = computed({
  get: () => model.value.numberPrefix,
  set: (value: string) => { model.value = { ...model.value, numberPrefix: value }; },
});
</script>

<template>
  <form class="table-form" novalidate @submit.prevent="canPreview && emit('preview')">
    <div class="fields">
      <div>
        <label for="venue-table-width">{{ round ? '直径（米）' : '长（米）' }}</label>
        <ElInput id="venue-table-width" v-model.number="width" type="number" step="0.01" :disabled="disabled" />
      </div>
      <div v-if="!round">
        <label for="venue-table-depth">宽（米）</label>
        <ElInput id="venue-table-depth" v-model.number="depth" type="number" step="0.01" :disabled="disabled" />
      </div>
      <div>
        <label for="venue-table-seats-a">{{ round ? '圆桌席数' : 'A 侧席数' }}</label>
        <ElInput id="venue-table-seats-a" v-model.number="seatsA" type="number" step="1" :disabled="disabled" />
      </div>
      <div v-if="!round">
        <label for="venue-table-seats-b">B 侧席数</label>
        <ElInput id="venue-table-seats-b" v-model.number="seatsB" type="number" step="1" :disabled="disabled" />
      </div>
      <div><label for="venue-table-prefix">席号前缀</label><ElInput id="venue-table-prefix" v-model="prefix" :disabled="disabled" /></div>
      <div><label for="venue-table-start">起始编号</label><ElInput id="venue-table-start" v-model.number="start" type="number" step="1" :disabled="disabled" /></div>
    </div>
    <div v-if="!frozen" class="actions">
      <ElButton native-type="submit" type="primary" :disabled="!canPreview">{{ busy ? '正在预览…' : '预览席位配置' }}</ElButton>
      <ElButton :disabled="busy || !dirty" @click="emit('cancel')">还原席位配置</ElButton>
    </div>
  </form>
</template>

<style scoped>
.table-form,.fields > div { display:grid; gap:6px; }
.fields { display:grid; gap:6px; }
.table-form.table-form label { margin:0; color:#485770; font-size:13px; }
.actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
</style>
