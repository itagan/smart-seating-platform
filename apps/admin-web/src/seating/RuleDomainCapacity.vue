<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { ElButton } from '../ep';
import { domainCapacity } from './rule-capacity';
import type { RuleHitSummary } from './seating-types';
import type { SeatingProjection } from './seating-projection';

/**
 * 仅使用已确认的座次与当前规则命中集合。展开查看不会改动范围，
 * 编辑权限和自动保存仍由工作台负责。
 */
const props = defineProps<{hit:RuleHitSummary; projection:SeatingProjection; editable:boolean; enabled:boolean; overlapShortfall:number}>();
const emit = defineEmits<{add:[entityId:string]}>();
const capacity = computed(() => domainCapacity(props.projection.seats,props.hit.matchedPersonIds,props.hit.matchedEntityIds));
const limit = ref(4);
const summary = ref<HTMLElement>();
const options = ref<HTMLDetailsElement>();

/** 从诊断进入时只展开核对，不改变规则、座次或试排候选。 */
function review() {
  if (!options.value) return;
  options.value.open = true;
  options.value.querySelector('summary')?.focus();
  summary.value?.scrollIntoView({block:'start'});
}
defineExpose({review});

/**
 * 加入后原按钮会消失，返回更新后的摘要，避免键盘焦点丢到页面顶部。
 */
async function add(entityId:string) {
  if (!props.editable || !capacity.value.options.some(item => item.entityId === entityId)) return;
  const wasShort = capacity.value.shortfall > 0;
  emit('add',entityId);
  await nextTick();
  if (wasShort && !capacity.value.shortfall && options.value) options.value.open = false;
  summary.value?.focus();
}
</script>

<template>
  <section class="domain-capacity" aria-label="限定范围容量">
    <header ref="summary" tabindex="-1" :class="{short:capacity.shortfall}">
      <strong>{{ enabled ? '单条容量' : '未启用 · 估算' }}</strong>
      <strong>{{ !capacity.total ? '未命中人员' : capacity.shortfall ? '缺 ' + capacity.shortfall + ' 席' : overlapShortfall ? '仅本条够用' : '容量够用' }}</strong>
    </header>
    <p>命中 {{ capacity.total }} 人 · 可用 {{ capacity.usable }} 席 · 空席 {{ capacity.free }}</p>
    <p v-if="overlapShortfall" class="overlap">与其他硬规则合并后至少缺 {{ overlapShortfall }} 席，请核对顶部范围冲突。</p>
    <p v-if="capacity.excluded">已扣除禁用及不可用的锁定席 {{ capacity.excluded }} 个</p>
    <p v-if="capacity.usable - capacity.seated > capacity.free">含其他人占用的 {{ capacity.usable - capacity.seated - capacity.free }} 席，重排时才可腾出。</p>
    <details ref="options">
      <summary>查看可补充桌台（{{ capacity.options.length }}）</summary>
      <p v-if="!capacity.options.length">范围外已无可用席位，请核对人员条件或席位状态。</p>
      <p v-else>优先列出已有命中人员或空席较多的桌台。<template v-if="editable">加入后请重新校验全部规则。</template></p>
      <div v-for="item in capacity.options.slice(0,limit)" :key="item.entityId" class="option">
        <div>
          <strong>{{ item.name }}</strong>
          <p>可用 {{ item.usable }} · 空席 {{ item.free }} · 已入座 {{ item.matched }} 名目标人员</p>
        </div>
        <ElButton v-if="editable" size="small" :aria-label="'加入桌台 ' + item.name" @click="add(item.entityId)">加入</ElButton>
      </div>
      <ElButton v-if="capacity.options.length > limit" link type="primary" size="small" @click="limit += 8">查看更多桌台</ElButton>
    </details>
  </section>
</template>

<style scoped>
.domain-capacity { padding:8px 10px; border:1px solid #dce5f2; border-radius:8px; background:#f7faff; font-size:12px; line-height:1.55; color:#43536a; overflow-wrap:anywhere; }
header,.option { display:flex; align-items:center; justify-content:space-between; gap:6px; }
header { color:#203952; }
header.short strong:last-child,.overlap { color:#a23d10; }
p { margin:3px 0; }
summary { color:#2356b3; cursor:pointer; }
.option { padding:6px 0; border-top:1px solid #dce5f2; }
.option div { min-width:0; }
</style>
