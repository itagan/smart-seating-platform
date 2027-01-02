<script setup lang="ts">
import { computed, nextTick, ref, useId } from "vue";
import { ElButton, ElInput } from "../ep";
import type { BatchBoundary } from "./venue-batch-bounds";
import type { BatchForm } from "./venue-batch";

/**
 * 批量操作检查器的模型契约。字段名与取值域由父级命令语义固定,不可改名;
 * 本组件是纯呈现表单:不做几何/数量校验、不发请求,
 * 是否允许预览(disabled/canPreview)及命令解释全部归父级。
 */
const model = defineModel<BatchForm>({ required: true });
const props = defineProps<{
  repair?: BatchBoundary["repair"];
  issue?: string;
  estimate?: string;
  copyOnly?: boolean;
  snapshotCopy?: boolean;
  pristine?: boolean;
  selectedCount: number;
  disabled: boolean;
  canPreview: boolean;
}>();
const emit = defineEmits<{ preview: []; cancel: []; align: [BatchForm["edge"]]; distribute: [BatchForm["axis"]] }>();

// useId 保证同页多份检查器实例的控件 id 不冲突,label 依赖它关联输入。
const formId = useId();
const fieldId = (field: string) => `${formId}-${field}`;

/**
 * 3x3 紧凑排列：布局变换（移动/对齐/分布）、扩展重排（复制/阵列/编号）与保护删除（锁定/解锁/删除）。
 * 选择模式只更新表单，预览与保存仍由现有命令处理。
 */
const modeOptions: { value: BatchForm["mode"]; label: string }[] = [
  { value: "move", label: "移动" },
  { value: "align", label: "对齐" },
  { value: "distribute", label: "分布" },
  { value: "copy", label: "复制" },
  { value: "array", label: "阵列" },
  { value: "arc_array", label: "扇形" },
  { value: "numbering", label: "编号" },
  { value: "lock", label: "锁定" },
  { value: "unlock", label: "解锁" },
  { value: "delete", label: "删除" },
];
const edgeOptions: { value: BatchForm["edge"]; label: string }[] = [
  { value: "left", label: "左缘" },
  { value: "right", label: "右缘" },
  { value: "front", label: "前缘" },
  { value: "back", label: "后缘" },
  { value: "centerX", label: "水平居中" },
  { value: "centerZ", label: "垂直居中" },
];
const axisOptions: { value: BatchForm["axis"]; label: string }[] = [
  { value: "x", label: "X 轴" },
  { value: "z", label: "Z 轴" },
];
const numberingOrderOptions: { value: BatchForm["numberingOrder"]; label: string }[] = [
  { value: "ROW_LTR", label: "左→右" },
  { value: "SERPENTINE", label: "蛇形 S" },
  { value: "CENTER_OUT", label: "中→两边" },
];

/** 各模式的用途说明;删除与锁定只说明显式复核,不提供额外坐标输入。 */
const modeHints: Record<BatchForm["mode"], string> = {
  move: "按同一偏移和角度调整所选物品。",
  copy: "以相同偏移复制所选物品，保留原件。",
  array: "从选中物品起，沿 X 排列各列，沿 Z 排列各行。",
  arc_array: "以指定圆心与半径生成扇形/圆弧排布，并自动向心朝向。",
  align: "按占地外缘或中心线对齐所选物品。",
  distribute: "沿所选轴将物品起始边等距排列。",
  numbering: "按前排左到右连续命名所选物品并更新席号前缀，保留稳定身份。",
  lock: "锁定所选物品以防止误移动或误调整；仅改保护状态。",
  unlock: "解除所选物品的布局锁定，保留原有几何与席位分配。",
  delete: "先核对将移除的物品和席位，再确认删除。",
};

function modeAllowed(value: BatchForm["mode"]) {
  if (!props.copyOnly) return true;
  if (props.snapshotCopy) return value === "copy";
  return value === "copy" || value === "lock" || value === "unlock";
}

// 父级会话按模式恢复输入，不让圆心与偏移等复用字段互相污染。
const mode = computed({
  get: () => model.value.mode,
  set: (value: BatchForm["mode"]) => { if (!modeAllowed(value)) return; model.value = { ...model.value, mode: value }; },
});
const prefix = computed({
  get: () => model.value.prefix,
  set: (value: string) => { model.value = { ...model.value, prefix: value }; },
});
const edge = computed({
  get: () => model.value.edge,
  set: (value: BatchForm["edge"]) => { model.value = { ...model.value, edge: value }; },
});
const axis = computed({
  get: () => model.value.axis,
  set: (value: BatchForm["axis"]) => { model.value = { ...model.value, axis: value }; },
});
const numberingOrder = computed({
  get: () => model.value.numberingOrder,
  set: (value: BatchForm["numberingOrder"]) => { model.value = { ...model.value, numberingOrder: value }; },
});

