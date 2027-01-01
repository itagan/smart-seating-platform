/**
 * GitHub Pages 静态展示模式专用本地持久化（localStorage）Mock 适配器。
 * 仅在构建参数 VITE_DATA_SOURCE=mock 时加载并拦截 /api/v2/* 请求，
 * 使管理端（admin-web）与移动端查座（h5-web）无需 Java/MySQL 后端即可完整增删改查、
 * 撤销重做、调座及发布快照，且数据保存在当前浏览器 localStorage（两应用同源互通）。
 * 普通构建（未设置 VITE_DATA_SOURCE=mock）不会引入或激活本模块。
 */

const STORAGE_KEY = 'ssp-static-showcase-v1';
const DEMO_EVENT_ID = 'showcase-summit-2027';
const DEMO_DRAFT_ID = 'draft-summit-v1';
const DEMO_PLAN_ID = 'plan-summit-v1';
const DEMO_RELEASE_ID = 'rel-summit-v1';

const DEMO_EVENT = {
  eventId: DEMO_EVENT_ID,
  name: '2027 智能会场演示峰会（静态数据）',
  canEdit: true,
};

function makeRoundTableAnchors(prefix: string, seatPrefix: string, count: number, radius: number) {
  return Array.from({ length: count }, (_, idx) => {
    const angle = (idx / count) * Math.PI * 2 - Math.PI / 2;
    return {
      seatId: `${prefix}-s-${idx + 1}`,
      anchorId: `${prefix}-a-${idx + 1}`,
      slot: `S${idx + 1}`,
      code: `${seatPrefix}${idx + 1}`,
      x: Number((Math.cos(angle) * radius).toFixed(3)),
      z: Number((Math.sin(angle) * radius).toFixed(3)),
      locked: false,
    };
  });
}

function makeTheaterAnchors(rows: number, cols: number, colGap: number, rowGap: number) {
  const anchors: {
    seatId: string;
    anchorId: string;
    slot: string;
    code: string;
    x: number;
    z: number;
    locked: boolean;
  }[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const code = `${r + 1}-${c + 1}`;
      anchors.push({
        seatId: `th-s-${r + 1}-${c + 1}`,
        anchorId: `th-a-${r + 1}-${c + 1}`,
        slot: `R${r + 1}C${c + 1}`,
        code,
        x: Number(((c - (cols - 1) / 2) * colGap).toFixed(3)),
        z: Number(((r - (rows - 1) / 2) * rowGap).toFixed(3)),
        locked: r === 0 && c === 0,
      });
    }
  }
  return anchors;
}

