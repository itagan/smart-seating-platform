<script setup lang="ts">
import {featureVisible,type VenueLayers} from './venue-layers';
import { computed, nextTick, reactive, ref, watch } from "vue";
import type { RoomState, SpaceFeature, SpaceFeatureKind, SpaceCheckIssue } from "./room-core";
import {
  featureBounds,
  spaceFeatureKinds,
  spaceReportStale,
  type SpaceFeatureCommand,
} from "./space-features";

import { presentSpaceIssue } from "./venue-presentation";
import { ElSelect, ElOption } from './ep';
import {spaceIssueKey} from "./venue-space-review";

const props = defineProps<{
  state: RoomState;
  layers:VenueLayers;
  busy: boolean;
  canEdit: boolean;
  locatedIssueKey?: string;
}>();
const emit = defineEmits<{
  preview: [SpaceFeatureCommand];
  reveal: [string];
  run: [];
  undo: [];
  dirty: [boolean];
  locate: [{objectIds:string[];featureIds:string[];x?:number;z?:number;checkId?:SpaceCheckIssue['checkId'];title?:string}];
}>();
const draft = reactive({
  kind: "ZONE" as SpaceFeatureKind,
  name: "A分区",
  x: 4 as number | '',
  z: 4 as number | '',
  width: 5 as number | '',
  depth: 4 as number | '',
  source: "USER_UNVERIFIED" as SpaceFeature["source"],
  minimumWidth: 1.8 as number | '',
  thresholdSource: "场务书面要求（待核验）",
});
const baseline = ref(JSON.stringify(draft));
const guidedInput = ref(false);
const geometryReady = computed(() =>
  [draft.x, draft.z, draft.width, draft.depth].every(Number.isFinite) &&
  (draft.kind !== 'CHANNEL' || Number.isFinite(draft.minimumWidth) && !!draft.thresholdSource.trim()));
