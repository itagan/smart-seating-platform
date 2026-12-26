<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton, ElInput } from '../ep';
import type { RuleTrial, TrialIssue, TrialIssueCategory } from './rule-candidate';
import {
  countByCategory, filterIssues, ISSUE_CATEGORY_LABELS, ISSUE_NEXT_STEPS, type UnseatedComparison,
} from './rule-trial-recovery';
import type { SeatingProjection } from './seating-projection';
import type { PersonSummary, SeatingRule } from './seating-types';

const props = defineProps<{
  trial:RuleTrial;
  projection:SeatingProjection;
  people:readonly PersonSummary[];
  clear:boolean;
  busy:boolean;
  overlapCount?:number;
  /** 试排后仍存在的硬规则（ERROR 级别）冲突数；大于 0 时禁止直接应用，避免提交触发 422。 */
  blockingConflictCount?:number;
  /** 当前规则集，仅用于按稳定 ID 显示规则名称。 */
  rules?:readonly SeatingRule[];
  /** 与上一次试排的未排对照，切换活动或方案后为空。 */
  comparison?:UnseatedComparison | null;
  delta:{beforeConflicts:number; afterConflicts:number} | null;
  /** 服务端独立求解器返回的任务状态与复核摘要，仅在触发服务端求解时展示。 */
  solverMeta?:{ status:string; elapsedMs:number; validated:boolean } | null;
}>();
const emit = defineEmits<{
  confirm:[goSeating:boolean]; cancel:[]; clearAndRetry:[]; locate:[ruleId:string];
  /** 只读核对：定位到席位或桌台，不绑定规则也不写座次。 */
  locateSeat:[seatId:string]; locateTable:[entityId:string];
}>();
const category = ref<TrialIssueCategory | 'ALL'>('ALL');
const query = ref('');
const changeQuery = ref('');
const changeMode = ref<'ALL' | 'KEY'>('ALL');
const CHANGE_PAGE = 100;
const UNSEATED_PAGE = 50;
const changeLimit = ref(CHANGE_PAGE);
const unseatedLimit = ref(UNSEATED_PAGE);
const categories = computed(() => countByCategory(props.trial.unseated));
const visible = computed(() => filterIssues(props.trial.unseated,category.value,query.value));
const ruleNames = computed(() => new Map((props.rules ?? []).map(rule => [rule.id,rule.name])));
const tableNames = computed(() => new Map(props.projection.seats.map(seat => [seat.entityId,seat.entityName])));
const SOLVER_STATUS_HINTS: Record<string, string> = {
  FEASIBLE: '已求得可行解',
  PARTIAL: '部分可行',
  INFEASIBLE: '存在无解冲突',
  TIMEOUT: '超时未完成',
};
const SHOWN = 3;
/** 新候选里已无该类别时回到全部，避免筛选停在空类别而误以为没有未排人员；搜索词保留。 */
watch(() => props.trial,() => {
  changeLimit.value = CHANGE_PAGE;
  unseatedLimit.value = UNSEATED_PAGE;
  if (category.value !== 'ALL' && !categories.value.some(item => item.category === category.value)) category.value = 'ALL';
});
watch([category, query], () => {
  unseatedLimit.value = UNSEATED_PAGE;
});
watch([changeQuery, changeMode], () => {
  changeLimit.value = CHANGE_PAGE;
});

/** 当前座次来自投影，未排人员在重排模式下可能仍有尚未收回的原座。 */
function currentSeat(issue:TrialIssue) {
  const seat = props.projection.seatByPersonId.get(issue.person.personId);
  return seat ? seat.entityName + ' · ' + seat.code + (seat.locked ? '（已锁定）' : '') : '未排';
}

function badge(issue:TrialIssue) {
  if (props.comparison?.still.has(issue.person.personId)) return '仍未排';
  if (props.comparison?.added.has(issue.person.personId)) return '新增未排';
  return '';
}
const details = ref<HTMLDetailsElement>();

/**
 * 摘要和逐项差异共用冻结配对，区分“重新参与分配”和“实际换座”。
 * 超时或没有任何可提交配对时，不把原有分配误报为将被清空。
 */
