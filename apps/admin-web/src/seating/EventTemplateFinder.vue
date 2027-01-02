<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton, ElCheckbox, ElInput, ElOption, ElSelect } from '../ep';
import type { EventSummary } from '../venue/venue-draft-api';
import BuiltinEventPanel from './BuiltinEventPanel.vue';
import EventTemplatePreview from './EventTemplatePreview.vue';
import { searchEventTemplates } from './event-template-search';
import TemplateImpact from './TemplateImpact.vue';
import type { EventTemplatePreview as Preview, EventTemplateVersion, RuleSetV1 } from './seating-types';
import type { useSeatingWorkspace } from './useSeatingWorkspace';

const props = defineProps<{
  workspace: ReturnType<typeof useSeatingWorkspace>;
  current?: EventSummary;
  events: readonly EventSummary[];
  locked: boolean;
}>();
const open = ref(false);
const builtin = ref(false);
const blankOpen = ref(false);
const blankEventName = ref('');
const blankRoomName = ref('');
const blankWidth = ref(30);
const blankDepth = ref(20);
const blankHeight = ref(6);
const blankError = ref('');
const builtinButton = ref<InstanceType<typeof ElButton>>();

function pickBlankScale(w: number, d: number, h: number) {
  blankWidth.value = w;
  blankDepth.value = d;
  blankHeight.value = h;
}

async function submitBlankEvent() {
  if (writing.value || !blankEventName.value.trim()) return;
  writing.value = true;
  blankError.value = '';
  try {
    await props.workspace.createBlankEvent({
      eventName: blankEventName.value.trim(),
      roomName: blankRoomName.value.trim() || undefined,
      width: Number(blankWidth.value),
      depth: Number(blankDepth.value),
      height: Number(blankHeight.value),
    });
    open.value = false;
  } catch (err) {
    blankError.value = err instanceof Error ? err.message : '创建空白活动失败，请稍后重试。';
  } finally {
    writing.value = false;
  }
}

/** 返回个人列表时保留来源、人数、版本过滤和原有滚动位置。 */
async function returnToPersonal() {
  builtin.value = false;
  await nextTick();
  builtinButton.value?.$el.focus();
}
const writing = ref(false);
const loading = ref(false);
const error = ref('');
const sourceId = ref('');
const query = ref('');
const history = ref(false);
const items = shallowRef<EventTemplateVersion[]>([]);
const candidate = shallowRef<{preview: Preview; rules: RuleSetV1}>();
const impact = shallowRef<ReturnType<typeof props.workspace.presetLibrary>>();
const source = computed(() => props.events.find(item => item.eventId === sourceId.value));
const library = computed(() => props.workspace.templateSource(sourceId.value));
const plan = computed(() => props.workspace.activePlan.value);
let opener: HTMLElement | null = null;
let generation = 0;

/**
 * 预计人数属于本次办会需求。更换模板来源仍保留人数，关闭后重新打开则恢复全部规模。
 */
const attendance = ref('');
const match = computed(() => searchEventTemplates(items.value, query.value, history.value, attendance.value));

/**
 * 来源选择仅控制弹窗。切换或关闭后废弃旧请求，包括同一来源关闭后再打开的响应。
 */
watch([() => props.current?.eventId, () => props.current?.canEdit, plan], () => { open.value = false; });
watch(open, visible => {
  generation++;
  if (!visible) {
    builtin.value = false;
    blankOpen.value = false;
    blankError.value = '';
    candidate.value = impact.value = undefined;
    writing.value = loading.value = false;
    opener = null;
  }
}, {flush:'sync'});

async function load() {
  const request = ++generation;
  items.value = [];
  error.value = '';
  loading.value = true;
  try {
    const list = await library.value.combinations();
    if (request === generation) items.value = Array.isArray(list) ? list : [];
  } catch {
    if (request === generation) error.value = '无法读取模板，请重试或更换来源活动。';
  } finally {
    if (request === generation) loading.value = false;
  }
}

