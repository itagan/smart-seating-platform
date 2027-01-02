<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton, ElCheckbox, ElDropdown, ElDropdownItem, ElDropdownMenu, ElInput, ElOption, ElSelect } from '../ep';
import { DEFAULT_VENUE_LAYERS } from '../venue-layers';
import VenueSceneViewport from '../venue/VenueSceneViewport.vue';
import { projectVenueView } from '../venue/venue-view-projection';
import type { ThreeSelection } from '../venue/venue-sdk-three-engine';
import { previewManualAssign, previewManualSwap, type ManualChangeImpact } from './manual-seating-preview';
import { diffPlanChanges } from './seating-change-trace';
import { conditionFields } from './person-fields';
import type { PlanState } from './seating-types';
import SeatLookup from './SeatLookup.vue';
import SeatingCanvas2D from './SeatingCanvas2D.vue';
import QuickAssignDialog from './QuickAssignDialog.vue';
import SeatingRightPanel from './SeatingRightPanel.vue';
import SeatingTableCardsDialog from './SeatingTableCardsDialog.vue';
import { downloadCheckInCsv, downloadSeatingCsv } from './seating-export';
import { buildDepartmentColorMap, type SeatingColorLens } from './seating-lens';
import { downloadAnnotatedSeatMapPng, downloadAnnotatedSeatMapSvg } from './seating-map-export';
import { parseBatchRosterText } from './roster-csv';
import { groupSeatsByTable, summarizeDepartmentProgress, summarizeTableSeats, type AutoAssignStrategy } from './seating-projection';
import { evaluateRuleSetConflicts } from './seating-rules';
import type { useSeatingWorkspace } from './useSeatingWorkspace';

/**
 * 新版桌面端排座工作台：
 * 左栏（方案与人员检索）+ 中栏（v2 场景 2D/3D 分座画布与计数）+ 右栏（席位/整桌操作与正式发布）。
 */
const props = defineProps<{
  workspace: ReturnType<typeof useSeatingWorkspace>;
  canEdit: boolean;
  currentDraftId?: string;
  currentDraftRevision?: number;
  currentDraftName?: string;
  eventTitle?: string;
  h5Url?: string;
}>();

const emit = defineEmits<{
  backToVenue: [];
  openRulesPlatform: [];
}>();

const peopleQuery = ref('');
const peopleFilter = ref<'all' | 'unassigned' | 'assigned'>('all');
const compactPeople = ref(false);
const deptFilter = ref('');
const newPlanName = ref('');
const carryOver = ref(true);
const quickDialog = ref<InstanceType<typeof QuickAssignDialog>>();
const autoStrategy = ref<AutoAssignStrategy | 'rule-set'>('rule-set');
const viewMode = ref<'2d' | '3d'>('2d');
const tableCardsOpen = ref(false);
const leftRailOpen = ref(true);
const rightRailOpen = ref(true);
const lastQuickAssignNotice = ref('');
const lastQuickAssignWarnings = ref<string[]>([]);

function syncSeatingRailsForViewport() {
  if (typeof window !== 'undefined' && window.innerWidth <= 1100 && leftRailOpen.value && rightRailOpen.value) {
    leftRailOpen.value = false;
  }
}

function toggleLeftRail() {
  const next = !leftRailOpen.value;
  leftRailOpen.value = next;
  if (next && typeof window !== 'undefined' && window.innerWidth <= 1100) {
    rightRailOpen.value = false;
  }
}

function toggleRightRail() {
  const next = !rightRailOpen.value;
  rightRailOpen.value = next;
  if (next && typeof window !== 'undefined' && window.innerWidth <= 1100) {
    leftRailOpen.value = false;
  }
}

const colorLens = ref<SeatingColorLens>('status');
const fastDragSwap = ref(false);
const departmentColors = computed(() => buildDepartmentColorMap(props.workspace.peopleList.value));

async function handleMoreCommand(command: string) {
  if (!activePlan.value || !projection.value) return;
  if (command === 'csv') {
    downloadSeatingCsv(activePlan.value, projection.value);
  } else if (command === 'checkin') {
    downloadCheckInCsv(activePlan.value, projection.value);
  } else if (command === 'map-svg') {
    downloadAnnotatedSeatMapSvg(activePlan.value, projection.value, {
      eventTitle: props.eventTitle,
      colorLens: colorLens.value,
      departmentColors: departmentColors.value,
    });
  } else if (command === 'map-png') {
    try {
      await downloadAnnotatedSeatMapPng(activePlan.value, projection.value, {
        eventTitle: props.eventTitle,
        colorLens: colorLens.value,
        departmentColors: departmentColors.value,
      });
    } catch (err) {
      props.workspace.error.value = err instanceof Error ? err.message : '导出高清 PNG 排座图失败';
    }
  } else if (command === 'cards') {
    tableCardsOpen.value = true;
  }
}
/** 点选空席直接指派：选中未排人员后，点击空闲席位立即排入并自动跳至下一位未排人员。 */
const quickAssignMode = ref(true);
const PEOPLE_PAGE_SIZE = 120;
const peopleVisibleLimit = ref(PEOPLE_PAGE_SIZE);

const projection = computed(() => props.workspace.projection.value);
const activePlan = computed(() => props.workspace.activePlan.value);
const selectedSeat = computed(() => props.workspace.selectedSeat.value);
const selectedPerson = computed(() => props.workspace.selectedPerson.value);
const swapSourceSeatId = computed(() => props.workspace.swapSourceSeatId.value);

const draftOutdated = computed(() =>
  !!activePlan.value
  && !!props.currentDraftId
  && props.currentDraftId === activePlan.value.draftId
  && !!props.currentDraftRevision
  && props.currentDraftRevision > activePlan.value.draftRevision,
);
const draftSwitched = computed(() =>
  !!activePlan.value
  && !!props.currentDraftId
  && props.currentDraftId !== activePlan.value.draftId,
);
/** 当按部门筛选或输入搜索关键词时，自动收集对应已排人员席位 ID，联动 2D 画布批量高亮。 */
const highlightedSeatIds = computed(() => {
  const proj = projection.value;
  if (!proj) return [] as string[];
  const q = peopleQuery.value.trim().toLowerCase();
  if (!deptFilter.value && !q) return [] as string[];
  const ids: string[] = [];
  for (const p of props.workspace.peopleList.value) {
    const matchDept = !deptFilter.value || p.department.trim() === deptFilter.value;
    const matchQuery = !q
      || p.name.toLowerCase().includes(q)
      || p.externalId.toLowerCase().includes(q)
      || p.department.toLowerCase().includes(q)
      || p.title.toLowerCase().includes(q);
    if (!matchDept || !matchQuery) continue;
    const seat = proj.seatByPersonId.get(p.personId);
    if (seat) ids.push(seat.seatId);
  }
  return ids;
});

