<script setup lang="ts">
import { conditionFields } from './person-fields';
import { computed, nextTick, shallowRef, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton, ElCheckbox, ElInput, ElInputNumber, ElOption, ElSelect, ElTag } from '../ep';
import { DEFAULT_VENUE_LAYERS } from '../venue-layers';
import VenueSceneViewport from '../venue/VenueSceneViewport.vue';
import { projectVenueView } from '../venue/venue-view-projection';
import type { ThreeSelection } from '../venue/venue-three-engine';
import RosterFieldDialog from './RosterFieldDialog.vue';
import { ruleOverlaps } from './rule-overlap';
import RuleOverlapReview from './RuleOverlapReview.vue';
import RuleDomainCapacity from './RuleDomainCapacity.vue';
import { resolveZoneEntityIds } from './rule-matching';
import RuleMatchReview from './RuleMatchReview.vue';
import RuleTrialReview from './RuleTrialReview.vue';
import { planRuleTrial, type RuleTrial, type TrialIssue } from './rule-candidate';
import { compareUnseated, type UnseatedComparison } from './rule-trial-recovery';
import RulePresetPanel from './RulePresetPanel.vue';
import SeatLookup from './SeatLookup.vue';
import SeatingCanvas2D from './SeatingCanvas2D.vue';
import { groupSeatsByTable } from './seating-projection';
import {
  countSelectorMatches,
  estimateTrialConflictDelta,
  evaluateRuleHits,
  evaluateRuleSetConflicts,
  findRuleStaleReferences,
  parseRuleSetV1Json,
  summarizeRulePlain,
} from './seating-rules';
import type {
  RuleCondition,
  RuleConditionField,
  RuleConditionOp,
  RulePersonSelector,
  RuleStrength,
  SeatingRule,
  SeatingRuleType,
} from './seating-types';
import type { useSeatingWorkspace } from './useSeatingWorkspace';

/**
 * 独立排座规则编排平台工作区：
 * 采用三栏式布局（左：规则模板库与规则清单；中：2D/3D 命中与冲突预览画布；右：规则参数编辑与冲突诊断）。
 */
const props = defineProps<{
  workspace: ReturnType<typeof useSeatingWorkspace>;
  canEdit: boolean;
  currentDraftId?: string;
  currentDraftRevision?: number;
  currentDraftName?: string;
  eventTitle?: string;
  events: readonly {eventId:string; name:string}[];
}>();

const emit = defineEmits<{
  backToSeating: [];
  goToVenue: [opts?: { openSpaces?: boolean }];
}>();

const viewMode = ref<'2d' | '3d'>('2d');
const selectedRuleId = ref<string>();
const clearUnlockedOnTrial = ref(false);
const trialPreview = shallowRef<RuleTrial | null>(null);
/**
 * 上一次完成的试排未排结果，仅用于对照。它只记录人员 ID 快照，不能确认也不写座次；
 * 切换活动或方案后必须清除，否则会把另一方案的人员显示成“已解决”。
 */
let previousUnseated: {planId:string; issues:readonly TrialIssue[]} | null = null;
const trialComparison = ref<UnseatedComparison | null>(null);
const previewTrigger = ref<InstanceType<typeof ElButton>>();
const ruleList = ref<HTMLElement>();
/** 短屏仅折叠说明，六种添加入口始终可用，不参与规则草稿或试排基线。 */
const templateHelp = ref(false);
const templateGrid = ref<HTMLElement>();
const parameterRail = ref<HTMLElement>();
const domainPanel = ref<InstanceType<typeof RuleDomainCapacity>>();
const domainIds = computed(() => new Set(ruleSet.value.rules.filter(rule => rule.type === 'RESTRICT_DOMAIN').map(rule => rule.id)));

/** 等待对应规则表单挂载，不能把旧诊断的操作转发给其他规则。 */
async function reviewDomain(id:string) {
  if (!domainIds.value.has(id)) return;
  selectedRuleId.value = id;
  await nextTick();
  if (selectedRule.value?.id === id) domainPanel.value?.review();
}
const trialDelta = ref<{ beforeConflicts: number; afterConflicts: number } | null>(null);
const conflictFilter = ref<'ALL' | 'ERROR' | 'WARN'>('ALL');
const importInputRef = ref<HTMLInputElement>();
const moreMenuRef = ref<HTMLDetailsElement>();
const fieldsOpen = ref(false);
const initialField = ref('');
/**
 * 菜单收起后内部按钮已不可见，改为返回摘要。条件编辑区的快捷入口则返回原按钮。
 */
const fieldsShortcut = ref<InstanceType<typeof ElButton>>();
let fieldsTrigger: 'menu' | 'condition' | null = null;
function showFields(source: 'menu' | 'condition') {
  const rule = selectedRule.value;
  const selector = rule && 'selector' in rule ? rule.selector : undefined;
  initialField.value = source === 'condition' && selector?.kind === 'MATCH'
    ? selector.conditions.find(item => item.field.startsWith('custom:'))?.field.slice('custom:'.length) ?? ''
    : '';
  fieldsTrigger = source;
  closeMoreMenu();
  fieldsOpen.value = true;
}
function closeFields() {
  fieldsOpen.value = false;
  /*
   * 名单重载期间规则基线暂未就绪，菜单和条件编辑区会卸载。
   * 等弹窗退出后再聚焦，按入口查找当前节点，条件不再可见时返回菜单摘要。
   */
  const trigger = fieldsTrigger;
  fieldsTrigger = null;
  if (trigger) nextTick(() => {
    if (fieldsOpen.value) return;
    const shortcut = trigger === 'condition' ? fieldsShortcut.value?.$el : undefined;
    const target = shortcut ?? moreMenuRef.value?.querySelector('summary');
    target?.focus();
  });
}
watch(() => props.workspace.activePlan.value?.planId, closeFields);

function closeMoreMenu() {
  if (moreMenuRef.value) moreMenuRef.value.open = false;
}

const activePlan = computed(() => props.workspace.activePlan.value);
const projection = computed(() => props.workspace.projection.value);
const draftOutdated = computed(() =>
  !!activePlan.value &&
  !!props.currentDraftId &&
  props.currentDraftId === activePlan.value.draftId &&
  !!props.currentDraftRevision &&
  props.currentDraftRevision > activePlan.value.draftRevision,
);
const ruleSet = computed(() => props.workspace.ruleSetV1.value);
const ruleSyncStatus = computed(() => props.workspace.ruleSyncStatus.value);
/**
 * 建场后方案与规则分别返回。规则未就绪时不展示占位建议或允许按其试排。
 * 保留编辑失败及冲突时重新保存草稿的入口。
 */
const awaitingRules = computed(() => activePlan.value && !props.workspace.ruleBaselineReady.value
  && ['loading','local-only'].includes(ruleSyncStatus.value));
const ruleRevision = computed(() => props.workspace.ruleSetRevision.value);

/** 确认期间只使用当前候选的命令身份，输入变化即撤销确认资格。 */
let candidateCommandId = '';
let candidateRuleRevision: number | undefined;
watch([activePlan, ruleSet, clearUnlockedOnTrial, () => props.currentDraftRevision, () => props.canEdit], () => {
  if (!trialPreview.value) return;
  candidateCommandId = '';
  trialPreview.value = null;
  trialDelta.value = null;
  props.workspace.message.value = '输入已变化，请重新试排。';
}, { flush: 'sync' });

watch(() => activePlan.value?.planId, () => {
  previousUnseated = null;
  trialComparison.value = null;
}, { flush: 'sync' });

function cancelTrial() {
  trialPreview.value = null;
  trialDelta.value = null;
  nextTick(() => previewTrigger.value?.$el.focus());
}

/** 按稳定规则 ID 定位，不能依赖规则顺序或把用户导入的 ID 拼成选择器。 */
/** 核对桌台只选中并定位席位，优先空席；不经过画布点击，因此不会绑定或改写规则。 */
function locateTrialTable(entityId:string) {
  const seats = projection.value?.seats.filter(seat => seat.entityId === entityId) ?? [];
  const seat = seats.find(item => item.status === 'available') ?? seats[0];
  if (seat) void locateSeat(seat.seatId);
}

function locateTrialRule(id:string) {
  locateConflict(undefined,undefined,id);
  focusRule(id);
}

/** 列表重新渲染后再按业务 ID 找回焦点，避免排序后操作落到同位置的另一条规则。 */
function focusRule(id:string) {
  nextTick(() => {
    const cards = ruleList.value?.querySelectorAll<HTMLElement>('[data-rule-id]');
    const card = Array.from(cards ?? []).find(item => item.dataset.ruleId === id);
    card?.querySelector<HTMLButtonElement>('.rule-card-name')?.focus({preventScroll:true});
    card?.scrollIntoView({block:'nearest'});
  });
}

/** 切换编辑对象时返回新表单开头。同一条规则的连续输入保留滚动位置。 */
watch(selectedRuleId, () => { parameterRail.value?.scrollTo({top:0}); });
const selectedRule = computed(() =>
  ruleSet.value.rules.find(r => r.id === selectedRuleId.value) ?? ruleSet.value.rules[0],
);

watch(
  () => ruleSet.value.rules,
  rules => {
    if (!rules.length) {
      selectedRuleId.value = undefined;
      return;
    }
    if (!selectedRuleId.value || !rules.some(r => r.id === selectedRuleId.value)) {
      selectedRuleId.value = rules[0].id;
    }
  },
  { immediate: true },
);

