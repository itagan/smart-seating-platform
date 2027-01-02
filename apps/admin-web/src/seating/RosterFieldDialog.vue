<script setup lang="ts">
import { createUuid } from '../../../shared/uuid';
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { ElDialog } from 'element-plus';
import { ElButton, ElInput } from '../ep';
import { VenueHttpError } from '../venue/venue-draft-api';
import type { PlanState, PersonSummary } from './seating-types';
import type { useSeatingWorkspace } from './useSeatingWorkspace';
import { parseFieldPaste, prepareFieldChange, type FieldConfirmation, type FieldPreview } from './roster-field-change';

/**
 * 一次只编辑一列。弹窗之外始终保留原名单与规则，直到服务端确认后一起重读。
 * 切换活动或方案由宿主卸载当前面板，旧回包不能刷新新活动。
 */
const props = defineProps<{
  workspace: ReturnType<typeof useSeatingWorkspace>;
  plan: PlanState;
  editable: boolean;
  initialField: string;
}>();
const emit = defineEmits<{closed:[]}>();
const session = props.workspace.fieldSession();
const open = ref(true);
const columns = computed(() => Object.keys(props.plan.people[0]?.customFields ?? {}).sort());
const source = ref(columns.value.includes(props.initialField) ? props.initialField : columns.value[0] ?? '');
const name = ref(source.value);
const edits = ref(new Map<string,string>());
const query = ref('');
const page = ref(0);
const pageSize = 6;
const bulk = ref<HTMLDetailsElement>();
const paste = ref('');
const pasteNotice = ref('');
const message = ref('');
const failure = ref('');
const busy = ref(false);
const stale = ref(false);
const unknown = ref(false);
const saved = ref(false);
const fieldInput = ref<InstanceType<typeof ElInput>>();
const feedback = ref<HTMLElement>();
const heading = ref<HTMLElement>();
const body = ref<HTMLElement>();

/**
 * 核对页只读，保存用同一份输入和回执键。重试未知响应时不构造新命令。
 */
const review = shallowRef<{preview:FieldPreview; command:FieldConfirmation}>();
/**
 * 运营按可见编号寻找人员。只对副本自然排序，提交始终依据 personId。
 * 变更明细单独分页，避免一次挂载整场人员的表格节点。
 */
const compare = new Intl.Collator('zh-CN', { numeric:true });
const ordered = computed(() => [...props.plan.people].sort((a,b) => compare.compare(a.externalId,b.externalId)));
const differencePage = ref(0);
const differenceSize = 20;
const dirty = computed(() => name.value !== source.value || edits.value.size > 0 || !!paste.value.trim());
const rows = computed(() => {
  const text = query.value.trim().toLowerCase();
  return ordered.value.filter(person => !text || person.name.toLowerCase().includes(text)
    || person.externalId.toLowerCase().includes(text));
});
const visibleRows = computed(() => rows.value.slice(page.value * pageSize, (page.value + 1) * pageSize));
const filled = (column:string) => props.plan.people.filter(person => person.customFields?.[column]).length;
const original = (person:PersonSummary) => person.customFields?.[source.value] ?? '';
const valueOf = (person:PersonSummary) => edits.value.get(person.personId) ?? original(person);
const operation = computed(() => {
  const change = review.value?.command.change;
  if (!change) return '';
  if (!change.source) return '新增「' + change.target + '」';
  if (!change.target) return '删除「' + change.source + '」';
  if (change.source !== change.target) return '「' + change.source + '」改名为「' + change.target + '」';
  return '更新「' + change.source + '」';
});
const differences = computed(() => ordered.value.filter(person =>
  review.value?.command.change.target ? original(person) !== valueOf(person).trim() : !!original(person)));
const shownDifferences = computed(() => differences.value.slice(
  differencePage.value * differenceSize, (differencePage.value + 1) * differenceSize));
watch(query, () => { page.value = 0; });

/**
 * 只保留有差异的单元格。输入时不改写原计划，也不依赖当前搜索页的数组位置。
 */
function edit(person:PersonSummary, value:string) {
  if (original(person) === value) edits.value.delete(person.personId);
  else edits.value.set(person.personId,value);
  failure.value = '';
  pasteNotice.value = '';
}

