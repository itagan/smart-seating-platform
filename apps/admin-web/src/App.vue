<script setup lang="ts">
import { reactive, ref, shallowRef, computed, watch, onBeforeUnmount, nextTick } from "vue";
import {
  IconArmchair,
  IconUsers,
  IconWand,
  IconHistory,
  IconSend,
  IconDownload,
  IconSearch,
  IconSettings,
  IconCheck,
  IconAlertCircle,
  IconLock,
  IconPlus,
  IconArrowRight,
  IconCopy,
  IconDeviceMobile,
  IconRefresh,
  IconPlayerPlay,
  IconMap,
  IconFileSpreadsheet,
  IconLayoutDashboard,
} from "@tabler/icons-vue";
import { createCsv } from "./export";
import VenueCanvas from "./VenueCanvas.vue";
import { sceneEntities, transformScene, type SceneCommand } from "./scene";
import type { Component } from "vue";
import Modal from "./Modal.vue";
import RoomEditor from "./RoomEditor.vue";
import {capacityFromSearch,STANDARD_CAPACITY} from "./room-object-budget";
let capacityPolicy=STANDARD_CAPACITY,capacityError="";
try{capacityPolicy=capacityFromSearch(window.location.search);}catch(e){capacityError=(e as Error).message;}
const venueLab=capacityPolicy.mode==='experiment';
import ActivityJourney from "./ActivityJourney.vue";
import type { ActivityRole } from "./activity-core";
import type { RoomState } from "./room-core";
import type { TemplateWorkspace } from "./template-core";
import { emptyTemplateWorkspace,activeActivity,replaceActiveScene,switchActivity } from "./template-core";
const roomWorkspace = shallowRef(emptyTemplateWorkspace());
const roomState = computed(()=>activeActivity(roomWorkspace.value).scene);
const roomResetKey = ref(0);
const operationsNavOpen=ref(false);
const localMode=ref(true), roomBusy=ref(false), operationsBusy=ref(false), operationsFocus=ref(false);
const roomFocus = ref(false), venueCatalogOpen = ref(true), venueInspectorOpen = ref(true);
const workPeopleOpen = ref(!window.matchMedia('(max-width: 650px)').matches), workInspectorOpen = ref(true);
const rulesLibraryOpen = ref(!window.matchMedia('(max-width: 650px)').matches), rulesInspectorOpen = ref(true);
const workIssuesOpen = ref(false);
import {
  commitSceneCommand,
  createState,
  makeSeats,
  counts,
  snapshot,
  assign,
  removeAssignment,
  toggleLock,
  undo,
  changeRules,
  definitionIssues,
  saveTemplate,
  instantiate,
  createTask,
  advanceTask,
  cancelTask,
  adopt,
  branch,
  saveVersion,
  publish,
  rollback,
  importFixture,
  importErrors,
  commitImport,
  setPersonStatus,
  makeDefinition,
  precheck,
  basicIssues,
  upgradeImpact,
  upgradeInstances,
  relations,
} from "./domain";
import type {
  Person,
  Seat,
  Kind,
  ImportRow,
  Version,
  Snapshot,
} from "./domain";
const s = reactive(createState());
const page = ref("venue"),
  venueMode = ref("room"),
  role = ref("排座人员"),
  modal = ref(""),
  notice = ref(""),
  failure = ref(""),
  query = ref(""),
  personFilter = ref("未排"),
  deptFilter = ref(""),
  selected = ref<string[]>(["P-0421"]),
  seatId = ref("S201"),
  seatIds = ref<string[]>([]),
  zone = ref("A");
const sceneMode = ref("2d");
const sceneRenderer = shallowRef<Component | null>(null);
async function enable3D() {
  sceneFailure.value = "";
  sceneMode.value = "3d";
  try { sceneRenderer.value = (await import("./VenueScene3D.vue")).default; }
  catch { failScene("3D 模块载入失败，请重试或继续使用 2D"); }
}
const sceneFailure = ref("");
const scenePreview = shallowRef<{ command: SceneCommand; seats: Seat[] } | null>(null);
const entities = computed(() => sceneEntities(s.seats));
const currentEntity = computed(() => entities.value.find(e => e.seatIds.includes(seatId.value)));
const sceneDraft = reactive({ x: 0, z: 0, rotation: 0 });
watch(currentEntity, e => { if (e && !scenePreview.value) Object.assign(sceneDraft, { x: Number(e.x.toFixed(3)), z: Number(e.z.toFixed(3)), rotation: e.rotation }); }, { immediate: true });
const affectedPeople = computed(() => Object.values(s.assignments).filter(id => currentEntity.value?.seatIds.includes(id)).length);
function previewScene() {
  act(() => {
    if (preview.value) throw Error("请先处理新增阵列预览");
    if (!currentEntity.value) throw Error("请选择桌组");
    const command = { entityId: currentEntity.value.entityId, baseRevision: s.revision, ...sceneDraft };
    scenePreview.value = { command, seats: transformScene(s.seats, command) };
  });
}
function confirmScene() {
  act(() => {
    if (!scenePreview.value) return;
    commitSceneCommand(s, scenePreview.value.command);
    scenePreview.value = null;
    toast("桌组几何已提交到本地草稿；人员分配、锁定和正式版保持不变");
  });
}
function cancelScene() {
  scenePreview.value = null;
  if (currentEntity.value) Object.assign(sceneDraft, { x: Number(currentEntity.value.x.toFixed(3)), z: Number(currentEntity.value.z.toFixed(3)), rotation: currentEntity.value.rotation });
}
function selectSceneSeat(id: string) {
  if (scenePreview.value) { failure.value = "请先确认或取消桌组预览"; return; }
  seatId.value = id;
}
function failScene(message: string) { sceneFailure.value = message; sceneMode.value = "2d"; }
const nav = [
  { id: "overview", label: "概览", icon: IconLayoutDashboard },
  { id: "venue", label: "会场", icon: IconArmchair },
  { id: "people", label: "人员", icon: IconUsers },
  { id: "workbench", label: "排座工作台", icon: IconMap },
  { id: "rules", label: "规则编排", icon: IconWand },
  { id: "tasks", label: "任务与候选", icon: IconPlayerPlay },
  { id: "versions", label: "版本", icon: IconHistory },
  { id: "release", label: "发布与现场", icon: IconSend },
  { id: "exports", label: "导出中心", icon: IconDownload },
];
const title = computed(
  () => nav.find((n) => n.id === page.value)?.label || "现场查座",
);
const c = computed(() => counts(s)),
  capacity = computed(
    () =>
      s.seats.filter((x) => !x.disabled && !s.disabled.includes(x.id)).length,
  ),
  canEdit = computed(() => ["排座人员", "活动负责人"].includes(role.value)),
  canPublish = computed(() => role.value === "活动负责人");
const used = computed(
  () => new Map(Object.entries(s.assignments).map(([p, x]) => [x, p])),
);
const seatMap = computed(() => new Map(s.seats.map((x) => [x.id, x])));
const focusPerson = computed(() =>
  s.people.find((p) => p.id === selected.value[0]),
);
const focusedSeat = computed(() => seatMap.value.get(seatId.value));
const filtered = computed(() =>
  s.people.filter(
    (p) =>
      (!query.value ||
        `${p.id} ${p.name} ${p.department}`.includes(query.value)) &&
      (!deptFilter.value ||
        (deptFilter.value === "__missing"
          ? !p.department
          : p.department === deptFilter.value)) &&
      (personFilter.value !== "未排" ||
        (p.status === "应排" && !s.assignments[p.id])) &&
      (personFilter.value !== "已排" || !!s.assignments[p.id]),
  ),
);
const shown = ref(40);
watch([query, personFilter, deptFilter], () => (shown.value = 40));
const available = computed(() =>
  s.seats.filter(
    (x) =>
      !used.value.has(x.id) &&
      !x.disabled &&
      !s.disabled.includes(x.id) &&
      !x.reserved &&
      (!zone.value || x.zone === zone.value),
  ),
);
const visiblePeople = computed(() => filtered.value.slice(0, shown.value));
const draftRules = reactive({ ...s.rules });
const ruleBase = ref(s.revision),
  ruleChecked = ref(false),
  ruleChanged = computed(
    () => JSON.stringify(draftRules) !== JSON.stringify(s.rules),
  );
watch(draftRules, () => (ruleChecked.value = false), { deep: true });
const outcome = ref("完整可行"),
  taskBudget = ref("均衡演示"),
  runScope = ref("全场"),
  localScope = computed(() =>
    s.people.filter((p) => selected.value.includes(p.id)),
  );
const templateStep = ref("座位"),
  anchorId = ref("anchor-2"),
  anchor = computed(() =>
    s.template.anchors.find((a) => a.id === anchorId.value),
  ),
  templateProblems = ref<string[]>([]),
  rows = ref(2),
  columns = ref(2),
  preview = ref(false),
  previewBase = ref(28),
  pendingKind = ref<Kind>("长桌"),
  anchorSerial = ref(100),
  mappingZone = ref(""),
  mappingField = ref(""),
  presetCopied = ref(false);
const importType = ref("错误样例"),
  importRows = ref<ImportRow[]>([]),
  importStep = ref(0),
  importBase = ref(28),
  mapping = reactive({ id: "人员编号", name: "姓名", department: "部门" }),
  importDone = ref("");
const importProblems = computed(() => importErrors(importRows.value));
const fieldName = ref("参会类别"),
  fieldType = ref("枚举"),
  fields = ref([
    { name: "部门", type: "文本", required: false },
    { name: "VIP", type: "布尔", required: false },
  ]);
const groupMissing = ref(false),
  groupDepartment = ref("市场部");
const groupCount = computed(
  () =>
    s.people.filter((p) =>
      groupMissing.value
        ? !p.department
        : p.department === groupDepartment.value,
    ).length,
);
const pairs = ref<{ person: string; seat: string }[]>([]),
  pairBase = ref(28),
  pairError = ref(""),
  versionName = ref("彩排版"),
  branchName = ref("候选独立方案"),
  reviewed = ref(""),
  readyVersion = ref(""),
  releaseVersion = ref(""),
  rollbackId = ref("");
const activeRelease = computed(() =>
  s.releases.find((r) => r.id === s.activeRelease),
);
const pickedVersion = computed(
  () =>
    s.versions.find((v) => v.id === releaseVersion.value) || s.versions.at(-1),
);
const comparison = ref<string[]>([]);
const sourceType = ref("正式发布"),
  exportSource = ref(""),
  exportFormat = ref("CSV 人员对照表"),
  exportZone = ref("全场"),
  exportStatus = ref("未创建"),
  exportSnapshot = ref<Snapshot | null>(null),
  exportName = ref("");
const lookup = ref(""),
  lookupRole = ref("工作人员"),
  credential = ref("有效"),
  selfId = ref("P-0421"),
  lookupVersion = ref(""),
  offline = ref(false);
const lookupResults = computed(() => {
  const r = activeRelease.value;
  if (!r || offline.value) return [];
  if (lookupRole.value === "参会者") {
    if (credential.value !== "有效") return [];
    return r.data.people.filter((p) => p.id === selfId.value);
  }
  if (!lookup.value.trim()) return [];
  return r.data.people
    .filter((p) => `${p.name} ${p.id} ${p.department}`.includes(lookup.value))
    .slice(0, 30);
});
const sourceReleaseChanged = computed(
  () => lookupVersion.value && lookupVersion.value !== s.activeRelease,
);
const issues = computed(() => precheck(s, s.seats));
const selectedVersion = computed(() => pickedVersion.value);
const terminal = computed(
  () => s.task && !["排队", "运行中", "验证中"].includes(s.task.state),
);
const currentCandidate = computed(() => s.candidate);
const candidateCounts = computed(() =>
  s.candidate
    ? counts({ ...s.candidate.source, assignments: s.candidate.assignments })
    : null,
);
const candidateStale = computed(
  () =>
    !!s.candidate &&
    (s.candidate.source.revision !== s.revision ||
      s.candidate.source.layout !== s.layout ||
      s.candidate.source.peopleRevision !== s.peopleRevision ||
      s.candidate.source.ruleRevision !== s.ruleRevision),
);
const demoOpen = ref(false),
  viewState = ref("正常"),
  networkFailure = ref(false),
  pending = ref(false),
  layoutTestCount = ref(false);