const DEMO_DOCUMENT = {
  schemaVersion: 2 as const,
  sceneId: 'scene-summit-2027',
  coordinateSystem: 'Y_UP_METERS' as const,
  origin: 'NORTHWEST_FLOOR' as const,
  room: {
    roomId: 'room-main-hall',
    name: '主会场 · 演示大厅',
    width: 30,
    depth: 20,
    height: 6,
    source: { kind: 'SYNTHETIC' as const, detail: 'GitHub Pages 静态演示数据（无真实后端）' },
  },
  features: [
    {
      featureId: 'zone-vip-poly',
      kind: 'ZONE' as const,
      name: '贵宾引导区（凹多边形）',
      x: 15,
      z: 7.4,
      width: 18,
      depth: 6.2,
      source: { kind: 'SYNTHETIC' as const, detail: 'REQ-020 多边形参考区演示' },
      channelThreshold: null,
      outline: [
        { x: 6, y: 0, z: 4.3 },
        { x: 24, y: 0, z: 4.3 },
        { x: 24, y: 0, z: 10.5 },
        { x: 20.5, y: 0, z: 10.5 },
        { x: 20.5, y: 0, z: 7.2 },
        { x: 9.5, y: 0, z: 7.2 },
        { x: 9.5, y: 0, z: 10.5 },
        { x: 6, y: 0, z: 10.5 },
      ],
      style: { fill: '#2563eb', fillAlpha: 0.08, stroke: '#2563eb', strokeWidth: 2, dashed: true, dashPx: 8, gapPx: 4 },
      showLabel: true,
      locked: false,
    },
    {
      featureId: 'ent-main',
      kind: 'ENTRANCE' as const,
      name: '南门主入口',
      x: 15,
      z: 19.6,
      width: 4,
      depth: 0.8,
      source: { kind: 'SYNTHETIC' as const, detail: '演示入口' },
      channelThreshold: null,
    },
    {
      featureId: 'exit-east',
      kind: 'EMERGENCY_EXIT' as const,
      name: '东侧应急出口',
      x: 29.6,
      z: 10,
      width: 0.8,
      depth: 2.4,
      source: { kind: 'SYNTHETIC' as const, detail: '演示出口' },
      channelThreshold: null,
    },
    {
      featureId: 'ch-center',
      kind: 'CHANNEL' as const,
      name: '中央主通道',
      x: 15,
      z: 14.5,
      width: 2.2,
      depth: 9.5,
      source: { kind: 'SYNTHETIC' as const, detail: '演示主通道' },
      channelThreshold: { minimumWidth: 1.8, sourceDetail: '演示参考阈值' },
    },
  ],
  entities: [
    {
      entityId: 'stage-main',
      templateVersionId: 'tpl-stage-1',
      kind: 'STAGE' as const,
      name: '主舞台',
      x: 15,
      z: 2.4,
      rotationY: 0,
      width: 14,
      depth: 3.2,
      height: 0.6,
      assetVersionId: null,
      locked: true,
      anchors: [],
    },
    {
      entityId: 'screen-main',
      templateVersionId: 'tpl-screen-1',
      kind: 'SCREEN' as const,
      name: 'LED 大屏',
      x: 15,
      z: 0.7,
      rotationY: 0,
      width: 10,
      depth: 0.3,
      height: 3.8,
      assetVersionId: null,
      locked: true,
      anchors: [],
    },
    {
      entityId: 'podium-main',
      templateVersionId: 'tpl-podium-1',
      kind: 'PODIUM' as const,
      name: '演讲台',
      x: 10.5,
      z: 3.1,
      rotationY: 0,
      width: 0.9,
      depth: 0.6,
      height: 1.15,
      assetVersionId: null,
      locked: false,
      anchors: [],
    },
    {
      entityId: 'rt-1',
      templateVersionId: 'tpl-rt-8',
      kind: 'ROUND_TABLE' as const,
      name: '贵宾 1 桌',
      x: 8.5,
      z: 7.4,
      rotationY: 0,
      width: 1.8,
      depth: 1.8,
      height: 0.75,
      assetVersionId: null,
      locked: false,
      anchors: makeRoundTableAnchors('rt1', 'A', 8, 1.32),
    },
    {
      entityId: 'rt-2',
      templateVersionId: 'tpl-rt-8',
      kind: 'ROUND_TABLE' as const,
      name: '贵宾 2 桌',
      x: 21.5,
      z: 7.4,
      rotationY: 0,
      width: 1.8,
      depth: 1.8,
      height: 0.75,
      assetVersionId: null,
      locked: false,
      anchors: makeRoundTableAnchors('rt2', 'B', 8, 1.32),
    },
    {
      entityId: 'rt-3',
      templateVersionId: 'tpl-rt-8',
      kind: 'ROUND_TABLE' as const,
      name: '嘉宾 3 桌',
      x: 8.5,
      z: 13.0,
      rotationY: 0,
      width: 1.8,
      depth: 1.8,
      height: 0.75,
      assetVersionId: null,
      locked: false,
      anchors: makeRoundTableAnchors('rt3', 'C', 8, 1.32),
    },
    {
      entityId: 'rt-4',
      templateVersionId: 'tpl-rt-8',
      kind: 'ROUND_TABLE' as const,
      name: '嘉宾 4 桌',
      x: 21.5,
      z: 13.0,
      rotationY: 0,
      width: 1.8,
      depth: 1.8,
      height: 0.75,
      assetVersionId: null,
      locked: false,
      anchors: makeRoundTableAnchors('rt4', 'D', 8, 1.32),
    },
    {
      entityId: 'th-1',
      templateVersionId: 'tpl-th-24',
      kind: 'THEATER' as const,
      name: '前排观摩席',
      x: 15,
      z: 7.6,
      rotationY: 0,
      width: 6.4,
      depth: 3.4,
      height: 0.85,
      assetVersionId: null,
      locked: false,
      anchors: makeTheaterAnchors(3, 6, 0.95, 1.0),
    },
  ],
};

