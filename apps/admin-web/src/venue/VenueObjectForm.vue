<script setup lang="ts">
import { computed } from "vue";
import { ElButton, ElInput } from "../ep";
import type { ObjectPose } from "./venue-draft-api";
import { angleLabel } from "./venue-footprint";

const pose = defineModel<ObjectPose>({ required: true });
const props = defineProps<{
  disabled: boolean; canPreview: boolean; frozen?: boolean;
  /**
   * 只接收位姿字段校验错误，候选和席位配置的错误由各自上下文呈现。
   */
  fieldIssue?: string;
  invalidFields?: readonly (keyof ObjectPose)[];
}>();

/**
 * 只给受校验影响的输入关联同一条错误说明。
 */
function fieldError(field: keyof ObjectPose) {
  return props.fieldIssue && props.invalidFields?.includes(field) ? {
    'aria-invalid':true, 'aria-describedby':'venue-transform-issue', class:'invalid-field',
  } : {};
}
const emit = defineEmits<{ preview: [] }>();

/**
 * 角度仅在表单显示时换算，编辑其他字段时保留确认态的弧度精度。
 */
const yaw = computed({
  get: () => Number.isFinite(pose.value.rotationY) ? angleLabel(pose.value.rotationY) : "",
  set: (value: number | "") => {
    if (value === angleLabel(pose.value.rotationY)) return;
    pose.value = { ...pose.value, rotationY: typeof value === "number" ? value * Math.PI / 180 : NaN };
  },
});
function coordinate(axis: "x" | "z") {
  return computed({
    get: () => Number.isFinite(pose.value[axis]) ? pose.value[axis] : "",
    set: (value: number | "") => { pose.value = { ...pose.value, [axis]: typeof value === "number" ? value : NaN }; },
  });
}
const x = coordinate("x");
const z = coordinate("z");
const name = computed({
  get: () => pose.value.name,
  set: (value: string) => { pose.value = { ...pose.value, name: value }; },
});
</script>

<template>
  <form class="object-form" :class="{ grouped: $slots.dimensions }" novalidate @submit.prevent="canPreview && emit('preview')">
    <strong v-if="$slots.dimensions">基础信息</strong>
    <label for="venue-object-name">物品名称</label>
    <ElInput id="venue-object-name" v-bind="fieldError('name')" v-model="name" maxlength="80" :disabled="disabled" />
    <slot name="dimensions" />
    <strong v-if="$slots.dimensions">位置与朝向</strong>
    <div class="coordinates">
      <div><label for="venue-object-x">X 坐标（米）</label><ElInput id="venue-object-x" v-bind="fieldError('x')" v-model.number="x" type="number" :disabled="disabled" /></div>
      <div><label for="venue-object-z">Z 坐标（米）</label><ElInput id="venue-object-z" v-bind="fieldError('z')" v-model.number="z" type="number" :disabled="disabled" /></div>
    </div>
    <label for="venue-object-yaw">朝向（°）</label>
    <ElInput id="venue-object-yaw" v-bind="fieldError('rotationY')" v-model.number="yaw" type="number" min="-180" max="180" :disabled="disabled" />
    <p v-if="fieldIssue" id="venue-transform-issue" class="field-issue" role="status">{{ fieldIssue }}</p>
    <ElButton v-if="!frozen" class="preview-action" native-type="submit" type="primary"
              :disabled="!canPreview">预览修改</ElButton>
  </form>
</template>

<style scoped>
.object-form,.coordinates > div { display:grid; gap:6px; }
.coordinates { display:grid; gap:6px; }
.object-form.object-form label { margin:0; color:#485770; font-size:13px; }
/*
 * 单选与位姿候选共享属性分组及字段节奏，保留相同的控件关联和错误位置。
 * 输入框使用整栏宽度，组间距用于区分基本信息与几何参数。
 */
.grouped { gap:9px; }
.grouped strong { margin:10px 0 2px; }
.grouped .coordinates { gap:12px; }
.grouped .coordinates > div { gap:8px; }
.object-form.grouped label { text-align:center; font-size:12px; }
.grouped :deep(.el-input__wrapper) { min-height:34px; }
.invalid-field :deep(.el-input__wrapper) { box-shadow:0 0 0 1px #b73949 inset; background:#fff6f7; }
.field-issue { margin:0; color:#7b2634; font-size:13px; }
.preview-action { width:100%; margin-top:4px; }
</style>
