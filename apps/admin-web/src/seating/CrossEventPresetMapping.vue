<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElButton, ElInput, ElOption, ElSelect } from '../ep';
import type { PlanState, RuleSetV1, RuleValidationIssue } from './seating-types';
import { crossEventFields, mapCrossEventRules, unmappedPresetFields } from './cross-event-rule-mapping';
import { evaluateRuleHits } from './seating-rules';
import { projectSeatingState } from './seating-projection';

const props = defineProps<{source:RuleSetV1; target:PlanState;
  validate:(rules:RuleSetV1) => Promise<{issues: readonly RuleValidationIssue[]}>}>();
const emit = defineEmits<{review:[rules:RuleSetV1]}>();
const values = ref<Record<string,string>>({});
const unsupported = computed(() => unmappedPresetFields(props.source));
const fields = computed(() => crossEventFields(props.source, props.target));
const mapped = computed(() => unsupported.value.length ? null : mapCrossEventRules(props.source, fields.value, values.value));
const projection = computed(() => projectSeatingState(props.target));
const checked = ref<RuleSetV1>();
const issues = ref<readonly RuleValidationIssue[]>([]);
const busy = ref(false);
const error = ref('');
const hits = computed(() => checked.value ? evaluateRuleHits(projection.value,checked.value,props.target.document) : {});
watch(mapped, () => { checked.value = undefined; issues.value = []; error.value = ''; }, {flush:'sync'});

/** 干跑在目标活动执行。只有同一映射副本通过校验，才能进入差异确认。 */
async function check() {
  const rules = mapped.value;
  if (!rules || busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const result = await props.validate(rules);
    if (rules !== mapped.value) return;
    issues.value = result.issues;
    checked.value = rules;
  } catch (err) {
    if (rules === mapped.value) error.value = err instanceof Error ? err.message : '校验失败，请重试';
  } finally { busy.value = false; }
}
</script>
<template>
  <p v-if="unsupported.length" role="alert">下列字段需要先在来源活动整理后另存版本：{{ unsupported.join('、') }}</p>
  <p v-else-if="fields.length">为目标活动重新选择 {{ fields.length }} 项配置。</p>
  <p v-else>此预设使用通用规则，可直接检查目标活动。</p>
  <div v-for="field in fields" :key="field.key" class="mapping-row">
    <span>{{ field.ruleName }} · {{ field.label }}<small>来源值：{{ field.source }}</small></span>
    <ElSelect v-if="field.choices" v-model="values[field.key]" :aria-label="field.ruleName + ' · ' + field.label" filterable placeholder="请选择目标值">
      <ElOption v-for="option in field.choices" :key="option.id" :label="option.name" :value="option.id"/>
    </ElSelect>
    <ElInput v-else v-model="values[field.key]" :aria-label="field.ruleName + ' · ' + field.label" placeholder="填写目标条件值"/>
  </div>
  <p v-if="error" role="alert">{{ error }}</p>
  <ElButton :disabled="!mapped || busy" :loading="busy" @click="check">检查目标活动</ElButton>
  <div v-if="checked" aria-live="polite">
    <p v-for="rule in checked.rules" :key="rule.id">{{ rule.name }} · 命中 {{ hits[rule.id]?.matchedPersonIds.length ?? 0 }} 人</p>
    <p v-for="(issue,i) in issues" :key="i">{{ issue.ruleName }} · {{ issue.message }} {{ issue.suggestion }}</p>
    <ElButton type="primary" :disabled="issues.some(issue => issue.severity === 'ERROR')" @click="emit('review',checked)">查看套用差异</ElButton>
  </div>
</template>
<style scoped>
.mapping-row {display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:12px; margin:10px 0; align-items:center}
small {display:block; overflow-wrap:anywhere; color:var(--el-text-color-secondary)}
</style>
