<script setup lang="ts">
import { createUuid } from '../../../shared/uuid';
import VenueObjectGlyph from '../venue/VenueObjectGlyph.vue';
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import { ElButton, ElInput, ElOption, ElSelect } from '../ep';
import type { VenueFeature } from '../venue/venue-features';
import { VenueHttpError } from '../venue/venue-draft-api';
import type { useSeatingWorkspace } from './useSeatingWorkspace';
import type { BuiltinPreview, BuiltinSettings, CreateTemplateEvent, CreatedTemplateEvent, EventTemplatePreview, PlanState, RuleSetV1 } from './seating-types';
import { crossEventFields, mapCrossEventRules, unmappedPresetFields } from './cross-event-rule-mapping';
import { describeConditions } from './person-fields';
import { inspectPreview, previewRoster, previewZone } from './event-template-preview';

/**
 * 两种来源共用名单、分区、预检与创建回执。只有内置场景允许返回调参，
 * 保留文本输入，原场馆对应的分区与校验结果不得带到新桌席上。
 */
type Draft = { name:string; roster:string; columns:string };
const props = defineProps<{preview: EventTemplatePreview | BuiltinPreview; builtin?:BuiltinSettings; draft?:Draft; source: RuleSetV1; canEdit:boolean;
  library:ReturnType<ReturnType<typeof useSeatingWorkspace>['templateSource' | 'firstEvent']>}>();
const emit = defineEmits<{cancel:[draft:Draft]; creating:[value:boolean]}>();
const eventName = ref(props.draft?.name ?? '');
const submitting = ref(false);
const failure = ref('');
const pending = shallowRef<CreateTemplateEvent>();
const created = shallowRef<CreatedTemplateEvent>();
const tables = computed(() => props.preview.document.entities.filter(entity => entity.anchors.length));
const seatCount = computed(() => tables.value.reduce((sum, table) => sum + table.anchors.length, 0));
const rosterText = ref(props.draft?.roster ?? '');
const columnNames = ref(props.draft?.columns ?? '');
const rosterInput = ref<InstanceType<typeof ElInput>>();
const columnPanel = ref<HTMLDetailsElement>();
const zonePanel = ref<HTMLDetailsElement>();
const zoneInput = ref<InstanceType<typeof ElInput>>();
const columnInput = ref<InstanceType<typeof ElInput>>();
const identities = new Map<string,string>();
const roster = computed(() => previewRoster(rosterText.value, identities, columnNames.value));
const zones = ref<VenueFeature[]>([]);
const zoneName = ref('');
const editingZone = ref('');
const endpoints = new Map<string, readonly [string,string]>();
const first = ref('');
const last = ref('');
const zoneDraft = computed(() => {
  const a = tables.value.find(t => t.entityId === first.value);
  const b = tables.value.find(t => t.entityId === last.value);
  return a && b && zoneName.value.trim() ? previewZone('',zoneName.value.trim(),a,b) : null;
});
const zoneTables = computed(() => {
  const z = zoneDraft.value;
  return z ? tables.value.filter(t => Math.abs(t.x-z.x) <= z.width/2 && Math.abs(t.z-z.z) <= z.depth/2) : [];
});
const target = computed<PlanState>(() => ({
  planId:props.preview.document.sceneId, name:props.preview.template.name, draftId:props.preview.document.sceneId,
  draftRevision:0, planRevision:0, updatedAt:'', activeReleaseId:null, people:roster.value.people, assignments:[], seatStates:[],
  document:{...props.preview.document, features:[...props.preview.document.features,...zones.value]},
}));
/** 同名人员需要展示本场编号，选择值始终是候选 personId。 */
const personLabels = computed(() => {
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const person of roster.value.people) {
    if (names.has(person.name)) duplicates.add(person.name);
    names.add(person.name);
  }
  return new Map(roster.value.people.filter(person => duplicates.has(person.name))
    .map(person => [person.personId, person.name + ' · ' + person.externalId]));
});
const duplicateZone = computed(() => target.value.document.features.some(feature =>
  feature.kind === 'ZONE' && feature.featureId !== editingZone.value && feature.name === zoneName.value.trim()));