const NAMES = [
  ['张明远', '战略发展部', '副总裁', 'VIP'],
  ['林思敏', '产品研发中心', '首席架构师', 'VIP'],
  ['陈志强', '解决方案部', '总监', 'VIP'],
  ['王芳', '生态合作部', '总经理', 'VIP'],
  ['李娜', '市场品牌部', '总监', 'STANDARD'],
  ['周晓雨', '用户体验部', '负责人', 'STANDARD'],
  ['吴宇航', '平台工程部', '资深工程师', 'STANDARD'],
  ['郑凯文', '客户成功部', '高级经理', 'STANDARD'],
  ['黄志伟', '安全合规部', '专家', 'VIP'],
  ['赵静怡', '商业运营部', '经理', 'STANDARD'],
  ['孙浩然', '数据分析部', '主管', 'STANDARD'],
  ['徐嘉琪', '华东大区', '区域总监', 'VIP'],
  ['马文博', '华南大区', '高级顾问', 'STANDARD'],
  ['胡佳宁', '华北大区', '解决方案经理', 'STANDARD'],
  ['朱天宇', '国际业务部', '负责人', 'VIP'],
  ['高诗涵', '开发者关系', '经理', 'STANDARD'],
];

const DEMO_PEOPLE = NAMES.map(([name, department, title, vipLevel], i) => ({
  personId: `p-${i + 1}`,
  externalId: `EX-${1001 + i}`,
  name,
  department,
  title,
  vipLevel,
  status: 'CONFIRMED',
}));

const ALL_SEATS = DEMO_DOCUMENT.entities.flatMap((e) => e.anchors);

const DEMO_ASSIGNMENTS = DEMO_PEOPLE.map((person, i) => ({
  seatId: ALL_SEATS[i]?.seatId ?? '',
  personId: person.personId,
  locked: i === 0,
})).filter((a) => a.seatId);

const DEMO_SEAT_STATES = [
  { seatId: ALL_SEATS[0].seatId, locked: true, disabled: false },
  { seatId: ALL_SEATS[ALL_SEATS.length - 1].seatId, locked: false, disabled: true },
];

const DEMO_RELEASE_SUMMARY = {
  releaseId: DEMO_RELEASE_ID,
  versionNumber: 1,
  name: '正式查座版 v1（演示快照）',
  planId: DEMO_PLAN_ID,
  planRevision: 3,
  planVersionId: 'pv-summit-1',
  seatCount: ALL_SEATS.length,
  assignedCount: DEMO_ASSIGNMENTS.length,
  publishedBy: '演示管理员',
  publishedAt: '2027-01-01T08:00:00Z',
};

const DEMO_PLAN_SUMMARY = {
  planId: DEMO_PLAN_ID,
  name: '主会场默认排座方案',
  draftId: DEMO_DRAFT_ID,
  draftRevision: 5,
  planRevision: 3,
  assignedCount: DEMO_ASSIGNMENTS.length,
  totalSeats: ALL_SEATS.length,
  updatedAt: '2027-01-01T08:00:00Z',
};

const DEMO_DRAFT_STATE = {
  draftId: DEMO_DRAFT_ID,
  revision: 5,
  history: { undo: null, redo: null },
  document: DEMO_DOCUMENT,
};

const DEMO_PRESETS = [
  {
    templateVersionId: 'tpl-rt-8',
    kind: 'ROUND_TABLE',
    name: '圆桌（8 人）',
    width: 1.8,
    depth: 1.8,
    height: 0.75,
    slots: makeRoundTableAnchors('pre', 'S', 8, 1.32).map(({ slot, code, x, z }) => ({ slot, code, x, z })),
  },
  {
    templateVersionId: 'tpl-th-24',
    kind: 'THEATER',
    name: '剧院排座（3×6）',
    width: 6.4,
    depth: 3.4,
    height: 0.85,
    slots: makeTheaterAnchors(3, 6, 0.95, 1.0).map(({ slot, code, x, z }) => ({ slot, code, x, z })),
  },
  {
    templateVersionId: 'tpl-stage-1',
    kind: 'STAGE',
    name: '主舞台',
    width: 10,
    depth: 3,
    height: 0.6,
    slots: [],
  },
];

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function handleLookup(q: string) {
  const kw = q.trim().toLowerCase();
  const matches = DEMO_PEOPLE.filter((p) => {
    if (!kw) return true;
    const assign = DEMO_ASSIGNMENTS.find((a) => a.personId === p.personId);
    const seat = assign ? ALL_SEATS.find((s) => s.seatId === assign.seatId) : null;
    return (
      p.name.toLowerCase().includes(kw) ||
      p.department.toLowerCase().includes(kw) ||
      p.externalId.toLowerCase().includes(kw) ||
      (seat?.code.toLowerCase().includes(kw) ?? false)
    );
  }).map((person) => {
    const assign = DEMO_ASSIGNMENTS.find((a) => a.personId === person.personId);
    const seat = assign ? ALL_SEATS.find((s) => s.seatId === assign.seatId) : null;
    const entity = seat ? DEMO_DOCUMENT.entities.find((e) => e.anchors.some((a) => a.seatId === seat.seatId)) : null;
    return {
      person,
      seatId: seat?.seatId ?? null,
      seatCode: seat?.code ?? null,
      entityId: entity?.entityId ?? null,
      entityName: entity?.name ?? null,
      assigned: Boolean(assign),
      locked: Boolean(assign?.locked),
    };
  });
  return {
    releaseId: DEMO_RELEASE_ID,
    releaseName: DEMO_RELEASE_SUMMARY.name,
    query: q,
    totalMatches: matches.length,
    items: matches,
  };
}

