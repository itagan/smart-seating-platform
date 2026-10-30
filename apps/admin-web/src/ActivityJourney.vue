<script setup lang="ts">
import { ref, computed, shallowRef, watch, onBeforeUnmount } from "vue";
import {
  IconArrowBackUp,
  IconLock,
  IconLayoutSidebarLeftCollapse,
  IconMaximize,
  IconMinimize,
} from "@tabler/icons-vue";
import ActivityCanvas from "./ActivityCanvas.vue";
import { activeActivity, type TemplateWorkspace } from "./template-core";
import {
  activityCommand,
  commitActivity,
  previewActivity,
  operationsOf,
  activityIssues,
  seatCatalog,
  sameInput,
  inputStamp,
  rosterFixture,
  lookupPublished,
  type ActivityIntent,
  type ActivityCommand,
  type ActivityRole,
  type RosterRow,
  type ActivityRules,
  type Outcome,
} from "./activity-core";
const props = defineProps<{
  workspace: TemplateWorkspace;
  page: string;
  role: ActivityRole;
  networkFailure: boolean;
}>();
const emit = defineEmits<{
  workspace: [TemplateWorkspace];
  navigate: [string];
  busy: [boolean];
  focus: [boolean];
}>();
const activity = computed(() => activeActivity(props.workspace)),
  ops = computed(() => operationsOf(activity.value));
const canEdit = computed(() => ["排座人员", "活动负责人"].includes(props.role));
const issues = computed(() => activityIssues(activity.value));
const catalog = computed(() => seatCatalog(activity.value.scene));
const required = computed(() =>
  ops.value.people.filter((p) => p.status === "应排"),
);
const unassigned = computed(
  () =>
    required.value.filter(
      (p) => !activity.value.scene.assignments.some((a) => a.personId === p.id),
    ).length,
);
const titles: Record<string, string> = {
  overview: "活动进度",
  people: "活动名单",
  workbench: "排座工作台",
  rules: "规则配置",
  tasks: "任务与候选",
  versions: "固定版本",
  release: "发布与现场",
  lookup: "现场查座",
  exports: "交付边界",
};
const error = ref(""),
  status = ref(""),
  pending = shallowRef<ActivityCommand | null>(null),
  projection = shallowRef<TemplateWorkspace | null>(null);
const rows = ref<RosterRow[] | null>(null),
  importBase = shallowRef<ActivityCommand | null>(null),
  rosterType = ref<"正常" | "错误" | "增量">("正常");
const ruleDraft = ref<ActivityRules>(structuredClone(ops.value.rules)),
  ruleBase = shallowRef<ActivityCommand | null>(null);
const rulesDirty = computed(
  () => JSON.stringify(ruleDraft.value) !== JSON.stringify(ops.value.rules),
);
const busy = computed(
  () => !!pending.value || !!rows.value || rulesDirty.value,
);
watch(busy, (v) => emit("busy", v), { immediate: true });
watch(
  () => JSON.stringify(ops.value.rules),
  (value, old) => {
    if (JSON.stringify(ruleDraft.value) === old) {
      ruleDraft.value = JSON.parse(value);
      ruleBase.value = null;
    }
  },
);
const stale = computed(
  () =>
    pending.value &&
    (pending.value.workspaceRevision !== props.workspace.revision ||
      !sameInput(pending.value.stamp, inputStamp(activity.value))),
);
const projected = computed(() =>
  projection.value ? activeActivity(projection.value) : activity.value,
);
const shownScene = computed(() => projected.value.scene);
const shownPolicies = computed(() => operationsOf(projected.value).policies);
const names = computed(() =>
  Object.fromEntries(
    shownScene.value.assignments.map((a) => [
      a.seatId,
      operationsOf(projected.value).people.find((p) => p.id === a.personId)
        ?.name || a.personId,
    ]),
  ),
);
const selectedPerson = ref(""),
  target = ref(""),
  search = ref(""),
  peopleOpen = ref(!window.matchMedia("(max-width:760px)").matches),
  inspectorOpen = ref(true),
  focus = ref(false),
  showIssues = ref(false);
