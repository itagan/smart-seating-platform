<script setup lang="ts">
import { createUuid } from '../../../shared/uuid';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { ElButton, ElCheckbox, ElInput, ElOption, ElSelect } from '../ep';
import { VenueHttpError } from '../venue/venue-draft-api';
import MigrationConfirmation from './MigrationConfirmation.vue';
import { summarizeRulePlain } from './seating-rules';
import { describeConditions } from './person-fields';
import type { RuleValidationIssue } from './seating-types';
import { projectSeatingState } from './seating-projection';
import { layoutOptions, layoutRequest, migrationMapping, migrationRules, ruleOptions,
  type MigrationActions, type MigrationCommand, type MigrationSelection, type MigrationInput, type MigrationPreview, type MigrationSource } from './template-migration';

const props = defineProps<{
  source:MigrationSource; actions:MigrationActions; canEdit:boolean;
  preview:(input:MigrationInput) => Promise<MigrationPreview>;
}>();
const emit = defineEmits<{cancel:[]; refresh:[]; writing:[value:boolean]}>();
const step = ref(0);
const confirming = ref(false);
const applyButton = ref<InstanceType<typeof ElButton>>();
const name = ref((props.source.next!.template.name.slice(0,60) + ' · 升级 v' + props.source.next!.template.version));
const command = shallowRef<MigrationCommand>();

/** 回到完全相同的核对页，不重复调用服务端或丢失展开的差异。 */
function backToReview() {
  confirming.value = false;
  nextTick(() => applyButton.value?.$el.focus());
}
const title = ref<HTMLElement>();
const feedback = ref<HTMLElement>();
const busy = ref(false);
const stale = ref(false);
const error = ref('');
const followRoom = ref(false);
const objects = layoutOptions(props.source);
const selected = ref(new Set<string>());
const options = ruleOptions(props.source);
const incoming = ref(new Set<string>());
const edits = ref<Record<string,string>>({});
/** 名单身份是外部输入，不能把原型属性误当作已指定的新席。 */
const moves = ref<Record<string,string>>(Object.create(null));
const layout = shallowRef<MigrationPreview>();
const checked = shallowRef<MigrationPreview>();
const objectQuery = ref('');
const visible = computed(() => objects.filter(row => (row.local + ' ' + row.incoming).toLowerCase()
  .includes(objectQuery.value.trim().toLowerCase())));
const target = computed(() => layout.value && {...props.source.plan,document:layout.value.document,
  assignments:layout.value.assignments});
const config = computed(() => target.value && migrationRules(props.source,target.value,incoming.value));
const mapping = computed(() => config.value && migrationMapping(config.value,edits.value));
const rules = computed(() => mapping.value?.rules);
const unresolved = computed(() => mapping.value?.missing ?? []);
const container = ref<HTMLElement>();
type MappingField = ReturnType<typeof migrationRules>['fields'][number];

/**
 * 同一规则可能有多项限定桌台、多个条件。显示序号用于核对，定位则使用规则身份和字段路径。
 */
function fieldName(item: MappingField) {
  const index = item.path[2];
  return item.label + (typeof index === 'number' ? ' ' + (index + 1) : '');
}

/**
 * 同一规则可能同时触发锁定和人席不符。保留全部诊断，按稳定规则 ID 只提供一组修改入口。
 * 规则没有可映射字段时仍显示原因和建议，避免出现无效的跳转按钮。
 */
const diagnostics = computed(() => {
  const groups = new Map<string, {issues:RuleValidationIssue[]; fields:MappingField[]}>();
  for (const issue of checked.value?.issues ?? []) {
    const group = groups.get(issue.ruleId) ?? {issues:[],fields:[]};
    group.issues.push(issue);
    groups.set(issue.ruleId,group);
  }
  const current = config.value;
  if (current) {
    for (const field of current.fields) groups.get(current.rules.rules[field.ruleIndex].id)?.fields.push(field);
  }
  return groups;
});

/**
 * 从服务端诊断退回修改必须先清除已核对的命令。等待输入控件重建后再聚焦，
 * 仅在当前面板按完整键查找，避免把外部规则 ID 拼进 CSS 选择器。
 */
