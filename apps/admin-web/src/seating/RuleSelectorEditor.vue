<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElButton, ElInput, ElOption, ElSelect } from '../ep';
import RuleMatchReview from './RuleMatchReview.vue';
import { countSelectorMatches } from './seating-rules';
import type {
  PersonSummary,
  RuleCondition,
  RuleConditionField,
  RuleConditionOp,
  RulePersonSelector,
} from './seating-types';

const props = defineProps<{
  /** 当前规则 ID，用于切换规则时重建人员核对面板状态。 */
  ruleId: string;
  selector: RulePersonSelector;
  people: readonly PersonSummary[];
  /** 可选字段清单（含本场自定义文本列）。 */
  columns: readonly { id: RuleConditionField; name: string }[];
  departments: readonly string[];
  canEdit: boolean;
  busy: boolean;
}>();

const emit = defineEmits<{
  'update:selector': [selector: RulePersonSelector];
  manageFields: [];
}>();

const fieldsShortcut = ref<InstanceType<typeof ElButton>>();
const matchedCount = computed(() => countSelectorMatches(props.people, props.selector));

/**
 * 切换适用人员范围类型时构造合法的默认选择器，
 * 避免切换瞬间产生空部门或空条件列表导致校验误报。
 */
function setSelectorKind(kind: RulePersonSelector['kind']) {
  const nextSelector: RulePersonSelector =
    kind === 'ALL'
      ? { kind: 'ALL' }
      : kind === 'VIP'
        ? { kind: 'VIP' }
        : kind === 'DEPARTMENT'
          ? { kind: 'DEPARTMENT', department: props.departments[0] ?? '' }
          : kind === 'PERSON'
            ? { kind: 'PERSON', personId: props.people[0]?.personId ?? '' }
            : {
                kind: 'MATCH',
                matchMode: 'ALL',
                conditions: [
                  { field: 'department', op: 'EQUALS', value: props.departments[0] ?? '' },
                ],
              };
  emit('update:selector', nextSelector);
}

function updateMatchMode(matchMode: 'ALL' | 'ANY') {
  if (props.selector.kind !== 'MATCH') return;
  emit('update:selector', { ...props.selector, matchMode });
}

function addMatchCondition() {
  if (props.selector.kind !== 'MATCH') return;
  const nextCond: RuleCondition = { field: 'vipLevel', op: 'NOT_EQUALS', value: 'NONE' };
  emit('update:selector', {
    ...props.selector,
    conditions: [...props.selector.conditions, nextCond],
  });
}

function updateMatchCondition(index: number, patch: Partial<RuleCondition>) {
  if (props.selector.kind !== 'MATCH') return;
  const next = props.selector.conditions.map((c, idx) => (idx === index ? { ...c, ...patch } : c));
  emit('update:selector', { ...props.selector, conditions: next });
}

function removeMatchCondition(index: number) {
  if (props.selector.kind !== 'MATCH' || props.selector.conditions.length <= 1) return;
  const next = props.selector.conditions.filter((_, idx) => idx !== index);
  emit('update:selector', { ...props.selector, conditions: next });
}

/** 供父组件在关闭“管理名单字段”弹窗后把焦点还回触发入口。 */
function focusFieldsShortcut() {
  fieldsShortcut.value?.$el?.focus?.();
}

defineExpose({ focusFieldsShortcut });
</script>

