<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElButton, ElCheckbox, ElInput, ElOption, ElSelect } from '../ep';
import { DEFAULT_VENUE_LAYERS } from '../venue-layers';
import VenueSceneViewport from '../venue/VenueSceneViewport.vue';
import { projectVenueView } from '../venue/venue-view-projection';
import type { ThreeSelection } from '../venue/venue-three-engine';
import SeatingCanvas2D from './SeatingCanvas2D.vue';
import SeatingRulesDialog from './SeatingRulesDialog.vue';
import SeatingTableCardsDialog from './SeatingTableCardsDialog.vue';
import { downloadSeatingCsv } from './seating-export';
import { groupSeatsByTable, summarizeDepartmentProgress, summarizeTableSeats, type AutoAssignStrategy } from './seating-projection';
import { evaluateRuleConflicts } from './seating-rules';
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
}>();

const peopleQuery = ref('');
const peopleFilter = ref<'all' | 'unassigned' | 'assigned'>('all');
const deptFilter = ref('');
const newPlanName = ref('');
const carryOver = ref(true);
const releaseName = ref('');
const tableDeptFilter = ref('');
const autoStrategy = ref<AutoAssignStrategy>('vip-first');
const viewMode = ref<'2d' | '3d'>('2d');
const tableCardsOpen = ref(false);
const rulesOpen = ref(false);
/** 点选空席直接指派：选中未排人员后，点击空闲席位立即排入并自动跳至下一位未排人员。 */
const quickAssignMode = ref(true);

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
  projection.value ? evaluateRuleConflicts(projection.value, props.workspace.ruleConfig.value) : [],
);