// 数值字段只在表单边界转换空值:清空记为 NaN 交给父级裁决,渲染时 NaN 显示为空串。
// 永不原地修改模型,始终以展开替换传播更新。
type NumberField = "dx" | "dz" | "yawDegrees" | "rows" | "columns" | "spacingX" | "spacingZ" | "start";
function numeric(field: NumberField) {
  return computed<number | "">({
    get: () => Number.isFinite(model.value[field]) ? model.value[field] : "",
    set: value => { model.value = { ...model.value, [field]: typeof value === "number" ? value : Number.NaN }; },
  });
}
const dx = numeric("dx");
const dz = numeric("dz");
const yaw = numeric("yawDegrees");
const rows = numeric("rows");
const columns = numeric("columns");
const spacingX = numeric("spacingX");
const spacingZ = numeric("spacingZ");
const start = numeric("start");

/**
 * 多选移动省略重复的数量和模式提示。字段在进入编辑会话后继续使用相同的排列。
 */
const inlineMove = computed(() => model.value.mode === "move" && props.selectedCount > 1);
/**
 * 修正仅填入建议字段，焦点跟随第一个变化的数值。用户仍需明确预览。
 */
async function repairBatch() {
  if (props.disabled || !props.repair) return;
  const changes = props.repair.changes;
  const key = (Object.keys(changes) as (keyof BatchForm)[]).find(key => changes[key] !== model.value[key]);
  const field = model.value.mode === 'arc_array' ? (key === 'dx' ? 'arc-cx' : 'arc-cz') : key;
  model.value = {...model.value,...changes};
  await nextTick();
  if (field) formElement.value?.querySelector<HTMLInputElement>(`[id="${fieldId(field)}"]`)?.focus();
}

const formElement = ref<HTMLFormElement>();

/** 数值输入只更新模型，表单提交后才请求参数预览。 */
function submitForm() {
  if (props.disabled || !props.canPreview) return;
  emit("preview");
}
</script>

<template>
  <form ref="formElement" class="batch-form" :class="{ pristine }" novalidate @submit.prevent="submitForm">
    <p v-if="!pristine && !inlineMove" class="summary">已选 {{ selectedCount }} 个对象</p>
    <p v-if="copyOnly" class="summary">{{ snapshotCopy ? '批量模式 · 复制剪贴板快照' : '布局锁定 · 按偏移复制' }}</p>
    <p v-if="!pristine && !inlineMove" class="hint">{{ modeHints[model.mode] ?? "" }}</p>

    <div v-if="model.mode === 'move'" class="fields">
      <div>
        <label :for="fieldId('dx')">水平偏移 dX（米）</label>
        <ElInput :id="fieldId('dx')" v-model.number="dx" type="number" step="0.1" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('dz')">进深偏移 dZ（米）</label>
        <ElInput :id="fieldId('dz')" v-model.number="dz" type="number" step="0.1" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('yaw')">朝向增量（°）</label>
        <ElInput :id="fieldId('yaw')" v-model.number="yaw" type="number" step="1" :disabled="disabled" />
      </div>
    </div>

    <div v-else-if="model.mode === 'copy'" class="fields">
      <div>
        <label :for="fieldId('dx')">复制偏移 dX（米）</label>
        <ElInput :id="fieldId('dx')" v-model.number="dx" type="number" step="0.1" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('dz')">复制偏移 dZ（米）</label>
        <ElInput :id="fieldId('dz')" v-model.number="dz" type="number" step="0.1" :disabled="disabled" />
      </div>
    </div>

    <div v-else-if="model.mode === 'array'" class="fields">
      <div>
        <label :for="fieldId('rows')">行数</label>
        <ElInput :id="fieldId('rows')" v-model.number="rows" type="number" step="1" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('columns')">列数</label>
        <ElInput :id="fieldId('columns')" v-model.number="columns" type="number" step="1" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('spacing-x')">X 间距（米）</label>
        <ElInput :id="fieldId('spacing-x')" v-model.number="spacingX" type="number" step="0.1" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('spacing-z')">Z 间距（米）</label>
        <ElInput :id="fieldId('spacing-z')" v-model.number="spacingZ" type="number" step="0.1" :disabled="disabled" />
      </div>
    </div>

    <div v-else-if="model.mode === 'arc_array'" class="fields">
      <div>
        <label :for="fieldId('arc-cx')">圆心 X（米）</label>
        <ElInput :id="fieldId('arc-cx')" v-model.number="dx" type="number" step="0.5" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('arc-cz')">圆心 Z（米）</label>
        <ElInput :id="fieldId('arc-cz')" v-model.number="dz" type="number" step="0.5" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('arc-radius')">半径（米）</label>
        <ElInput :id="fieldId('arc-radius')" v-model.number="spacingX" type="number" step="0.5" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('arc-count')">数量（个）</label>
        <ElInput :id="fieldId('arc-count')" v-model.number="rows" type="number" step="1" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('arc-start')">起始角（°）</label>
        <ElInput :id="fieldId('arc-start')" v-model.number="spacingZ" type="number" step="5" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('arc-sweep')">扫掠角（°）</label>
        <ElInput :id="fieldId('arc-sweep')" v-model.number="yaw" type="number" step="5" :disabled="disabled" />
      </div>
    </div>

    <div v-else-if="model.mode === 'numbering'" class="fields">
      <div>
        <label :for="fieldId('prefix')">编号前缀</label>
        <ElInput :id="fieldId('prefix')" v-model="prefix" type="text" maxlength="8" placeholder="如 T 或 VIP" :disabled="disabled" />
      </div>
      <div>
        <label :for="fieldId('start')">起始序号</label>
        <ElInput :id="fieldId('start')" v-model.number="start" type="number" step="1" :disabled="disabled" />
      </div>
      <div class="field" style="grid-column: 1 / -1">
        <span class="summary">编号顺序</span>
        <div class="batch-modes direction-options" role="group" aria-label="编号顺序">
          <ElButton v-for="option in numberingOrderOptions" :key="option.value" size="small" native-type="button"
                    :aria-pressed="numberingOrder === option.value" :disabled="disabled"
                    @click="numberingOrder = option.value">{{ option.label }}</ElButton>
        </div>
      </div>
    </div>

    <p v-if="issue" role="status" class="boundary">{{ issue }}</p>
    <p v-else-if="estimate" role="status" class="summary">{{ estimate }}</p>
    <ElButton v-if="repair" class="repair" size="small" type="primary" plain native-type="button"
              :disabled="disabled" @click="repairBatch">{{ repair.label }}</ElButton>

    <div v-if="pristine || model.mode === 'align'" class="field">
      <span v-if="pristine" class="summary">对齐物品</span>
      <div class="batch-modes direction-options" role="group" aria-label="对齐目标">
        <ElButton v-for="option in edgeOptions" :key="option.value" size="small" native-type="button"
                  :aria-pressed="pristine ? undefined : edge === option.value" :disabled="disabled"
                  @click="pristine ? emit('align', option.value) : edge = option.value">{{ option.label }}</ElButton>
      </div>
    </div>

    <div v-if="(pristine && selectedCount >= 3) || model.mode === 'distribute'" class="field">
      <span v-if="pristine" class="summary">等距分布</span>
      <div class="batch-modes direction-options" role="group" aria-label="分布轴">
        <ElButton v-for="option in axisOptions" :key="option.value" size="small" native-type="button"
                  :aria-pressed="pristine ? undefined : axis === option.value" :disabled="disabled"
                  @click="pristine ? emit('distribute', option.value) : axis = option.value">{{ option.label }}</ElButton>
      </div>
    </div>

    <div v-if="!snapshotCopy" class="batch-modes" role="group" aria-label="批量模式">
      <ElButton v-for="option in modeOptions.filter(o => o.value !== 'delete')" :key="option.value" native-type="button" size="small"
                :aria-pressed="mode === option.value" :disabled="disabled || !modeAllowed(option.value)"
                @click="mode = option.value">{{ option.label }}</ElButton>
    </div>
    <ElButton v-if="!snapshotCopy && modeAllowed('delete')" native-type="button" size="small" type="danger" plain
              class="batch-delete-mode" :aria-pressed="mode === 'delete'" :disabled="disabled"
              @click="mode = 'delete'">批量删除预览</ElButton>
    <div class="actions">
      <ElButton native-type="submit" type="primary" :disabled="!canPreview || disabled">
        {{ model.mode === 'delete' ? '预览删除' : pristine ? '应用移动' : '应用批量操作' }}
      </ElButton>
      <!-- 取消不随 disabled 禁用:输入被锁时仍可退出;父级如需阻止应自行拦截 cancel。 -->
      <ElButton v-if="!pristine" native-type="button" @click="emit('cancel')">取消</ElButton>
    </div>
  </form>