function choose(column:string) {
  source.value = column;
  name.value = column;
  edits.value.clear();
  paste.value = '';
  query.value = '';
  page.value = 0;
  pasteNotice.value = '';
  message.value = '';
  failure.value = '';
  if (body.value) body.value.scrollTop = 0;
  nextTick(() => fieldInput.value?.focus());
}

async function report(error:unknown) {
  failure.value = error instanceof Error ? error.message : '请求未完成，请重试。';
  await nextTick();
  feedback.value?.focus();
}

function pasteValues() {
  try {
    const updates = parseFieldPaste(props.plan.people,paste.value);
    for (const person of props.plan.people) {
      const text = updates.get(person.personId);
      if (text !== undefined) edit(person,text);
    }
    paste.value = '';
    if (bulk.value) {
      bulk.value.open = false;
      bulk.value.querySelector('summary')?.focus();
    }
    pasteNotice.value = '已填入 ' + updates.size + ' 人，尚未保存。';
    query.value = '';
    page.value = 0;
  } catch (error) {
    void report(error);
  }
}

async function preview(remove:boolean) {
  if (busy.value || !props.editable || stale.value) return;
  failure.value = '';
  busy.value = true;
  try {
    if (paste.value.trim()) throw new Error('请先将粘贴内容填入名单，或清空粘贴框。');
    const change = prepareFieldChange(props.plan,source.value,name.value,remove,edits.value);
    const result = await session.preview(change);
    differencePage.value = 0;
    review.value = {preview:result,command:{change,baseline:result.baseline,commandId:createUuid()}};
    await nextTick();
    heading.value?.focus();
  } catch (error) {
    stale.value = error instanceof VenueHttpError && error.status === 409;
    await report(error);
  } finally {
    busy.value = false;
  }
}

function back() {
  review.value = undefined;
  failure.value = '';
  nextTick(() => fieldInput.value?.focus());
}

/**
 * 409 后保留本地差异，以最新确认名单重建对照，要求再次预览。
 * 已提交但读取失败时只允许重读，不再发送写请求。
 */
async function reload() {
  busy.value = true;
  try {
    await session.reload();
    if (saved.value) {
      props.workspace.message.value = operation.value + '已保存。座次未变，请重新校验和试排。';
      open.value = false;
      return;
    }
    stale.value = false;
    back();
    message.value = '已刷新本场名单，保留了你的输入。请核对最新值后再预览。';
  } catch (error) {
    await report(saved.value ? new Error('变更已保存，名单加载失败。请重新加载后再操作。') : error);
  } finally {
    busy.value = false;
  }
}

