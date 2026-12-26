<script setup lang="ts">
import { computed } from "vue";
import { ElButton, ElInput, ElOption, ElSelect } from "../ep";
import { featureKinds, type FeatureForm } from "./venue-features";

const model = defineModel<FeatureForm>({ required: true });
defineProps<{
  disabled: boolean;
  canPreview: boolean;
  previewLabel: string;
  cancelLabel?: string;
  dirty?: boolean;
  canDrawRect?: boolean;
  drawingRect?: boolean;
  expandSourceByDefault?: boolean;
}>();
const emit = defineEmits<{ preview: []; cancel: []; toggleDrawRect: [] }>();

/** 每个字段输出新副本；清空数值保持空输入，不把缺失的现场信息转换成零。 */
function coordinate(field: "x" | "z" | "width" | "depth" | "minimumWidth") {
  return computed<number | "">({
    get: () => Number.isFinite(model.value[field]) ? model.value[field]! : "",
    set: value => update({ [field]: typeof value === "number" && Number.isFinite(value) ? value : undefined }),
  });
}
function update(patch: Partial<FeatureForm>) {
  model.value = { ...model.value, ...patch };
}
const x = coordinate("x"), z = coordinate("z"), width = coordinate("width"), depth = coordinate("depth");
const minimumWidth = coordinate("minimumWidth");
</script>

<template>
  <form class="feature-form" novalidate @submit.prevent="() => { if (canPreview && !disabled) emit('preview'); }">
    <div class="field-row">
      <label for="feature-kind">要素类型</label>
      <ElSelect id="feature-kind" :model-value="model.kind" :disabled="disabled" @change="kind => update({ kind })">
        <ElOption v-for="(label, kind) in featureKinds" :key="kind" :value="kind" :label="label" />
      </ElSelect>
    </div>
    <div class="field-row">
      <label for="feature-name">要素名称</label>
      <ElInput id="feature-name" :model-value="model.name" :disabled="disabled" @update:model-value="name => update({ name })" />
    </div>
    <ElButton v-if="canDrawRect" size="small" :type="drawingRect ? 'primary' : 'default'" plain :disabled="disabled"
              @click="emit('toggleDrawRect')">
      {{ drawingRect ? '请在画布拖拽框选区域…（点击取消）' : '在画布拖框绘制区域' }}
    </ElButton>
    <div class="coordinates">
      <div class="field"><label for="feature-x">中心 X（米）</label><ElInput id="feature-x" v-model.number="x" aria-label="要素中心X" type="number" step=".1" :disabled="disabled" /></div>
      <div class="field"><label for="feature-z">中心 Z（米）</label><ElInput id="feature-z" v-model.number="z" aria-label="要素中心Z" type="number" step=".1" :disabled="disabled" /></div>
      <div class="field"><label for="feature-width">宽 X（米）</label><ElInput id="feature-width" v-model.number="width" aria-label="要素宽X" type="number" step=".1" :disabled="disabled" /></div>
      <div class="field"><label for="feature-depth">深 Z（米）</label><ElInput id="feature-depth" v-model.number="depth" aria-label="要素深Z" type="number" step=".1" :disabled="disabled" /></div>
    </div>
    <template v-if="model.kind === 'CHANNEL'">
      <div class="field-row"><label for="feature-threshold">最小净宽</label>
        <ElInput id="feature-threshold" v-model.number="minimumWidth" aria-label="通道最小净宽" type="number" step=".1" :disabled="disabled" /></div>
    </template>
    <details class="source-details" :open="expandSourceByDefault || undefined">
      <summary>来源与核验说明</summary>
      <div class="source-body">
        <div class="field">
          <label for="feature-source">空间要素来源</label>
          <ElSelect id="feature-source" :model-value="model.sourceKind" :disabled="disabled" @change="sourceKind => update({ sourceKind })">
            <ElOption label="用户录入 · 待核验" value="USER_UNVERIFIED" /><ElOption label="工程合成 · 非实测" value="SYNTHETIC" />
          </ElSelect>
        </div>
        <div class="field">
          <div class="label-row">
            <label for="feature-source-detail">来源说明</label>
            <ElButton v-if="!disabled && !model.sourceDetail.trim()" link type="primary" size="small"
                      @click="update({ sourceDetail: '会场搭建手动录入（待现场核验）' })">
              填入待核验说明
            </ElButton>
          </div>
          <ElInput id="feature-source-detail" :model-value="model.sourceDetail" :disabled="disabled" type="textarea" :rows="2"
                   placeholder="例如：会场现场复核 / 平面图导入（1–240字）"
                   @update:model-value="sourceDetail => update({ sourceDetail })" />
        </div>
        <template v-if="model.kind === 'CHANNEL'">
          <div class="field"><label for="feature-threshold-source">通道阈值来源</label>
            <ElInput id="feature-threshold-source" :model-value="model.thresholdSource" :disabled="disabled"
                     @update:model-value="thresholdSource => update({ thresholdSource })" /></div>
          <p class="hint">阈值由用户录入，尚未进行空间检查。</p>
        </template>
      </div>
    </details>
    <div class="actions">
      <ElButton native-type="submit" type="primary" :disabled="disabled || !canPreview">{{ previewLabel }}</ElButton>
      <ElButton v-if="dirty" :disabled="disabled" @click="emit('cancel')">{{ cancelLabel ?? '还原' }}</ElButton>
    </div>
    <slot name="footer-actions" />
  </form>
</template>

<style scoped>
.feature-form { display:grid; gap:7px; }
.field { display:grid; gap:3px; min-width:0; }
.field-row { display:grid; grid-template-columns:64px minmax(0,1fr); align-items:center; gap:6px 8px; }
.label-row { display:flex; align-items:center; justify-content:space-between; gap:6px; }
.feature-form label { margin:0; color:#485770; font-size:12px; }
.feature-form :deep(.el-input__wrapper),
.feature-form :deep(.el-select__wrapper) { min-height:30px; border-radius:8px; }
.feature-form :deep(.el-input__inner) { height:28px; }
.coordinates { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px 8px; }
.source-details { border-top:1px solid #eef2f8; padding-top:6px; }
.source-details summary { font-size:12px; color:#52617b; cursor:pointer; user-select:none; }
.source-body { display:grid; gap:7px; margin-top:6px; }
.hint { color:#52617b; margin:0; font-size:12px; }
.actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:2px; }
.actions :deep(.el-button--primary) { flex:1 1 auto; }
.actions :deep(.el-button + .el-button) { margin-left:0; }
</style>
