<script setup lang="ts">
import { createUuid } from '../../../shared/uuid';
import { computed, ref, watch } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton, ElInput, ElOption, ElSelect } from '../ep';
import EventTemplateLibrary from './EventTemplateLibrary.vue';
import CrossEventPresetMapping from './CrossEventPresetMapping.vue';
import { VenueHttpError } from '../venue/venue-draft-api';
import { RULE_SCENARIO_PRESETS, summarizeRulePlain } from './seating-rules';
import { presetChanges, presetReferenceChoices, presetReferences } from './rule-preset-review';
import type { RulePresetVersion, RuleSetV1, SeatingRule } from './seating-types';
import type { useSeatingWorkspace } from './useSeatingWorkspace';

const props = defineProps<{workspace: ReturnType<typeof useSeatingWorkspace>; canEdit: boolean; events: readonly {eventId:string; name:string}[]; departments: readonly string[] }>();
const plan = computed(() => props.workspace.activePlan.value);
const rules = computed(() => props.workspace.ruleSetV1.value);
const mode = ref<'library' | 'save' | 'review' | 'mapping' | 'combination'>('library');
const open = ref(false);
const creatingEvent = ref(false);
const previewing = ref(false);
const comparingImpact = ref(false);
const versions = ref<readonly RulePresetVersion[]>([]);
const sourceEvent = ref('');
const selectedVersion = ref<RulePresetVersion>();
const sourceName = computed(() => props.events.find(e => e.eventId === sourceEvent.value)?.name);
const external = computed(() => !!sourceEvent.value && sourceEvent.value !== props.workspace.eventId.value);
const name = ref('');
const title = ref('');
const candidate = ref<RuleSetV1>();
const error = ref('');
const pending = ref(false);
const loaded = ref(false);
const currentVersion = computed(() => versions.value.find(item => item.name === name.value.trim())?.version ?? 0);
const changes = computed(() => candidate.value ? presetChanges(rules.value, candidate.value) : []);
const choices = computed(() => plan.value && presetReferenceChoices(plan.value));
const references = computed(() => candidate.value?.rules.flatMap(rule =>
  presetReferences(rule, choices.value!).map(slot => ({rule, slot, target:slot.choices.find(item => item.id === slot.id)}))) ?? []);
const missing = computed(() => references.value.filter(item => !item.target));
let generation = 0;
/** 列表读取序号独立于对话框会话，同名保存冲突重载后仍能展示原错误。 */
let listRequest = 0;
let retry: {commandId: string; name: string; baseVersion: number; ruleSet: RuleSetV1} | undefined;

/** 切换活动、方案或编辑权限时关闭旧对话框；后台规则刷新不中断正在浏览的模板/组合窗口。 */
watch([() => plan.value?.planId, () => props.workspace.eventId.value, () => props.canEdit], () => { open.value = false; }, {flush:'sync'});
watch(rules, () => {
  if (mode.value !== 'combination' && mode.value !== 'library') open.value = false;
}, {flush:'sync'});
watch(open, visible => {
  generation++;
  if (!visible) {
    creatingEvent.value = false;
    previewing.value = false;
    comparingImpact.value = false;
    candidate.value = undefined;
    retry = undefined;
    pending.value = false;
  }
}, {flush:'sync'});

async function refresh() {
  const session = generation;
  const request = ++listRequest;
  const isCurrent = () => session === generation && request === listRequest;
  versions.value = [];
  pending.value = true;
  loaded.value = false;
  error.value = '';
  try {
    const result = await props.workspace.presetLibrary().list(sourceEvent.value);
    if (isCurrent()) {
      versions.value = result;
      loaded.value = true;
    }
  } catch (err) {
    if (isCurrent()) error.value = err instanceof Error ? err.message : '预设读取失败';
  } finally {
    if (isCurrent()) pending.value = false;
  }
}

/** 两个入口共享活动及预设读取逻辑，组合库等待来源就绪后再装载。 */
function showLibrary(target: 'library' | 'combination' = 'library') {
  mode.value = target;
  open.value = true;
  name.value = '';
  sourceEvent.value = props.workspace.eventId.value ?? '';
  selectedVersion.value = undefined;
  versions.value = [];
  void refresh();
}

function openVersion(item: RulePresetVersion) {
  selectedVersion.value = item;
  if (external.value) {
    mode.value = 'mapping';
    title.value = sourceName.value + ' · ' + item.name + ' v' + item.version;
  } else review(item.name + ' v' + item.version, item.ruleSet);
}

function review(label: string, next: RuleSetV1) {
  mode.value = 'review';
  title.value = label;
  error.value = '';
  candidate.value = next;
  open.value = true;
}

