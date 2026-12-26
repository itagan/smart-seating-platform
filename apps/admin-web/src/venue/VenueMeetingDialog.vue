<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { ElDialog } from "element-plus";
import "element-plus/es/components/dialog/style/css";
import { ElButton, ElCheckbox, ElInputNumber, ElOption, ElSelect } from "../ep";
import {
  allowsStage, changeMeetingKind, directionSources, hasSeatGroups, meetingDensities,
  meetingDirections, meetingInputIssue, meetingKindDescriptions, meetingKinds,
  type MeetingClearSummary, type MeetingDensity, type MeetingInput, type MeetingOptions,
} from "./venue-meeting";

const props = defineProps<{
  input: MeetingInput; options?: MeetingOptions; busy: boolean; conflict: boolean; error: string;
  zones: readonly { id: string; name: string }[];
  clearSummary?: MeetingClearSummary;
  clearing?: boolean;
}>();
const emit = defineEmits<{
  update: [input: MeetingInput]; compare: []; choose: [density: MeetingDensity];
  clearAndCompare: [scope: "furniture" | "all"];
  close: []; reload: [];
}>();
const disabled = computed(() => props.busy || props.conflict);
const missingZone = computed(() => !!props.input.targetFeatureId && !props.zones.some(zone => zone.id === props.input.targetFeatureId));
const issue = computed(() => meetingInputIssue(props.input) || (missingZone.value ? "原分区已不存在，请重新选择目标区域。" : ""));
const isClassroomGroup = computed(() => props.input.workshopTableKind === "CLASSROOM");
const confirmScope = ref<"furniture" | "all" | null>(null);
const resultsRef = ref<HTMLElement>();

const existingBlocked = computed(() => Boolean(props.options?.proposals.some(
  item => !item.canGenerate && item.risks.some(risk => risk.startsWith("既有") || risk.startsWith("当前形式不需要既有") || risk.startsWith("同类设备超过")),
)));
const equipmentBlocked = computed(() => Boolean(props.options?.proposals.some(
  item => !item.canGenerate && item.risks.some(risk => risk.startsWith("既有设备不可复用") || risk.startsWith("当前形式不需要既有") || risk.startsWith("同类设备超过")),
)));
const showClearBanner = computed(() => {
  const s = props.clearSummary;
  if (!s || s.totalCount === 0) return false;
  return s.furnitureCount > 0 || existingBlocked.value;
});
const canClearFurniture = computed(() => (props.clearSummary?.furnitureClearableIds.length ?? 0) > 0);
const canClearAll = computed(() => (props.clearSummary?.allClearableIds.length ?? 0) > 0 && (equipmentBlocked.value || !canClearFurniture.value));
const clearActionCount = computed(() => {
  if (!confirmScope.value || !props.clearSummary) return 0;
  return confirmScope.value === "furniture"
    ? props.clearSummary.furnitureClearableIds.length
    : props.clearSummary.allClearableIds.length;
});