const departments = computed(() => {
  const set = new Set<string>();
  for (const person of props.workspace.peopleList.value) {
    if (person.department.trim()) set.add(person.department.trim());
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'));
});

const selectedTableSummary = computed(() =>
  selectedSeat.value && projection.value
    ? summarizeTableSeats(projection.value, selectedSeat.value.entityId)
    : null,
);
const tableCardGroups = computed(() => (projection.value ? groupSeatsByTable(projection.value) : []));
const ruleConflicts = computed(() =>
  projection.value
    ? evaluateRuleSetConflicts(projection.value, props.workspace.ruleSetV1.value, activePlan.value?.document)
    : [],
);
const conflictEntityIds = computed(() => {
  const proj = projection.value;
  if (!proj || !ruleConflicts.value.length) return [];
  const ids = new Set<string>();
  for (const issue of ruleConflicts.value) {
    if (issue.seatId) {
      const s = proj.seatsById.get(issue.seatId);
      if (s) ids.add(s.entityId);
    }
  }
  return Array.from(ids);
});
const lockedOccupiedCount = computed(() =>
  projection.value ? projection.value.seats.filter(s => !s.disabled && s.locked && !!s.person).length : 0,
);
const lockedEmptyCount = computed(() =>
  projection.value ? projection.value.seats.filter(s => !s.disabled && s.locked && !s.person).length : 0,
);
const quickAssignPersonName = computed(() => {
  if (!quickAssignMode.value || !props.canEdit || viewMode.value !== '2d') return undefined;
  const p = selectedPerson.value;
  if (!p || !projection.value) return undefined;
  if (projection.value.seatByPersonId.has(p.personId)) return undefined;
  if (p.status === 'ABSENT' || p.status === 'CANCELLED') return undefined;
  return p.name;
});
const addPersonOpen = ref(false);
const tempPerson = ref({
  name: '',
  externalId: '',
  department: '',
  title: '',
  vipLevel: 'STANDARD',
  status: 'CONFIRMED',
  customFields: {} as Record<string, string>,
});
const registeredCustomCols = computed(() =>
  conditionFields(props.workspace.peopleList.value)
    .filter(f => f.id.startsWith('custom:'))
    .map(f => f.name),
);
function openAddPerson() {
  props.workspace.swapSourceSeatId.value = undefined;
  tempPerson.value = {
    name: '',
    externalId: `TEMP-${String(Date.now()).slice(-4)}`,
    department: '',
    title: '',
    vipLevel: 'STANDARD',
    status: 'CONFIRMED',
    customFields: {},
  };
  addPersonOpen.value = true;
}

const batchImportOpen = ref(false);
const batchImportText = ref('');
const batchImportMode = ref<'skip' | 'upsert'>('skip');
const batchImporting = ref(false);
const batchImportProgress = ref('');
const batchImportResult = ref('');
const batchCsvInputRef = ref<HTMLInputElement>();
const batchIdSuffix = ref('');

const parsedBatchRoster = computed(() =>
  parseBatchRosterText(batchImportText.value, {
    existingExternalIds: new Set(props.workspace.peopleList.value.map(p => p.externalId.trim().toLowerCase())),
    registeredCustomColumns: registeredCustomCols.value,
    mode: batchImportMode.value,
    idSuffix: batchIdSuffix.value,
  }),
);
const parsedBatchPeople = computed(() => parsedBatchRoster.value.rows);
const validBatchPeople = computed(() => parsedBatchPeople.value.filter(r => !r.error));

const editPersonOpen = ref(false);
const editPersonTargetId = ref('');
const editPersonForm = ref({
  name: '',
  externalId: '',
  department: '',
  title: '',
  vipLevel: 'STANDARD',
  status: 'CONFIRMED',
  customFields: {} as Record<string, string>,
});
const deletePersonConfirmOpen = ref(false);
const deletePersonTarget = shallowRef<{ personId: string; name: string; externalId: string } | null>(null);

function openEditPerson(person: { personId: string; name: string; externalId: string; department: string; title: string; vipLevel: string; status: string; customFields?: Readonly<Record<string, string>> }) {
  props.workspace.error.value = '';
  editPersonTargetId.value = person.personId;
  const cf: Record<string, string> = {};
  for (const col of registeredCustomCols.value) {
    cf[col] = person.customFields?.[col] ?? '';
  }
  editPersonForm.value = {
    name: person.name,
    externalId: person.externalId,
    department: person.department,
    title: person.title,
    vipLevel: person.vipLevel === 'NONE' || person.vipLevel === 'VIP' ? person.vipLevel : 'STANDARD',
    status: person.status === 'ABSENT' || person.status === 'CANCELLED' ? person.status : 'CONFIRMED',
    customFields: cf,
  };
  editPersonOpen.value = true;
}

async function submitEditPerson() {
  const form = editPersonForm.value;
  if (!editPersonTargetId.value || !form.name.trim() || !form.externalId.trim() || props.workspace.busy.value) return;
  const res = await props.workspace.updatePerson(editPersonTargetId.value, {
    externalId: form.externalId.trim(),
    name: form.name.trim(),
    department: form.department.trim(),
    title: form.title.trim(),
    vipLevel: form.vipLevel,
    status: form.status,
    customFields: registeredCustomCols.value.length ? form.customFields : undefined,
  });
  if (res) editPersonOpen.value = false;
}

function openDeletePerson(person: { personId: string; name: string; externalId: string }) {
  props.workspace.error.value = '';
  deletePersonTarget.value = person;
  deletePersonConfirmOpen.value = true;
}

async function confirmDeletePerson() {
  const target = deletePersonTarget.value;
  if (!target || props.workspace.busy.value) return;
  const ok = await props.workspace.deletePerson(target.personId, target.name);
  if (ok) {
    deletePersonConfirmOpen.value = false;
    deletePersonTarget.value = null;
  }
}

function openBatchImport() {
  props.workspace.swapSourceSeatId.value = undefined;
  batchImportText.value = '';
  batchImportMode.value = 'skip';
  batchIdSuffix.value = String(Date.now()).slice(-4);
  batchImportProgress.value = '';
  batchImportResult.value = '';
  batchImportHadError.value = false;
  batchImportOpen.value = true;
}

function fillSampleBatchImport() {
  const stamp = String(Date.now()).slice(-3);
  batchImportText.value = [
    '姓名,编号,部门,职务,等级,状态',
    `王敏,IMP-${stamp}1,研发中心,架构师,普通,CONFIRMED`,
    `李明,IMP-${stamp}2,市场商务,"总监, 华东",VIP,CONFIRMED`,
    `陈静,,会务支持,统筹,普通,CONFIRMED`,
  ].join('\n');
}

function downloadBatchCsvTemplate() {
  const header = ['姓名', '编号', '部门', '职务', '等级', '状态', ...registeredCustomCols.value].join(',');
  const csv = '\uFEFF' + [
    header,
    ['张三', 'P-001', '研发中心', '工程师', '普通', 'CONFIRMED', ...registeredCustomCols.value.map(() => '')].join(','),
    ['李四', 'P-002', '市场商务', '总监', 'VIP', 'CONFIRMED', ...registeredCustomCols.value.map(() => '')].join(','),
  ].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = '参会人员导入模板.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function onBatchCsvSelected(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === 'string') {
      batchImportText.value = reader.result;
    }
  };
  reader.readAsText(file);
}

const batchImportHadError = ref(false);

async function submitBatchImport() {
  const list = validBatchPeople.value;
  if (!list.length || batchImporting.value || props.workspace.busy.value) return;
  batchImporting.value = true;
  batchImportResult.value = '';
  batchImportHadError.value = false;
  batchImportProgress.value = `正在原子提交 ${list.length} 位人员…`;
  try {
    const reply = await props.workspace.batchImportPeople(
      batchImportMode.value,
      list.map(row => ({
        externalId: row.externalId,
        name: row.name,
        department: row.department,
        title: row.title,
        vipLevel: row.vipLevel,
        status: row.status,
        customFields: Object.keys(row.customFields).length ? row.customFields : undefined,
      })),
    );
    batchImportProgress.value = '';
    if (!reply) {
      batchImportHadError.value = true;
      batchImportResult.value = props.workspace.error.value || '批量导入未完成，请核对错误后重试。';
      return;
    }
    batchImportResult.value = `导入成功：新增 ${reply.createdCount} 人 · 更新 ${reply.updatedCount} 人 · 跳过 ${reply.skippedCount} 人。`;
    batchImportOpen.value = false;
  } finally {
    batchImporting.value = false;
    batchImportProgress.value = '';
  }
}
async function submitTempPerson() {
  const form = tempPerson.value;
  if (!form.name.trim() || !form.externalId.trim() || props.workspace.busy.value) return;
  const created = await props.workspace.addTemporaryPerson({
    externalId: form.externalId.trim(),
    name: form.name.trim(),
    department: form.department.trim(),
    title: form.title.trim(),
    vipLevel: form.vipLevel,
    status: form.status,
    customFields: form.customFields,
  });
  if (created) addPersonOpen.value = false;
}

const traceOpen = ref(false);
const sessionBaseline = shallowRef<{ planId: string; assignments: PlanState['assignments'] } | null>(null);
watch(
  () => activePlan.value?.planId,
  planId => {
    traceOpen.value = false;
    sessionBaseline.value = planId && activePlan.value
      ? { planId, assignments: [...activePlan.value.assignments] }
      : null;
  },
  { immediate: true, flush: 'sync' },
);
function resetTraceBaseline() {
  if (!activePlan.value) return;
  sessionBaseline.value = { planId: activePlan.value.planId, assignments: [...activePlan.value.assignments] };
}
const changeTrace = computed(() =>
  projection.value && activePlan.value && sessionBaseline.value?.planId === activePlan.value.planId
    ? diffPlanChanges(sessionBaseline.value.assignments, projection.value, activePlan.value.people, ruleConflicts.value)
    : null,
);

/**
 * 3D 场景投影仅随方案几何文档变化而重算；席位点选高亮由 threeSelection 增量同步，
 * 避免 2D 排座高频点选触发全场 3D 视图重投影，同时保持 3D 切换按钮可用。
 */
const sceneView3D = computed(() => {
  if (!activePlan.value) return undefined;
  const doc = activePlan.value.document;
  return projectVenueView({
    room: doc.room,
    entities: doc.entities,
    features: doc.features,
  });
});

const threeSelection = computed<ThreeSelection>(() => {
  const seats = projection.value?.seats ?? [];
  return {
    entityId: selectedSeat.value?.entityId,
    entityIds: selectedSeat.value ? [selectedSeat.value.entityId] : [],
    seatId: selectedSeat.value?.seatId,
    enabled: true,
    occupiedSeats: seats.filter(s => !!s.person && !s.locked && !s.disabled).map(s => s.seatId),
    lockedSeats: seats.filter(s => s.locked && !s.disabled).map(s => s.seatId),
    disabledSeats: seats.filter(s => s.disabled).map(s => s.seatId),
  };
});

function selectFromThree(payload: { entityId: string; seatId?: string } | { featureId: string }) {
  if ('seatId' in payload && payload.seatId) {
    handleSeatClick(payload.seatId);
    return;
  }
  if ('entityId' in payload && projection.value) {
    const firstSeat = projection.value.seats.find(item => item.entityId === payload.entityId);
    if (firstSeat) handleSeatClick(firstSeat.seatId);
  }
}

const departmentProgress = computed(() =>
  projection.value ? summarizeDepartmentProgress(props.workspace.peopleList.value, projection.value) : [],
);

const filteredPeople = computed(() => {
  const proj = projection.value;
  const list = props.workspace.peopleList.value;
  const q = peopleQuery.value.trim().toLocaleLowerCase();
  return list.filter(person => {
    const assigned = proj ? proj.seatByPersonId.has(person.personId) : false;
    if (peopleFilter.value === 'unassigned' && assigned) return false;
    if (peopleFilter.value === 'assigned' && !assigned) return false;
    if (deptFilter.value && (person.department.trim() || '未分部门') !== deptFilter.value) return false;
    if (!q) return true;
    return `${person.name} ${person.department} ${person.title} ${person.externalId}`.toLocaleLowerCase().includes(q);
  });
});

watch([peopleQuery, peopleFilter, deptFilter], () => {
  peopleVisibleLimit.value = PEOPLE_PAGE_SIZE;
});

const visiblePeople = computed(() => filteredPeople.value.slice(0, peopleVisibleLimit.value));
const remainingPeopleCount = computed(() => Math.max(0, filteredPeople.value.length - visiblePeople.value.length));

function isEditableInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function onWorkspaceKeyDown(event: KeyboardEvent) {
  // 核对补排时不能让删除、撤销或 Esc 穿透到背景方案。
  if (event.target instanceof Element && event.target.closest('[role=dialog]')) return;
  if (event.defaultPrevented || event.isComposing || isEditableInputTarget(event.target)) return;
  if (event.key === 'Escape') {
    if (swapSourceSeatId.value) {
      props.workspace.swapSourceSeatId.value = undefined;
      props.workspace.message.value = '已取消席位互换。';
      return;
    }
    if (selectedPerson.value) {
      props.workspace.selectedPersonId.value = undefined;
      return;
    }
  }
  if (!props.canEdit || props.workspace.busy.value) return;

  const isMod = event.metaKey || event.ctrlKey;
  if (isMod && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    void replayByKeyboard(event.shiftKey);
    return;
  }
  if (isMod && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    void replayByKeyboard(true);
    return;
  }
  if (event.key === 'Delete' && selectedSeat.value?.person && !selectedSeat.value.locked) {
    event.preventDefault();
    void props.workspace.unassignSeat(selectedSeat.value.seatId);
  }
}