const unsupported = computed(() => unmappedPresetFields(props.source));
const fields = computed(() => crossEventFields(props.source,target.value));
/** 只采用同一候选返回的具体目标身份。人员、条件以及失效的桌席均留空。 */
const values = ref<Record<string,string>>({});
const references = 'references' in props.preview ? props.preview.references : [];
for (const slot of references) {
  if (slot.targetId) values.value[JSON.stringify([slot.ruleId,...slot.path.slice(1).split('/').map(p => /^\d+$/.test(p) ? Number(p) : p)])] = slot.targetId;
}
const mapped = computed(() => mapCrossEventRules(props.source,fields.value,values.value));
const zonePending = computed(() => !!(zoneName.value || first.value || last.value));
const missingFields = computed(() => fields.value.filter(field => {
  const value = values.value[field.key];
  return !value?.trim() || (field.choices && !field.choices.some(choice => choice.id === value));
}));
const ready = computed(() => !zonePending.value && !!mapped.value && !unsupported.value.length && !!roster.value.people.length && !roster.value.errors.length);
const checked = ref<ReturnType<typeof inspectPreview>>();
watch([mapped,target,zonePending], () => { checked.value = undefined; }, {flush:'sync'});

function addZone() {
  if (!zoneDraft.value || duplicateZone.value) return;
  const featureId = editingZone.value || createUuid();
  const zone = {...zoneDraft.value, featureId};
  zones.value = editingZone.value ? zones.value.map(old => old.featureId === featureId ? zone : old) : [...zones.value,zone];
  endpoints.set(featureId, [first.value,last.value]);
  clearZoneForm();
}
function clearZoneForm() {
  editingZone.value = zoneName.value = first.value = last.value = '';
}
function editZone(zone: VenueFeature) {
  editingZone.value = zone.featureId;
  zoneName.value = zone.name;
  [first.value, last.value] = endpoints.get(zone.featureId)!;
}
const resultsPanel = ref<HTMLElement>();
/** 检查入口固定在滚动区外，完成后把键盘焦点带到结果，并允许回到受影响规则。 */
async function check() {
  if (!ready.value || !mapped.value) return;
  checked.value = inspectPreview(target.value,mapped.value);
  await nextTick();
  resultsPanel.value?.focus();
}

/** 在短屏上直接返回首个需要处理的输入，避免主按钮禁用时只能逐页查找。 */
function focusRosterError() {
  if (!roster.value.columnError) return rosterInput.value?.focus();
  if (columnPanel.value) columnPanel.value.open = true;
  columnInput.value?.focus();
}

function fillSampleRoster() {
  rosterText.value = [
    'E001\t林明\t总经办\t总经理\tVIP\tCONFIRMED',
    'E002\t苏晴\t总经办\t副总经理\tVIP\tCONFIRMED',
    'E003\t陈默\t研发中心\t技术总监\tVIP\tCONFIRMED',
    'E004\t周洁\t研发中心\t高级工程师\t普通\tCONFIRMED',
    'E005\t张伟\t产品设计部\t产品总监\t普通\tCONFIRMED',
    'E006\t王芳\t产品设计部\tUI设计师\t普通\tCONFIRMED',
    'E007\t赵磊\t市场商务部\t商务总监\t普通\tCONFIRMED',
    'E008\t李娜\t运营支持部\t行政主管\t普通\tCONFIRMED',
  ].join('\n');
}
const needsZone = computed(() => missingFields.value[0]?.path.includes('allowedZoneIds') && !zones.value.length);
function focusMissing() {
  if (needsZone.value) {
    if (zonePanel.value) zonePanel.value.open = true;
    zoneInput.value?.focus();
    return;
  }
  const field = missingFields.value[0];
  if (field) document.getElementById('preview-' + field.key)?.focus();
}

function repair(ruleId: string) {
  const matches = fields.value.filter(field => props.source.rules[field.ruleIndex].id === ruleId);
  const field = matches.find(item => item.path.at(-1) === 'seatId')
    ?? matches.find(item => item.path.includes('allowedZoneIds'))
    ?? matches[0];
  if (field) document.getElementById('preview-' + field.key)?.focus();
}