function replaceReference(id: string, updated: SeatingRule) {
  if (candidate.value) candidate.value = {schemaVersion:1, rules:candidate.value.rules.map(r => r.id === id ? updated : r)};
}

function summary(rule: SeatingRule) {
  return props.workspace.projection.value ? summarizeRulePlain(rule, props.workspace.projection.value, plan.value?.document) : rule.name;
}

/** 回包未知时重放原命令；同名新版本必须以用户刚刚看到的版本为基础。 */
async function save() {
  if (!props.canEdit || external.value || pending.value || !loaded.value || !name.value.trim()) return;
  const session = generation;
  const baseVersion = currentVersion.value;
  const label = name.value.trim();
  if (!retry || retry.name !== label || retry.baseVersion !== baseVersion || retry.ruleSet !== rules.value) {
    retry = {commandId:createUuid(), name:label, baseVersion, ruleSet:rules.value};
  }
  pending.value = true;
  error.value = '';
  try {
    const saved = await props.workspace.presetLibrary().save(retry);
    if (session !== generation) return;
    versions.value = [saved, ...versions.value];
    retry = undefined;
    mode.value = 'library';
    props.workspace.message.value = '已保存预设「' + saved.name + '」v' + saved.version;
  } catch (err) {
    if (session !== generation) return;
    if (err instanceof VenueHttpError && err.status === 409) {
      retry = undefined;
      await refresh();
    }
    if (session === generation) error.value = err instanceof Error ? err.message : '预设保存失败';
  } finally {
    if (session === generation) pending.value = false;
  }
}

function apply() {
  if (!props.canEdit || !candidate.value || !changes.value.length || missing.value.length) return;
  const next = candidate.value;
  open.value = false;
  props.workspace.updateRuleSetV1(next);
  props.workspace.message.value = '已套用「' + title.value + '」，请试排并核对座次。';
}
</script>