function restoreInputs() {
  Object.assign(draft, JSON.parse(baseline.value));
  guidedInput.value = false;
}
const contextHeading = ref<HTMLHeadingElement>();
function focusContext() {
  contextHeading.value?.focus({preventScroll:true});
  contextHeading.value?.scrollIntoView({block:'nearest'});
}
const reportHeading = ref<HTMLHeadingElement>();
function focusReport() {
  reportHeading.value?.focus({preventScroll:true});
  reportHeading.value?.scrollIntoView({block:'start'});
}
defineExpose({ focusContext, focusReport });
const reportCounts = computed(() => {
  const issues=props.state.spaceReport?.issues || [];
  return {fail:issues.filter(i=>i.status==='FAIL').length,unknown:issues.filter(i=>i.status==='UNKNOWN').length,pass:issues.filter(i=>i.status==='PASS').length};
});
const reportState = computed(() => !props.state.spaceReport ? 'not-run' : spaceReportStale(props.state) ? 'stale' : reportCounts.value.fail ? 'current-fail' : reportCounts.value.unknown ? 'current-unknown' : 'current-clear');
const nextIssue = computed(() => {
  const issues=props.state.spaceReport?.issues || [];
  return ['FAIL','UNKNOWN'].flatMap(status=>issues.filter(i=>i.status===status && (i.objectIds.length || i.featureIds.length)))[0];
});
const missingInputs = computed(() => {
  const state = props.state;
  if (!state.spaceReport || spaceReportStale(state)) return [];
  const unknown = new Set(state.spaceReport.issues.filter(item => item.status === 'UNKNOWN').map(item => item.checkId));
  const has = (kind: SpaceFeatureKind) => state.features?.some(feature => feature.kind === kind);
  const items: {kind: SpaceFeatureKind; label: string}[] = [];
  if (unknown.has('SP02') && !has('COLUMN') && !has('NO_PLACEMENT')) items.push({kind:'COLUMN',label:'录入柱体或禁放区'});
  if (unknown.has('SP03') && !has('CHANNEL')) items.push({kind:'CHANNEL',label:'录入主通道'});
  if (unknown.has('SP04') && !has('ENTRANCE')) items.push({kind:'ENTRANCE',label:'录入入口'});
  if (unknown.has('SP04') && !has('ZONE')) items.push({kind:'ZONE',label:'录入目标分区'});
  return items;
});
const selectedHidden=computed(()=>!!selected.value&&!featureVisible(selected.value,props.layers));
const dirty = computed(() => JSON.stringify(draft) !== baseline.value);
watch(dirty, value => emit('dirty',value));
function selectFeature(id: string) {
  if (props.busy || dirty.value) return;
  selectedId.value = id;
}
const selectedId = defineModel<string | undefined>("selected", { default: undefined });
const selected = computed(() =>
  (props.state.features || []).find((f) => f.featureId === selectedId.value),
);
watch(
  () => props.state.features,
  (features) => {
    if (selectedId.value && !features?.some((f) => f.featureId === selectedId.value))
      selectedId.value = features?.[0]?.featureId;
  },
  { immediate: true },
);
watch(selected, (feature) => {
  if (!feature) return;
  Object.assign(draft, {
    kind: feature.kind,
    name: feature.name,
    x: feature.x,
    z: feature.z,
    width: feature.width,
    depth: feature.depth,
    source: feature.source,
    minimumWidth: feature.minimumWidth ?? 1.8,
    thresholdSource: feature.thresholdSource || "场务书面要求（待核验）",
  });
  baseline.value = JSON.stringify(draft);
  guidedInput.value = false;
}, { immediate: true });
function command(type: "create" | "update"): SpaceFeatureCommand {
  const feature: SpaceFeature = {
    featureId: type === "create" ? crypto.randomUUID() : selected.value!.featureId,
    kind: draft.kind,
    name: draft.name,
    x: Number(draft.x),
    z: Number(draft.z),
    width: Number(draft.width),
    depth: Number(draft.depth),
    source: draft.source,
    ...(draft.kind === "CHANNEL"
      ? {
          minimumWidth: Number(draft.minimumWidth),
          thresholdSource: draft.thresholdSource,
        }
      : {}),
  };
  return {
    type: type === "create" ? "CreateSpaceFeature" : "UpdateSpaceFeature",
    baseRevision: props.state.revision,
    feature,
  };
}
function preview(type: "create" | "update") {
  if (type === "create" || selected.value) emit("preview", command(type));
}
function remove() {
  if (!selected.value) return;
  emit("preview", {
    type: "DeleteSpaceFeature",
    baseRevision: props.state.revision,
    featureId: selected.value.featureId,
  });
}
function membership(f: SpaceFeature) {
  if (f.kind !== "ZONE") return null;
  const b = featureBounds(f),
    objects = props.state.objects.filter((o) => {
      const x = (o.minX + o.maxX) / 2,
        z = (o.minZ + o.maxZ) / 2;
      return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
    });
  return {
    objects: objects.length,
    seats: objects.reduce((n, o) => n + (o.entity?.seats.length || 0), 0),
  };
}
async function startMissingInput(kind: SpaceFeatureKind) {
  if (props.busy || dirty.value || !props.canEdit) return;
  guidedInput.value = true;
  draft.kind = kind;
  draft.name = spaceFeatureKinds.find(k => k.kind === kind)?.label || '空间要素';
  draft.source = 'USER_UNVERIFIED';
  draft.x = draft.z = draft.width = draft.depth = '';
  if (kind === 'CHANNEL') {
    draft.minimumWidth = '';
    draft.thresholdSource = '';
  }
  await nextTick();
  const input = contextHeading.value?.parentElement?.querySelector<HTMLInputElement>('input[aria-label="空间要素名称"]');
  input?.focus();
}
// 切换类型仅在名称为空或仍是默认名时跟随默认名，不覆盖用户已输入的名称。
function syncFeatureName() {
  const next = spaceFeatureKinds.find(k => k.kind === draft.kind)?.label || '空间要素';
  const current = draft.name.trim();
  const defaults = new Set(spaceFeatureKinds.map(k => k.label).concat(['空间要素']));
  if (!current || defaults.has(current)) draft.name = next;
}
</script>
<template>
  <aside id="space-features" class="space-panel" aria-label="空间要素与基础检查">
    <h3 ref="contextHeading" tabindex="-1">空间要素 · {{ (state.features || []).length }}</h3>
    <p>平层矩形表达；ID稳定，移动/改名不改变席位身份。检查只覆盖下方列出的SP01—04子集。</p>
    <p v-if="selectedHidden" class="subtle">所选要素已隐藏，先显示后编辑。<button class="full" :disabled="busy" @click="emit('reveal',selectedId!)">显示所选要素分类并定位</button></p>
    <fieldset :disabled="busy || !canEdit || !state.room || (selectedHidden && !guidedInput)">
      <div class="feature-grid">
        <label>类型<ElSelect aria-label="空间要素类型" v-model="draft.kind" @change="syncFeatureName">
          <ElOption v-for="k in spaceFeatureKinds" :key="k.kind" :value="k.kind" :label="k.label" />
        </ElSelect></label>
        <label>名称<input aria-label="空间要素名称" v-model="draft.name" maxlength="40" /></label>
        <label>中心X（米）<input aria-label="要素中心X" type="number" step=".1" v-model.number="draft.x" /></label>
        <label>中心Z（米）<input aria-label="要素中心Z" type="number" step=".1" v-model.number="draft.z" /></label>
        <label>宽X（米）<input aria-label="要素宽X" type="number" min=".2" step=".1" v-model.number="draft.width" /></label>
        <label>深Z（米）<input aria-label="要素深Z" type="number" min=".2" step=".1" v-model.number="draft.depth" /></label>
      </div>
      <label>来源<ElSelect aria-label="空间要素来源" v-model="draft.source">
        <ElOption value="USER_UNVERIFIED" label="用户录入 · 待核验" />
        <ElOption value="SYNTHETIC" label="工程合成 · 非实测" />
      </ElSelect></label>
      <template v-if="draft.kind === 'CHANNEL'">
        <label>最小净宽阈值（米）<input aria-label="通道最小净宽" type="number" min=".2" step=".05" v-model.number="draft.minimumWidth" /></label>
        <label>阈值来源<input aria-label="通道阈值来源" v-model="draft.thresholdSource" maxlength="120" /></label>
        <p class="subtle">阈值须来自场务/产品确认；本原型只检查矩形区域无对象占用和短边达到录入值。</p>
      </template>
      <button class="primary full" :disabled="guidedInput && !geometryReady" @click="preview('create')">预览新增要素</button>
      <button class="full" :disabled="!selected || guidedInput" @click="preview('update')">预览修改所选要素</button>
      <button class="full danger" :disabled="!selected || guidedInput" @click="remove">预览删除所选要素</button>
    </fieldset>
    <p v-if="guidedInput" class="subtle">补齐现场位置、尺寸和来源后再预览新增。</p>
    <p v-if="dirty" role="status">要素输入未预览；切换页签保留输入。请预览或还原后切换要素。</p>
    <button v-if="dirty && !busy" class="full" @click="restoreInputs">还原要素输入</button>
    <h3>要素列表</h3>
    <div class="feature-list" role="listbox" aria-label="空间要素选择">
      <button
        v-for="f in state.features || []"
        :key="f.featureId"
        type="button"
        role="option"
        :aria-selected="selectedId === f.featureId"
        :class="{ active: selectedId === f.featureId }"
        :disabled="busy || dirty" @click="selectFeature(f.featureId)"
      >
        <strong>{{ f.name }}<span v-if="!featureVisible(f,layers)"> · 已隐藏</span></strong>
        <small>{{ spaceFeatureKinds.find(k => k.kind === f.kind)?.label }} · {{ f.width }}×{{ f.depth }}m · {{ f.featureId.slice(0, 6) }}<template v-if="f.kind === 'ZONE'"><br>对象 {{ membership(f)!.objects }} / 席位 {{ membership(f)!.seats }}</template></small>
      </button>
    </div>
    <p v-if="!(state.features || []).length">尚无空间要素。先配置分区/入口，再按需加入柱体、禁放区或主通道。</p>
    <h3 ref="reportHeading" tabindex="-1">基础空间检查</h3>
    <div class="report-overview" :data-report-state="reportState" aria-label="检查摘要" aria-live="polite">
      <strong>{{ !state.spaceReport ? '尚未检查' : spaceReportStale(state) ? '上次检查已过期' : reportCounts.fail ? '当前有问题待处理' : '本次受限检查完成' }}</strong>
      <template v-if="state.spaceReport">
        <span>问题 {{ reportCounts.fail }} · 未知 {{ reportCounts.unknown }} · 受限通过 {{ reportCounts.pass }}</span>
        <p>{{ spaceReportStale(state) ? '布局已变化，请重新检查；下方只保留上次结果。' : reportCounts.fail ? '先定位问题、调整属性，再返回此处重新检查。' : '未知项仍需补充来源或场务核验；本报告不代表全场安全合格。' }}</p>
        <button v-if="nextIssue" :disabled="busy" @click="emit('locate',nextIssue)">{{ spaceReportStale(state) ? '定位上次问题' : nextIssue.status === 'FAIL' ? '定位首个问题' : '查看首个待核验项' }}</button>
      </template>
      <p v-else>配置通道、入口等输入后执行检查；生成成功不代表已核验。</p>
    </div>
    <button class="full" :disabled="busy || !state.room" @click="emit('run')">执行 / 重新检查</button>
    <div v-if="missingInputs.length" class="missing-inputs">
      <p>可补录现场输入后重检。没有该要素时无需虚构数据。</p>
      <button v-for="item in missingInputs" :key="item.kind" type="button" :disabled="busy || dirty || !canEdit" @click="startMissingInput(item.kind)">{{ item.label }}</button>
    </div>
    <template v-if="state.spaceReport">
      <p :class="spaceReportStale(state) ? 'subtle stale' : 'subtle'">
        检查基于修订 {{ state.spaceReport.baseRevision }}；当前修订 {{ state.revision }}。
        {{ spaceReportStale(state) ? "结果已过期，只保留记录，不授权当前布局。" : "报告与当前几何修订一致。" }}
      </p>
      <p>{{ state.spaceReport.sourceStatus }} · 网格 {{ state.spaceReport.gridResolutionMeters }}米 · {{ state.spaceReport.checkVersion }}</p>
      <article v-for="item in state.spaceReport.issues" :key="`${item.checkId}-${item.title}`" class="check-result" :class="[item.status.toLowerCase(), {'report-stale':spaceReportStale(state)}]" :data-check-id="item.checkId" :data-check-status="item.status" :data-located="locatedIssueKey===spaceIssueKey(item)" :aria-label="`${item.checkId} ${presentSpaceIssue(state,item).status}${locatedIssueKey===spaceIssueKey(item)?'，已定位':''}`">
        <header><strong>{{ item.title }}</strong><span>{{ spaceReportStale(state) ? '上次结果 · 已过期' : presentSpaceIssue(state,item).status }}<template v-if="locatedIssueKey===spaceIssueKey(item)"> · 已定位</template></span></header>
        <p class="issue-targets">涉及：{{ presentSpaceIssue(state,item).targets.join('、') }}</p>
        <p>原因：{{ item.detail }}</p>
        <small v-if="item.measured || item.expected">实测 {{ item.measured || '—' }} / 期望 {{ item.expected || '—' }}</small>
        <details><summary>输入来源与完整身份</summary>
          <p>报告总体来源：{{ state.spaceReport.sourceStatus }}</p>
          <p>当前录入来源（过期时不代表上次输入）：{{ presentSpaceIssue(state,item).sources.join('；') }}</p>
          <p v-if="item.objectIds.length">对象身份：{{ item.objectIds.join('、') }}</p>
          <p v-if="item.featureIds.length">要素身份：{{ item.featureIds.join('、') }}</p>
          <p v-if="item.x !== undefined && item.z !== undefined">报告坐标 X {{ item.x.toFixed(2) }} / Z {{ item.z.toFixed(2) }}米</p>
        </details>
        <small>{{ ['SP05', 'SP06', 'SP07'].includes(item.checkId) ? '本原型不执行此项检查。' : presentSpaceIssue(state,item).next }}</small>
        <button v-if="item.objectIds.length || item.featureIds.length" :disabled="busy" @click="emit('locate',item)">{{ spaceReportStale(state) ? '定位上次问题并查看属性' : '定位并查看属性' }}</button>
      </article>
    </template>
    <p v-else class="subtle">尚未执行检查；不能因页面可见或对象生成成功显示合格。</p>
    <button class="full" :disabled="busy || !canEdit || !state.history.length" @click="emit('undo')">撤销上次场景操作</button>
  </aside>
