<script setup lang="ts">
import { createUuid } from '../../../shared/uuid';
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import TemplateImpact from './TemplateImpact.vue';
import CandidatePanel from './EventTemplatePreview.vue';
import { ElButton, ElInput, ElOption, ElSelect } from '../ep';
import EventTemplateComparison from './EventTemplateComparison.vue';
import type { TemplateDetail, TemplateSummary } from '../venue/venue-templates';
import { VenueHttpError } from '../venue/venue-draft-api';
import type { EventTemplatePreview, EventTemplateVersion, RulePresetVersion, SaveEventTemplate } from './seating-types';
import type { useSeatingWorkspace } from './useSeatingWorkspace';

const emit = defineEmits<{impact:[value:boolean]; creating:[value:boolean]; previewing:[value:boolean]}>();
const kindLabels = {PERSON:'人员', SEAT:'固定席', TABLE:'桌台', ZONE:'分区', CONDITION:'人员条件', DEPARTMENT:'部门'};

const props = defineProps<{
  library: ReturnType<ReturnType<typeof useSeatingWorkspace>['presetLibrary']>;
  presets: readonly RulePresetVersion[];
  canEdit: boolean;
}>();
/** 并发追加版本可能同时引入新的规则来源。冲突重读后按完整列表比较。 */
const versions = shallowRef(props.presets);
const saved = ref<EventTemplateVersion[]>([]);
const rooms = ref<TemplateSummary[]>([]);
const roomId = ref('');
const roomVersion = ref(1);
const presetKey = ref('');
const name = ref('');
const busy = ref(false);
const loaded = ref(false);
const error = ref('');
const feedback = ref('');
const room = computed(() => rooms.value.find(item => item.templateId === roomId.value));
const presetOptions = computed(() => versions.value.map(item => ({
  key: JSON.stringify([item.name, item.version]), item,
})));
const preset = computed(() => presetOptions.value.find(option => option.key === presetKey.value)?.item);
/** 列表中可能同时有刚保存的回执和服务端历史，按版本号选择比较基线。 */
const latest = computed(() => {
  const result = new Map<string, EventTemplateVersion>();
  for (const item of saved.value) {
    if (item.version > (result.get(item.name)?.version ?? 0)) result.set(item.name,item);
  }
  return result;
});
const baseVersion = computed(() => latest.value.get(name.value.trim())?.version ?? 0);
const review = shallowRef<{before: TemplateDetail; after: TemplateDetail; oldPreset: RulePresetVersion; newPreset: RulePresetVersion}>();

/**
 * 只预选同一来源的较新版本。运营仍可自行更换场馆和预设。
 * 先等待场馆联动更新，避免它覆盖用户接下来手选的固定版本。
 */
async function upgrade(item: EventTemplateVersion) {
  error.value = feedback.value = '';
  name.value = item.name;
  roomId.value = item.roomId;
  await nextTick();
  roomVersion.value = room.value?.latestVersion ?? item.roomVersion;
  const newest = Math.max(item.presetVersion, ...versions.value.filter(p => p.name === item.presetName).map(p => p.version));
  presetKey.value = JSON.stringify([item.presetName,newest]);
  await nextTick();
  document.getElementById('save-combination')?.focus();
}

/** 只读加载两个固定场馆版本。比较期间隐藏表单，保存仍由服务端复核组合基线。 */
async function compare() {
  const old = latest.value.get(name.value.trim());
  if (!old) return save();
  if (busy.value || !props.canEdit || !preset.value || !room.value) return;
  busy.value = true;
  error.value = feedback.value = '';
  try {
    const oldPreset = versions.value.find(p => p.name === old.presetName && p.version === old.presetVersion);
    if (!oldPreset) throw new Error('原规则版本不可用，请重新打开个人模板库。');
    const [before, after] = await Promise.all([
      props.library.roomVersion(old.roomId,old.roomVersion),
      props.library.roomVersion(roomId.value,roomVersion.value),
    ]);
    review.value = {before,after,oldPreset,newPreset:preset.value};
    await nextTick();
    document.getElementById('upgrade-title')?.focus();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '无法核对版本，请重新读取模板。';
  } finally { busy.value = false; }
}