type AnyDoc = typeof DEMO_DOCUMENT & Record<string, any>;
type DraftEntry = { commandId: string; label: string; snapshot: AnyDoc };

interface LocalStore {
  draftRevision: number;
  document: AnyDoc;
  undoStack: DraftEntry[];
  redoStack: DraftEntry[];
  planRevision: number;
  assignments: { seatId: string; personId: string; locked: boolean }[];
  seatStates: { seatId: string; locked: boolean; disabled: boolean }[];
  activeReleaseId: string;
  releases: {
    summary: typeof DEMO_RELEASE_SUMMARY;
    document: AnyDoc;
    people: typeof DEMO_PEOPLE;
    assignments: { seatId: string; personId: string; locked: boolean }[];
    seatStates: { seatId: string; locked: boolean; disabled: boolean }[];
  }[];
  seq: number;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function createInitialStore(): LocalStore {
  const initialDoc = cloneJson(DEMO_DOCUMENT) as AnyDoc;
  const initialAssignments = cloneJson(DEMO_ASSIGNMENTS);
  const initialSeatStates = cloneJson(DEMO_SEAT_STATES);
  return {
    draftRevision: DEMO_DRAFT_STATE.revision,
    document: initialDoc,
    undoStack: [],
    redoStack: [],
    planRevision: DEMO_PLAN_SUMMARY.planRevision,
    assignments: initialAssignments,
    seatStates: initialSeatStates,
    activeReleaseId: DEMO_RELEASE_ID,
    releases: [
      {
        summary: cloneJson(DEMO_RELEASE_SUMMARY),
        document: cloneJson(initialDoc),
        people: cloneJson(DEMO_PEOPLE),
        assignments: cloneJson(initialAssignments),
        seatStates: cloneJson(initialSeatStates),
      },
    ],
    seq: 1,
  };
}

function loadStore(): LocalStore {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalStore;
      if (parsed && parsed.document && Array.isArray(parsed.releases)) return parsed;
    }
  } catch {
    // 忽略损坏的本地缓存并回退初始演示数据
  }
  return createInitialStore();
}

function saveStore(store: LocalStore) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // 忽略浏览器隐私模式配额限制
  }
}

function allSeatsOf(doc: AnyDoc) {
  return (doc.entities as any[]).flatMap((e) => (e.anchors as any[]) ?? []);
}

function draftStateView(store: LocalStore) {
  const topUndo = store.undoStack[store.undoStack.length - 1];
  const topRedo = store.redoStack[store.redoStack.length - 1];
  return {
    draftId: DEMO_DRAFT_ID,
    revision: store.draftRevision,
    history: {
      undo: topUndo ? { commandId: topUndo.commandId, label: topUndo.label } : null,
      redo: topRedo ? { commandId: topRedo.commandId, label: topRedo.label } : null,
    },
    document: store.document,
  };
}