</template>
<style scoped>
.space-panel { padding: 12px; overflow-y: auto; border-right: 1px solid #dde5ef; background: #fff; }
.space-panel h3 { margin: 14px 0 7px; font-size: 14px; }
.space-panel p { margin: 6px 0; font-size: 12px; color: #526275; }
.space-panel fieldset, .feature-grid { display: grid; gap: 7px; min-width: 0; }
.feature-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.space-panel label { min-width: 0; display: grid; gap: 3px; font-size: 11px; color: #334156; }
.space-panel input, .space-panel select { min-width: 0; width: 100%; min-height: 32px; border: 1px solid #cbd5e1; border-radius: 6px; padding: 4px 7px; font-size: 12px; }
.space-panel button { min-height: 32px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; font-size: 12px; }
.space-panel .primary { background: var(--blue); border-color: var(--blue); color: #fff; }
.space-panel .danger { color: #a4162a; border-color: #d69aa5; }
.space-panel .full { width: 100%; margin-top: 6px; }
.feature-list { display: grid; gap: 6px; }
.feature-list button { display: grid; text-align: left; padding: 7px; }
.feature-list button.active { border-color: var(--blue); box-shadow: inset 0 0 0 1px var(--blue); }
.feature-list small { color: #526275; }
.report-overview { display:grid; gap:5px; padding:9px; background:#f1f6ff; border:1px solid #d7e4f7; border-radius:6px; font-size:12px; }
.report-overview span { color:#526275; }
.missing-inputs { display:flex; gap:4px; flex-wrap:wrap; }
.missing-inputs p { flex-basis:100%; }
.missing-inputs button { font-size:11px; }
.check-result { display: grid; gap: 3px; margin: 7px 0; padding: 7px; border: 1px solid #cbd5e1; border-radius: 6px; background: #f6f8fb; font-size: 11px; }
.check-result.pass { border-color: #9ecdb9; }
.check-result.fail { border-color: #e2a4ab; background: #fff2f3; }
.check-result.unknown { border-color: #dfc38a; background: #fffaeb; }
.check-result small { color: #526275; }
.stale { color: #a4162a; font-weight: 600; }

.check-result header { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
.check-result header span { flex-shrink:0; font-size:11px; }
.check-result .issue-targets { color:#17233d; font-weight:600; }
.check-result details p { overflow-wrap:anywhere; font-size:11px; }
.check-result details summary { cursor:pointer; }
.check-result.report-stale { background:#fffaeb; border-color:#dfc38a; }
</style>