function start() {
  attendance.value = '';
  sourceId.value = props.current?.eventId ?? '';
  history.value = false;
  query.value = '';
  open.value = true;
  error.value = '';
  items.value = [];
  if (sourceId.value) void load();
}

/**
 * 只为选中的版本实例化桌席。规则必须取自同一活动、同名且同版本的预设。
 */
async function preview(item: EventTemplateVersion, event: MouseEvent) {
  const request = ++generation;
  opener = event.currentTarget as HTMLElement;
  error.value = '';
  loading.value = true;
  try {
    const [scene, presets] = await Promise.all([
      library.value.previewCombination(item.name, item.version), library.value.presets(),
    ]);
    if (request !== generation) return;
    const preset = presets.find(p => p.name === item.presetName && p.version === item.presetVersion);
    if (!preset) throw new Error();
    candidate.value = {preview: scene, rules: preset.ruleSet};
    await nextTick();
    document.getElementById('event-preview-heading')?.focus();
  } catch {
    if (request === generation) error.value = '无法读取对应的场馆和规则版本，请刷新后再试。';
  } finally {
    if (request === generation) loading.value = false;
  }
}

/** 本场升级始终读取工作台方案，不接受查找框选中的来源活动。 */
function checkImpact(event: MouseEvent) {
  opener = event.currentTarget as HTMLElement;
  impact.value = props.workspace.presetLibrary();
}

async function back() {
  impact.value = candidate.value = undefined;
  await nextTick();
  opener?.focus();
}
</script>

