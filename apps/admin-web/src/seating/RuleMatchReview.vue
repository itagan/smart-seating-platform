<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElButton, ElInput } from '../ep';
import { matchesSelector } from './rule-matching';
import type { PersonSummary, RulePersonSelector } from './seating-types';

const props = defineProps<{
  people: readonly PersonSummary[];
  selector: Extract<RulePersonSelector, {kind:'MATCH'}>;
}>();

/**
 * 缺值和命中是两个独立维度。任一满足时，即使某列缺失也可能通过其他条件。
 * 使用名单编号区分同名人员，结果与试排共用选择器，不复制候选分配状态。
 */
const custom = computed(() => [...new Set(props.selector.conditions
  .filter(c => c.field.startsWith('custom:')).map(c => c.field.slice('custom:'.length)))]);
const rows = computed(() => props.people.map(person => ({
  person,
  hit: matchesSelector(person, props.selector),
  missing: custom.value.filter(name => !person.customFields?.[name]?.trim()),
})));
const missingCount = computed(() => rows.value.filter(row => row.missing.length).length);
const filters = ['命中','未命中','缺值'] as const;
const filter = ref<typeof filters[number]>('命中');
const search = ref('');
const limit = ref(30);
const results = computed(() => {
  const query = search.value.trim().toLowerCase();
  return rows.value.filter(({person,hit,missing}) =>
    (filter.value === '缺值' ? missing.length : filter.value === '命中' ? hit : !hit)
    && (!query || [person.name,person.externalId].some(s => s.toLowerCase().includes(query))));
});

/** 只渲染已展开的前几页，修改筛选或选择器后从首条开始。 */
const open = ref(false);
watch([filter,search,() => props.selector], () => { limit.value = 30; });
watch(custom, names => { if (!names.length && filter.value === '缺值') filter.value = '命中'; });
</script>

<template>
  <details @toggle="open = ($event.target as HTMLDetailsElement).open">
    <summary>核对人员<span v-if="custom.length"> · {{ missingCount }} 人缺值</span></summary>
    <div v-if="open" class="review">
      <div role="group" aria-label="人员匹配筛选">
        <ElButton v-for="label in filters.filter(f => custom.length || f !== '缺值')" :key="label"
          size="small" :aria-pressed="filter === label"
          @click="filter = label">{{ label }}</ElButton>
      </div>
      <ElInput v-model="search" size="small" aria-label="查找核对人员" placeholder="姓名或编号" clearable />
      <small aria-live="polite">{{ filter }} · 共 {{ results.length }} 人</small>
      <ul v-if="results.length" tabindex="0" aria-label="人员核对结果">
        <li v-for="{person,hit,missing} in results.slice(0,limit)" :key="person.personId">
          <b>{{ person.name }} · {{ person.externalId }}</b> · {{ hit ? '命中' : '未命中' }}
          <div v-if="missing.length">缺少{{ missing.join('、') }}</div>
        </li>
      </ul>
      <ElButton v-if="results.length > limit" size="small" @click="limit += 30">显示更多人员</ElButton>
    </div>
  </details>
</template>

<style scoped>
details { font-size:12px; color:#334155 }
summary { cursor:pointer; padding:5px 0; color:#1d4ed8; font-weight:600 }
.review { display:grid; gap:6px; padding:6px 0 }
.review .el-button { min-height:28px; margin:0 6px 0 0 }
.review [aria-pressed="true"] { background:#1d4ed8; border-color:#1d4ed8; color:white; transition:none; }
.review [aria-pressed="false"] { transition:none; }
ul { list-style:none; margin:0; padding:0; max-height:146px; overflow:auto }
li { padding:5px 0; border-top:1px solid #e2e8f0; overflow-wrap:anywhere }
li div { color:#92400e }
</style>
