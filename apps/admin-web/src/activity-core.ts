import { seatCode } from "./table-configuration";
/** R10 session-only operations. No UI, renderer, storage, network or production solver. */
import type { Person } from "./domain";
import {
  geometrySnapshot,
  protectGeometry,
  type RoomState,
  type RoomAssignment,
} from "./room-core";
import { worldPoint } from "./room-objects";
import type { LocalActivity, TemplateWorkspace } from "./template-core";
export type Participant = Person & { external: string };
export type RosterRow = Omit<Participant, "id">;
export type ActivityRules = { vip: boolean; vipEntityIds: string[] };
export type SeatPolicy = { disabled: boolean; reserved: boolean };
export type InputStamp = {
  activityId: string;
  sceneRevision: number;
  inputRevision: number;
  peopleRevision: number;
  ruleRevision: number;
};
export type ActivitySnapshot = {
  stamp: InputStamp;
  scene: RoomState;
  people: Participant[];
  rules: ActivityRules;
  policies: Record<string, SeatPolicy>;
};
export type ActivityCandidate = {
  id: string;
  source: ActivitySnapshot;
  assignments: RoomAssignment[];
  partial: boolean;
};
export type Outcome =
  | "完成"
  | "部分结果"
  | "超时有候选"
  | "超时无候选"
  | "执行失败";
export type ActivityTask = {
  id: string;
  source: ActivitySnapshot;
  state: "排队" | "运行中" | "验证中" | "完成" | "超时" | "失败" | "已取消";
  outcome: Outcome;
  candidate: ActivityCandidate | null;
};
export type LocalLookupIndex = {
  byExternal: Record<string, string>;
  byName: Record<string, string[]>;
};
export type ActivityVersion = {
  id: string;
  name: string;
  data: ActivitySnapshot;
  approved: boolean;
  ready: boolean;
  lookupIndex?: LocalLookupIndex;
};
export type ActivityRelease = {
  lookupIndex: LocalLookupIndex;
  id: string;
  versionId: string;
  name: string;
  data: ActivitySnapshot;
};
type Business = {
  people: Participant[];
  rules: ActivityRules;
  policies: Record<string, SeatPolicy>;
  assignments: RoomAssignment[];
};
export type ActivityOperations = {
  inputRevision: number;
  peopleRevision: number;
  ruleRevision: number;
  people: Participant[];
  identities: Record<string, string>;
  personSequence: number;
  rules: ActivityRules;
  policies: Record<string, SeatPolicy>;
  task: ActivityTask | null;
  taskSequence: number;
  versions: ActivityVersion[];
  releases: ActivityRelease[];
  activeRelease: string | null;
  history: Business[];
};
export const emptyOperations = (): ActivityOperations => ({
  inputRevision: 0,
  peopleRevision: 0,
  ruleRevision: 0,
  people: [],
  identities: {},
  personSequence: 0,
  rules: { vip: false, vipEntityIds: [] },
  policies: {},
  task: null,
  taskSequence: 0,
  versions: [],
  releases: [],
  activeRelease: null,
  history: [],
});
export const operationsOf = (a: LocalActivity) =>
  a.operations || emptyOperations();
const clone = <T>(x: T): T => structuredClone(x);
function freeze<T>(x: T): T {
  if (x && typeof x === "object") {
    Object.values(x).forEach(freeze);
    Object.freeze(x);
  }
  return x;
}
export function seatCatalog(scene: RoomState) {
  return scene.objects.flatMap(
    (o) =>
      o.entity?.seats.map((s, i) => ({
        seatId: s.seatId,
        entityId: o.entityId,
        name: `${o.entity!.name} · 席${seatCode(s, i)}（${o.entityId.slice(0, 6)}）`,
        locked: s.locked,
        ...worldPoint(o.entity!, s.x, s.z),
      })) || [],
  );
}
export function inputStamp(a: LocalActivity): InputStamp {
  const o = operationsOf(a);
  return {
    activityId: a.id,
    sceneRevision: a.scene.revision,
    inputRevision: o.inputRevision,
    peopleRevision: o.peopleRevision,
    ruleRevision: o.ruleRevision,
  };
}
export const sameInput = (a: InputStamp, b: InputStamp) =>
  (Object.keys(a) as (keyof InputStamp)[]).every((k) => a[k] === b[k]);