watch(() => props.options, async next => {
  if (next) {
    await nextTick();
    resultsRef.value?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
});

watch(() => props.clearSummary?.totalCount, () => {
  confirmScope.value = null;
});

/** 表单每次输出完整副本，父层可以立刻作废与旧参数对应的方案。 */
function update(patch: Partial<MeetingInput>) {
  emit("update", { ...props.input, ...patch });
}

function requestClear(scope: "furniture" | "all") {
  confirmScope.value = scope;
}

function executeClear() {
  if (!confirmScope.value || disabled.value) return;
  const scope = confirmScope.value;
  confirmScope.value = null;
  emit("clearAndCompare", scope);
}

type MeetingScalePreset = {
  label: string;
  kind: keyof typeof meetingKinds;
  attendance: number;
  includeStage: boolean;
  workshopTableKind?: "LONG_TABLE" | "CLASSROOM";
  unitSeatCount?: number;
};

const MEETING_SCALE_PRESETS: readonly MeetingScalePreset[] = [
  { label: "小型董事 (16)", kind: "BOARDROOM", attendance: 16, includeStage: false },
  { label: "U型会议 (18)", kind: "U_SHAPE", attendance: 18, includeStage: false },
  { label: "研讨教室 (24)", kind: "WORKSHOP", attendance: 24, includeStage: false, workshopTableKind: "CLASSROOM", unitSeatCount: 6 },
  { label: "标准教室 (36)", kind: "CLASSROOM", attendance: 36, includeStage: true },
  { label: "鱼骨培训 (48)", kind: "FISHBONE", attendance: 48, includeStage: true },
  { label: "扇形发布 (96)", kind: "ARENA_ARC", attendance: 96, includeStage: true },
  { label: "阶梯教室 (120)", kind: "CLASSROOM", attendance: 120, includeStage: true },
  { label: "错列晚宴 (120)", kind: "CRESCENT", attendance: 120, includeStage: true },
  { label: "百人宴会 (120)", kind: "BANQUET", attendance: 120, includeStage: true },
  { label: "大型圆桌 (240)", kind: "BANQUET", attendance: 240, includeStage: true },
  { label: "学术报告 (240)", kind: "THEATER", attendance: 240, includeStage: true },
  { label: "千人峰会 (1,000)", kind: "THEATER", attendance: 1000, includeStage: true },
  { label: "万人大会 (10,000)", kind: "THEATER", attendance: 10000, includeStage: true },
];

function isActivePreset(preset: MeetingScalePreset) {
  return props.input.kind === preset.kind
    && props.input.targetAttendance === preset.attendance
    && props.input.includeStage === preset.includeStage
    && (!preset.workshopTableKind || props.input.workshopTableKind === preset.workshopTableKind)
    && (preset.unitSeatCount === undefined || props.input.unitSeatCount === preset.unitSeatCount);
}

function applyMeetingPreset(preset: MeetingScalePreset) {
  const next = changeMeetingKind(props.input, preset.kind);
  emit("update", {
    ...next,
    targetAttendance: preset.attendance,
    includeStage: preset.includeStage,
    ...(preset.workshopTableKind ? { workshopTableKind: preset.workshopTableKind } : {}),
    ...(preset.unitSeatCount !== undefined ? { unitSeatCount: preset.unitSeatCount } : {}),
  });
}
</script>

<template>
  <ElDialog :model-value="true" title="标准会议布局" width="min(900px, calc(100vw - 40px))"
            align-center append-to-body :close-on-click-modal="false" :close-on-press-escape="!busy"
            :show-close="!busy" @update:model-value="value => { if (!value) emit('close'); }">
    <div class="meeting-body">
      <p class="intro">按目标人数比选三档间距。选定后先在画布预览，确认才写入草稿。</p>
      <div v-if="showClearBanner && clearSummary" class="existing-banner" role="region" aria-label="现有物品处理">
        <div class="existing-text">
          <strong>当前房间已有 {{ clearSummary.totalCount }} 件物品</strong><span>（桌椅 {{ clearSummary.furnitureCount }} 件<template v-if="clearSummary.equipmentCount"> · 舞台/设备 {{ clearSummary.equipmentCount }} 件</template><template v-if="clearSummary.lockedCount"> · 已锁定 {{ clearSummary.lockedCount }} 件将跳过</template>）。生成标准布局前需先清空冲突桌椅，清空后可在历史记录中撤销。</span>
          <span v-if="clearSummary.lockedFurnitureCount > 0" class="locked-warn">
            其中 {{ clearSummary.lockedFurnitureCount }} 件桌椅已锁定（或含锁定席位），无法自动清空；清空其余桌椅后仍需回到画布解锁处理才能生成新布局。
          </span>
        </div>
        <div v-if="!confirmScope" class="existing-actions">
          <ElButton v-if="canClearFurniture" size="small" :disabled="disabled || !!issue" @click="requestClear('furniture')">
            {{ clearing ? '正在清空…' : `清空桌椅并比选（${clearSummary.furnitureClearableIds.length}）` }}
          </ElButton>
          <ElButton v-if="canClearAll" size="small" type="warning" plain :disabled="disabled || !!issue" @click="requestClear('all')">
            {{ clearing ? '正在清空…' : `清空全部未锁定并比选（${clearSummary.allClearableIds.length}）` }}
          </ElButton>
        </div>
        <div v-else class="existing-confirm">
          <span>
            确认清空 <b>{{ clearActionCount }}</b> 件未锁定{{ confirmScope === 'furniture' ? '桌椅（保留舞台/屏幕等设备）' : '物品（含设备）' }}并立即重新比选？
          </span>
          <ElButton size="small" type="danger" :disabled="disabled" @click="executeClear">确认清空并比选</ElButton>
          <ElButton size="small" :disabled="disabled" @click="confirmScope = null">取消</ElButton>
        </div>
      </div>
      <div class="meeting-scale-row" aria-label="多规模人数预设">
        <span>规模快填</span>
        <button
          v-for="preset in MEETING_SCALE_PRESETS"
          :key="preset.label"
          type="button"
          class="meeting-scale-chip"
          :class="{ active: isActivePreset(preset) }"
          :aria-pressed="isActivePreset(preset)"
          :disabled="disabled"
          @click="applyMeetingPreset(preset)"
        >
          {{ preset.label }}
        </button>
      </div>
      <form class="parameters" @submit.prevent="emit('compare')">
        <div class="field">
          <label for="meeting-kind">会议形式</label>
          <ElSelect id="meeting-kind" :model-value="input.kind" :disabled="disabled"
                    @change="kind => emit('update', changeMeetingKind(input, kind))">
            <ElOption v-for="(label, kind) in meetingKinds" :key="kind" :label="label" :value="kind" />
          </ElSelect>
        </div>
        <div class="field">
          <label for="meeting-attendance">目标人数</label>
          <ElInputNumber id="meeting-attendance" :model-value="input.targetAttendance" :disabled="disabled"
                         :controls="false" :step="1" @update:model-value="value => update({ targetAttendance: value ?? undefined })" />
        </div>
        <div class="field">
          <label for="meeting-direction">会场前方</label>
          <ElSelect id="meeting-direction" :model-value="input.direction" :disabled="disabled"
                    @change="direction => update({ direction })">
            <ElOption v-for="(label, direction) in meetingDirections" :key="direction" :label="label" :value="direction" />
          </ElSelect>
        </div>
        <div v-if="zones.length || missingZone" class="field">
          <label for="meeting-zone">目标区域</label>
          <ElSelect id="meeting-zone" placeholder="自动选择可用区域" :model-value="input.targetFeatureId ?? ''" :disabled="disabled"
                    @change="id => update({ targetFeatureId: id || null })">
            <ElOption label="自动选择可用区域" value="" />
            <ElOption v-if="missingZone && input.targetFeatureId" label="原分区已不存在" :value="input.targetFeatureId" disabled />
            <ElOption v-for="zone in zones" :key="zone.id" :label="zone.name" :value="zone.id" />
          </ElSelect>
        </div>
        <div v-if="input.kind === 'WORKSHOP'" class="field">
          <label for="meeting-workshop">研讨桌型</label>
          <ElSelect id="meeting-workshop" :model-value="input.workshopTableKind" :disabled="disabled"
                    @change="kind => update({ workshopTableKind: kind, unitSeatCount: kind === 'CLASSROOM' ? 6 : 8 })">
            <ElOption label="长桌式" value="LONG_TABLE" />
            <ElOption label="课桌式" value="CLASSROOM" />
          </ElSelect>
        </div>
        <div v-if="hasSeatGroups(input.kind)" class="field">
          <label for="meeting-seats">每组席数</label>
          <ElSelect id="meeting-seats" :model-value="input.unitSeatCount" :disabled="disabled || isClassroomGroup"
                    @change="unitSeatCount => update({ unitSeatCount })">
            <ElOption v-for="seats in [6, 8, 10, 12]" :key="seats" :label="seats + ' 席'" :value="seats" />
          </ElSelect>
        </div>
        <ElCheckbox v-if="allowsStage(input.kind)" :model-value="input.includeStage" :disabled="disabled"
                    @change="value => update({ includeStage: value === true })">加入舞台</ElCheckbox>
        <ElButton class="compare" native-type="submit" type="primary" :disabled="disabled || !!issue">
          {{ busy && !clearing ? '正在比选…' : '比选三档方案' }}
        </ElButton>
      </form>
      <p class="kind-description">{{ meetingKindDescriptions[input.kind] }}</p>
      <p v-if="issue" class="issue" role="status">{{ issue }}</p>
      <p v-if="error" class="issue" role="alert">{{ error }}</p>
      <ElButton v-if="conflict" :disabled="busy" @click="emit('reload')">加载最新修订并保留输入</ElButton>
      <section v-if="options" ref="resultsRef" class="results" aria-label="三档候选方案">
        <article v-for="item in options.proposals" :key="item.density" class="proposal">
          <header><h3>{{ meetingDensities[item.density] }}</h3><span :class="{ issue: !item.canGenerate }">
            {{ item.canGenerate ? '可预览' : '不可生成' }}
          </span></header>
          <p class="seats"><strong>{{ item.seatCount }}</strong> 席</p>
          <dl>
            <div><dt>物品</dt><dd>{{ item.tableCount }} 桌组 · {{ item.equipmentCount }} 设备</dd></div>
            <div><dt>预计占用</dt><dd><template v-if="item.bounds"><span class="bounds-axis">{{ (item.bounds.maxX - item.bounds.minX).toFixed(1) }} × {{ (item.bounds.maxZ - item.bounds.minZ).toFixed(1) }} 米</span></template><template v-else>—</template></dd></div>
            <div><dt>前方</dt><dd>{{ meetingDirections[item.direction] }} · {{ directionSources[item.directionSource] }}</dd></div>
            <div><dt>区域</dt><dd>{{ item.targetRegionLabel }}<template v-if="item.avoidedFeatureCount"> · 避让 {{ item.avoidedFeatureCount }} 项</template></dd></div>
            <div><dt>设备复用</dt><dd>{{ item.reusedEquipmentIds.length }} 件原位保留</dd></div>
          </dl>
          <ul v-if="item.risks.length" class="issue risks">
            <li v-for="(risk, index) in item.risks" :key="index">{{ risk }}</li>
          </ul>
          <ElButton v-if="item.canGenerate" class="choose" :disabled="disabled" @click="emit('choose', item.density)">
            预览{{ meetingDensities[item.density] }}方案
          </ElButton>
        </article>
      </section>
      <p class="notice">工程预设。尚未执行现场空间检查，不能据此确认通道或无障碍要求。</p>
    </div>
    <template #footer><ElButton :disabled="busy" @click="emit('close')">关闭方案选择</ElButton></template>
  </ElDialog>
</template>

<style scoped>
.meeting-body { color:#24334c; display:grid; gap:14px; max-height:calc(100dvh - 158px); overflow:auto; padding:0 2px 3px; }
.intro, .notice, .issue, .seats { margin:0; }
.intro, .notice, .kind-description { color:#52617b; }
.kind-description { margin:0; font-size:12px; }
.existing-banner { display:grid; gap:8px; padding:10px 12px; border:1px solid #f59e0b; border-radius:8px; background:#fffbeb; color:#78350f; font-size:12px; line-height:1.5; }
.existing-text strong { color:#92400e; }
.locked-warn { display:block; margin-top:4px; color:#b45309; font-weight:500; }
.existing-actions, .existing-confirm { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.existing-actions :deep(.el-button + .el-button), .existing-confirm :deep(.el-button + .el-button) { margin-left:0; }
.meeting-scale-row { display:flex; flex-wrap:wrap; align-items:center; gap:6px; font-size:12px; color:#52617b; }
.meeting-scale-chip { min-height:28px; padding:3px 9px; border-radius:999px; border:1px solid #d4dfef; background:#f4f7fd; color:#2b4682; font-size:12px; cursor:pointer; }
.meeting-scale-chip:hover:not(:disabled) { border-color:#8fb2ef; background:#e9f1ff; }
.meeting-scale-chip.active { border-color:#1769ed; background:#1769ed; color:#ffffff; font-weight:600; }
.parameters { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); align-items:end; gap:10px 14px; }
.field { display:grid; gap:5px; min-width:0; }
.field :deep(.el-input-number) { width:100%; }
.compare { grid-column:-2 / -1; margin-left:0; }
.bounds-axis { white-space:nowrap; display:inline-block; }
.results { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px; }
.proposal { min-width:0; border:1px solid #dbe3ef; border-radius:8px; padding:12px; display:flex; flex-direction:column; gap:8px; background:#f7f9fd; }
.proposal header { display:flex; justify-content:space-between; align-items:baseline; gap:8px; }
.proposal h3 { margin:0; font-size:15px; }
.seats strong { font-size:25px; line-height:1; font-variant-numeric:tabular-nums; }
.proposal dl { margin:0; display:grid; gap:3px; }
.proposal dl div { display:grid; grid-template-columns:4.3em minmax(0,1fr); gap:5px; }
.proposal dt { color:#52617b; }
.proposal dd { margin:0; overflow-wrap:anywhere; }
.choose { margin: auto 0 0; }
.issue { color:#a32623; }
.risks { padding-left:1.25em; max-height:7em; overflow:auto; }
@media(max-width:730px) { .parameters { grid-template-columns:repeat(2,minmax(0,1fr)); } .compare { grid-column:2; } .results { grid-template-columns:1fr; } }
</style>