function planStateView(store: LocalStore) {
  const seats = allSeatsOf(store.document);
  return {
    planId: DEMO_PLAN_ID,
    name: DEMO_PLAN_SUMMARY.name,
    draftId: DEMO_DRAFT_ID,
    draftRevision: store.draftRevision,
    planRevision: store.planRevision,
    assignedCount: store.assignments.length,
    totalSeats: seats.length,
    updatedAt: new Date().toISOString(),
    activeReleaseId: store.activeReleaseId,
    document: store.document,
    people: DEMO_PEOPLE,
    assignments: store.assignments,
    seatStates: store.seatStates,
  };
}

function planSummaryView(store: LocalStore) {
  const seats = allSeatsOf(store.document);
  return {
    planId: DEMO_PLAN_ID,
    name: DEMO_PLAN_SUMMARY.name,
    draftId: DEMO_DRAFT_ID,
    draftRevision: store.draftRevision,
    planRevision: store.planRevision,
    assignedCount: store.assignments.length,
    totalSeats: seats.length,
    updatedAt: new Date().toISOString(),
  };
}

function handleLookupFromStore(store: LocalStore, q: string, releaseId?: string | null) {
  const rel =
    store.releases.find((r) => r.summary.releaseId === (releaseId || store.activeReleaseId)) ??
    store.releases[store.releases.length - 1];
  const seats = allSeatsOf(rel.document);
  const kw = q.trim().toLowerCase();
  const matches = rel.people
    .filter((p) => {
      if (!kw) return true;
      const assign = rel.assignments.find((a) => a.personId === p.personId);
      const seat = assign ? seats.find((s) => s.seatId === assign.seatId) : null;
      return (
        p.name.toLowerCase().includes(kw) ||
        p.department.toLowerCase().includes(kw) ||
        p.externalId.toLowerCase().includes(kw) ||
        (seat?.code.toLowerCase().includes(kw) ?? false)
      );
    })
    .map((person) => {
      const assign = rel.assignments.find((a) => a.personId === person.personId);
      const seat = assign ? seats.find((s) => s.seatId === assign.seatId) : null;
      const entity = seat
        ? (rel.document.entities as any[]).find((e) => e.anchors.some((a: any) => a.seatId === seat.seatId))
        : null;
      return {
        person,
        seatId: seat?.seatId ?? null,
        seatCode: seat?.code ?? null,
        entityId: entity?.entityId ?? null,
        entityName: entity?.name ?? null,
        assigned: Boolean(assign),
        locked: Boolean(assign?.locked),
      };
    });
  return {
    releaseId: rel.summary.releaseId,
    releaseName: rel.summary.name,
    query: q,
    totalMatches: matches.length,
    items: matches,
  };
}

function parseBody(init?: RequestInit): Record<string, any> {
  if (!init?.body || typeof init.body !== 'string') return {};
  try {
    return JSON.parse(init.body) as Record<string, any>;
  } catch {
    return {};
  }
}