const review = computed(() => {
  const targets = new Map(props.trial.pairs.map(pair => [pair.personId,pair.seatId]));
  const changes: { text: string; keyChange: boolean }[] = [];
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
    const formatSeat = (item?: { entityName?: string; code: string }) =>
      item ? (item.entityName ? `${item.entityName} · ${item.code}` : item.code) : '未排';
    const keyChange = !previous || !seat || previous.entityId !== seat.entityId;
    changes.push({ text: `${person.name}：${formatSeat(previous)} → ${formatSeat(seat)}`, keyChange });
  }
  return {added,moved,returned,locked,changes};
});
const filteredChanges = computed(() => {
  const q = changeQuery.value.trim().toLowerCase();
  return review.value.changes
    .filter(item => changeMode.value === 'ALL' || item.keyChange)
    .filter(item => !q || item.text.toLowerCase().includes(q))
    .map(item => item.text);
});

const breakdownOpen = ref(false);

/** 展开时优先收起明细，第二次 Esc 才取消候选。 */
function collapse(event:KeyboardEvent) {
  if (!breakdownOpen.value) return;
  event.stopPropagation();
  breakdownOpen.value = false;
}

function close() {
  breakdownOpen.value = false;
}

function locate(id:string) {
  close();
  emit('locate',id);
}

function locateTable(id:string) {
  close();
  emit('locateTable',id);
}

function locateSeat(id:string) {
  close();
  emit('locateSeat',id);
}
</script>

