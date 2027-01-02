<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { ElButton, ElCheckbox, ElInput, ElOption, ElSelect } from '../ep';
import type { EventSummary } from '../venue/venue-draft-api';
import type { BuiltinPreview, BuiltinSettings } from './seating-types';
import type { useSeatingWorkspace } from './useSeatingWorkspace';
import BuiltinScenarioSketch from './BuiltinScenarioSketch.vue';
import { estimateBuiltinLayout, suggestBuiltinRoom } from './builtin-room';
import EventTemplatePreview from './EventTemplatePreview.vue';

const props = defineProps<{
  workspace: ReturnType<typeof useSeatingWorkspace>;
  current?: EventSummary;
  events: readonly EventSummary[];
  attendance: string;
  first?: boolean;
}>();
const emit = defineEmits<{writing:[value:boolean]; back:[]}>();

/** 三个场景共用标准布局生成器，初始偏好允许在预览前调整。 */
type Scenario = {kind:BuiltinSettings['scenario']; name:string; description:string;
  size:number; front:number; cluster:boolean; customFront?:string};
/**
 * 每次打开面板创建独立参数。房间、密度和目标人数是同一场活动的条件，
 * 桌型席数及排座偏好只属于所选场景，来回比较时保留尚未提交的修改。
 */
const scenarios = ref<Scenario[]>([
  {kind:'BANQUET',name:'圆桌宴会',description:'围桌用餐',size:10,front:2,cluster:true},
  {kind:'WORKSHOP',name:'分组研讨',description:'长桌讨论',size:8,front:0,cluster:true},
  {kind:'CLASSROOM',name:'课桌培训',description:'分排听课',size:0,front:1,cluster:false},
]);
const selected = ref(scenarios.value[0]);
const size = computed({get:()=>selected.value.size, set:(value:number)=>{ selected.value.size = value; }});
const cluster = computed({get:()=>selected.value.cluster, set:(value:boolean)=>{ selected.value.cluster = value; }});
const attendance = ref(props.attendance.trim() || '120');
const density = ref<BuiltinSettings['density']>('BALANCED');
/**
 * 首次手动输入时同时记住宽和深。后续切换场景、修改人数只刷新建议，
 * 直到运营明确恢复自动模式。人数暂时为空时不拿旧建议代替本次估算。
 */
const manual = ref<{width:string; depth:string}>();
const count = computed(() => /^\d+$/.test(attendance.value.trim()) ? Number(attendance.value) : NaN);
const suggestion = computed(() => suggestBuiltinRoom(selected.value.kind,count.value,size.value,density.value));

/** 自动前排数按目标桌数截断，手填值不静默改写。 */
function frontValue(item:Scenario) {
  const groups = Math.ceil(count.value / (item.size || 6));
  return item.customFront ?? String(count.value >= 2 ? Math.min(item.front,groups) : item.front);
}

/** 比较阶段只使用本地空场估算，不提前发出三个候选请求。 */
const comparisons = computed(() => scenarios.value.map(item => {
  const layout = estimateBuiltinLayout(item.kind,count.value,item.size,density.value,manual.value);
  const text = frontValue(item);
  const vip = !/^\d+$/.test(text.trim()) || +text > 10000 || (layout && +text > Math.ceil(count.value / layout.perGroup))
    ? '核对前排数' : +text ? `VIP 前排 ${+text} 组` : '';
  const preference = [vip,item.cluster ? '同部门聚拢' : ''].filter(Boolean).join(' · ') || '无预设偏好';
  return {item,layout,preference};
}));
const width = computed(() => manual.value?.width ?? String(suggestion.value?.width ?? ''));
const depth = computed(() => manual.value?.depth ?? String(suggestion.value?.depth ?? ''));

/** 小场次的默认前排数不能大于实际桌数，手动填写的数值仍需明确核对。 */
const front = computed({
  get: () => frontValue(selected.value),
  set: (value:string) => { selected.value.customFront = value; },
});
const widthInput = ref<InstanceType<typeof ElInput>>();
function restoreSuggestion() {
  manual.value = undefined;
  error.value = '';
  nextTick(() => widthInput.value?.focus());
}
const editableEvents = computed(() => props.events.filter(item => item.canEdit));
const sourceOptions = computed(() => editableEvents.value.length ? editableEvents.value : props.events);
const sourceId = ref(props.current?.canEdit ? props.current.eventId : (editableEvents.value[0]?.eventId ?? ''));
const source = computed(() => props.events.find(item => item.eventId === sourceId.value));
const library = computed(() => props.first ? props.workspace.firstEvent() : props.workspace.templateSource(sourceId.value));
const busy = ref(false);
const error = ref('');
const feedback = ref<HTMLElement>();
const button = ref<InstanceType<typeof ElButton>>();
const draft = shallowRef<{name:string; roster:string; columns:string}>();
const candidate = shallowRef<{settings:BuiltinSettings; preview:BuiltinPreview}>();
/** 入口切换后把焦点放到当前场景，避免 Tab 落到已隐藏的个人模板控件。 */
const options = ref<HTMLElement>();
onMounted(() => options.value?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus());
let active = true;
onBeforeUnmount(() => { active = false; });