export function activitySnapshot(a: LocalActivity): ActivitySnapshot {
  const o = operationsOf(a);
  return freeze(
    clone({
      stamp: inputStamp(a),
      scene: {
        ...geometrySnapshot(a.scene),
        assignments: a.scene.assignments,
        revision: a.scene.revision,
        history: [],
        usedEntityIds: a.scene.usedEntityIds,
      },
      people: o.people,
      rules: o.rules,
      policies: o.policies,
    }),
  );
}
function references(s: ActivitySnapshot) {
  const seats = seatCatalog(s.scene),
    ids = new Set(seats.map((x) => x.seatId)),
    tables = new Set(seats.map((x) => x.entityId));
  if (s.rules.vip && !s.rules.vipEntityIds.length)
    throw Error("启用VIP规则须选择至少一个可用桌组");
  if (
    new Set(s.rules.vipEntityIds).size !== s.rules.vipEntityIds.length ||
    s.rules.vipEntityIds.some((id) => !tables.has(id))
  )
    throw Error("VIP桌组引用不存在或重复");
  if (Object.keys(s.policies).some((id) => !ids.has(id)))
    throw Error("禁用/保留席位引用不存在");
  if (
    new Set(s.people.map((p) => p.id)).size !== s.people.length ||
    new Set(s.people.map((p) => p.external)).size !== s.people.length
  )
    throw Error("人员身份或名单编号重复");
}
export function assignmentIssues(
  s: ActivitySnapshot,
  assignments: readonly RoomAssignment[] = s.scene.assignments,
): string[] {
  const issues: string[] = [],
    seats = new Map(seatCatalog(s.scene).map((x) => [x.seatId, x])),
    people = new Map(s.people.map((p) => [p.id, p])),
    usedP = new Set<string>(),
    usedS = new Set<string>();
  for (const a of assignments) {
    const p = people.get(a.personId),
      seat = seats.get(a.seatId),
      policy = s.policies[a.seatId];
    if (!p || p.status !== "应排")
      issues.push(`${p?.name || a.personId} 不在应排名单`);
    if (!seat) issues.push("安排引用不存在的席位");
    if (usedP.has(a.personId) || usedS.has(a.seatId))
      issues.push("人员或席位重复占用");
    usedP.add(a.personId);
    usedS.add(a.seatId);
    if (policy?.disabled) issues.push(`${p?.name || a.personId} 使用禁用席位`);
    if (policy?.reserved && !p?.vip)
      issues.push(`${p?.name || a.personId} 不具备保留席资格（本轮为VIP）`);
    if (
      s.rules.vip &&
      p?.vip &&
      seat &&
      !s.rules.vipEntityIds.includes(seat.entityId)
    )
      issues.push(`${p.name} 不在指定VIP桌组`);
  }
  return issues;
}
function preserveLocks(s: ActivitySnapshot, next: readonly RoomAssignment[]) {
  const seats = seatCatalog(s.scene);
  for (const old of s.scene.assignments) {
    if (old.locked || seats.find((x) => x.seatId === old.seatId)?.locked) {
      const n = next.find((x) => x.personId === old.personId);
      if (!n || n.seatId !== old.seatId || (old.locked && !n.locked))
        throw Error("安排已锁定，请先显式解锁");
    }
  }
  for (const seat of seats.filter((x) => x.locked)) {
    if (
      next.find((x) => x.seatId === seat.seatId)?.personId !==
      s.scene.assignments.find((x) => x.seatId === seat.seatId)?.personId
    )
      throw Error("席位已锁定，不能改变占用");
  }
}
export function activityIssues(a: LocalActivity) {
  const s = activitySnapshot(a),
    issues: string[] = [];
  try {
    references(s);
  } catch (e) {
    issues.push((e as Error).message);
  }
  issues.push(...assignmentIssues(s));
  const required = s.people.filter((p) => p.status === "应排"),
    seats = seatCatalog(s.scene).filter(
      (x) =>
        !s.policies[x.seatId]?.disabled &&
        (!x.locked || s.scene.assignments.some((a) => a.seatId === x.seatId)),
    );
  if (required.length > seats.length)
    issues.push(`可用席位不足：应排${required.length}，可用${seats.length}`);
  const vips = required.filter((p) => p.vip).length;
  const vipCapacity = seats.filter(
    (x) =>
      (!s.rules.vip || s.rules.vipEntityIds.includes(x.entityId)) &&
      !s.scene.assignments.some(
        (a) =>
          a.seatId === x.seatId &&
          !s.people.find((p) => p.id === a.personId)?.vip,
      ),
  ).length;
  if (s.rules.vip && vips > vipCapacity)
    issues.push(`VIP可用席位不足：VIP${vips}，可用${vipCapacity}`);
  const normal = required.filter((p) => !p.vip).length;
  if (
    normal >
    seats.filter(
      (x) =>
        !s.policies[x.seatId]?.reserved &&
        !s.scene.assignments.some(
          (a) =>
            a.seatId === x.seatId &&
            s.people.find((p) => p.id === a.personId)?.vip,
        ),
    ).length
  )
    issues.push("普通人员可用席位不足（保留席不计入普通容量）");
  return [...new Set(issues)];
}
/** Invoked by every scene/template write, including undo. Policies/rules never silently lose references. */
export function guardActivityGeometry(
  before: LocalActivity,
  after: LocalActivity,
) {
  if (!before.operations) return;
  if (
    JSON.stringify(before.scene.assignments) !==
    JSON.stringify(after.scene.assignments)
  )
    throw Error("场景编辑不能改变活动分配，请使用排座命令");
  protectGeometry(before.scene, after.scene.objects);
  const removedPolicies = Object.keys(before.operations.policies).filter(id =>
    !after.scene.objects.some(o => o.entity?.seats.some(s => s.seatId === id)));
  if (removedPolicies.length) throw Error(`禁用/保留席位引用不存在，阻断删除：${removedPolicies.map(id => seatCatalog(before.scene).find(s => s.seatId === id)?.name + "（" + id + "）").join("；")}；请先显式处理席位配置`);
  references({ ...activitySnapshot(before), scene: after.scene });
}
export function rosterFixture(type: "正常" | "错误" | "增量"): RosterRow[] {
  if (type === "错误")
    return [
      {
        external: "DEMO-01",
        name: "",
        department: "运营",
        vip: false,
        status: "应排",
      },
      {
        external: "DEMO-01",
        name: "重复编号",
        department: "运营",
        vip: false,
        status: "应排",
      },
    ];
  if (type === "增量")
    return [
      {
        external: "DEMO-03",
        name: "合成嘉宾03（更新）",
        department: "现场保障",
        vip: false,
        status: "应排",
      },
      {
        external: "DEMO-13",
        name: "合成嘉宾13",
        department: "合作方",
        vip: false,
        status: "候补",
      },
    ];
  return Array.from({ length: 12 }, (_, i) => ({
    external: `DEMO-${String(i + 1).padStart(2, "0")}`,
    name: `合成嘉宾${String(i + 1).padStart(2, "0")}`,
    department: i % 2 ? "合作方" : "运营",
    vip: i < 2,
    status: "应排",
  }));
}
export type ActivityIntent =
  | { type: "ImportRoster"; rows: RosterRow[] }
  | { type: "SetStatus"; personId: string; status: Person["status"] }
  | { type: "SetRules"; rules: ActivityRules }
  | { type: "SetPolicy"; seatId: string; policy: SeatPolicy }
  | { type: "Assign"; pairs: { personId: string; seatId: string }[] }
  | { type: "RemoveAssignment"; personId: string }
  | { type: "ToggleLock"; personId: string }
  | { type: "Undo" }
  | { type: "StartTask"; outcome: Outcome }
  | { type: "AdvanceTask" }
  | { type: "CancelTask" }
  | { type: "AdoptCandidate"; candidateId: string }
  | { type: "SaveVersion"; name: string }
  | { type: "ReviewVersion"; versionId: string }
  | { type: "PrepareRelease"; versionId: string }
  | { type: "Publish"; versionId: string };
