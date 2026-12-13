<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { ElButton, ElCheckbox, ElInput, ElOption, ElSelect } from '../ep';
import type { EventSummary } from '../venue/venue-draft-api';
import type { BuiltinPreview, BuiltinSettings } from './seating-types';
import type { useSeatingWorkspace } from './useSeatingWorkspace';
import { suggestBuiltinRoom } from './builtin-room';
import EventTemplatePreview from './EventTemplatePreview.vue';

const props = defineProps<{
  workspace: ReturnType<typeof useSeatingWorkspace>;
  current?: EventSummary;
  events: readonly EventSummary[];
  attendance: string;
  first?: boolean;
}>();
const emit = defineEmits<{writing:[value:boolean]; back:[]}>();

/**
 * 场景差异只体现在建议参数。三个入口共用既有标准布局生成器，用户仍能修改规模和偏好。
 */
const scenarios = [
  {kind:'BANQUET',name:'圆桌宴会',description:'圆桌围坐 · 每桌 6–12 席',size:10,front:2,cluster:true},
  {kind:'WORKSHOP',name:'分组研讨',description:'长桌分组 · 每组 6–12 席',size:8,front:0,cluster:true},
  {kind:'CLASSROOM',name:'课桌培训',description:'面向屏幕 · 按人数排列',size:0,front:1,cluster:false},
] as const;
type Scenario = typeof scenarios[number];
const selected = ref<Scenario>(scenarios[0]);
const size = ref<number>(selected.value.size);
const customFront = ref<string>();
const cluster = ref<boolean>(selected.value.cluster);
const attendance = ref(props.attendance.trim() || '120');
const density = ref<BuiltinSettings['density']>('BALANCED');
/**
 * 首次手动输入时同时记住宽和深。后续切换场景、修改人数只刷新建议，
 * 直到运营明确恢复自动模式。人数暂时为空时不拿旧建议代替本次估算。
 */
const manual = ref<{width:string; depth:string}>();
const suggestion = computed(() => /^\d+$/.test(attendance.value.trim())
  ? suggestBuiltinRoom(selected.value.kind,Number(attendance.value),size.value,density.value) : undefined);
const width = computed(() => manual.value?.width ?? String(suggestion.value?.width ?? ''));
const depth = computed(() => manual.value?.depth ?? String(suggestion.value?.depth ?? ''));

/** 小场次的默认前排数不能大于实际桌数，手动填写的数值仍需明确核对。 */
const front = computed({
  get: () => customFront.value ?? String(Math.min(selected.value.front, suggestion.value?.groups ?? selected.value.front)),
  set: (value:string) => { customFront.value = value; },
});
const widthInput = ref<InstanceType<typeof ElInput>>();
function restoreSuggestion() {
  manual.value = undefined;
  error.value = '';
  nextTick(() => widthInput.value?.focus());
}
const sourceId = ref(props.current?.eventId ?? '');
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
  size.value = item.size;
  customFront.value = undefined;
  cluster.value = item.cluster;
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
    <div ref="options" class="options" role="group" aria-label="选择办会场景">
      <button v-for="item in scenarios" :key="item.kind" type="button" :disabled="busy"
        :aria-pressed="selected.kind === item.kind" @click="choose(item)">
        <strong>{{ item.name }}</strong><span>{{ item.description }}</span>
      </button>
    </div>
    <div class="fields" :inert="busy" @input="error=''" @change="error=''">
      <p v-if="first" class="wide">首场使用内置布局和规则。预览后填写活动名称和名单，确认创建才会使用本次授权。</p>
      <label v-else class="wide">创建权限所在活动
        <ElSelect v-model="sourceId" filterable aria-label="创建权限所在活动" placeholder="选择一个有权限的活动">
          <ElOption v-for="event in events" :key="event.eventId" :label="event.name" :value="event.eventId"/>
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
    <p><template v-if="!first">所选活动仅用于核对权限，不复制名单或座次。</template>预估尺寸未经测绘，房高按 6 米生成。</p>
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
.options button { display:grid; gap:5px; padding:14px; border-radius:8px; border:1px solid #cbd5e1; text-align:left; color:#334155; background:white; cursor:pointer; }
.options button[aria-pressed=true] { border-color:#2563eb; color:#1d4ed8; background:#eff6ff; box-shadow:inset 0 0 0 1px #2563eb; }
.options button:focus-visible { outline:2px solid #1e40af; outline-offset:2px; }
.options span,p { font-size:13px; color:#52617b; line-height:1.5; margin:0; }
.fields { grid-template-columns:repeat(4,minmax(0,1fr)); align-items:center; }
.fields label:not(.el-checkbox):not(.el-radio):not(.el-switch) { margin:0; display:grid; gap:4px; font-size:13px; min-width:0; }
.fields :deep(.el-select__input),.fields :deep(.el-input__inner) { min-height:0; }
.fields :deep(.el-select__wrapper),.fields :deep(.el-input__wrapper) { min-height:38px; box-sizing:border-box; }
.estimate { grid-column:1/-1; display:flex; justify-content:space-between; align-items:center; min-height:32px; padding:4px 10px; background:#eff6ff; border-radius:6px; color:#475569; font-size:13px; }
.estimate strong { color:#1d4ed8; margin-right:6px; }
.wide { grid-column:span 2; }
[role=alert] { color:#9a3412; background:#fff7ed; border-radius:6px; padding:8px; max-height:66px; overflow:auto; }
footer { display:flex; justify-content:flex-end; }
</style>