/**
 * 核对通过后冻结整套输入。超时或网关错误仅重放原命令，已取得回执时只重试跳转。
 * 服务明确拒绝时释放输入，保留名单和分区供原地修复。
 */
async function createEvent() {
  if (submitting.value || !props.canEdit) return;
  if (!pending.value) {
    if (!checked.value || checked.value.issues.some(issue => issue.severity === 'ERROR')
        || !mapped.value || !ready.value || !eventName.value.trim()) return;
    const {name, version} = props.preview.template;
    pending.value = {
      commandId:createUuid(), eventName:eventName.value.trim(), selection:{name,version},
      previewId:props.preview.previewId, sceneId:props.preview.document.sceneId,
      people:roster.value.people, zones:[...zones.value], ruleSet:mapped.value,
    };
  }
  submitting.value = true;
  emit('creating',true);
  failure.value = '';
  try {
    if (!created.value) {
      if (props.builtin) created.value = await props.library.createBuiltin(props.builtin,pending.value);
      else if ('createCombination' in props.library) created.value = await props.library.createCombination(pending.value);
      else throw new Error('首场仅支持内置场景');
    }
    await props.library.enterCreatedEvent?.(created.value);
  } catch (cause) {
    if (!created.value && cause instanceof VenueHttpError && [400,403,404,409,422].includes(cause.status)) {
      pending.value = undefined;
    }
    failure.value = created.value ? '活动已创建，请重试进入。'
      : pending.value ? '创建结果待确认，请用原请求重试。'
      : cause instanceof Error ? cause.message : '请核对配置后重试';
  } finally {
    submitting.value = false;
    emit('creating',false);
  }
}
</script>

