<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElButton } from '../ep';
import type { RuleTrial } from './rule-candidate';
import type { SeatingProjection } from './seating-projection';
import type { PersonSummary } from './seating-types';

const props = defineProps<{
  trial:RuleTrial;
  projection:SeatingProjection;
  people:readonly PersonSummary[];
  clear:boolean;
  busy:boolean;
  overlapCount?:number;
  delta:{beforeConflicts:number; afterConflicts:number} | null;
}>();
const emit = defineEmits<{confirm:[goSeating:boolean]; cancel:[]; locate:[ruleId:string]}>();
const details = ref<HTMLDetailsElement>();

/**
 * 摘要和逐项差异共用冻结配对，区分“重新参与分配”和“实际换座”。
 * 超时或没有任何可提交配对时，不把原有分配误报为将被清空。
 */
const review = computed(() => {
  const targets = new Map(props.trial.pairs.map(pair => [pair.personId,pair.seatId]));
  const changes:string[] = [];
  let added = 0;
  let moved = 0;
  let returned = 0;
  let locked = 0;
  for (const person of props.people) {
    const previous = props.projection.seatByPersonId.get(person.personId);
    if (previous?.locked) locked++;
    const next = targets.get(person.personId);
    if (!next && (!targets.size || !props.clear || !previous || previous.locked || previous.disabled)) continue;
    if (next === previous?.seatId) continue;
    if (!previous) added++;
    else if (next) moved++;
    else returned++;
    const seat = next ? props.projection.seatsById.get(next) : undefined;
    changes.push(person.name + '：' + (previous?.code ?? '未排') + ' → ' + (seat?.code ?? '未排'));
  }
  return {added,moved,returned,locked,changes};
});

/** 展开时优先收起明细，将焦点还给核对入口，第二次 Esc 才取消候选。 */
function collapse(event:KeyboardEvent) {
  if (!details.value?.open) return;
  event.stopPropagation();
  details.value.open = false;
  details.value.querySelector('summary')?.focus();
}

function locate(id:string) {
  if (details.value) details.value.open = false;
  emit('locate',id);
}
</script>

<template>
  <section class="review" role="region" aria-label="规则试排差异预览" @keydown.esc="collapse">
    <div class="overview" role="status">
      <strong v-if="trial.timedOut">试排超时，未保留部分结果。请缩小范围或保留原分配后重试。</strong>
      <template v-else>
        <strong>{{ clear ? '重排' : '新排' }} {{ trial.pairs.length }} 人 · 未写入</strong>
        <span v-if="overlapCount" class="attention">范围冲突 {{ overlapCount }} 组未解决</span>
        <span v-else-if="delta">冲突 {{ delta.beforeConflicts }} → {{ delta.afterConflicts }}</span>
        <span v-else-if="!trial.unseated.length">已有座次，无需补排</span>
        <span :class="{attention:trial.unseated.length}">仍未排 {{ trial.unseated.length }} 人</span>
        <span v-if="trial.relaxed.length" class="attention">偏好未满足 {{ trial.relaxed.length }} 项</span>
      </template>
    </div>
    <div class="actions">
      <details v-if="!trial.timedOut" ref="details">
        <summary>核对全部变更（{{ review.changes.length }}）与原因</summary>
        <div class="breakdown" tabindex="0" role="region" aria-label="人席变更与试排原因">
          <strong>新增 {{ review.added }} · 换座 {{ review.moved }} · 退回未排 {{ review.returned }} · 保持锁定 {{ review.locked }}</strong>
          <section v-for="group in [{title:'仍未排',items:trial.unseated},{title:'未满足的偏好',items:trial.relaxed}]" :key="group.title" :aria-label="group.title">
            <h4 v-if="group.items.length">{{ group.title }}</h4>
            <p v-for="issue in group.items" :key="JSON.stringify([issue.person.personId,issue.ruleId])">
              <b>{{ issue.person.name }} · {{ issue.person.externalId || issue.person.personId }}</b>　{{ issue.reason }}
              <ElButton v-if="issue.ruleId" link type="primary" size="small" @click="locate(issue.ruleId)">定位规则</ElButton>
            </p>
          </section>
          <h4 v-if="review.changes.length">人席变更</h4>
          <ul><li v-for="(change,index) in review.changes" :key="index">{{ change }}</li></ul>
        </div>
      </details>
      <div>
        <template v-if="trial.pairs.length && !trial.timedOut">
          <ElButton size="small" type="primary" :disabled="busy" @click="emit('confirm',false)">确认应用</ElButton>
          <ElButton size="small" type="primary" plain :disabled="busy" @click="emit('confirm',true)">应用并去排座 →</ElButton>
        </template>
        <ElButton size="small" :disabled="busy" @click="emit('cancel')">取消预览</ElButton>
      </div>
    </div>
  </section>
</template>

<style scoped>
.review { position:relative; z-index:4; padding:6px 12px; background:#f0fdfa; border-bottom:1px solid #99f6e4; color:#134e4a; font-size:12px; }
.overview,.actions { display:flex; align-items:center; flex-wrap:wrap; gap:4px 12px; }
.actions { justify-content:space-between; margin-top:4px; }
.actions .el-button + .el-button { margin-left:6px; }
.attention { color:#92400e; font-weight:600; }
summary { color:#1e40af; cursor:pointer; padding:5px 0; }
.breakdown { position:absolute; inset:100% 0 auto; max-height:min(40vh,360px); overflow:auto; padding:12px; background:white;
  color:#334155; box-shadow:0 8px 16px #0f172a24; line-height:1.6; overflow-wrap:anywhere; }
h4 { margin:8px 0 2px; }
p { margin:0; padding:4px 0; border-top:1px solid #e2e8f0; }
ul { margin:0; padding:0; list-style:none; display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:3px 10px; }
</style>