async function apply() {
  const candidate = review.value;
  if (!candidate || candidate.preview.blocked || !props.editable || busy.value || stale.value || saved.value) return;
  failure.value = '';
  busy.value = true;
  try {
    await session.confirm(candidate.command);
    saved.value = true;
    unknown.value = false;
    await reload();
  } catch (error) {
    stale.value = error instanceof VenueHttpError && error.status === 409;
    unknown.value = !(error instanceof VenueHttpError) || error.status >= 500;
    await report(unknown.value ? new Error('未收到确认结果。请重试原请求，已生效的变更不会重复执行。') : error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <ElDialog v-model="open" title="本场名单字段" append-to-body width="min(790px,92vw)" top="6vh"
    :close-on-click-modal="false" :show-close="!busy" :close-on-press-escape="!busy"
    @closed="emit('closed')" @opened="fieldInput?.focus()">
    <div class="field-dialog">
      <p class="context">{{ plan.people.length }} 人 · {{ columns.length }}/12 个自定义文本字段 · 本场所有方案共享</p>
      <div v-if="!review" class="editor">
        <nav aria-label="本场自定义字段">
          <ElButton v-if="editable" :disabled="busy || dirty || columns.length >= 12" :aria-pressed="!source"
            :title="dirty ? '请先保存或放弃当前字段修改' : columns.length >= 12 ? '已达 12 个自定义字段上限' : undefined"
            @click="choose('')">＋ 新增字段</ElButton>
          <p v-if="dirty" class="hint" role="status" style="margin: 4px 0; font-size: 11px; color: #b45309;">当前列有未保存修改，请先保存或放弃后再切换。</p>
          <button v-for="column in columns" :key="column" type="button" :aria-pressed="source === column"
            :disabled="busy || dirty" @click="choose(column)">
            <strong>{{ column }}</strong>
            <small>{{ filled(column) }}/{{ plan.people.length }} 人已填写</small>
          </button>
          <p v-if="!columns.length">尚未添加字段</p>
        </nav>
        <section ref="body" class="content">
          <label v-if="editable" class="field-name"><span>字段名称</span>
            <ElInput ref="fieldInput" v-model="name" aria-label="字段名称" :disabled="busy" maxlength="24"
              placeholder="例如代表团、参会方式" @input="failure = ''" />
          </label>
          <h3 v-else>{{ source || '暂无自定义字段' }}</h3>
          <p v-if="editable">成员可见，最多 24 字。字段可用于规则筛选，未填写的值不命中条件。</p>
          <details v-if="editable" ref="bulk">
            <summary>从表格批量填写</summary>
            <p>复制编号、字段值两列，不含表头。空值清空该人的内容，未列出的人保持原值。</p>
            <ElInput v-model="paste" type="textarea" :rows="3" aria-label="粘贴编号和字段值" :disabled="busy" />
            <ElButton size="small" :disabled="busy" @click="pasteValues">填入名单</ElButton>
          </details>
          <p v-if="pasteNotice" role="status">{{ pasteNotice }}</p>
          <div v-if="source || editable" class="search">
            <ElInput v-model="query" size="small" clearable aria-label="按编号或姓名查找" placeholder="按编号或姓名查找" />
            <span>{{ rows.length }} 人</span>
          </div>
          <table v-if="source || editable">
            <thead><tr><th>编号</th><th>姓名</th><th>字段值</th></tr></thead>
            <tbody>
              <tr v-for="person in visibleRows" :key="person.personId">
                <td>{{ person.externalId }}</td><td>{{ person.name }}</td>
                <td><ElInput v-if="editable" size="small" :disabled="busy" :model-value="valueOf(person)" maxlength="120"
                  :aria-label="person.name + ' · ' + person.externalId + ' 的字段值'" placeholder="未填写"
                  @update:model-value="edit(person,$event)" />
                  <span v-else>{{ original(person) || '未填写' }}</span>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-if="!rows.length">没有找到相符人员</p>
          <div v-if="rows.length > pageSize && (source || editable)" class="pages">
            <ElButton size="small" :disabled="!page" @click="page--">上一页</ElButton>
            {{ page+1 }} / {{ Math.ceil(rows.length/pageSize) }}
            <ElButton size="small" :disabled="(page+1)*pageSize >= rows.length" @click="page++">下一页</ElButton>
          </div>
        </section>
      </div>
      <section v-else class="review content">
        <h3 ref="heading" tabindex="-1">核对变更影响</h3>
        <strong>{{ operation }}</strong>
        <p v-if="review.preview.blocked">本场 {{ review.preview.plans }} 个方案中有 {{ review.preview.references.length }} 条规则引用此字段。已填写 {{ review.preview.filledBefore }} 人。</p>
        <p v-else>影响 {{ review.preview.plans }} 个方案，{{ review.preview.references.length }} 条规则引用。已填写 {{ review.preview.filledBefore }} → {{ review.preview.filledAfter }} 人。</p>
        <p v-if="review.preview.blocked" class="alert" role="alert">仍有规则引用，无法删除。请先修改下列规则中的字段条件，包括停用规则。</p>
        <p v-else-if="!review.command.change.target" class="alert">删除后将移除本场该列的全部内容，无法撤销。</p>
        <ul v-if="review.preview.references.length">
          <li v-for="(item,i) in review.preview.references" :key="i">
            <b>{{ item.ruleName }}</b> {{ item.enabled ? '' : '（已停用）' }} · {{ item.planName }} · 规则 r{{ item.ruleRevision }}
            <span v-if="!review.preview.blocked"> · 命中 {{ item.before }} → {{ item.after }} 人</span>
          </li>
        </ul>
        <p v-if="review.command.change.source && review.command.change.target && review.command.change.source !== review.command.change.target">
          改名会同步更新所有方案中的字段引用，保留条件和比较值。
        </p>
        <p v-if="!review.preview.blocked">确认后请重新校验规则。旧试排与撤销记录将失效，已有座次、个人模板和发布版本保持不变。</p>
        <details v-if="differences.length && !review.preview.blocked" open>
          <summary>字段值变化 · {{ differences.length }} 人</summary>
          <table><thead><tr><th>编号 · 姓名</th><th>原值</th><th>变更后</th></tr></thead>
            <tbody><tr v-for="person in shownDifferences" :key="person.personId">
              <td>{{ person.externalId }} · {{ person.name }}</td><td>{{ original(person) || '未填写' }}</td>
              <td>{{ review.command.change.target ? valueOf(person).trim() || '未填写' : '移除' }}</td>
            </tr></tbody>
          </table>
          <div v-if="differences.length > differenceSize" class="pages">
            <ElButton size="small" :disabled="!differencePage" @click="differencePage--">上一页</ElButton>
            {{ differencePage+1 }} / {{ Math.ceil(differences.length/differenceSize) }}
            <ElButton size="small" :disabled="(differencePage+1)*differenceSize >= differences.length"
              @click="differencePage++">下一页</ElButton>
          </div>
        </details>
      </section>
      <p v-if="failure" ref="feedback" tabindex="-1" class="alert" role="alert">{{ failure }}</p>
      <p v-else-if="message" role="status">{{ message }}</p>
    </div>
    <template #footer>
      <div class="actions">
        <ElButton v-if="!review && source && editable" type="danger" text :disabled="busy || dirty || stale"
          @click="preview(true)">删除字段</ElButton>
        <ElButton v-if="!review && dirty" text :disabled="busy" @click="choose(columns.includes(source) ? source : '')">放弃本列修改</ElButton>
        <span class="spacer"></span>
        <ElButton :disabled="busy" @click="open = false">{{ editable && !unknown && !saved ? '取消' : '关闭' }}</ElButton>
        <ElButton v-if="stale || saved" type="primary" :disabled="busy" @click="reload">{{ saved ? '已保存，重新加载' : '刷新并保留输入' }}</ElButton>
        <template v-else-if="review">
          <ElButton v-if="!unknown" :disabled="busy" @click="back">返回修改</ElButton>
          <ElButton v-if="!review.preview.blocked" :type="review.command.change.target ? 'primary' : 'danger'"
            :loading="busy" :disabled="!editable" @click="apply">{{ unknown ? '重试原请求' : review.command.change.target ? '确认变更' : '确认删除字段' }}</ElButton>
        </template>
        <ElButton v-else-if="editable" type="primary" :loading="busy" :disabled="!dirty" @click="preview(false)">核对变更影响</ElButton>
      </div>
    </template>
  </ElDialog>
</template>

<style scoped lang="less">
.field-dialog { display:grid; gap:10px; font-size:13px; line-height:1.55; color:#43546b; }
p, h3 { margin:0; }
.context { background:#eff6ff; color:#234a87; padding:8px 12px; border-radius:6px; }
.editor { display:grid; grid-template-columns:186px minmax(0,1fr); gap:18px; }
nav, .content { max-height:calc(88vh - 240px); overflow:auto; padding:3px; }
nav { display:flex; flex-direction:column; gap:6px; border-right:1px solid #dbe2ee; padding-right:12px; }
nav button { display:flex; flex-direction:column; align-items:flex-start; text-align:left; padding:8px 10px; background:white; border:1px solid #dbe2ee; border-radius:6px; color:#213652; cursor:pointer; }
nav button[aria-pressed="true"] { background:#edf5ff; border-color:#3474dd; color:#1752b6; }
nav button:disabled { cursor:default; }
nav small { display:block; font-size:12px; margin-top:3px; }
nav strong, td, li { overflow-wrap:anywhere; }
.content { display:flex; flex-direction:column; gap:10px; }
.content > * { flex-shrink:0; }
.field-name, .search, .actions, .pages { display:flex; align-items:center; gap:10px; }
.field-name > span, .search > span { flex:none; }
.search :deep(.el-input) { max-width:240px; }
.pages { justify-content:flex-end; }
summary { color:#205fc2; cursor:pointer; font-weight:600; }
details { padding:8px 10px; border-radius:6px; background:#f4f7fb; }
details :deep(.el-textarea) { margin:6px 0; }
table { width:100%; border-collapse:collapse; table-layout:fixed; }
th, td { padding:6px; text-align:left; border-bottom:1px solid #e7ecf2; }
th { color:#5e6f88; background:#f5f7fa; }
.editor th:last-child { width:46%; }
ul { margin:0; padding:0; list-style:none; }
li { padding:8px; background:#f3f7fc; border-bottom:1px solid white; }
.alert { color:#ab331f; background:#fff4ee; border-radius:5px; padding:7px 10px; }
.spacer { flex:1; }
.actions :deep(.el-button) { margin:0; }
</style>