async function locate(item: MappingField) {
  if (step.value === 2) show(1);
  await nextTick();
  const rows = container.value?.querySelectorAll<HTMLElement>('[data-mapping-key]');
  const row = Array.from(rows ?? []).find(element => element.dataset.mappingKey === item.key);
  const input = row?.querySelector<HTMLInputElement>('input:not([type=hidden])');
  input?.focus({preventScroll:true});
  row?.scrollIntoView({block:'nearest'});
}
const projection = computed(() => target.value && projectSeatingState(target.value));
const places = computed(() => projection.value?.seats.filter(seat => seat.status === 'available') ?? []);
const people = new Map(props.source.plan.people.map(p => [p.personId,p.name + ' · ' + p.externalId]));
const sourceSeats = projectSeatingState(props.source.plan).seatByPersonId;
const blocking = computed(() => checked.value?.issues.some(issue => issue.severity === 'ERROR'));
const missing = computed(() => (layout.value?.displaced ?? []).filter(id => !moves.value[id]).length);
const movePage = ref(0);
const pageSize = 6;
const currentMoves = computed(() => layout.value?.displaced.slice(movePage.value*pageSize,(movePage.value+1)*pageSize) ?? []);
const used = computed(() => new Set(Object.values(moves.value)));

/** 核对时按最终执行顺序显示规则，姓名附带名单编号以区分同名人员。 */
const review = computed(() => {
  if (!checked.value || !target.value || !rules.value) return [];
  const state = projectSeatingState({...target.value, assignments:checked.value.assignments,
    people:target.value.people.map(person => ({...person,name:people.get(person.personId)!}))});
  const origins = config.value!.origins;
  return rules.value.rules.map((rule,index) => ({
    id:origins[index],name:rule.name,source:incoming.value.has(origins[index]) ? '采用新版' : '保留本场',
    status:rule.enabled === false ? '停用' : rule.strength === 'SOFT' ? '尽量满足' : '必须满足',
    detail:summarizeRulePlain(rule,state,checked.value!.document),
  }));
});
const skipped = computed(() => options.filter(row => !review.value.some(rule => rule.id === row.id)));

/** 诊断中的身份只能在本次候选中解析，不从后台工作台的可变状态反查。 */
function location(issue:RuleValidationIssue) {
  const seat = issue.seatId && projection.value?.seatsById.get(issue.seatId);
  return [issue.ruleName, issue.personId && people.get(issue.personId),
    seat ? seat.entityName + ' · ' + seat.code : target.value?.document.entities.find(e => e.entityId === issue.entityId)?.name]
    .filter(Boolean).join(' · ');
}

/** 满场时允许先释放一人的候选席，再交换两人的去向。焦点回到同一人的选择框。 */
function clearMove(id:string, event:MouseEvent) {
  const input = (event.currentTarget as HTMLElement).closest('.move')?.querySelector<HTMLInputElement>('[role=combobox]');
  delete moves.value[id];
  error.value = '';
  nextTick(() => input?.focus());
}

/** 换场后同名同号依然是新席，不能仅按显示文本判断是否保持原席。 */
function relocation(id:string) {
  const before = sourceSeats.get(id);
  const after = projection.value?.seatsById.get(moves.value[id]);
  const from = before?.entityName + ' · ' + before?.code;
  const to = after?.entityName + ' · ' + after?.code;
  return from === to ? from + ' → 同号新席' : from + ' → ' + to;
}

/** 只切换当前项的来源，保留另一侧尚未完成的选择。 */
function toggle(set:Set<string>, id:string) {
  if (set.has(id)) set.delete(id);
  else set.add(id);
  error.value = '';
}

function show(index:number) {
  if (index < 2) {
    command.value = undefined;
    checked.value = undefined;
  }
  step.value = index;
  error.value = '';
  nextTick(() => title.value?.focus());
}

let active = true;
onBeforeUnmount(() => { active = false; });
onMounted(() => title.value?.focus());

/**
 * 服务端按原选择重建会场。重新选物品后清除基于旧会场的映射和换座。
 * 只读请求期间禁用编辑，离开面板后不接纳迟到的响应或更改工作台。
 */