function toast(text: string) {
  notice.value = text;
  failure.value = "";
}
function act(fn: () => void, editing = true) {
  failure.value = "";
  try {
    if (editing && !canEdit.value)
      throw Error("当前角色只读，请切换有权限的演示角色");
    if (networkFailure.value)
      throw Error("演示网络故障：未提交，请恢复网络后重试");
    fn();
  } catch (e) {
    failure.value = (e as Error).message;
  }
}
function acceptScene(scene:RoomState) {
  if(!canEdit.value)throw Error("当前演示角色只读");
  if(networkFailure.value)throw Error("演示提交故障：未写入，请关闭故障后重试");
  roomWorkspace.value=replaceActiveScene(roomWorkspace.value,scene);
}
function acceptWorkspace(w:TemplateWorkspace) {
  if(networkFailure.value)throw Error("演示提交故障：未写入，请关闭故障后重试");
  roomWorkspace.value=w;
}
function chooseActivity(e:Event) {
  if(venueLab)return;
  const input=e.target as HTMLSelectElement;
  try {
    if(roomBusy.value||operationsBusy.value||preview.value||scenePreview.value||(page.value==="rules"&&ruleChanged.value&&!localMode.value))throw Error("请先确认或取消当前预览／输入");
    if(input.value==="legacy-r6"){localMode.value=false;venueMode.value="layout";}
    else {roomWorkspace.value=switchActivity(roomWorkspace.value,input.value);localMode.value=true;venueMode.value="room";}
    page.value=localMode.value?"venue":"overview"; failure.value=""; notice.value="已切换活动，原活动已确认数据保留。";
  }catch(e){failure.value=(e as Error).message;input.value=localMode.value?roomWorkspace.value.activeId:"legacy-r6";}
}
watch(venueMode,v=>{if(v==="room")localMode.value=true;});
function navigate(id: string) {
  if(venueLab&&id!=='venue'){failure.value="大场实验仅开放布场；请从场景说明显式退出，再使用普通运营演示。";return;}
  failure.value = "";
  if(roomBusy.value||operationsBusy.value){failure.value="请先确认或取消当前预览／输入";return;}
  if(localMode.value){page.value=id;venueMode.value="room";viewState.value="正常";return;}
  if (preview.value || scenePreview.value) {
    failure.value = "请先应用或取消会场预览";
    return;
  }
  if (ruleChanged.value && page.value === "rules" && id !== "rules") {
    failure.value = "规则有未保存修改，请保存或取消修改";
    return;
  }
  page.value = id;
  viewState.value = "正常";
  query.value = "";
  if (id === "people") personFilter.value = "全部";
}
function selectPerson(id: string) {
  selected.value = [id];
  if (s.assignments[id]) seatId.value = s.assignments[id];
}
function toggle(id: string) {
  selected.value = selected.value.includes(id)
    ? selected.value.filter((x) => x !== id)
    : [...selected.value, id];
}
function selectSeat(id: string) {
  seatId.value = id;
  if (demoOpen.value && seatIds.value.includes(id))
    seatIds.value = seatIds.value.filter((x) => x !== id);
}
function preparePairs() {
  act(() => {
    if (!selected.value.length) throw Error("请先选择人员");
    const choices =
      selected.value.length > 1
        ? seatIds.value.length
          ? seatIds.value
          : available.value.slice(0, selected.value.length).map((x) => x.id)
        : [seatId.value];
    if (choices.length !== selected.value.length)
      throw Error("人员与席位数量不一致，请重新选择");
    const ps = selected.value.map((person, i) => ({
      person,
      seat: choices[i],
    }));
    if (ps.length === 1) {
      const occupied = used.value.get(ps[0].seat);
      if (occupied && occupied !== ps[0].person) {
        const old = s.assignments[ps[0].person];
        if (!old) throw Error("未排人员不能挤占已有人员，请选择空席");
        ps.push({ person: occupied, seat: old });
      }
    }
    pairs.value = ps;
    pairBase.value = s.revision;
    pairError.value = "";
    try {
      assign(
        { ...s, assignments: { ...s.assignments }, history: [] } as typeof s,
        ps,
        s.revision,
      );
    } catch (e) {
      pairError.value = (e as Error).message;
    }
    modal.value = "assign";
  });
}
function confirmPairs() {
  act(() => {
    assign(s, pairs.value, pairBase.value);
    modal.value = "";
    toast("安排已保存到草稿；尚未正式发布");
  });
}
function checkedTemplate() {
  act(() => {
    templateProblems.value = definitionIssues(s.template);
    s.template.checked = !templateProblems.value.length;
    toast(
      s.template.checked
        ? "模板检查通过，可以保存可用版本"
        : "存在模板阻断，请修复后复查",
    );
  });
}
function dirtyTemplate() {
  s.template.checked = false;
  s.template.dirty = true;
  templateProblems.value = [];
}
function changeKind() {
  act(() => {
    s.template = makeDefinition(pendingKind.value);
    templateProblems.value = [];
    anchorId.value = "anchor-2";
    templateStep.value = "座位";
    modal.value = "";
  });
}
function addAnchor() {
  act(() => {
    s.template.anchors.push({
      id: `anchor-${++anchorSerial.value}`,
      code: String(s.template.anchors.length + 1).padStart(2, "0"),
      x: 0,
      y: 1.6,
      side: "下侧",
      facing: "朝桌心",
    });
    dirtyTemplate();
  });
}
function removeAnchor() {
  act(() => {
    if (!anchor.value) throw Error("请选择座位锚点");
    s.template.anchors = s.template.anchors.filter(
      (a) => a.id !== anchorId.value,
    );
    dirtyTemplate();
  });
}
function startPreview() {
  act(() => {
    if (scenePreview.value) throw Error("请先处理桌组变换预览");
    if (!s.template.version || s.template.dirty)
      throw Error("先在设计器中检查并保存可用模板");
    preview.value = true;
    previewBase.value = s.revision;
    toast("预览未应用，原布局人数和容量不变");
  });
}
function applyLayout() {
  act(() => {
    instantiate(
      s,
      rows.value * columns.value,
      previewBase.value,
      columns.value,
    );
    preview.value = false;
    toast("桌组已新增到草稿，既有分配保持不变");
  });
}
function saveRules() {
  act(() => {
    if (!ruleChecked.value) throw Error("先校验完整规则集");
    changeRules(s, draftRules, ruleBase.value);
    ruleBase.value = s.revision;
    ruleChecked.value = false;
    toast("新规则修订已保存并用于当前草稿，需重新预检");
  });
}
function checkRules() {
  act(() => {
    if (
      draftRules.weight < 0 ||
      draftRules.weight > 10000 ||
      draftRules.tier < 1 ||
      draftRules.tier > 5
    )
      throw Error("优先层需为 1–5，权重需为 0–10000");
    ruleChecked.value = true;
    toast("演示规则结构/引用检查通过；不等于完整方案可行");
  });
}
function run() {
  act(() => {
    createTask(s, outcome.value);
    page.value = "tasks";
    modal.value = "";
    toast("演示任务已排队；点击推进阶段查看状态变化");
  });
}
function adoptCandidate() {
  act(() => {
    if (!s.candidate) throw Error("没有可采纳候选");
    adopt(s, s.candidate);
    toast("候选已采纳到草稿，仍需保存版本和审核发布");
  });
}
function saveNewVersion() {
  act(() => {
    if (preview.value) throw Error("请先处理预览");
    const v = saveVersion(s, versionName.value);
    modal.value = "";
    releaseVersion.value = v.id;
    toast(`已冻结 ${v.id}，当前草稿可继续编辑`);
  });
}
function publishSelected() {
  act(() => {
    if (!canPublish.value) throw Error("请切换活动负责人角色进行演示发布");
    const v = pickedVersion.value;
    if (!v) throw Error("请先保存固定版本");
    const r = publish(
      s,
      v,
      reviewed.value === v.id,
      readyVersion.value === v.id,
    );
    toast(`演示发布 ${r.id} 生效，查座按此固定版本读取`);
  }, false);
}
function createExport() {
  act(() => {
    const data =
      sourceType.value === "正式发布"
        ? s.releases.find(
            (x) => x.id === (exportSource.value || s.activeRelease),
          )?.data
        : s.versions.find((x) => x.id === exportSource.value)?.data;
    if (!data) throw Error("请选择有效的固定来源版本");
    exportSnapshot.value = JSON.parse(JSON.stringify(data));
    exportName.value =
      sourceType.value === "正式发布"
        ? exportSource.value || s.activeRelease || ""
        : exportSource.value;
    Object.assign(frozenExport, {
      zone: exportZone.value,
      type: sourceType.value,
      format: exportFormat.value,
    });
    exportStatus.value = "生成中";
    setTimeout(() => {
      exportStatus.value = "已就绪";
    }, 500);
  }, false);
}
function csv(data: Snapshot) {
  return createCsv(data, {
    type: frozenExport.type,
    name: exportName.value,
    zone: frozenExport.zone,
  });
}
function download() {
  if (!exportSnapshot.value) return;
  const blob = new Blob([csv(exportSnapshot.value)], {
      type: "text/csv;charset=utf-8",
    }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = `座位对照-${exportName.value}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("已请求浏览器保存固定版本 CSV；PDF/桌卡为打印预览");
}
function setStatus(p: Person, status: Person["status"]) {
  act(() => {
    setPersonStatus(s, p.id, status);
    toast("人员修订已更新，原正式版不变");
  });
}
function loadImport() {
  importRows.value = importFixture(importType.value);
  importBase.value = s.revision;
  importStep.value = 1;
  importDone.value = "";
}
function submitImport() {
  act(() => {
    if (!mapping.id || !mapping.name) throw Error("请映射编号和姓名");
    commitImport(
      s,
      importRows.value.map((r) => ({
        ...r,
        department: mapping.department
          ? r.department
          : s.people.find((p) => p.id === r.external)?.department || "",
      })),
      importBase.value,
    );
    importStep.value = 3;
    importDone.value =
      "导入已确认，人员修订 " + s.peopleRevision + "；文件缺行不删除原人员";
    toast(importDone.value);
  });
}
function fixImport() {
  importRows.value = importRows.value.map((r, i) => ({
    ...r,
    external: `P-${5001 + i}`,
    name: r.name || "修正后的参会者",
  }));
  toast("样例错误已修正，请检查新增/更新摘要再提交");
}
function reset() {
  roomWorkspace.value = emptyTemplateWorkspace();
  localMode.value=true; venueMode.value="room"; roomBusy.value=false; operationsBusy.value=false; operationsFocus.value=false; roomFocus.value=false;
  roomResetKey.value++;
  Object.assign(s, createState());
  Object.assign(draftRules, s.rules);
  ruleBase.value = s.revision;
  selected.value = ["P-0421"];
  seatId.value = "S201";
  seatIds.value = [];
  preview.value = false;
  scenePreview.value = null;
  sceneMode.value = "2d";
  sceneFailure.value = "";
  modal.value = "";
  importStep.value = 0;
  reviewed.value = "";
  readyVersion.value = "";
  networkFailure.value = false;
  viewState.value = "正常";
  role.value = "排座人员";
  zone.value = "A";
  personFilter.value = "未排";
  query.value = "";
  deptFilter.value = "";
  presets.value = [];
  fields.value = [
    { name: "部门", type: "文本", required: false },
    { name: "VIP", type: "布尔", required: false },
  ];
  exportSnapshot.value = null;
  exportStatus.value = "未创建";
  lookupVersion.value = "";
  lookup.value = "";
  lookupRole.value = "工作人员";
  credential.value = "有效";
  offline.value = false;
  page.value = "venue";
  toast("已重置会话活动；原5,000人示意样例可从公共活动入口选择");
}
function snapshotLookup() {
  lookupVersion.value = s.activeRelease || "";
  page.value = "lookup";
}
function simulateRevision() {
  if(localMode.value){act(()=>{acceptScene({...roomState.value,revision:roomState.value.revision+1});toast("已模拟当前活动场景修订变化，旧输入须重新预览");});return;}
  act(() => {
    s.revision++;
    toast("已模拟另一编辑修订；旧预览或候选不能直接覆盖");
  });
}
function currentSeat(p: Person) {
  return seatMap.value.get(s.assignments[p.id])?.code || "未排";
}
function releaseSeat(id: string) {
  const r = activeRelease.value;
  return (
    r?.data.seatCatalog.find((x) => x.id === r.data.assignments[id])?.code ||
    "未排"
  );
}
function key(e: KeyboardEvent) {
  if(localMode.value)return;
  // Room commands own their undo; never route room shortcuts into the legacy seating draft.
  if (page.value === "venue" && venueMode.value === "room") return;
  if (
    ["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement)?.tagName)
  )
    return;
  if (e.key === "Escape" && !modal.value) {
    selected.value = [];
    seatIds.value = [];
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "z" && !modal.value) {
    e.preventDefault();
    act(() => undo(s));
  }
}
window.addEventListener("keydown", key);
onBeforeUnmount(() => window.removeEventListener("keydown", key));
watch(releaseVersion, () => {
  reviewed.value = "";
  readyVersion.value = "";
});
const layoutSeats = computed(() => {
  if (scenePreview.value) return scenePreview.value.seats;
  if (!preview.value) return s.seats;
  const copy = {
    ...s,
    seats: JSON.parse(JSON.stringify(s.seats)),
    history: [],
  } as typeof s;
  try {
    instantiate(
      copy,
      rows.value * columns.value,
      previewBase.value,
      columns.value,
    );
    return copy.seats;
  } catch {
    return s.seats;
  }
});
const printPreview = () => window.print();
const performanceSeats = makeSeats(10000);
const relationTitle = computed(
  () =>
    (
      ({
        圆桌: "首尾闭环",
        长桌: "仅同侧相邻",
        "U 型": "转角连续、开口不闭合",
        课桌式: "每组 3 席、组间不邻接",
        剧院式: "每排按过道分段",
      }) as Record<string, string>
    )[s.template.kind],
);
const topology = computed(() => relations(s.template));
const presets = ref<
  {
    name: string;
    version: number;
    zone: string;
    field: string;
    sourceRevision: number;
    rules: typeof s.rules;
  }[]
>([]);
const presetName = ref("大会规则预设");
const upgradeBase = ref(0);
const upgradeSummary = computed(() => {
  try {
    return upgradeImpact(s);
  } catch {
    return null;
  }
});
const frozenExport = reactive({
  zone: "全场",
  type: "正式发布",
  format: "CSV 人员对照表",
});
const exportPeople = computed(
  () =>
    exportSnapshot.value?.people.filter(
      (p) =>
        frozenExport.zone === "全场" ||
        exportSnapshot.value!.seatCatalog.find(
          (x) => x.id === exportSnapshot.value!.assignments[p.id],
        )?.zone === frozenExport.zone,
    ) || [],
);
function exportSeat(id: string) {
  return (
    exportSnapshot.value?.seatCatalog.find(
      (x) => x.id === exportSnapshot.value!.assignments[id],
    )?.code || "未排"
  );
}
const isMobile = computed(
  () => page.value === "lookup" && lookupRole.value === "参会者",
);
</script>

<template>
  <div v-if="capacityError" role="alert"><p>{{capacityError}}</p><a href="/prototype">返回普通模式空场</a></div>
  <div v-else class="app" :class="{ 'mobile-lookup': isMobile, 'venue-editing': page === 'venue', 'venue-building': localMode && page === 'venue', 'arrangement-editing': ['workbench','rules','tasks'].includes(page), 'canvas-focus': (page === 'venue' && venueMode === 'room' && roomFocus) || operationsFocus }">
    <header class="app-header">
      <a class="brand" href="#workbench" @click.prevent="navigate('workbench')"
        ><IconArmchair :size="25" /><strong>智能排座</strong></a
      ><label class="global-activity">活动<select aria-label="当前活动" :value="localMode?roomWorkspace.activeId:'legacy-r6'" :disabled="venueLab||roomBusy||operationsBusy" @change="chooseActivity"><option v-for="a in roomWorkspace.activities" :key="a.id" :value="a.id">{{a.name}}</option><option value="legacy-r6">原示意样例（未标定）</option></select></label><span class="badge neutral">{{venueLab?`大场实验 · 上限${capacityPolicy.objectLimit}`:'交互原型 · 演示数据'}}</span>
      <nav aria-label="主导航">
        <template v-if="localMode"><button :class="{active:page === 'venue'}" @click="navigate('venue')">会场搭建</button><span class="deferred-seating">排座 · 暂缓开发</span><button :disabled="venueLab" :aria-expanded="operationsNavOpen" @click="operationsNavOpen = !operationsNavOpen">已有运营演示</button></template>
        <button
          v-for="item in nav.filter(i=>!localMode || (operationsNavOpen && i.id!=='exports' && i.id!=='venue'))"
          :key="item.id"
          :class="{ active: page === item.id }"
          @click="navigate(item.id)"
        >
          {{ item.label }}
        </button>
      </nav>
      <button
        class="iconbtn demo-trigger"
        aria-label="演示控制"
        @click="demoOpen = !demoOpen"
      >
        <IconSettings :size="19" />
      </button>
    </header>
    <div v-if="!venueLab" class="legacy-migration-notice" role="note">
      <span>当前为旧版内存原型（刷新清空）；正式会场搭建与基于服务端数据的排座工作台已迁移至新版。</span>
      <a href="/venue">前往新版工作台</a>
    </div>
    <div v-if="demoOpen" class="demo-bar">
      <strong>演示控制</strong
      ><label
        >角色
        <select v-model="role">
          <option>排座人员</option>
          <option>活动负责人</option>
          <option>审核人员</option>
          <option>现场工作人员</option>
        </select></label
      ><label
        >页面状态
        <select v-model="viewState">
          <option>正常</option>
          <option>空数据</option>
          <option>加载中</option>
          <option>错误</option>
        </select></label
      ><label
        ><input v-model="networkFailure" type="checkbox" />模拟提交故障</label
      ><button @click="simulateRevision">模拟修订变化</button
      ><button @click="reset">重置全部样例</button
      ><span>无真实认证、AI、求解器或生产发布</span>
    </div>
    <div v-if="!canEdit" class="alert warn">
      当前角色：{{ role }} · 业务编辑只读；这是角色演示，不是生产权限系统。
    </div>
    <div v-if="failure" class="alert danger" role="alert">
      <IconAlertCircle :size="18" />{{ failure
      }}<button class="textbtn" @click="failure = ''">关闭提示</button>
    </div>
    <div v-if="notice" class="toast" role="status">
      <IconCheck :size="17" />{{ notice
      }}<button class="textbtn" @click="notice = ''">收起</button>
    </div>
    <div v-if="viewState !== '正常'" class="empty-state">
      <IconAlertCircle :size="36" />
      <h2>
        {{
          viewState === "空数据"
            ? "此演示状态暂无数据"
            : viewState === "加载中"
              ? "正在加载演示内容"
              : "演示读取失败"
        }}
      </h2>
      <p>此状态不清空已保存的样例。可以返回恢复，或重置所有演示数据。</p>
      <button class="primary" @click="viewState = '正常'">
        {{ viewState === "错误" ? "重试读取" : "返回正常状态" }}
      </button>
    </div>
    <template v-else>
      <RoomEditor :capacity-policy="capacityPolicy" v-if="localMode && page==='venue'" :key="roomResetKey+roomWorkspace.activeId" :state="roomState" :workspace="roomWorkspace" :can-edit="canEdit" :legacy-seats="s.seats.length" hide-activity-picker :save-scene="acceptScene" :save-workspace="acceptWorkspace" @busy="roomBusy=$event" @focus="roomFocus=$event" />
      <ActivityJourney v-else-if="localMode" :key="roomWorkspace.activeId+roomResetKey" :workspace="roomWorkspace" :page="page" :role="role as ActivityRole" :network-failure="networkFailure" @workspace="acceptWorkspace" @navigate="navigate" @busy="operationsBusy=$event" @focus="operationsFocus=$event" />
      <template v-else>
      <div v-if="!['lookup'].includes(page)" class="toolbar">
        <div class="toolbar-title">
          <select
            v-if="['workbench', 'tasks', 'rules'].includes(page)"
            aria-label="方案选择"
          >
            <option>方案 A</option>
          </select>
          <h1 v-else>{{ title }}</h1>
          <span class="subtle">{{page==='venue' && venueMode==='room' ? '原示意方案修订' : '草稿修订'}} {{ s.revision }}</span
          ><span class="badge neutral">{{
            ruleChanged && page === "rules"
              ? "规则未保存"
              : preview
                ? "预览未应用"
                : "草稿已保存（本次会话）"
          }}</span>
        </div>
        <div class="actions">
          <button
            v-if="page === 'workbench'"
            @click="
              act(() => {
                toast(
                  issues.length
                    ? issues[0]
                    : '样例容量与人席基础检查通过；真实复杂规则待实现',
                );
              }, false)
            "
          >
            <IconCheck :size="17" />检查方案</button
          ><button
            v-if="['workbench', 'tasks'].includes(page)"
            @click="modal = 'task'"
          >
            <IconWand :size="17" />自动排座</button
          ><button
            v-if="['workbench', 'versions'].includes(page)"
            class="primary"
            @click="modal = 'version'"
            :disabled="!canEdit"
          >
            保存版本</button
          ><button
            v-if="page === 'venue'"
            @click="venueMode = venueMode === 'layout' ? 'designer' : 'layout'"
          >
            {{
              venueMode === "layout" ? "自定义桌型设计器" : "返回会场布局"
            }}</button
          ><button
            v-if="page === 'people'"
            class="primary"
            @click="modal = 'import'"
          >
            <IconFileSpreadsheet :size="17" />演示导入</button
          ><button v-if="page === 'rules'" @click="checkRules">
            校验规则集</button
          ><button
            v-if="page === 'rules'"
            class="primary"
            :disabled="!canEdit || !ruleChecked"
            @click="saveRules"
          >
            保存并用于草稿
          </button>
        </div>
      </div>

      <section v-if="page === 'overview'" class="page-content overview">
        <div class="section-heading">
          <div>
            <h2>从会场准备到现场查座</h2>
            <p>同一份名单、同一套规则、可追溯的正式版本。</p>
          </div>
          <span class="badge neutral">本地样例 · 可重置</span>
        </div>
        <div class="inline-metrics">
          <span
            >应排 <b>{{ c.required.toLocaleString() }}</b></span
          ><span
            >已排 <b>{{ c.assigned.toLocaleString() }}</b></span
          ><span
            >未排 <b class="red">{{ c.unassigned }}</b></span
          ><span
            >可用席 <b>{{ capacity.toLocaleString() }}</b></span
          >
        </div>
        <div class="benchmark">
          <button @click="layoutTestCount = !layoutTestCount">
            {{ layoutTestCount ? "关闭万人绘制样例" : "查看独立万人绘制样例" }}
          </button>
          <p class="subtle">
            独立 10,000 席记录，仅观察本机单次绘制；不改变活动 5,500
            席统计，不代表求解性能。
          </p>
          <VenueCanvas
            v-if="layoutTestCount"
            :seats="performanceSeats"
            :occupied="{}"
            :revision="0"
          />
        </div>
        <div class="journeys">
          <button @click="page = 'venue'">
            <IconArmchair />
            <div>
              <h3>建场配置</h3>
              <p>五类桌型、锚点关系、模板检查与实例化</p>
              <small>{{ s.templateVersions.length }} 个可用模板版本</small>
            </div>
            <IconArrowRight /></button
          ><button @click="page = 'people'">
            <IconUsers />
            <div>
              <h3>名单准备</h3>
              <p>字段映射、错误修正、增量确认和分组</p>
              <small>人员修订 {{ s.peopleRevision }}</small>
            </div>
            <IconArrowRight /></button
          ><button @click="page = 'workbench'">
            <IconWand />
            <div>
              <h3>排座处理</h3>
              <p>人工安排、规则预检、任务与候选</p>
              <small>{{ c.unassigned }} 人需要安排</small>
            </div>
            <IconArrowRight /></button
          ><button @click="page = 'release'">
            <IconSend />
            <div>
              <h3>现场交付</h3>
              <p>审核固定版本、演示发布、材料与查座</p>
              <small>{{
                activeRelease ? "有效发布 " + activeRelease.id : "尚无正式发布"
              }}</small>
            </div>
            <IconArrowRight />
          </button>
        </div>
        <h3>准备检查表</h3>
        <table>
          <tbody>
            <tr>
              <td>会场容量</td>
              <td>
                {{
                  capacity >= c.required ? "容量充足，仍需规则预检" : "容量不足"
                }}
              </td>
              <td><button @click="page = 'venue'">查看会场</button></td>
            </tr>
            <tr>
              <td>人员完整度</td>
              <td>
                {{
                  c.unassigned
                    ? `${c.unassigned} 人未排`
                    : "全部应排人员已有席位"
                }}
              </td>
              <td><button @click="page = 'workbench'">继续安排</button></td>
            </tr>
            <tr>
              <td>规则与输入</td>
              <td>
                {{ issues.length ? issues[0] : "本地基础检查未发现阻断" }}
              </td>
              <td><button @click="page = 'rules'">检查规则</button></td>
            </tr>
            <tr>
              <td>版本与发布</td>
              <td>{{ activeRelease ? activeRelease.id : "未发布" }}</td>
              <td><button @click="page = 'release'">审核与发布</button></td>
            </tr>
          </tbody>
        </table>
        <p class="footnote">
          真实 Excel 解析、OR-Tools、AI
          和跨设备权限校验均未接入。全量数据为确定性虚构样例。
        </p>
      </section>

      <div v-if="page === 'workbench'" class="arrangement-panel-bar" aria-label="工作台面板布局">
        <span>已选 {{ selected.length }} 人 · 目标 {{ focusedSeat?.code || '未选择' }}</span>
        <div><button :aria-expanded="workPeopleOpen" aria-controls="work-people" @click="workPeopleOpen=!workPeopleOpen">{{workPeopleOpen ? '收起人员列表' : '展开人员列表'}}</button><button :aria-expanded="workInspectorOpen" aria-controls="work-inspector" @click="workInspectorOpen=!workInspectorOpen">{{workInspectorOpen ? '收起安排属性' : '展开安排属性'}}</button></div>
      </div>
      <div v-if="page === 'workbench'" class="workbench" :class="{'people-collapsed':!workPeopleOpen,'attributes-collapsed':!workInspectorOpen}">
        <aside id="work-people" v-show="workPeopleOpen" class="people-panel">
          <div class="panel-heading">
            <h2>人员</h2>
            <span>{{ filtered.length }} 人</span>
          </div>
          <label class="searchbox"
            ><IconSearch :size="17" /><input
              v-model="query"
              placeholder="搜索姓名或编号"
              aria-label="搜索人员"
          /></label>
          <div class="tabs">
            <button
              v-for="f in ['全部', '未排', '已排']"
              :class="{ active: personFilter === f }"
              @click="personFilter = f"
            >
              {{ f }}
              {{
                f === "全部"
                  ? s.people.length
                  : f === "未排"
                    ? c.unassigned
                    : c.assigned
              }}
            </button>
          </div>
          <select v-model="deptFilter" aria-label="部门筛选">
            <option value="">全部部门</option>
            <option v-for="d in ['市场部', '运营部', '技术部', '行政部']">
              {{ d }}
            </option>
          </select>
          <div class="list-actions">
            <button
              class="textbtn"
              @click="selected = visiblePeople.map((p) => p.id)"
            >
              选择当前 {{ visiblePeople.length }} 人</button
            ><button
              class="textbtn"
              @click="selected = filtered.map((p) => p.id)"
            >
              全部 {{ filtered.length }} 人
            </button>
          </div>
          <div class="people-list">
            <div
              v-for="p in visiblePeople"
              :key="p.id"
              class="person-row"
              :class="{ selected: selected.includes(p.id) }"
            >
              <input
                type="checkbox"
                :aria-label="'选择 ' + p.name"
                :checked="selected.includes(p.id)"
                @change="toggle(p.id)"
              /><button class="person-main" @click="selectPerson(p.id)">
                <strong>{{ p.name }}</strong
                ><small
                  >{{ p.id }} · {{ p.department || "部门缺失" }}</small
                ></button
              ><span
                class="badge"
                :class="s.assignments[p.id] ? 'neutral' : 'warn'"
                >{{ s.assignments[p.id] ? "已排" : "未排" }}</span
              >
            </div>
            <button
              v-if="filtered.length > shown"
              class="load-more"
              @click="shown += 40"
            >
              再显示 40 人
            </button>
            <p v-if="!filtered.length" class="empty-note">
              没有匹配人员，请调整筛选。
            </p>
          </div>
          <div class="selection-footer">
            已选 {{ selected.length }} 人
            <span
              v-if="
                selected.some((id) => !visiblePeople.some((p) => p.id === id))
              "
              >（含当前列表外人员）</span
            ><button class="textbtn" @click="selected = []">清空</button>
          </div>
        </aside>
        <main class="canvas-panel">
          <div class="inline-metrics">
            <span
              >应排 <b>{{ c.required.toLocaleString() }}</b></span
            ><span
              >已排 <b class="green">{{ c.assigned.toLocaleString() }}</b></span
            ><span
              >未排 <b class="red">{{ c.unassigned }}</b></span
            ><span
              >可用席 <b>{{ capacity.toLocaleString() }}</b></span
            >
          </div>
          <VenueCanvas
            :seats="s.seats"
            :occupied="s.assignments"
            :selected="seatId"
            :revision="s.revision"
            @select="selectSeat"
          />
          <div class="canvas-legend">
            <span><i class="legend occupied"></i>已排</span
            ><span><i class="legend vacant"></i>空席</span
            ><span><IconLock :size="14" />锁定</span
            ><span><i class="legend reserved"></i>保留</span
            ><button class="textbtn" @click="act(() => undo(s))">
              撤销上一操作
            </button>
          </div>
          <div class="work-issue-summary"><span><IconAlertCircle class="red" :size="16"/>{{ issues.length ? issues[0] : `${c.unassigned} 人尚未安排座位` }}</span><button class="textbtn" :aria-expanded="workIssuesOpen" aria-controls="work-issue-details" @click="workIssuesOpen=!workIssuesOpen">{{workIssuesOpen ? '收起问题详情' : '展开问题详情'}}</button><button class="textbtn" @click="page='tasks'">任务与候选</button></div>
          <div v-show="workIssuesOpen" id="work-issue-details" class="work-issue-details"><p>问题 {{c.unassigned + issues.length}} · 部分草稿可保存；未排、硬冲突或失效验证未解决前不能发布。</p><button @click="personFilter='未排';workPeopleOpen=true">查看未排人员</button></div>
        </main>
        <aside id="work-inspector" v-show="workInspectorOpen" class="inspector">
          <h2>{{ selected.length > 1 ? "批量安排" : "人员详情" }}</h2>
          <template v-if="focusPerson"
            ><h3>{{ focusPerson.name }}</h3>
            <p class="subtle">{{ focusPerson.id }} · {{currentSeat(focusPerson)}} · {{s.locks.includes(focusPerson.id) ? '已锁定' : '未锁定'}}</p>
            <details class="work-person-details"><summary>{{focusPerson.department || '部门缺失'}} · {{focusPerson.status}} · 资料详情</summary><dl>
              <dt>部门</dt>
              <dd>{{ focusPerson.department || "缺失" }}</dd>
              <dt>状态</dt>
              <dd>{{ focusPerson.status }}</dd>
              <dt>当前席位</dt>
              <dd>{{ currentSeat(focusPerson) }}</dd>
              <dt>锁定</dt>
              <dd>
                {{ s.locks.includes(focusPerson.id) ? "已锁定" : "未锁定" }}
              </dd>
            </dl></details>
            <button
              :disabled="!canEdit || !s.assignments[focusPerson.id]"
              @click="
                act(() => {
                  const id = focusPerson!.id;
                  toggleLock(s, id);
                  toast('锁定状态已更新');
                })
              "
            >
              <IconLock :size="16" />{{
                s.locks.includes(focusPerson.id) ? "显式解锁" : "锁定当前安排"
              }}</button
            ><button
              v-if="s.assignments[focusPerson.id]"
              class="textbtn"
              @click="act(() => removeAssignment(s, focusPerson!.id))"
            >
              移除分配
            </button></template
          >
          <div class="inspector-section">
            <h3>目标席位 <span class="badge neutral">未提交</span></h3>
            <select v-model="zone" aria-label="目标区域">
              <option value="">全部区域</option>
              <option>A</option>
              <option>B</option>
              <option>C</option></select
            ><label
              >空席文字选择<select v-model="seatId" aria-label="目标席位">
                <option
                  v-if="focusedSeat && !available.some((x) => x.id === seatId)"
                  :value="seatId"
                >
                  {{ focusedSeat.code }}（{{
                    used.has(seatId) ? "占用，可检查交换" : "当前选中"
                  }}）
                </option>
                <option
                  v-for="x in available.slice(0, 120)"
                  :key="x.id"
                  :value="x.id"
                >
                  {{ x.code }}
                </option>
              </select></label
            >
            <p>
              {{ available.length }} 个普通空席 ·
              {{ focusedSeat?.code || "尚未选择" }}
            </p>
            <p v-if="selected.length > 1" class="subtle">
              批量按名单选择顺序、目标区域席位顺序预览，逐行确认。
            </p>
            <button
              class="primary full"
              :disabled="!canEdit || !selected.length"
              @click="preparePairs"
            >
              {{ selected.length > 1 ? "预览批量安排" : "预览安排/交换" }}
            </button>
          </div>
          <div class="inspector-section">
            <h3>适用规则</h3>
            <p>VIP 限定 A 区 <span class="badge danger">硬</span></p>
            <p>锁定安排不可移动 <span class="badge danger">硬</span></p>
            <p>同部门尽量同区 <span class="badge blue">软</span></p>
            <button class="textbtn" @click="page = 'rules'">查看完整编排</button
            ><small
              >本地只验证唯一、禁用、保留、锁定、VIP
              及容量；其余复杂规则未接真实求解。</small
            >
          </div>
        </aside>
      </div>

      <div v-if="page === 'venue'" class="venue-page">
        <div class="subnav">
          <button :class="{ active: venueMode === 'room' }" @click="venueMode = 'room'">参数化房间</button>
          <button
            :class="{ active: venueMode === 'layout' }"
            @click="venueMode = 'layout'"
          >
            会场布局</button
          ><button
            :class="{ active: venueMode === 'designer' }"
            @click="venueMode = 'designer'"
          >
            自定义桌型</button
          ><button
            :class="{ active: venueMode === 'relations' }"
            @click="venueMode = 'relations'"
          >
            关系检查</button
          ><button @click="modal = 'mapping'">跨活动配置映射</button>
          <div v-if="venueMode !== 'room'" class="venue-panel-tools"><button :aria-expanded="venueCatalogOpen" aria-controls="venue-catalog" @click="venueCatalogOpen=!venueCatalogOpen">{{venueCatalogOpen ? '收起桌型库' : '展开桌型库'}}</button><button :aria-expanded="venueInspectorOpen" aria-controls="venue-inspector" @click="venueInspectorOpen=!venueInspectorOpen">{{venueInspectorOpen ? '收起属性' : '展开属性'}}</button></div>
        </div>
        <RoomEditor :capacity-policy="capacityPolicy" :key="roomResetKey" v-if="venueMode === 'room'" :state="roomState" :workspace="roomWorkspace" :can-edit="canEdit" :legacy-seats="s.seats.length" @commit="roomWorkspace = replaceActiveScene(roomWorkspace,$event)" @workspace="roomWorkspace=$event" @focus="roomFocus = $event" />
        <div v-else class="editor-grid" :class="{ 'catalog-collapsed': !venueCatalogOpen, 'inspector-collapsed': !venueInspectorOpen }">
          <aside id="venue-catalog" v-show="venueCatalogOpen" class="catalog">
            <h2>常见桌型</h2>
            <button
              v-for="kind in [
                '圆桌',
                '长桌',
                'U 型',
                '课桌式',
                '剧院式',
              ] as Kind[]"
              class="catalog-item"
              :class="{ active: s.template.kind === kind }"
              @click="
                pendingKind = kind;
                modal = 'kind';
              "
            >
              <IconArmchair :size="28" />{{ kind }}
            </button>
            <h3>我的模板</h3>
            <p v-if="!s.templateVersions.length" class="subtle">
              尚无可用模板版本
            </p>
            <button
              v-for="t in s.templateVersions"
              @click="
                act(() => {
                  s.template = JSON.parse(JSON.stringify(t));
                  venueMode = 'designer';
                })
              "
            >
              {{ t.name }} v{{ t.version }}
            </button>
            <p class="footnote">
              模板不包含活动名单与分配，改模板不自动修改实例。
            </p>
          </aside>
          <main class="editor-main">
            <div class="inline-metrics" v-if="venueMode === 'layout'">
              <span
                >原可用席 <b>{{ capacity }}</b></span
              ><span
                >已实例化来源 <b>v{{ s.instanceTemplate || "—" }}</b></span
              ><span v-if="preview"
                >预测新增
                <b>{{ rows * columns * s.template.anchors.length }}</b> 席</span
              >
            </div>
            <div class="definition-toolbar" v-else>
              <strong>{{ s.template.name }}</strong
              ><span class="badge warn">{{
                s.template.dirty
                  ? "模板草稿"
                  : "已保存版本 v" + s.template.version
              }}</span
              ><button
                @click="
                  act(() => {
                    toast('模板草稿保留于本次会话，不代表可用版本');
                  })
                "
              >
                保存草稿</button
              ><button class="primary" @click="checkedTemplate">
                检查模板
              </button>
            </div>
            <template v-if="venueMode === 'layout'">
              <div class="definition-toolbar" aria-label="布局视图">
                <button :class="{ active: sceneMode === '2d' }" :aria-pressed="sceneMode === '2d'" @click="sceneMode = '2d'">2D 平面</button>
                <button :class="{ active: sceneMode === '3d' }" :aria-pressed="sceneMode === '3d'" @click="enable3D">3D 示意</button>
                <span>布局 {{ s.layout }} · 草稿修订 {{ s.revision }} · 未标定</span>
              </div>
              <div v-if="sceneFailure" class="alert warn" role="status">{{ sceneFailure }}。已返回 2D；可重试 3D。</div>
              <component :is="sceneRenderer" v-if="sceneMode === '3d' && sceneRenderer" :seats="layoutSeats" :occupied="s.assignments" :revision="s.revision" :selected="seatId" @select="selectSceneSeat" @failed="failScene" />
              <div v-else-if="sceneMode === '3d'" class="canvas-host" role="status">正在载入 3D 模块…</div>
              <VenueCanvas v-else :seats="layoutSeats" :occupied="s.assignments" :revision="s.revision + (preview || scenePreview ? 1000000 : 0)" :selected="seatId" @select="selectSceneSeat" />
            </template>
            <VenueCanvas v-else :definition="s.template.anchors" :kind="s.template.kind" :selected="anchorId" :relations="venueMode === 'relations'" :extra-edge="s.template.extraEdge" :revision="s.revision" @select="anchorId = $event" />
            <div v-if="scenePreview" class="scene-preview" role="status">
              <strong>桌组变换预览 · 尚未提交</strong>
              <p>{{ currentEntity?.table }}：X {{ currentEntity?.x }} → {{ scenePreview.command.x }}，Z {{ currentEntity?.z }} → {{ scenePreview.command.z }}，角度 {{ currentEntity?.rotation }}° → {{ scenePreview.command.rotation }}°。</p>
              <p>修订 {{ scenePreview.command.baseRevision }} → 当前 {{ s.revision }}；{{ currentEntity?.seatIds.length }} 席 / {{ affectedPeople }} 人的几何位置变化，分配不变。</p>
              <p v-if="scenePreview.command.baseRevision !== s.revision" class="alert danger">输入已过期，不能覆盖当前草稿。保留意图后重新预览。</p>
              <button @click="cancelScene">取消预览</button>
              <button v-if="scenePreview.command.baseRevision !== s.revision" :disabled="!canEdit" @click="previewScene">按当前修订重新预览</button>
              <button class="primary" :disabled="!canEdit || scenePreview.command.baseRevision !== s.revision" @click="confirmScene">确认桌组变换</button>
            </div>
            <div class="alert danger" v-if="templateProblems.length">
              {{ templateProblems.join("；") }}
            </div>
            <div class="preview-strip" v-if="preview">
              <div>
                <strong
                  >新增预览：{{ rows * columns }} 桌 ·
                  {{ rows * columns * s.template.anchors.length }} 席</strong
                ><small
                  >仅新增，不修改现有安排；应用后可用席
                  {{
                    capacity + rows * columns * s.template.anchors.length
                  }}</small
                >
              </div>
              <button @click="preview = false">取消预览</button
              ><button class="primary" @click="applyLayout">应用到草稿</button>
            </div>
            <div class="preview-strip" v-else>
              <span>{{
                venueMode === "layout"
                  ? "会场草稿 · 有人员分配的对象变更需重新检查"
                  : `${s.template.anchors.length} 个独立座位锚点 · ${s.template.checked ? "检查通过" : "关系/几何待检查"}`
              }}</span
              ><button
                v-if="venueMode !== 'layout'"
                :disabled="!s.template.checked || !canEdit"
                @click="
                  act(() => {
                    const v = saveTemplate(s);
                    toast(`已保存可用模板 v${v}，尚未用于会场`);
                  })
                "
              >
                保存为可用模板
              </button>
            </div>
          </main>
          <aside id="venue-inspector" v-show="venueInspectorOpen" class="inspector">
            <template v-if="venueMode === 'layout'">
              <h2>桌组几何编辑</h2>
              <label>选择桌组<select aria-label="选择桌组" :value="currentEntity?.entityId" :disabled="!!scenePreview" @change="selectSceneSeat(entities.find(e => e.entityId === ($event.target as HTMLSelectElement).value)!.seatIds[0])"><option v-for="e in entities" :key="e.entityId" :value="e.entityId">{{ e.table }} · {{ e.kind }}</option></select></label>
              <template v-if="currentEntity">
                <small>{{ currentEntity.entityId }} · {{ currentEntity.seatIds.length }} 席</small>
                <p class="footnote">旧像素示意单位，尚未标定；高度为低模示意，不做米制距离、通道或碰撞认证。</p>
                <label>X（示意单位）<input aria-label="桌组 X" v-model.number="sceneDraft.x" type="number" :disabled="!!scenePreview || !canEdit" /></label>
                <label>Z（示意单位）<input aria-label="桌组 Z" v-model.number="sceneDraft.z" type="number" :disabled="!!scenePreview || !canEdit" /></label>
                <label>旋转角度（°）<input aria-label="桌组旋转角度" v-model.number="sceneDraft.rotation" type="number" :disabled="!!scenePreview || !canEdit" /></label>
                <p v-if="!canEdit" class="footnote">当前角色只读，可切换视图与查看桌组。</p>
                <button class="primary full" :disabled="!canEdit || preview || !!scenePreview" @click="previewScene">预览桌组变换</button>
                <button :disabled="!canEdit || !s.history.length || !!scenePreview" @click="act(() => undo(s))">撤销上次草稿操作</button>
                <details><summary>异常演示（本地）</summary>
                  <button :disabled="!scenePreview" @click="act(() => { s.revision++; toast('演示：草稿修订已变化，几何未修改'); })">模拟旧修订冲突</button>
                  <button :disabled="sceneMode !== '3d'" @click="failScene('演示 3D 失败，未提交预览已保留')">演示 3D 失败</button>
                </details>
              </template>
              <h3>新增桌组参数</h3>
              <p>
                来源：{{ s.template.name }} v{{
                  s.template.version || "未保存"
                }}
              </p>
              <label
                >阵列行数<input
                  v-model.number="rows"
                  type="number"
                  min="1"
                  max="5" /></label
              ><label
                >阵列列数<input
                  v-model.number="columns"
                  type="number"
                  min="1"
                  max="10"
              /></label>
              <p>每桌 {{ s.template.anchors.length }} 席</p>
              <button class="primary full" @click="startPreview">
                批量新增预览</button
              ><button @click="modal = 'restore'">恢复来源参数</button
              ><button :disabled="preview || !!scenePreview" @click="modal = 'version'">
                保存布局快照
              </button>
              <h3>模板版本隔离</h3>
              <p>
                当前实例来源 v{{ s.instanceTemplate || "—" }}；模板最新 v{{
                  s.templateVersions.length || "—"
                }}
              </p>
              <button
                @click="
                  upgradeBase = s.revision;
                  modal = 'upgrade';
                "
              >
                查看升级差异
              </button></template
            ><template v-else
              ><h2>
                {{ venueMode === "relations" ? "关系口径" : "座位属性" }}
              </h2>
              <template v-if="venueMode === 'designer'"
                ><select v-model="anchorId" aria-label="选中锚点">
                  <option v-for="a in s.template.anchors" :value="a.id">
                    席位 {{ a.code }}
                  </option>
                </select>
                <div v-if="anchor">
                  <label
                    >席号<input
                      v-model="anchor.code"
                      @input="dirtyTemplate" /></label
                  ><label
                    >X（米）<input
                      v-model.number="anchor.x"
                      type="number"
                      step=".1"
                      @input="dirtyTemplate" /></label
                  ><label
                    >Y（米）<input
                      v-model.number="anchor.y"
                      type="number"
                      step=".1"
                      @input="dirtyTemplate" /></label
                  ><label
                    >朝向<select
                      v-model="anchor.facing"
                      @change="dirtyTemplate"
                    >
                      <option>朝桌心</option>
                      <option>面向舞台</option>
                    </select></label
                  >
                </div>
                <button @click="addAnchor">
                  <IconPlus :size="15" />添加锚点</button
                ><button @click="modal = 'deleteAnchor'">删除选中锚点</button
                ><label
                  >宽度（米）<input
                    v-model.number="s.template.width"
                    type="number"
                    step=".1"
                    @input="dirtyTemplate" /></label
                ><label
                  >深度（米）<input
                    v-model.number="s.template.depth"
                    type="number"
                    step=".1"
                    @input="dirtyTemplate" /></label></template
              ><template v-else
                ><p class="badge blue">{{ relationTitle }}</p>
                <p>关系使用稳定锚点编号；过道或分组边界不会因靠近而消失。</p>
                <dl>
                  <dt>有效邻接</dt>
                  <dd>{{ topology.adjacent.length }} 条</dd>
                  <dt>对面</dt>
                  <dd>{{ topology.opposite.length }} 对</dd>
                </dl>
                <button
                  v-if="s.template.kind === '长桌'"
                  @click="
                    act(() => {
                      s.template.extraEdge = true;
                      dirtyTemplate();
                      checkedTemplate();
                    })
                  "
                >
                  演示加入 04—05 跨侧邻接
                </button>
                <div v-if="s.template.extraEdge" class="alert danger">
                  跨侧邻接不符合当前口径
                </div>
                <button
                  class="primary full"
                  @click="
                    act(() => {
                      s.template.extraEdge = false;
                      dirtyTemplate();
                      checkedTemplate();
                    })
                  "
                >
                  移除跨侧邻接并复查
                </button>
                <p class="footnote">
                  圆桌为闭环，U
                  型转角、剧院式过道和课桌内/跨桌关系采用不同口径；此双侧编辑样例不作为通用礼宾标准。
                </p></template
              ></template
            >
          </aside>
        </div>
      </div>

      <section v-if="page === 'people'" class="page-content">
        <div class="section-heading">
          <div>
            <h2>人员名单与自定义字段</h2>
            <p>
              {{ s.people.length }} 人 · 人员修订 {{ s.peopleRevision }} ·
              重名通过编号区分
            </p>
          </div>
          <div class="actions">
            <button @click="modal = 'field'">自定义字段</button
            ><button @click="modal = 'group'">分组条件</button
            ><button @click="modal = 'import'">加载导入样例</button>
          </div>
        </div>
        <div class="filter-row">
          <label class="searchbox"
            ><IconSearch :size="17" /><input
              v-model="query"
              placeholder="搜索姓名、编号、部门"
              aria-label="名单搜索" /></label
          ><select v-model="deptFilter">
            <option value="">全部部门</option>
            <option>市场部</option>
            <option>运营部</option>
            <option>技术部</option>
            <option>行政部</option></select
          ><span>命中 {{ filtered.length }} 人</span
          ><button @click="personFilter = '全部'">显示全部状态</button>
        </div>
        <table>
          <thead>
            <tr>
              <th>编号</th>
              <th>姓名</th>
              <th>部门</th>
              <th>参会状态</th>
              <th>当前席位</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in visiblePeople" :key="p.id">
              <td>{{ p.id }}</td>
              <td>
                {{ p.name }} <span v-if="p.vip" class="badge blue">VIP</span>
              </td>
              <td>{{ p.department || "缺失" }}</td>
              <td>
                <select
                  :value="p.status"
                  :aria-label="'状态 ' + p.id"
                  :disabled="!canEdit"
                  @change="
                    setStatus(
                      p,
                      ($event.target as HTMLSelectElement)
                        .value as Person['status'],
                    )
                  "
                >
                  <option>应排</option>
                  <option>候补</option>
                  <option>缺席</option>
                  <option>取消</option>
                </select>
              </td>
              <td>{{ currentSeat(p) }}</td>
              <td>
                <button
                  @click="
                    selectPerson(p.id);
                    page = 'workbench';
                  "
                >
                  定位
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <button v-if="filtered.length > shown" @click="shown += 40">
          再显示 40 人
        </button>
        <p class="footnote">
          状态变更会更新人员修订；已发布名单保持原快照。锁定人员需先显式解锁，不能通过状态修改绕过。
        </p>
      </section>

      <div v-if="page === 'rules'" class="arrangement-panel-bar" aria-label="规则面板布局"><span>规则条件{{ruleChanged ? '已修改 · 尚未保存' : '与草稿一致'}}</span><div><button :aria-expanded="rulesLibraryOpen" aria-controls="rules-library" @click="rulesLibraryOpen=!rulesLibraryOpen">{{rulesLibraryOpen ? '收起规则模板' : '展开规则模板'}}</button><button :aria-expanded="rulesInspectorOpen" aria-controls="rules-inspector" @click="rulesInspectorOpen=!rulesInspectorOpen">{{rulesInspectorOpen ? '收起规则条件' : '展开规则条件'}}</button></div></div>
      <section v-if="page === 'rules'" class="rules-grid" :class="{'library-collapsed':!rulesLibraryOpen,'conditions-collapsed':!rulesInspectorOpen}">
        <aside id="rules-library" v-show="rulesLibraryOpen" class="catalog">
          <h2>规则模板</h2>
          <button
            v-for="r in [
              '指定区域',
              '固定席位',
              '禁止同桌',
              '同部门聚集',
              '礼宾靠前',
              '最小换座',
            ]"
            class="catalog-item"
            @click="toast(r + '：已在中间编排中展示。真实复杂规则编译待实现。')"
          >
            <IconWand :size="20" />{{ r }}
          </button>
          <div class="ai-draft">
            <span class="badge neutral">AI 草稿 · 演示</span>
            <h3>靠前安排</h3>
            <button @click="modal = 'ai'">审阅草稿</button
            ><small>未接真实 AI，不可开关直接启用</small>
          </div>
        </aside>
        <main class="rule-stack">
          <h2>已配置 6 条规则</h2>
          <div class="alert info">
            系统不变量：人席唯一、禁用席、权限隔离 · 不可关闭
          </div>
          <section class="rule-group">
            <h3>硬约束 · 3 条 · 同时满足</h3>
            <div class="rule-row">
              <IconLock /><strong>VIP 指定区域</strong
              ><span class="badge danger">硬</span
              ><button @click="modal = 'ruleImpact'">检查范围</button>
            </div>
            <div class="rule-row">
              <IconLock /><strong>锁定安排</strong
              ><small>只读来源 {{ s.locks.length }} 人</small
              ><button @click="page = 'workbench'">查看锁定</button>
            </div>
            <div class="rule-row">
              <IconLock /><strong>禁止同桌</strong
              ><span class="badge neutral">配置展示，未参与本地求解</span>
            </div>
          </section>
          <section class="rule-group">
            <h3>软目标 · 优先层 1</h3>
            <div class="rule-row">
              <strong>礼宾靠前</strong><span>权重 100</span
              ><button @click="modal = 'tier'">调整层级</button>
            </div>
            <div class="rule-row">
              <strong>最小换座</strong><span>权重 80</span
              ><small>优化结果为演示</small>
            </div>
          </section>
          <section class="rule-group">
            <h3>软目标 · 优先层 {{ draftRules.tier }}</h3>
            <div class="rule-row selected">
              <strong>同部门尽量同区</strong
              ><span>权重 {{ draftRules.weight }}</span>
            </div>
          </section>
          <div class="alert info">
            先满足全部硬规则，再按软目标层级优化；同层权重仅作用于本层。
          </div>
          <p class="footnote">
            配置语义展示不等于真实求解能力。原型只执行唯一、容量、禁用、保留、VIP、锁定及输入修订检查。
          </p>
        </main>
        <aside id="rules-inspector" v-show="rulesInspectorOpen" class="inspector">
          <h2>同部门尽量同区</h2>
          <label
            >条件组<select v-model="draftRules.condition">
              <option value="AND">全部满足 AND</option>
              <option value="OR">任一满足 OR</option>
            </select></label
          ><label
            >参会状态<select>
              <option>应排</option>
            </select></label
          ><label
            >部门条件<select v-model="draftRules.department">
              <option value="">部门不为空</option>
              <option>市场部</option>
              <option>运营部</option>
              <option>技术部</option>
            </select></label
          ><label
            >缺失部门策略<select v-model="draftRules.excludeMissing">
              <option :value="true">排除并提示</option>
              <option :value="false">独立组</option>
            </select></label
          ><label
            >优先层<input
              v-model.number="draftRules.tier"
              type="number"
              min="1"
              max="5" /></label
          ><label
            >层内权重<input
              v-model.number="draftRules.weight"
              type="number"
              min="0"
              max="10000"
          /></label>
          <div class="rule-preview">
            <strong
              >命中
              {{
                s.people.filter((p) =>
                  draftRules.condition === "OR"
                    ? p.status === "应排"
                    : p.status === "应排" &&
                      (draftRules.department
                        ? p.department === draftRules.department
                        : !draftRules.excludeMissing || !!p.department),
                ).length
              }}
              人</strong
            >
            <p>排除不等于免排座；仍须满足其他规则。</p>
          </div>
          <button @click="modal = 'ruleImpact'">VIP 容量与修复</button
          ><button @click="modal = 'preset'">另存规则预设</button
          ><button
            class="textbtn"
            @click="
              Object.assign(draftRules, s.rules);
              ruleBase = s.revision;
              ruleChecked = false;
            "
          >
            取消未保存修改</button
          ><small
            >来源：大会标准规则 v1 ·
            {{ ruleChanged ? "已修改" : "未修改" }}</small
          >
        </aside>
      </section>

      <section v-if="page === 'tasks'" class="page-content task-page">
        <div class="section-heading">
          <div>
            <h2>任务与候选</h2>
            <p>阶段为可控演示，未连接求解器；每次任务保持固定输入。</p>
          </div>
          <button class="primary" @click="modal = 'task'">配置新任务</button>
        </div>
        <div class="alert danger" v-if="issues.length">
          {{ issues[0] }} · 先修复当前输入，不创建新任务。
        </div>
        <div v-if="!s.task" class="empty-state">
          <IconWand :size="38" />
          <h3>尚无排座任务</h3>
          <button @click="modal = 'task'">开始配置</button>
        </div>
        <template v-else
          ><div class="task-strip">
            <div>
              <strong>{{ s.task.id }}</strong
              ><span class="badge blue">{{ s.task.state }}</span
              ><span v-if="s.task.cancelRequested" class="badge warn"
                >已请求取消</span
              >
            </div>
            <p>
              源草稿 {{ s.task.source.revision }} · 布局
              {{ s.task.source.layout }} · 人员
              {{ s.task.source.peopleRevision }} · 规则
              {{ s.task.source.ruleRevision }}
            </p>
            <div class="stepper">
              <span
                v-for="x in ['排队', '运行中', '验证中', '完成']"
                :class="{ active: x === s.task.state }"
                >{{ x }}</span
              >
            </div>
            <button :disabled="!!terminal" @click="act(() => advanceTask(s))">
              推进演示阶段</button
            ><button
              :disabled="!!terminal || s.task.cancelRequested"
              @click="act(() => cancelTask(s))"
            >
              请求取消
            </button>
            <p v-if="s.task.state === '已取消'">
              任务已取消，没有自动采纳结果。
            </p>
            <p v-if="s.task.outcome === '无解' && terminal">
              演示：当前受支持样例模型无解。此状态由情景选择触发，不是实际证明。
            </p>
            <p v-if="s.task.state === '失败'" class="red">
              演示基础设施失败，不是业务无解。输入和旧候选保留。
            </p>
            <p v-if="s.task.state === '超时'">
              预算耗尽 ·
              {{
                s.task.candidate
                  ? "已有候选保留"
                  : "暂未找到完整可行候选，不等于无解"
              }}
            </p>
          </div>
          <div v-if="currentCandidate" class="candidate">
            <div class="section-heading">
              <h3>候选 {{ currentCandidate.id }}</h3>
              <span class="badge" :class="candidateStale ? 'warn' : 'blue'">{{
                candidateStale ? "当前草稿已变化" : "源输入匹配"
              }}</span>
            </div>
            <div class="compare-grid">
              <section>
                <h3>候选 · 原输入</h3>
                <p>
                  基础修订 {{ currentCandidate.source.revision }} · 规则
                  {{ currentCandidate.source.ruleRevision }}
                </p>
                <div class="inline-metrics">
                  <span
                    >已排 <b>{{ candidateCounts?.assigned }}</b></span
                  ><span
                    >未排 <b>{{ candidateCounts?.unassigned }}</b></span
                  >
                </div>
                <p>
                  样例基础检查
                  {{
                    basicIssues(
                      {
                        ...currentCandidate.source,
                        assignments: currentCandidate.assignments,
                      },
                      s.seats,
                    ).length
                      ? "未通过"
                      : "通过"
                  }}
                </p>
                <small>这是情景生成结果，未证明真实完整规则可行或最优。</small>
              </section>
              <section>
                <h3>方案 A · 当前草稿</h3>
                <p>草稿修订 {{ s.revision }} · 规则 {{ s.ruleRevision }}</p>
                <div class="inline-metrics">
                  <span
                    >已排 <b>{{ c.assigned }}</b></span
                  ><span
                    >未排 <b>{{ c.unassigned }}</b></span
                  >
                </div>
                <small>{{
                  candidateStale
                    ? "不能覆盖；可另存旧输入分支或按当前输入重配任务"
                    : "采纳只修改草稿，不自动发布"
                }}</small>
              </section>
            </div>
            <div class="actions">
              <button
                class="primary"
                :disabled="candidateStale || !canEdit"
                @click="adoptCandidate"
              >
                采纳到当前草稿</button
              ><button @click="modal = 'branch'">另存独立方案</button
              ><button @click="modal = 'task'">按当前草稿重配任务</button
              ><button @click="simulateRevision">演示修订冲突</button>
            </div>
            <div class="alert warn" v-if="currentCandidate.partial">
              部分结果仍有未排人员，只能作为中间草稿，不可发布。
            </div>
          </div></template
        >
      </section>

      <section v-if="page === 'versions'" class="page-content">
        <div class="section-heading">
          <h2>不可变方案版本</h2>
          <button class="primary" @click="modal = 'version'">
            保存当前版本
          </button>
        </div>
        <p>
          草稿继续变化不会改写已保存版本。勾选两个版本可以比较人数、输入和实际换座。
        </p>
        <table>
          <thead>
            <tr>
              <th>选择</th>
              <th>版本</th>
              <th>名称</th>
              <th>输入修订</th>
              <th>已排 / 未排</th>
              <th>下一步</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="v in s.versions" :key="v.id">
              <td>
                <input
                  v-model="comparison"
                  type="checkbox"
                  :value="v.id"
                  :aria-label="'比较 ' + v.id"
                />
              </td>
              <td>{{ v.id }}</td>
              <td>{{ v.name }}</td>
              <td>
                {{ v.data.revision }} / 人员 {{ v.data.peopleRevision }} / 规则
                {{ v.data.ruleRevision }}
              </td>
              <td>
                {{ counts(v.data).assigned }} / {{ counts(v.data).unassigned }}
              </td>
              <td>
                <button
                  @click="
                    releaseVersion = v.id;
                    page = 'release';
                  "
                >
                  审核此版本
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="!s.versions.length" class="empty-note">
          尚无版本，请保存当前草稿。
        </p>
        <button :disabled="comparison.length !== 2" @click="modal = 'compare'">
          比较两个版本
        </button>
        <h3>候选独立分支</h3>
        <p v-for="b in s.branches">
          {{ b.id }} · {{ b.name }} · 原规则 {{ b.data.ruleRevision }} ·
          不含发布授权
        </p>
        <p v-if="!s.branches.length" class="subtle">没有从旧候选另存的分支。</p>
      </section>

      <section v-if="page === 'release'" class="page-content">
        <div class="section-heading">
          <div>
            <h2>审核与演示发布</h2>
            <p>正式版读取路径与草稿隔离；此页仅在浏览器本地演示。</p>
          </div>
          <button @click="snapshotLookup">进入现场查座</button>
        </div>
        <div class="alert info">
          有效发布：{{
            activeRelease
              ? activeRelease.id + " · " + activeRelease.name
              : "尚无正式版"
          }}。发布准备失败时原版继续生效。
        </div>
        <label
          >固定待审核版本<select
            v-model="releaseVersion"
            aria-label="待发布版本"
          >
            <option value="">选择版本</option>
            <option v-for="v in s.versions" :value="v.id">
              {{ v.id }} · {{ v.name }}
            </option>
          </select></label
        >
        <div v-if="selectedVersion" class="release-checks">
          <h3>{{ selectedVersion.id }} · {{ selectedVersion.name }}</h3>
          <dl>
            <dt>全部应排人员</dt>
            <dd>
              {{
                counts(selectedVersion.data).unassigned === 0
                  ? "已全部入座"
                  : counts(selectedVersion.data).unassigned +
                    " 人未排，阻断发布"
              }}
            </dd>
            <dt>基础人席/规则检查</dt>
            <dd>
              {{
                precheck(selectedVersion.data, s.seats).length
                  ? precheck(selectedVersion.data, s.seats)[0]
                  : "本地受支持检查通过"
              }}
            </dd>
            <dt>活动当前输入</dt>
            <dd>
              {{
                selectedVersion.data.ruleRevision === s.ruleRevision &&
                selectedVersion.data.peopleRevision === s.peopleRevision &&
                selectedVersion.data.layout === s.layout
                  ? "匹配"
                  : "已变化，需重新绑定并复核"
              }}
            </dd>
            <dt>审核</dt>
            <dd>
              {{
                reviewed === selectedVersion.id ? "已审核此固定版本" : "待审核"
              }}
            </dd>
            <dt>索引与材料</dt>
            <dd>
              {{
                readyVersion === selectedVersion.id
                  ? "本地读模型就绪"
                  : "未准备"
              }}
            </dd>
          </dl>
          <div class="actions">
            <button
              :disabled="role !== '审核人员'"
              @click="
                reviewed = selectedVersion!.id;
                toast('审核绑定此固定版本');
              "
            >
              确认审核此版本</button
            ><button
              @click="
                act(() => {
                  readyVersion = selectedVersion!.id;
                  toast('本地演示索引与材料已准备');
                }, false)
              "
            >
              准备索引与材料</button
            ><button
              class="primary"
              :disabled="!canPublish"
              @click="publishSelected"
            >
              正式发布（本地演示）
            </button>
          </div>
          <p class="subtle">
            演示审核分离：切换审核人员完成审核，再切换活动负责人发布。生产认证及安全审计待实现。
          </p>
        </div>
        <h3>发布与回滚记录</h3>
        <table>
          <thead>
            <tr>
              <th>发布</th>
              <th>来源</th>
              <th>状态</th>
              <th>时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in s.releases">
              <td>{{ r.id }}</td>
              <td>{{ r.versionId }} · {{ r.name }}</td>
              <td>{{ r.id === s.activeRelease ? "当前有效" : "历史" }}</td>
              <td>
                {{
                  new Date(r.time).toLocaleString("zh-CN", {
                    timeZone: "Asia/Shanghai",
                  })
                }}
              </td>
              <td>
                <button
                  :disabled="r.id === s.activeRelease || !canPublish"
                  @click="
                    rollbackId = r.id;
                    modal = 'rollback';
                  "
                >
                  预览回滚
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="!s.releases.length" class="empty-note">
          先完成排座并保存完整版本，再按门禁发布。
        </p>
      </section>

      <section v-if="page === 'exports'" class="page-content">
        <div class="section-heading">
          <h2>固定版本导出与打印预览</h2>
          <span class="badge neutral">CSV 可下载 · PDF 使用浏览器打印</span>
        </div>
        <div class="form-grid">
          <label
            >来源类型<select v-model="sourceType" @change="exportSource = ''">
              <option>正式发布</option>
              <option>草稿版本</option>
            </select></label
          ><label
            >固定来源<select v-model="exportSource">
              <option value="">选择来源</option>
              <template v-if="sourceType === '正式发布'"
                ><option v-for="r in s.releases" :value="r.id">
                  {{ r.id }} · {{ r.name }}
                </option></template
              ><template v-else
                ><option v-for="v in s.versions" :value="v.id">
                  {{ v.id }} · {{ v.name }}
                </option></template
              >
            </select></label
          ><label
            >区域<select v-model="exportZone">
              <option>全场</option>
              <option>A</option>
              <option>B</option>
              <option>C</option>
            </select></label
          ><label
            >材料<select v-model="exportFormat">
              <option>CSV 人员对照表</option>
              <option>分区名单打印预览</option>
              <option>桌卡打印预览</option>
            </select></label
          >
        </div>
        <div class="actions">
          <button class="primary" @click="createExport">创建固定来源导出</button
          ><span class="badge neutral">{{ exportStatus }}</span
          ><button :disabled="exportStatus !== '已就绪'" @click="download">
            下载 CSV</button
          ><button
            :disabled="exportStatus !== '已就绪'"
            @click="modal = 'print'"
          >
            查看打印预览
          </button>
        </div>
        <div v-if="exportSnapshot" class="export-preview">
          <div class="section-heading">
            <h3>
              {{ frozenExport.type }} · {{ exportName }} ·
              {{ frozenExport.zone }}
            </h3>
            <span
              class="badge"
              :class="frozenExport.type === '正式发布' ? 'blue' : 'warn'"
              >{{
                frozenExport.type === "正式发布"
                  ? "正式材料（演示）"
                  : "草稿水印 · 不可现场使用"
              }}</span
            >
          </div>
          <p>
            生成期间输入固定；生成后修改草稿不会改变本文件。姓名和部门为虚构。
          </p>
          <table>
            <thead>
              <tr>
                <th>编号</th>
                <th>姓名</th>
                <th>部门</th>
                <th>席位</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in exportPeople.slice(0, 8)">
                <td>{{ p.id }}</td>
                <td>{{ p.name }}</td>
                <td>{{ p.department }}</td>
                <td>{{ exportSeat(p.id) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-if="page === 'lookup'" class="lookup-page">
        <div class="lookup-header">
          <span class="badge blue">{{
            lookupRole === "参会者" ? "本人座位查询" : "工作人员查座"
          }}</span>
          <h1>年度合作伙伴大会</h1>
          <p>
            正式发布 {{ activeRelease?.id || "—" }} ·
            {{
              activeRelease
                ? new Date(activeRelease.time).toLocaleString("zh-CN", {
                    timeZone: "Asia/Shanghai",
                  })
                : "尚无正式版"
            }}
          </p>
        </div>
        <div class="lookup-options">
          <label
            >查询角色<select v-model="lookupRole">
              <option>工作人员</option>
              <option>参会者</option>
            </select></label
          ><label v-if="lookupRole === '参会者'"
            >个人凭据演示<select v-model="credential">
              <option>有效</option>
              <option>过期</option>
              <option>已撤销</option>
            </select></label
          ><label><input v-model="offline" type="checkbox" />演示离线</label
          ><button @click="page = 'release'">返回发布工作台</button
          ><button
            v-if="activeRelease && canPublish"
            @click="
              act(() => {
                const v = s.versions.find(
                  (x) => x.id === activeRelease!.versionId,
                );
                if (v) publish(s, v, true, true);
                toast('已模拟新正式发布，旧结果需刷新');
              }, false)
            "
          >
            演示正式版切换
          </button>
        </div>
        <div v-if="sourceReleaseChanged" class="alert warn">
          正式版本已更新，当前结果不可继续使用。<button
            @click="lookupVersion = s.activeRelease || ''"
          >
            按新版本重新读取
          </button>
        </div>
        <div v-if="offline" class="alert warn">
          当前离线，请使用已核对版本的受控纸质名单或联系工作人员；原型不缓存完整名单。
        </div>
        <div v-else-if="!activeRelease" class="empty-state">
          <IconArmchair :size="38" />
          <h2>活动尚未正式发布</h2>
          <p>不使用草稿席位作为查询兜底。</p>
        </div>
        <div
          v-else-if="lookupRole === '参会者' && credential !== '有效'"
          class="empty-state"
        >
          <IconLock :size="36" />
          <h2>个人查询凭据不可用</h2>
          <p>请联系现场工作人员核验身份。</p>
        </div>
        <template v-else
          ><label class="searchbox" v-if="lookupRole === '工作人员'"
            ><IconSearch :size="18" /><input
              v-model="lookup"
              placeholder="输入姓名、编号或组织"
              aria-label="正式名单搜索"
              @input="lookupVersion = s.activeRelease || ''" /></label
          ><template v-if="!sourceReleaseChanged"
            ><article
              v-for="p in lookupResults"
              :key="p.id"
              class="seat-result"
            >
              <div class="seat-person">
                <h2>{{ p.name }}</h2>
                <span>{{ p.id }} · {{ p.department || "未提供部门" }}</span>
              </div>
              <p class="seat-code">{{ releaseSeat(p.id) }}</p>
              <p>
                {{
                  releaseSeat(p.id) === "未排"
                    ? "当前正式版本没有本人席位，请联系工作人员"
                    : "请按桌号、席号入座；入口指引为演示内容"
                }}
              </p>
              <footer>{{ activeRelease?.id }} · 正式发布版本读取</footer>
            </article>
            <p
              v-if="
                lookupRole === '工作人员' && lookup && !lookupResults.length
              "
            >
              没有匹配结果，请检查编号或联系负责人。
            </p>
            <p v-if="lookupRole === '工作人员' && !lookup" class="empty-note">
              先输入查询条件；重名结果按编号区分，不自动选择第一人。
            </p></template
          ></template
        >
        <p class="footnote">
          浏览器本地角色/凭据演示，不具备生产身份验证能力；没有发送短信或个人信息。
        </p>
      </section>
    </template>
    </template>
    <footer class="app-footer">
      <span>高性能 · 智能化 · 自定义 · 配置化</span
      ><span>本地交互原型 · 未连接真实后端或求解器</span
      ><button class="textbtn" @click="navigate('overview')">活动旅程</button>
    </footer>

    <Modal
      v-if="modal"
      :title="
        (
          {
            assign: '安排预览',
            task: '配置演示排座任务',
            version: '保存不可变版本',
            import: '演示名单导入',
            field: '自定义人员字段',
            group: '动态分组条件',
            kind: '创建独立桌型草稿',
            deleteAnchor: '删除座位锚点',
            restore: '恢复来源参数',
            upgrade: '模板升级差异',
            mapping: '跨活动配置映射',
            ruleImpact: 'VIP 容量检查与修复',
            tier: '调整软目标层级',
            ai: '审阅 AI 示例草稿',
            preset: '另存规则预设',
            branch: '候选另存独立方案',
            compare: '版本比较',
            rollback: '重新发布历史快照',
            print: '打印预览',
          } as Record<string, string>
        )[modal] || '操作确认'
      "
      @close="modal = ''"
    >
      <template v-if="modal === 'assign'"
        ><span class="badge warn">未提交 · 基于草稿修订 {{ pairBase }}</span>
        <p>人员选择顺序 → 目标区域席位顺序。确认前统计不变。</p>
        <table>
          <thead>
            <tr>
              <th>编号</th>
              <th>姓名</th>
              <th>当前席位</th>
              <th>目标席位</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in pairs">
              <td>{{ p.person }}</td>
              <td>{{ s.people.find((x) => x.id === p.person)?.name }}</td>
              <td>
                {{ seatMap.get(s.assignments[p.person])?.code || "未排" }}
              </td>
              <td>{{ seatMap.get(p.seat)?.code }}</td>
            </tr>
          </tbody>
        </table>
        <div class="alert" :class="pairError ? 'danger' : 'success'">
          {{
            pairError ||
            "本次安排的本地受支持规则检查通过；提交时再次检查修订和席位占用"
          }}
        </div>
        <p>
          新增安排 {{ pairs.filter((p) => !s.assignments[p.person]).length }} 人
          · 原有换座
          {{
            pairs.filter(
              (p) =>
                s.assignments[p.person] && s.assignments[p.person] !== p.seat,
            ).length
          }}
          人 · 自动解锁 0
        </p>
        <p>
          预计确认后：已排
          {{
            c.assigned + pairs.filter((p) => !s.assignments[p.person]).length
          }}
          · 未排
          {{
            c.unassigned - pairs.filter((p) => !s.assignments[p.person]).length
          }}
        </p>
        <div class="dialog-actions">
          <button @click="simulateRevision">演示并发修订</button
          ><button @click="modal = ''">返回调整</button
          ><button
            class="primary"
            :disabled="!!pairError || pairBase !== s.revision || !canEdit"
            @click="confirmPairs"
          >
            确认安排 {{ pairs.length }} 人
          </button>
        </div></template
      >
      <template v-if="modal === 'kind'"
        ><p>
          将创建独立的
          {{ pendingKind }}
          模板草稿，当前未保存的桌型编辑将被替换；现有会场和人员不改变。
        </p>
        <div class="dialog-actions">
          <button @click="modal = ''">取消</button
          ><button class="primary" @click="changeKind">创建桌型草稿</button>
        </div></template
      >
      <template v-if="modal === 'deleteAnchor'"
        ><p>
          删除席位
          {{ anchor?.code }}
          将使相关关系检查失效。不会修改已实例化活动或历史模板版本。
        </p>
        <div class="dialog-actions">
          <button @click="modal = ''">取消</button
          ><button
            class="danger-btn"
            @click="
              removeAnchor();
              modal = '';
            "
          >
            删除并重新检查
          </button>
        </div></template
      >
      <template v-if="modal === 'restore'"
        ><p>
          来源：已保存模板 v{{ s.template.version || "—" }} · 仅修改待生成参数
        </p>
        <table>
          <thead>
            <tr>
              <th>参数</th>
              <th>来源</th>
              <th>当前预览</th>
              <th>恢复后</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>宽度</td>
              <td>
                {{
                  s.templateVersions.find(
                    (t) => t.version === s.template.version,
                  )?.width ?? "未保存"
                }}
              </td>
              <td>{{ s.template.width }}</td>
              <td>
                {{
                  s.templateVersions.find(
                    (t) => t.version === s.template.version,
                  )?.width ?? "—"
                }}
              </td>
            </tr>
          </tbody>
        </table>
        <div class="alert info">
          当前可用席 {{ capacity }} 保持不变；不创建席位、不升级至新版。
        </div>
        <div class="dialog-actions">
          <button @click="modal = ''">取消</button
          ><button
            :disabled="!s.template.version"
            class="primary"
            @click="
              act(() => {
                const t = s.templateVersions.find(
                  (x) => x.version === s.template.version,
                );
                if (!t) throw Error('来源不可读');
                s.template = JSON.parse(JSON.stringify(t));
                modal = '';
                toast('来源参数已恢复；仍需预览后应用到会场');
              })
            "
          >
            确认恢复参数
          </button>
        </div></template
      >
      <template v-if="modal === 'upgrade'"
        ><p>
          只升级当前桌型的已实例化桌组；保持仍存在的锚点身份。旧版与已发布快照不变。
        </p>
        <table v-if="upgradeSummary">
          <thead>
            <tr>
              <th>影响对象</th>
              <th>当前</th>
              <th>目标</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>模板来源</td>
              <td>v{{ s.instanceTemplate }}</td>
              <td>v{{ upgradeSummary.target.version }}</td>
            </tr>
            <tr>
              <td>桌组数</td>
              <td>{{ upgradeSummary.tables.size }}</td>
              <td>仅同类桌型</td>
            </tr>
            <tr>
              <td>删除席位 / 已占用</td>
              <td>{{ upgradeSummary.removed.length }}</td>
              <td>{{ upgradeSummary.occupied.length }} 个已占用（阻断）</td>
            </tr>
          </tbody>
        </table>
        <p v-else>先检查、保存模板并将其实例化到会场，再修改模板生成新版。</p>
        <div class="dialog-actions">
          <button @click="modal = ''">取消</button
          ><button
            class="primary"
            :disabled="
              !upgradeSummary || !!upgradeSummary.occupied.length || !canEdit
            "
            @click="
              act(() => {
                upgradeInstances(s, upgradeBase);
                modal = '';
                toast('已按固定来源版本升级实例，保留锚点身份');
              })
            "
          >
            确认升级实例
          </button>
        </div></template
      >
      <template v-if="modal === 'mapping'"
        ><p>
          将规则定义复制到本地新活动预设，引用固定来源版本；不携带名单、分配、审核或凭据。
        </p>
        <label>预设名称<input v-model="presetName" /></label
        ><label
          >目标区域映射<select v-model="mappingZone">
            <option value="">请选择</option>
            <option>新活动·主区</option>
            <option>新活动·嘉宾区</option>
          </select></label
        ><label
          >部门字段映射<select v-model="mappingField">
            <option value="">请选择</option>
            <option>组织部门</option>
            <option>参会组织</option>
          </select></label
        >
        <div class="dialog-actions">
          <button @click="modal = ''">取消</button
          ><button
            class="primary"
            :disabled="!mappingZone || !mappingField || !presetName.trim()"
            @click="
              act(() => {
                presets.push({
                  name: presetName,
                  version: presets.length + 1,
                  zone: mappingZone,
                  field: mappingField,
                  sourceRevision: s.ruleRevision,
                  rules: JSON.parse(JSON.stringify(s.rules)),
                });
                presetCopied = true;
                toast('映射预设已保存在本次会话，人员复制数 0');
              })
            "
          >
            保存映射预设
          </button>
        </div>
        <p v-for="p in presets">
          {{ p.name }} v{{ p.version }} · {{ p.zone }} · {{ p.field }} ·
          固定来源规则 {{ p.sourceRevision }}
        </p>
        <small>跨活动真实创建及持久化不在本地原型范围。</small></template
      >
      <template v-if="modal === 'import'"
        ><p class="alert info">
          内置样例演示，不解析上传 Excel；原名单在确认前不变。
        </p>
        <div class="stepper">
          <span :class="{ active: importStep === 0 }">选择样例</span
          ><span :class="{ active: importStep === 1 }">映射与修正</span
          ><span :class="{ active: importStep === 2 }">差异确认</span
          ><span :class="{ active: importStep === 3 }">提交结果</span>
        </div>
        <template v-if="importStep === 0"
          ><label
            >样例<select v-model="importType">
              <option>合法样例</option>
              <option>错误样例</option>
              <option>增量样例</option>
            </select></label
          ><button class="primary" @click="loadImport">
            加载演示工作表
          </button></template
        ><template v-else-if="importStep < 3"
          ><div class="form-grid">
            <label
              >人员编号<select v-model="mapping.id">
                <option value="">未映射</option>
                <option>人员编号</option>
              </select></label
            ><label
              >姓名<select v-model="mapping.name">
                <option value="">未映射</option>
                <option>姓名</option>
              </select></label
            ><label
              >部门<select v-model="mapping.department">
                <option value="">不导入</option>
                <option>部门</option>
              </select></label
            >
          </div>
          <table>
            <thead>
              <tr>
                <th>源行</th>
                <th>编号</th>
                <th>姓名</th>
                <th>部门</th>
                <th>变更</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in importRows">
                <td>{{ r.row }}</td>
                <td>{{ r.external }}</td>
                <td>{{ r.name || "缺失" }}</td>
                <td>{{ r.department }}</td>
                <td>
                  {{
                    s.people.some((p) => p.id === r.external) ? "更新" : "新增"
                  }}
                </td>
              </tr>
            </tbody>
          </table>
          <div v-if="importProblems.length" class="alert danger">
            {{ importProblems.join("；") }}
          </div>
          <p v-else class="alert success">
            样例行校验通过；重名不同编号保持独立。
          </p>
          <p>
            新增
            {{
              importRows.filter(
                (r) => !s.people.some((p) => p.id === r.external),
              ).length
            }}
            · 更新
            {{
              importRows.filter((r) =>
                s.people.some((p) => p.id === r.external),
              ).length
            }}
            · 删除 0 · 基于草稿 {{ importBase }}
          </p>
          <div class="dialog-actions">
            <button @click="importStep = 0">返回选择</button
            ><button v-if="importProblems.length" @click="fixImport">
              演示修正错误</button
            ><button
              v-if="importStep === 1"
              class="primary"
              :disabled="
                !!importProblems.length || !mapping.id || !mapping.name
              "
              @click="importStep = 2"
            >
              查看变更摘要</button
            ><button
              v-else
              class="primary"
              :disabled="!!importProblems.length || !canEdit"
              @click="submitImport"
            >
              确认提交人员修订
            </button>
          </div></template
        ><template v-else
          ><div class="alert success">{{ importDone }}</div>
          <p>
            文件缺行未删除
            {{ s.people.length - importRows.length }}
            条其他人员记录。当前名单总人数 {{ s.people.length }}。
          </p>
          <button
            class="primary"
            @click="
              modal = '';
              page = 'people';
              personFilter = '全部';
            "
          >
            查看名单</button
          ><button @click="importStep = 0">继续导入其他样例</button></template
        ></template
      >
      <template v-if="modal === 'field'"
        ><label>字段名称<input v-model="fieldName" /></label
        ><label
          >类型<select v-model="fieldType">
            <option>文本</option>
            <option>枚举</option>
            <option>数值</option>
            <option>布尔</option>
          </select></label
        >
        <table>
          <tbody>
            <tr v-for="f in fields">
              <td>{{ f.name }}</td>
              <td>{{ f.type }}</td>
            </tr>
          </tbody>
        </table>
        <button
          class="primary"
          @click="
            act(() => {
              if (!fieldName.trim() || fields.some((f) => f.name === fieldName))
                throw Error('名称为空或重复');
              fields.push({
                name: fieldName,
                type: fieldType,
                required: false,
              });
              toast('字段定义已加入本地演示字典，不自动改写人员属性');
            })
          "
        >
          保存字段定义
        </button></template
      >
      <template v-if="modal === 'group'"
        ><label
          >部门条件<select v-model="groupDepartment">
            <option>市场部</option>
            <option>运营部</option>
            <option>技术部</option>
            <option>行政部</option>
          </select></label
        ><label
          ><input
            v-model="groupMissing"
            type="checkbox"
          />改为查看部门缺失集合</label
        >
        <h3>命中 {{ groupCount }} 人</h3>
        <p>
          动态组以当前人员修订
          {{ s.peopleRevision }} 展开；运行中任务不随该集合变化。
        </p>
        <button
          @click="
            deptFilter = groupMissing ? '__missing' : groupDepartment;
            query = '';
            personFilter = '全部';
            page = 'people';
            modal = '';
          "
        >
          查看命中名单
        </button></template
      >
      <template v-if="modal === 'ruleImpact'"
        ><h3>VIP 限定区域（硬规则）</h3>
        <dl>
          <dt>命中人员</dt>
          <dd>
            {{ s.people.filter((p) => p.vip && p.status === "应排").length }}
          </dd>
          <dt>当前合格容量</dt>
          <dd>
            {{
              s.rules.conflict
                ? 120
                : s.seats.filter((x) => x.zone === "A" && !x.disabled).length
            }}
          </dd>
          <dt>锁定安排</dt>
          <dd>保持不变</dd>
        </dl>
        <div v-if="s.rules.conflict" class="alert danger">
          135 人争用 120 个合格席位，缺口 15。全场空席不能抵消资格冲突。
        </div>
        <p>仅用席位域裁剪演示容量冲突；不自动解除锁定或改变人员安排。</p>
        <button
          @click="
            act(() => {
              changeRules(s, { ...s.rules, conflict: true }, s.revision);
              Object.assign(draftRules, s.rules);
              ruleBase = s.revision;
              toast('已演示限制候选域为120席，产生15席容量阻断');
            })
          "
        >
          演示产生容量阻断</button
        ><button
          class="primary"
          @click="
            act(() => {
              changeRules(s, { ...s.rules, conflict: false }, s.revision);
              Object.assign(draftRules, s.rules);
              ruleBase = s.revision;
              toast('已显式扩大样例候选域；需重新预检，未自动重排');
              modal = '';
            })
          "
        >
          确认扩大资格范围并重检
        </button></template
      >
      <template v-if="modal === 'tier'"
        ><p>调整软层级是配置变化，不是卡片排序。所有硬约束保持。</p>
        <label
          >新优先层<input
            v-model.number="draftRules.tier"
            type="number"
            min="1"
            max="5" /></label
        ><label
          >本层权重<input
            v-model.number="draftRules.weight"
            type="number"
            min="0" /></label
        ><button
          class="primary"
          @click="
            modal = '';
            toast('层级调整保留于预览，需全量校验后保存');
          "
        >
          确认到未保存配置
        </button></template
      >
      <template v-if="modal === 'ai'"
        ><div class="alert info">静态 AI 输出样例，没有调用模型。</div>
        <blockquote>“领导靠前，同部门集中”</blockquote>
        <label
          >“领导”解释<select>
            <option>未确认标签映射</option>
          </select></label
        ><label
          >“集中”解释<select>
            <option>同区还是同桌，待澄清</option>
          </select></label
        >
        <p class="alert warn">
          存在歧义，不能启用草稿。请返回规则表单明确人员与范围。
        </p>
        <button @click="modal = ''">返回规则表单</button
        ><button disabled>确认并启用</button></template
      >
      <template v-if="modal === 'preset'"
        ><label>预设名称<input v-model="presetName" /></label>
        <p>
          只保存配置，不携带
          {{ s.people.length }}
          人的名单。跨活动映射生成本地固定预设；刷新后的持久化待实现。
        </p>
        <button @click="modal = 'mapping'">预览跨活动字段映射</button></template
      >
      <template v-if="modal === 'task'"
        ><div class="alert info">
          任务结果为可控情景演示，不是 OR-Tools 或 AI 的运行结论。
        </div>
        <label
          >演示结果<select v-model="outcome">
            <option>完整可行</option>
            <option>部分结果</option>
            <option>无解</option>
            <option>超时有候选</option>
            <option>超时无候选</option>
            <option>执行失败</option>
          </select></label
        ><label
          >计算预算档位<select v-model="taskBudget">
            <option>快速演示</option>
            <option>均衡演示</option>
            <option>深入演示</option>
          </select></label
        ><label
          >作用范围<select v-model="runScope">
            <option>全场</option>
            <option>局部影响预览（不执行局部优化）</option>
          </select></label
        >
        <p v-if="runScope !== '全场'">
          已选
          {{ selected.length }}
          人，范围外固定，跨界关系需要完整验证。扩大范围必须重新确认。
        </p>
        <dl>
          <dt>源草稿</dt>
          <dd>{{ s.revision }}</dd>
          <dt>输入修订</dt>
          <dd>
            布局 {{ s.layout }} / 人员 {{ s.peopleRevision }} / 规则
            {{ s.ruleRevision }}
          </dd>
          <dt>锁定</dt>
          <dd>{{ s.locks.length }} 人，保持不变</dd>
        </dl>
        <div v-if="issues.length" class="alert danger">{{ issues[0] }}</div>
        <div class="dialog-actions">
          <button @click="modal = ''">取消</button
          ><button
            class="primary"
            :disabled="!!issues.length || !canEdit || runScope !== '全场'"
            @click="run"
          >
            确认创建演示任务
          </button>
        </div></template
      >
      <template v-if="modal === 'version'"
        ><label>版本名称<input v-model="versionName" /></label>
        <p>
          将冻结当前草稿修订 {{ s.revision }}；已排 {{ c.assigned }}、未排
          {{ c.unassigned }}。保存版本不代表发布。
        </p>
        <div v-if="preview || scenePreview" class="alert warn">
          存在未处理布局预览，不能保存。
        </div>
        <div class="dialog-actions">
          <button @click="modal = ''">取消</button
          ><button
            class="primary"
            :disabled="preview || !!scenePreview || !versionName.trim() || !canEdit"
            @click="saveNewVersion"
          >
            保存固定版本
          </button>
        </div></template
      >
      <template v-if="modal === 'branch'"
        ><label>新方案名称<input v-model="branchName" /></label>
        <p>
          保留候选 {{ s.candidate?.id }} 的原输入和分配，不覆盖方案
          A，不复制审核、发布与凭据。
        </p>
        <div class="dialog-actions">
          <button @click="modal = ''">取消</button
          ><button
            class="primary"
            :disabled="!branchName.trim() || !canEdit"
            @click="
              act(() => {
                if (!s.candidate) throw Error('候选不存在');
                branch(s, s.candidate, branchName);
                modal = '';
                toast('旧候选已另存独立分支，发布前仍需处理最新输入差异');
              })
            "
          >
            另存独立方案
          </button>
        </div></template
      >
      <template v-if="modal === 'compare'"
        ><div class="compare-grid">
          <section
            v-for="v in s.versions.filter((x) => comparison.includes(x.id))"
          >
            <h3>{{ v.id }} · {{ v.name }}</h3>
            <p>草稿修订 {{ v.data.revision }}</p>
            <p>
              布局 {{ v.data.layout }} / 人员 {{ v.data.peopleRevision }} / 规则
              {{ v.data.ruleRevision }}
            </p>
            <p>
              已排 {{ counts(v.data).assigned }} · 未排
              {{ counts(v.data).unassigned }}
            </p>
          </section>
        </div>
        <p v-if="comparison.length === 2">
          实际分配差异：{{
            Object.keys(
              s.versions.find((v) => v.id === comparison[0])!.data.assignments,
            ).filter(
              (id) =>
                s.versions.find((v) => v.id === comparison[0])!.data
                  .assignments[id] !==
                s.versions.find((v) => v.id === comparison[1])!.data
                  .assignments[id],
            ).length
          }}
          人（仅比较前版已排人员，新增未计入换座）
        </p></template
      >
      <template v-if="modal === 'rollback'"
        ><p>
          重新发布历史
          {{
            rollbackId
          }}，会生成新的发布记录，不删除当前版本。需复核其输入仍适用。
        </p>
        <div class="dialog-actions">
          <button @click="modal = ''">取消</button
          ><button
            class="primary"
            :disabled="!canPublish"
            @click="
              act(() => {
                rollback(s, rollbackId);
                modal = '';
                toast('历史快照已作为新发布重新生效');
              }, false)
            "
          >
            确认演示回滚
          </button>
        </div></template
      >
      <template v-if="modal === 'print'"
        ><div class="print-sheet">
          <h2>年度合作伙伴大会 · {{ frozenExport.format }}</h2>
          <p>
            {{ exportName }} · {{ frozenExport.type }} ·
            {{ frozenExport.zone }} · 虚构人员
          </p>
          <div
            class="table-cards"
            v-if="frozenExport.format === '桌卡打印预览'"
          >
            <article v-for="p in exportPeople.slice(0, 6)">
              <strong>{{ p.name }}</strong>
              <p>{{ exportSeat(p.id) }}</p>
              <small>{{ exportName }}</small>
            </article>
          </div>
          <table v-else>
            <tbody>
              <tr v-for="p in exportPeople.slice(0, 12)">
                <td>{{ p.id }}</td>
                <td>{{ p.name }}</td>
                <td>{{ exportSeat(p.id) }}</td>
              </tr>
            </tbody>
          </table>
          <p>
            以浏览器打印保存为 PDF；此处为版式预览，完整分页与字体验收待实现。
          </p>
        </div>
        <button @click="printPreview">打开浏览器打印</button></template
      >
    </Modal>
  </div>
</template>
