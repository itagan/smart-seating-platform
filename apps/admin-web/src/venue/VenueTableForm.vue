<script setup lang="ts">
import { computed } from "vue";
import { ElButton, ElInput } from "../ep";
import type { TableInput } from "./venue-draft-api";

const model = defineModel<TableInput>({ required: true });
const props = defineProps<{ round: boolean; equipment?: boolean; singleRow?: boolean; disabled: boolean; busy: boolean; dirty: boolean; frozen?: boolean; canPreview: boolean }>();
const emit = defineEmits<{ preview: []; cancel: [] }>();

type NumberField = "width" | "depth" | "seatsA" | "seatsB" | "numberStart";
function field(key: NumberField) {
  return computed({
    get: () => Number.isFinite(model.value[key]) ? model.value[key] : "",
    set: (value: number | "") => {
      /*
       * 空白字段保留无效状态，交给预览前校验。圆桌的两个尺寸始终共享同一直径。
       */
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
      <div v-if="!equipment">
        <label for="venue-table-seats-a">{{ round ? '圆桌席数' : singleRow ? '席位数量' : 'A 侧席数' }}</label>
        <ElInput id="venue-table-seats-a" v-model.number="seatsA" type="number" step="1" :disabled="disabled" />
      </div>
      <div v-if="!round && !equipment && !singleRow">
        <label for="venue-table-seats-b">B 侧席数</label>
        <ElInput id="venue-table-seats-b" v-model.number="seatsB" type="number" step="1" :disabled="disabled" />
      </div>
      <div v-if="!equipment"><label for="venue-table-prefix">席号前缀</label><ElInput id="venue-table-prefix" v-model="prefix" :disabled="disabled" /></div>
      <div v-if="!equipment"><label for="venue-table-start">起始编号</label><ElInput id="venue-table-start" v-model.number="start" type="number" step="1" :disabled="disabled" /></div>
    </div>
    <div v-if="!frozen" class="actions">
      <ElButton native-type="submit" type="primary" :disabled="!canPreview">{{ busy ? '正在预览…' : equipment ? '预览尺寸修改' : '预览席位配置' }}</ElButton>
      <ElButton :disabled="busy || !dirty" @click="emit('cancel')">{{ equipment ? '还原尺寸' : '还原席位配置' }}</ElButton>
    </div>
  </form>
</template>

<style scoped>
.table-form { display:grid; gap:6px; }
.fields { display:grid; gap:6px; }
.fields > div { display:grid; grid-template-columns:74px minmax(0,1fr); align-items:center; gap:6px 8px; }
.table-form.table-form label { margin:0; color:#485770; font-size:12px; text-align:left; }
.fields :deep(.el-input__wrapper) { min-height:30px; border-radius:8px; }
.fields :deep(.el-input__inner) { height:28px; }
.actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:6px; }
.actions :deep(.el-button) { flex:1 1 0; min-width:0; margin:0; border-radius:8px; }
</style>