function choose(item: Scenario) {
  if (selected.value.kind === item.kind) return;
  selected.value = item;
  error.value = '';
}

/**
 * 预览请求期间固定输入。失败只展示修复提示，关闭后不能让迟到的请求把焦点移到另一窗口。
 */
async function preview() {
  if (busy.value || (!props.first && !source.value)) return;
  error.value = '';
  busy.value = true;
  try {
    const number = Number(attendance.value);
    if (!/^\d+$/.test(attendance.value.trim()) || number < 2 || number > 10000) {
      throw new Error('请填写 2 至 10000 的整数人数。');
    }
    if (![width.value,depth.value].every(text => /^\d+(\.\d+)?$/.test(text.trim()) && +text >= 1 && +text <= 400)) {
      throw new Error('房间宽度和进深需在 1 至 400 米之间。');
    }
    if (!/^\d+$/.test(front.value.trim()) || Number(front.value) > 10000) {
      throw new Error('前排桌组数请填写 0 至 10000 的整数，0 表示关闭。');
    }
    const settings: BuiltinSettings = {version:2,scenario:selected.value.kind,attendance:number,
      width:Number(width.value),depth:Number(depth.value),density:density.value,groupSize:size.value,
      frontGroups:Number(front.value),cluster:cluster.value};
    const result = await library.value.previewBuiltin(settings);
    if (!active) return;
    candidate.value = {settings,preview:result};
    await nextTick();
    document.getElementById('event-preview-heading')?.focus();
  } catch (cause) {
    if (!active) return;
    error.value = cause instanceof Error ? cause.message : '预览失败，请重试。';
    await nextTick();
    feedback.value?.focus();
  } finally {
    busy.value = false;
  }
}

async function adjust(text: NonNullable<typeof draft.value>) {
  draft.value = text;
  candidate.value = undefined;
  await nextTick();
  button.value?.$el.focus();
}
</script>