<template>
  <h3 tabindex="-1" id="event-preview-heading">{{ preview.template.name }} · v{{ preview.template.version }}</h3>
  <p v-if="builtin">预估房间 {{ builtin.width }} × {{ builtin.depth }} 米 · 未测绘 · <template v-if="builtin.version === 2">{{ builtin.scenario === 'BANQUET' ? '中央留过道' : '按排居中' }} · </template>{{ source.rules.map(rule => rule.name).join('、') || '不预设排座偏好' }}</p>
  <p v-else-if="'roomName' in preview.template">场馆 {{ preview.template.roomName }} v{{ preview.template.roomVersion }} · 规则 {{ preview.template.presetName }} v{{ preview.template.presetVersion }}</p>
  <p>{{ tables.length }} 个桌组 · {{ seatCount }} 席 · 本场名单 {{ roster.people.length }} 人</p>
  <div class="content" :inert="!!pending">
    <label v-if="canEdit">新活动名称<ElInput v-model="eventName" maxlength="120" aria-label="新活动名称"/></label>
    <details :open="!!builtin">
      <summary>查看候选会场</summary>
      <svg :viewBox="'0 0 ' + target.document.room.width + ' ' + target.document.room.depth" role="img" aria-label="候选桌台与分区俯视图">
        <rect v-if="builtin" class="room-boundary" :width="target.document.room.width" :height="target.document.room.depth"/>
        <rect v-for="zone in [...zones, ...(zoneDraft ? [zoneDraft] : [])]" :key="zone.featureId" class="zone"
          :x="zone.x-zone.width/2" :y="zone.z-zone.depth/2" :width="zone.width" :height="zone.depth"/>
        <VenueObjectGlyph v-for="object in target.document.entities"  :key="object.entityId"
          :kind="object.kind" :width="object.width" :depth="object.depth" :x="object.x" :z="object.z" :rotation-y="object.rotationY"
          :slots="object.anchors" :hide-seats="seatCount > 500"/>

      </svg>
    </details>
    <label>
      <span class="roster-label-row">
        <span>本场名单</span>
        <ElButton v-if="!rosterText.trim()" plain size="small" @click="fillSampleRoster">填入示例名单</ElButton>
      </span>
      <ElInput ref="rosterInput" v-model="rosterText" aria-label="本场名单" type="textarea" :rows="3" placeholder="从表格粘贴，每行一人，列用制表符分隔"/>
    </label>
    <small v-if="builtin">返回调整参数会保留名称和名单，分区需要按新布局重画。</small>
    <small>依次为编号、姓名、部门、职务、嘉宾等级、状态。前两列必填。</small>
    <details ref="columnPanel" :open="!!columnNames || !!roster.errors.length || undefined">
      <summary>自定义人员字段（可选）</summary>
      <label>第 7 列起的列名
        <ElInput ref="columnInput" v-model="columnNames" aria-label="自定义列名" placeholder="例如 代表团，参会方式"/>
      </label>
      <small>用逗号分隔，最多 12 列。第 3–6 列留空也要保留制表符。仅活动成员可见，文本可用于规则，空值不命中。</small>
      <div v-if="roster.names.length" class="columns" aria-live="polite">
        <span v-for="(name,i) in roster.names" :key="name">
          第 {{ i+7 }} 列 · {{ name }} · {{ roster.people.filter(p => p.customFields?.[name]).length }}/{{ roster.people.length }} 人已填写
        </span>
      </div>
    </details>
    <p v-if="roster.errors.length" class="blocking" role="alert">{{ roster.errors.slice(0,3).join('；') }}
      <span v-if="roster.errors.length > 3">（共 {{ roster.errors.length }} 项）</span>
    </p>
    <details ref="zonePanel" v-if="builtin || references.some(slot => slot.kind === 'ZONE')" :open="!builtin">
      <summary>划定本场分区</summary>
      <ul v-if="zones.length"><li v-for="zone in zones" :key="zone.featureId">{{ zone.name }}
        <ElButton size="small" :disabled="zonePending" @click="editZone(zone)">调整范围</ElButton>
      </li></ul>
      <label>分区名<ElInput ref="zoneInput" v-model="zoneName" aria-label="分区名"/></label>
      <div class="bounds">
        <label v-for="side in ['起点桌台','终点桌台']" :key="side">{{ side }}
          <ElSelect :model-value="side === '起点桌台' ? first : last" :aria-label="side" placeholder="选择桌台" filterable
            @change="(id:string) => side === '起点桌台' ? first = id : last = id">
            <ElOption v-for="t in tables" :key="t.entityId" :value="t.entityId" :label="t.name"/>
          </ElSelect>
        </label>
      </div>
      <small v-if="zoneDraft">矩形范围含 {{ zoneTables.map(t => t.name).join('、') }}，共 {{ zoneTables.reduce((n,t) => n+t.anchors.length,0) }} 席</small>
      <p v-if="duplicateZone" role="alert">分区名称已使用，请改名或调整已有分区。</p>
      <ElButton :disabled="!zoneDraft || duplicateZone" @click="addZone">{{ editingZone ? '更新范围' : '加入候选分区' }}</ElButton>
      <ElButton v-if="zonePending" @click="clearZoneForm">放弃本次范围调整</ElButton>
    </details>
    <p v-if="unsupported.length" role="alert">来源规则含未支持字段：{{ unsupported.join('、') }}</p>
    <label v-for="field in fields" :key="field.key">{{ field.ruleName }} · {{ field.label }}
      <small v-if="field.label === '条件字段' || field.label === '条件值'">来源为「{{ field.source }}」，请重新指定本场配置</small>
      <ElSelect v-if="field.choices" v-model="values[field.key]" :id="'preview-' + field.key" :aria-label="field.ruleName + ' · ' + field.label" placeholder="选择本场对应项" filterable>
        <ElOption v-for="choice in field.choices" :key="choice.id" :label="personLabels.get(choice.id) ?? choice.name" :value="choice.id"/>
      </ElSelect>
      <ElInput v-else :id="'preview-' + field.key" v-model="values[field.key]" :aria-label="field.ruleName + ' · ' + field.label"/>
    </label>

    <section v-if="checked" ref="resultsPanel" tabindex="-1" aria-label="本地预检结果" aria-live="polite">
      <p v-if="canEdit">
        新活动：{{ eventName.trim() || '请先填写新活动名称' }}
        <ElButton v-if="!eventName.trim()" link type="primary" size="small" @click="($event.currentTarget as HTMLElement)?.closest('.content')?.querySelector<HTMLInputElement>('input[aria-label=新活动名称]')?.focus()">去填写名称</ElButton>
      </p>
      <b>本地预检 · {{ checked.issues.filter(i => i.severity === 'ERROR').length }} 项阻断</b>
      <p v-for="rule in mapped?.rules.filter(r => r.enabled !== false)" :key="rule.id">
        {{ rule.name }} · 命中 {{ checked.hits[rule.id]?.matchedPersonIds.length ?? 0 }} 人
        <small v-if="'selector' in rule && rule.selector.kind === 'MATCH'"> · {{ describeConditions(rule.selector) }}</small>
      </p>
      <p v-for="(issue,index) in checked.issues" :key="index" :class="{blocking:issue.severity === 'ERROR'}">{{ issue.message }}
        <ElButton v-if="fields.some(field => source.rules[field.ruleIndex].id === issue.ruleId)" size="small"
          :aria-label="'调整' + issue.ruleName" @click="repair(issue.ruleId)">调整规则</ElButton>
      </p>
    </section>
  </div>
  <p v-if="failure" role="alert">{{ failure }}</p>
  <div class="actions">
    <div v-if="!pending && !checked" class="next-step">
      <ElButton v-if="roster.errors.length" link type="danger" @click="focusRosterError">修正名单 · {{ roster.errors.length }} 项</ElButton>
      <ElButton v-else-if="!roster.people.length" link type="primary" @click="rosterInput?.focus()">先填写本场名单</ElButton>
      <span v-else-if="zonePending">先完成或放弃分区调整</span>
      <ElButton v-else-if="missingFields.length" link type="primary" @click="focusMissing">
        待配置 {{ missingFields.length }} 项 · 前往{{ needsZone ? '划定分区' : missingFields[0].label }}
      </ElButton>
    </div>
    <ElButton v-if="!pending" @click="emit('cancel',{name:eventName,roster:rosterText,columns:columnNames})">
      {{ builtin ? '返回调整参数' : '取消预览' }}
    </ElButton>
    <ElButton v-if="!pending && (!canEdit || !checked || checked.issues.some(issue => issue.severity === 'ERROR'))"
      type="primary" :disabled="!ready" @click="check">检查本场配置</ElButton>
    <ElButton v-else-if="canEdit" type="primary" :loading="submitting" :disabled="!eventName.trim()" @click="createEvent">
      {{ submitting ? (created ? '正在进入活动' : '正在创建活动') : created ? '进入已创建活动' : pending ? '重试原请求' : '创建活动并应用' }}
    </ElButton>
  </div>
