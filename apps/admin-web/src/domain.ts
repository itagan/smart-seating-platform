import { transformScene, type SceneCommand } from "./scene";
export type Kind = "圆桌" | "长桌" | "U 型" | "课桌式" | "剧院式";
export type Person = {
  id: string;
  name: string;
  department: string;
  vip: boolean;
  status: "应排" | "候补" | "缺席" | "取消";
};
export type Seat = {
  id: string;
  code: string;
  zone: string;
  table: string;
  entityId?: string;
  tableRotation?: number;
  x: number;
  y: number;
  kind: Kind;
  disabled: boolean;
  reserved: boolean;
  templateVersion?: number;
  anchorId?: string;
  origin?: { x: number; y: number };
};
export type Rules = {
  vip: boolean;
  conflict: boolean;
  dept: boolean;
  tier: number;
  weight: number;
  excludeMissing: boolean;
  condition: "AND" | "OR";
  department: string;
};
export type Snapshot = {
  revision: number;
  layout: number;
  peopleRevision: number;
  ruleRevision: number;
  assignments: Record<string, string>;
  locks: string[];
  rules: Rules;
  people: Person[];
  disabled: string[];
  seatCatalog: Seat[];
  instanceTemplate: number;
};
export type Candidate = {
  id: string;
  source: Snapshot;
  assignments: Record<string, string>;
  partial: boolean;
  reason: string;
};
export type Task = {
  id: string;
  source: Snapshot;
  state: "排队" | "运行中" | "验证中" | "完成" | "超时" | "失败" | "已取消";
  cancelRequested: boolean;
  outcome: string;
  candidate: Candidate | null;
};
export type Version = { id: string; name: string; data: Snapshot };
export type Release = {
  id: string;
  versionId: string;
  name: string;
  data: Snapshot;
  time: string;
};
export type Anchor = {
  id: string;
  code: string;
  x: number;
  y: number;
  side: "上侧" | "下侧";
  facing: string;
};
export type TableDefinition = {
  name: string;
  kind: Kind;
  width: number;
  depth: number;
  anchors: Anchor[];
  extraEdge: boolean;
  checked: boolean;
  version: number;
  dirty: boolean;
};
export type State = Snapshot & {
  seats: Seat[];
  versions: Version[];
  releases: Release[];
  activeRelease: string | null;
  task: Task | null;
  candidate: Candidate | null;
  history: Snapshot[];
  branches: Version[];
  template: TableDefinition;
  templateVersions: TableDefinition[];
  instanceTemplate: number;
  rulesDirty: boolean;
  taskSequence: number;
};
const kinds: Kind[] = ["圆桌", "长桌", "U 型", "课桌式", "剧院式"];
const clone = <T>(x: T): T => structuredClone(JSON.parse(JSON.stringify(x)));
export function makeSeats(count = 5500): Seat[] {
  if (count > 5500)
    return Array.from({ length: count }, (_, i) => {
      const t = Math.floor(i / 10),
        j = i % 10;
      return {
        id: `BENCH-${i + 1}`,
        code: `性能样例-${i + 1}`,
        zone: String.fromCharCode(65 + Math.floor((t % 30) / 10)),
        table: `BENCH-T${t}`,
        x: 45 + (t % 30) * 55 + ((j % 5) - 2) * 7,
        y: 130 + Math.floor(t / 30) * 28 + (j < 5 ? -8 : 8),
        kind: kinds[t % 5],
        disabled: false,
        reserved: false,
      };
    });
  const seats: Seat[] = [];
  const totals = [180, 180, 190];
  let serial = 0;
  for (let z = 0; z < 3; z++)
    for (let t = 0; t < totals[z]; t++) {
      const kind = kinds[t % 5],
        zone = String.fromCharCode(65 + z),
        tx = 60 + z * 570 + (t % 9) * 59,
        ty = 155 + Math.floor(t / 9) * 47;
      for (let j = 0; j < 10; j++) {
        let dx = 0,
          dy = 0;
        if (kind === "圆桌") {
          dx = Math.cos((j * Math.PI) / 5) * 18;
          dy = Math.sin((j * Math.PI) / 5) * 18;
        } else if (kind === "U 型") {
          if (j < 3) {
            dx = -18;
            dy = -12 + j * 12;
          } else if (j < 7) {
            dx = -18 + (j - 3) * 12;
            dy = 18;
          } else {
            dx = 18;
            dy = 12 - (j - 7) * 12;
          }
        } else if (kind === "剧院式") {
          dx = ((j % 5) - 2) * 8;
          dy = Math.floor(j / 5) * 12;
        } else {
          dx = ((j % 5) - 2) * 8;
          dy = j < 5 ? -12 : 12;
        }
        serial++;
        seats.push({
          id: `S${serial}`,
          code: `${zone}-${String(t + 1).padStart(3, "0")}-${String(j + 1).padStart(2, "0")}`,
          zone,
          table: `${zone}-${String(t + 1).padStart(3, "0")}`,
          entityId: `group-${zone}-${t + 1}`,
          x: tx + dx,
          y: ty + dy,
          kind,
          disabled: false,
          reserved: serial > 5450,
        });
      }
    }
  return seats.slice(0, count);
}
export function makeDefinition(kind: Kind = "长桌"): TableDefinition {
  const n =
    kind === "圆桌" ? 10 : kind === "剧院式" ? 12 : kind === "课桌式" ? 6 : 8;
  const anchors: Anchor[] = Array.from({ length: n }, (_, i) => {
    let x: number, y: number;
    if (kind === "圆桌") {
      x = Math.cos((i * 2 * Math.PI) / n) * 1.2;
      y = Math.sin((i * 2 * Math.PI) / n) * 1.2;
    } else if (kind === "U 型") {
      if (i < 3) {
        x = -1.5;
        y = -0.8 + i * 0.8;
      } else if (i < 5) {
        x = -0.5 + (i - 3);
        y = 0.8;
      } else {
        x = 1.5;
        y = 0.8 - (i - 5) * 0.8;
      }
    } else if (kind === "剧院式") {
      x = ((i % 6) - 2.5) * 0.65 + (i % 6 >= 3 ? 0.75 : 0);
      y = Math.floor(i / 6) * 1.25 - 0.6;
    } else {
      x = i < n / 2 ? i - (n / 2 - 1) / 2 : n - 1 - i - (n / 2 - 1) / 2;
      y = i < n / 2 ? -0.9 : 0.9;
    }
    return {
      id: `anchor-${i + 1}`,
      code: String(i + 1).padStart(2, "0"),
      x,
      y,
      side: i < n / 2 ? "上侧" : "下侧",
      facing: "朝桌心",
    };
  });
  return {
    name: kind === "长桌" ? "双侧长桌 · 8 席" : `${kind} · 自定义`,
    kind,
    width: kind === "圆桌" ? 1.8 : 4,
    depth: kind === "圆桌" ? 1.8 : 1.2,
    anchors,
    extraEdge: false,
    checked: false,
    version: 0,
    dirty: true,
  };
}
export function createState(): State {
  const people: Person[] = Array.from({ length: 5000 }, (_, i) => ({
    id: `P-${String(i + 1).padStart(4, "0")}`,
    name: `参会人员 ${String(i + 1).padStart(4, "0")}`,
    department:
      i >= 4920 ? "" : ["市场部", "运营部", "技术部", "行政部"][i % 4],
    vip: i < 135,
    status: "应排",
  }));
  const aliases: Record<number, string> = {
    420: "林悦",
    672: "陈宁",
    915: "周衡",
    1287: "许晴",
    215: "苏禾",
    1679: "顾言",
    140: "周宁",
    141: "周宁",
  };
  Object.entries(aliases).forEach(([i, n]) => (people[+i].name = n));
  const empty = new Set([
    420,
    672,
    915,
    1287,
    ...Array.from({ length: 14 }, (_, i) => 4986 + i),
  ]);
  const assignments: Record<string, string> = {};
  let seat = 0;
  people.forEach((p, i) => {
    if (!empty.has(i)) {
      seat++;
      if (seat === 201) seat += 4;
      assignments[p.id] = `S${seat}`;
    }
  });
  return {
    revision: 28,
    layout: 8,
    peopleRevision: 6,
    ruleRevision: 6,
    assignments,
    locks: ["P-0001"],
    rules: {
      vip: true,
      conflict: false,
      dept: true,
      tier: 2,
      weight: 50,
      excludeMissing: true,
      condition: "AND",
      department: "",
    },
    people,
    disabled: [],
    seatCatalog: [],
    seats: makeSeats(),
    versions: [],
    releases: [],
    activeRelease: null,
    task: null,
    candidate: null,
    history: [],
    branches: [],
    template: makeDefinition(),
    templateVersions: [],
    instanceTemplate: 0,
    rulesDirty: false,
    taskSequence: 0,
  };
}
export function snapshot(s: State): Snapshot {
  return clone({
    revision: s.revision,
    layout: s.layout,
    peopleRevision: s.peopleRevision,
    ruleRevision: s.ruleRevision,
    assignments: s.assignments,
    locks: s.locks,
    rules: s.rules,
    people: s.people,
    disabled: s.disabled,
    instanceTemplate: s.instanceTemplate,
    seatCatalog: s.seats,
  });
}
export function counts(s: Snapshot) {
  const required = s.people.filter((p) => p.status === "应排");
  const assigned = required.filter((p) => s.assignments[p.id]).length;
  return {
    required: required.length,
    assigned,
    unassigned: required.length - assigned,
  };
}
export function basicIssues(s: Snapshot, seats: Seat[]): string[] {
  const errors: string[] = [];
  const used = new Set<string>(),
    map = new Map(seats.map((x) => [x.id, x])),
    pm = new Map(s.people.map((x) => [x.id, x]));
  for (const [id, sid] of Object.entries(s.assignments)) {
    const seat = map.get(sid),
      p = pm.get(id);
    if (!p || p.status !== "应排") errors.push(`${id} 不在应排集合`);
    if (!seat) errors.push(`${sid} 席位不存在`);
    if (used.has(sid)) errors.push(`${sid} 重复占用`);
    used.add(sid);
    if (seat?.disabled || s.disabled.includes(sid))
      errors.push(`${sid} 席位禁用`);
    if (seat?.reserved && !p?.vip) errors.push(`${id} 无保留资格`);
    if (s.rules.vip && p?.vip && seat?.zone !== "A")
      errors.push(`${id} VIP 区域不符`);
  }
  return errors;
}
export function precheck(s: Snapshot, seats: Seat[]): string[] {
  const issues = basicIssues(s, seats);
  const vips = s.people.filter((p) => p.vip && p.status === "应排").length;
  const capacity = s.rules.conflict
    ? 120
    : seats.filter(
        (x) => x.zone === "A" && !x.disabled && !s.disabled.includes(x.id),
      ).length;
  if (s.rules.vip && vips > capacity)
    issues.unshift(
      `VIP ${vips} 人仅有 ${capacity} 个合格席，容量缺口 ${vips - capacity}`,
    );
  if (
    s.people.filter((p) => p.status === "应排").length >
    seats.filter((x) => !x.disabled && !s.disabled.includes(x.id)).length
  )
    issues.push("可用席位不足");
  return issues;
}
function checkpoint(s: State) {
  s.history.push(snapshot(s));
  if (s.history.length > 15) s.history.shift();
}
export function assign(
  s: State,
  pairs: { person: string; seat: string }[],
  base: number,
) {
  if (base !== s.revision) throw Error("草稿修订已变化，请重新预览");
  const next = snapshot(s),
    seenP = new Set<string>(),
    seenS = new Set<string>();
  for (const p of pairs) {
    if (seenP.has(p.person) || seenS.has(p.seat))
      throw Error("本批次人员或席位重复");
    seenP.add(p.person);
    seenS.add(p.seat);
    if (s.locks.includes(p.person) && s.assignments[p.person] !== p.seat)
      throw Error("人员已锁定，请先授权解锁");
  }
  for (const p of pairs) next.assignments[p.person] = p.seat;
  const errors = precheck(next, s.seats);
  if (errors.length) throw Error(errors[0]);
  checkpoint(s);
  s.assignments = next.assignments;
  s.revision++;
}
export function removeAssignment(s: State, id: string) {
  if (s.locks.includes(id)) throw Error("此安排已锁定");
  checkpoint(s);
  delete s.assignments[id];
  s.revision++;
}
export function undo(s: State) {
  const last = s.history.pop();
  if (!last) throw Error("没有可撤销操作");
  const revision = s.revision + 1;
  Object.assign(s, last, { seats: clone(last.seatCatalog), revision });
}
export function changeRules(s: State, rules: Rules, base: number) {
  if (base !== s.revision) throw Error("草稿已变化，请重新检查");
  checkpoint(s);
  s.rules = clone(rules);
  s.ruleRevision++;
  s.revision++;
  s.rulesDirty = false;
}
export function definitionIssues(t: TableDefinition): string[] {
  const issues: string[] = [];
  if (!(t.width > 0 && t.depth > 0 && t.width <= 20 && t.depth <= 20))
    issues.push("尺寸需在 0–20 米范围内");
  if (!t.anchors.length) issues.push("请至少添加一个座位");
  const codes = new Set<string>();
  for (let i = 0; i < t.anchors.length; i++) {
    const a = t.anchors[i];
    if (!a.code || codes.has(a.code)) issues.push("席号为空或重复");
    codes.add(a.code);
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y))
      issues.push("锚点坐标非法");
    if (
      t.anchors.slice(0, i).some((b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.1)
    )
      issues.push("座位锚点重叠");
  }
  if (t.extraEdge) issues.push("04—05 跨侧邻接不符合仅同侧口径");
  return [...new Set(issues)];
}
export function saveTemplate(s: State) {
  const errors = definitionIssues(s.template);
  if (errors.length) throw Error(errors[0]);
  if (!s.template.checked) throw Error("请先检查模板");
  const v = clone(s.template);
  v.version = s.templateVersions.length + 1;
  v.dirty = false;
  s.templateVersions.push(v);
  s.template.version = v.version;
  s.template.dirty = false;
  return v.version;
}
export function instantiate(
  s: State,
  count: number,
  base: number,
  columns = count,
) {
  if (base !== s.revision) throw Error("草稿已变化");
  if (!s.template.version || !s.template.checked || s.template.dirty)
    throw Error("请先检查并保存可用模板");
  if (!Number.isInteger(count) || count < 1 || count > 50)
    throw Error("数量需为 1–50 桌");
  checkpoint(s);
  for (let t = 0; t < count; t++) {
    const table = `新增-${s.layout}-${t + 1}`,
      origin = {
        x: 70 + (t % columns) * 70,
        y: 1100 + Math.floor(t / columns) * 70,
      };
    for (const a of s.template.anchors)
      s.seats.push({
        id: `I-${table}-${a.id}`,
        code: `${table}-${a.code}`,
        zone: "A",
        table,
        entityId: `group-${table}`,
        kind: s.template.kind,
        x: origin.x + a.x * 12,
        y: origin.y + a.y * 12,
        disabled: false,
        reserved: false,
        templateVersion: s.template.version,
        anchorId: a.id,
        origin,
      });
  }
  s.instanceTemplate = s.template.version;
  s.layout++;
  s.revision++;
}
export function upgradeImpact(s: State) {
  const target = s.templateVersions.at(-1);
  if (!target) throw Error("没有已保存来源版本");
  const instances = s.seats.filter(
    (x) => x.templateVersion && x.kind === target.kind,
  );
  if (!instances.length) throw Error("请先实例化此类模板");
  const removed = instances.filter(
    (x) => !target.anchors.some((a) => a.id === x.anchorId),
  );
  const occupied = removed.filter((x) =>
    Object.values(s.assignments).includes(x.id),
  );
  return {
    target,
    instances,
    removed,
    occupied,
    tables: new Set(instances.map((x) => x.table)),
  };
}
export function upgradeInstances(s: State, base: number) {
  if (base !== s.revision) throw Error("升级输入已过期，请重新预览");
  const m = upgradeImpact(s);
  if (m.occupied.length)
    throw Error("将删除已分配席位，先人工处理人员后重新预览");
  const next = s.seats.filter((x) => !m.instances.some((i) => i.id === x.id));
  for (const table of m.tables) {
    const old = m.instances.find((x) => x.table === table)!;
    for (const a of m.target.anchors) {
      const kept = m.instances.find(
        (x) => x.table === table && x.anchorId === a.id,
      );
      next.push({
        ...old,
        id: kept?.id || `I-${table}-${a.id}`,
        code: `${table}-${a.code}`,
        x: old.origin!.x + (a.x * Math.cos((old.tableRotation || 0) * Math.PI / 180) - a.y * Math.sin((old.tableRotation || 0) * Math.PI / 180)) * 12,
        y: old.origin!.y + (a.x * Math.sin((old.tableRotation || 0) * Math.PI / 180) + a.y * Math.cos((old.tableRotation || 0) * Math.PI / 180)) * 12,
        anchorId: a.id,
        templateVersion: m.target.version,
      });
    }
  }
  const errors = precheck(s, next);
  if (errors.length) throw Error(errors[0]);
  checkpoint(s);
  s.seats = next;
  s.instanceTemplate = m.target.version;
  s.layout++;
  s.revision++;
}
export function relations(t: TableDefinition) {
  const a = t.anchors,
    adjacent: [string, string][] = [],
    opposite: [string, string][] = [];
  for (let i = 1; i < a.length; i++) {
    const same =
      t.kind === "圆桌" ||
      t.kind === "U 型" ||
      (t.kind === "长桌" && a[i - 1].side === a[i].side) ||
      (t.kind === "课桌式" && Math.floor((i - 1) / 3) === Math.floor(i / 3)) ||
      (t.kind === "剧院式" && Math.floor((i - 1) / 3) === Math.floor(i / 3));
    if (same) adjacent.push([a[i - 1].id, a[i].id]);
  }
  if (t.kind === "圆桌" && a.length > 2) adjacent.push([a.at(-1)!.id, a[0].id]);
  if (t.kind === "长桌")
    for (let i = 0; i < Math.floor(a.length / 2); i++)
      opposite.push([a[i].id, a[a.length - 1 - i].id]);
  return { adjacent, opposite };
}
export function createTask(s: State, outcome: string) {
  const errors = precheck(s, s.seats);
  if (errors.length) throw Error(errors[0]);
  if (s.task && ["排队", "运行中", "验证中"].includes(s.task.state))
    throw Error("请先完成或取消当前任务");
  s.task = {
    id: `T-${++s.taskSequence}`,
    source: snapshot(s),
    state: "排队",
    cancelRequested: false,
    outcome,
    candidate: null,
  };
}
export function advanceTask(s: State) {
  const t = s.task;
  if (!t) throw Error("没有任务");
  if (t.cancelRequested) {
    t.state = "已取消";
    return;
  }
  if (t.state === "排队") {
    t.state = "运行中";
    return;
  }
  if (t.state === "运行中") {
    t.state = "验证中";
    return;
  }
  if (t.state !== "验证中") return;
  if (t.outcome === "执行失败") {
    t.state = "失败";
    return;
  }
  if (["无解", "超时无候选"].includes(t.outcome)) {
    t.state = t.outcome === "无解" ? "完成" : "超时";
    return;
  }
  const a = clone(t.source.assignments),
    used = new Set(Object.values(a)),
    available = t.source.seatCatalog.filter(
      (x) =>
        !x.disabled &&
        !t.source.disabled.includes(x.id) &&
        !used.has(x.id) &&
        !x.reserved,
    );
  let added = 0;
  for (const p of t.source.people) {
    if (p.status !== "应排" || a[p.id]) continue;
    if (t.outcome === "部分结果" && added >= 8) break;
    const k = available.findIndex(
      (x) => !p.vip || !t.source.rules.vip || x.zone === "A",
    );
    if (k >= 0) {
      a[p.id] = available.splice(k, 1)[0].id;
      added++;
    }
  }
  t.candidate = {
    id: `C-${t.id}`,
    source: clone(t.source),
    assignments: a,
    partial: counts({ ...t.source, assignments: a }).unassigned > 0,
    reason: t.outcome,
  };
  s.candidate = clone(t.candidate);
  t.state = t.outcome === "超时有候选" ? "超时" : "完成";
}
export function cancelTask(s: State) {
  if (!s.task || !["排队", "运行中", "验证中"].includes(s.task.state))
    throw Error("当前任务已经结束");
  s.task.cancelRequested = true;
}
export function adopt(s: State, c: Candidate) {
  if (
    c.source.revision !== s.revision ||
    c.source.layout !== s.layout ||
    c.source.peopleRevision !== s.peopleRevision ||
    c.source.ruleRevision !== s.ruleRevision
  )
    throw Error("候选基于旧输入，不能覆盖当前草稿");
  const next = { ...snapshot(s), assignments: clone(c.assignments) };
  const errors = precheck(next, s.seats);
  if (errors.length) throw Error(errors[0]);
  checkpoint(s);
  s.assignments = next.assignments;
  s.revision++;
}
export function branch(s: State, c: Candidate, name: string) {
  if (!name.trim()) throw Error("请输入方案名称");
  s.branches.push({
    id: `B-${s.branches.length + 1}`,
    name,
    data: { ...clone(c.source), assignments: clone(c.assignments) },
  });
}
export function saveVersion(s: State, name: string) {
  if (!name.trim()) throw Error("请输入版本名称");
  const v = {
    id: `V-${s.versions.length + 1}`,
    name: name.trim(),
    data: snapshot(s),
  };
  s.versions.push(v);
  return v;
}
export function publish(
  s: State,
  v: Version,
  approved: boolean,
  ready: boolean,
) {
  const e = precheck(v.data, v.data.seatCatalog);
  if (e.length) throw Error(e[0]);
  if (counts(v.data).unassigned) throw Error("应排人员尚未全部入座");
  if (
    v.data.peopleRevision !== s.peopleRevision ||
    v.data.ruleRevision !== s.ruleRevision ||
    v.data.layout !== s.layout
  )
    throw Error("版本输入不是活动当前确认输入");
  if (!approved) throw Error("请审核固定版本");
  if (!ready) throw Error("请先准备查座索引和材料");
  const release = {
    id: `R-${s.releases.length + 1}`,
    name: v.name,
    versionId: v.id,
    data: clone(v.data),
    time: new Date().toISOString(),
  };
  s.releases.push(release);
  s.activeRelease = release.id;
  return release;
}
export function rollback(s: State, releaseId: string) {
  const old = s.releases.find((x) => x.id === releaseId);
  if (!old) throw Error("历史发布不存在");
  if (
    old.data.ruleRevision !== s.ruleRevision ||
    old.data.peopleRevision !== s.peopleRevision ||
    old.data.layout !== s.layout
  )
    throw Error("历史输入已变化，需重新复核");
  const e = precheck(old.data, old.data.seatCatalog);
  if (e.length || counts(old.data).unassigned)
    throw Error("历史版本不满足当前发布条件");
  const r = clone(old);
  r.id = `R-${s.releases.length + 1}`;
  r.time = new Date().toISOString();
  s.releases.push(r);
  s.activeRelease = r.id;
}
export type ImportRow = {
  external: string;
  name: string;
  department: string;
  row: number;
};
export function importFixture(type: string): ImportRow[] {
  if (type === "错误样例")
    return [
      { external: "P-0001", name: "周宁", department: "运营部", row: 2 },
      { external: "P-0001", name: "", department: "技术部", row: 3 },
    ];
  if (type === "增量样例")
    return [
      { external: "P-0001", name: "周宁", department: "技术部", row: 2 },
      { external: "P-5001", name: "新增嘉宾", department: "市场部", row: 3 },
    ];
  return [
    { external: "P-5001", name: "周宁", department: "运营部", row: 2 },
    { external: "P-5002", name: "周宁", department: "市场部", row: 3 },
  ];
}
export function importErrors(rows: ImportRow[]) {
  const e: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.external) e.push(`第 ${r.row} 行：编号缺失`);
    if (!r.name.trim()) e.push(`第 ${r.row} 行：姓名缺失`);
    if (seen.has(r.external)) e.push(`第 ${r.row} 行：编号重复`);
    seen.add(r.external);
  }
  return e;
}
export function commitImport(s: State, rows: ImportRow[], base: number) {
  if (base !== s.revision) throw Error("人员基础修订已变化");
  const e = importErrors(rows);
  if (e.length) throw Error(e[0]);
  const people = clone(s.people);
  for (const r of rows) {
    const p = people.find((p) => p.id === r.external);
    if (p) {
      p.name = r.name;
      p.department = r.department;
    } else
      people.push({
        id: r.external,
        name: r.name,
        department: r.department,
        vip: false,
        status: "应排",
      });
  }
  checkpoint(s);
  s.people = people;
  s.peopleRevision++;
  s.revision++;
}
export function setPersonStatus(
  s: State,
  id: string,
  status: Person["status"],
) {
  if (s.locks.includes(id) && status !== "应排")
    throw Error("请先显式解锁此安排");
  const p = s.people.find((p) => p.id === id);
  if (!p) throw Error("人员不存在");
  checkpoint(s);
  p.status = status;
  if (status !== "应排") delete s.assignments[id];
  s.peopleRevision++;
  s.revision++;
}

export function toggleLock(s: State, id: string) {
  if (!s.assignments[id]) throw Error("未排人员不能锁定席位");
  checkpoint(s);
  s.locks = s.locks.includes(id)
    ? s.locks.filter((x) => x !== id)
    : [...s.locks, id];
  s.revision++;
}

/** Geometry-only local prototype command; assignments and releases are untouched. */
export function commitSceneCommand(s: State, command: SceneCommand) {
  if (command.baseRevision !== s.revision) throw Error("草稿修订已变化，请保留意图并重新预览");
  const next = transformScene(s.seats, command);
  checkpoint(s);
  s.seats = next;
  s.layout++;
  s.revision++;
}
