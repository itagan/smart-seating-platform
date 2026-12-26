<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { ElButton, ElInput } from "../ep";
import type { ObjectPose } from "./venue-draft-api";
import { angleLabel, formatAngleDisplay, formatCoord, type RoomPoint } from "./venue-footprint";

const pose = defineModel<ObjectPose>({ required: true });
const props = defineProps<{
  disabled: boolean; canPreview: boolean; frozen?: boolean;
  /**
   * 只接收位姿字段校验错误，候选和席位配置的错误由各自上下文呈现。
   */
  repair?: Partial<RoomPoint>;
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
/**
 * 输入修正后原按钮随错误一起消失。将焦点放回修正的首个坐标，
 * 保留未提交状态，避免一次键盘操作直接打开确认候选。
 */
const form = ref<HTMLFormElement>();
const repairLabel = computed(() => (["x","z"] as const)
  .filter(axis => props.repair?.[axis] !== undefined)
  .map(axis => axis.toUpperCase() + " " + props.repair?.[axis]).join(" · "));
async function repairCoordinates() {
  if (!props.repair || props.disabled || props.frozen) return;
  const axis = props.repair.x !== undefined ? "x" : "z";
  pose.value = {...pose.value,...props.repair};
  await nextTick();
  form.value?.querySelector<HTMLInputElement>("#venue-object-" + axis)?.focus();
}
const emit = defineEmits<{ preview: [] }>();

/**
 * 角度仅在表单显示时换算，编辑其他字段时保留确认态的弧度精度。
 */
const yaw = computed({
  get: () => Number.isFinite(pose.value.rotationY) ? formatAngleDisplay(pose.value.rotationY) : "",
  set: (value: number | "") => {
    if (value === formatAngleDisplay(pose.value.rotationY) || value === angleLabel(pose.value.rotationY)) return;
    pose.value = { ...pose.value, rotationY: typeof value === "number" ? value * Math.PI / 180 : NaN };
  },
});
function coordinate(axis: "x" | "z") {
  return computed({
    get: () => Number.isFinite(pose.value[axis]) ? formatCoord(pose.value[axis], 3) : "",
    set: (value: number | "") => {
      if (typeof value === "number" && value === formatCoord(pose.value[axis], 3)) return;
      pose.value = { ...pose.value, [axis]: typeof value === "number" ? value : NaN };
    },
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
  <form ref="form" class="object-form" :class="{ grouped: $slots.dimensions }" novalidate @submit.prevent="canPreview && emit('preview')">
    <strong v-if="$slots.dimensions">基础信息</strong>
    <div class="field-row">
      <label for="venue-object-name">物品名称</label>
      <ElInput id="venue-object-name" v-bind="fieldError('name')" v-model="name" maxlength="80" :disabled="disabled" />
    </div>
    <slot name="dimensions" />
    <strong v-if="$slots.dimensions">位置与朝向</strong>
    <div class="coordinates">
      <div class="field-row"><label for="venue-object-x">X 坐标（米）</label><ElInput id="venue-object-x" v-bind="fieldError('x')" v-model.number="x" type="number" :disabled="disabled" /></div>
      <div class="field-row"><label for="venue-object-z">Z 坐标（米）</label><ElInput id="venue-object-z" v-bind="fieldError('z')" v-model.number="z" type="number" :disabled="disabled" /></div>
    </div>
    <div class="field-row">
      <label for="venue-object-yaw">朝向（°）</label>
      <ElInput id="venue-object-yaw" v-bind="fieldError('rotationY')" v-model.number="yaw" type="number" min="-180" max="180" :disabled="disabled" />
    </div>
    <p v-if="fieldIssue" id="venue-transform-issue" class="field-issue" role="status">{{ fieldIssue }}</p>
    <ElButton v-if="repair && !frozen" size="small" plain type="primary" native-type="button"
              :disabled="disabled" @click="repairCoordinates">填入 {{ repairLabel }} 米</ElButton>
    <ElButton v-if="!frozen" class="preview-action" native-type="submit" type="primary"
              :disabled="!canPreview">应用保存</ElButton>
  </form>
</template>

<style scoped>
.object-form,.coordinates { display:grid; gap:6px; }
.field-row { display:grid; grid-template-columns:74px minmax(0,1fr); align-items:center; gap:6px 8px; }
.object-form.object-form label { margin:0; color:#485770; font-size:12px; text-align:left; }
/*
 * 单选与位姿候选采用横向标签-输入行，保留 X 在 Z 上方且等宽的校验布局，
 * 同时压缩垂直占位，让预览入口与桌型折叠组在 720px 笔记本屏上无需反复滚动。
 */
.grouped { gap:7px; }
.grouped strong { margin:6px 0 0; padding-top:8px; border-top:1px solid #eef2f8; font-size:12px; font-weight:600; color:#1e293b; }
.grouped strong:first-of-type { margin-top:0; padding-top:0; border-top:0; }
.grouped .coordinates { gap:6px; }
.grouped :deep(.el-input__wrapper) { min-height:30px; border-radius:8px; }
.grouped :deep(.el-input__inner) { height:28px; }
.invalid-field :deep(.el-input__wrapper) { box-shadow:0 0 0 1px #b73949 inset; background:#fff6f7; }
.field-issue { margin:0; color:#7b2634; font-size:12px; }
.object-form .el-button + .el-button { margin-left:0; }
.preview-action { width:100%; margin-top:4px; border-radius:8px; }
</style>