function applyDraftCommand(store: LocalStore, body: Record<string, any>) {
  const type = String(body.type ?? '');
  const commandId = String(body.commandId ?? `cmd-${Date.now()}-${store.seq++}`);
  const pushUndo = (label: string) => {
    store.undoStack.push({ commandId, label, snapshot: cloneJson(store.document) });
    store.redoStack = [];
    if (store.undoStack.length > 50) store.undoStack.shift();
  };

  if (type === 'UndoDraft') {
    const entry = store.undoStack.pop();
    if (!entry) return jsonResponse({ code: 'NO_UNDO', message: '没有可撤销的历史记录' }, 422);
    store.redoStack.push({ commandId: entry.commandId, label: entry.label, snapshot: cloneJson(store.document) });
    store.document = entry.snapshot;
    store.draftRevision += 1;
    saveStore(store);
    return jsonResponse({ commandId, state: draftStateView(store) });
  }
  if (type === 'RedoDraft') {
    const entry = store.redoStack.pop();
    if (!entry) return jsonResponse({ code: 'NO_REDO', message: '没有可重做的历史记录' }, 422);
    store.undoStack.push({ commandId: entry.commandId, label: entry.label, snapshot: cloneJson(store.document) });
    store.document = entry.snapshot;
    store.draftRevision += 1;
    saveStore(store);
    return jsonResponse({ commandId, state: draftStateView(store) });
  }
  if (type === 'ConfigureRoom' && body.room) {
    pushUndo('调整房间尺寸');
    store.document.room = { ...store.document.room, ...body.room };
  } else if (type === 'PlaceObject') {
    const preset = DEMO_PRESETS.find((p) => p.templateVersionId === body.templateVersionId) ?? DEMO_PRESETS[0];
    const id = `local-e-${store.seq++}`;
    pushUndo(`放置${preset.name}`);
    (store.document.entities as any[]).push({
      entityId: id,
      templateVersionId: preset.templateVersionId,
      kind: preset.kind,
      name: `${preset.name} #${store.document.entities.length + 1}`,
      x: Number(body.x ?? 15),
      z: Number(body.z ?? 10),
      rotationY: Number(body.rotationY ?? 0),
      width: preset.width,
      depth: preset.depth,
      height: preset.height,
      assetVersionId: null,
      locked: false,
      anchors: preset.slots.map((s, i) => ({
        seatId: `${id}-s-${i + 1}`,
        anchorId: `${id}-a-${i + 1}`,
        slot: s.slot,
        code: `${s.code}`,
        x: s.x,
        z: s.z,
        locked: false,
      })),
    });
  } else if (type === 'TransformObject') {
    const target = (store.document.entities as any[]).find((e) => e.entityId === body.entityId);
    if (!target) return jsonResponse({ code: 'ENTITY_NOT_FOUND', message: '未找到目标物品' }, 404);
    pushUndo(`移动${target.name}`);
    if (typeof body.name === 'string' && body.name.trim()) target.name = body.name.trim();
    if (typeof body.x === 'number') target.x = body.x;
    if (typeof body.z === 'number') target.z = body.z;
    if (typeof body.rotationY === 'number') target.rotationY = body.rotationY;
  } else if (type === 'DeleteObject') {
    const idx = (store.document.entities as any[]).findIndex((e) => e.entityId === body.entityId);
    if (idx < 0) return jsonResponse({ code: 'ENTITY_NOT_FOUND', message: '未找到目标物品' }, 404);
    const removed = store.document.entities[idx];
    pushUndo(`删除${removed.name}`);
    const removedSeatIds = new Set((removed.anchors as any[]).map((a) => a.seatId));
    store.document.entities.splice(idx, 1);
    store.assignments = store.assignments.filter((a) => !removedSeatIds.has(a.seatId));
    store.seatStates = store.seatStates.filter((s) => !removedSeatIds.has(s.seatId));
  } else if (type === 'CreateSpaceFeature' && body.feature) {
    pushUndo(`新增${body.feature.name ?? '空间要素'}`);
    store.document.features.push({ featureId: `local-f-${store.seq++}`, ...body.feature });
  } else if (type === 'UpdateSpaceFeature' && body.featureId && body.feature) {
    const idx = (store.document.features as any[]).findIndex((f) => f.featureId === body.featureId);
    if (idx < 0) return jsonResponse({ code: 'FEATURE_NOT_FOUND', message: '未找到空间要素' }, 404);
    pushUndo(`修改${body.feature.name ?? '空间要素'}`);
    store.document.features[idx] = { featureId: body.featureId, ...body.feature };
  } else if (type === 'DeleteSpaceFeature' && body.featureId) {
    const idx = (store.document.features as any[]).findIndex((f) => f.featureId === body.featureId);
    if (idx < 0) return jsonResponse({ code: 'FEATURE_NOT_FOUND', message: '未找到空间要素' }, 404);
    pushUndo(`删除${store.document.features[idx].name}`);
    store.document.features.splice(idx, 1);
  } else {
    return jsonResponse({ code: 'UNSUPPORTED_LOCAL_COMMAND', message: `本地演示模式暂不支持命令：${type}` }, 400);
  }

  store.draftRevision += 1;
  saveStore(store);
  return jsonResponse({ commandId, state: draftStateView(store) });
}