</template>
<style scoped>
.blocking { color:var(--el-color-danger-dark-2); }
section { padding:8px; background:var(--el-fill-color-light); border-radius:6px; }
.content { display:grid; gap:8px; max-height:54vh; overflow:auto; padding:0 6px 5px 0; }
svg { display:block; width:100%; max-height:180px; background:var(--el-fill-color-light); }
svg rect {fill:var(--el-color-primary); fill-opacity:0.65}
svg rect.room-boundary { fill:white; fill-opacity:1; stroke:#94a3b8; stroke-width:2; vector-effect:non-scaling-stroke; }
svg rect.zone {fill:var(--el-color-success); fill-opacity:0.3}
h3, p { margin: 6px 0; overflow-wrap: anywhere; }
.content label:not(.el-checkbox):not(.el-radio):not(.el-switch) { display:grid; gap:4px; margin:0; min-width:0; }
.roster-label-row { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.content :deep(.el-input__inner) { min-height:0; }
.content details[open] > summary { margin-bottom:6px; }
summary { cursor:pointer; color:var(--el-color-primary-dark-2); }
.columns { display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; }
.columns span { background:var(--el-fill-color-light); border-radius:4px; padding:4px 6px; font-size:12px; overflow-wrap:anywhere; }
.next-step { margin-right:auto; align-self:center; font-size:12px; }

.bounds {display:grid; grid-template-columns:1fr 1fr; gap:8px}
.actions {display:flex; justify-content:flex-end; margin-top:12px}
small {color:var(--el-text-color-regular)}
</style>