<template>
  <div class="presets">
    <button v-for="preset in RULE_SCENARIO_PRESETS" :key="preset.id" class="pill" type="button"
      :title="preset.description" :disabled="!canEdit" @click="review(preset.label, preset.build(departments,
        plan?.document.features.filter(f => f.kind === 'ZONE').map(f => f.featureId) ?? []))">{{ preset.label }}</button>
    <ElButton class="personal-btn" size="small" @click="showLibrary()">我的规则预设</ElButton>
    <ElButton class="personal-btn" size="small" aria-label="直接打开我的活动模板" @click="showLibrary('combination')">我的活动模板</ElButton>
  </div>
  <ElDialog v-model="open" :title="mode === 'combination' ? '我的活动模板' : mode === 'mapping' ? '映射到当前活动' : mode === 'review' ? '核对规则差异' : mode === 'save' ? '保存规则预设' : '我的规则预设'"
    :show-close="!creatingEvent" :close-on-press-escape="!creatingEvent"
    :top="mode === 'combination' ? '4vh' : undefined" :width="comparingImpact ? 'min(780px, 92vw)' : 'min(600px, 92vw)'" append-to-body :close-on-click-modal="false">
    <div v-if="error" role="alert">{{ error }}</div>
    <template v-if="mode === 'library'">
      <label for="preset-source-event">预设来源活动</label>
      <ElSelect id="preset-source-event" v-model="sourceEvent" aria-label="预设来源活动" @change="refresh">
        <ElOption v-for="event in events" :key="event.eventId" :value="event.eventId" :label="event.name"/>
      </ElSelect>
      <p v-if="pending">正在读取个人预设…</p>
      <p v-else-if="loaded && !versions.length">所选活动还没有个人预设。</p>
      <ElButton v-if="!pending && !loaded" @click="refresh">重新读取</ElButton>
      <div v-for="item in versions" :key="JSON.stringify([item.name,item.version])" class="version">
        <span><strong>{{ item.name }} · v{{ item.version }}</strong><br>来源：{{ item.sourcePlanName }} · {{ item.ruleSet.rules.length }} 条规则</span>
        <ElButton size="small" @click="openVersion(item)">{{ external ? '映射到当前活动' : '查看差异' }}</ElButton>
      </div>
    </template>
    <template v-else-if="mode === 'combination' && !loaded">
      <p v-if="pending" role="status">正在读取规则来源…</p>
      <ElButton v-else @click="refresh">重新读取</ElButton>
    </template>
    <EventTemplateLibrary @impact="comparingImpact = $event" @previewing="previewing = $event" @creating="creatingEvent = $event" v-else-if="open && mode === 'combination'" :library="workspace.presetLibrary()" :presets="versions" :can-edit="canEdit"/>
    <template v-else-if="mode === 'save'">
      <label for="personal-preset-name">预设名称</label>
      <ElInput id="personal-preset-name" v-model="name" maxlength="80" :disabled="pending"/>
      <p>来源：{{ plan?.name }} · {{ rules.rules.length }} 条规则</p>
      <p v-if="currentVersion">同名预设当前为 v{{ currentVersion }}。可保存新版本，或修改名称另存。</p>
      <ElButton v-if="!loaded && !pending" @click="refresh">重新读取</ElButton>
    </template>
    <template v-else-if="mode === 'mapping' && selectedVersion && plan">
      <strong>{{ title }}</strong><p>目标方案：{{ plan.name }}</p>
      <CrossEventPresetMapping :source="selectedVersion.ruleSet" :target="plan" :validate="workspace.presetLibrary().validate"
        @review="next => review(title,next)"/>
    </template>
    <template v-else>
      <strong>{{ title }}</strong>
      <p>当前 {{ rules.rules.length }} 条，套用后 {{ candidate?.rules.length }} 条。本次仅替换规则。</p>
      <p v-if="!changes.length">配置与顺序均相同。</p>
      <ol><li v-for="change in changes" :key="(change.after ?? change.before)?.id">
        {{ change.label }} · <template v-if="change.before && change.after && change.before.name !== change.after.name">{{ change.before.name }} → </template>{{ (change.after ?? change.before)?.name }}
        <details><summary>核对参数</summary>
          <div v-for="(rule, label) in {原规则:change.before, 新规则:change.after}" :key="label">
            <template v-if="rule"><strong>{{ label }}</strong> · {{ summary(rule) }}<br>
              {{ rule.enabled ? '已启用' : '已暂停' }} · {{ rule.strength === 'HARD' ? '必须满足' : '尽量满足' }} · 优先层 {{ rule.priorityTier }} · 权重 {{ rule.weight }}
              <details class="raw-json-details"><summary>查看原始 JSON 配置</summary><pre>{{ JSON.stringify(rule, null, 2) }}</pre></details></template>
          </div>
        </details>
      </li></ol>
      <details v-if="references.length" :open="!!missing.length"><summary>引用检查（{{ missing.length }} 项待重新选择）</summary>
        <div v-for="item in references" :key="JSON.stringify([item.rule.id,item.slot.label,item.slot.id])">
          {{ item.rule.name }} · {{ item.slot.label }} · {{ item.target?.name ?? ('已失效：' + (item.slot.id.replace(/^custom:/, ''))) }}
          <ElSelect v-if="!item.target" :aria-label="'重新选择' + item.slot.label" placeholder="请选择替代项" filterable
            @change="(id:string) => replaceReference(item.rule.id, item.slot.replace(id))">
            <ElOption v-for="choice in item.slot.choices" :key="choice.id" :value="choice.id" :label="choice.name"/>
          </ElSelect>
        </div>
      </details>
    </template>
    <template v-if="!previewing" #footer>
      <ElButton :disabled="creatingEvent" @click="open = false">{{ mode === 'library' || mode === 'combination' ? '关闭' : '取消' }}</ElButton>
      <ElButton v-if="mode === 'library' && !external && loaded" @click="mode = 'combination'">我的活动模板</ElButton>
      <ElButton v-if="mode === 'library'" type="primary" :disabled="external || !canEdit || !loaded" @click="mode = 'save'">保存当前规则为预设</ElButton>
      <ElButton v-else-if="mode === 'save'" type="primary" :disabled="!loaded || pending || !name.trim() || !canEdit" @click="save">
        保存为 v{{ currentVersion + 1 }}</ElButton>
      <ElButton v-else-if="mode === 'review'" type="primary" :disabled="!canEdit || !changes.length || !!missing.length" @click="apply">确认套用</ElButton>
    </template>
  </ElDialog>
</template>
<style scoped>
.presets { display:flex; flex-wrap:wrap; gap:5px; align-items:center; }
.personal-btn { border-style:dashed; background:#f8fafc; height:24px; min-height:24px; padding:0 10px; font-size:12px; }
.raw-json-details { margin-top:4px; font-size:11px; color:#64748b; }
.raw-json-details summary { cursor:pointer; }
.pill {
  display: inline-flex;
  align-items: center;
  height: 24px;
  min-height: 24px;
  border: 1px solid var(--el-border-color);
  border-radius: 999px;
  padding: 0 10px;
  font-size: 12px;
  line-height: 1;
  background: white;
  cursor: pointer;
}
@media (max-height:800px) {
  .presets .pill, .presets .el-button { min-height:24px; height:24px; font-size:12px; margin:0; }
}
.version { display:flex; justify-content:space-between; align-items:center; padding:8px 0; border-bottom:1px solid var(--el-border-color-light); }
pre { white-space:pre-wrap; overflow-wrap:anywhere; }
</style>