onMounted(() => {
  syncSeatingRailsForViewport();
  window.addEventListener('resize', syncSeatingRailsForViewport);
  window.addEventListener('keydown', onWorkspaceKeyDown);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', syncSeatingRailsForViewport);
  window.removeEventListener('keydown', onWorkspaceKeyDown);
});

const highlightedSeatId = computed(() => {
  if (!selectedPerson.value || !projection.value) return undefined;
  return projection.value.seatByPersonId.get(selectedPerson.value.personId)?.seatId;
});

const peopleList = ref<HTMLElement>();
const peopleSearch = ref<InstanceType<typeof ElInput>>();
const seatLookup = ref<InstanceType<typeof SeatLookup>>();
const seatCanvas = ref<InstanceType<typeof SeatingCanvas2D>>();
const seatPanel = ref<InstanceType<typeof SeatingRightPanel>>();
const errorBanner = ref<HTMLElement>();

/** 人员搜索保留 Tab 路径，同时允许从输入框直接下移到首条结果。 */
function focusFirstPerson(event:Event) {
  if (event instanceof KeyboardEvent && event.isComposing) return;
  const first = peopleList.value?.querySelector<HTMLButtonElement>('.person-row');
  if (first) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * 检索选择只定位，保留已选人员。即便打开点选即排也必须再次确认。
 * 中止尚未提交的互换，避免下一次点击意外沿用之前的来源。
 */
async function locateSeat(id:string) {
  if (!projection.value?.seatsById.has(id)) return;
  if (swapSourceSeatId.value && props.canEdit && swapSourceSeatId.value !== id) {
    openSwapPreview(swapSourceSeatId.value, id);
    return;
  }
  props.workspace.swapSourceSeatId.value = undefined;
  props.workspace.selectedSeatId.value = id;
  await nextTick();
  if (viewMode.value === '2d') seatCanvas.value?.locateSelection();
  seatPanel.value?.focusSelection();
}

/** 错误优先聚焦可执行的恢复入口，重读完成后按新状态核对，不自动重发写入。 */
async function focusOutcome() {
  await nextTick();
  const banner = errorBanner.value;
  if (banner) (banner.querySelector<HTMLButtonElement>('button:enabled') ?? banner).focus();
  else if (selectedSeat.value) seatPanel.value?.focusSelection();
  else seatLookup.value?.focus();
}

/** 撤销后原操作按钮可能从 DOM 移除，返回最新席位状态，防止焦点掉到页面开头。 */
async function replayByKeyboard(redo:boolean) {
  const workspace = props.workspace;
  if (!(redo ? workspace.canRedo.value : workspace.canUndo.value)) return;
  workspace.swapSourceSeatId.value = undefined;
  if (redo) await workspace.redoLastAction();
  else await workspace.undoLastAction();
  await focusOutcome();
}

async function recoverSelection() {
  if (props.workspace.pendingCommandId.value) await props.workspace.lookupPendingCommand();
  else if (activePlan.value) await props.workspace.openPlan(activePlan.value.planId);
  await focusOutcome();
}

function selectPerson(personId: string, event:MouseEvent) {
  const seat = projection.value?.seatByPersonId.get(personId);
  if (swapSourceSeatId.value && props.canEdit && seat) {
    if (seat.seatId === swapSourceSeatId.value) {
      props.workspace.swapSourceSeatId.value = undefined;
      return;
    }
    openSwapPreview(swapSourceSeatId.value, seat.seatId);
    return;
  }
  if (props.workspace.selectedPersonId.value === personId) {
    props.workspace.selectedPersonId.value = undefined;
    return;
  }
  props.workspace.selectedPersonId.value = personId;
  props.workspace.selectedSeatId.value = seat ? seat.seatId : undefined;
  if (event.detail === 0) {
    if (seat) void locateSeat(seat.seatId);
    else seatLookup.value?.focus();
  }
}

const pendingSwap = shallowRef<{ seatA: string; seatB: string; impact: ManualChangeImpact } | null>(null);
watch(
  [activePlan, () => props.workspace.ruleSetV1.value, () => props.canEdit],
  () => { pendingSwap.value = null; },
  { flush: 'sync' },
);

function openSwapPreview(seatA: string, seatB: string) {
  if (!activePlan.value || !projection.value || !props.canEdit || props.workspace.busy.value) return;
  if (!props.workspace.pendingCommandId.value && !props.workspace.conflictNeedsReload.value) {
    props.workspace.error.value = '';
  }
  const impact = previewManualSwap(
    activePlan.value,
    projection.value,
    props.workspace.ruleSetV1.value,
    seatA,
    seatB,
  );
  pendingSwap.value = { seatA, seatB, impact };
}

async function confirmSwapPreview() {
  const current = pendingSwap.value;
  if (!current || current.impact.blockedReason || !props.canEdit || props.workspace.busy.value) return;
  const ok = await props.workspace.swapSeats(current.seatA, current.seatB);
  if (ok || props.workspace.conflictNeedsReload.value) {
    pendingSwap.value = null;
  }
}

function cancelSwapPreview() {
  pendingSwap.value = null;
  props.workspace.swapSourceSeatId.value = undefined;
}

async function handleSeatClick(seatId: string) {
  if (swapSourceSeatId.value && props.canEdit) {
    if (swapSourceSeatId.value === seatId) {
      props.workspace.swapSourceSeatId.value = undefined;
      return;
    }
    openSwapPreview(swapSourceSeatId.value, seatId);
    return;
  }
  const seat = projection.value?.seatsById.get(seatId);
  props.workspace.selectedSeatId.value = seatId;

  // 点选即排：仅当开启快速指派、当前选中人员未排座、且目标席位空闲可用时一步完成排座。
  if (
    quickAssignMode.value
    && props.canEdit
    && !props.workspace.busy.value
    && activePlan.value
    && selectedPerson.value
    && projection.value
    && !projection.value.seatByPersonId.has(selectedPerson.value.personId)
    && seat
    && !seat.person
    && !seat.locked
    && !seat.disabled
  ) {
    const impact = previewManualAssign(
      activePlan.value,
      projection.value,
      props.workspace.ruleSetV1.value,
      selectedPerson.value.personId,
      seatId,
    );
    if (impact.blockedReason) {
      props.workspace.error.value = impact.blockedReason;
      return;
    }
    const assignedPerson = selectedPerson.value;
    const assignedPersonId = assignedPerson.personId;
    const ok = await props.workspace.assignPersonToSeat(assignedPersonId, seatId);
    if (ok) {
      const nextIdx = filteredPeople.value.findIndex(
        p => p.personId !== assignedPersonId && !projection.value?.seatByPersonId.has(p.personId),
      );
      const nextUnassigned = nextIdx >= 0 ? filteredPeople.value[nextIdx] : undefined;
      props.workspace.selectedPersonId.value = nextUnassigned?.personId;
      lastQuickAssignWarnings.value = impact.softWarnings.map(w => `${w.ruleName}（${w.message}）`);
      lastQuickAssignNotice.value = nextUnassigned
        ? `已排入「${assignedPerson.name}」→ ${seat.entityName}·${seat.code}｜继续为「${nextUnassigned.name}」点选空席`
        : `已排入「${assignedPerson.name}」→ ${seat.entityName}·${seat.code}｜当前列表已全部排完`;
      if (nextIdx >= peopleVisibleLimit.value) {
        peopleVisibleLimit.value = nextIdx + 20;
      }
      if (nextUnassigned) {
        await nextTick();
        const row = peopleList.value?.querySelector<HTMLElement>('.person-row.selected');
        row?.scrollIntoView({ block: 'nearest' });
      }
    }
    return;
  }

  if (seat?.person) {
    props.workspace.selectedPersonId.value = seat.person.personId;
  }
}

async function createFromCurrentDraft() {
  if (!props.currentDraftId) return;
  const fallback = `${props.currentDraftName || '当前会场'} · 排座方案`;
  const created = await props.workspace.createPlanFromDraft(
    props.currentDraftId,
    newPlanName.value.trim() || fallback,
    carryOver.value,
  );
  if (created) newPlanName.value = '';
}

function onPersonDragStart(event: DragEvent, personId: string) {
  const p = props.workspace.peopleList.value.find(item => item.personId === personId);
  if (
    !props.canEdit
    || !activePlan.value
    || projection.value?.seatByPersonId.has(personId)
    || p?.status === 'ABSENT'
    || p?.status === 'CANCELLED'
  ) {
    event.preventDefault();
    return;
  }
  event.dataTransfer?.setData('application/x-seating-person', personId);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  props.workspace.selectedPersonId.value = personId;
}

function handleDropRejected(reason: string) {
  props.workspace.error.value = reason;
}

async function handleDropPerson(personId: string, seatId: string) {
  if (!props.canEdit || props.workspace.busy.value || !activePlan.value || !projection.value) return;
  const impact = previewManualAssign(
    activePlan.value,
    projection.value,
    props.workspace.ruleSetV1.value,
    personId,
    seatId,
  );
  if (impact.blockedReason) {
    props.workspace.selectedSeatId.value = seatId;
    props.workspace.selectedPersonId.value = personId;
    props.workspace.error.value = impact.blockedReason;
    return;
  }
  await props.workspace.assignPersonToSeat(personId, seatId);
}

async function handleDragSwap(seatA: string, seatB: string) {
  if (!props.canEdit || props.workspace.busy.value) return;
  if (fastDragSwap.value && activePlan.value && projection.value) {
    const impact = previewManualSwap(
      activePlan.value,
      projection.value,
      props.workspace.ruleSetV1.value,
      seatA,
      seatB,
    );
    if (!impact.blockedReason && impact.softWarnings.length === 0) {
      const ok = await props.workspace.swapSeats(seatA, seatB);
      if (ok) {
        lastQuickAssignNotice.value = '已直接完成无冲突换座（可按 Ctrl/Cmd+Z 撤销）。';
        lastQuickAssignWarnings.value = [];
      }
      return;
    }
  }
  openSwapPreview(seatA, seatB);
}
</script>

<template>
  <div class="seating-workbench" :class="{ 'left-collapsed': !leftRailOpen, 'right-collapsed': !rightRailOpen }" aria-label="新版排座工作台">
    <aside v-show="leftRailOpen" class="seating-left" aria-label="排座方案与人员清单">
      <section class="seating-card">
        <div class="card-head">
          <h2>排座方案</h2>
          <ElButton size="small" :disabled="workspace.busy.value" @click="workspace.refreshOverview()">刷新</ElButton>
        </div>
        <ElSelect v-if="workspace.plans.value.length" :model-value="activePlan?.planId || ''"
                  aria-label="选择排座方案" placeholder="选择排座方案"
                  :disabled="workspace.busy.value"
                  @change="id => workspace.openPlan(String(id))">
          <ElOption v-for="plan in workspace.plans.value" :key="plan.planId" :value="plan.planId"
                    :label="`${plan.name}（${plan.assignedCount}/${plan.totalSeats}席 · r${plan.planRevision}）`" />
        </ElSelect>
        <p v-else class="hint">当前活动暂无排座方案，请从会场草稿生成。</p>

        <template v-if="canEdit && currentDraftId">
          <details v-if="activePlan" class="advanced-plan-details">
            <summary>绑定新版草稿或新建方案…</summary>
            <div class="create-plan-box">
              <small class="hint">
                当前方案会场：{{ activePlan.document.room.name }}（草稿 r{{ activePlan.draftRevision }}）
              </small>
              <small class="hint">
                会场搭建草稿：{{ currentDraftName || currentDraftId }}（修订 r{{ currentDraftRevision ?? '-' }}）
              </small>
              <ElInput v-model="newPlanName" size="small" placeholder="新方案名称（可选）" :disabled="workspace.busy.value" />
              <ElCheckbox v-model="carryOver" :disabled="workspace.busy.value">保留同席位已有分配</ElCheckbox>
              <ElButton type="primary" size="small" :disabled="workspace.busy.value" @click="createFromCurrentDraft">
                绑定当前草稿新建方案
              </ElButton>
            </div>
          </details>
          <div v-else class="create-plan-box">
            <small class="hint">
              会场搭建草稿：{{ currentDraftName || currentDraftId }}（修订 r{{ currentDraftRevision ?? '-' }}）
            </small>
            <ElInput v-model="newPlanName" size="small" placeholder="新方案名称（可选）" :disabled="workspace.busy.value" />
            <ElCheckbox v-model="carryOver" :disabled="workspace.busy.value">保留同席位已有分配</ElCheckbox>
            <ElButton type="primary" size="small" :disabled="workspace.busy.value" @click="createFromCurrentDraft">
              绑定当前草稿新建方案
            </ElButton>
          </div>
        </template>
        <ElButton v-else-if="canEdit" size="small" @click="emit('backToVenue')">前往会场搭建选择草稿</ElButton>
      </section>

      <section class="seating-card people-card">
        <div class="card-head">
          <h2>人员 · {{ filteredPeople.length }}</h2>
          <div v-if="canEdit && activePlan" class="people-action-row">
            <ElButton size="small" :disabled="workspace.busy.value" @click="openAddPerson">临时补人</ElButton>
            <ElButton size="small" :disabled="workspace.busy.value" @click="openBatchImport">批量导入</ElButton>
          </div>
        </div>
        <div class="filter-pills" role="group" aria-label="人员状态筛选">
          <ElButton size="small" :aria-pressed="peopleFilter === 'all'" @click="peopleFilter = 'all'">全部</ElButton>
          <ElButton size="small" :aria-pressed="peopleFilter === 'unassigned'" @click="peopleFilter = 'unassigned'">未排</ElButton>
          <ElButton size="small" :aria-pressed="peopleFilter === 'assigned'" @click="peopleFilter = 'assigned'">已排</ElButton>
          <ElButton size="small" :aria-pressed="compactPeople" @click="compactPeople = !compactPeople">紧凑</ElButton>
        </div>
        <ElInput ref="peopleSearch" v-model="peopleQuery" size="small" aria-label="查找人员"
          placeholder="姓名、编号、部门 · ↓ 选人" clearable @keydown.down="focusFirstPerson" />
        <div v-if="departmentProgress.length > 1" class="dept-progress-bar" role="group" aria-label="按部门筛选排座进度">
          <button v-for="dept in departmentProgress" :key="dept.department" type="button"
                  class="dept-pill" :class="{ active: deptFilter === dept.department, complete: dept.unassigned === 0 }"
                  :aria-pressed="deptFilter === dept.department"
                  @click="deptFilter = deptFilter === dept.department ? '' : dept.department">
            <span>{{ dept.department }}</span>
            <small>{{ dept.assigned }}/{{ dept.total }}</small>
          </button>
        </div>
        <ul ref="peopleList" class="people-list" :class="{ compact: compactPeople }" @keydown.esc.stop="peopleSearch?.focus()">
          <li v-for="person in visiblePeople" :key="person.personId" class="person-item-wrap">
            <button type="button" class="person-row"
                    :class="{ selected: workspace.selectedPersonId.value === person.personId, 'is-inactive': person.status === 'ABSENT' || person.status === 'CANCELLED' }"
                    :draggable="canEdit && !!activePlan && !projection?.seatByPersonId.has(person.personId) && person.status !== 'ABSENT' && person.status !== 'CANCELLED'"
                    @dragstart="onPersonDragStart($event, person.personId)"
                    :aria-pressed="workspace.selectedPersonId.value === person.personId"
                    @click="selectPerson(person.personId,$event)">
              <span class="person-main">
                <strong>{{ person.name }}<small v-if="person.externalId" class="person-ext"> · {{ person.externalId }}</small></strong>
                <small v-if="person.status === 'ABSENT' || person.status === 'CANCELLED'" class="inactive-tag">{{ person.status === 'ABSENT' ? '缺席' : '已取消' }}</small>
                <small v-else-if="person.vipLevel && person.vipLevel !== 'NONE' && person.vipLevel !== 'STANDARD'" class="vip-tag">{{ person.vipLevel }}</small>
              </span>
              <span class="person-sub-row">
                <small class="person-meta">{{ person.department || '未分部门' }} · {{ person.title || '参会人' }}</small>
                <small class="person-seat" :class="{ assigned: projection?.seatByPersonId.has(person.personId) }">
                  {{ projection?.seatByPersonId.get(person.personId)
                    ? `${projection.seatByPersonId.get(person.personId)!.entityName} · ${projection.seatByPersonId.get(person.personId)!.code}`
                    : '未排' }}
                </small>
              </span>
            </button>
            <div v-if="canEdit && activePlan" class="person-row-ops">
              <button type="button" class="mini-op-btn" :title="`编辑 ${person.name}`" :disabled="workspace.busy.value"
                      @click.stop="openEditPerson(person)">编辑</button>
              <button type="button" class="mini-op-btn danger" :title="`删除 ${person.name}`" :disabled="workspace.busy.value"
                      @click.stop="openDeletePerson(person)">删除</button>
            </div>
          </li>
          <li v-if="remainingPeopleCount > 0" class="people-more-row">
            <ElButton size="small" plain @click="peopleVisibleLimit += PEOPLE_PAGE_SIZE">
              显示更多（还有 {{ remainingPeopleCount }} 人）
            </ElButton>
          </li>
        </ul>
      </section>
    </aside>

    <main class="seating-center" aria-label="2D 分座画布区">
      <div class="seating-toolbar">
        <div v-if="projection" class="seating-stats">
          <ElButton size="small" class="rail-toggle-btn" :aria-pressed="leftRailOpen" @click="toggleLeftRail">{{ leftRailOpen ? '收起人员' : '人员' }}</ElButton>
          <span><strong>{{ activePlan?.name }}</strong>（r{{ activePlan?.planRevision }}）</span>
          <span>总席 {{ projection.counts.totalSeats }}</span>
          <span class="stat-ok" :title="lockedOccupiedCount ? `含 ${lockedOccupiedCount} 席已锁定入座` : undefined">已排 {{ projection.counts.assignedSeats }}{{ lockedOccupiedCount ? `（锁${lockedOccupiedCount}）` : '' }}</span>
          <span>可用 {{ projection.counts.availableSeats }}</span>
          <span :title="`已锁定入座 ${lockedOccupiedCount} + 锁定空席 ${lockedEmptyCount}`">锁定 {{ projection.counts.lockedSeats }}{{ lockedEmptyCount ? `（空${lockedEmptyCount}）` : '' }}</span>
          <span>不可用 {{ projection.counts.disabledSeats }}</span>
          <span>未排 {{ projection.counts.unassignedPeople }}</span>
        </div>
        <div class="seating-toolbar-actions">
          <ElCheckbox v-if="canEdit && activePlan" v-model="quickAssignMode" size="small"
                      title="选中未排人员后，点击画布空席立即安排并自动跳至下一位">
            点选空席即排
          </ElCheckbox>
          <ElCheckbox v-if="canEdit && activePlan" v-model="fastDragSwap" size="small"
                      title="开启后，无硬阻断与软提醒的拖拽换座直接生效（可通过撤销撤回）">
            直换免确认
          </ElCheckbox>
          <ElSelect v-if="activePlan && projection" v-model="colorLens" size="small" class="lens-select" aria-label="画布染色视图">
            <ElOption value="status" label="染色：状态" />
            <ElOption value="department" label="染色：部门" />
            <ElOption value="vip" label="染色：VIP" />
          </ElSelect>
          <ElButton v-if="canEdit && activePlan" size="small"
                    :disabled="!workspace.canUndo.value"
                    :title="workspace.lastUndoLabel.value ? `撤销：${workspace.lastUndoLabel.value}（Ctrl/Cmd+Z）` : '暂无可撤销操作'"
                    @click="workspace.swapSourceSeatId.value = undefined; workspace.undoLastAction()">
            撤销
          </ElButton>
          <ElButton v-if="canEdit && activePlan" size="small"
                    :disabled="!workspace.canRedo.value"
                    :title="workspace.lastRedoLabel.value ? `重做：${workspace.lastRedoLabel.value}（Ctrl/Cmd+Shift+Z）` : '暂无可重做操作'"
                    @click="workspace.swapSourceSeatId.value = undefined; workspace.redoLastAction()">
            重做
          </ElButton>
          <ElSelect v-if="canEdit && activePlan" v-model="autoStrategy" size="small" class="strategy-select" aria-label="智能补排策略">
            <ElOption value="rule-set" label="按规则编排分座" />
            <ElOption value="vip-first" label="VIP 优先前排" />
            <ElOption value="department-cluster" label="同部门同桌聚拢" />
          </ElSelect>
          <ElButton v-if="canEdit && activePlan" type="primary" size="small"
                    :disabled="autoStrategy === 'rule-set' ? workspace.busy.value : (workspace.busy.value || !projection?.counts.unassignedPeople || !projection?.counts.availableSeats)"
                    @click="autoStrategy === 'rule-set' ? emit('openRulesPlatform') : quickDialog?.preview({strategy:autoStrategy})">
            {{ autoStrategy === 'rule-set' ? '前往规则试排' : '预览智能补排' }}
          </ElButton>
          <ElButton v-if="activePlan && projection" size="small"
                    :type="ruleConflicts.length ? 'warning' : 'primary'"
                    plain
                    @click="emit('openRulesPlatform')">
            {{ ruleConflicts.length ? `规则编排 · 冲突 ${ruleConflicts.length}` : '规则编排' }}
          </ElButton>
          <ElButton v-if="activePlan && projection" size="small"
                    :type="changeTrace?.hasSeatChanges ? 'primary' : 'default'" plain
                    @click="traceOpen = true">
            {{ changeTrace?.hasSeatChanges
              ? `变更 +${changeTrace.added.length}/换${changeTrace.moved.length}/退${changeTrace.returned.length}`
              : '变更追溯' }}
          </ElButton>
          <span v-if="workspace.validationStale.value" class="stale-validation-tag" role="status">旧校验已过期</span>
          <ElDropdown v-if="activePlan && projection" trigger="click" placement="bottom-end" @command="handleMoreCommand">
            <ElButton size="small" class="more-menu-trigger">更多 ▾</ElButton>
            <template #dropdown>
              <ElDropdownMenu>
                <ElDropdownItem command="map-png">导出可视化排座图 (PNG)</ElDropdownItem>
                <ElDropdownItem command="map-svg">导出可视化排座图 (SVG)</ElDropdownItem>
                <ElDropdownItem command="csv">导出名单 CSV</ElDropdownItem>
                <ElDropdownItem command="checkin">导出签到表 CSV</ElDropdownItem>
                <ElDropdownItem command="cards">桌签预览</ElDropdownItem>
              </ElDropdownMenu>
            </template>
          </ElDropdown>
          <ElButton size="small" class="rail-toggle-btn" :aria-pressed="rightRailOpen" @click="toggleRightRail">{{ rightRailOpen ? '收起操作' : '操作' }}</ElButton>
        </div>
      </div>

      <p v-if="!rightRailOpen" class="seating-banner info collapsed-right-strip" role="status">
        <span>
          <template v-if="selectedSeat">
            当前席位：<strong>{{ selectedSeat.entityName }}·{{ selectedSeat.code }}</strong>（{{ selectedSeat.disabled ? '不可用' : selectedSeat.person ? selectedSeat.person.name : '空席' }}{{ selectedSeat.locked ? ' · 已锁定' : '' }}）
          </template>
          <template v-else-if="selectedPerson">当前人员：<strong>{{ selectedPerson.name }}</strong></template>
          <template v-else>未选中席位或人员</template>
        </span>
        <ElButton size="small" link type="primary" @click="toggleRightRail">展开操作与发布</ElButton>
      </p>
      <p v-if="draftOutdated" class="seating-banner info draft-sync-banner" role="status">
        <span>会场草稿「{{ currentDraftName }}」已更新至修订 {{ currentDraftRevision }}（当前方案基于修订 {{ activePlan?.draftRevision }}）。</span>
        <ElButton v-if="canEdit && currentDraftId" size="small" :disabled="workspace.busy.value"
                  @click="workspace.createPlanFromDraft(currentDraftId, `${currentDraftName || '会场'} · 同步方案`, true, activePlan?.planId)">
          同步新版会场并延续排座
        </ElButton>
      </p>
      <p v-else-if="draftSwitched" class="seating-banner info draft-sync-banner" role="status">
        <span>会场搭建已切换至草稿「{{ currentDraftName || currentDraftId }}」，当前排座仍基于旧草稿（r{{ activePlan?.draftRevision }}）。</span>
        <ElButton v-if="canEdit && currentDraftId" size="small" :disabled="workspace.busy.value"
                  @click="workspace.createPlanFromDraft(currentDraftId, `${currentDraftName || '会场'} · 同步方案`, true, activePlan?.planId)">
          绑定新版草稿并延续排座
        </ElButton>
      </p>
      <p v-if="workspace.syncDroppedPeople.value.length" class="seating-banner error" role="status">
        <span>上次同步会场时，以下 {{ workspace.syncDroppedPeople.value.length }} 位原已排人员因席位删除或变更转为待重排：{{ workspace.syncDroppedPeople.value.slice(0, 8).join('、') }}{{ workspace.syncDroppedPeople.value.length > 8 ? '…' : '' }}</span>
        <ElButton size="small" link aria-label="关闭同步遗落提醒" @click="workspace.syncDroppedPeople.value = []">×</ElButton>
      </p>
      <p v-if="swapSourceSeatId" class="seating-banner info" role="status">
        <span>正在互换席位：请点击目标席位完成对调（或按 Esc 取消）。</span>
        <ElButton size="small" @click="workspace.swapSourceSeatId.value = undefined">退出互换</ElButton>
      </p>
      <p v-if="workspace.error.value" ref="errorBanner" tabindex="-1" class="seating-banner error" role="alert"
         @keydown.esc.stop="seatLookup?.focus()">
        <span>{{ workspace.error.value }}</span>
        <span class="banner-actions">
          <ElButton v-if="!workspace.pendingCommandId.value && !workspace.conflictNeedsReload.value && workspace.error.value.includes('规则')"
                    size="small" type="warning" plain @click="emit('openRulesPlatform')">前往规则检查</ElButton>
          <ElButton v-if="workspace.pendingCommandId.value" size="small" :disabled="workspace.busy.value"
                    @click="recoverSelection">查回命令结果</ElButton>
          <ElButton v-if="workspace.conflictNeedsReload.value && activePlan" size="small" :disabled="workspace.busy.value"
                    @click="recoverSelection">重新加载最新方案</ElButton>
          <ElButton v-if="!workspace.pendingCommandId.value && !workspace.conflictNeedsReload.value"
                    size="small" link aria-label="关闭错误提示" @click="workspace.error.value = ''">×</ElButton>
        </span>
      </p>
      <p v-else-if="quickAssignMode && canEdit && selectedPerson && !projection?.seatByPersonId.has(selectedPerson.personId)"
         class="seating-banner info" role="status">
        {{ viewMode === '3d'
          ? `3D 视图为只读观察模式：请切回 2D 后为「${selectedPerson.name}」点击空席安排。`
          : (lastQuickAssignNotice || `正在为「${selectedPerson.name}」选座：点击空席直接安排，或查找席位后确认。`) }}
        <span v-if="lastQuickAssignWarnings.length" class="quick-warn-inline">（提醒：{{ lastQuickAssignWarnings.join('；') }}）</span>
      </p>
      <p v-else-if="lastQuickAssignNotice || workspace.message.value" class="seating-banner info" role="status">
        {{ lastQuickAssignNotice || workspace.message.value }}
      </p>

      <VenueSceneViewport v-if="activePlan && projection"
                          compact-observation :readonly="viewMode === '3d'"
                          :view="sceneView3D" :selection="threeSelection"
                          :visible-kinds="Object.keys(DEFAULT_VENUE_LAYERS)"
                          :context-key="`seating:${activePlan.planId}`"
                          :revision="activePlan.planRevision"
                          :source-label="activePlan.document.room.source.detail"
                          :event-title="eventTitle"
                          @mode="viewMode = $event" @select="selectFromThree">
        <template #observation>
          <SeatLookup ref="seatLookup" :seats="projection.seats" :selected="selectedSeat" @locate="locateSeat"
            @exit="peopleSearch?.focus()" />
          <span class="seating-view-badge">{{ viewMode === '3d' ? '3D 观察' : canEdit ? '2D 分座编辑' : '2D 只读查座' }}</span>
        </template>
        <SeatingCanvas2D ref="seatCanvas" :document="activePlan.document" :plan-id="activePlan.planId"
                         :revision="activePlan.planRevision"
                         :seats="projection.seats"
                         :can-edit="canEdit && !!activePlan"
                         :selected-seat-id="workspace.selectedSeatId.value"
                         :highlighted-seat-id="highlightedSeatId"
                         :highlighted-seat-ids="highlightedSeatIds"
                         :color-lens="colorLens"
                         :department-colors="departmentColors"
                         :swap-source-seat-id="swapSourceSeatId"
                         :conflict-entity-ids="conflictEntityIds"
                         :quick-assign-person-name="quickAssignPersonName"
                         @select-seat="handleSeatClick"
                         @drop-person="handleDropPerson"
                         @drag-swap="handleDragSwap"
                         @drop-rejected="handleDropRejected">
          <template #legend>
            <span v-if="colorLens === 'department' && departmentColors.size" class="seating-legend inline" aria-hidden="true">
              <span v-for="[dept, color] in Array.from(departmentColors.entries()).slice(0, 8)" :key="'dl-' + dept">
                <i class="dot" :style="{ background: color, borderColor: color }" />{{ dept }}
              </span>
              <span v-if="departmentColors.size > 8">+{{ departmentColors.size - 8 }} 部门</span>
            </span>
            <span v-else class="seating-legend inline" aria-hidden="true">
              <span><i class="dot available" />空闲可用</span>
              <span><i class="dot assigned" />已排座</span>
              <span><i class="dot vip" />VIP</span>
              <span><i class="dot locked" />已锁定</span>
              <span><i class="dot disabled" />不可用</span>
              <span v-if="conflictEntityIds.length"><i class="dot conflict" />规则冲突</span>
            </span>
          </template>
        </SeatingCanvas2D>
      </VenueSceneViewport>
      <div v-else class="seating-empty">
        <strong>{{ canEdit ? '请先在左侧选择或绑定会场草稿创建排座方案' : '当前活动暂无已创建的排座方案' }}</strong>
        <p>{{ canEdit ? '绑定后将冻结当前会场几何快照，人席分配与会场草稿相互独立、互不污染。' : '当前账号为只读权限，请联系活动编辑者绑定会场草稿并生成排座方案。' }}</p>
      </div>
    </main>

    <QuickAssignDialog ref="quickDialog" :workspace="workspace" :can-edit="canEdit"/>
    <SeatingRightPanel v-show="rightRailOpen" ref="seatPanel" @assigned="focusOutcome" @back-to-lookup="seatLookup?.focus()"
      @locate-seat="locateSeat"
      @open-rules="emit('openRulesPlatform')"
      @preview-table="(entityId,department) => quickDialog?.preview({strategy:'table', entityId, department})"
      @preview-zone="(zoneId,zoneName,department) => quickDialog?.preview({strategy:'zone', zoneId, zoneName, department})"
      :workspace="workspace"
      :can-edit="canEdit"
      :active-plan="!!activePlan"
      :active-plan-name="activePlan?.name"
      :projection="projection"
      :selected-seat="selectedSeat"
      :selected-person="selectedPerson"
      :selected-table-summary="selectedTableSummary"
      :departments="departments"
      :highlighted-seat-id="highlightedSeatId"
      :h5-url="h5Url"
    />
    <SeatingTableCardsDialog v-if="tableCardsOpen && activePlan"
                             :plan-name="activePlan.name" :revision="activePlan.planRevision"
                             :groups="tableCardGroups" @close="tableCardsOpen = false" />
    <ElDialog
      class="seating-solid-dialog"
      title="换座影响核对"
      :model-value="!!pendingSwap"
      width="min(500px, 92vw)"
      append-to-body
      :show-close="!workspace.busy.value"
      :close-on-click-modal="false"
      :close-on-press-escape="!workspace.busy.value"
      @update:model-value="v => { if (!v && !workspace.busy.value) cancelSwapPreview(); }"
    >
      <template v-if="pendingSwap">
        <p class="swap-summary"><strong>{{ pendingSwap.impact.summary }}</strong></p>
        <ul class="swap-moves">
          <li v-for="m in pendingSwap.impact.moves" :key="m.personId">
            <b>{{ m.personName }}</b>：{{ m.fromSeatCode }} → {{ m.toSeatCode }}
            <span v-if="m.locked">（含锁定席）</span>
          </li>
        </ul>
        <p v-if="pendingSwap.impact.blockedReason" class="swap-block" role="alert">
          {{ pendingSwap.impact.blockedReason }}
        </p>
        <p v-for="warn in pendingSwap.impact.softWarnings" :key="warn.ruleId + warn.message" class="swap-warn">
          偏好提醒：{{ warn.ruleName }}（{{ warn.message }}）
        </p>
        <p v-if="workspace.error.value" class="swap-block" role="alert">{{ workspace.error.value }}</p>
      </template>
      <template #footer>
        <ElButton :disabled="workspace.busy.value" @click="cancelSwapPreview">取消</ElButton>
        <ElButton
          v-if="pendingSwap"
          type="primary"
          :disabled="!!pendingSwap.impact.blockedReason || workspace.busy.value"
          :loading="workspace.busy.value"
          @click="confirmSwapPreview"
        >
          确认互换
        </ElButton>
      </template>
    </ElDialog>
    <ElDialog
      class="seating-solid-dialog"
      title="本次调整变更与原因追溯"
      :model-value="traceOpen"
      width="min(560px, 92vw)"
      append-to-body
      @update:model-value="v => { traceOpen = Boolean(v); }"
    >
      <template v-if="changeTrace">
        <div class="trace-summary">
          <span>新增 <b>{{ changeTrace.added.length }}</b> · 换座 <b>{{ changeTrace.moved.length }}</b> · 退回未排 <b>{{ changeTrace.returned.length }}</b> · 未解决冲突 <b>{{ changeTrace.unresolvedConflicts.length }}</b> · 仍未排 <b>{{ changeTrace.unassignedCount }}</b></span>
          <ElButton v-if="canEdit" size="small" @click="resetTraceBaseline">以此为新基线</ElButton>
        </div>
        <p v-if="workspace.validationStale.value" class="swap-warn" role="status">
          座次或规则已变化，先前服务端校验已过期，请前往规则编排重新校验。
        </p>
        <div class="trace-body">
          <section v-if="changeTrace.added.length">
            <h4>新增入座（{{ changeTrace.added.length }}）</h4>
            <p v-for="item in changeTrace.added" :key="'a-' + item.person.personId" class="trace-row">
              <span>{{ item.person.name }}<small v-if="item.person.externalId"> · {{ item.person.externalId }}</small> → {{ item.toSeat.entityName }}·{{ item.toSeat.code }}</span>
              <ElButton link type="primary" size="small" @click="traceOpen = false; locateSeat(item.toSeat.seatId)">定位席位</ElButton>
            </p>
          </section>
          <section v-if="changeTrace.moved.length">
            <h4>换座调整（{{ changeTrace.moved.length }}）</h4>
            <p v-for="item in changeTrace.moved" :key="'m-' + item.person.personId" class="trace-row">
              <span>{{ item.person.name }}<small v-if="item.person.externalId"> · {{ item.person.externalId }}</small>：{{ item.fromSeat ? `${item.fromSeat.entityName}·${item.fromSeat.code}` : item.fromSeatId }} → {{ item.toSeat.entityName }}·{{ item.toSeat.code }}</span>
              <ElButton link type="primary" size="small" @click="traceOpen = false; locateSeat(item.toSeat.seatId)">定位席位</ElButton>
            </p>
          </section>
          <section v-if="changeTrace.returned.length">
            <h4>退回未排（{{ changeTrace.returned.length }}）</h4>
            <p v-for="item in changeTrace.returned" :key="'r-' + item.person.personId" class="trace-row">
              <span>{{ item.person.name }}<small v-if="item.person.externalId"> · {{ item.person.externalId }}</small>（原 {{ item.fromSeat ? `${item.fromSeat.entityName}·${item.fromSeat.code}` : item.fromSeatId }}）</span>
              <ElButton link type="primary" size="small" @click="traceOpen = false; workspace.selectedPersonId.value = item.person.personId">选中人员</ElButton>
            </p>
          </section>
          <section v-if="changeTrace.unresolvedConflicts.length">
            <h4>未解决规则冲突（{{ changeTrace.unresolvedConflicts.length }}）</h4>
            <p v-for="(issue, idx) in changeTrace.unresolvedConflicts" :key="'c-' + issue.ruleId + '-' + idx" class="trace-row">
              <span><b>{{ issue.ruleName }}</b>：{{ issue.message }}</span>
              <ElButton v-if="issue.seatId" link type="primary" size="small" @click="traceOpen = false; locateSeat(issue.seatId)">定位席位</ElButton>
              <ElButton v-else link type="primary" size="small" @click="traceOpen = false; emit('openRulesPlatform')">前往规则</ElButton>
            </p>
          </section>
          <p v-if="!changeTrace.hasSeatChanges && !changeTrace.unresolvedConflicts.length" class="hint">
            相对本轮基线暂无座次变更，当前已排座次无规则冲突。
          </p>
        </div>
      </template>
    </ElDialog>
    <ElDialog
      class="seating-solid-dialog"
      title="临时补人"
      :model-value="addPersonOpen"
      width="min(460px, 92vw)"
      append-to-body
      :show-close="!workspace.busy.value"
      :close-on-click-modal="false"
      @update:model-value="v => { if (!workspace.busy.value) addPersonOpen = Boolean(v); }"
    >
      <div class="temp-person-form">
        <label>
          <span>姓名（必填）</span>
          <ElInput v-model="tempPerson.name" size="small" placeholder="输入参会人姓名" :disabled="workspace.busy.value" />
        </label>
        <label>
          <span>人员编号（必填，同活动内唯一）</span>
          <ElInput v-model="tempPerson.externalId" size="small" placeholder="如：TEMP-001" :disabled="workspace.busy.value" />
        </label>
        <label>
          <span>部门</span>
          <ElInput v-model="tempPerson.department" size="small" placeholder="输入或沿用部门" :disabled="workspace.busy.value" />
        </label>
        <label>
          <span>职务</span>
          <ElInput v-model="tempPerson.title" size="small" placeholder="可选" :disabled="workspace.busy.value" />
        </label>
        <div class="prop-row-2">
          <label>
            <span>嘉宾等级</span>
            <ElSelect v-model="tempPerson.vipLevel" size="small" :disabled="workspace.busy.value">
              <ElOption value="STANDARD" label="普通" />
              <ElOption value="VIP" label="VIP 嘉宾" />
              <ElOption value="NONE" label="无等级（NONE）" />
            </ElSelect>
          </label>
          <label>
            <span>参会状态</span>
            <ElSelect v-model="tempPerson.status" size="small" :disabled="workspace.busy.value">
              <ElOption value="CONFIRMED" label="确认参会" />
              <ElOption value="ABSENT" label="缺席（不可自动/手工入座）" />
              <ElOption value="CANCELLED" label="已取消（不可自动/手工入座）" />
            </ElSelect>
          </label>
        </div>
        <label v-for="col in registeredCustomCols" :key="col">
          <span>{{ col }}</span>
          <ElInput v-model="tempPerson.customFields[col]" size="small" placeholder="可选" :disabled="workspace.busy.value" />
        </label>
        <p v-if="workspace.error.value" class="swap-block" role="alert">{{ workspace.error.value }}</p>
      </div>
      <template #footer>
        <ElButton :disabled="workspace.busy.value" @click="addPersonOpen = false">取消</ElButton>
        <ElButton
          type="primary"
          :loading="workspace.busy.value"
          :disabled="workspace.busy.value || !tempPerson.name.trim() || !tempPerson.externalId.trim()"
          @click="submitTempPerson"
        >
          确认添加
        </ElButton>
      </template>
    </ElDialog>
    <ElDialog
      class="seating-solid-dialog"
      title="批量导入参会名单"
      :model-value="batchImportOpen"
      width="min(560px, 92vw)"
      append-to-body
      :show-close="!batchImporting"
      :close-on-click-modal="false"
      @update:model-value="v => { if (!batchImporting) batchImportOpen = Boolean(v); }"
    >
      <div class="temp-person-form">
        <p class="hint" style="margin: 0">
          支持上传 CSV/TSV 或粘贴多行名单，保留空列（如 <code>张三,,研发部,总监,VIP</code>）与引号内逗号；含表头时自动识别 <code>姓名</code>/<code>工号</code> 列序及已登记自定义列。
        </p>
        <div class="batch-mode-row">
          <ElButton size="small" :type="batchImportMode === 'skip' ? 'primary' : 'default'" :plain="batchImportMode !== 'skip'"
                    :disabled="batchImporting" @click="batchImportMode = 'skip'">
            跳过已有工号
          </ElButton>
          <ElButton size="small" :type="batchImportMode === 'upsert' ? 'primary' : 'default'" :plain="batchImportMode !== 'upsert'"
                    :disabled="batchImporting" @click="batchImportMode = 'upsert'">
            按工号增量更新
          </ElButton>
          <span v-if="parsedBatchRoster.detectedCustomColumns.length" class="hint">
            已识别自定义列：{{ parsedBatchRoster.detectedCustomColumns.join('、') }}
          </span>
        </div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <input ref="batchCsvInputRef" type="file" accept=".csv,.txt,.tsv,text/csv" style="display: none" @change="onBatchCsvSelected" />
          <ElButton size="small" :disabled="batchImporting" @click="batchCsvInputRef?.click()">选择 CSV 文件</ElButton>
          <ElButton size="small" :disabled="batchImporting" @click="downloadBatchCsvTemplate">下载 CSV 模板</ElButton>
          <ElButton size="small" :disabled="batchImporting" @click="fillSampleBatchImport">填入示例名单</ElButton>
        </div>
        <ElInput
          v-model="batchImportText"
          type="textarea"
          :rows="6"
          :disabled="batchImporting"
          placeholder="姓名,编号,部门,职务,等级,状态&#10;张三,P-001,研发中心,工程师,普通,CONFIRMED&#10;李四,,市场部,&quot;总监, 华东&quot;,VIP,CONFIRMED"
        />
        <p v-if="parsedBatchPeople.length" class="hint" style="margin: 0">
          已识别 {{ parsedBatchPeople.length }} 行，其中可提交 <b>{{ validBatchPeople.length }}</b> 人
          <template v-if="parsedBatchPeople.length > validBatchPeople.length">
            （{{ parsedBatchPeople.length - validBatchPeople.length }} 行异常或将被跳过）
          </template>
        </p>
        <ul v-if="parsedBatchPeople.some(r => r.error)" class="batch-error-list" role="alert">
          <li v-for="row in parsedBatchPeople.filter(r => r.error).slice(0, 8)" :key="row.lineNo">
            第 {{ row.lineNo }} 行「{{ row.name || '空' }}」：{{ row.error }}
          </li>
          <li v-if="parsedBatchPeople.filter(r => r.error).length > 8">… 另有 {{ parsedBatchPeople.filter(r => r.error).length - 8 }} 行异常</li>
        </ul>
        <p v-if="batchImportProgress" class="hint" role="status" style="margin: 0; color: #1d4ed8;">{{ batchImportProgress }}</p>
        <p v-if="batchImportResult" class="hint" role="status" :style="{ margin: 0, color: batchImportHadError ? '#b45309' : '#059669' }">{{ batchImportResult }}</p>
      </div>
      <template #footer>
        <ElButton :disabled="batchImporting" @click="batchImportOpen = false">关闭</ElButton>
        <ElButton
          type="primary"
          :loading="batchImporting"
          :disabled="batchImporting || !validBatchPeople.length"
          @click="submitBatchImport"
        >
          {{ batchImportMode === 'upsert' ? `导入/更新 ${validBatchPeople.length} 人` : `导入 ${validBatchPeople.length} 人` }}
        </ElButton>
      </template>
    </ElDialog>
    <ElDialog
      class="seating-solid-dialog"
      title="编辑嘉宾信息"
      :model-value="editPersonOpen"
      width="min(460px, 92vw)"
      append-to-body
      :show-close="!workspace.busy.value"
      :close-on-click-modal="false"
      @update:model-value="v => { if (!workspace.busy.value) editPersonOpen = Boolean(v); }"
    >
      <div class="temp-person-form">
        <label>
          <span>姓名（必填）</span>
          <ElInput v-model="editPersonForm.name" size="small" :disabled="workspace.busy.value" />
        </label>
        <label>
          <span>人员编号（必填，同活动内唯一）</span>
          <ElInput v-model="editPersonForm.externalId" size="small" :disabled="workspace.busy.value" />
        </label>
        <label>
          <span>部门</span>
          <ElInput v-model="editPersonForm.department" size="small" :disabled="workspace.busy.value" />
        </label>
        <label>
          <span>职务</span>
          <ElInput v-model="editPersonForm.title" size="small" :disabled="workspace.busy.value" />
        </label>
        <div class="prop-row-2">
          <label>
            <span>嘉宾等级</span>
            <ElSelect v-model="editPersonForm.vipLevel" size="small" :disabled="workspace.busy.value">
              <ElOption value="STANDARD" label="普通" />
              <ElOption value="VIP" label="VIP 嘉宾" />
              <ElOption value="NONE" label="无等级（NONE）" />
            </ElSelect>
          </label>
          <label>
            <span>参会状态</span>
            <ElSelect v-model="editPersonForm.status" size="small" :disabled="workspace.busy.value">
              <ElOption value="CONFIRMED" label="确认参会" />
              <ElOption value="ABSENT" label="缺席（自动释放未锁定席位）" />
              <ElOption value="CANCELLED" label="已取消（自动释放未锁定席位）" />
            </ElSelect>
          </label>
        </div>
        <label v-for="col in registeredCustomCols" :key="'edit-' + col">
          <span>{{ col }}</span>
          <ElInput v-model="editPersonForm.customFields[col]" size="small" placeholder="可选" :disabled="workspace.busy.value" />
        </label>
        <p v-if="workspace.error.value" class="swap-block" role="alert">{{ workspace.error.value }}</p>
      </div>
      <template #footer>
        <ElButton :disabled="workspace.busy.value" @click="editPersonOpen = false">取消</ElButton>
        <ElButton
          type="primary"
          :loading="workspace.busy.value"
          :disabled="workspace.busy.value || !editPersonForm.name.trim() || !editPersonForm.externalId.trim()"
          @click="submitEditPerson"
        >
          保存修改
        </ElButton>
      </template>
    </ElDialog>
    <ElDialog
      class="seating-solid-dialog"
      title="确认删除嘉宾"
      :model-value="deletePersonConfirmOpen"
      width="min(420px, 92vw)"
      append-to-body
      :show-close="!workspace.busy.value"
      :close-on-click-modal="false"
      @update:model-value="v => { if (!workspace.busy.value) deletePersonConfirmOpen = Boolean(v); }"
    >
      <template v-if="deletePersonTarget">
        <p class="hint" style="line-height: 1.55">
          将从当前活动中永久删除「<b>{{ deletePersonTarget.name }}</b>」（{{ deletePersonTarget.externalId }}）并释放其未锁定席位。若处于锁定席位或被排座规则引用，系统将拒绝删除。
        </p>
        <p v-if="workspace.error.value" class="swap-block" role="alert">{{ workspace.error.value }}</p>
      </template>
      <template #footer>
        <ElButton :disabled="workspace.busy.value" @click="deletePersonConfirmOpen = false">取消</ElButton>
        <ElButton type="danger" :loading="workspace.busy.value" :disabled="workspace.busy.value" @click="confirmDeletePerson">
          确认删除
        </ElButton>
      </template>
    </ElDialog>
  </div>
</template>

<style scoped>
.seating-workbench {
  height: calc(100dvh - var(--product-header-height, 54px));
  box-sizing: border-box;
  min-height: 0;
  display: grid;
  grid-template-columns: 272px minmax(0, 1fr) 288px;
  gap: 8px;
  padding: 8px 10px;
  background: #f1f5f9;
  overflow: hidden;
}
.seating-workbench.left-collapsed { grid-template-columns: minmax(0, 1fr) 288px; }
.seating-workbench.right-collapsed { grid-template-columns: 272px minmax(0, 1fr); }
.seating-workbench.left-collapsed.right-collapsed { grid-template-columns: minmax(0, 1fr); }
@media (max-width: 1280px) {
  .seating-workbench { grid-template-columns: 244px minmax(0, 1fr) 264px; }
  .seating-workbench.left-collapsed { grid-template-columns: minmax(0, 1fr) 264px; }
  .seating-workbench.right-collapsed { grid-template-columns: 244px minmax(0, 1fr); }
}
.seating-left {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  overflow: hidden;
}
.seating-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 11px;
  background: #ffffff;
  border: 1px solid #dbe2ee;
  border-radius: 12px;
}
.people-card {
  flex: 1;
  min-height: 0;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}