function applyPlanCommand(store: LocalStore, body: Record<string, any>) {
  const type = String(body.type ?? '');
  const commandId = String(body.commandId ?? `pcmd-${Date.now()}-${store.seq++}`);
  if (type === 'AssignSeat') {
    store.assignments = store.assignments.filter((a) => a.seatId !== body.seatId && a.personId !== body.personId);
    store.assignments.push({ seatId: String(body.seatId), personId: String(body.personId), locked: false });
  } else if (type === 'UnassignSeat') {
    store.assignments = store.assignments.filter((a) => a.seatId !== body.seatId);
  } else if (type === 'SwapSeats') {
    const a = store.assignments.find((x) => x.seatId === body.seatA);
    const b = store.assignments.find((x) => x.seatId === body.seatB);
    store.assignments = store.assignments.filter((x) => x.seatId !== body.seatA && x.seatId !== body.seatB);
    if (a) store.assignments.push({ ...a, seatId: String(body.seatB) });
    if (b) store.assignments.push({ ...b, seatId: String(body.seatA) });
  } else if (type === 'SetSeatLock') {
    const prev = store.seatStates.find((s) => s.seatId === body.seatId);
    if (prev) prev.locked = Boolean(body.locked);
    else store.seatStates.push({ seatId: String(body.seatId), locked: Boolean(body.locked), disabled: false });
  } else if (type === 'SetSeatDisabled') {
    const prev = store.seatStates.find((s) => s.seatId === body.seatId);
    if (prev) prev.disabled = Boolean(body.disabled);
    else store.seatStates.push({ seatId: String(body.seatId), locked: false, disabled: Boolean(body.disabled) });
    if (body.disabled) store.assignments = store.assignments.filter((a) => a.seatId !== body.seatId);
  } else {
    return jsonResponse({ code: 'UNSUPPORTED_LOCAL_COMMAND', message: `本地演示模式暂不支持排座命令：${type}` }, 400);
  }
  store.planRevision += 1;
  saveStore(store);
  return jsonResponse({ commandId, state: planStateView(store) });
}

function applyPublishRelease(store: LocalStore, body: Record<string, any>) {
  const versionNumber = store.releases.length + 1;
  const releaseId = String(body.releaseId ?? `rel-local-${versionNumber}`);
  const seats = allSeatsOf(store.document);
  const summary = {
    releaseId,
    versionNumber,
    name: String(body.name ?? `本地发布版 v${versionNumber}`),
    planId: DEMO_PLAN_ID,
    planRevision: store.planRevision,
    planVersionId: `pv-local-${versionNumber}`,
    seatCount: seats.length,
    assignedCount: store.assignments.length,
    publishedBy: '本地演示用户',
    publishedAt: new Date().toISOString(),
  };
  const detail = {
    summary,
    document: cloneJson(store.document),
    people: cloneJson(DEMO_PEOPLE),
    assignments: cloneJson(store.assignments),
    seatStates: cloneJson(store.seatStates),
  };
  store.releases.push(detail);
  store.activeReleaseId = releaseId;
  saveStore(store);
  return jsonResponse(detail);
}

let installed = false;

/**
 * 安装本地持久化演示 Fetch 拦截器与角标切换条（仅在 VITE_DATA_SOURCE=mock 下调用）。
 */