let previousLayout = '';
async function inspect() {
  if (busy.value || stale.value) return;
  const request = layoutRequest(props.source,objects,selected.value,followRoom.value);
  const key = JSON.stringify(request);
  busy.value = true;
  error.value = '';
  try {
    if (step.value === 1) {
      if (!name.value.trim()) throw new Error('请填写新会场与方案名称。');
      if (config.value?.conflicts.length) throw new Error('本场与新版规则编号重复，请只保留一条。');
      if (missing.value) {
        movePage.value = Math.floor(layout.value!.displaced.findIndex(id => !moves.value[id]) / pageSize);
        throw new Error('请补齐 ' + missing.value + ' 名失去原席人员的新席位。');
      }
      if (!rules.value) {
        const first = unresolved.value[0];
        throw new Error(first ? '请补齐 ' + unresolved.value.length + ' 项映射，先指定「' + first.ruleName + '」的' + fieldName(first) + '。'
          : '请检查不支持的规则字段。');
      }
      request.ruleSet = rules.value;
      request.moves = layout.value!.displaced.map(personId => ({personId,seatId:moves.value[personId]}));
      // 保存请求的 JSON 副本，避免 Vue 响应式对象或新输入改变已核对的命令。
      const selection:MigrationSelection = JSON.parse(JSON.stringify({
        candidate:request, baseline:props.source.baseline, name:name.value.trim(), followRules:[...incoming.value],
      }));
      const result = await props.actions.review(selection);
      if (!active) return;
      command.value = {commandId:createUuid(),selection,fingerprint:result.fingerprint};
      checked.value = result.preview;
      show(2);
    } else {
      const result = await props.preview(request);
      if (!active) return;
      if (result.issues.some(issue => issue.severity === 'ERROR')) {
        throw new Error(result.issues.map(issue => issue.message + '。' + issue.suggestion).join(' '));
      }
      if (previousLayout !== key) {
        moves.value = Object.create(null);
        edits.value = {};
        movePage.value = 0;
        previousLayout = key;
      }
      layout.value = result;
      show(1);
    }
  } catch (cause) {
    if (!active) return;
    stale.value = cause instanceof VenueHttpError && cause.status === 409;
    error.value = cause instanceof Error ? cause.message : '检查失败，请重试。';
    await nextTick();
    feedback.value?.focus();
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <MigrationConfirmation v-if="confirming && command && checked" :source="source" :command="command"
    :preview="checked" :actions="actions" @writing="emit('writing',$event)" @back="backToReview"
    @refresh="confirming=false; emit('refresh')" @exit="emit('cancel')"/>
  <section v-show="!confirming" class="migration" aria-labelledby="migration-title" @keydown.esc.stop.prevent="emit('cancel')">
    <h3 id="migration-title" ref="title" tabindex="-1">迁移候选 · 固定来源 v{{ source.fixed.template.version }} → v{{ source.next!.template.version }}</h3>
    <ol><li v-for="(label,i) in ['会场取舍','规则与座次','核对结果']" :key="i" :aria-current="step === i ? 'step' : undefined">
      {{ i+1 }}. {{ label }}</li></ol>
    <div v-if="step === 0" class="toolbar">
      <ElInput v-model="objectQuery" clearable size="small" placeholder="按桌名或物品名称查找" aria-label="查找候选物品"/>
      <ElButton size="small" :disabled="busy || stale" @click="selected.clear(); followRoom=false; error=''">全部保留本场</ElButton>
      <ElButton size="small" :disabled="busy || stale" @click="selected=new Set(objects.map(row=>row.id)); followRoom=true; error=''">会场全部跟随新版</ElButton>
    </div>
    <div v-if="step === 1 && unresolved.length" class="remap">
      <strong role="status">待指定 {{ unresolved.length }} 项</strong>
      <ElButton size="small" :disabled="busy || stale" @click="locate(unresolved[0])">
        定位下一项
      </ElButton>
      <span>{{ unresolved[0].ruleName }} · {{ fieldName(unresolved[0]) }}</span>
    </div>
    <div :key="step" ref="container" class="scroll" tabindex="0" aria-label="候选配置">
      <template v-if="step === 0">
        <p>勾选后采用新版，未勾选的保留本场。自建物品和分区保留，调整会场后需重新映射。</p>
        <ElCheckbox v-model="followRoom" :disabled="busy || stale">采用新版房间尺寸 · {{ source.next!.room.room?.width }} × {{ source.next!.room.room?.depth }} 米</ElCheckbox>
        <table>
          <thead><tr><th>本场物品</th><th>已排 / 锁定</th><th>新版</th><th>跟随新版</th></tr></thead>
          <tbody><tr v-for="row in visible" :key="row.id">
            <td>{{ row.local }}</td><td :class="{warn:row.locked}">{{ row.assigned }} 人 / {{ row.locked }} 席</td>
            <td>{{ row.incoming }}</td>
            <td><ElCheckbox :aria-label="row.local + ' → ' + row.incoming" :disabled="busy || stale" :model-value="selected.has(row.id)"
              @change="toggle(selected,row.id)"/></td>
          </tr></tbody>
        </table>
        <p v-if="!visible.length">没有匹配的物品</p>
      </template>
      <template v-else-if="step === 1 && layout && config">
        <div class="mapping">
          <label for="migration-name">新会场与方案名称</label>
          <ElInput id="migration-name" v-model="name" maxlength="80" :disabled="busy || stale" @input="error=''"/>
        </div>
        <p>可用 {{ layout.capacity }} 席 · 保持原席 {{ layout.assignments.length }} 人 · 待选新席 {{ missing }} 人</p>
        <template v-if="layout.displaced.length">
          <div v-for="id in currentMoves" :key="id" class="mapping move">
            <span>{{ people.get(id) }} · 原席 {{ sourceSeats.get(id)?.code }}</span>
            <ElSelect :model-value="moves[id]" :aria-label="people.get(id) + ' 的新席位'" :disabled="busy || stale" filterable
              placeholder="选择空席" @change="value => { moves[id]=value; error=''; }">
              <ElOption v-for="seat in places" :key="seat.seatId" :value="seat.seatId" :label="seat.entityName+' · '+seat.code"
                :disabled="used.has(seat.seatId) && moves[id] !== seat.seatId"/>
            </ElSelect>
            <ElButton size="small" :aria-label="'清除' + people.get(id) + '的新席'" :disabled="busy || stale || !moves[id]"
              @click="clearMove(id,$event)">清除新席</ElButton>
          </div>
          <div class="toolbar" v-if="layout.displaced.length > pageSize">
            <ElButton size="small" :disabled="!movePage" @click="movePage--">上一页</ElButton>
            {{ movePage+1 }} / {{ Math.ceil(layout.displaced.length/pageSize) }}
            <ElButton size="small" :disabled="(movePage+1)*pageSize >= layout.displaced.length" @click="movePage++">下一页</ElButton>
          </div>
        </template>
        <p v-if="!options.length">本场与新版都没有规则。</p>
        <p v-else>勾选后采用新版规则，未勾选的保留本场。请为新版规则重新指定本场人员、字段和桌席。</p>
        <div v-for="row in options" :key="row.id" class="rule">
          <ElCheckbox :disabled="busy || stale" :model-value="incoming.has(row.id)" @change="toggle(incoming,row.id)">
            {{ row.local?.name ?? '本场未使用' }} → {{ row.incoming?.name ?? '移除规则' }}</ElCheckbox>
          <p v-if="incoming.has(row.id) && row.incoming && 'selector' in row.incoming && row.incoming.selector.kind === 'MATCH'">
            来源条件 · {{ describeConditions(row.incoming.selector) }}</p>
          <div v-for="item in config.fields.filter(f => f.rowId === row.id)" :key="item.key" class="mapping"
            :data-mapping-key="item.key">
            <span>{{ fieldName(item) }}
              <small class="warn" v-if="unresolved.includes(item)">{{ item.incoming ? ' · 请重新指定' : ' · 本场引用失效或未填' }}</small></span>
            <ElSelect v-if="item.choices" :model-value="edits[item.key] ?? item.initial" filterable :disabled="busy || stale"
              :aria-label="item.ruleName + ' · ' + fieldName(item)" placeholder="请选择本场对应项" @change="value => { edits[item.key]=value; error=''; }">
              <ElOption v-for="option in item.choices" :key="option.id" :label="option.name" :value="option.id"/>
            </ElSelect>
            <ElInput v-else :model-value="edits[item.key] ?? item.initial" :disabled="busy || stale"
              :aria-label="item.ruleName + ' · ' + fieldName(item)" placeholder="填写本场条件值" @input="value => { edits[item.key]=value; error=''; }"/>
          </div>
        </div>
        <p v-if="config.conflicts.length" role="alert">新版「{{ config.conflicts.join('、') }}」与本场规则编号重复，请只保留一条。</p>
        <p v-if="config.unsupported.length" role="alert">请先修复不支持的规则字段 {{ config.unsupported.join('、') }}</p>
      </template>
      <template v-else-if="step === 2 && checked">
        <strong :class="{warn:blocking}">{{ blocking ? '存在阻断，请返回修改' : '服务端检查未发现阻断' }}</strong>
        <p>将另存为「{{ command?.selection.name }}」，保留原方案及发布版本。</p>
        <p>可用 {{ checked.capacity }} 席 · 保持原席 {{ layout?.assignments.length }} 人 · 换座 {{ layout?.displaced.length }} 人 · 规则 {{ rules?.rules.length }} 条</p>
        <div v-for="[ruleId, group] in diagnostics" :key="ruleId" class="diagnostics">
          <p v-for="(issue,i) in group.issues" :key="i" :class="{blocking:issue.severity==='ERROR'}">
            {{ location(issue) }} · {{ issue.message }}。{{ issue.suggestion }}
          </p>
          <div v-if="group.fields.length" class="repairs">
            <ElButton v-for="field in group.fields" :key="field.key" size="small"
              :aria-label="'修改' + field.ruleName + ' · ' + fieldName(field)" @click="locate(field)">修改{{ fieldName(field) }}</ElButton>
          </div>
        </div>
        <details v-if="options.length" open><summary>规则取舍</summary>
          <div class="decision" v-for="row in review" :key="row.id">
            <b>{{ row.name }}</b> · {{ row.source }} · {{ row.status }}
            <p>{{ row.detail }}</p>
          </div>
          <p v-for="row in skipped" :key="row.id">{{ row.local?.name ?? row.incoming?.name }} · {{ row.local ? '移除规则' : '不新增' }}</p>
        </details>
        <details v-if="layout?.displaced.length" open><summary>换座明细</summary>
          <p v-for="id in layout.displaced" :key="id">{{ people.get(id) }} · {{ relocation(id) }}</p>
        </details>
        <details :open="selected.size <= 5"><summary>会场取舍 · {{ followRoom ? '采用新版尺寸' : '保留本场尺寸' }} · {{ selected.size }} 件物品跟随新版</summary>
          <p v-for="row in objects" :key="row.id">
            {{ row.local }} → {{ selected.has(row.id) ? row.incoming : row.id.startsWith('local:') ? '保留本场' : '跳过 ' + row.incoming }}
          </p>
        </details>
      </template>
    </div>
    <p v-if="error" ref="feedback" role="alert" tabindex="-1">{{ error }}</p>
    <footer>
      <span>仅预览，未写入活动</span>
      <ElButton @click="emit('cancel')">退出候选</ElButton>
      <ElButton v-if="stale" type="primary" @click="emit('refresh')">重新读取升级影响</ElButton>
      <template v-else>
        <ElButton v-if="step" :disabled="busy || stale" @click="show(step-1)">返回修改</ElButton>
        <ElButton v-if="step === 2 && canEdit" ref="applyButton" type="primary" :disabled="blocking || !command"
          @click="confirming=true">应用为新方案</ElButton>
        <ElButton v-if="step < 2" type="primary" :loading="busy" @click="inspect">{{ step ? '检查迁移候选' : '检查候选会场' }}</ElButton>
      </template>
    </footer>
  </section>
</template>

<style scoped lang="less">
.migration { display:grid; gap:12px; color:#33465f; font-size:13px; overflow-wrap:anywhere; line-height:1.5; }
h3,p,ol { margin:0; }
ol, .toolbar, footer { display:flex; gap:8px; align-items:center; padding:0; }
li { flex:1; list-style:none; padding:7px; text-align:center; border-radius:5px; background:#f2f5fa; }
li[aria-current] { color:#1555b4; background:#e7f1ff; font-weight:600; }
.toolbar :deep(.el-input) { max-width:270px; margin-right:auto; }
.toolbar :deep(.el-button), footer :deep(.el-button) { margin:0; }
.diagnostics { display:grid; gap:6px; padding:10px; margin-top:8px; background:#f4f7fb; border-radius:6px; }
.diagnostics .blocking { color:#933512; }
.repairs { display:flex; flex-wrap:wrap; gap:6px; }
.repairs :deep(.el-button) { margin:0; }
.remap { display:flex; align-items:center; gap:10px; background:#fff3e9; padding:5px 8px; border-radius:6px; color:#92400e; }
.remap span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0; }
.remap strong { flex-shrink:0; }
.remap + .scroll { max-height:calc(90vh - 356px); }
.mapping:focus-within { background:#e3efff; border-radius:4px; }
.scroll { max-height:calc(90vh - 306px); overflow:auto; padding:3px; }
table { width:100%; border-collapse:collapse; table-layout:fixed; }
th,td { text-align:left; border-bottom:1px solid #e4ebf4; padding:4px 8px; }
th { background:#f3f6fb; position:sticky; top:0; z-index:1; }
th:last-child,td:last-child { text-align:center; width:100px; }
.warn,[role=alert] { color:#a23a13; }
[role=alert] { max-height:60px; overflow:auto; padding:6px 9px; border-radius:4px; background:#fff3e9; }
.rule,details { margin-top:8px; padding:6px 12px; background:#f4f7fb; border-radius:6px; }
.mapping { display:grid; grid-template-columns:1fr 1.6fr; align-items:center; gap:10px; padding:5px 0; }
.mapping.move { grid-template-columns:1.2fr 1.3fr auto; }
.decision { padding:7px 0; border-top:1px solid #dce4ef; margin-top:6px; }
.decision p { color:#1555b4; }
.rule :deep(.el-checkbox) { white-space:normal; height:auto; min-height:32px; max-width:100%; }
summary { cursor:pointer; font-weight:600; }
footer span { margin-right:auto; }
</style>