<template>
  <ElButton type="primary" plain aria-haspopup="dialog" :disabled="locked" @click="start">+ 新建活动 / 模板</ElButton>
  <ElDialog v-model="open" append-to-body destroy-on-close top="4vh" width="min(780px,92vw)"
    :title="blankOpen ? '空白会场 · 快速开建' : builtin ? '内置场景 · 新建活动' : impact ? '核对本场升级' : candidate ? '预览新活动' : '活动模板'"
    :close-on-click-modal="false" :close-on-press-escape="!writing && !impact && !candidate && !builtin && !blankOpen" :show-close="!writing">
    <form v-if="blankOpen" class="blank-form" @submit.prevent="submitBlankEvent">
      <p>无需提前准备名单或来源模板，直接创建一个空白会场，后续随时导入嘉宾名单。</p>
      <div class="blank-grid">
        <label>活动名称（必填）
          <ElInput v-model="blankEventName" maxlength="120" placeholder="如：2027 年度峰会" :disabled="writing" />
        </label>
        <label>会场名称（可选）
          <ElInput v-model="blankRoomName" maxlength="120" placeholder="默认：<活动名> · 主会场" :disabled="writing" />
        </label>
      </div>
      <div class="blank-scales" role="group" aria-label="快捷尺寸">
        <span>快捷尺寸：</span>
        <ElButton size="small" native-type="button" :disabled="writing" @click="pickBlankScale(18, 12, 5)">小型 18×12m</ElButton>
        <ElButton size="small" native-type="button" :disabled="writing" @click="pickBlankScale(30, 20, 6)">标准 30×20m</ElButton>
        <ElButton size="small" native-type="button" :disabled="writing" @click="pickBlankScale(40, 30, 7)">大型宴会 40×30m</ElButton>
      </div>
      <div class="blank-dims">
        <label>宽 X（米）<ElInput v-model.number="blankWidth" type="number" step="1" :disabled="writing" /></label>
        <label>深 Z（米）<ElInput v-model.number="blankDepth" type="number" step="1" :disabled="writing" /></label>
        <label>层高（米）<ElInput v-model.number="blankHeight" type="number" step="0.5" :disabled="writing" /></label>
      </div>
      <p v-if="blankError" class="blank-error" role="alert">{{ blankError }}</p>
      <div class="blank-actions">
        <ElButton native-type="button" :disabled="writing" @click="blankOpen = false">返回</ElButton>
        <ElButton native-type="submit" type="primary" :loading="writing" :disabled="writing || !blankEventName.trim()">
          创建空白活动并进入搭建
        </ElButton>
      </div>
    </form>
    <BuiltinEventPanel v-if="builtin" :workspace="workspace" :current="current" :events="events" :attendance="attendance"
      @back="returnToPersonal" @writing="writing = $event"/>
    <TemplateImpact v-if="impact" :read="impact.impact" :preview="impact.previewMigration" :actions="impact.migration"
      :can-edit="!!current?.canEdit" @writing="writing = $event" @back="back" />
    <EventTemplatePreview v-if="candidate" :library="library" :preview="candidate.preview" :source="candidate.rules"
      :can-edit="!!source?.canEdit && current?.canEdit !== false && !workspace.unsavedEventRules.value"
      @creating="writing = $event" @cancel="back" />
    <div v-show="!blankOpen && !builtin && !impact && !candidate" class="finder">
      <div class="starter blank-starter">
        <div><strong>空白会场快速开建（先建场、后导名单）</strong><p>无需粘贴示例名单或受限于当前活动未保存规则，秒建空场自由搭建混排布局。</p></div>
        <ElButton :disabled="writing" type="primary" plain @click="blankEventName = ''; blankRoomName = ''; blankError = ''; blankOpen = true">空白会场开建</ElButton>
      </div>
      <div class="starter">
        <div><strong>从内置场景开始（推荐新手）</strong><p>圆桌宴会、分组研讨、课桌培训，按人数自动推荐尺寸并生成布局与规则。</p></div>
        <ElButton ref="builtinButton" :disabled="loading" type="primary" @click="builtin = true">选择内置场景</ElButton>
      </div>
      <h3>用我的模板新建活动</h3>
      <p>复用场馆和规则，重新填写名单。选择来源不会切换当前活动。</p>
      <div class="filters">
        <label>模板来源活动
          <ElSelect v-model="sourceId" filterable placeholder="选择保存模板的活动" aria-label="模板来源活动" @change="query = ''; history = false; load()">
            <ElOption v-for="item in events" :key="item.eventId" :value="item.eventId" :label="item.name"/>
          </ElSelect>
        </label>
        <label>查找模板<ElInput v-model="query" :disabled="!source" clearable aria-label="查找模板" placeholder="模板、场馆或规则预设名称"/></label>
        <label>预计人数<ElInput v-model="attendance" inputmode="numeric" clearable aria-label="预计人数"
          :aria-invalid="match.invalid" placeholder="不限"/></label>
        <ElCheckbox v-model="history" class="history" :disabled="!source">含历史版本</ElCheckbox>
      </div>
      <p v-if="workspace.unsavedEventRules.value">本场规则尚未保存，暂时只能预览。请保存后再新建活动。</p>
      <p v-else-if="source && (!source.canEdit || current?.canEdit === false)">只读权限下仅可预览。</p>
      <p v-if="loading" role="status">正在读取模板…</p>
      <p v-else-if="error" role="alert">{{ error }} <ElButton size="small" @click="load">重新读取</ElButton></p>
      <p v-if="match.invalid" role="alert">预计人数请填正整数，留空可看全部规模。</p>
      <div v-else-if="match.count && source && items.length" class="capacity" role="status">
        <div>符合人数 {{ match.results.length }} 个版本 · 席数不足 {{ match.short }} 个<span v-if="match.unknown"> · 席数未知 {{ match.unknown }} 个</span>
          <p>按席数从少到多排列，实际可排人数还需核对规则和名单。</p>
        </div>
        <ElButton size="small" @click="attendance = ''">清除人数</ElButton>
      </div>
      <p v-if="!source" class="empty">请先选择保存模板的活动，可输入活动名称查找。没有个人模板时可直接选择内置场景。</p>
      <ul v-else-if="match.results.length" aria-label="可复用活动模板">
        <li v-for="item in match.results" :key="JSON.stringify([item.name,item.version])">
          <div><strong>{{ item.name }} · v{{ item.version }}</strong>
            <span class="seats">{{ item.seatCount == null ? '席数待预览' : item.seatCount + ' 席' }}<template v-if="match.count && item.seatCount != null">
              · {{ item.seatCount === match.count ? '刚好满席' : '余 ' + (item.seatCount - match.count) + ' 席' }}</template></span>
            <p>场馆 {{ item.roomName }} v{{ item.roomVersion }} · 规则 {{ item.presetName }} v{{ item.presetVersion }}</p>
          </div>
          <ElButton type="primary" plain :disabled="loading" @click="preview(item,$event)">预览新活动</ElButton>
        </li>
      </ul>
      <p v-else-if="!loading && !error && !match.invalid" class="empty" role="status">
        {{ !items.length ? '此来源暂无个人活动模板。可更换来源，或在「规则编排 → 我的活动模板」组合已保存的场馆与规则。'
          : match.count && (match.short || match.unknown) ? '没有已知席数达到预计人数的版本。可查看历史版本或更换来源活动。'
          : '未找到匹配模板，请修改关键词或勾选「含历史版本」。' }}
      </p>
      <div v-if="plan && current" class="current">
        <div><strong>调整本场 · {{ current.name }}</strong><p>按「{{ plan.name }}」的固定来源检查变化，确认后另存为新方案。</p></div>
        <ElButton :disabled="loading" @click="checkImpact">查看本场升级影响</ElButton>
      </div>
    </div>
  </ElDialog>