<template>
  <section class="review" role="region" aria-label="规则试排差异预览" @keydown.esc="collapse">
    <div class="overview" role="status">
      <strong v-if="trial.timedOut">试排超时，未保留部分结果。请缩小范围或保留原分配后重试。</strong>
      <template v-else>
        <strong>{{ clear ? '重排' : '新排' }} {{ trial.pairs.length }} 人 · 未写入</strong>
        <span v-if="solverMeta" class="solver-badge">
          独立求解 {{ solverMeta.status }}（{{ SOLVER_STATUS_HINTS[solverMeta.status] ?? solverMeta.status }}） · {{ solverMeta.elapsedMs }}ms · {{ solverMeta.validated ? '已复核' : '待复核' }}
        </span>
        <span v-if="overlapCount" class="attention">范围冲突 {{ overlapCount }} 组未解决</span>
        <span v-else-if="delta">冲突 {{ delta.beforeConflicts }} → {{ delta.afterConflicts }}</span>
        <span v-else-if="!trial.unseated.length">已有座次，无需补排</span>
        <span :class="{attention:trial.unseated.length}">仍未排 {{ trial.unseated.length }} 人</span>
        <span v-if="blockingConflictCount" class="attention">
          仍有 {{ blockingConflictCount }} 处硬规则冲突（无法直接应用）
        </span>
        <span v-else-if="solverMeta?.status === 'INFEASIBLE' && !clear && trial.unseated.length" class="attention">
          （当前方案已有已排席位，可勾选「清空未锁定重排」后重试）
        </span>
        <span v-if="trial.relaxed.length" class="attention">偏好未满足 {{ trial.relaxed.length }} 项</span>
      </template>
    </div>
    <div class="actions">
      <ElButton v-if="!trial.timedOut" size="small" plain @click="breakdownOpen = true">
        核对全部变更（{{ review.changes.length }}）与原因
      </ElButton>
      <ElDialog v-model="breakdownOpen" class="seating-solid-dialog" title="人席变更与试排原因" width="min(780px, 92vw)" append-to-body>
        <div class="breakdown" tabindex="0" role="region" aria-label="人席变更与试排原因">
          <strong>新增 {{ review.added }} · 换座 {{ review.moved }} · 退回未排 {{ review.returned }} · 保持锁定 {{ review.locked }}</strong>
          <p v-if="delta && delta.afterConflicts > 0" class="compare" role="status">
            试排后规则冲突 {{ delta.beforeConflicts }} → {{ delta.afterConflicts }} 项，可在右栏「冲突诊断」逐条核对或调整偏好。
          </p>
          <section v-if="trial.unseated.length || comparison?.resolved.length" aria-label="仍未排">
            <h4>仍未排 {{ trial.unseated.length }} 人</h4>
            <p v-if="comparison" class="compare" role="status">
              对照上次试排：已解决 {{ comparison.resolved.length }} 人
              <template v-if="comparison.resolved.length">（{{ comparison.resolved.map(p => p.name + ' · ' + (p.externalId || p.personId)).join('、') }}）</template>
              · 仍未排 {{ comparison.still.size }} 人 · 新增未排 {{ comparison.added.size }} 人
            </p>
            <div v-if="trial.unseated.length" class="filters" role="group" aria-label="按原因筛选未排人员">
              <ElButton size="small" :type="category === 'ALL' ? 'primary' : 'default'" :aria-pressed="category === 'ALL'" @click="category = 'ALL'">全部 {{ trial.unseated.length }}</ElButton>
              <ElButton v-for="item in categories" :key="item.category" size="small" :type="category === item.category ? 'primary' : 'default'"
                :aria-pressed="category === item.category" @click="category = item.category">{{ ISSUE_CATEGORY_LABELS[item.category] }} {{ item.count }}</ElButton>
              <ElInput v-model="query" size="small" clearable class="search" aria-label="按姓名或编号搜索未排人员" placeholder="姓名或编号" />
            </div>
            <p v-if="trial.unseated.length && !visible.length" class="empty">没有符合筛选条件的未排人员。</p>
            <p v-for="issue in visible.slice(0, unseatedLimit)" :key="issue.person.personId" class="issue" :data-person-id="issue.person.personId" :data-category="issue.category">
              <span class="head">
                <b>{{ issue.person.name }} · {{ issue.person.externalId || issue.person.personId }}</b>
                <em class="tag">{{ ISSUE_CATEGORY_LABELS[issue.category] }}</em>
                <em v-if="badge(issue)" class="tag compare-tag">{{ badge(issue) }}</em>
              </span>
              <span class="seat">当前座次：{{ currentSeat(issue) }}</span>
              <span class="reason">{{ issue.reason }}</span>
              <span v-if="issue.seatBlocks" class="hint">范围内席位：禁用 {{ issue.seatBlocks.disabled }}、锁定 {{ issue.seatBlocks.locked }}、已占用 {{ issue.seatBlocks.occupied }}、保留 {{ issue.seatBlocks.reserved }}</span>
              <span v-if="issue.competitorIds.length" class="hint">占用其可选席位的人员 {{ issue.competitorIds.length }} 人，涉及 {{ issue.ruleIds.length }} 条规则</span>
              <span class="hint">下一步：{{ ISSUE_NEXT_STEPS[issue.category] }}</span>
              <span class="links">
                <ElButton v-for="id in issue.ruleIds.slice(0,SHOWN)" :key="'r' + id" link type="primary" size="small" @click="locate(id)">核对规则「{{ ruleNames.get(id) ?? id }}」</ElButton>
                <ElButton v-for="id in issue.tableIds.slice(0,SHOWN)" :key="'t' + id" link type="primary" size="small" @click="locateTable(id)">查看桌席「{{ tableNames.get(id) ?? id }}」</ElButton>
                <ElButton v-for="id in issue.seatIds.slice(0,SHOWN)" :key="'s' + id" link type="primary" size="small" @click="locateSeat(id)">查看席位「{{ projection.seatsById.get(id)?.code ?? id }}」</ElButton>
                <span v-if="issue.ruleIds.length > SHOWN || issue.tableIds.length > SHOWN" class="hint">另有相关对象未逐一列出</span>
              </span>
            </p>
            <ElButton v-if="visible.length > unseatedLimit" size="small" plain
              @click="unseatedLimit += UNSEATED_PAGE">
              显示更多未排人员（还有 {{ visible.length - unseatedLimit }} 人）
            </ElButton>
          </section>
          <section v-if="trial.relaxed.length" aria-label="未满足的偏好">
            <h4>未满足的偏好</h4>
            <p v-for="issue in trial.relaxed" :key="JSON.stringify([issue.person.personId,issue.ruleId])">
              <b>{{ issue.person.name }} · {{ issue.person.externalId || issue.person.personId }}</b>　{{ issue.reason }}
              <ElButton v-if="issue.ruleId" link type="primary" size="small" @click="locate(issue.ruleId)">定位规则</ElButton>
            </p>
            <ElButton v-if="visible.length > unseatedLimit" size="small" plain
              @click="unseatedLimit += UNSEATED_PAGE">
              显示更多未排人员（还有 {{ visible.length - unseatedLimit }} 人）
            </ElButton>
          </section>
          <template v-if="review.changes.length">
            <h4>
              人席变更
              <small v-if="changeQuery.trim() || changeMode !== 'ALL'" class="hint">
                （显示 {{ filteredChanges.length }} / {{ review.changes.length }} 条）
              </small>
            </h4>
            <div class="filters" role="group" aria-label="筛选人席变更">
              <ElButton size="small" :type="changeMode === 'ALL' ? 'primary' : 'default'" @click="changeMode = 'ALL'">
                全部 {{ review.changes.length }}
              </ElButton>
              <ElButton size="small" :type="changeMode === 'KEY' ? 'primary' : 'default'" @click="changeMode = 'KEY'">
                仅看新增/跨桌
              </ElButton>
              <ElInput v-model="changeQuery" size="small" clearable class="search" aria-label="搜索变更人员或桌席" placeholder="姓名或桌席" />
            </div>
            <ul><li v-for="(change,index) in filteredChanges.slice(0, changeLimit)" :key="index">{{ change }}</li></ul>
            <ElButton v-if="filteredChanges.length > changeLimit" size="small" plain
              @click="changeLimit += CHANGE_PAGE">
              显示更多变更（还有 {{ filteredChanges.length - changeLimit }} 条）
            </ElButton>
          </template>
        </div>
        <template #footer>
          <ElButton @click="breakdownOpen = false">关闭</ElButton>
        </template>
      </ElDialog>
      <div>
        <template v-if="trial.pairs.length && !trial.timedOut">
          <ElButton
            v-if="blockingConflictCount && !clear"
            size="small"
            type="warning"
            :disabled="busy"
            @click="emit('clearAndRetry')"
          >
            清空未锁定冲突并重试
          </ElButton>
          <ElButton
            size="small"
            type="primary"
            :disabled="busy || !!blockingConflictCount"
            :title="blockingConflictCount ? '试排后仍有硬规则冲突，请先清空冲突并重新试排或调整规则' : undefined"
            @click="emit('confirm',false)"
          >确认应用</ElButton>
          <ElButton
            size="small"
            type="primary"
            plain
            :disabled="busy || !!blockingConflictCount"
            :title="blockingConflictCount ? '试排后仍有硬规则冲突，请先清空冲突并重新试排或调整规则' : undefined"
            @click="emit('confirm',true)"
          >应用并去排座 →</ElButton>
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
.breakdown { max-height:62vh; overflow:auto; padding:4px 2px; background:white;
  color:#334155; line-height:1.6; overflow-wrap:anywhere; }
h4 { margin:8px 0 2px; }
.filters { display:flex; flex-wrap:wrap; gap:4px 6px; align-items:center; margin:4px 0; }
.filters .el-button + .el-button { margin-left:0; }
.search { width:160px; }
.issue { display:flex; flex-direction:column; gap:2px; }
.head { display:flex; flex-wrap:wrap; align-items:center; gap:2px 6px; }
.tag { font-style:normal; font-size:11px; padding:0 6px; border-radius:8px; background:#e0f2fe; color:#075985; }
.compare-tag { background:#fef3c7; color:#92400e; }
.hint,.seat { color:#64748b; }
.links { display:flex; flex-wrap:wrap; gap:0 10px; }
.links .el-button + .el-button { margin-left:0; }
.compare { color:#0f766e; }
p { margin:0; padding:4px 0; border-top:1px solid #e2e8f0; }
ul { margin:0; padding:0; list-style:none; display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:3px 10px; }
</style>