async function back() {
  review.value = undefined;
  await nextTick();
  document.getElementById('save-combination')?.focus();
}
/** 网络超时后保留原请求身份。修改任一来源或名称时原回执失去适用性。 */
let retry: SaveEventTemplate | undefined;
watch([name, roomId, roomVersion, presetKey], () => { retry = undefined; feedback.value = ''; }, {flush:'sync'});
watch(roomId, () => { roomVersion.value = room.value?.latestVersion ?? 1; });

const candidate = ref<EventTemplatePreview>();
const impactOpen = ref(false);
watch(impactOpen, value => emit('impact',value));
const impactButton = ref<InstanceType<typeof ElButton>>();

/** 只切换可见面板，保留未提交的个人模板名称及来源选项。 */
async function backToLibrary() {
  impactOpen.value = false;
  await nextTick();
  impactButton.value?.$el.focus();
}
const source = computed(() => versions.value.find(preset => preset.name === candidate.value?.template.presetName
  && preset.version === candidate.value?.template.presetVersion));
let opener: HTMLElement | null = null;

/** 保存的组合始终读取所选固定版本，失败时保留列表供重试。 */
async function preview(item: EventTemplateVersion, event: MouseEvent) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  opener = event.currentTarget as HTMLElement;
  try {
    candidate.value = await props.library.previewCombination(item.name, item.version);
    if (!source.value) throw new Error('规则预设版本不可用，请重新打开模板库');
    emit('previewing',true);
    await nextTick();
    document.getElementById('event-preview-heading')?.focus();
  } catch (cause) {
    candidate.value = undefined;
    error.value = cause instanceof Error ? cause.message : '预览失败';
  } finally { busy.value = false; }
}
async function cancelPreview() {
  emit('previewing',false);
  candidate.value = undefined;
  await nextTick();
  opener?.focus();
}

async function load() {
  busy.value = true;
  loaded.value = false;
  error.value = '';
  try {
    const [templates, combinations, presets] = await Promise.all([
      props.library.rooms(), props.library.combinations(), saved.value.length || name.value ? props.library.list() : props.presets,
    ]);
    versions.value = presets;
    rooms.value = templates.filter(item => item.kind === 'ROOM');
    saved.value = combinations;
    loaded.value = true;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '活动模板读取失败';
  } finally {
    busy.value = false;
  }
}
onMounted(load);

/** 同名追加版本前以列表中的版本为基线。冲突后保留输入，重新读取供再次确认。 */
async function save() {
  if (busy.value || !loaded.value || !props.canEdit || !name.value.trim() || !room.value || !preset.value) return;
  if (baseVersion.value && !review.value) return;
  busy.value = true;
  emit('creating',true);
  error.value = '';
  try {
    retry ??= {commandId: createUuid(), name: name.value.trim(), baseVersion: baseVersion.value,
      roomId: roomId.value, roomVersion: roomVersion.value, presetName: preset.value.name, presetVersion: preset.value.version};
    const result = await props.library.saveCombination(retry);
    review.value = undefined;
    saved.value = [result, ...saved.value];
    feedback.value = '已保存「' + result.name + '」v' + result.version;
    retry = undefined;
  } catch (cause) {
    if (cause instanceof VenueHttpError && cause.status === 409) {
      retry = undefined;
      review.value = undefined;
      await load();
    }
    error.value ||= cause instanceof Error ? cause.message : '活动模板保存失败';
  } finally {
    busy.value = false;
    emit('creating',false);
    await nextTick();
    document.getElementById(error.value ? 'combination-error' : 'combination-saved')?.focus();
  }
}
</script>