const sceneView3D = computed(() => {
  if (!activePlan.value) return undefined;
  const doc = activePlan.value.document;
  return projectVenueView({
    room: doc.room,
    entities: doc.entities,
    features: doc.features,
    selectedId: selectedSeat.value?.entityId,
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

const highlightedSeatId = computed(() => {
  if (!selectedPerson.value || !projection.value) return undefined;
  return projection.value.seatByPersonId.get(selectedPerson.value.personId)?.seatId;
});

function selectPerson(personId: string) {
  if (props.workspace.selectedPersonId.value === personId) {
    props.workspace.selectedPersonId.value = undefined;
    return;
  }
  props.workspace.selectedPersonId.value = personId;
  const seat = projection.value?.seatByPersonId.get(personId);
  if (seat) props.workspace.selectedSeatId.value = seat.seatId;
}

async function handleSeatClick(seatId: string) {
  if (swapSourceSeatId.value && props.canEdit) {
    if (swapSourceSeatId.value === seatId) {
      props.workspace.swapSourceSeatId.value = undefined;
      return;
    }
    await props.workspace.swapSeats(swapSourceSeatId.value, seatId);
    return;
  }
  const seat = projection.value?.seatsById.get(seatId);
  props.workspace.selectedSeatId.value = seatId;

  // 点选即排：仅当开启快速指派、当前选中人员未排座、且目标席位空闲可用时一步完成排座。
  if (
    quickAssignMode.value
    && props.canEdit
    && !props.workspace.busy.value
    && selectedPerson.value
    && projection.value
    && !projection.value.seatByPersonId.has(selectedPerson.value.personId)
    && seat
    && !seat.person
    && !seat.locked
    && !seat.disabled
  ) {
    const assignedPersonId = selectedPerson.value.personId;
    const ok = await props.workspace.assignPersonToSeat(assignedPersonId, seatId);
    if (ok) {
      const nextUnassigned = filteredPeople.value.find(
        p => p.personId !== assignedPersonId && !projection.value?.seatByPersonId.has(p.personId),
      );
      props.workspace.selectedPersonId.value = nextUnassigned?.personId;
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

async function handlePublish() {
  if (!activePlan.value) return;
  const published = await props.workspace.publishCurrentPlan(
    releaseName.value.trim() || `${activePlan.value.name} · 正式版`,
  );
  if (published) releaseName.value = '';
}

function onPersonDragStart(event: DragEvent, personId: string) {
  if (!props.canEdit || !activePlan.value || projection.value?.seatByPersonId.has(personId)) {
    event.preventDefault();
    return;
  }
  event.dataTransfer?.setData('application/x-seating-person', personId);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  props.workspace.selectedPersonId.value = personId;
}

async function handleDropPerson(personId: string, seatId: string) {
  if (!props.canEdit || props.workspace.busy.value) return;
  await props.workspace.assignPersonToSeat(personId, seatId);
}

async function handleDragSwap(seatA: string, seatB: string) {
  if (!props.canEdit || props.workspace.busy.value) return;
  await props.workspace.swapSeats(seatA, seatB);
}

async function handleRunRules() {
  const assigned = await props.workspace.runRuleBasedAssign(50);
  if (assigned > 0) rulesOpen.value = false;
}

function locateRuleConflictTable(entityId: string) {
  const firstSeat = projection.value?.seats.find(seat => seat.entityId === entityId);
  if (firstSeat) props.workspace.selectedSeatId.value = firstSeat.seatId;
  rulesOpen.value = false;
}
</script>

<template>
  <div class="seating-workbench" aria-label="新版排座工作台">
    <aside class="seating-left" aria-label="排座方案与人员清单">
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

        <div v-if="canEdit && currentDraftId" class="create-plan-box">
          <small v-if="activePlan" class="hint">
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
        <ElButton v-else-if="canEdit" size="small" @click="emit('backToVenue')">前往会场搭建选择草稿</ElButton>
      </section>

      <section class="seating-card people-card">
        <div class="card-head">
          <h2>人员 · {{ filteredPeople.length }}</h2>
          <div class="filter-pills" role="group" aria-label="人员状态筛选">
            <ElButton size="small" :aria-pressed="peopleFilter === 'all'" @click="peopleFilter = 'all'">全部</ElButton>
            <ElButton size="small" :aria-pressed="peopleFilter === 'unassigned'" @click="peopleFilter = 'unassigned'">未排</ElButton>
            <ElButton size="small" :aria-pressed="peopleFilter === 'assigned'" @click="peopleFilter = 'assigned'">已排</ElButton>
          </div>
        </div>
        <ElInput v-model="peopleQuery" size="small" placeholder="搜索姓名 / 部门 / 职务…" clearable />
        <div v-if="departmentProgress.length > 1" class="dept-progress-bar" role="group" aria-label="按部门筛选排座进度">
          <button v-for="dept in departmentProgress" :key="dept.department" type="button"
                  class="dept-pill" :class="{ active: deptFilter === dept.department, complete: dept.unassigned === 0 }"
                  :aria-pressed="deptFilter === dept.department"
                  @click="deptFilter = deptFilter === dept.department ? '' : dept.department">
            <span>{{ dept.department }}</span>
            <small>{{ dept.assigned }}/{{ dept.total }}</small>
          </button>
        </div>
        <ul class="people-list">
          <li v-for="person in filteredPeople" :key="person.personId">
            <button type="button" class="person-row"
                    :class="{ selected: workspace.selectedPersonId.value === person.personId }"
                    :draggable="canEdit && !!activePlan && !projection?.seatByPersonId.has(person.personId)"
                    @dragstart="onPersonDragStart($event, person.personId)"
                    @click="selectPerson(person.personId)">
              <span class="person-main">
                <strong>{{ person.name }}</strong>
                <small v-if="person.vipLevel && person.vipLevel !== 'NONE'" class="vip-tag">{{ person.vipLevel }}</small>
              </span>
              <small class="person-meta">{{ person.department || '未分部门' }} · {{ person.title || '参会人' }}</small>
              <small class="person-seat" :class="{ assigned: projection?.seatByPersonId.has(person.personId) }">
                {{ projection?.seatByPersonId.get(person.personId)
                  ? `${projection.seatByPersonId.get(person.personId)!.entityName} · ${projection.seatByPersonId.get(person.personId)!.code}号`
                  : '未排座' }}
              </small>
            </button>
          </li>
        </ul>
      </section>
    </aside>

    <main class="seating-center" aria-label="2D 分座画布区">
      <div class="seating-toolbar">
        <div v-if="projection" class="seating-stats">
          <span><strong>{{ activePlan?.name }}</strong>（修订 {{ activePlan?.planRevision }}）</span>
          <span>总席 {{ projection.counts.totalSeats }}</span>
          <span class="stat-ok">已排 {{ projection.counts.assignedSeats }}</span>
          <span>可用 {{ projection.counts.availableSeats }}</span>
          <span>锁定 {{ projection.counts.lockedSeats }}</span>
          <span>不可用 {{ projection.counts.disabledSeats }}</span>
          <span>未排人员 {{ projection.counts.unassignedPeople }}</span>
        </div>
        <div class="seating-toolbar-actions">
          <ElCheckbox v-if="canEdit && activePlan" v-model="quickAssignMode" size="small"
                      title="选中未排人员后，点击画布空席立即安排并自动跳至下一位">
            点选空席即排
          </ElCheckbox>
          <ElSelect v-if="canEdit && activePlan" v-model="autoStrategy" size="small" class="strategy-select" aria-label="智能补排策略">
            <ElOption value="vip-first" label="VIP 优先前排" />
            <ElOption value="department-cluster" label="同部门同桌聚拢" />
          </ElSelect>
          <ElButton v-if="canEdit && activePlan" type="primary" size="small"
                    :disabled="workspace.busy.value || !projection?.counts.unassignedPeople || !projection?.counts.availableSeats"
                    @click="workspace.runAutoAssign(50, autoStrategy)">
            一键智能补排
          </ElButton>
          <ElButton v-if="activePlan && projection" size="small"
                    :type="ruleConflicts.length ? 'warning' : 'default'"
                    :plain="ruleConflicts.length > 0"
                    @click="rulesOpen = true">
            {{ ruleConflicts.length ? `分座规则 · 冲突 ${ruleConflicts.length}` : '分座规则' }}
          </ElButton>
          <ElButton v-if="activePlan && projection" size="small" @click="downloadSeatingCsv(activePlan, projection)">
            导出名单 CSV
          </ElButton>
          <ElButton v-if="activePlan && projection" size="small" @click="tableCardsOpen = true">
            桌签预览
          </ElButton>
          <ElButton size="small" @click="emit('backToVenue')">返回会场搭建</ElButton>
        </div>
      </div>

      <p v-if="workspace.error.value" class="seating-banner error" role="alert">
        <span>{{ workspace.error.value }}</span>
        <span class="banner-actions">
          <ElButton v-if="workspace.pendingCommandId.value" size="small" :disabled="workspace.busy.value"
                    @click="workspace.lookupPendingCommand()">查回命令结果</ElButton>
          <ElButton v-if="workspace.conflictNeedsReload.value && activePlan" size="small" :disabled="workspace.busy.value"
                    @click="workspace.openPlan(activePlan.planId)">重新加载最新方案</ElButton>
        </span>
      </p>
      <p v-else-if="swapSourceSeatId" class="seating-banner info" role="status">
        正在互换席位：请点击目标席位完成对调（再次点击原席位取消）。
      </p>
      <p v-else-if="quickAssignMode && canEdit && selectedPerson && !projection?.seatByPersonId.has(selectedPerson.personId)"
         class="seating-banner info" role="status">
        正在为「{{ selectedPerson.name }}」选座：点击画布中任意空闲席位即可安排（再次点击人员可取消）。
      </p>
      <p v-else-if="draftOutdated" class="seating-banner info draft-sync-banner" role="status">
        <span>会场草稿「{{ currentDraftName }}」已更新至修订 {{ currentDraftRevision }}（当前方案基于修订 {{ activePlan?.draftRevision }}）。</span>
        <ElButton v-if="canEdit && currentDraftId" size="small" :disabled="workspace.busy.value"
                  @click="workspace.createPlanFromDraft(currentDraftId, `${currentDraftName || '会场'} · 同步方案`, true)">
          同步新版会场并延续排座
        </ElButton>
      </p>
      <p v-else-if="workspace.message.value" class="seating-banner info" role="status">{{ workspace.message.value }}</p>

      <VenueSceneViewport v-if="activePlan && projection"
                          compact-observation :readonly="viewMode === '3d'"
                          :view="sceneView3D" :selection="threeSelection"
                          :visible-kinds="Object.keys(DEFAULT_VENUE_LAYERS)"
                          :context-key="`seating:${activePlan.planId}`"
                          :revision="activePlan.planRevision"
                          :source-label="activePlan.document.room.source.detail"
                          :event-title="eventTitle"
                          @mode="viewMode = $event" @select="selectFromThree">
        <template #summary>
          <span class="seating-view-badge">{{ viewMode === '3d' ? '3D 观察 · 点击座椅同步选中' : '2D 分座编辑' }}</span>
        </template>
        <SeatingCanvas2D :document="activePlan.document" :plan-id="activePlan.planId"
                         :revision="activePlan.planRevision"
                         :seats="projection.seats"
                         :can-edit="canEdit && !!activePlan"
                         :selected-seat-id="workspace.selectedSeatId.value"
                         :highlighted-seat-id="highlightedSeatId"
                         :swap-source-seat-id="swapSourceSeatId"
                         @select-seat="handleSeatClick"
                         @drop-person="handleDropPerson"
                         @drag-swap="handleDragSwap" />
      </VenueSceneViewport>
      <div v-else class="seating-empty">
        <strong>请先在左侧选择或绑定会场草稿创建排座方案</strong>
        <p>绑定后将冻结当前会场几何快照，人席分配与会场草稿相互独立、互不污染。</p>
      </div>

      <div class="seating-legend" aria-hidden="true">
        <span><i class="dot available" />空闲可用</span>
        <span><i class="dot assigned" />已排座</span>
        <span><i class="dot locked" />已锁定</span>
        <span><i class="dot disabled" />不可用</span>
      </div>
    </main>

    <aside class="seating-right" aria-label="人席操作与版本发布">
      <section class="seating-card">
        <h2>席位与人员操作</h2>
        <div v-if="selectedSeat" class="detail-box">
          <p><strong>{{ selectedSeat.entityName }} · {{ selectedSeat.code }} 号席</strong></p>
          <p class="hint">状态：{{ selectedSeat.disabled ? '不可用' : selectedSeat.person ? `已排给 ${selectedSeat.person.name}` : '空闲可用' }}{{ selectedSeat.locked ? ' · 已锁定' : '' }}</p>

          <div v-if="canEdit" class="action-stack">
            <ElButton v-if="selectedPerson && !selectedSeat.person && !selectedSeat.locked && !selectedSeat.disabled"
                      type="primary" size="small" :disabled="workspace.busy.value"
                      @click="workspace.assignPersonToSeat(selectedPerson.personId, selectedSeat.seatId)">
              将「{{ selectedPerson.name }}」排入此席
            </ElButton>
            <ElButton v-if="selectedSeat.person && !selectedSeat.locked"
                      size="small" :disabled="workspace.busy.value"
                      @click="workspace.unassignSeat(selectedSeat.seatId)">
              取消此席排座
            </ElButton>
            <ElButton v-if="selectedSeat.person && !selectedSeat.locked"
                      size="small" :disabled="workspace.busy.value"
                      @click="workspace.swapSourceSeatId.value = selectedSeat.seatId">
              与其他席位互换
            </ElButton>
            <ElButton size="small" :disabled="workspace.busy.value || selectedSeat.disabled"
                      @click="workspace.setSeatLock(selectedSeat.seatId, !selectedSeat.locked)">
              {{ selectedSeat.locked ? '解锁此席' : '锁定此席' }}
            </ElButton>
            <ElButton v-if="!selectedSeat.person" size="small" :disabled="workspace.busy.value || selectedSeat.locked"
                      @click="workspace.setSeatDisabled(selectedSeat.seatId, !selectedSeat.disabled)">
              {{ selectedSeat.disabled ? '恢复此席可用' : '设为不可用' }}
            </ElButton>
          </div>

          <div v-if="canEdit && selectedTableSummary" class="table-batch-box">
            <small class="hint">
              本桌汇总：{{ selectedTableSummary.total }} 席 · 空闲 {{ selectedTableSummary.available }} · 可清空 {{ selectedTableSummary.assignedUnlocked }}
            </small>
            <ElSelect v-if="departments.length" v-model="tableDeptFilter" size="small" clearable placeholder="本桌补排部门（全部）">
              <ElOption v-for="dept in departments" :key="dept" :value="dept" :label="dept" />
            </ElSelect>
            <ElButton size="small" :disabled="workspace.busy.value || !selectedTableSummary.available || !projection?.counts.unassignedPeople"
                      @click="workspace.runTableAutoAssign(selectedSeat.entityId, tableDeptFilter || undefined)">
              整桌一键补排
            </ElButton>
            <ElButton size="small" :disabled="workspace.busy.value || !selectedTableSummary.assignedUnlocked"
                      @click="workspace.clearTableAssignments(selectedSeat.entityId)">
              清空本桌未锁定排座
            </ElButton>
            <div class="table-lock-row">
              <ElButton size="small" :disabled="workspace.busy.value || (selectedTableSummary.total - selectedTableSummary.disabled - selectedTableSummary.locked) <= 0"
                        @click="workspace.setTableLock(selectedSeat.entityId, true)">
                锁定整桌
              </ElButton>
              <ElButton size="small" :disabled="workspace.busy.value || !selectedTableSummary.locked"
                        @click="workspace.setTableLock(selectedSeat.entityId, false)">
                解锁整桌
              </ElButton>
            </div>
          </div>
        </div>
        <p v-else class="hint">点击画布中的任意席位查看详情；先选左侧人员再点空席即可快速指派。</p>

        <div v-if="selectedPerson" class="person-focus-box">
          <small class="hint">当前选中人员：<strong>{{ selectedPerson.name }}</strong>（{{ selectedPerson.department || '未分部门' }}）</small>
          <ElButton v-if="highlightedSeatId && highlightedSeatId !== workspace.selectedSeatId.value" size="small"
                    @click="props.workspace.selectedSeatId.value = highlightedSeatId">
            选中其所在席位
          </ElButton>
        </div>
      </section>

      <section class="seating-card releases-card">
        <div class="card-head">
          <h2>正式发布与版本</h2>
          <a v-if="h5Url && workspace.releases.value.length" :href="h5Url" target="_blank" rel="noopener" class="h5-link">
            打开 H5 查座端
          </a>
        </div>
        <div v-if="canEdit && activePlan" class="publish-box">
          <ElInput v-model="releaseName" size="small" placeholder="发布版本名称（如：会前终版）" :disabled="workspace.busy.value" />
          <ElButton type="primary" size="small" :disabled="workspace.busy.value" @click="handlePublish">
            发布不可变排座版本
          </ElButton>
        </div>
        <ul v-if="workspace.releases.value.length" class="release-list">
          <li v-for="rel in workspace.releases.value" :key="rel.releaseId"
              :class="{ active: rel.releaseId === workspace.activeReleaseId.value }">
            <strong>v{{ rel.versionNumber }} · {{ rel.name }}</strong>
            <small>{{ rel.assignedCount }}/{{ rel.seatCount }} 席 · {{ rel.publishedBy }}</small>
          </li>
        </ul>
        <p v-else class="hint">尚未发布正式排座版本。</p>
      </section>
    </aside>
    <SeatingTableCardsDialog v-if="tableCardsOpen && activePlan"
                             :plan-name="activePlan.name" :revision="activePlan.planRevision"
                             :groups="tableCardGroups" @close="tableCardsOpen = false" />
    <SeatingRulesDialog v-if="rulesOpen && activePlan && projection"
                        :rules="workspace.ruleConfig.value"
                        :projection="projection"
                        :departments="departments"
                        :can-edit="canEdit"
                        :busy="workspace.busy.value"
                        @close="rulesOpen = false"
                        @update-rules="workspace.ruleConfig.value = $event"
                        @run-rules="handleRunRules"
                        @locate-table="locateRuleConflictTable" />
  </div>
</template>

<style scoped>
.seating-workbench {
  height: calc(100dvh - var(--product-header-height, 54px));
  box-sizing: border-box;
  min-height: 0;
  display: grid;
  grid-template-columns: 268px minmax(0, 1fr) 268px;
  gap: 10px;
  padding: 10px 12px;
  background: #f1f5f9;
  overflow: hidden;
}
.seating-left, .seating-right {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  overflow: hidden;
}
.seating-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  background: #ffffff;
  border: 1px solid #dbe2ee;
  border-radius: 12px;
}
.people-card, .releases-card {
  flex: 1;
  min-height: 0;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.card-head h2, .seating-card h2 {
  margin: 0;
  font-size: 14px;
  color: #1e293b;
}
.filter-pills { display: flex; gap: 2px; }
.filter-pills :deep(.el-button) { margin: 0; padding: 0 7px; height: 24px; min-height: 24px; }
.filter-pills :deep(.el-button[aria-pressed="true"]) { background: #eef5ff; color: #1d4ed8; border-color: #93c5fd; }
.dept-progress-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  max-height: 76px;
  overflow-y: auto;
}
.dept-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: #f8fafc;
  color: #475569;
  font-size: 11px;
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
.person-row {
  width: 100%;
  display: grid;
  gap: 2px;
  padding: 6px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #ffffff;
  text-align: left;
  cursor: pointer;
}
.person-row:hover { border-color: #93c5fd; background: #f8fbff; }
.person-row.selected { border-color: #2563eb; background: #eff6ff; }
.person-main { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 13px; color: #0f172a; }
.vip-tag { padding: 1px 5px; border-radius: 4px; background: #fef3c7; color: #92400e; font-size: 10px; font-weight: 600; }
.person-meta { font-size: 11px; color: #64748b; }
.person-seat { font-size: 11px; color: #94a3b8; }
.person-seat.assigned { color: #1d4ed8; font-weight: 500; }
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
  gap: 8px 12px;
  padding: 8px 12px;
  border-bottom: 1px solid #e2e8f0;
  background: #f8fafc;
}
.seating-stats {
  display: flex;
  flex: 1 1 280px;
  min-width: 0;
  flex-wrap: wrap;
  gap: 6px 10px;
  font-size: 12px;
  color: #475569;
}
.stat-ok { color: #1d4ed8; font-weight: 600; }
.seating-toolbar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; max-width: 100%; }
.strategy-select { width: 136px; }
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
  gap: 14px;
  padding: 6px 12px;
  border-top: 1px solid #e2e8f0;
  background: #f8fafc;
  font-size: 11px;
  color: #475569;
}
.seating-legend span { display: inline-flex; align-items: center; gap: 5px; }
.seating-legend .dot { width: 9px; height: 9px; border-radius: 999px; display: inline-block; border: 1.5px solid transparent; }
.seating-legend .dot.available { background: #fff; border-color: #2563eb; }
.seating-legend .dot.assigned { background: #2563eb; border-color: #1e40af; }
.seating-legend .dot.locked { background: #f59e0b; border-color: #b45309; }
.seating-legend .dot.disabled { background: #cbd5e1; border-color: #64748b; }
.release-list li {
  display: grid;
  gap: 2px;
  padding: 6px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  font-size: 12px;
}
.release-list li.active { border-color: #16a34a; background: #f0fdf4; }
.detail-box, .person-focus-box, .table-batch-box { display: grid; gap: 6px; }
.table-batch-box { margin-top: 6px; padding-top: 8px; border-top: 1px dashed #cbd5e1; }
.table-batch-box :deep(.el-button) { margin-left: 0; justify-content: flex-start; }
.table-lock-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.table-lock-row :deep(.el-button) { justify-content: center; }
.h5-link { font-size: 11.5px; color: #1d4ed8; text-decoration: none; font-weight: 500; }
.h5-link:hover { text-decoration: underline; }
.draft-sync-banner { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.seating-view-badge { font-size: 12px; color: #475569; font-weight: 500; }
.hint { margin: 0; font-size: 12px; color: #64748b; }
</style>