export function installStaticShowcaseFetchMock(appKind: 'admin' | 'h5') {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const store = loadStore();
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    let parsed: URL;
    try {
      parsed = new URL(urlStr, window.location.origin);
    } catch {
      return originalFetch(input, init);
    }
    const path = parsed.pathname;
    if (!path.startsWith('/api/')) {
      return originalFetch(input, init);
    }
    const method = (init?.method ?? 'GET').toUpperCase();

    if (method === 'POST' || method === 'PUT') {
      const body = parseBody(init);
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/room-preview$/.test(path)) {
        return jsonResponse({ baseRevision: store.draftRevision });
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/space-feature-preview$/.test(path)) {
        const seats = allSeatsOf(store.document);
        return jsonResponse({
          baseRevision: store.draftRevision,
          type: body.type,
          featureId: body.featureId ?? null,
          feature: body.feature ?? null,
          beforeCount: store.document.features.length,
          afterCount: store.document.features.length + (body.type === 'CreateSpaceFeature' ? 1 : body.type === 'DeleteSpaceFeature' ? -1 : 0),
          objectCount: store.document.entities.length,
          seatCount: seats.length,
        });
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/commands$/.test(path)) {
        return applyDraftCommand(store, body);
      }
      if (/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+\/commands$/.test(path)) {
        return applyPlanCommand(store, body);
      }
      if (/^\/api\/v2\/events\/[^/]+\/releases$/.test(path)) {
        return applyPublishRelease(store, body);
      }
      return jsonResponse({ code: 'STATIC_DEMO_UNSUPPORTED', message: '本地演示模式暂未模拟该写入接口。' }, 400);
    }

    if (path === '/api/v2/events') return jsonResponse([DEMO_EVENT]);
    if (path === '/api/v2/first-event') return jsonResponse({ allowed: false });
    if (/^\/api\/v2\/events\/[^/]+\/scene-drafts$/.test(path)) {
      return jsonResponse([{ draftId: DEMO_DRAFT_ID, revision: store.draftRevision, roomName: store.document.room.name }]);
    }
    if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+$/.test(path)) {
      return jsonResponse(draftStateView(store));
    }
    if (/^\/api\/v2\/events\/[^/]+\/(presets|object-presets)$/.test(path)) return jsonResponse(DEMO_PRESETS);
    if (/^\/api\/v2\/events\/[^/]+\/people$/.test(path)) {
      const q = (parsed.searchParams.get('q') ?? '').trim().toLowerCase();
      const items = q
        ? DEMO_PEOPLE.filter((p) => p.name.toLowerCase().includes(q) || p.department.toLowerCase().includes(q))
        : DEMO_PEOPLE;
      return jsonResponse({ totalCount: items.length, items });
    }
    if (/^\/api\/v2\/events\/[^/]+\/plans$/.test(path)) return jsonResponse([planSummaryView(store)]);
    if (/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+$/.test(path)) {
      return jsonResponse(planStateView(store));
    }
    if (/^\/api\/v2\/events\/[^/]+\/releases$/.test(path)) {
      return jsonResponse({
        activeReleaseId: store.activeReleaseId,
        items: store.releases.map((r) => r.summary),
      });
    }
    const relMatch = path.match(/^\/api\/v2\/events\/[^/]+\/releases\/([^/]+)$/);
    if (relMatch) {
      const targetId = relMatch[1] === 'active' ? store.activeReleaseId : decodeURIComponent(relMatch[1]);
      const found = store.releases.find((r) => r.summary.releaseId === targetId) ?? store.releases[store.releases.length - 1];
      return jsonResponse(found);
    }
    if (/^\/api\/v2\/events\/[^/]+\/staff-seat-lookup$/.test(path)) {
      return jsonResponse(handleLookupFromStore(store, parsed.searchParams.get('q') ?? '', parsed.searchParams.get('releaseId')));
    }
    if (path.endsWith('/history')) {
      return jsonResponse({
        items: [...store.undoStack].reverse().map((e) => ({ commandId: e.commandId, label: e.label })),
        nextCursor: null,
      });
    }
    if (path.endsWith('/templates') || path.endsWith('/rule-presets') || path.endsWith('/showcase-cases') || path.endsWith('/spatial-reports')) {
      return jsonResponse([]);
    }
    return jsonResponse({ items: [] });
  };

  /* 挂载醒目的本地交互演示角标、重置按钮及管理端/H5 互跳链接。 */
  const mountBadge = () => {
    if (document.getElementById('ssp-static-demo-badge')) return;
    const base = import.meta.env.BASE_URL || '/';
    const switchHref = appKind === 'admin' ? `${base}h5/` : base.replace(/h5\/?$/, '');
    const switchLabel = appKind === 'admin' ? 'H5 查座演示' : '管理端演示';
    const bar = document.createElement('div');
    bar.id = 'ssp-static-demo-badge';
    bar.setAttribute(
      'style',
      'position:fixed;left:12px;bottom:12px;z-index:9999;display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:999px;background:rgba(15,23,42,.88);color:#f8fafc;font:500 12px/1.2 system-ui,-apple-system,sans-serif;box-shadow:0 4px 12px rgba(15,23,42,.2);backdrop-filter:blur(4px);',
    );
    bar.innerHTML = `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#34d399;"></span><span>本地演示 · 浏览器保存</span><button id="ssp-demo-reset" type="button" style="background:none;border:none;border-left:1px solid rgba(148,163,184,.4);padding:0 0 0 8px;color:#fca5a5;font:inherit;cursor:pointer;">重置</button><a href="${switchHref}" style="color:#7dd3fc;text-decoration:none;border-left:1px solid rgba(148,163,184,.4);padding-left:8px;">${switchLabel}</a>`;
    document.body.appendChild(bar);
    bar.querySelector('#ssp-demo-reset')?.addEventListener('click', () => {
      try {
        window.localStorage.removeItem(STORAGE_KEY);
      } catch {
        // 忽略清理异常
      }
      window.location.reload();
    });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountBadge, { once: true });
  } else {
    mountBadge();
  }
}

export { DEMO_EVENT_ID, DEMO_DRAFT_ID };