const person = computed(() =>
  ops.value.people.find((p) => p.id === selectedPerson.value),
);
const allocation = computed(() =>
  activity.value.scene.assignments.find(
    (a) => a.personId === selectedPerson.value,
  ),
);
const selectedSeat = computed(() =>
  catalog.value.find((s) => s.seatId === target.value),
);
const shownPeople = computed(() =>
  ops.value.people.filter((p) =>
    `${p.name} ${p.external} ${p.department}`.includes(search.value),
  ),
);
const policyDraft = ref({ disabled: false, reserved: false });
watch(
  () => [target.value, JSON.stringify(ops.value.policies)],
  () => {
    policyDraft.value = ops.value.policies[target.value]
      ? structuredClone(ops.value.policies[target.value])
      : { disabled: false, reserved: false };
  },
);
function selectPerson(id: string) {
  selectedPerson.value = id;
  const a = activity.value.scene.assignments.find((a) => a.personId === id);
  if (a) target.value = a.seatId;
}
function labelSeat(id?: string) {
  return catalog.value.find((s) => s.seatId === id)?.name || "未安排";
}
const candidate = computed(() => ops.value.task?.candidate);
const candidateStale = computed(
  () =>
    !!candidate.value &&
    !sameInput(candidate.value.source.stamp, inputStamp(activity.value)),
);
const outcome = ref<Outcome>("完成"),
  versionName = ref("运营演示 v1"),
  versionId = ref(""),
  lookup = ref("");
const version = computed(
  () =>
    ops.value.versions.find((v) => v.id === versionId.value) ||
    ops.value.versions.at(-1),
);
const release = computed(() =>
  ops.value.releases.find((r) => r.id === ops.value.activeRelease),
);
const lookupResults = computed(() =>
  release.value ? lookupPublished(release.value, lookup.value) : [],
);