<template>
  <p v-if="busy" role="status">正在处理活动模板…</p>
  <p v-if="error" id="combination-error" tabindex="-1" role="alert">{{ error }}</p>
  <ElButton v-if="!loaded && !busy" @click="load">重新读取</ElButton>
  <CandidatePanel v-if="candidate && source" :preview="candidate" :source="source.ruleSet"
    :can-edit="canEdit" :library="library" @creating="emit('creating',$event)" @cancel="cancelPreview"/>
  <EventTemplateComparison v-if="review" v-bind="review" :name="name.trim()" :version="baseVersion"
    :busy="busy" @cancel="back" @confirm="save"/>
  <TemplateImpact v-if="impactOpen" :read="library.impact" :preview="library.previewMigration"
    :actions="library.migration" :can-edit="canEdit" @writing="emit('creating',$event)"
    @migrating="emit('previewing',$event)" @back="backToLibrary"/>
  <div v-if="loaded" v-show="!candidate && !review && !impactOpen">
    <ElButton ref="impactButton" size="small" :disabled="busy" @click="impactOpen = true">查看本场升级影响</ElButton>
    <ul v-if="saved.length" aria-label="已保存活动模板">
      <li v-for="item in saved" :key="JSON.stringify([item.name,item.version])">
        <strong>{{ item.name }} · v{{ item.version }}</strong><br>
        场馆：{{ item.roomName }} v{{ item.roomVersion }} · 规则：{{ item.presetName }} v{{ item.presetVersion }}
        <ElButton size="small" :disabled="busy" @click="preview(item,$event)">预览新活动</ElButton>
        <ElButton v-if="canEdit && latest.get(item.name)?.version === item.version" size="small"
          :disabled="busy" @click="upgrade(item)">升级模板</ElButton>
        <details v-if="item.bindings.length">
          <summary>引用核对（{{ item.bindings.filter(binding => !binding.sourceKey).length }} 项需在新活动指定）</summary>
          <div v-for="binding in item.bindings" :key="JSON.stringify([binding.ruleId, binding.path])">
            {{ binding.ruleName }} · {{ kindLabels[binding.kind] }} · {{ binding.sourceKey ? '已关联场馆模板' : '待指定' }}
          </div>
        </details>
      </li>
    </ul>
    <p v-else>本活动尚无个人活动模板。</p>
    <template v-if="canEdit">
      <p v-if="!rooms.length">请先在会场搭建中保存场馆模板。</p>
      <p v-if="!versions.length">请先在「我的规则预设」中保存规则。</p>
      <form v-if="rooms.length && versions.length" @submit.prevent="compare">
        <div class="room-source"><label>场馆模板<ElSelect v-model="roomId" aria-label="场馆模板" :disabled="busy">
          <ElOption v-for="item in rooms" :key="item.templateId" :value="item.templateId" :label="item.name"/>
        </ElSelect></label>
        <label v-if="room">场馆版本<ElSelect v-model="roomVersion" aria-label="场馆版本" :disabled="busy">
          <ElOption v-for="v in room.latestVersion" :key="v" :value="v" :label="'v' + v"/>
        </ElSelect></label>
        </div>
        <label>规则预设版本<ElSelect v-model="presetKey" aria-label="规则预设版本" :disabled="busy">
          <ElOption v-for="option in presetOptions" :key="option.key" :value="option.key" :label="option.item.name + ' · v' + option.item.version"/>
        </ElSelect></label>
        <label>活动模板名称<ElInput v-model="name" aria-label="活动模板名称" maxlength="80" :disabled="busy"/></label>
        <ElButton id="save-combination" native-type="submit" type="primary" :disabled="busy || !room || !preset || !name.trim()">{{ baseVersion ? '核对升级差异' : '保存为 v1' }}</ElButton>
      </form>
    </template>
    <p v-if="feedback" id="combination-saved" tabindex="-1" role="status">{{ feedback }}</p>
  </div>
</template>
<style scoped>
form { display: grid; gap: 10px; }
.room-source { display: grid; grid-template-columns: minmax(0, 2fr) minmax(90px, 1fr); gap: 12px; }
form label { display: grid; gap: 4px; }
form button { justify-self: start; }
ul { max-height: 150px; overflow: auto; padding-inline-start: 22px; }
li { margin-block: 6px; overflow-wrap: anywhere; }
</style>
