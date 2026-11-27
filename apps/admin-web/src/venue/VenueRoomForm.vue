<script setup lang="ts">
import { computed, useId } from "vue";
import { ElButton, ElInput, ElOption, ElSelect } from "../ep";
import type { RoomInput } from "./venue-draft-api";

// 纯展示表单：只编辑模型并发出 preview/cancel，不做取数、校验或就绪判断（由父组件负责）。
const room = defineModel<RoomInput>({ required: true });
const props = defineProps<{ disabled: boolean; canPreview: boolean }>();
const emit = defineEmits<{ preview: []; cancel: [] }>();

const formId = useId();
const fieldId = (field: string) => `${formId}-${field}`;

const name = computed({
  get: () => room.value.name,
  set: (value: string) => {
    room.value = { ...room.value, name: value };
  },
});
const sourceKind = computed({
  get: () => room.value.source.kind,
  set: (kind: RoomInput["source"]["kind"]) => {
    room.value = { ...room.value, source: { ...room.value.source, kind } };
  },
});
const sourceDetail = computed({
  get: () => room.value.source.detail,
  set: (detail: string) => {
    room.value = { ...room.value, source: { ...room.value.source, detail } };
  },
});

// Element Plus 的 v-model 负责同步输入与显示；固定初值会在重渲染时覆盖用户输入。
// 仅在表单边界转换空值，NaN 表示未完成输入，父级阻止它进入预览和请求。
type NumericField = "width" | "depth" | "height";
function numericModel(field: NumericField) {
  return computed<number | "">({
    get: () => Number.isFinite(room.value[field]) ? room.value[field] : "",
    set: value => {
      room.value = { ...room.value, [field]: typeof value === "number" ? value : Number.NaN };
    },
  });
}
const width = numericModel("width");
const depth = numericModel("depth");
const height = numericModel("height");

function submitForm() {
  if (props.disabled || !props.canPreview) return;
  emit("preview");
}
</script>

<template>
  <form class="venue-room-form" novalidate @submit.prevent="submitForm">
    <div class="field">
      <label :for="fieldId('name')">房间名称</label>
      <ElInput
        :id="fieldId('name')"
        v-model="name"
        type="text"
        maxlength="80"
        autocomplete="off"
        :disabled="disabled"
      />
    </div>
    <div class="venue-room-dimensions">
      <div class="field">
        <label :for="fieldId('width')">房间宽度</label>
        <div class="control">
          <ElInput
            :id="fieldId('width')"
            v-model.number="width"
            type="number"
            min="1"
            max="400"
            step="0.1"
            :disabled="disabled"
          />
          <span class="unit">米</span>
        </div>
      </div>
      <div class="field">
        <label :for="fieldId('depth')">房间进深</label>
        <div class="control">
          <ElInput
            :id="fieldId('depth')"
            v-model.number="depth"
            type="number"
            min="1"
            max="400"
            step="0.1"
            :disabled="disabled"
          />
          <span class="unit">米</span>
        </div>
      </div>
      <div class="field">
        <label :for="fieldId('height')">房间高度</label>
        <div class="control">
          <ElInput
            :id="fieldId('height')"
            v-model.number="height"
            type="number"
            min="1"
            max="60"
            step="0.1"
            :disabled="disabled"
          />
          <span class="unit">米</span>
        </div>
      </div>
    </div>
    <div class="field">
      <label :for="fieldId('source')">尺寸来源</label>
      <ElSelect :id="fieldId('source')" v-model="sourceKind" aria-label="尺寸来源" :disabled="disabled">
        <ElOption value="SYNTHETIC" label="工程合成 · 非实测" />
        <ElOption value="USER_UNVERIFIED" label="用户录入 · 待核验" />
      </ElSelect>
    </div>
    <div class="field">
      <label :for="fieldId('detail')">来源说明</label>
      <ElInput type="textarea"
        :id="fieldId('detail')"
        v-model="sourceDetail"
        :rows="3"
        maxlength="240"
        :disabled="disabled"
      />
    </div>
    <div class="actions">
      <ElButton native-type="submit" type="primary" :disabled="!canPreview || disabled">预览房间</ElButton>
      <ElButton native-type="button" :disabled="disabled" @click="emit('cancel')">
        取消编辑
      </ElButton>
    </div>
  </form>
</template>

<style scoped>
.venue-room-form {
  display: grid;
  gap: 10px;
  font-size: 12px;
  min-width: 0;
}
.field {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.venue-room-dimensions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
/* Numeric fields share the same compact width; the unit stays outside the input. */
.control { display:flex; align-items:center; gap:4px; }
.control :deep(.el-input) { min-width:0; }
.control :deep(.el-input__wrapper) { padding-inline:6px; }
.control :deep(input::-webkit-inner-spin-button) { appearance:none; }
.unit { color:var(--muted,#586a84); font-size:11px; flex-shrink:0; }
.actions { display:flex; gap:8px; margin-top:2px; }
.actions :deep(.el-button) { margin:0; }
.actions :deep(.el-button--primary) { flex:1; }
</style>