<template>
  <EventTemplatePreview v-if="candidate" :preview="candidate.preview" :builtin="candidate.settings"
    :library="library" :draft="draft" :source="candidate.preview.rules"
    :can-edit="(first || !!source?.canEdit) && !workspace.unsavedEventRules.value && current?.canEdit !== false"
    @creating="emit('writing',$event)" @cancel="adjust"/>
  <div v-else class="builtin">
    <small>{{ manual ? '按同一手动尺寸' : '按各场景推荐尺寸' }}估算桌席，实际布局以预览为准。</small>
    <div ref="options" class="options" role="group" aria-label="选择办会场景">
      <button v-for="{item,layout,preference} in comparisons" :key="item.kind" type="button" :disabled="busy"
        :aria-pressed="selected.kind === item.kind" @click="choose(item)">
        <strong>{{ item.name }}<small>{{ item.description }} · 每组 {{ item.size || 6 }} 席</small></strong>
        <BuiltinScenarioSketch v-if="layout?.groups" :kind="item.kind" :layout="layout"/>
        <span v-else class="empty">{{ layout ? '放不下一组桌席' : '请核对人数和尺寸' }}</span>
        <span v-if="layout" class="totals" :class="{short:layout.spare < 0}">
          {{ layout.groups }} 组 · {{ layout.seats }} 席 ·
          {{ layout.spare < 0 ? '缺 ' + (-layout.spare) + ' 席' : layout.spare ? '余 ' + layout.spare + ' 席' : '席数匹配' }}
        </span>
        <span v-else class="totals">暂无法估算</span>
        <span>{{ preference }}</span>
      </button>
    </div>
    <div class="fields" :inert="busy" @input="error=''" @change="error=''">
      <p v-if="first" class="wide">首场使用内置布局和规则。预览后填写活动名称和名单，确认创建才会使用本次授权。</p>
      <label v-else class="wide">归属工作空间（仅校验权限）
        <ElSelect v-model="sourceId" filterable aria-label="归属工作空间" placeholder="选择一个有权限的活动">
          <ElOption v-for="event in sourceOptions" :key="event.eventId" :label="event.name" :value="event.eventId"/>
        </ElSelect>
      </label>
      <label>目标人数<ElInput v-model="attendance" aria-label="目标人数" inputmode="numeric"/></label>
      <label v-if="selected.kind !== 'CLASSROOM'">每组席数
        <ElSelect v-model="size" aria-label="每组席数">
          <ElOption v-for="n in [6,8,10,12]" :key="n" :label="n+' 席'" :value="n"/>
        </ElSelect>
      </label>
      <p v-else>课桌按标准布局自动分组</p>
      <label>房间宽度（米）<ElInput ref="widthInput" :model-value="width" @update:model-value="manual={width:$event,depth}" aria-label="房间宽度（米）" inputmode="decimal"/></label>
      <label>房间进深（米）<ElInput :model-value="depth" @update:model-value="manual={width,depth:$event}" aria-label="房间进深（米）" inputmode="decimal"/></label>
      <label>布局密度
        <ElSelect v-model="density" aria-label="布局密度">
          <ElOption value="COMPACT" label="紧凑"/><ElOption value="BALANCED" label="均衡"/><ElOption value="SPACIOUS" label="宽松"/>
        </ElSelect>
      </label>
      <label>VIP 前排桌组数<ElInput v-model="front" aria-label="VIP 前排桌组数" inputmode="numeric"/></label>
      <div class="estimate">
        <p role="status">
          <template v-if="suggestion">
            <strong>{{ manual ? '手动尺寸' : '自动推荐' }}</strong>
            <template v-if="manual">建议 {{ suggestion.width }} × {{ suggestion.depth }} 米，手动尺寸的容量请预览核对</template>
            <template v-else>{{ suggestion.width }} × {{ suggestion.depth }} 米 · 预计 {{ suggestion.rows }} 排 ·
              {{ suggestion.groups }} 个桌组 · {{ suggestion.seats }} 席</template>
          </template>
          <template v-else>填写 2 至 10000 人后可查看推荐尺寸</template>
        </p>
        <ElButton v-if="manual" link type="primary" :disabled="!suggestion" @click="restoreSuggestion">恢复推荐尺寸</ElButton>
        <span v-else>修改宽度或进深可固定尺寸</span>
      </div>
      <ElCheckbox v-model="cluster" class="wide">同部门尽量聚拢</ElCheckbox>
      <p class="wide">前排填 0 可关闭。创建后可继续编排规则。</p>
    </div>
    <p><template v-if="!first">所选活动仅用于核对权限，不复制名单或座次。</template>桌席示意仅供估算，以预览为准。房高 6 米，尺寸未经测绘。</p>
    <p v-if="source && (!source.canEdit || current?.canEdit === false || workspace.unsavedEventRules.value)">
      当前为只读或有规则未保存，仅可预览。
    </p>
    <p v-if="error" role="alert" ref="feedback" tabindex="-1">{{ error }}</p>
    <footer>
      <ElButton :disabled="busy" @click="emit('back')">{{ first ? '返回首场引导' : '返回我的模板' }}</ElButton>
      <ElButton type="primary" ref="button" :loading="busy" :disabled="!first && !source" @click="preview">预览布局并填写名单</ElButton>
    </footer>
  </div>
</template>

<style scoped>
.builtin { display:grid; gap:12px; color:#1e293b; }
.options,.fields { display:grid; gap:10px; grid-template-columns:repeat(3,minmax(0,1fr)); }
.options button { display:grid; grid-template-columns:minmax(0,1fr); gap:4px; padding:10px 12px; min-width:0; border-radius:8px; border:1px solid #cbd5e1; text-align:left; color:#334155; background:white; cursor:pointer; }
.options strong { display:flex; align-items:baseline; justify-content:space-between; font-size:15px; }
.options small { font-size:12px; font-weight:400; color:#52617b; }
.options .totals { font-weight:600; color:inherit; }
.options .short,.options .empty { color:#a33a0c; }
.options .empty { height:58px; display:grid; align-items:center; }
.options button[aria-pressed=true] { border-color:#2563eb; color:#1d4ed8; background:#eff6ff; box-shadow:inset 0 0 0 1px #2563eb; }
.options button:focus-visible { outline:2px solid #1e40af; outline-offset:2px; }
.options span,p { font-size:13px; color:#52617b; line-height:1.5; margin:0; }
@media (max-width: 680px) {
  .options, .fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.fields { grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); align-items:center; }
.fields label:not(.el-checkbox):not(.el-radio):not(.el-switch) { margin:0; display:grid; gap:4px; font-size:13px; min-width:0; }
.fields :deep(.el-select__input),.fields :deep(.el-input__inner) { min-height:0; }
.fields :deep(.el-select__wrapper),.fields :deep(.el-input__wrapper) { min-height:38px; box-sizing:border-box; }
.estimate { grid-column:1/-1; display:flex; justify-content:space-between; align-items:center; min-height:32px; padding:4px 10px; background:#eff6ff; border-radius:6px; color:#475569; font-size:13px; }
.estimate strong { color:#1d4ed8; margin-right:6px; }
.wide { grid-column:span 2; }
[role=alert] { color:#9a3412; background:#fff7ed; border-radius:6px; padding:8px; max-height:66px; overflow:auto; }
footer { display:flex; justify-content:flex-end; }
</style>