<template>
  <label>
    <span>适用人员范围（当前命中 {{ matchedCount }} 人）</span>
    <ElSelect
      aria-label="适用人员范围"
      :model-value="selector.kind"
      size="small"
      :disabled="!canEdit"
      @update:model-value="v => setSelectorKind(v as RulePersonSelector['kind'])"
    >
      <ElOption value="DEPARTMENT" label="按部门筛选" />
      <ElOption value="VIP" label="全部 VIP 嘉宾" />
      <ElOption value="PERSON" label="指定单人" />
      <ElOption value="MATCH" label="按字段组合筛选" />
      <ElOption value="ALL" label="全部应排人员" />
    </ElSelect>
  </label>

  <div v-if="selector.kind === 'MATCH'" class="match-builder">
    <div class="match-head">
      <span>条件关系</span>
      <ElSelect
        aria-label="条件关系"
        :model-value="selector.matchMode"
        size="small"
        style="width: 136px"
        :disabled="!canEdit"
        @update:model-value="v => updateMatchMode(v as 'ALL' | 'ANY')"
      >
        <ElOption value="ALL" label="同时满足所有条件" />
        <ElOption value="ANY" label="满足任意一条" />
      </ElSelect>
    </div>
    <div v-for="(cond, cIdx) in selector.conditions" :key="cIdx" class="match-row">
      <ElSelect
        :model-value="cond.field"
        :aria-label="'条件字段 ' + (cIdx + 1)"
        size="small"
        :disabled="!canEdit"
        @update:model-value="v => updateMatchCondition(cIdx, { field: v as RuleConditionField })"
      >
        <ElOption v-for="item in columns" :key="item.id" :value="item.id" :label="item.name" />
      </ElSelect>
      <ElSelect
        :model-value="cond.op"
        :aria-label="'比较方式 ' + (cIdx + 1)"
        size="small"
        :disabled="!canEdit"
        @update:model-value="v => updateMatchCondition(cIdx, { op: v as RuleConditionOp })"
      >
        <ElOption value="EQUALS" label="等于" />
        <ElOption value="CONTAINS" label="包含" />
        <ElOption value="NOT_EQUALS" label="不等于" />
      </ElSelect>
      <ElInput
        :model-value="cond.value"
        :aria-label="'条件值 ' + (cIdx + 1)"
        size="small"
        placeholder="值"
        :disabled="!canEdit"
        @update:model-value="v => updateMatchCondition(cIdx, { value: String(v) })"
      />
      <button
        type="button"
        class="match-del"
        :aria-label="'删除条件 ' + (cIdx + 1)"
        :disabled="!canEdit || selector.conditions.length <= 1"
        @click="removeMatchCondition(cIdx)"
      >
        ×
      </button>
    </div>
    <small v-if="selector.conditions.some(c => c.field.startsWith('custom:'))">
      自定义字段为空时，该条件不命中。
    </small>
    <small
      v-if="selector.conditions.some(c => c.field.startsWith('custom:') && !c.value.trim())"
      role="alert"
      class="conflict-msg"
    >
      请填写自定义字段的比较值后保存。
    </small>
    <div class="field-tools">
      <ElButton size="small" :disabled="!canEdit" @click="addMatchCondition">+ 添加条件</ElButton>
      <ElButton
        ref="fieldsShortcut"
        size="small"
        link
        type="primary"
        :disabled="busy"
        @click="emit('manageFields')"
      >
        {{ canEdit ? '管理名单字段' : '查看名单字段' }}
      </ElButton>
    </div>
    <RuleMatchReview :key="ruleId" :selector="selector" :people="people" />
  </div>

  <label v-if="selector.kind === 'DEPARTMENT'">
    <span>目标部门</span>
    <ElSelect
      aria-label="目标部门"
      :model-value="selector.department"
      size="small"
      :disabled="!canEdit"
      @update:model-value="v => emit('update:selector', { kind: 'DEPARTMENT', department: String(v) })"
    >
      <ElOption v-for="d in departments" :key="d" :value="d" :label="d" />
    </ElSelect>
  </label>

  <label v-if="selector.kind === 'PERSON'">
    <span>指定人员</span>
    <ElSelect
      aria-label="指定人员"
      :model-value="selector.personId"
      size="small"
      filterable
      :disabled="!canEdit"
      @update:model-value="v => emit('update:selector', { kind: 'PERSON', personId: String(v) })"
    >
      <ElOption v-for="p in people" :key="p.personId" :value="p.personId" :label="p.name" />
    </ElSelect>
  </label>
</template>

<style scoped>
label { display: grid; gap: 4px; font-size: 12px; color: #334155; }
label > span { font-weight: 500; color: #475569; }
.match-builder { display: grid; gap: 6px; padding: 8px; border-radius: 6px; border: 1px solid #e2e8f0; background: #f8fafc; }
.match-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 12px; color: #475569; }
.match-row { display: grid; grid-template-columns: minmax(0, 1fr) 82px 24px; gap: 4px; align-items: center; }
.match-row > :deep(.el-input) { grid-column: 1 / 3; }
.match-row > .match-del { grid-area: 1 / 3; }
.match-del { border: 1px solid #cbd5e1; border-radius: 4px; background: white; color: #b91c1c; cursor: pointer; height: 26px; min-height: 26px; padding: 0; }
.match-del:disabled { opacity: 0.4; cursor: not-allowed; }
.field-tools { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
.conflict-msg { color: #b91c1c; font-size: 12px; }
</style>
