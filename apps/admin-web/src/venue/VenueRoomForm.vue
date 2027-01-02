<script setup lang="ts">
import { computed, useId } from "vue";
import { ElButton, ElInput, ElOption, ElSelect } from "../ep";
import type { RoomInput } from "./venue-draft-api";

// 纯展示表单：只编辑模型并发出 preview/cancel，不做取数、校验或就绪判断（由父组件负责）。
const room = defineModel<RoomInput>({ required: true });
const props = defineProps<{ disabled: boolean; canPreview: boolean; submitLabel?: string }>();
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

const ROOM_SCALE_PRESETS = [
  { label: "研讨教室 10×8m", name: "小型研讨教室", width: 10, depth: 8, height: 3.5 },
  { label: "标准教室 14×10m", name: "大学标准教室", width: 14, depth: 10, height: 3.8 },
  { label: "阶梯教室 22×16m", name: "大学阶梯教室", width: 22, depth: 16, height: 5.5 },
  { label: "报告厅 30×22m", name: "学术报告厅", width: 30, depth: 22, height: 6.5 },
  { label: "百人宴会 38×30m", name: "百人圆桌宴会厅", width: 38, depth: 30, height: 7 },
  { label: "千人峰会 50×46m", name: "千人国际峰会厅", width: 50, depth: 46, height: 14 },
  { label: "三千会展 116×88m", name: "三千人综合会展厅", width: 116, depth: 88, height: 18 },
  { label: "万人体育馆 224×188m", name: "万人体育馆会场", width: 224, depth: 188, height: 36 },
] as const;

const PRESET_NAMES = new Set<string>(["新建会议厅", "合成会议厅", ...ROOM_SCALE_PRESETS.map(item => item.name)]);

function applyRoomScale(preset: typeof ROOM_SCALE_PRESETS[number]) {
  const currentName = room.value.name.trim();
  room.value = {
    name: !currentName || PRESET_NAMES.has(currentName) ? preset.name : room.value.name,
    width: preset.width,
    depth: preset.depth,
    height: preset.height,
    source: {
      kind: "SYNTHETIC",
      detail: room.value.source.detail.trim() || `工程合成尺度假定（${preset.label}，非实测场地）`,
    },
  };
}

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
    <div class="room-scale-presets" aria-label="常用场地尺度快填">
      <span>尺度参考</span>
      <div class="preset-pills">
        <button
          v-for="preset in ROOM_SCALE_PRESETS"
          :key="preset.label"
          type="button"
          class="scale-pill"
          :disabled="disabled"
          @click="applyRoomScale(preset)"
        >
          {{ preset.label }}
        </button>
      </div>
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
      <ElButton native-type="submit" type="primary" :disabled="!canPreview || disabled">{{ submitLabel || '预览房间' }}</ElButton>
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
.field > label {
  margin: 0;
  line-height: 1.3;
}
.room-scale-presets {
  display: grid;
  gap: 4px;
}
.room-scale-presets span {
  color: #52617b;
}
.preset-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.scale-pill {
  min-height: 24px;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid #d4dfef;
  background: #f6f9ff;
  color: #365293;
  font-size: 11px;
  line-height: 1.2;
  cursor: pointer;
}
.scale-pill:hover:not(:disabled) {
  border-color: #93b5f0;
  background: #eaf2ff;
}
.venue-room-dimensions {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.venue-room-dimensions .field {
  grid-template-columns: 64px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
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
/* 笔记本短屏保留尺寸来源说明，压缩字段间距并让预览入口随表单滚动可达。 */
@media (max-height: 800px) {
  .venue-room-form { gap: 6px; }
  .venue-room-form .field > label { min-height: 16px; line-height: 16px; margin: 0; padding-block: 0; }
  .venue-room-form .scale-pill { min-height: 26px; line-height: 16px; padding: 2px 5px; }
  .actions { position: sticky; bottom: 0; background: white; padding-block: 4px; z-index: 1; }
}
</style>