watch(
  () => ops.value.versions.length,
  () => {
    versionId.value = ops.value.versions.at(-1)?.id || "";
  },
);
watch(
  () => props.page,
  () => {
    error.value = "";
    status.value = "";
    if (focus.value && props.page !== "workbench") {
      focus.value = false;
      emit("focus", false);
    }
  },
);
const previewChanges = computed(() => {
  if (!pending.value) return [];
  const before = activity.value,
    after = projected.value,
    b = ops.value,
    n = operationsOf(after),
    out: string[] = [];
  const personText = (p: (typeof b.people)[number] | undefined) =>
    p
      ? `${p.name} / ${p.department} / ${p.vip ? "VIP" : "普通"} / ${p.status}`
      : "无";
  for (const id of new Set([...b.people, ...n.people].map((p) => p.id))) {
    const old = b.people.find((p) => p.id === id),
      now = n.people.find((p) => p.id === id);
    if (JSON.stringify(old) !== JSON.stringify(now))
      out.push(
        `名单 ${now?.external || old?.external}：${personText(old)} → ${personText(now)}`,
      );
  }
  const allocationText = (
    a: (typeof before.scene.assignments)[number] | undefined,
    scene: typeof before.scene,
  ) =>
    a
      ? `${seatCatalog(scene).find((s) => s.seatId === a.seatId)?.name || a.seatId}（${a.locked ? "锁定" : "未锁定"}）`
      : "未安排";
  for (const id of new Set(
    [...before.scene.assignments, ...after.scene.assignments].map(
      (a) => a.personId,
    ),
  )) {
    const old = before.scene.assignments.find((a) => a.personId === id),
      now = after.scene.assignments.find((a) => a.personId === id);
    if (JSON.stringify(old) !== JSON.stringify(now))
      out.push(
        `${n.people.find((p) => p.id === id)?.name || id}：${allocationText(old, before.scene)} → ${allocationText(now, after.scene)}`,
      );
  }
  const ruleText = (r: ActivityRules) =>
    `${r.vip ? "启用" : "关闭"}VIP指定桌组；范围：${r.vipEntityIds.map((id) => before.scene.objects.find((o) => o.entityId === id)?.entity?.name || id).join("、") || "无"}`;
  if (JSON.stringify(b.rules) !== JSON.stringify(n.rules))
    out.push(`规则：${ruleText(b.rules)} → ${ruleText(n.rules)}`);
  const policyText = (p: typeof policyDraft.value | undefined) =>
    `${p?.disabled ? "禁用" : "启用"} / ${p?.reserved ? "VIP保留" : "普通席"}`;
  for (const id of new Set([
    ...Object.keys(b.policies),
    ...Object.keys(n.policies),
  ]))
    if (JSON.stringify(b.policies[id]) !== JSON.stringify(n.policies[id]))
      out.push(
        `${labelSeat(id)}：${policyText(b.policies[id])} → ${policyText(n.policies[id])}`,
      );
  if (pending.value.type === "SaveVersion")
    out.push(`冻结当前输入，版本名称：${pending.value.name}`);
  return out;
});
const actionNames: Record<ActivityIntent["type"], string> = {
  ImportRoster: "确认名单增量",
  SetStatus: "确认人员状态",
  SetRules: "确认规则配置",
  SetPolicy: "确认席位配置",
  Assign: "确认人工安排／换座",
  RemoveAssignment: "确认移除安排",
  ToggleLock: "确认锁定变化",
  Undo: "确认合法撤销",
  StartTask: "开始情景任务",
  AdvanceTask: "推进任务",
  CancelTask: "取消任务",
  AdoptCandidate: "确认采纳候选",
  SaveVersion: "冻结固定版本",
  ReviewVersion: "审核固定版本",
  PrepareRelease: "准备查座索引",
  Publish: "演示发布固定版本",
};
function run(fn: () => void) {
  error.value = "";
  try {
    if (props.networkFailure)
      throw Error("演示提交故障：未写入，请关闭故障后重试");
    fn();
  } catch (e) {
    error.value = (e as Error).message;
  }
}
const plain = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
function prepare(intent: ActivityIntent, base?: ActivityCommand) {
  run(() => {
    const value = plain(intent);
    const c = base
      ? ({ ...base, ...value } as ActivityCommand)
      : activityCommand(props.workspace, value);
    projection.value = previewActivity(props.workspace, c, props.role);
    pending.value = c;
    status.value = "预览未确认，已确认数据未变。";
  });
}
function confirm() {
  run(() => {
    if (!pending.value) return;
    const c = pending.value,
      next = commitActivity(props.workspace, c, props.role);
    emit("workspace", next);
    pending.value = null;
    projection.value = null;
    if (c.type === "ImportRoster") {
      rows.value = null;
      importBase.value = null;
    }
    if (c.type === "SetRules") {
      ruleDraft.value = structuredClone(c.rules);
      ruleBase.value = null;
    }
    status.value = `${actionNames[c.type]}成功 · 仅当前会话`;
  });
}
function direct(intent: ActivityIntent) {
  run(() => {
    if (busy.value) throw Error("请先确认或取消当前预览／输入");
    emit(
      "workspace",
      commitActivity(
        props.workspace,
        activityCommand(props.workspace, intent),
        props.role,
      ),
    );
    status.value = `${actionNames[intent.type]} · 本地情景模拟`;
  });
}
function cancel() {
  pending.value = null;
  projection.value = null;
  rows.value = null;
  importBase.value = null;
  ruleDraft.value = structuredClone(ops.value.rules);
  ruleBase.value = null;
  error.value = "";
  status.value = "已取消；已确认数据未变。";
}
function repreview() {
  if (!pending.value) return;
  const c = pending.value;
  prepare(c);
}
function loadRows() {
  if (pending.value) return;
  rows.value = rosterFixture(rosterType.value);
  importBase.value = activityCommand(props.workspace, {
    type: "ImportRoster",
    rows: plain(rows.value),
  });
  error.value = "";
}
function prepareRoster(rebase = false) {
  if (rows.value) {
    if (rebase)
      importBase.value = activityCommand(props.workspace, {
        type: "ImportRoster",
        rows: plain(rows.value),
      });
    prepare(
      { type: "ImportRoster", rows: rows.value },
      importBase.value || undefined,
    );
  }
}
function beginRules() {
  if (!ruleBase.value)
    ruleBase.value = activityCommand(props.workspace, {
      type: "SetRules",
      rules: plain(ruleDraft.value),
    });
}
function assign(swap = false) {
  if (!person.value || !selectedSeat.value) {
    error.value = "请选择人员和目标席位";
    return;
  }
  const pairs = [{ personId: person.value.id, seatId: target.value }],
    other = activity.value.scene.assignments.find(
      (a) => a.seatId === target.value && a.personId !== person.value!.id,
    );
  if (swap) {
    if (!other || !allocation.value) {
      error.value = "换座需要双方均已安排，且目标由另一人占用";
      return;
    }
    pairs.push({ personId: other.personId, seatId: allocation.value.seatId });
  }
  prepare({ type: "Assign", pairs });
}
function toggleFocus() {
  focus.value = !focus.value;
  emit("focus", focus.value);
}
function key(e: KeyboardEvent) {
  if (e.key === "Escape" && focus.value) {
    toggleFocus();
    return;
  }
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key === "z" &&
    !["INPUT", "SELECT", "TEXTAREA"].includes(
      (e.target as HTMLElement)?.tagName,
    )
  ) {
    e.preventDefault();
    if (canEdit.value && !busy.value) prepare({ type: "Undo" });
  }
}
function guard(e: BeforeUnloadEvent) {
  if (busy.value) {
    e.preventDefault();
    e.returnValue = "";
  }
}
window.addEventListener("keydown", key);
window.addEventListener("beforeunload", guard);
onBeforeUnmount(() => {
  emit("busy", false);
  emit("focus", false);
  window.removeEventListener("keydown", key);
  window.removeEventListener("beforeunload", guard);
});
</script>
<template>
  <section
    class="activity-journey"
    :class="{ focused: focus }"
    aria-label="新活动运营旅程"
  >
    <header class="activity-heading">
      <h1>{{ titles[page] || "活动进度" }}</h1>
      <span class="badge warn">会话原型 · 刷新重置</span
      ><span
        >{{ activity.name }} · 场景{{ activity.scene.revision }} / 名单{{
          ops.peopleRevision
        }}
        / 规则{{ ops.ruleRevision }}</span
      >
      <div class="actions">
        <button
          v-if="page === 'workbench'"
          :aria-pressed="focus"
          @click="toggleFocus"
        >
          <component :is="focus ? IconMinimize : IconMaximize" :size="16" />{{
            focus ? "退出专注" : "专注画布"
          }}</button
        ><button @click="emit('navigate', 'lookup')">查座演示</button>
      </div>
    </header>
    <div v-if="error" class="alert danger" role="alert">{{ error }}</div>
    <div v-if="status" role="status" class="room-status">{{ status }}</div>
    <div v-if="pending" class="activity-review" aria-label="运营操作预览">
      <div>
        <strong>{{ actionNames[pending.type] }} · 未确认</strong>
        <p>
          名单 {{ ops.people.length }} →
          {{ operationsOf(projected).people.length }} 人；安排
          {{ activity.scene.assignments.length }} →
          {{ projected.scene.assignments.length }} 人。<span v-if="stale"
            >输入已过期，请重新预览。</span
          >
        </p>
        <details :open="previewChanges.length <= 4">
          <summary>具体变更（{{ previewChanges.length }}）</summary>
          <ul>
            <li v-for="(change, i) in previewChanges" :key="i">{{ change }}</li>
          </ul>
        </details>
      </div>
      <div class="actions">
        <button @click="cancel">取消预览</button
        ><button v-if="stale" :disabled="!canEdit" @click="repreview">
          按当前输入重新预览</button
        ><button
          class="primary"
          :disabled="!!stale || !canEdit"
          @click="confirm"
        >
          确认操作
        </button>
      </div>
    </div>
    <div
      v-if="!['lookup', 'workbench'].includes(page)"
      class="activity-summary"
    >
      已确认：{{ catalog.length }} 席 · 应排 {{ required.length }} 人 · 未排
      {{ unassigned }} 人 · {{ issues.length }} 个检查问题。<button
        class="textbtn"
        @click="showIssues = !showIssues"
      >
        {{ showIssues ? "收起问题" : "查看问题" }}
      </button>
    </div>
    <ul v-if="showIssues" class="activity-issues">
      <li v-for="(issue, i) in issues" :key="i">{{ issue }}</li>
      <li v-if="!issues.length">
        当前基础数据检查通过；物理检查与真实求解未执行。
      </li>
    </ul>
    <template v-if="page === 'overview'"
      ><div class="activity-intro">
        <h2>从模板走到一次完整交付</h2>
        <p>
          新活动的场景、名单、规则和版本相互独立。候选采用确定性的本地填席情景，审核、角色与发布均为演示。
        </p>
        <div class="actions">
          <button
            v-for="step in [
              { id: 'venue', name: '配置会场／模板' },
              { id: 'people', name: '准备名单' },
              { id: 'rules', name: '指定VIP桌组' },
              { id: 'workbench', name: '人工排座' },
              { id: 'tasks', name: '情景候选' },
              { id: 'versions', name: '冻结版本' },
              { id: 'release', name: '审核与发布' },
            ]"
            :key="step.id"
            @click="emit('navigate', step.id)"
          >
            {{ step.name }}
          </button>
        </div>
        <p>
          建议金样：两张十人圆桌、基础设备、12名合成人员（含2名VIP）。尺寸来自工程虚构样板，不是实测。
        </p>
      </div></template
    >
    <section v-else-if="page === 'people'" class="activity-document">
      <div class="section-head">
        <h2>名单准备</h2>
        <div class="actions">
          <label
            >合成样例<select v-model="rosterType" :disabled="!!pending">
              <option>正常</option>
              <option>错误</option>
              <option>增量</option>
            </select></label
          ><button :disabled="!canEdit || !!pending" @click="loadRows">
            载入名单样例
          </button>
        </div>
      </div>
      <p class="subtle">
        R10工程虚构名单；无文件读取。增量按名单编号匹配既有身份，缺行不删除；姓名相同不合并。候补、缺席或取消退出应排集合，已锁定安排须先解锁。
      </p>
      <div v-if="rows" class="activity-roster-editor">
        <table>
          <thead>
            <tr>
              <th>名单编号</th>
              <th>姓名</th>
              <th>部门</th>
              <th>VIP</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) in rows" :key="i">
              <td>
                <input
                  v-model="r.external"
                  :aria-label="`名单编号${i + 1}`"
                  :disabled="!!pending || !canEdit"
                />
              </td>
              <td>
                <input
                  v-model="r.name"
                  :aria-label="`名单姓名${i + 1}`"
                  :disabled="!!pending || !canEdit"
                />
              </td>
              <td>
                <input
                  v-model="r.department"
                  :aria-label="`名单部门${i + 1}`"
                  :disabled="!!pending || !canEdit"
                />
              </td>
              <td>
                <input
                  v-model="r.vip"
                  type="checkbox"
                  :aria-label="`名单VIP${i + 1}`"
                  :disabled="!!pending || !canEdit"
                />
              </td>
              <td>
                <select
                  v-model="r.status"
                  :aria-label="`名单状态${i + 1}`"
                  :disabled="!!pending || !canEdit"
                >
                  <option>应排</option>
                  <option>候补</option>
                  <option>缺席</option>
                  <option>取消</option>
                </select>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="!pending" class="actions">
          <button @click="cancel">取消名单输入</button
          ><button :disabled="!canEdit" @click="prepareRoster(true)">
            按当前输入重新核对名单</button
          ><button
            class="primary"
            :disabled="!canEdit"
            @click="prepareRoster()"
          >
            预览名单
          </button>
        </div>
      </div>
      <table v-else-if="ops.people.length">
        <thead>
          <tr>
            <th>编号／身份</th>
            <th>姓名</th>
            <th>部门</th>
            <th>类型</th>
            <th>状态</th>
            <th>当前安排</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in ops.people" :key="p.id">
            <td>
              {{ p.external
              }}<small class="subtle block">{{
                p.id.split(":").slice(-2).join(":")
              }}</small>
            </td>
            <td>{{ p.name }}</td>
            <td>{{ p.department }}</td>
            <td>{{ p.vip ? "VIP" : "普通" }}</td>
            <td>
              <select
                :value="p.status"
                :aria-label="`${p.name}（${p.external}）状态`"
                :disabled="!canEdit || !!pending"
                @change="
                  prepare({
                    type: 'SetStatus',
                    personId: p.id,
                    status: ($event.target as HTMLSelectElement)
                      .value as RosterRow['status'],
                  })
                "
              >
                <option>应排</option>
                <option>候补</option>
                <option>缺席</option>
                <option>取消</option>
              </select>
            </td>
            <td>
              {{
                labelSeat(
                  activity.scene.assignments.find((a) => a.personId === p.id)
                    ?.seatId,
                )
              }}
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else class="empty-state">
        暂无名单。先载入合成样例，再预览确认。
      </div>
    </section>
    <section
      v-else-if="page === 'rules'"
      class="activity-document activity-rules"
    >
      <h2>VIP 可用桌组</h2>
      <p>
        唯一性、应排状态、禁用／保留资格和锁定为必检项。VIP只进入显式勾选的桌组；不推断区域或礼宾顺序。
      </p>
      <fieldset :disabled="!canEdit || !!pending">
        <label
          ><input
            v-model="ruleDraft.vip"
            type="checkbox"
            @change="beginRules"
          />启用VIP指定桌组</label
        ><label
          v-for="o in activity.scene.objects.filter(
            (o) => o.entity?.seats.length,
          )"
          :key="o.entityId"
          ><input
            v-model="ruleDraft.vipEntityIds"
            :value="o.entityId"
            type="checkbox"
            @change="beginRules"
          />{{ o.entity!.name }} · {{ o.entity!.seats.length }} 席（{{
            o.entityId.slice(0, 6)
          }}）</label
        >
      </fieldset>
      <p v-if="!catalog.length" class="alert warn">尚无桌组，请先完成建场。</p>
      <div class="actions" v-if="!pending">
        <span class="badge" :class="rulesDirty ? 'warn' : 'neutral'">{{
          rulesDirty ? "规则未保存" : "规则已确认"
        }}</span
        ><button @click="cancel">取消规则修改</button
        ><button
          :disabled="!canEdit || !rulesDirty"
          @click="
            prepare(
              { type: 'SetRules', rules: ruleDraft },
              ruleBase || undefined,
            )
          "
        >
          预览规则
        </button>
        <button
          v-if="ruleBase && ruleBase.workspaceRevision !== workspace.revision"
          :disabled="!canEdit"
          @click="ruleBase = null; prepare({type: 'SetRules', rules: ruleDraft})"
        >按当前输入重新预览规则</button>
      </div>
      <p class="footnote">
        部门、相邻、同桌、软目标与礼宾顺序本轮未支持，不参与可行性或最优性声明。规则冲突不会自动移动或解锁人员。
      </p>
    </section>
    <template v-else-if="page === 'workbench'">
      <div class="activity-work-tools">
        <span
          >已确认：应排{{ required.length }} / 已排{{
            required.length - unassigned
          }}
          / 未排{{ unassigned }} ·
          {{ issues[0] || "基础检查无问题；物理检查未执行" }}</span
        >
        <div class="actions">
          <button
            :aria-expanded="peopleOpen && !focus"
            @click="peopleOpen = !peopleOpen"
          >
            <IconLayoutSidebarLeftCollapse :size="16" />{{
              peopleOpen ? "收起名单" : "展开名单"
            }}</button
          ><button
            :aria-expanded="inspectorOpen && !focus"
            @click="inspectorOpen = !inspectorOpen"
          >
            {{ inspectorOpen ? "收起属性" : "展开属性" }}</button
          ><button
            :disabled="!canEdit || busy || !ops.history.length"
            @click="prepare({ type: 'Undo' })"
          >
            <IconArrowBackUp :size="16" />撤销
          </button>
        </div>
      </div>
      <p class="activity-selection">
        当前人员：{{ person?.name || "未选择" }} · 当前安排：{{
          labelSeat(allocation?.seatId)
        }}
        {{ allocation?.locked ? "（已锁定）" : "" }} · 目标：{{
          selectedSeat?.name || "未选择"
        }}
      </p>
      <div
        class="activity-work-grid"
        :class="{
          'no-people': !peopleOpen || focus,
          'no-inspector': !inspectorOpen || focus,
        }"
      >
        <aside v-show="peopleOpen && !focus" class="activity-people">
          <label
            >查找人员<input
              v-model="search"
              placeholder="姓名、编号或部门" /></label
          ><button
            v-for="p in shownPeople"
            :key="p.id"
            class="activity-person"
            :class="{ active: p.id === selectedPerson }"
            :disabled="!!pending"
            @click="selectPerson(p.id)"
          >
            <strong
              >{{ p.name }}
              <IconLock
                v-if="
                  activity.scene.assignments.find((a) => a.personId === p.id)
                    ?.locked
                "
                :size="13" /></strong
            ><small
              >{{ p.external }} · {{ p.vip ? "VIP" : p.status }} ·
              {{
                activity.scene.assignments.some((a) => a.personId === p.id)
                  ? "已排"
                  : "未排"
              }}</small
            >
          </button>
          <p v-if="!ops.people.length">暂无名单，先到人员页准备。</p>
        </aside>
        <ActivityCanvas
          :scene="shownScene"
          :selected="target"
          :policies="shownPolicies"
          :names="names"
          :preview="!!pending"
          @select="
            (id) => {
              if (!pending) target = id;
            }
          "
        />
        <aside v-show="inspectorOpen && !focus" class="activity-inspector">
          <h3>安排属性</h3>
          <label
            >人员<select
              v-model="selectedPerson"
              :disabled="!!pending"
              @change="selectPerson(selectedPerson)"
            >
              <option value="">请选择人员</option>
              <option v-for="p in ops.people" :key="p.id" :value="p.id">
                {{ p.name }} · {{ p.external }}
              </option>
            </select></label
          ><label
            >目标席位<select v-model="target" :disabled="!!pending">
              <option value="">请选择席位</option>
              <option v-for="s in catalog" :key="s.seatId" :value="s.seatId">
                {{ s.name }}
              </option>
            </select></label
          >
          <div class="activity-inspector-actions">
            <button
              class="primary"
              :disabled="!canEdit || !!pending || !person || !target"
              @click="assign()"
            >
              预览安排</button
            ><button
              :disabled="!canEdit || !!pending || !allocation || !target"
              @click="assign(true)"
            >
              预览换座</button
            ><button
              :disabled="!canEdit || !!pending || !allocation"
              @click="
                prepare({ type: 'RemoveAssignment', personId: selectedPerson })
              "
            >
              预览移除安排</button
            ><button
              :disabled="!canEdit || !!pending || !allocation"
              @click="prepare({ type: 'ToggleLock', personId: selectedPerson })"
            >
              {{ allocation?.locked ? "预览解锁" : "预览锁定" }}
            </button>
          </div>
          <hr />
          <h3>目标席位配置</h3>
          <fieldset :disabled="!canEdit || !!pending || !target">
            <label
              ><input
                v-model="policyDraft.disabled"
                type="checkbox"
              />禁用席位</label
            ><label
              ><input
                v-model="policyDraft.reserved"
                type="checkbox"
              />VIP保留席</label
            ><button
              :disabled="!target"
              @click="
                prepare({
                  type: 'SetPolicy',
                  seatId: target,
                  policy: policyDraft,
                })
              "
            >
              预览席位配置
            </button>
          </fieldset>
          <small>保留资格本轮限定VIP。禁用／保留不能使已有安排违法。</small>
        </aside>
      </div>
    </template>
    <section v-else-if="page === 'tasks'" class="activity-document">
      <div class="section-head">
        <h2>本地情景候选</h2>
        <div class="actions">
          <label
            >结果情景<select v-model="outcome" :disabled="!!pending">
              <option>完成</option>
              <option>部分结果</option>
              <option>超时有候选</option>
              <option>超时无候选</option>
              <option>执行失败</option>
            </select></label
          ><button
            class="primary"
            :disabled="!canEdit || busy"
            @click="direct({ type: 'StartTask', outcome })"
          >
            创建情景任务
          </button>
        </div>
      </div>
      <p class="subtle">
        对冻结输入确定性填席，优先保留既有安排，再处理VIP；不是优化求解器，不证明无解或最优。手动推进用于演示任务状态。
      </p>
      <template v-if="ops.task"
        ><div class="activity-task-state">
          <strong>任务：{{ ops.task.state }}</strong
          ><span
            >来源：场景{{ ops.task.source.stamp.sceneRevision }} / 名单{{
              ops.task.source.stamp.peopleRevision
            }}
            / 规则{{ ops.task.source.stamp.ruleRevision }}</span
          ><button
            :disabled="
              !canEdit ||
              busy ||
              !['排队', '运行中', '验证中'].includes(ops.task.state)
            "
            @click="direct({ type: 'AdvanceTask' })"
          >
            推进情景阶段</button
          ><button
            :disabled="
              !canEdit ||
              busy ||
              !['排队', '运行中', '验证中'].includes(ops.task.state)
            "
            @click="direct({ type: 'CancelTask' })"
          >
            取消任务
          </button>
        </div>
        <div v-if="candidate" class="activity-candidate">
          <div class="section-head">
            <h3>
              {{ candidate.partial ? "部分候选" : "完整候选" }} ·
              {{ candidateStale ? "基于旧输入" : "输入仍有效" }}
            </h3>
            <button
              class="primary"
              :disabled="!canEdit || busy || candidateStale"
              @click="
                prepare({ type: 'AdoptCandidate', candidateId: candidate.id })
              "
            >
              预览采纳候选
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>人员</th>
                <th>当前草稿</th>
                <th>冻结候选</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="p in candidate.source.people.filter(
                  (p) => p.status === '应排',
                )"
                :key="p.id"
              >
                <td>{{ p.name }} · {{ p.external }}</td>
                <td>
                  {{
                    labelSeat(
                      activity.scene.assignments.find(
                        (a) => a.personId === p.id,
                      )?.seatId,
                    )
                  }}
                </td>
                <td>
                  {{
                    seatCatalog(candidate.source.scene).find(
                      (s) =>
                        s.seatId ===
                        candidate!.assignments.find((a) => a.personId === p.id)
                          ?.seatId,
                    )?.name || "未安排"
                  }}
                </td>
              </tr>
            </tbody>
          </table>
          <p v-if="candidateStale" class="alert warn">
            场景、名单、规则或分配已变化；旧候选保留比较，不能覆盖当前草稿。
          </p>
        </div>
        <p v-else>
          当前没有候选；未结束任务可推进或取消，失败／超时无候选可重新创建。
        </p></template
      >
      <div v-else class="empty-state">
        暂无情景任务。先准备名单及场景，再生成候选。
      </div>
    </section>
    <section
      v-else-if="page === 'versions' || page === 'release'"
      class="activity-document"
    >
      <div class="section-head">
        <h2>{{ page === "versions" ? "冻结当前输入" : "审核与演示发布" }}</h2>
        <div class="actions">
          <label
            >版本名称<input
              v-model="versionName"
              maxlength="80"
              :disabled="!!pending" /></label
          ><button
            :disabled="!canEdit || busy"
            @click="prepare({ type: 'SaveVersion', name: versionName })"
          >
            预览冻结版本
          </button>
        </div>
      </div>
      <p class="subtle">
        冻结房间、对象、席位、来源、名单、规则、分配和锁定；发布前须全部应排入座、版本输入有效、审核完成且索引已准备。草稿变化后须重新冻结审核。
      </p>
      <template v-if="ops.versions.length"
        ><label
          >固定版本<select v-model="versionId" :disabled="!!pending">
            <option v-for="v in ops.versions" :key="v.id" :value="v.id">
              {{ v.name }} · {{ v.id.split(":").at(-1) }}
            </option>
          </select></label
        ><template v-if="version"
          ><p>
            固定快照：{{ version.data.scene.room?.name }} ·
            {{ version.data.people.length }}人 ·
            {{ version.data.scene.assignments.length }}个安排 ·
            {{ version.approved ? "已审核" : "未审核" }} ·
            {{ version.ready ? "索引已准备" : "索引未准备" }} ·
            {{
              sameInput(version.data.stamp, inputStamp(activity))
                ? "当前输入"
                : "旧输入（不可发布）"
            }}
          </p>
          <div class="actions">
            <button
              :disabled="role !== '审核人员' || busy"
              @click="direct({ type: 'ReviewVersion', versionId: version!.id })"
            >
              审核此固定版本</button
            ><button
              :disabled="!canEdit || busy"
              @click="
                direct({ type: 'PrepareRelease', versionId: version!.id })
              "
            >
              准备本地查座索引</button
            ><button
              class="primary"
              :disabled="role !== '活动负责人' || busy"
              @click="direct({ type: 'Publish', versionId: version!.id })"
            >
              演示发布此版本
            </button>
          </div>
          <p class="footnote">
            审核请切换“审核人员”，发布请切换“活动负责人”。这是浏览器角色演示，无真实账号或生产权限。
          </p>
          <details>
            <summary>查看固定快照安排</summary>
            <table>
              <thead>
                <tr>
                  <th>人员</th>
                  <th>固定席位</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="p in version.data.people" :key="p.id">
                  <td>{{ p.name }} · {{ p.external }}</td>
                  <td>
                    {{
                      seatCatalog(version.data.scene).find(
                        (s) =>
                          s.seatId ===
                          version!.data.scene.assignments.find(
                            (a) => a.personId === p.id,
                          )?.seatId,
                      )?.name || "未安排"
                    }}
                  </td>
                </tr>
              </tbody>
            </table>
          </details></template
        ></template
      >
      <div v-else class="empty-state">尚无固定版本，确认排座后先冻结版本。</div>
      <hr />
      <h3>有效演示发布：{{ release?.name || "暂无" }}</h3>
      <p>已发布 {{ ops.releases.length }} 次；已发布快照不随草稿或模板修改。</p>
      <button @click="emit('navigate', 'lookup')">打开正式快照查座演示</button>
    </section>
    <section
      v-else-if="page === 'lookup'"
      class="activity-document activity-lookup"
    >
      <h2>{{ activity.name }} · 查座</h2>
      <template v-if="release"
        ><span class="badge neutral">只读演示发布：{{ release.name }}</span>
        <p class="subtle">
          仅查询该发布固定快照，草稿修改不会改变结果。合成名单，无真实身份认证。
        </p>
        <label
          >姓名或完整名单编号<input
            v-model="lookup"
            placeholder="例如 DEMO-01"
            autocomplete="off"
        /></label>
        <p v-if="!lookup.trim()">请输入查询条件，不默认展示全部名单。</p>
        <article
          v-for="p in lookupResults"
          :key="p.id"
          class="activity-lookup-result"
        >
          <h3>{{ p.name }}</h3>
          <p>{{ p.external }} · {{ p.department }}</p>
          <strong>{{
            seatCatalog(release.data.scene).find(
              (s) =>
                s.seatId ===
                release!.data.scene.assignments.find((a) => a.personId === p.id)
                  ?.seatId,
            )?.name || "该版本未安排"
          }}</strong>
          <p>{{ release.data.scene.room?.name }} · {{ release.name }}</p>
        </article>
        <p v-if="lookup.trim() && !lookupResults.length">
          没有匹配结果，请检查编号或联系负责人。
        </p></template
      >
      <div v-else class="empty-state">
        <h3>暂无有效发布</h3>
        <p>先冻结、审核并演示发布版本；此处不会读取草稿。</p>
        <button @click="emit('navigate', 'release')">前往发布</button>
      </div>
    </section>
    <section v-else class="activity-document">
      <h2>本轮不提供文件交付</h2>
      <p>R10 通过固定版本与查座演示交付；不增加文件导入导出或真实服务保存。</p>
      <button @click="emit('navigate', 'release')">查看演示发布</button>
    </section>
  </section>
</template>