</template>

<style scoped>
/* 与 VenueTableForm 相同的紧凑两栏结构与配色,适配 272px 检查栏。 */
.boundary { margin:0; color:#923c15; font-size:12px; overflow-wrap:anywhere; line-height:1.5; }
.repair { white-space:normal; height:auto; min-height:28px; line-height:1.4; }
.batch-form { display: grid; gap: 8px; min-width: 0; }
/* 默认移动参数和预览入口相邻，额外排列操作列在其后。 */
.pristine .actions { grid-row:2; margin:0; }
.pristine .actions :deep(.el-button) { width:100%; }
.batch-modes { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:4px; }
.direction-options { grid-template-columns:repeat(2, minmax(0, 1fr)); }
.batch-modes :deep(.el-button) { margin:0; min-height:30px; padding-inline:4px; }
.batch-modes :deep([aria-pressed="true"]) { background:#edf3ff; border-color:#9cb6ed; color:#204fa5; }
.batch-delete-mode { width:100%; margin:0; }
/* 标签与字段共用组件内间距，覆盖原型的全局表单外边距。 */
.batch-form label:not(.el-checkbox):not(.el-radio):not(.el-switch) { margin:0; color:#485770; font-size:12px; line-height:1.4; }
.batch-form :deep(.el-input__wrapper), .batch-form :deep(.el-select__wrapper) { min-height:32px; }
.batch-form :deep(.el-input__inner) { height:30px; min-height:0; }
.field { display: grid; gap: 6px; min-width: 0; }
.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.fields > div { display: grid; gap: 6px; min-width: 0; }
.summary, .hint { margin: 0; color: var(--muted, #586a84); font-size: 12px; }
.delete-note { white-space: pre-line; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
</style>