export type ActivityCommand = ActivityIntent & {
  stamp: InputStamp;
  workspaceRevision: number;
};
export type ActivityRole =
  | "排座人员"
  | "活动负责人"
  | "审核人员"
  | "现场工作人员";
export function activityCommand(
  w: TemplateWorkspace,
  intent: ActivityIntent,
): ActivityCommand {
  const a = w.activities.find((a) => a.id === w.activeId);
  if (!a) throw Error("活动不存在");
  return {
    ...clone(intent),
    stamp: inputStamp(a),
    workspaceRevision: w.revision,
  };
}
function business(a: LocalActivity): Business {
  const o = operationsOf(a);
  return clone({
    people: o.people,
    rules: o.rules,
    policies: o.policies,
    assignments: [...a.scene.assignments],
  });
}
function name(value: string) {
  if (!value.trim() || value.trim().length > 80) throw Error("名称须为1–80字");
  return value.trim();
}
function generate(task: ActivityTask): ActivityCandidate {
  const s = task.source,
    assignments = clone([...s.scene.assignments]),
    used = new Set(assignments.map((a) => a.seatId));
  const available = seatCatalog(s.scene).filter(
    (x) => !used.has(x.seatId) && !x.locked && !s.policies[x.seatId]?.disabled,
  );
  const pending = s.people
    .filter(
      (p) =>
        p.status === "应排" && !assignments.some((a) => a.personId === p.id),
    )
    .sort((a, b) => Number(b.vip) - Number(a.vip));
  let added = 0;
  for (const p of pending) {
    if (task.outcome === "部分结果" && added >= 4) break;
    if (p.vip)
      available.sort(
        (a, b) =>
          Number(!!s.policies[b.seatId]?.reserved) -
          Number(!!s.policies[a.seatId]?.reserved),
      );
    const i = available.findIndex(
      (x) =>
        (!s.policies[x.seatId]?.reserved || p.vip) &&
        (!p.vip || !s.rules.vip || s.rules.vipEntityIds.includes(x.entityId)),
    );
    if (i >= 0) {
      assignments.push({
        personId: p.id,
        seatId: available.splice(i, 1)[0].seatId,
        locked: false,
      });
      added++;
    }
  }
  preserveLocks(s, assignments);
  const issues = assignmentIssues(s, assignments);
  if (issues.length) throw Error(issues[0]);
  return freeze({
    id: `${task.id}:candidate`,
    source: s,
    assignments,
    partial: s.people.some(
      (p) =>
        p.status === "应排" && !assignments.some((a) => a.personId === p.id),
    ),
  });
}
/** Returns a new workspace; failed previews/commands cannot partially mutate their input. */
export function commitActivity(
  w: TemplateWorkspace,
  c: ActivityCommand,
  role: ActivityRole,
): TemplateWorkspace {
  const current = w.activities.find((a) => a.id === w.activeId);
  if (
    !current ||
    !sameInput(c.stamp, inputStamp(current)) ||
    c.workspaceRevision !== w.revision
  )
    throw Error("活动或输入修订已变化，请按当前输入重新预览");
  const review = c.type === "ReviewVersion",
    publish = c.type === "Publish";
  if (
    review
      ? role !== "审核人员"
      : publish
        ? role !== "活动负责人"
        : !["排座人员", "活动负责人"].includes(role)
  )
    throw Error("当前演示角色无此操作权限");
  const a = clone(current),
    o = (a.operations = clone(operationsOf(current))),
    before = business(current),
    s = activitySnapshot(current);
  let changed = false,
    peopleChanged = false,
    rulesChanged = false,
    geometryChanged = false;
  const setAssignments = (next: RoomAssignment[]) => {
    preserveLocks(s, next);
    const errors = assignmentIssues(activitySnapshot(a), next);
    if (errors.length) throw Error(errors[0]);
    a.scene = { ...a.scene, assignments: next };
    geometryChanged = true;
    changed = true;
  };
  switch (c.type) {
    case "ImportRoster": {
      if (!c.rows.length) throw Error("名单为空");
      const seen = new Set<string>();
      for (const row of c.rows) {
        if (
          !row.external.trim() ||
          row.external !== row.external.trim() ||
          !row.name.trim() ||
          row.name.length > 80 ||
          row.external.length > 80 ||
          seen.has(row.external) ||
          !["应排", "候补", "缺席", "取消"].includes(row.status) ||
          typeof row.vip !== "boolean"
        )
          throw Error("名单编号重复、必填缺失或字段非法");
        seen.add(row.external);
        let id = Object.hasOwn(o.identities, row.external)
          ? o.identities[row.external]
          : undefined;
        if (!id) {
          id = `${a.id}:person:${++o.personSequence}`;
          Object.defineProperty(o.identities, row.external, {
            value: id,
            writable: true,
            enumerable: true,
            configurable: true,
          });
        }
        const p = { ...clone(row), id },
          i = o.people.findIndex((p) => p.id === id);
        if (i >= 0) o.people[i] = p;
        else o.people.push(p);
      }
      const next = a.scene.assignments.filter(
        (x) => o.people.find((p) => p.id === x.personId)?.status === "应排",
      );
      preserveLocks(s, next);
      a.scene = { ...a.scene, assignments: next };
      geometryChanged =
        JSON.stringify(next) !== JSON.stringify(s.scene.assignments);
      changed = peopleChanged = true;
      break;
    }
    case "SetStatus": {
      const p = o.people.find((p) => p.id === c.personId);
      if (!p || !["应排", "候补", "缺席", "取消"].includes(c.status))
        throw Error("人员或状态不存在");
      p.status = c.status;
      const next = a.scene.assignments.filter(
        (x) => x.personId !== p.id || c.status === "应排",
      );
      preserveLocks(s, next);
      a.scene = { ...a.scene, assignments: next };
      geometryChanged = next.length !== s.scene.assignments.length;
      changed = peopleChanged = true;
      break;
    }
    case "SetRules":
      o.rules = clone(c.rules);
      references(activitySnapshot(a));
      changed = rulesChanged = true;
      break;
    case "SetPolicy":
      if (!seatCatalog(a.scene).some((x) => x.seatId === c.seatId))
        throw Error("席位不存在");
      if (c.policy.disabled || c.policy.reserved)
        o.policies[c.seatId] = clone(c.policy);
      else delete o.policies[c.seatId];
      {
        const issues = assignmentIssues(activitySnapshot(a));
        if (issues.length) throw Error(issues[0]);
      }
      changed = true;
      break;
    case "Assign": {
      if (
        !c.pairs.length ||
        new Set(c.pairs.map((p) => p.personId)).size !== c.pairs.length ||
        new Set(c.pairs.map((p) => p.seatId)).size !== c.pairs.length
      )
        throw Error("批次为空或人员/席位重复");
      const next = clone([...a.scene.assignments]);
      for (const pair of c.pairs) {
        const old = next.find((x) => x.personId === pair.personId);
        if (old) old.seatId = pair.seatId;
        else next.push({ ...pair, locked: false });
      }
      setAssignments(next);
      break;
    }
    case "RemoveAssignment":
      if (!a.scene.assignments.some((x) => x.personId === c.personId))
        throw Error("人员尚未安排");
      setAssignments(
        clone(a.scene.assignments.filter((x) => x.personId !== c.personId)),
      );
      break;
    case "ToggleLock": {
      const next = clone([...a.scene.assignments]),
        p = next.find((x) => x.personId === c.personId);
      if (!p) throw Error("请先安排人员");
      if (seatCatalog(a.scene).find((s) => s.seatId === p.seatId)?.locked)
        throw Error("席位自身已锁定，不可通过安排解锁");
      p.locked = !p.locked;
      a.scene = { ...a.scene, assignments: next };
      geometryChanged = changed = true;
      break;
    }
    case "Undo": {
      const last = o.history.pop();
      if (!last) throw Error("没有可撤销的业务操作");
      const restored = clone(last.assignments).map((x) => ({
        ...x,
        locked:
          s.scene.assignments.find(
            (a) => a.personId === x.personId && a.seatId === x.seatId,
          )?.locked || false,
      }));
      preserveLocks(s, restored);
      o.people = clone(last.people);
      o.rules = clone(last.rules);
      o.policies = clone(last.policies);
      a.scene = { ...a.scene, assignments: restored };
      references(activitySnapshot(a));
      const issues = assignmentIssues(activitySnapshot(a));
      if (issues.length) throw Error(issues[0]);
      geometryChanged = changed = peopleChanged = rulesChanged = true;
      break;
    }
    case "StartTask": {
      references(s);
      if (!a.scene.room || !seatCatalog(a.scene).length || !s.people.length)
        throw Error("请先建场并准备名单");
      if (o.task && ["排队", "运行中", "验证中"].includes(o.task.state))
        throw Error("已有运行中的情景任务");
      const issues = assignmentIssues(s);
      if (issues.length) throw Error(issues[0]);
      if (
        !["完成", "部分结果", "超时有候选", "超时无候选", "执行失败"].includes(
          c.outcome,
        )
      )
        throw Error("未知情景");
      o.task = {
        id: `${a.id}:task:${++o.taskSequence}`,
        source: s,
        state: "排队",
        outcome: c.outcome,
        candidate: null,
      };
      break;
    }
    case "AdvanceTask": {
      const t = o.task;
      if (!t) throw Error("没有情景任务");
      if (t.state === "排队") t.state = "运行中";
      else if (t.state === "运行中") t.state = "验证中";
      else if (t.state === "验证中") {
        if (t.outcome === "执行失败") t.state = "失败";
        else if (t.outcome === "超时无候选") t.state = "超时";
        else {
          t.candidate = generate(t);
          t.state = t.outcome === "超时有候选" ? "超时" : "完成";
        }
      } else throw Error("任务已结束");
      break;
    }
    case "CancelTask":
      if (!o.task || !["排队", "运行中", "验证中"].includes(o.task.state))
        throw Error("任务已经结束");
      o.task.state = "已取消";
      o.task.candidate = null;
      break;
    case "AdoptCandidate": {
      const candidate = o.task?.candidate;
      if (
        !candidate ||
        candidate.id !== c.candidateId ||
        !sameInput(candidate.source.stamp, inputStamp(current))
      )
        throw Error("候选基于旧输入，不能覆盖当前草稿");
      setAssignments(clone(candidate.assignments));
      break;
    }
    case "SaveVersion": {
      references(s);
      const issues = assignmentIssues(s);
      if (issues.length) throw Error(issues[0]);
      o.versions.push({
        id: `${a.id}:version:${o.versions.length + 1}`,
        name: name(c.name),
        data: s,
        approved: false,
        ready: false,
      });
      break;
    }
    case "ReviewVersion":
    case "PrepareRelease":
    case "Publish": {
      const v = o.versions.find((v) => v.id === c.versionId);
      if (!v) throw Error("固定版本不存在");
      if (!sameInput(v.data.stamp, inputStamp(current)))
        throw Error("版本输入已变化，请重新冻结并审核");
      references(v.data);
      const issues = assignmentIssues(v.data);
      if (issues.length) throw Error(issues[0]);
      if (
        v.data.people.length === 0 ||
        v.data.people.some(
          (p) =>
            p.status === "应排" &&
            !v.data.scene.assignments.some((a) => a.personId === p.id),
        )
      )
        throw Error("应排人员尚未全部入座，不能交付");
      if (c.type === "ReviewVersion") v.approved = true;
      else if (c.type === "PrepareRelease") {
        v.lookupIndex = buildLookupIndex(v.data);
        v.ready = true;
      } else {
        if (!v.approved || !v.ready || !v.lookupIndex)
          throw Error("须先审核该固定版本并准备查座索引");
        const r = {
          lookupIndex: freeze(clone(v.lookupIndex)),
          id: `${a.id}:release:${o.releases.length + 1}`,
          versionId: v.id,
          name: v.name,
          data: freeze(clone(v.data)),
        };
        o.releases.push(r);
        o.activeRelease = r.id;
      }
      break;
    }
  }
  if (changed) {
    if (c.type !== "Undo" && c.type !== "ToggleLock") o.history.push(before);
    o.inputRevision++;
    if (peopleChanged) o.peopleRevision++;
    if (rulesChanged) o.ruleRevision++;
    if (geometryChanged)
      a.scene = { ...a.scene, revision: a.scene.revision + 1 };
  }
  // Freeze archival input after cloning the containing activity; only metadata can change later.
  o.versions = o.versions.map((v) => ({
    ...v,
    data: freeze(v.data),
    lookupIndex: v.lookupIndex ? freeze(v.lookupIndex) : undefined,
  }));
  o.releases = o.releases.map((r) => ({
    ...r,
    data: freeze(r.data),
    lookupIndex: freeze(r.lookupIndex),
  }));
  if (o.task) {
    o.task.source = freeze(o.task.source);
    if (o.task.candidate) o.task.candidate = freeze(o.task.candidate);
  }
  return {
    ...w,
    revision: w.revision + 1,
    activities: w.activities.map((x) => (x.id === a.id ? a : x)),
  };
}
function buildLookupIndex(data: ActivitySnapshot): LocalLookupIndex {
  const names = new Map<string, string[]>();
  for (const p of data.people)
    names.set(p.name, [...(names.get(p.name) || []), p.id]);
  return freeze({
    byExternal: Object.fromEntries(data.people.map((p) => [p.external, p.id])),
    byName: Object.fromEntries(names),
  });
}
export function lookupPublished(
  release: ActivityRelease,
  query: string,
): Participant[] {
  const q = query.trim();
  if (!q) return [];
  const index = release.lookupIndex;
  const ids = Object.hasOwn(index.byExternal, q)
    ? [index.byExternal[q]]
    : Object.entries(index.byName)
        .filter(([name]) => name.includes(q))
        .flatMap(([, ids]) => ids);
  return ids
    .map((id) => release.data.people.find((p) => p.id === id))
    .filter((p): p is Participant => !!p);
}
export function previewActivity(
  w: TemplateWorkspace,
  c: ActivityCommand,
  role: ActivityRole,
) {
  return commitActivity(w, c, role);
}