.card-head h2, .seating-card h2 {
  margin: 0;
  font-size: 14px;
  color: #1e293b;
  white-space: nowrap;
}
.people-action-row { display: flex; gap: 4px; }
.people-action-row :deep(.el-button) { margin: 0; padding: 0 7px; height: 24px; min-height: 24px; }
.filter-pills { display: flex; flex-wrap: wrap; gap: 4px; }
.filter-pills :deep(.el-button) { margin: 0; padding: 0 8px; height: 24px; min-height: 24px; }
.filter-pills :deep(.el-button[aria-pressed="true"]) { background: #eef5ff; color: #1d4ed8; border-color: #93c5fd; }
.dept-progress-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  max-height: 82px;
  padding-bottom: 4px;
  overflow-y: auto;
  scrollbar-gutter: stable;
}
.dept-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  min-height: 22px;
  padding: 0 8px;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: #f8fafc;
  color: #475569;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}
.dept-pill:hover { border-color: #93c5fd; color: #1d4ed8; }
.dept-pill.active { border-color: #2563eb; background: #eff6ff; color: #1d4ed8; font-weight: 600; }
.dept-pill.complete small { color: #16a34a; }
.create-plan-box, .publish-box, .action-stack {
  display: grid;
  gap: 6px;
}
.action-stack :deep(.el-button) { margin-left: 0; justify-content: flex-start; }
.people-list, .release-list {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
  display: grid;
  gap: 4px;
  align-content: start;
}
.people-list > li { min-width: 0; }
.person-row {
  width: 100%;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: stretch;
  justify-content: stretch;
  gap: 2px;
  padding: 6px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #ffffff;
  text-align: left;
  white-space: normal;
  line-height: 1.35;
  cursor: pointer;
}
.person-row:hover { border-color: #93c5fd; background: #f8fbff; }
.person-row.selected { border-color: #2563eb; background: #eff6ff; }
.people-list.compact .person-row {
  width: 100%;
  min-width: 0;
  overflow: hidden;
  grid-template-columns: minmax(0, 1fr) minmax(0, auto);
  align-items: center;
  min-height: 0;
  height: auto;
  gap: 6px;
  padding: 4px 8px;
}
.people-list.compact .person-main {
  display: flex;
  flex-direction: row;
  align-items: center;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  justify-content: flex-start;
  gap: 4px;
}
.people-list.compact .person-main strong {
  display: block;
  flex: 1 1 0%;
  width: 0;
  min-width: 0;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.people-list.compact .vip-tag { flex-shrink: 0; white-space: nowrap; }
.people-list.compact .person-meta { display: none; }
.people-list.compact .person-seat {
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.person-main { display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 6px; width: 100%; font-size: 13px; color: #0f172a; min-width: 0; }
.person-main strong { flex: 1 1 auto; font-size: 13px; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.person-sub-row { display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 6px; width: 100%; min-width: 0; }
.vip-tag { flex-shrink: 0; padding: 1px 5px; border-radius: 4px; background: #fef3c7; color: #92400e; font-size: 10px; font-weight: 600; }
.inactive-tag { flex-shrink: 0; padding: 1px 5px; border-radius: 4px; background: #fee2e2; color: #991b1b; font-size: 10px; font-weight: 600; }
.person-row.is-inactive { opacity: 0.65; cursor: pointer; }
.rail-toggle-btn { margin-left: 0; padding: 0 7px; }
.collapsed-right-strip { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.quick-warn-inline { color: #92400e; font-weight: 500; }
.batch-error-list { margin: 0; padding: 6px 10px 6px 24px; max-height: 110px; overflow-y: auto; border-radius: 6px; background: #fef2f2; color: #b91c1c; font-size: 12px; }
.person-meta { font-size: 11px; color: #64748b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.person-seat { flex-shrink: 0; font-size: 11px; color: #94a3b8; white-space: nowrap; }
.person-seat.assigned { color: #1d4ed8; font-weight: 500; }
.people-more-row { display: flex; justify-content: center; padding: 6px 0 2px; }
.advanced-plan-details { font-size: 12px; color: #475569; }
.advanced-plan-details summary { cursor: pointer; user-select: none; color: #2563eb; padding: 2px 0; }
.advanced-plan-details .create-plan-box { margin-top: 6px; display: grid; gap: 6px; }
.seating-center :deep(.venue-viewport) { min-height:0; }
.person-row:focus-visible,.seating-banner:focus-visible { outline:2px solid #1d4ed8; outline-offset:-2px; }
.seating-center {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: #ffffff;
  border: 1px solid #dbe2ee;
  border-radius: 12px;
  overflow: hidden;
}
.seating-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  padding: 5px 8px;
  border-bottom: 1px solid #e2e8f0;
  background: #f8fafc;
}
.seating-stats {
  display: flex;
  flex: 1 1 260px;
  min-width: 0;
  flex-wrap: wrap;
  gap: 4px 8px;
  font-size: 12px;
  color: #475569;
}
.stat-ok { color: #1d4ed8; font-weight: 600; }
/* 工具栏内所有控件统一到 28px 高度标尺，确保按钮、下拉、复选框与“更多”菜单像素级对齐。 */
.seating-toolbar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; max-width: 100%; }
.seating-toolbar-actions :deep(.el-button),
.seating-toolbar-actions :deep(.el-select__wrapper) {
  height: var(--ui-control-h-sm, 28px);
  min-height: var(--ui-control-h-sm, 28px);
  border-radius: var(--el-border-radius-base, 6px);
  font-size: 12px;
  line-height: 1;
}
.seating-toolbar-actions :deep(.el-button) { padding: 0 10px; margin-left: 0; }
.seating-toolbar-actions :deep(.el-select__wrapper) { padding: 0 8px; }
.seating-toolbar-actions :deep(.el-checkbox) {
  height: var(--ui-control-h-sm, 28px);
  display: inline-flex;
  align-items: center;
  margin-right: 4px;
}
.seating-toolbar-actions :deep(.el-dropdown) { display: inline-flex; align-items: center; }
.strategy-select { width: 132px; }
.lens-select { width: 108px; }
.seating-banner {
  margin: 0;
  padding: 6px 12px;
  font-size: 12px;
  border-bottom: 1px solid #e2e8f0;
}
.seating-banner.info { background: #eff6ff; color: #1e40af; }
.seating-banner.error { display:flex; align-items:center; justify-content:space-between; gap:8px; background: #fef2f2; color: #b91c1c; }
.banner-actions { display:flex; gap:6px; flex-shrink:0; }
.seating-empty {
  flex: 1;
  display: grid;
  place-content: center;
  text-align: center;
  gap: 6px;
  padding: 24px;
  color: #475569;
}
.seating-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 11px;
  color: #475569;
}
.seating-legend.inline { padding: 0; border: 0; background: transparent; }
.seating-legend span { display: inline-flex; align-items: center; gap: 4px; }
.seating-legend .dot { width: 9px; height: 9px; border-radius: 999px; display: inline-block; border: 1.5px solid transparent; }
.seating-legend .dot.available { background: #fff; border-color: #138576; }
.seating-legend .dot.assigned { background: #2563eb; border-color: #1e40af; }
.seating-legend .dot.vip { background: #2563eb; border-color: #d97706; }
.seating-legend .dot.locked { background: #f59e0b; border-color: #b45309; }
.seating-legend .dot.disabled { background: #cbd5e1; border-color: #64748b; }
.seating-legend .dot.conflict { background: #fee2e2; border-color: #dc2626; }
.draft-sync-banner { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.seating-view-badge { font-size: 12px; color: #475569; font-weight: 500; }
.swap-summary { margin: 0 0 6px; font-size: 13px; color: #0f172a; }
.swap-moves { margin: 0 0 8px; padding-left: 18px; font-size: 12px; color: #334155; display: grid; gap: 3px; }
.swap-block { margin: 4px 0 0; font-size: 12px; color: #b91c1c; font-weight: 500; }
.swap-warn { margin: 4px 0 0; font-size: 12px; color: #92400e; }
.person-ext { color: #64748b; font-weight: 400; }
.stale-validation-tag { font-size: 11px; color: #92400e; background: #fef3c7; border: 1px solid #fde68a; border-radius: 6px; padding: 2px 6px; }
.trace-summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 12px; color: #334155; margin-bottom: 8px; }
.trace-body { max-height: 46vh; overflow: auto; display: grid; gap: 10px; font-size: 12px; }
.trace-body h4 { margin: 0 0 4px; color: #0f172a; }
.trace-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0; padding: 4px 0; border-top: 1px solid #e2e8f0; }
.temp-person-form { display: grid; gap: 8px; }
.temp-person-form label { display: grid; gap: 3px; font-size: 12px; color: #334155; }
.prop-row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.batch-mode-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.person-item-wrap { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: stretch; gap: 2px; }
.person-row-ops { display: flex; flex-direction: column; justify-content: center; gap: 2px; padding-right: 2px; }
.mini-op-btn {
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #475569;
  font-size: 11px;
  line-height: 1.2;
  padding: 2px 5px;
  border-radius: 4px;
  cursor: pointer;
}
.mini-op-btn:hover:not(:disabled) { border-color: #2563eb; color: #1d4ed8; background: #eff6ff; }
.mini-op-btn.danger:hover:not(:disabled) { border-color: #dc2626; color: #b91c1c; background: #fef2f2; }
.mini-op-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.hint { margin: 0; font-size: 12px; color: #64748b; }
:global(.el-dialog.seating-solid-dialog) {
  background: #ffffff;
}
</style>