</template>

<style scoped>
.finder { display:grid; gap:10px; overflow-wrap:anywhere; color:#1e293b; }
h3, p, ul { margin:0; }
p { color:#52617b; font-size:13px; line-height:1.6; }
.filters { display:grid; grid-template-columns:1fr 1fr 106px auto; align-items:end; gap:12px; }
.filters label:not(.el-checkbox):not(.el-radio):not(.el-switch) { margin:0; display:grid; min-width:0; gap:5px; font-size:13px; }
.filters .history { grid-auto-flow:column; align-items:center; min-height:var(--ui-control-h-md, 32px); }
.filters :deep(.el-select__wrapper) { min-height:var(--ui-control-h-md, 32px); }
.filters :deep(.el-select__input), .filters :deep(.el-input__inner) { min-height:0; }
.filters :deep(.el-input__wrapper) { min-height:var(--ui-control-h-md, 32px); }
ul { padding:0; max-height:clamp(105px,calc(90vh - 440px),32vh); overflow:auto; list-style:none; }
.seats { display:inline-block; margin-left:8px; font-size:12px; font-weight:600; color:#1e40af; }
.capacity { display:flex; justify-content:space-between; align-items:center; padding:6px 10px; background:#f8fafc; border-radius:6px; font-size:13px; }
.starter { background:#f0f7ff; border-radius:8px; }
.blank-starter { background:#f0fdf4; border:1px solid #bbf7d0; }
.blank-form { display:grid; gap:12px; color:#1e293b; }
.blank-grid { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
.blank-dims { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:12px; }
.blank-form label { display:grid; gap:4px; font-size:13px; color:#334155; margin:0; }
.blank-scales { display:flex; align-items:center; flex-wrap:wrap; gap:6px; font-size:12px; color:#475569; }
.blank-actions { display:flex; justify-content:flex-end; gap:8px; }
.blank-error { margin:0; color:#dc2626; font-size:12px; }
li, .current, .starter { display:flex; align-items:center; gap:16px; justify-content:space-between; padding:12px; }
li { border-top:1px solid #e2e8f0; }
.current { background:#eff6ff; border-radius:8px; }
.empty { padding:24px 12px; background:#f8fafc; }
</style>