const columns = computed(() => conditionFields(props.workspace.peopleList.value));
const departments = computed(() => {
  const set = new Set<string>();
  for (const person of props.workspace.peopleList.value) {
    if (person.department.trim()) set.add(person.department.trim());
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'));
});

const zones = computed(() =>
  (activePlan.value?.document.features ?? []).filter(f => f.kind === 'ZONE'),
);

const tables = computed(() =>
  projection.value ? groupSeatsByTable(projection.value) : [],
);

const hitsByRule = computed(() =>
  projection.value
    ? evaluateRuleHits(projection.value, ruleSet.value, activePlan.value?.document)
    : {},
);

/**
 * 本地范围检查独立于服务端对当前座次的诊断。成功校验不能抹去未排人员的
 * 交集冲突，亦不能将本地提示计入服务端返回的诊断条数。
 */
const overlaps = computed(() => projection.value && activePlan.value && !awaitingRules.value
  ? ruleOverlaps(ruleSet.value,hitsByRule.value,activePlan.value.people,projection.value) : []);
/** 每人只归一组，按所选规则汇总受影响组的最少缺口。 */
const selectedShortfall = computed(() => overlaps.value.reduce((sum,group) =>
  group.limits.some(limit => limit.id === selectedRule.value?.id) ? sum+group.people.length-group.capacity : sum,0));

async function reviewOverlap(id:string) {
  if (domainIds.value.has(id)) return reviewDomain(id);
  if (!ruleSet.value.rules.some(rule => rule.id === id)) return;
  selectedRuleId.value = id;
  await nextTick();
  parameterRail.value?.scrollTo({top:0});
  parameterRail.value?.querySelector<HTMLElement>('[data-parameter-title]')?.focus();
}

const selectedHit = computed(() =>
  selectedRule.value ? hitsByRule.value[selectedRule.value.id] : undefined,
);

const staleRefsByRule = computed<Record<string, readonly string[]>>(() => {
  const doc = activePlan.value?.document;
  const people = props.workspace.peopleList.value;
  const result: Record<string, readonly string[]> = {};
  for (const rule of ruleSet.value.rules) {
    const reasons = findRuleStaleReferences(rule, doc, people);
    if (reasons.length) result[rule.id] = reasons;
  }
  return result;
});

const selectedStaleRefs = computed(() =>
  selectedRule.value ? (staleRefsByRule.value[selectedRule.value.id] ?? []) : [],
);

const localConflicts = computed(() =>
  projection.value
    ? evaluateRuleSetConflicts(projection.value, ruleSet.value, activePlan.value?.document)
    : [],
);

const allConflicts = computed(() =>
  props.workspace.serverValidationIssues.value ?? localConflicts.value,
);

const filteredConflicts = computed(() =>
  conflictFilter.value === 'ALL'
    ? allConflicts.value
    : allConflicts.value.filter(c => c.severity === conflictFilter.value),
);

const errorConflictCount = computed(() =>
  allConflicts.value.filter(c => c.severity === 'ERROR').length,
);

const warnConflictCount = computed(() =>
  allConflicts.value.filter(c => c.severity === 'WARN').length,
);

const conflictEntityIds = computed(() =>
  Array.from(new Set(allConflicts.value.map(c => c.entityId).filter((v): v is string => Boolean(v)))),
);

const hardCount = computed(() => ruleSet.value.rules.filter(r => r.enabled && r.strength === 'HARD').length);
const softCount = computed(() => ruleSet.value.rules.filter(r => r.enabled && r.strength === 'SOFT').length);

const sceneView3D = computed(() =>
  activePlan.value
    ? projectVenueView({
      room: activePlan.value.document.room,
      entities: activePlan.value.document.entities,
      features: activePlan.value.document.features,
    })
    : undefined,
);

/** 明确查找的席位优先用于 3D 观察，改选规则后恢复该规则的命中范围。 */
const inspectingSeat = ref(false);
watch([activePlan,selectedRule], () => { inspectingSeat.value = false; });

const threeSelection = computed<ThreeSelection>(() => {
  const inspected = inspectingSeat.value ? props.workspace.selectedSeat.value : undefined;
  const seats = projection.value?.seats ?? [];
  return {
    entityId: inspected?.entityId ?? selectedHit.value?.matchedEntityIds[0],
    entityIds: inspected ? [inspected.entityId] : selectedHit.value?.matchedEntityIds ?? [],
    seatId: inspected?.seatId ?? selectedHit.value?.matchedSeatIds[0],
    enabled: true,
    occupiedSeats: seats.filter(s => !!s.person && !s.locked && !s.disabled).map(s => s.seatId),
    lockedSeats: seats.filter(s => s.locked && !s.disabled).map(s => s.seatId),
    disabledSeats: seats.filter(s => s.disabled).map(s => s.seatId),
  };
});

const RULE_TEMPLATES: readonly {
  type: SeatingRuleType;
  label: string;
  desc: string;
  defaultStrength: RuleStrength;
}[] = [
  { type: 'FIXED_SEAT', label: '固定席位', desc: '指定人员锁定到具体席位', defaultStrength: 'HARD' },
  { type: 'RESTRICT_DOMAIN', label: '分区/桌台限定', desc: '限定人群只落入指定区域或桌台', defaultStrength: 'HARD' },
  { type: 'VIP_FRONT_TABLES', label: 'VIP 前排', desc: 'VIP 优先排入最前排 N 张桌', defaultStrength: 'SOFT' },
  { type: 'CLUSTER_BY_DEPARTMENT', label: '同组聚拢', desc: '同部门尽量集中至同一桌台', defaultStrength: 'SOFT' },
  { type: 'AVOID_PAIRS', label: '同桌避让', desc: '禁止指定两个部门同桌就座', defaultStrength: 'HARD' },
  { type: 'RESERVED_SEAT_POLICY', label: '保留席资格', desc: '限定指定桌台仅允许特定资格入座', defaultStrength: 'HARD' },
];

function nextRuleId(prefix: string) {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function updateRules(nextRules: readonly SeatingRule[]) {
  props.workspace.updateRuleSetV1({ schemaVersion: 1, rules: nextRules });
}

function addRuleFromTemplate(type: SeatingRuleType) {
  if (!props.canEdit) return;
  const firstPerson = props.workspace.peopleList.value[0]?.personId ?? '';
  const firstSeat = projection.value?.seats.find(s => !s.disabled)?.seatId ?? '';
  const firstDept = departments.value[0] ?? '';
  const secondDept = departments.value[1] ?? '';
  const firstTable = tables.value[0]?.entityId ?? '';
  const firstZone = zones.value[0]?.featureId ?? '';

  let created: SeatingRule;
  if (type === 'FIXED_SEAT') {
    created = {
      id: nextRuleId('fixed'),
      name: '固定席位绑定',
      enabled: true,
      strength: 'HARD',
      priorityTier: 1,
      weight: 100,
      type: 'FIXED_SEAT',
      params: { personId: firstPerson, seatId: firstSeat },
    };
  } else if (type === 'RESTRICT_DOMAIN') {
    created = {
      id: nextRuleId('domain'),
      name: firstDept ? `「${firstDept}」限定落座范围` : '限定落座范围',
      enabled: true,
      strength: 'HARD',
      priorityTier: 1,
      weight: 100,
      type: 'RESTRICT_DOMAIN',
      selector: firstDept ? { kind: 'DEPARTMENT', department: firstDept } : { kind: 'VIP' },
      params: {
        allowedZoneIds: firstZone ? [firstZone] : [],
        allowedEntityIds: !firstZone && firstTable ? [firstTable] : [],
      },
    };
  } else if (type === 'VIP_FRONT_TABLES') {
    created = {
      id: nextRuleId('vip'),
      name: 'VIP 优先前排',
      enabled: true,
      strength: 'SOFT',
      priorityTier: 1,
      weight: 100,
      type: 'VIP_FRONT_TABLES',
      params: { frontTableCount: 2 },
    };
  } else if (type === 'CLUSTER_BY_DEPARTMENT') {
    created = {
      id: nextRuleId('cluster'),
      name: '同部门同桌聚拢',
      enabled: true,
      strength: 'SOFT',
      priorityTier: 2,
      weight: 80,
      type: 'CLUSTER_BY_DEPARTMENT',
      params: { strictSameTable: false },
    };
  } else if (type === 'AVOID_PAIRS') {
    created = {
      id: nextRuleId('avoid'),
      name: '部门同桌避让',
      enabled: true,
      strength: 'HARD',
      priorityTier: 1,
      weight: 100,
      type: 'AVOID_PAIRS',
      params: { deptA: firstDept, deptB: secondDept },
    };
  } else {
    created = {
      id: nextRuleId('reserved'),
      name: '保留桌台资格限定',
      enabled: true,
      strength: 'HARD',
      priorityTier: 1,
      weight: 100,
      type: 'RESERVED_SEAT_POLICY',
      selector: { kind: 'VIP' },
      params: { tableEntityIds: firstTable ? [firstTable] : [], requireVip: true },
    };
  }
  updateRules([...ruleSet.value.rules, created]);
  selectedRuleId.value = created.id;
  focusRule(created.id);
}

function patchSelectedRule(updater: (rule: SeatingRule) => SeatingRule) {
  if (!props.canEdit || !selectedRule.value) return;
  const targetId = selectedRule.value.id;
  updateRules(ruleSet.value.rules.map(r => (r.id === targetId ? updater(r) : r)));
}

function toggleRuleEnabled(ruleId: string, enabled: boolean) {
  if (!props.canEdit) return;
  updateRules(ruleSet.value.rules.map(r => (r.id === ruleId ? { ...r, enabled } : r)));
}

function moveRule(index: number, delta: -1 | 1) {
  if (!props.canEdit) return;
  const next = [...ruleSet.value.rules];
  const target = index + delta;
  if (target < 0 || target >= next.length) return;
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  updateRules(next);
  selectedRuleId.value = item.id;
  focusRule(item.id);
}

function removeRule(ruleId: string) {
  if (!props.canEdit) return;
  const index = ruleSet.value.rules.findIndex(rule => rule.id === ruleId);
  if (index < 0) return;
  const next = ruleSet.value.rules.filter(rule => rule.id !== ruleId);
  const current = next.find(rule => rule.id === selectedRuleId.value) ?? next[index] ?? next[index - 1];
  updateRules(next);
  selectedRuleId.value = current?.id;
  if (current) focusRule(current.id);
  else nextTick(() => templateGrid.value?.querySelector<HTMLButtonElement>('button')?.focus());
}

function duplicateRule(rule: SeatingRule) {
  if (!props.canEdit) return;
  const copy: SeatingRule = {
    ...rule,
    id: nextRuleId(rule.type.toLowerCase().slice(0, 6)),
    name: `${rule.name}（副本）`,
  };
  const idx = ruleSet.value.rules.findIndex(r => r.id === rule.id);
  const next = [...ruleSet.value.rules];
  next.splice(idx + 1, 0, copy);
  updateRules(next);
  selectedRuleId.value = copy.id;
  focusRule(copy.id);
  props.workspace.message.value = `已复制规则「${rule.name}」，请在右侧修改对应人员或区域。`;
}

async function createPlanFromVenueDraft() {
  if (!props.currentDraftId || !props.canEdit) return;
  const created = await props.workspace.createPlanFromDraft(
    props.currentDraftId,
    props.currentDraftName ? `${props.currentDraftName} · 排座方案` : '新建排座方案',
    true,
  );
  if (created) {
    props.workspace.message.value = `已绑定会场草稿「${props.currentDraftName || props.currentDraftId}」创建方案，现在可以编排规则并试排。`;
  }
}

const canvasGuidance = computed(() => {
  const rule = selectedRule.value;
  if (!props.canEdit) return rule ? '只读查看 · 绿框为命中范围，红框为规则冲突。' : '当前方案没有可查看的规则。';
  if (!rule) return '请在左侧选择或添加一条规则，即可在画布预览命中范围';
  if (rule.type === 'FIXED_SEAT') {
    return `正在配置「${rule.name}」：直接点击 2D 画布任意席位即可绑定目标座位（绿框=命中，红框=冲突）`;
  }
  if (rule.type === 'RESTRICT_DOMAIN' || rule.type === 'RESERVED_SEAT_POLICY') {
    return rule.type === 'RESTRICT_DOMAIN'
      ? '点击桌台增减单独指定的范围。已选分区内的桌台由分区统一控制。'
      : '点击桌台增减保留范围（绿框为命中，红框为冲突）。';
  }
  return `当前预览「${rule.name}」：绿框=命中分区/桌台，红框=规则冲突`;
});

function setSelectorKind(kind: RulePersonSelector['kind']) {
  patchSelectedRule(rule => {
    if (rule.type !== 'RESTRICT_DOMAIN' && rule.type !== 'RESERVED_SEAT_POLICY') return rule;
    const nextSelector: RulePersonSelector =
      kind === 'ALL'
        ? { kind: 'ALL' }
        : kind === 'VIP'
          ? { kind: 'VIP' }
          : kind === 'DEPARTMENT'
            ? { kind: 'DEPARTMENT', department: departments.value[0] ?? '' }
            : kind === 'PERSON'
              ? { kind: 'PERSON', personId: props.workspace.peopleList.value[0]?.personId ?? '' }
              : {
                  kind: 'MATCH',
                  matchMode: 'ALL',
                  conditions: [
                    { field: 'department', op: 'EQUALS', value: departments.value[0] ?? '' },
                  ],
                };
    return { ...rule, selector: nextSelector };
  });
}

function updateMatchMode(matchMode: 'ALL' | 'ANY') {
  patchSelectedRule(rule => {
    if (
      (rule.type !== 'RESTRICT_DOMAIN' && rule.type !== 'RESERVED_SEAT_POLICY') ||
      rule.selector.kind !== 'MATCH'
    ) {
      return rule;
    }
    return { ...rule, selector: { ...rule.selector, matchMode } };
  });
}

function addMatchCondition() {
  patchSelectedRule(rule => {
    if (
      (rule.type !== 'RESTRICT_DOMAIN' && rule.type !== 'RESERVED_SEAT_POLICY') ||
      rule.selector.kind !== 'MATCH'
    ) {
      return rule;
    }
    const nextCond: RuleCondition = { field: 'vipLevel', op: 'NOT_EQUALS', value: 'NONE' };
    return {
      ...rule,
      selector: { ...rule.selector, conditions: [...rule.selector.conditions, nextCond] },
    };
  });
}

function updateMatchCondition(index: number, patch: Partial<RuleCondition>) {
  patchSelectedRule(rule => {
    if (
      (rule.type !== 'RESTRICT_DOMAIN' && rule.type !== 'RESERVED_SEAT_POLICY') ||
      rule.selector.kind !== 'MATCH'
    ) {
      return rule;
    }
    const next = rule.selector.conditions.map((c, idx) => (idx === index ? { ...c, ...patch } : c));
    return { ...rule, selector: { ...rule.selector, conditions: next } };
  });
}

function removeMatchCondition(index: number) {
  patchSelectedRule(rule => {
    if (
      (rule.type !== 'RESTRICT_DOMAIN' && rule.type !== 'RESERVED_SEAT_POLICY') ||
      rule.selector.kind !== 'MATCH'
    ) {
      return rule;
    }
    const next = rule.selector.conditions.filter((_, idx) => idx !== index);
    return { ...rule, selector: { ...rule.selector, conditions: next } };
  });
}

function setAllRulesEnabled(enabled: boolean) {
  if (!props.canEdit || !ruleSet.value.rules.length) return;
  updateRules(ruleSet.value.rules.map(r => ({ ...r, enabled })));
  props.workspace.message.value = enabled ? '已启用全部规则。' : '已暂停全部规则。';
}

/**
 * 清空会触发自动保存。确认仅对刚核对过的方案和规则有效，
 * 取消不能丢掉尚未采纳的试排差异。
 */
const clearing = ref(false);
watch([activePlan, ruleSet, ruleRevision, () => props.canEdit], () => { clearing.value = false; }, {flush:'sync'});
function clearAllRules() {
  if (!clearing.value) return;
  clearing.value = false;
  if (!props.canEdit || !ruleSet.value.rules.length) return;
  updateRules([]);
  trialPreview.value = null;
  trialDelta.value = null;
  props.workspace.message.value = '已清空方案规则，现有座次不变。请核对自动保存状态。';
}

function toggleEntityInSelectedRule(entityId: string) {
  if (!props.canEdit || !selectedRule.value) return;
  const tableName = tables.value.find(t => t.entityId === entityId)?.entityName ?? entityId;
  if (selectedRule.value.type === 'RESTRICT_DOMAIN') {
    const exists = selectedRule.value.params.allowedEntityIds.includes(entityId);
    // 分区与单独指定的桌台是并集。分区内桌台无法通过点击从并集中单独排除。
    const covered = resolveZoneEntityIds(selectedRule.value.params.allowedZoneIds,activePlan.value?.document).has(entityId);
    if (covered && !exists) {
      props.workspace.message.value = `「${tableName}」已由允许分区包含。要移除此桌，请调整允许分区。`;
      return;
    }
    const nextIds = exists
      ? selectedRule.value.params.allowedEntityIds.filter(id => id !== entityId)
      : [...selectedRule.value.params.allowedEntityIds, entityId];
    patchSelectedRule(rule =>
      rule.type === 'RESTRICT_DOMAIN'
        ? { ...rule, params: { ...rule.params, allowedEntityIds: nextIds } }
        : rule,
    );
    props.workspace.message.value = covered
      ? `已取消单独指定「${tableName}」，允许分区仍包含此桌。`
      : exists
      ? `已将「${tableName}」移出「${selectedRule.value.name}」允许范围。`
      : `已将「${tableName}」加入「${selectedRule.value.name}」允许范围。`;
  } else if (selectedRule.value.type === 'RESERVED_SEAT_POLICY') {
    const exists = selectedRule.value.params.tableEntityIds.includes(entityId);
    const nextIds = exists
      ? selectedRule.value.params.tableEntityIds.filter(id => id !== entityId)
      : [...selectedRule.value.params.tableEntityIds, entityId];
    patchSelectedRule(rule =>
      rule.type === 'RESERVED_SEAT_POLICY'
        ? { ...rule, params: { ...rule.params, tableEntityIds: nextIds } }
        : rule,
    );
    props.workspace.message.value = exists
      ? `已将「${tableName}」移出保留桌台。`
      : `已将「${tableName}」设为保留桌台。`;
  }
}

function onCanvasSelectSeat(seatId: string) {
  props.workspace.selectedSeatId.value = seatId;
  const seat = projection.value?.seatsById.get(seatId);
  if (!seat || !props.canEdit || !selectedRule.value) return;
  if (selectedRule.value.type === 'FIXED_SEAT') {
    patchSelectedRule(rule =>
      rule.type === 'FIXED_SEAT' ? { ...rule, params: { ...rule.params, seatId } } : rule,
    );
    props.workspace.message.value = `已为「${selectedRule.value.name}」绑定席位：${seat.entityName} · ${seat.code} 号。`;
  } else if (
    selectedRule.value.type === 'RESTRICT_DOMAIN' ||
    selectedRule.value.type === 'RESERVED_SEAT_POLICY'
  ) {
    toggleEntityInSelectedRule(seat.entityId);
  }
}

const ruleCanvas = ref<InstanceType<typeof SeatingCanvas2D>>();
const seatLookup = ref<InstanceType<typeof SeatLookup>>();

/** 检索不经过画布编辑手势，避免查找席位时误改固定关系、区域范围或已冻结候选。 */
async function locateSeat(id:string) {
  if (!projection.value?.seatsById.has(id)) return;
  props.workspace.selectedSeatId.value = id;
  inspectingSeat.value = true;
  await nextTick();
  if (viewMode.value === '2d') ruleCanvas.value?.locateSelection();
  seatLookup.value?.focus();
}

function locateConflict(entityId?: string, seatId?: string, ruleId?: string) {
  if (ruleId && ruleSet.value.rules.some(r => r.id === ruleId)) {
    selectedRuleId.value = ruleId;
  }
  if (seatId) {
    props.workspace.selectedSeatId.value = seatId;
    return;
  }
  if (!entityId || !projection.value) return;
  const seat = projection.value.seats.find(s => s.entityId === entityId);
  if (seat) props.workspace.selectedSeatId.value = seat.seatId;
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && !props.workspace.busy.value && trialPreview.value && !(event.target instanceof Element && event.target.closest('[role=dialog]'))) {
    cancelTrial();
    props.workspace.message.value = '已按 Esc 取消试排预览。';
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown));
onBeforeUnmount(() => {
  trialPreview.value = null;
  window.removeEventListener('keydown', onKeyDown);
});

async function handleSave() {
  await props.workspace.saveRuleSetToServer({resolveConflict: ruleSyncStatus.value === 'conflict'});
}

async function handleValidate() {
  const issues = await props.workspace.validateRuleSetOnServer();
  if (issues === undefined) return;
  if (issues === null) {
    props.workspace.message.value = `服务端校验未完成，本地检查发现 ${localConflicts.value.length} 项提示/冲突。`;
  } else {
    props.workspace.message.value = `已完成服务端规则校验，共发现 ${issues.length} 项提示/冲突。`
      + (overlaps.value.length ? `本地检查发现 ${overlaps.value.length} 组范围冲突，请核对。` : '');
  }
}

async function handlePreviewAssign() {
  if (awaitingRules.value || !projection.value || !activePlan.value) return;
  const plan = activePlan.value;
  const clear = clearUnlockedOnTrial.value;
  if (clear && plan.people.length > 5000) {
    props.workspace.error.value = '整场重排超过 5000 人批量上限，请保留原分配。';
    return;
  }
  candidateCommandId = crypto.randomUUID();
  candidateRuleRevision = ruleSyncStatus.value === 'synced' ? ruleRevision.value : undefined;
  const trial = planRuleTrial(projection.value,ruleSet.value,plan.document,{clearUnlocked:clear});
  trialPreview.value = trial;
  // 超时结果不含未排明细，不能覆盖上一次可信的对照基线。
  if (trial.timedOut) {
    trialComparison.value = null;
  } else {
    trialComparison.value = previousUnseated?.planId === plan.planId
      ? compareUnseated(previousUnseated.issues,trial.unseated) : null;
    previousUnseated = {planId:plan.planId,issues:trial.unseated};
  }
  trialDelta.value = trial.pairs.length
    ? estimateTrialConflictDelta(projection.value,ruleSet.value,plan.document,trial.pairs,clear)
    : null;
  // 预览仅属于本页。切换排座工作台时不能留下仍可确认的过期提示。
  props.workspace.message.value = '';
}

async function handleConfirmTrial(goSeating = false) {
  const pairs = trialPreview.value?.pairs;
  const plan = activePlan.value;
  if (!pairs?.length || trialPreview.value?.timedOut || !plan || !props.canEdit || props.workspace.busy.value) return;
  const rules = ruleSet.value;
  const mode = clearUnlockedOnTrial.value;
  const commandId = candidateCommandId;
  if (ruleSyncStatus.value !== 'synced') {
    if (!await props.workspace.saveRuleSetToServer()) return;
    // 保存只推进当前规则修订。输入在等待期间变化时须重新查看差异。
    if (pairs !== trialPreview.value?.pairs || rules !== ruleSet.value || plan !== activePlan.value || mode !== clearUnlockedOnTrial.value
        || commandId !== candidateCommandId || !props.canEdit) return;
  }
  candidateRuleRevision ??= ruleRevision.value;
  const applied = await props.workspace.applyRuleCandidate(plan, candidateRuleRevision, pairs,
    clearUnlockedOnTrial.value, candidateCommandId);
  if (!applied && props.workspace.conflictNeedsReload.value) {
    trialPreview.value = null;
    trialDelta.value = null;
  }
  if (applied && goSeating) emit('backToSeating');
}

async function syncPlanFromVenueDraft() {
  if (!props.currentDraftId || !props.canEdit) return;
  const created = await props.workspace.createPlanFromDraft(
    props.currentDraftId,
    `${props.currentDraftName || '会场'} · 同步方案`,
    true,
  );
  if (created) trialPreview.value = null;
}

function handleExportJson() {
  const blob = new Blob([JSON.stringify(ruleSet.value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${activePlan.value?.planId ?? 'seating'}-rules-v1.json`;
  a.click();
  URL.revokeObjectURL(url);
  props.workspace.message.value = '已导出当前 RuleSetV1 规则集 JSON 文件。';
}

function triggerImportJson() {
  importInputRef.value?.click();
}

async function onImportFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const plan = activePlan.value;
    const previous = ruleSet.value;
    const text = await file.text();
    if (plan !== activePlan.value || previous !== ruleSet.value) throw new Error('方案或规则已变化，请重新导入。');
    const imported = parseRuleSetV1Json(text, props.workspace.peopleList.value);
    props.workspace.updateRuleSetV1(imported);
    trialPreview.value = null;
    props.workspace.error.value = '';
    props.workspace.message.value = `已导入 ${imported.rules.length} 条规则（请点击「保存规则集」提交至服务端）。`;
  } catch (err) {
    props.workspace.error.value = err instanceof Error ? err.message : '导入规则文件失败。';
  }
}

</script>

<template>
  <section class="rules-workspace" aria-label="排座规则编排平台">
    <RosterFieldDialog v-if="fieldsOpen && activePlan" :workspace="workspace" :plan="activePlan"
      :editable="canEdit" :initial-field="initialField" @closed="closeFields" />
    <ElDialog v-model="clearing" title="清空方案规则？" width="min(460px,92vw)" append-to-body :close-on-click-modal="false">
      <p>将移除「{{ activePlan?.name }}」的全部 {{ ruleSet.rules.length }} 条规则，包括 {{ hardCount }} 条启用中的硬规则。</p>
      <p>清空会自动保存，当前试排将失效。已排座次、个人预设和历史发布保持不变。</p>
      <template #footer>
        <ElButton @click="clearing = false">保留规则</ElButton>
        <ElButton type="danger" :disabled="!canEdit || workspace.busy.value" @click="clearAllRules">确认清空</ElButton>
      </template>
    </ElDialog>
    <header class="rules-topbar">
      <div class="rules-topbar-left">
        <strong class="rules-brand">排座规则编排平台</strong>
        <ElSelect
          v-if="workspace.plans.value.length"
          :model-value="activePlan?.planId"
          size="small"
          style="width: 220px"
          aria-label="选择排座方案"
          @update:model-value="workspace.openPlan(String($event))"
        >
          <ElOption
            v-for="p in workspace.plans.value"
            :key="p.planId"
            :value="p.planId"
            :label="`${p.name}（r${p.planRevision}）`"
          />
        </ElSelect>
        <ElTag v-if="activePlan && !awaitingRules" size="small" type="info">
          {{ ruleSet.rules.length }} 条规则 · 必须 {{ hardCount }} / 尽量 {{ softCount }}
        </ElTag>
        <ElButton
          v-if="ruleSyncStatus === 'error' || ruleSyncStatus === 'conflict'"
          size="small"
          type="danger"
          plain
          :disabled="!activePlan || !canEdit || workspace.busy.value"
          @click="handleSave"
        >
          {{ ruleSyncStatus === 'conflict' ? '以本地草稿覆盖最新修订' : '保存失败 · 点击重试' }}
        </ElButton>
        <ElTag
          v-else-if="activePlan && !awaitingRules"
          size="small"
          :type="ruleSyncStatus === 'synced' ? 'success' : ruleSyncStatus === 'dirty' ? 'warning' : 'info'"
        >
          {{
            ruleSyncStatus === 'synced'
              ? `已自动保存 r${ruleRevision}`
              : ruleSyncStatus === 'saving'
                ? '自动保存中…'
                : ruleSyncStatus === 'dirty'
                  ? '待自动保存'
                  : workspace.ruleBaselineReady.value ? '本地建议未保存' : '未读取规则版本'
          }}
        </ElTag>
        <RuleOverlapReview v-if="overlaps.length" :key="activePlan?.planId" :issues="overlaps" @review="reviewOverlap" />
        <ElTag v-else-if="activePlan && !awaitingRules" size="small" :type="allConflicts.length ? 'danger' : workspace.serverValidationIssues.value ? 'success' : 'info'">
          {{ workspace.serverValidationIssues.value ? '服务端' : '本地' }} · {{ allConflicts.length ? allConflicts.length + ' 项提示' : '未发现冲突' }}
        </ElTag>
      </div>

      <div class="rules-topbar-actions">
        <input
          ref="importInputRef"
          type="file"
          accept=".json,application/json"
          style="display: none"
          @change="onImportFileChange"
        />
        <ElCheckbox v-model="clearUnlockedOnTrial" size="small" :disabled="!activePlan || !canEdit || workspace.busy.value">
          清空未锁定重排
        </ElCheckbox>
        <ElButton ref="previewTrigger" size="small" type="primary" :disabled="!activePlan || awaitingRules || !canEdit || workspace.busy.value" @click="handlePreviewAssign">
          试排预览
        </ElButton>
        <ElButton size="small" @click="emit('backToSeating')">前往排座与发布 →</ElButton>
        <details v-if="!awaitingRules" ref="moreMenuRef" class="rules-more-menu" @keydown.esc.stop.prevent="closeMoreMenu">
          <summary>更多 ▾</summary>
          <div class="more-menu-panel">
            <ElButton size="small" :disabled="!activePlan || workspace.busy.value" @click="showFields('menu')">
              本场名单字段
            </ElButton>
            <ElButton size="small" :disabled="!activePlan || workspace.busy.value" @click="closeMoreMenu(); handleExportJson()">
              导出规则 JSON
            </ElButton>
            <ElButton size="small" :disabled="!activePlan || !canEdit || workspace.busy.value" @click="closeMoreMenu(); triggerImportJson()">
              导入规则 JSON
            </ElButton>
          </div>
        </details>
      </div>
    </header>

    <p v-if="workspace.error.value" class="rules-banner error" role="alert">{{ workspace.error.value }}
      <ElButton v-if="workspace.conflictNeedsReload.value && activePlan" size="small"
        @click="workspace.refreshOverview(activePlan.planId)">重新加载方案</ElButton>
    </p>
    <p v-else-if="draftOutdated" class="rules-banner warn" role="status">
      <span>
        会场草稿「{{ currentDraftName || currentDraftId }}」已更新至 r{{ currentDraftRevision }}，当前规则基于方案旧版快照（r{{ activePlan?.draftRevision }}）。
      </span>
      <ElButton v-if="canEdit && currentDraftId && !awaitingRules" size="small" type="primary" plain :disabled="workspace.busy.value"
                @click="syncPlanFromVenueDraft">
        同步新版会场并继承规则
      </ElButton>
    </p>
    <p v-else-if="workspace.message.value" class="rules-banner info" role="status">{{ workspace.message.value }}</p>

    <div v-if="!activePlan" class="rules-empty">
      <template v-if="currentDraftId && canEdit">
        <p>当前活动暂无排座方案。可一键基于当前会场草稿「{{ currentDraftName || currentDraftId }}」创建方案并开始编排规则：</p>
        <div class="empty-actions">
          <ElButton type="primary" :disabled="workspace.busy.value" @click="createPlanFromVenueDraft">
            一键绑定当前会场创建方案
          </ElButton>
          <ElButton @click="emit('goToVenue')">返回会场搭建</ElButton>
        </div>
      </template>
      <template v-else>
        <p>当前活动暂无已绑定的排座方案。请先在「1. 会场搭建」确认草稿，或前往「3. 排座与发布」创建方案后再编排规则。</p>
        <div class="empty-actions">
          <ElButton type="primary" @click="emit('backToSeating')">前往排座与发布</ElButton>
          <ElButton @click="emit('goToVenue')">前往会场搭建</ElButton>
        </div>
      </template>
    </div>

    <div v-else-if="awaitingRules" class="rules-empty">
      <p v-if="ruleSyncStatus === 'loading'" role="status">正在读取「{{ activePlan.name }}」的规则…</p>
      <template v-else>
        <p role="alert">暂时无法核对方案规则，重新读取后可继续编辑和试排。</p>
        <ElButton type="primary" @click="workspace.retryRuleLoad()">重新读取规则版本</ElButton>
      </template>
    </div>
    <div v-else class="rules-body">
      <!-- 左栏：场景预设、模板库与规则清单 -->
      <aside class="rules-left-rail" aria-label="规则模板与清单">
        <div class="rail-section">
          <div class="rail-title">场景预设</div>
          <RulePresetPanel :events="events" :workspace="workspace" :can-edit="canEdit" :departments="departments" />
        </div>

        <div class="rail-section">
          <div class="rail-title template-title">
            <span>规则模板库（点击添加）</span>
            <button type="button" :aria-expanded="templateHelp" aria-controls="rule-templates" @click="templateHelp = !templateHelp">
              {{ templateHelp ? '收起说明' : '展开说明' }}
            </button>
          </div>
          <div id="rule-templates" ref="templateGrid" class="template-grid" :class="{ expanded:templateHelp }">
            <button
              v-for="tpl in RULE_TEMPLATES"
              :key="tpl.type"
              type="button"
              class="template-card" :title="tpl.desc" :aria-label="'添加' + tpl.label" :aria-description="tpl.desc"
              :disabled="!canEdit"
              @click="addRuleFromTemplate(tpl.type)"
            >
              <div class="template-card-head">
                <strong>{{ tpl.label }}</strong>
                <span class="strength-pill" :class="tpl.defaultStrength.toLowerCase()">
                  {{ tpl.defaultStrength === 'HARD' ? '硬' : '软' }}
                </span>
              </div>
              <small>{{ tpl.desc }}</small>
            </button>
          </div>
        </div>

        <div class="rail-section rail-list-wrap">
          <div class="rail-title-row">
            <span class="rail-title">已配置规则 · {{ ruleSet.rules.length }}</span>
            <span v-if="ruleSet.rules.length" class="rail-batch-ops">
              <button type="button" :disabled="!canEdit" @click="setAllRulesEnabled(true)">全启用</button>
              <button type="button" :disabled="!canEdit" @click="setAllRulesEnabled(false)">全暂停</button>
              <button type="button" class="danger" :disabled="!canEdit" @click="clearing = true">清空</button>
            </span>
          </div>
          <div v-if="!ruleSet.rules.length" class="empty-hint">暂无规则，请从上方模板添加。</div>
          <div ref="ruleList" class="rule-list">
            <div
              v-for="(rule, idx) in ruleSet.rules"
              :key="rule.id"
              class="rule-card" :data-rule-id="rule.id"
              :class="{ active: selectedRule?.id === rule.id, disabled: !rule.enabled }"
              @click="selectedRuleId = rule.id"
            >
              <div class="rule-card-top">
                <ElCheckbox
                  :model-value="rule.enabled" :aria-label="'启用规则 ' + rule.name"
                  :disabled="!canEdit"
                  @click.stop
                  @update:model-value="toggleRuleEnabled(rule.id, Boolean($event))"
                />
                <button type="button" class="rule-card-name" :title="rule.name" :aria-pressed="selectedRule?.id === rule.id"
                  @click.stop="selectedRuleId = rule.id">{{ rule.name }}</button>
                <ElTag v-if="staleRefsByRule[rule.id]?.length" size="small" type="danger">引用失效</ElTag>
                <ElTag size="small" :type="rule.strength === 'HARD' ? 'danger' : 'warning'">
                  {{ rule.strength === 'HARD' ? '必须' : `尽量·${rule.priorityTier ?? 1}顺位` }}
                </ElTag>
              </div>
              <div v-if="projection" class="rule-card-summary" :title="summarizeRulePlain(rule, projection, activePlan?.document)">
                {{ summarizeRulePlain(rule, projection, activePlan?.document) }}
              </div>
              <div class="rule-card-meta">
                <span>
                  命中 {{ hitsByRule[rule.id]?.matchedPersonIds.length ?? 0 }} 人 /
                  {{ hitsByRule[rule.id]?.matchedEntityIds.length ?? 0 }} 桌
                </span>
                <span class="rule-card-ops" @click.stop>
                  <button type="button" :disabled="!canEdit" title="复制规则" :aria-label="'复制规则 ' + rule.name" @click="duplicateRule(rule)">复制</button>
                  <button type="button" :disabled="!canEdit || idx === 0" title="上移" :aria-label="'上移 ' + rule.name" @click="moveRule(idx, -1)">↑</button>
                  <button type="button" :disabled="!canEdit || idx === ruleSet.rules.length - 1" title="下移" :aria-label="'下移 ' + rule.name" @click="moveRule(idx, 1)">↓</button>
                  <button type="button" :disabled="!canEdit" class="danger" title="删除" :aria-label="'删除 ' + rule.name" @click="removeRule(rule.id)">×</button>
                </span>
              </div>
            </div>
          </div>
        </div>
      </aside>

      <!-- 中栏：2D/3D 规则命中与冲突预览画布 -->
      <main class="rules-canvas-stage">
        <RuleTrialReview v-if="trialPreview && projection && activePlan"
          :trial="trialPreview" :overlap-count="overlaps.length" :projection="projection" :people="activePlan.people" :clear="clearUnlockedOnTrial"
          :busy="workspace.busy.value || !canEdit" :delta="trialDelta"
          :rules="ruleSet.rules" :comparison="trialComparison"
          @confirm="handleConfirmTrial" @cancel="cancelTrial" @locate="locateTrialRule"
          @locate-table="locateTrialTable" @locate-seat="locateSeat" />
        <div v-else class="canvas-stage-bar">
          <span class="stage-tip">{{ canvasGuidance }}</span>
        </div>

        <div class="canvas-host-wrap">
          <VenueSceneViewport
            v-if="activePlan && projection"
            compact-observation
            :readonly="viewMode === '3d'"
            :view="sceneView3D"
            :selection="threeSelection"
            :visible-kinds="Object.keys(DEFAULT_VENUE_LAYERS)"
            :context-key="`rules:${activePlan.planId}`"
            :revision="activePlan.planRevision"
            :source-label="activePlan.document.room.source.detail"
            :event-title="eventTitle"
            @mode="viewMode = $event"
            @select="() => {}"
          >
            <template #observation>
              <SeatLookup ref="seatLookup" :seats="projection.seats" :selected="workspace.selectedSeat.value" @locate="locateSeat"
                @exit="previewTrigger?.$el.focus()" />
              <span class="rules-view-badge">{{ viewMode === '3d' ? '3D 规则命中预览' : '2D 规则编排与命中预览' }}</span>
            </template>
            <SeatingCanvas2D ref="ruleCanvas"
              :document="activePlan.document"
              :plan-id="activePlan.planId"
              :revision="activePlan.planRevision"
              :seats="projection.seats"
              :selected-seat-id="workspace.selectedSeatId.value"
              :table-pick-mode="canEdit && (selectedRule?.type === 'RESTRICT_DOMAIN' || selectedRule?.type === 'RESERVED_SEAT_POLICY')"
              :highlighted-entity-ids="selectedHit?.matchedEntityIds"
              :highlighted-zone-ids="selectedHit?.matchedZoneIds"
              :conflict-entity-ids="conflictEntityIds"
              :can-edit="false"
              @select-seat="onCanvasSelectSeat"
              @select-entity="toggleEntityInSelectedRule"
            />
          </VenueSceneViewport>
        </div>

        <div class="rules-legend" aria-hidden="true">
          <span><i class="dot hit" />命中分区/桌台</span>
          <span><i class="dot conflict" />规则冲突</span>
          <span><i class="dot available" />空闲可用</span>
          <span><i class="dot assigned" />已排座</span>
          <span><i class="dot locked" />已锁定</span>
        </div>
      </main>

      <!-- 右栏：规则参数编辑与冲突诊断 -->
      <aside ref="parameterRail" class="rules-right-rail" aria-label="规则参数与冲突诊断">
        <div v-if="selectedRule" class="rail-section">
          <div class="rail-title" data-parameter-title tabindex="-1">规则参数编辑</div>
          <p v-if="selectedStaleRefs.length" class="stale-ref-alert" role="alert">
            引用已失效：{{ selectedStaleRefs.join('；') }}，请重新选择有效对象或保存清理。
          </p>
          <div class="prop-form">
            <label>
              <span>规则名称</span>
              <ElInput
                :model-value="selectedRule.name"
                size="small"
                :disabled="!canEdit"
                @update:model-value="v => patchSelectedRule(r => ({ ...r, name: String(v) }))"
              />
            </label>

            <div :class="{ 'prop-row-2': selectedRule.strength === 'SOFT' }">
              <label>
                <span>约束强度</span>
                <ElSelect
                  :model-value="selectedRule.strength"
                  size="small"
                  :disabled="!canEdit"
                  @update:model-value="v => patchSelectedRule(r => ({ ...r, strength: v as RuleStrength }))"
                >
                  <ElOption value="HARD" label="必须满足（红线）" />
                  <ElOption value="SOFT" label="尽量满足（偏好）" />
                </ElSelect>
              </label>
              <label v-if="selectedRule.strength === 'SOFT'">
                <span>优先级顺位</span>
                <ElInputNumber
                  :model-value="selectedRule.priorityTier ?? 1"
                  size="small"
                  style="width: 100%"
                  :min="1"
                  :max="10"
                  :disabled="!canEdit"
                  @update:model-value="v => patchSelectedRule(r => ({ ...r, priorityTier: Number(v ?? 1) }))"
                />
              </label>
            </div>

            <RuleDomainCapacity ref="domainPanel" v-if="selectedRule.type === 'RESTRICT_DOMAIN' && selectedHit && projection"
              :key="selectedRule.id" :overlap-shortfall="selectedShortfall" :hit="selectedHit" :projection="projection" :enabled="selectedRule.enabled"
              :editable="canEdit && !workspace.busy.value" @add="toggleEntityInSelectedRule" />

            <!-- 按规则类型渲染差异化参数 -->
            <template v-if="selectedRule.type === 'FIXED_SEAT'">
              <label>
                <span>固定人员</span>
                <ElSelect
                  placeholder="选择人员" :model-value="selectedRule.params.personId"
                  size="small"
                  filterable
                  :disabled="!canEdit"
                  @update:model-value="v => patchSelectedRule(r => r.type === 'FIXED_SEAT' ? { ...r, params: { ...r.params, personId: String(v) } } : r)"
                >
                  <ElOption
                    v-for="p in workspace.peopleList.value"
                    :key="p.personId"
                    :value="p.personId"
                    :label="`${p.name}（${p.department || '未分部门'}）`"
                  />
                </ElSelect>
              </label>
              <label>
                <span>目标席位（也可直接点击 2D 画布席位）</span>
                <ElSelect
                  placeholder="选择席位" :model-value="selectedRule.params.seatId"
                  size="small"
                  filterable
                  :disabled="!canEdit"
                  @update:model-value="v => patchSelectedRule(r => r.type === 'FIXED_SEAT' ? { ...r, params: { ...r.params, seatId: String(v) } } : r)"
                >
                  <ElOption
                    v-for="s in projection?.seats ?? []"
                    :key="s.seatId"
                    :value="s.seatId"
                    :label="`${s.entityName} · ${s.code}`"
                  />
                </ElSelect>
              </label>
            </template>

            <template v-else-if="selectedRule.type === 'RESTRICT_DOMAIN' || selectedRule.type === 'RESERVED_SEAT_POLICY'">
              <label>
                <span>适用人员范围（当前命中 {{ countSelectorMatches(workspace.peopleList.value, selectedRule.selector) }} 人）</span>
                <ElSelect
                  aria-label="适用人员范围"
                  :model-value="selectedRule.selector.kind"
                  size="small"
                  :disabled="!canEdit"
                  @update:model-value="v => setSelectorKind(v as RulePersonSelector['kind'])"
                >
                  <ElOption value="DEPARTMENT" label="按部门筛选" />
                  <ElOption value="VIP" label="全部 VIP 嘉宾" />
                  <ElOption value="PERSON" label="指定单人" />
                  <ElOption value="MATCH" label="按字段组合筛选" />
                  <ElOption value="ALL" label="全部应排人员" />
                </ElSelect>
              </label>
              <div v-if="selectedRule.selector.kind === 'MATCH'" class="match-builder">
                <div class="match-head">
                  <span>条件关系</span>
                  <ElSelect
                    aria-label="条件关系"
                    :model-value="selectedRule.selector.matchMode"
                    size="small"
                    style="width: 136px"
                    :disabled="!canEdit"
                    @update:model-value="v => updateMatchMode(v as 'ALL' | 'ANY')"
                  >
                    <ElOption value="ALL" label="同时满足所有条件" />
                    <ElOption value="ANY" label="满足任意一条" />
                  </ElSelect>
                </div>
                <div v-for="(cond, cIdx) in selectedRule.selector.conditions" :key="cIdx" class="match-row">
                  <ElSelect
                    :model-value="cond.field"
                    :aria-label="'条件字段 ' + (cIdx + 1)"
                    size="small"
                    :disabled="!canEdit"
                    @update:model-value="v => updateMatchCondition(cIdx, { field: v as RuleConditionField })"
                  >
                    <ElOption v-for="item in columns" :key="item.id" :value="item.id" :label="item.name" />
                  </ElSelect>
                  <ElSelect
                    :model-value="cond.op"
                    :aria-label="'比较方式 ' + (cIdx + 1)"
                    size="small"
                    :disabled="!canEdit"
                    @update:model-value="v => updateMatchCondition(cIdx, { op: v as RuleConditionOp })"
                  >
                    <ElOption value="EQUALS" label="等于" />
                    <ElOption value="CONTAINS" label="包含" />
                    <ElOption value="NOT_EQUALS" label="不等于" />
                  </ElSelect>
                  <ElInput
                    :model-value="cond.value"
                    :aria-label="'条件值 ' + (cIdx + 1)"
                    size="small"
                    placeholder="值"
                    :disabled="!canEdit"
                    @update:model-value="v => updateMatchCondition(cIdx, { value: String(v) })"
                  />
                  <button type="button" class="match-del" :aria-label="'删除条件 ' + (cIdx + 1)" :disabled="!canEdit || selectedRule.selector.conditions.length <= 1" @click="removeMatchCondition(cIdx)">×</button>
                </div>
                <small v-if="selectedRule.selector.conditions.some(c => c.field.startsWith('custom:'))">
                  自定义字段为空时，该条件不命中。
                </small>
                <small v-if="selectedRule.selector.conditions.some(c => c.field.startsWith('custom:') && !c.value.trim())"
                  role="alert" class="conflict-msg">请填写自定义字段的比较值后保存。</small>
                <div class="field-tools">
                  <ElButton size="small" :disabled="!canEdit" @click="addMatchCondition">+ 添加条件</ElButton>
                  <ElButton size="small" link type="primary" :disabled="workspace.busy.value" ref="fieldsShortcut" @click="showFields('condition')">
                    {{ canEdit ? '管理名单字段' : '查看名单字段' }}
                  </ElButton>
                </div>
                <RuleMatchReview :key="selectedRule.id" :selector="selectedRule.selector" :people="workspace.peopleList.value" />
              </div>
              <label v-if="selectedRule.selector.kind === 'DEPARTMENT'">
                <span>目标部门</span>
                <ElSelect
                  :model-value="selectedRule.selector.department"
                  size="small"
                  :disabled="!canEdit"
                  @update:model-value="v => patchSelectedRule(r => (r.type === 'RESTRICT_DOMAIN' || r.type === 'RESERVED_SEAT_POLICY') ? { ...r, selector: { kind: 'DEPARTMENT', department: String(v) } } : r)"
                >
                  <ElOption v-for="d in departments" :key="d" :value="d" :label="d" />
                </ElSelect>
              </label>
              <label v-if="selectedRule.selector.kind === 'PERSON'">
                <span>指定人员</span>
                <ElSelect
                  :model-value="selectedRule.selector.personId"
                  size="small"
                  filterable
                  :disabled="!canEdit"
                  @update:model-value="v => patchSelectedRule(r => (r.type === 'RESTRICT_DOMAIN' || r.type === 'RESERVED_SEAT_POLICY') ? { ...r, selector: { kind: 'PERSON', personId: String(v) } } : r)"
                >
                  <ElOption v-for="p in workspace.peopleList.value" :key="p.personId" :value="p.personId" :label="p.name" />
                </ElSelect>
              </label>

              <template v-if="selectedRule.type === 'RESTRICT_DOMAIN'">
                <label v-if="zones.length">
                  <span>允许分区</span>
                  <ElSelect
                    :model-value="[...selectedRule.params.allowedZoneIds]"
                    placeholder="选择允许的分区"
                    size="small"
                    multiple
                    :disabled="!canEdit"
                    @update:model-value="v => patchSelectedRule(r => r.type === 'RESTRICT_DOMAIN' ? { ...r, params: { ...r.params, allowedZoneIds: v as string[] } } : r)"
                  >
                    <ElOption v-for="z in zones" :key="z.featureId" :value="z.featureId" :label="z.name" />
                  </ElSelect>
                </label>
                <div v-else class="no-zone-tip">
                  <span>当前会场暂无分区，</span>
                  <button type="button" class="link-btn" @click="emit('goToVenue', { openSpaces: true })">前往会场搭建划分区 →</button>
                </div>
                <label>
                  <span>{{ canEdit ? '允许桌台（可点击 2D 画布桌台增减）' : '允许桌台' }}</span>
                  <ElSelect
                    placeholder="选择允许的桌台" :model-value="[...selectedRule.params.allowedEntityIds]"
                    size="small"
                    multiple
                    :disabled="!canEdit"
                    @update:model-value="v => patchSelectedRule(r => r.type === 'RESTRICT_DOMAIN' ? { ...r, params: { ...r.params, allowedEntityIds: v as string[] } } : r)"
                  >
                    <ElOption v-for="t in tables" :key="t.entityId" :value="t.entityId" :label="`${t.entityName}（${t.totalSeats}席）`" />
                  </ElSelect>
                </label>
              </template>

              <template v-else>
                <label>
                  <span>保留桌台</span>
                  <ElSelect
                    placeholder="选择保留桌台" :model-value="[...selectedRule.params.tableEntityIds]"
                    size="small"
                    multiple
                    :disabled="!canEdit"
                    @update:model-value="v => patchSelectedRule(r => r.type === 'RESERVED_SEAT_POLICY' ? { ...r, params: { ...r.params, tableEntityIds: v as string[] } } : r)"
                  >
                    <ElOption v-for="t in tables" :key="t.entityId" :value="t.entityId" :label="t.entityName" />
                  </ElSelect>
                </label>
                <ElCheckbox
                  :model-value="selectedRule.params.requireVip"
                  :disabled="!canEdit"
                  @update:model-value="v => patchSelectedRule(r => r.type === 'RESERVED_SEAT_POLICY' ? { ...r, params: { ...r.params, requireVip: Boolean(v) } } : r)"
                >
                  仅限 VIP 嘉宾入座
                </ElCheckbox>
              </template>
            </template>

            <template v-else-if="selectedRule.type === 'VIP_FRONT_TABLES'">
              <label>
                <span>VIP 优先最前排桌数（按 Z 轴由近及远）</span>
                <ElInputNumber
                  :model-value="selectedRule.params.frontTableCount"
                  size="small"
                  :min="0"
                  :max="50"
                  :disabled="!canEdit"
                  @update:model-value="v => patchSelectedRule(r => r.type === 'VIP_FRONT_TABLES' ? { ...r, params: { frontTableCount: Math.max(0, Number(v ?? 0)) } } : r)"
                />
              </label>
            </template>

            <template v-else-if="selectedRule.type === 'AVOID_PAIRS'">
              <div class="prop-row-2">
                <label>
                  <span>部门 A</span>
                  <ElSelect
                    placeholder="选择部门" :model-value="selectedRule.params.deptA"
                    size="small"
                    :disabled="!canEdit"
                    @update:model-value="v => patchSelectedRule(r => r.type === 'AVOID_PAIRS' ? { ...r, params: { ...r.params, deptA: String(v) } } : r)"
                  >
                    <ElOption v-for="d in departments" :key="d" :value="d" :label="d" />
                  </ElSelect>
                </label>
                <label>
                  <span>部门 B</span>
                  <ElSelect
                    placeholder="选择部门" :model-value="selectedRule.params.deptB"
                    size="small"
                    :disabled="!canEdit"
                    @update:model-value="v => patchSelectedRule(r => r.type === 'AVOID_PAIRS' ? { ...r, params: { ...r.params, deptB: String(v) } } : r)"
                  >
                    <ElOption v-for="d in departments" :key="d" :value="d" :label="d" />
                  </ElSelect>
                </label>
              </div>
            </template>
          </div>
        </div>

        <div class="rail-section rail-list-wrap">
          <div class="rail-title-row">
            <span class="rail-title">{{ overlaps.length ? (workspace.serverValidationIssues.value ? '服务端诊断' : '单项诊断') : '冲突诊断' }}（{{ allConflicts.length }}）</span>
            <ElButton size="small" :disabled="!activePlan || workspace.busy.value" @click="handleValidate">服务端校验</ElButton>
          </div>
          <div v-if="allConflicts.length" class="rail-title-row">
            <span class="conflict-filters">
              <button type="button" :class="{ active: conflictFilter === 'ALL' }" @click="conflictFilter = 'ALL'">
                全部
              </button>
              <button type="button" :class="{ active: conflictFilter === 'ERROR' }" @click="conflictFilter = 'ERROR'">
                阻断 {{ errorConflictCount }}
              </button>
              <button type="button" :class="{ active: conflictFilter === 'WARN' }" @click="conflictFilter = 'WARN'">
                提醒 {{ warnConflictCount }}
              </button>
            </span>
          </div>
          <div v-if="!filteredConflicts.length" class="empty-hint">
            {{ allConflicts.length ? '当前筛选下无匹配冲突。' : overlaps.length ? '请在顶部核对范围冲突。' : '当前规则与已排席位无冲突。' }}
          </div>
          <div v-else class="conflict-list">
            <div v-for="(issue, idx) in filteredConflicts" :key="`${issue.ruleId}-${idx}`" class="conflict-card">
              <div class="conflict-head">
                <ElTag size="small" :type="issue.severity === 'ERROR' ? 'danger' : 'warning'">
                  {{ issue.severity === 'ERROR' ? '阻断' : '提醒' }}
                </ElTag>
                <strong>{{ issue.ruleName }}</strong>
              </div>
              <p class="conflict-msg">{{ issue.message }}</p>
              <p class="conflict-sug">{{ issue.suggestion }}</p>
              <div v-if="issue.entityId || issue.seatId || issue.ruleId" class="conflict-actions">
                <ElButton v-if="domainIds.has(issue.ruleId)" size="small" @click="reviewDomain(issue.ruleId)">核对范围</ElButton>
                <ElButton
                  size="small"
                  @click="locateConflict(issue.entityId, issue.seatId, issue.ruleId)"
                >
                  画布定位
                </ElButton>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.rules-workspace {
  display: flex;
  flex-direction: column;
  height: calc(100dvh - var(--product-header-height, 54px));
  box-sizing: border-box;
  background: #f1f5f9;
  color: #1f2937;
  overflow: hidden;
}
.rules-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px 12px;
  padding: 8px 14px;
  background: #ffffff;
  border-bottom: 1px solid #dbe2ee;
  flex-wrap: wrap;
}
.rules-topbar-left,
.rules-topbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.rules-brand {
  font-size: 14px;
  color: #111827;
}
.rules-more-menu {
  position: relative;
}
.rules-more-menu summary {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
  background: #ffffff;
  color: #606266;
  font-size: 12px;
  cursor: pointer;
  list-style: none;
  user-select: none;
}
.rules-more-menu summary:hover {
  border-color: #c6e2ff;
  color: #409eff;
  background: #ecf5ff;
}
.rules-more-menu summary::-webkit-details-marker {
  display: none;
}
.more-menu-panel {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 30;
  display: grid;
  gap: 4px;
  min-width: 136px;
  padding: 6px;
  border: 1px solid #dbe2ee;
  border-radius: 8px;
  background: #ffffff;
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.12);
}
.more-menu-panel :deep(.el-button) {
  margin-left: 0;
  justify-content: flex-start;
  width: 100%;
}
.rules-banner {
  margin: 0;
  padding: 6px 14px;
  font-size: 12px;
  border-bottom: 1px solid #dbe2ee;
}
.rules-banner.info {
  background: #eff6ff;
  color: #1d4ed8;
}
.rules-banner.error {
  background: #fef2f2;
  color: #b91c1c;
}
.rules-banner.warn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  background: #fffbeb;
  color: #b45309;
}
.stale-ref-alert {
  margin: 0;
  padding: 6px 8px;
  border-radius: 6px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
  font-size: 12px;
  line-height: 1.4;
}
.empty-actions {
  display: flex;
  gap: 8px;
  justify-content: center;
}
.rule-card-summary {
  font-size: 11px;
  color: #475569;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.no-zone-tip {
  font-size: 11px;
  color: #64748b;
}
.link-btn {
  border: none;
  background: transparent;
  color: #2563eb;
  cursor: pointer;
  padding: 0;
  font-size: 11px;
  text-decoration: underline;
}
.rules-empty {
  margin: auto;
  text-align: center;
  color: #6b7280;
  display: grid;
  gap: 12px;
  justify-items: center;
}
.rules-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(276px, 310px) minmax(0, 1fr) minmax(292px, 324px);
  gap: 10px;
  padding: 10px 12px;
  box-sizing: border-box;
}
.rules-left-rail,
.rules-right-rail {
  background: #ffffff;
  border: 1px solid #dbe2ee;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow-x: hidden;
  overflow-y: hidden;
}
.rail-section {
  padding: 12px;
  border-bottom: 1px solid #f1f5f9;
}
.rail-list-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-bottom: none;
}
.rail-title {
  font-size: 12px;
  font-weight: 600;
  color: #475569;
  margin-bottom: 8px;
}
.rail-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}
.rail-title-row .rail-title {
  margin-bottom: 0;
}
.rail-batch-ops,
.conflict-filters {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.rail-batch-ops button,
.conflict-filters button {
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #475569;
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
  cursor: pointer;
}
.rail-batch-ops button.danger {
  color: #dc2626;
}
.conflict-filters button.active {
  border-color: #2563eb;
  background: #eff6ff;
  color: #1d4ed8;
  font-weight: 600;
}
/* 保证极短视口下能滚到清单。模板说明展开时仍保留至少一张规则卡的操作区。 */
.rules-left-rail { overflow-y: auto; }
.rules-left-rail > .rail-section { flex-shrink:0; }
.rules-left-rail .rail-list-wrap { min-height:158px; }
.rules-left-rail .rail-batch-ops button,
.rule-card-ops button { min-height:28px; min-width:26px; }
.template-title { display:flex; align-items:center; justify-content:space-between; }
.template-title button { display:none; }
@media (max-height: 800px) {
  .rules-left-rail > .rail-section { padding:7px 10px; }
  .rules-left-rail .rule-list { gap:6px; }
  .rules-left-rail .rail-title-row { margin-bottom:6px; }
  .rules-left-rail .rail-title { margin-bottom:5px; }
  .rules-left-rail .rail-title-row .rail-title { margin-bottom:0; }
  .template-title button { display:inline-flex; min-height:24px; padding:0 4px; color:#1d4ed8; font-size:12px; border:0; }
  .template-grid:not(.expanded) .template-card { min-height:32px; padding:4px 7px; justify-content:stretch; }
  .template-grid:not(.expanded) small { display:none; }
  .rules-left-rail .rule-card { padding:6px 9px; gap:4px; }
  .rule-card-top :deep(.el-checkbox) { height:24px; }
}
.template-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 6px;
}
.template-card {
  text-align: left;
  padding: 7px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #f8fafc;
  cursor: pointer;
  display: grid;
  gap: 3px;
  min-width: 0;
  box-sizing: border-box;
}
.template-card:hover:not(:disabled) {
  border-color: #2563eb;
  background: #eff6ff;
}
.template-card:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.template-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 12px;
  color: #0f172a;
  min-width: 0;
}
.template-card small {
  font-size: 11px;
  color: #64748b;
  line-height: 1.35;
  white-space: normal;
  word-break: break-word;
}
.strength-pill {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
}
.strength-pill.hard {
  background: #fee2e2;
  color: #b91c1c;
}
.strength-pill.soft {
  background: #fef3c7;
  color: #b45309;
}
.rule-list,
.conflict-list {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rule-card {
  padding: 8px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #ffffff;
  cursor: pointer;
  display: grid;
  gap: 6px;
  min-width: 0;
}
.rule-card.active {
  border-color: #2563eb;
  background: #eff6ff;
}
.rule-card.disabled {
  opacity: 0.6;
}
.rule-card-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.rule-card-top :deep(.el-tag) {
  flex-shrink: 0;
}
.rule-card-name {
  flex: 1;
  display:block;
  min-height:24px;
  padding:0;
  text-align:left;
  color:#17233d;
  background:transparent;
  border:0;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rule-card-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: #64748b;
}
.rule-card-ops {
  display: flex;
  gap: 4px;
}
.rule-card-ops button {
  border: 1px solid #cbd5e1;
  background: #ffffff;
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
  cursor: pointer;
}
.rule-card-ops button.danger {
  color: #dc2626;
}
.rules-canvas-stage {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: #ffffff;
  border: 1px solid #dbe2ee;
  border-radius: 12px;
  overflow: hidden;
}
.canvas-stage-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 12px;
  background: #f8fafc;
  border-bottom: 1px solid #e2e8f0;
  font-size: 12px;
  color: #475569;
}
.view-switch {
  display: inline-flex;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  overflow: hidden;
}
.view-switch button {
  border: none;
  background: #ffffff;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
}
.view-switch button.active {
  background: #2563eb;
  color: #ffffff;
}
.canvas-host-wrap {
  /* 将画布自身的分区导航和浮动工具限制在核对层下方。 */
  isolation:isolate;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
}
.canvas-host-wrap :deep(.venue-viewport) { min-height:0; }
.rules-view-badge {
  font-size: 12px;
  color: #475569;
  font-weight: 500;
}
.rules-legend {
  display: flex;
  gap: 14px;
  padding: 6px 12px;
  border-top: 1px solid #e2e8f0;
  background: #f8fafc;
  font-size: 11px;
  color: #475569;
}
.rules-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.rules-legend .dot {
  width: 9px;
  height: 9px;
  border-radius: 999px;
  display: inline-block;
  border: 1.5px solid transparent;
}
.rules-legend .dot.hit {
  background: #d1fae5;
  border-color: #059669;
}
.rules-legend .dot.conflict {
  background: #fee2e2;
  border-color: #dc2626;
}
.rules-legend .dot.available {
  background: #fff;
  border-color: #2563eb;
}
.rules-legend .dot.assigned {
  background: #2563eb;
  border-color: #1e40af;
}
.rules-legend .dot.locked {
  background: #f59e0b;
  border-color: #b45309;
}
/* 参数、核对名单和诊断共享一个可滚动侧栏，增加条件时画布及主操作保持原位。 */
.rules-right-rail {
  overflow-y: auto;
  scroll-padding-block: 12px;
}
.rules-right-rail .rail-section { flex: none; overflow: visible; }
.rules-right-rail .conflict-list { overflow: visible; }
.prop-form label:not(.el-checkbox) { margin: 0; min-width: 0; }
.prop-form :deep(.el-input__inner) { min-height: 0; }
.prop-form :deep(.el-input__wrapper),
.prop-form :deep(.el-select__wrapper) { min-height: 30px; }
.prop-form :deep(.el-tag__close) { width: 14px; height: 14px; min-height: 0; padding: 0; }
.prop-form :deep(.el-button), .prop-form .match-del { min-height: 28px; padding: 0 6px; }
.prop-form {
  display: grid;
  gap: 10px;
}
.prop-form label {
  display: grid;
  gap: 4px;
  font-size: 12px;
  color: #334155;
}
.prop-row-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.conflict-card {
  padding: 8px 10px;
  border: 1px solid #fecaca;
  background: #fef2f2;
  border-radius: 6px;
  display: grid;
  gap: 4px;
}
.conflict-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.conflict-msg {
  margin: 0;
  font-size: 12px;
  color: #991b1b;
}
.conflict-sug {
  margin: 0;
  font-size: 11px;
  color: #64748b;
}
.conflict-actions {
  display: flex;
  justify-content: flex-start;
  margin-top: 2px;
}
.field-tools {
  display: flex;
  gap: 6px;
}
.field-tools :deep(.el-button) {
  flex: 1;
  min-width: 0;
  margin: 0;
}
.match-builder {
  display: grid;
  gap: 6px;
  padding: 8px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
}
.match-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #475569;
}
.match-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 80px 22px;
  gap: 4px;
  align-items: center;
}
.match-row > .el-input { grid-column: 1 / 3; }
.match-row > .match-del { grid-area: 1 / 3; }
.match-del {
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #dc2626;
  border-radius: 4px;
  height: 24px;
  cursor: pointer;
}
.empty-hint {
  font-size: 12px;
  color: #94a3b8;
  padding: 8px 0;
}
</style>
