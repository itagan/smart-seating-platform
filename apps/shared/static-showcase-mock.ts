/**
 * GitHub Pages 静态展示模式专用浏览器会话级（sessionStorage）Mock 适配器。
 * 仅在构建参数 VITE_DATA_SOURCE=mock 时加载并拦截 /api/v2/* 请求，
 * 使管理端（admin-web）与移动端查座（h5-web）无需 Java/MySQL 后端即可完整增删改查、
 * 撤销重做、调座及发布快照；关闭标签页即自动重置，不污染用户长期本地存储。
 * 普通构建（未设置 VITE_DATA_SOURCE=mock）不会引入或激活本模块。
 */

import { registerApiTransport, type ApiTransport } from './api-transport';
import {
  buildMeetingProposals,
  buildShowcaseDocument,
  buildTableSlots,
  DEMO_SHOWCASE_CASES,
  runDemoSolver,
} from './static-showcase-mock-helpers';

export type MockStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

let activeStorage: MockStorage | null = null;

function getStorage(): MockStorage | null {
  if (activeStorage !== null) return activeStorage;
  if (typeof window !== 'undefined' && window.sessionStorage) {
    return window.sessionStorage;
  }
  return null;
}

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
  ['张伟', '华南大区', '高级顾问', 'STANDARD'],
  ['张伟', '华北大区', '解决方案经理', 'STANDARD'],
  ['朱天宇', '国际业务部', '负责人', 'VIP'],
  ['高诗涵', '开发者关系', '经理', 'STANDARD'],
  ['何明轩', 'AI 平台部', '算法专家', 'VIP'],
  ['沈嘉悦', '品牌公关部', '高级经理', 'STANDARD'],
  ['邓宇轩', '企业服务部', '顾问', 'STANDARD'],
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

/*
 * 预留末尾 3 位参会人作为未排名单，便于在静态演示中直接体验 PC 补排、
 * 快速点选入座以及 H5 工作人员端「指派人员」流程；同时保留一对同名「张伟」
 * 供重名消歧查座演示。
 */
const DEMO_ASSIGNMENTS = DEMO_PEOPLE.slice(0, DEMO_PEOPLE.length - 3)
  .map((person, i) => ({
    seatId: ALL_SEATS[i]?.seatId ?? '',
    personId: person.personId,
    locked: i === 0,
  }))
  .filter((a) => a.seatId);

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

type AnyDoc = typeof DEMO_DOCUMENT & Record<string, any>;
type DraftEntry = { commandId: string; label: string; snapshot: AnyDoc };

interface LocalStore {
  eventId?: string;
  eventName?: string;
  draftId?: string;
  draftRevision: number;
  document: AnyDoc;
  undoStack: DraftEntry[];
  redoStack: DraftEntry[];
  planId: string;
  planName: string;
  planRevision: number;
  people: {
    personId: string;
    externalId: string;
    name: string;
    department: string;
    title: string;
    vipLevel: string;
    status: string;
    customFields?: Record<string, string>;
  }[];
  assignments: { seatId: string; personId: string; locked: boolean }[];
  seatStates: { seatId: string; locked: boolean; disabled: boolean }[];
  ruleRevision: number;
  ruleSet: Record<string, any>;
  rulePresets?: Record<string, any>[];
  reviews?: Record<string, any>[];
  venueTemplates?: Record<string, any>[];
  eventTemplates?: Record<string, any>[];
  personFields?: { fieldId: string; key: string; label: string }[];
  solverTasks?: Record<string, Record<string, any>>;
  lastSpaceReport: Record<string, any> | null;
  activeReleaseId: string | null;
  releases: {
    summary: typeof DEMO_RELEASE_SUMMARY;
    document: AnyDoc;
    people: typeof DEMO_PEOPLE;
    assignments: { seatId: string; personId: string; locked: boolean }[];
    seatStates: { seatId: string; locked: boolean; disabled: boolean }[];
  }[];
  commandReceipts: Record<string, Record<string, any>>;
  extraEvents?: Record<string, LocalStore>;
  blankEvents?: Record<string, { eventId: string; name: string; draftId: string; planId: string; document: AnyDoc; draftRevision: number; planRevision: number }>;
  seq: number;
}

function createInitialRuleSet() {
  return {
    schemaVersion: 1,
    rules: [
      {
        id: 'rule-vip-front',
        name: 'VIP 优先前排入座',
        enabled: true,
        strength: 'SOFT',
        priorityTier: 1,
        weight: 80,
        type: 'VIP_FRONT_TABLES',
        params: { frontTableCount: 2 },
      },
      {
        id: 'rule-dept-cluster',
        name: '同部门尽量同桌',
        enabled: true,
        strength: 'SOFT',
        priorityTier: 2,
        weight: 50,
        type: 'CLUSTER_BY_DEPARTMENT',
        params: { maxTablesPerDepartment: 2 },
      },
    ],
  };
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function createInitialStore(): LocalStore {
  const initialDoc = cloneJson(DEMO_DOCUMENT) as AnyDoc;
  const initialPeople = cloneJson(DEMO_PEOPLE);
  const initialAssignments = cloneJson(DEMO_ASSIGNMENTS);
  const initialSeatStates = cloneJson(DEMO_SEAT_STATES);
  return {
    eventId: DEMO_EVENT_ID,
    eventName: DEMO_EVENT.name,
    draftId: DEMO_DRAFT_ID,
    draftRevision: DEMO_DRAFT_STATE.revision,
    document: initialDoc,
    undoStack: [],
    redoStack: [],
    planId: DEMO_PLAN_ID,
    planName: DEMO_PLAN_SUMMARY.name,
    planRevision: DEMO_PLAN_SUMMARY.planRevision,
    people: initialPeople,
    assignments: initialAssignments,
    seatStates: initialSeatStates,
    ruleRevision: 1,
    ruleSet: createInitialRuleSet(),
    rulePresets: [],
    reviews: [],
    venueTemplates: [],
    eventTemplates: [],
    personFields: [],
    solverTasks: {},
    lastSpaceReport: null,
    activeReleaseId: DEMO_RELEASE_ID,
    releases: [
      {
        summary: cloneJson(DEMO_RELEASE_SUMMARY),
        document: cloneJson(initialDoc),
        people: cloneJson(initialPeople),
        assignments: cloneJson(initialAssignments),
        seatStates: cloneJson(initialSeatStates),
      },
    ],
    commandReceipts: {},
    extraEvents: {},
    blankEvents: {},
    seq: 1,
  };
}

function createEmptyEventStore(eventId: string, eventName: string, draftId: string, planId: string, document: AnyDoc): LocalStore {
  return {
    eventId,
    eventName,
    draftId,
    draftRevision: 1,
    document,
    undoStack: [],
    redoStack: [],
    planId,
    planName: '初始排座',
    planRevision: 1,
    people: [],
    assignments: [],
    seatStates: [],
    ruleRevision: 1,
    ruleSet: { schemaVersion: 1, rules: [] },
    rulePresets: [],
    reviews: [],
    venueTemplates: [],
    eventTemplates: [],
    personFields: [],
    solverTasks: {},
    lastSpaceReport: null,
    activeReleaseId: null,
    releases: [],
    commandReceipts: {},
    seq: 1,
  };
}

function resolveEventStore(root: LocalStore, path: string): LocalStore {
  const m = path.match(/^\/api\/v2\/events\/([^/]+)/);
  if (!m) return root;
  const eventId = decodeURIComponent(m[1]);
  if (eventId === DEMO_EVENT_ID || eventId === 'blank') return root;
  root.extraEvents = root.extraEvents ?? {};
  if (root.extraEvents[eventId]) return root.extraEvents[eventId];
  const legacyBlank = root.blankEvents?.[eventId];
  if (legacyBlank) {
    const migrated = createEmptyEventStore(
      legacyBlank.eventId,
      legacyBlank.name,
      legacyBlank.draftId,
      legacyBlank.planId,
      legacyBlank.document,
    );
    migrated.draftRevision = legacyBlank.draftRevision;
    migrated.planRevision = legacyBlank.planRevision;
    root.extraEvents[eventId] = migrated;
    return migrated;
  }
  return root;
}

function loadStore(): LocalStore {
  try {
    const raw = getStorage()?.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalStore>;
      if (parsed && parsed.document && Array.isArray(parsed.releases)) {
        const fallback = createInitialStore();
        return {
          ...fallback,
          ...parsed,
          planId: parsed.planId || fallback.planId,
          planName: parsed.planName || fallback.planName,
          people: Array.isArray(parsed.people) ? parsed.people : fallback.people,
          ruleRevision: typeof parsed.ruleRevision === 'number' ? parsed.ruleRevision : fallback.ruleRevision,
          ruleSet: parsed.ruleSet || fallback.ruleSet,
          lastSpaceReport: parsed.lastSpaceReport ?? null,
          commandReceipts: parsed.commandReceipts ?? {},
          extraEvents: parsed.extraEvents ?? {},
          blankEvents: parsed.blankEvents ?? {},
          rulePresets: Array.isArray(parsed.rulePresets) ? parsed.rulePresets : [],
          reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
          venueTemplates: Array.isArray(parsed.venueTemplates) ? parsed.venueTemplates : [],
          eventTemplates: Array.isArray(parsed.eventTemplates) ? parsed.eventTemplates : [],
          personFields: Array.isArray(parsed.personFields) ? parsed.personFields : [],
          solverTasks: parsed.solverTasks ?? {},
        };
      }
    }
  } catch {
    // 忽略损坏的会话缓存并回退初始演示数据
  }
  return createInitialStore();
}

function saveStore(store: LocalStore) {
  try {
    getStorage()?.setItem(STORAGE_KEY, JSON.stringify(store));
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
    draftId: store.draftId || DEMO_DRAFT_ID,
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
    planId: store.planId,
    name: store.planName,
    draftId: store.draftId || DEMO_DRAFT_ID,
    draftRevision: store.draftRevision,
    planRevision: store.planRevision,
    assignedCount: store.assignments.length,
    totalSeats: seats.length,
    updatedAt: new Date().toISOString(),
    activeReleaseId: store.activeReleaseId,
    document: store.document,
    people: store.people,
    assignments: store.assignments,
    seatStates: store.seatStates,
  };
}

function planSummaryView(store: LocalStore) {
  const seats = allSeatsOf(store.document);
  return {
    planId: store.planId,
    name: store.planName,
    draftId: store.draftId || DEMO_DRAFT_ID,
    draftRevision: store.draftRevision,
    planRevision: store.planRevision,
    assignedCount: store.assignments.length,
    totalSeats: seats.length,
    updatedAt: new Date().toISOString(),
  };
}

function pointInPolygon(x: number, z: number, outline: { x: number; z: number }[]) {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const xi = outline[i].x;
    const zi = outline[i].z;
    const xj = outline[j].x;
    const zj = outline[j].z;
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function locateZoneForPoint(doc: AnyDoc, x: number, z: number) {
  const zones = ((doc.features ?? []) as any[]).filter((f) => f.kind === 'ZONE');
  for (const zone of zones) {
    if (Array.isArray(zone.outline) && zone.outline.length >= 3) {
      if (pointInPolygon(x, z, zone.outline)) return zone;
    } else if (
      Math.abs(x - zone.x) <= zone.width / 2 &&
      Math.abs(z - zone.z) <= zone.depth / 2
    ) {
      return zone;
    }
  }
  return null;
}

/**
 * 对齐 contracts/seating-h5-api-v2.openapi.json 中的 SeatLookupReply 结构，
 * 确保参会者搜姓名、工号、部门或席位号时返回完整 matches 字段与同名消歧计数。
 */
function handleLookupFromStore(store: LocalStore, q: string, releaseId?: string | null) {
  const rel =
    store.releases.find((r) => r.summary.releaseId === (releaseId || store.activeReleaseId)) ??
    store.releases[store.releases.length - 1];
  if (!rel) {
    return {
      releaseId: '',
      releaseName: '',
      planVersionId: '',
      publishedAt: '',
      query: q,
      totalMatches: 0,
      truncated: false,
      matches: [],
    };
  }
  const entities = (rel.document.entities ?? []) as any[];
  const kw = q.trim().toLowerCase();

  // 统计当前发布版本中已落座人员的同名频次
  const nameCounts = new Map<string, number>();
  for (const a of rel.assignments) {
    const p = rel.people.find((item) => item.personId === a.personId);
    if (p) {
      const key = p.name.trim();
      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
  }

  const allMatches: Record<string, any>[] = [];
  for (const entity of entities) {
    const cos = Math.cos(entity.rotationY ?? 0);
    const sin = Math.sin(entity.rotationY ?? 0);
    for (const anchor of (entity.anchors ?? []) as any[]) {
      const assign = rel.assignments.find((a) => a.seatId === anchor.seatId);
      const person = assign ? rel.people.find((p) => p.personId === assign.personId) ?? null : null;
      const worldX = Number((entity.x + cos * anchor.x + sin * anchor.z).toFixed(3));
      const worldZ = Number((entity.z - sin * anchor.x + cos * anchor.z).toFixed(3));
      const zone = locateZoneForPoint(rel.document, worldX, worldZ);
      const seatCode = String(anchor.code ?? '');
      const hit =
        !kw ||
        seatCode.toLowerCase().includes(kw) ||
        String(entity.name ?? '').toLowerCase().includes(kw) ||
        Boolean(
          person &&
            (person.name.toLowerCase().includes(kw) ||
              person.department.toLowerCase().includes(kw) ||
              person.externalId.toLowerCase().includes(kw)),
        );
      if (!hit) continue;
      if (kw && !person && !seatCode.toLowerCase().includes(kw) && !String(entity.name ?? '').toLowerCase().includes(kw)) {
        continue;
      }
      if (!person && kw) {
        // 按席位号/桌名搜索时允许返回空席
      } else if (!person) {
        continue;
      }
      const sameNameCount = person ? nameCounts.get(person.name.trim()) ?? 1 : 0;
      allMatches.push({
        personId: person?.personId ?? null,
        externalId: person?.externalId ?? null,
        name: person?.name ?? null,
        department: person?.department ?? null,
        title: person?.title ?? null,
        vipLevel: person?.vipLevel ?? null,
        ambiguous: sameNameCount > 1,
        sameNameCount,
        seatId: anchor.seatId,
        seatCode,
        entityId: entity.entityId,
        entityName: entity.name,
        zoneId: zone?.featureId ?? null,
        zoneName: zone?.name ?? null,
        x: worldX,
        z: worldZ,
      });
    }
  }
  const truncated = allMatches.length > 50;
  return {
    releaseId: rel.summary.releaseId,
    releaseName: rel.summary.name,
    planVersionId: rel.summary.planVersionId,
    publishedAt: rel.summary.publishedAt,
    query: q,
    totalMatches: allMatches.length,
    truncated,
    matches: truncated ? allMatches.slice(0, 50) : allMatches,
  };
}

function buildDemoSpaceReport(store: LocalStore, root: LocalStore) {
  const features = (store.document.features ?? []) as any[];
  const entities = (store.document.entities ?? []) as any[];
  const report = {
    reportId: `sr-local-${store.seq++}`,
    baseRevision: store.draftRevision,
    inputHash: `local-${store.draftRevision}-${entities.length}-${features.length}`,
    generatedAt: new Date().toISOString(),
    checkVersion: 'mock-1.0',
    proxyVersion: 'mock-proxy-1',
    gridResolutionMeters: 0.25,
    sources: {
      room: store.document.room.source,
      syntheticFeatures: features.filter((f) => f.source?.kind === 'SYNTHETIC').length,
      unverifiedFeatures: features.filter((f) => f.source?.kind === 'USER_UNVERIFIED').length,
      surveyedFeatures: features.filter((f) => f.source?.kind === 'SURVEYED').length,
    },
    targets: [
      ...entities.map((e) => ({
        id: e.entityId,
        category: 'ENTITY',
        kind: e.kind,
        name: e.name,
        x: e.x,
        z: e.z,
        source: store.document.room.source,
      })),
      ...features.map((f) => ({
        id: f.featureId,
        category: 'FEATURE',
        kind: f.kind,
        name: f.name,
        x: f.x,
        z: f.z,
        source: f.source ?? store.document.room.source,
      })),
    ],
    issues: [
      {
        issueId: 'iss-sp01',
        checkId: 'SP01',
        status: 'PASS',
        title: '桌台边界检查（演示）',
        detail: `已扫描 ${entities.length} 个场馆对象，未超出 ${store.document.room.width}×${store.document.room.depth} 米演示大厅范围。`,
        objectIds: [],
        featureIds: [],
        x: null,
        z: null,
        measured: `${entities.length} 个对象`,
        expected: '均在房间边界内',
        next: '如调整过桌台位置，可重新运行基础检查确认。',
      },
      {
        issueId: 'iss-sp04',
        checkId: 'SP04',
        status: 'UNKNOWN',
        title: '疏散与无障碍宽度待现场核验',
        detail: '当前为静态演示合成数据，不含现场柱位及消防核验来源。',
        objectIds: [],
        featureIds: features.filter((f) => f.kind === 'CHANNEL').map((f) => f.featureId),
        x: 15,
        z: 14.5,
        measured: '未实测',
        expected: '≥ 1.8 米',
        next: '正式活动前请以现场测绘数据复核。',
      },
    ],
  };
  store.lastSpaceReport = report;
  saveStore(root);
  return { currentRevision: store.draftRevision, report };
}

function parseBody(init?: RequestInit): Record<string, any> {
  if (!init?.body || typeof init.body !== 'string') return {};
  try {
    return JSON.parse(init.body) as Record<string, any>;
  } catch {
    return {};
  }
}

function applyDraftCommand(store: LocalStore, root: LocalStore, body: Record<string, any>) {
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
    saveStore(root);
    return jsonResponse({ commandId, state: draftStateView(store) });
  }
  if (type === 'RedoDraft') {
    const entry = store.redoStack.pop();
    if (!entry) return jsonResponse({ code: 'NO_REDO', message: '没有可重做的历史记录' }, 422);
    store.undoStack.push({ commandId: entry.commandId, label: entry.label, snapshot: cloneJson(store.document) });
    store.document = entry.snapshot;
    store.draftRevision += 1;
    saveStore(root);
    return jsonResponse({ commandId, state: draftStateView(store) });
  }
  if (type === 'RestoreDraftHistory') {
    const targetId = String(body.targetCommandId ?? '');
    const direction = String(body.direction ?? 'UNDO').toUpperCase();
    const stack = direction === 'REDO' ? store.redoStack : store.undoStack;
    const opp = direction === 'REDO' ? store.undoStack : store.redoStack;
    const idx = stack.findIndex((e) => e.commandId === targetId);
    if (idx < 0) return jsonResponse({ code: 'HISTORY_NOT_FOUND', message: '未找到指定历史检查点' }, 404);
    let restored: DraftEntry | undefined;
    while (stack.length > idx) {
      const entry = stack.pop()!;
      opp.push({ commandId: entry.commandId, label: entry.label, snapshot: cloneJson(store.document) });
      store.document = entry.snapshot;
      restored = entry;
    }
    if (!restored) return jsonResponse({ code: 'HISTORY_NOT_FOUND', message: '未找到指定历史检查点' }, 404);
    store.draftRevision += 1;
    saveStore(root);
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
  } else if (type === 'BatchObjects' && body.batch) {
    const batch = body.batch as Record<string, any>;
    const mode = String(batch.mode ?? '').toUpperCase();
    const ids = Array.isArray(batch.entityIds) ? (batch.entityIds as string[]) : [];
    const selected = (store.document.entities as any[]).filter((e) => ids.includes(e.entityId));
    if (!selected.length) return jsonResponse({ code: 'OBJECT_NOT_FOUND', message: '未找到所选物品' }, 404);
    if (mode === 'COPY') {
      pushUndo(`批量复制 ${selected.length} 件`);
      const dx = Number(batch.dx ?? 0);
      const dz = Number(batch.dz ?? 0);
      for (const src of selected) {
        const nid = `local-c-${store.seq++}`;
        (store.document.entities as any[]).push({
          ...cloneJson(src),
          entityId: nid,
          name: `${src.name} 镜像`,
          x: Number((src.x + dx).toFixed(3)),
          z: Number((src.z + dz).toFixed(3)),
          locked: false,
          anchors: (src.anchors as any[]).map((a, idx) => ({
            ...a,
            seatId: `${nid}-s-${idx + 1}`,
            anchorId: `${nid}-a-${idx + 1}`,
            locked: false,
          })),
        });
      }
    } else if (mode === 'MOVE') {
      pushUndo(`批量移动 ${selected.length} 件`);
      const dx = Number(batch.dx ?? 0);
      const dz = Number(batch.dz ?? 0);
      for (const src of selected) {
        src.x = Number((src.x + dx).toFixed(3));
        src.z = Number((src.z + dz).toFixed(3));
      }
    } else if (mode === 'NUMBERING') {
      pushUndo(`连续编号 ${selected.length} 件`);
      const prefix = String(batch.prefix ?? 'T').trim() || 'T';
      const start = Number(batch.start ?? 1);
      const order = String(batch.numberingOrder ?? 'ROW_LTR').toUpperCase();
      const rows = new Map<number, any[]>();
      for (const e of selected) {
        const rk = Math.round(e.z * 2);
        const list = rows.get(rk) ?? [];
        list.push(e);
        rows.set(rk, list);
      }
      const ordered: any[] = [];
      let rowIdx = 0;
      for (const [, row] of Array.from(rows.entries()).sort((a, b) => a[0] - b[0])) {
        if (order === 'SERPENTINE' && rowIdx % 2 === 1) {
          row.sort((a, b) => b.x - a.x);
        } else if (order === 'CENTER_OUT') {
          const minX = Math.min(...row.map((e) => e.x));
          const maxX = Math.max(...row.map((e) => e.x));
          const mid = (minX + maxX) / 2;
          row.sort((a, b) => Math.abs(a.x - mid) - Math.abs(b.x - mid) || a.x - b.x);
        } else {
          row.sort((a, b) => a.x - b.x);
        }
        ordered.push(...row);
        rowIdx += 1;
      }
      ordered.forEach((e, idx) => {
        const seq = start + idx;
        const tag = `${prefix}${seq < 10 ? `0${seq}` : seq}`;
        e.name = tag;
        (e.anchors as any[]).forEach((a, k) => {
          const sn = k + 1;
          a.code = `${tag}-${sn < 10 ? `0${sn}` : sn}`;
        });
      });
    } else if (mode === 'LOCK' || mode === 'UNLOCK') {
      pushUndo(mode === 'LOCK' ? '批量锁定' : '批量解锁');
      for (const src of selected) src.locked = mode === 'LOCK';
    } else if (mode === 'DELETE') {
      pushUndo(`批量删除 ${selected.length} 件`);
      const delSet = new Set(ids);
      store.document.entities = (store.document.entities as any[]).filter((e) => !delSet.has(e.entityId));
    } else {
      return jsonResponse({ code: 'UNSUPPORTED_LOCAL_COMMAND', message: `本地演示模式暂不支持批量模式：${mode}` }, 400);
    }
  } else if (type === 'ConfigureTable' && body.entityId && body.table) {
    const target = (store.document.entities as any[]).find((e) => e.entityId === body.entityId);
    if (!target) return jsonResponse({ code: 'ENTITY_NOT_FOUND', message: '未找到目标桌台' }, 404);
    pushUndo(`重配${target.name}`);
    const prevAnchors = (target.anchors ?? []) as any[];
    const calc = buildTableSlots(target.kind, body.table);
    target.width = calc.width;
    target.depth = calc.depth;
    const prevBySlot = new Map(prevAnchors.map((a) => [a.slot, a]));
    const nextAnchors = calc.slots.map((s, idx) => {
      const old = prevBySlot.get(s.slot);
      return {
        seatId: old?.seatId ?? `${target.entityId}-s-${store.seq++}-${idx + 1}`,
        anchorId: old?.anchorId ?? `${target.entityId}-a-${store.seq++}-${idx + 1}`,
        slot: s.slot,
        code: s.code,
        x: s.x,
        z: s.z,
        locked: Boolean(old?.locked),
      };
    });
    const keptIds = new Set(nextAnchors.map((a) => a.seatId));
    const removedIds = new Set(prevAnchors.map((a) => a.seatId).filter((id) => !keptIds.has(id)));
    if (removedIds.size > 0) {
      store.assignments = store.assignments.filter((a) => !removedIds.has(a.seatId));
      store.seatStates = store.seatStates.filter((s) => !removedIds.has(s.seatId));
    }
    target.anchors = nextAnchors;
    if (body.table.numberPrefix !== undefined || body.table.numberStart !== undefined) {
      target.numbering = {
        prefix: String(body.table.numberPrefix ?? ''),
        start: Math.max(1, Math.floor(Number(body.table.numberStart ?? 1))),
      };
    }
  } else if (type === 'GenerateMeetingLayout' && body.layout) {
    const options = buildMeetingProposals(store.document, body.layout, store.draftRevision);
    const desired = String(body.density ?? 'BALANCED').toUpperCase();
    const proposal = options.proposals.find((p) => p.density === desired) ?? options.proposals[1] ?? options.proposals[0];
    if (!proposal || !proposal.objects.length) {
      return jsonResponse({ code: 'MEETING_LAYOUT_EMPTY', message: '当前房间或分区空间不足以生成该布局' }, 422);
    }
    pushUndo(`生成会场布局（${proposal.seatCount} 席）`);
    for (const obj of proposal.objects) {
      const id = `local-ml-${store.seq++}`;
      (store.document.entities as any[]).push({
        entityId: id,
        templateVersionId: obj.templateVersionId,
        kind: obj.kind,
        name: obj.name,
        x: obj.x,
        z: obj.z,
        rotationY: obj.rotationY ?? 0,
        width: obj.width,
        depth: obj.depth,
        height: obj.height,
        assetVersionId: null,
        locked: false,
        anchors: (obj.slots ?? []).map((s: any, i: number) => ({
          seatId: `${id}-s-${i + 1}`,
          anchorId: `${id}-a-${i + 1}`,
          slot: s.slot,
          code: s.code,
          x: s.x,
          z: s.z,
          locked: false,
        })),
      });
    }
  } else if (type === 'PlaceTableTemplate') {
    const tpl = (store.venueTemplates ?? []).find((t) => t.templateId === body.templateId);
    const preset = tpl?.preset ?? DEMO_PRESETS[0];
    const id = `local-tpl-${store.seq++}`;
    pushUndo(`放置模板 ${tpl?.name ?? preset.name}`);
    (store.document.entities as any[]).push({
      entityId: id,
      templateVersionId: preset.templateVersionId,
      kind: preset.kind,
      name: `${tpl?.name ?? preset.name} #${store.document.entities.length + 1}`,
      x: Number(body.x ?? 15),
      z: Number(body.z ?? 10),
      rotationY: Number(body.rotationY ?? 0),
      width: preset.width,
      depth: preset.depth,
      height: preset.height,
      assetVersionId: null,
      locked: false,
      anchors: (preset.slots ?? []).map((s: any, i: number) => ({
        seatId: `${id}-s-${i + 1}`,
        anchorId: `${id}-a-${i + 1}`,
        slot: s.slot,
        code: s.code,
        x: s.x,
        z: s.z,
        locked: false,
      })),
    });
  } else {
    return jsonResponse({ code: 'UNSUPPORTED_LOCAL_COMMAND', message: `本地演示模式暂不支持命令：${type}` }, 400);
  }

  store.draftRevision += 1;
  saveStore(root);
  return jsonResponse({ commandId, state: draftStateView(store) });
}

function applyPlanCommand(store: LocalStore, root: LocalStore, body: Record<string, any>) {
  const type = String(body.type ?? '');
  const commandId = String(body.commandId ?? `pcmd-${Date.now()}-${store.seq++}`);
  if (type === 'ReplaySeatBatch') {
    const receipt = store.commandReceipts[String(body.sourceCommandId ?? '')];
    if (receipt?.state?.assignments) {
      store.assignments = cloneJson(receipt.state.assignments);
      store.seatStates = cloneJson(receipt.state.seatStates ?? store.seatStates);
    }
  } else if (type === 'AssignSeat') {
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
    const locked = Boolean(body.locked);
    const prev = store.seatStates.find((s) => s.seatId === body.seatId);
    if (prev) prev.locked = locked;
    else store.seatStates.push({ seatId: String(body.seatId), locked, disabled: false });
    /*
     * 投影层同时合并 assignment.locked 与 seatState.locked；
     * 解锁时必须同步更新已排记录上的 locked 标志，否则预锁席位无法真正解锁。
     */
    const assign = store.assignments.find((a) => a.seatId === body.seatId);
    if (assign) assign.locked = locked;
  } else if (type === 'SetSeatDisabled') {
    const prev = store.seatStates.find((s) => s.seatId === body.seatId);
    if (prev) prev.disabled = Boolean(body.disabled);
    else store.seatStates.push({ seatId: String(body.seatId), locked: false, disabled: Boolean(body.disabled) });
    if (body.disabled) store.assignments = store.assignments.filter((a) => a.seatId !== body.seatId);
  } else if (type === 'BatchAssignSeats' || type === 'ApplyRuleCandidate') {
    if (body.clearUnlocked) {
      const lockedSeats = new Set(
        store.seatStates.filter((s) => s.locked).map((s) => s.seatId),
      );
      store.assignments = store.assignments.filter((a) => a.locked || lockedSeats.has(a.seatId));
    }
    const pairs = Array.isArray(body.assignments) ? body.assignments : [];
    for (const pair of pairs) {
      store.assignments = store.assignments.filter(
        (a) => a.seatId !== pair.seatId && a.personId !== pair.personId,
      );
      store.assignments.push({ seatId: String(pair.seatId), personId: String(pair.personId), locked: false });
    }
  } else if (type === 'AdjustTableSeats') {
    const targets = Array.isArray(body.targets) ? body.targets : [];
    for (const t of targets) {
      if (body.action === 'CLEAR') {
        store.assignments = store.assignments.filter((a) => a.seatId !== t.seatId || a.locked);
      } else if (body.action === 'LOCK' || body.action === 'UNLOCK') {
        const nextLocked = body.action === 'LOCK';
        const prev = store.seatStates.find((s) => s.seatId === t.seatId);
        if (prev) prev.locked = nextLocked;
        else store.seatStates.push({ seatId: String(t.seatId), locked: nextLocked, disabled: false });
        const assign = store.assignments.find((a) => a.seatId === t.seatId);
        if (assign) assign.locked = nextLocked;
      }
    }
  } else {
    return jsonResponse({ code: 'UNSUPPORTED_LOCAL_COMMAND', message: `本地演示模式暂不支持排座命令：${type}` }, 400);
  }
  store.planRevision += 1;
  const receipt = { commandId, state: planStateView(store) };
  store.commandReceipts[commandId] = cloneJson(receipt);
  saveStore(root);
  return jsonResponse(receipt);
}

function applyPublishRelease(store: LocalStore, root: LocalStore, body: Record<string, any>) {
  const versionNumber = store.releases.length + 1;
  const releaseId = String(body.releaseId ?? `rel-local-${versionNumber}`);
  const seats = allSeatsOf(store.document);
  const summary = {
    releaseId,
    versionNumber,
    name: String(body.name ?? `本地发布版 v${versionNumber}`),
    planId: store.planId,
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
    people: cloneJson(store.people),
    assignments: cloneJson(store.assignments),
    seatStates: cloneJson(store.seatStates),
  };
  store.releases.push(detail);
  store.activeReleaseId = releaseId;
  saveStore(root);
  return jsonResponse(detail);
}

let installed = false;

export interface StaticShowcaseTransportOptions {
  /** 可选自定义存储（测试时可传入内存实现，默认为浏览器 `sessionStorage`）。 */
  storage?: MockStorage | null;
  /** 解析相对 URL 时使用的基准 Origin，默认读取 `window.location.origin`。 */
  baseOrigin?: string;
  /** 非 `/api/` 请求的兜底传输器，默认走 `globalThis.fetch`。 */
  fallback?: ApiTransport;
}

/**
 * 创建纯本地数据适配器（实现 `ApiTransport`），无需全局覆盖 `window.fetch`。
 * - 生产部署通过 `VITE_DATA_SOURCE=mock` 调用 `registerApiTransport(createStaticShowcaseTransport())`；
 * - 单元测试可直接传入内存 `storage` 并注入 `venueDraftApi` / `seatingApi` / `h5SeatingApi`。
 */
export function createStaticShowcaseTransport(
  options: StaticShowcaseTransportOptions = {},
): ApiTransport {
  if (options.storage !== undefined) {
    activeStorage = options.storage;
  }
  const baseOrigin =
    options.baseOrigin ??
    (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1');
  const fallback: ApiTransport =
    options.fallback ?? ((input, init) => globalThis.fetch(input, init));
  const rootStore = loadStore();

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    let parsed: URL;
    try {
      parsed = new URL(urlStr, baseOrigin);
    } catch {
      return fallback(input, init);
    }
    const path = parsed.pathname;
    if (!path.startsWith('/api/')) {
      return fallback(input, init);
    }
    const method = (init?.method ?? 'GET').toUpperCase();
    const store = resolveEventStore(rootStore, path);

    if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
      const body = parseBody(init);
      if (path === '/api/v2/events/blank' && method === 'POST') {
        const eventName = String(body.eventName ?? '').trim();
        if (!eventName) return jsonResponse({ code: 'INVALID_EVENT_NAME', message: '活动名称不能为空' }, 422);
        const width = Number(body.width ?? 30);
        const depth = Number(body.depth ?? 20);
        const height = Number(body.height ?? 6);
        const roomName = String(body.roomName ?? '').trim() || `${eventName} · 主会场`;
        const eventId = `blank-${rootStore.seq++}`;
        const draftId = `draft-${eventId}`;
        const planId = `plan-${eventId}`;
        const document: AnyDoc = {
          schemaVersion: 2,
          sceneId: draftId,
          coordinateSystem: 'Y_UP_METERS',
          origin: 'NORTHWEST_FLOOR',
          room: {
            roomId: `room-${eventId}`,
            name: roomName,
            width: Number.isFinite(width) ? width : 30,
            depth: Number.isFinite(depth) ? depth : 20,
            height: Number.isFinite(height) ? height : 6,
            source: { kind: 'SYNTHETIC', detail: '空白会场初始尺寸（演示）' },
          },
          entities: [],
          features: [],
        };
        rootStore.extraEvents = rootStore.extraEvents ?? {};
        rootStore.extraEvents[eventId] = createEmptyEventStore(eventId, eventName, draftId, planId, document);
        saveStore(rootStore);
        return jsonResponse({ eventId, draftId, planId, name: eventName }, 201);
      }
      if (/^\/api\/v2\/events\/[^/]+\/showcase-drafts$/.test(path) && method === 'POST') {
        const caseKey = String(body.caseKey ?? 'summit-standard');
        const customDoc = buildShowcaseDocument(caseKey, typeof body.name === 'string' ? body.name : undefined);
        store.document = cloneJson(customDoc ?? DEMO_DOCUMENT) as AnyDoc;
        store.draftRevision += 1;
        store.undoStack = [];
        store.redoStack = [];
        store.assignments = [];
        store.seatStates = [];
        saveStore(rootStore);
        return jsonResponse({ draftId: store.draftId || DEMO_DRAFT_ID, caseKey, eventId: store.eventId || DEMO_EVENT_ID });
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts$/.test(path) && method === 'POST') {
        const commandId = String(body.commandId ?? `mkdraft-${Date.now()}-${store.seq++}`);
        const room = body.room ?? store.document.room;
        store.draftId = String(body.draftId ?? `draft-local-${store.seq++}`);
        store.document = {
          schemaVersion: 2,
          sceneId: store.draftId,
          coordinateSystem: 'Y_UP_METERS',
          origin: 'NORTHWEST_FLOOR',
          room: {
            roomId: `room-${store.draftId}`,
            name: String(room.name ?? '新建演示会场'),
            width: Number(room.width ?? 24),
            depth: Number(room.depth ?? 16),
            height: Number(room.height ?? 5),
            source: room.source ?? { kind: 'USER_UNVERIFIED', detail: '本地演示创建' },
          },
          entities: [],
          features: [],
        };
        store.draftRevision = 1;
        store.undoStack = [];
        store.redoStack = [];
        saveStore(rootStore);
        return jsonResponse({ commandId, state: draftStateView(store) });
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/from-template$/.test(path) && method === 'POST') {
        const commandId = String(body.commandId ?? `mkdraft-tpl-${Date.now()}-${store.seq++}`);
        store.draftId = String(body.draftId ?? `draft-tpl-${store.seq++}`);
        if (typeof body.roomName === 'string' && body.roomName.trim()) {
          store.document.room.name = body.roomName.trim();
        }
        store.draftRevision = 1;
        saveStore(rootStore);
        return jsonResponse({ commandId, state: draftStateView(store) });
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/table-preview$/.test(path)) {
        const target = (store.document.entities as any[]).find((e) => e.entityId === body.entityId);
        const kind = target?.kind ?? 'ROUND_TABLE';
        const prevSlots = new Set<string>(((target?.anchors ?? []) as any[]).map((a) => String(a.slot)));
        const calc = buildTableSlots(kind, body.table ?? {});
        const retained = calc.slots.filter((s) => prevSlots.has(s.slot)).length;
        const added = calc.slots.length - retained;
        const removed = Math.max(0, prevSlots.size - retained);
        return jsonResponse({
          baseRevision: store.draftRevision,
          width: calc.width,
          depth: calc.depth,
          slots: calc.slots,
          retained,
          added,
          removed,
        });
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/meeting-options$/.test(path)) {
        return jsonResponse(buildMeetingProposals(store.document, body.layout ?? {}, store.draftRevision));
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/review-versions$/.test(path)) {
        store.reviews = store.reviews ?? [];
        const version = store.reviews.length + 1;
        const seats = allSeatsOf(store.document);
        const review = {
          summary: {
            reviewId: `rev-${store.seq++}`,
            version,
            name: String(body.name ?? `评审快照 v${version}`).trim() || `评审快照 v${version}`,
            baseRevision: store.draftRevision,
            createdAt: new Date().toISOString(),
            createdBy: '本地演示用户',
            documentHash: `mock-hash-${store.draftRevision}-${version}`,
            objectCount: store.document.entities.length,
            seatCount: seats.length,
            featureCount: store.document.features.length,
          },
          snapshot: {
            formatVersion: 1,
            document: cloneJson(store.document),
            spaceReport: store.lastSpaceReport ? cloneJson(store.lastSpaceReport) : null,
          },
        };
        store.reviews.push(review);
        saveStore(rootStore);
        return jsonResponse({ currentRevision: store.draftRevision, version: review });
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/template-save-preview$/.test(path)) {
        return jsonResponse({
          baseRevision: store.draftRevision,
          name: String(body.name ?? '自定义模板'),
          objectCount: Array.isArray(body.entityIds) ? body.entityIds.length : store.document.entities.length,
          seatCount: allSeatsOf(store.document).length,
          warnings: [],
        });
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/template-versions$/.test(path)) {
        store.venueTemplates = store.venueTemplates ?? [];
        const tpl = {
          templateId: String(body.templateId ?? `vtpl-${store.seq++}`),
          version: 1,
          name: String(body.name ?? '自定义模板'),
          kind: String(body.kind ?? 'TABLE'),
          createdAt: new Date().toISOString(),
          preset: DEMO_PRESETS[0],
        };
        store.venueTemplates.push(tpl);
        saveStore(rootStore);
        return jsonResponse(tpl);
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/template-instance-preview$/.test(path)) {
        return jsonResponse({ baseRevision: store.draftRevision, impactedCount: 0, conflicts: [] });
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/batch-preview$/.test(path)) {
        const batch = (body.batch ?? {}) as Record<string, any>;
        const ids = Array.isArray(batch.entityIds) ? (batch.entityIds as string[]) : [];
        const selected = (store.document.entities as any[]).filter((e) => ids.includes(e.entityId));
        const mode = String(batch.mode ?? '').toUpperCase();
        const isCopy = mode === 'COPY';
        return jsonResponse({
          baseRevision: store.draftRevision,
          modeLabel: mode === 'NUMBERING' ? '连续编号' : mode === 'COPY' ? '复制' : mode,
          affectedCount: selected.length,
          objectDelta: isCopy ? selected.length : mode === 'DELETE' ? -selected.length : 0,
          seatDelta: isCopy ? selected.reduce((n, e) => n + (e.anchors?.length ?? 0), 0) : 0,
          affectedNames: selected.map((e) => e.name),
          ghosts: selected.map((e) => ({
            sourceId: e.entityId,
            x: e.x + Number(batch.dx ?? 0),
            z: e.z + Number(batch.dz ?? 0),
            rotationY: e.rotationY ?? 0,
            copy: isCopy,
          })),
          removedIds: mode === 'DELETE' ? ids : [],
        });
      }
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
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/space-reports$/.test(path)) {
        return jsonResponse(buildDemoSpaceReport(store, rootStore));
      }
      if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/commands$/.test(path)) {
        return applyDraftCommand(store, rootStore, body);
      }
      if (/^\/api\/v2\/events\/[^/]+\/person-fields\/preview$/.test(path)) {
        return jsonResponse({
          key: String(body.key ?? ''),
          label: String(body.label ?? ''),
          affectedPeopleCount: store.people.length,
          warnings: [],
        });
      }
      if (/^\/api\/v2\/events\/[^/]+\/person-fields$/.test(path)) {
        store.personFields = store.personFields ?? [];
        const field = {
          fieldId: `fld-${store.seq++}`,
          key: String(body.key ?? `field_${store.seq}`),
          label: String(body.label ?? body.key ?? '自定义字段'),
        };
        store.personFields.push(field);
        saveStore(rootStore);
        return jsonResponse({ commandId: String(body.commandId ?? `fldcmd-${store.seq}`), field });
      }
      if (/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+\/rule-presets$/.test(path)) {
        store.rulePresets = store.rulePresets ?? [];
        const preset = {
          presetId: `rpre-${store.seq++}`,
          name: String(body.name ?? '自定义规则预设'),
          version: 1,
          ruleSet: cloneJson(body.ruleSet ?? store.ruleSet),
          createdAt: new Date().toISOString(),
        };
        store.rulePresets.push(preset);
        saveStore(rootStore);
        return jsonResponse(preset);
      }
      if (/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+\/solver-tasks$/.test(path)) {
        const taskId = `solver-${store.seq++}`;
        const ruleSet = Array.isArray(body.rules)
          ? { schemaVersion: 1, rules: body.rules }
          : store.ruleSet;
        const result = runDemoSolver(store.document, store.people, store.assignments, store.seatStates, ruleSet, {
          clearUnlocked: Boolean(body.clearUnlocked),
          limit: typeof body.limit === 'number' ? body.limit : 500,
          planRevision: store.planRevision,
          ruleRevision: store.ruleRevision,
          taskId,
        });
        store.solverTasks = store.solverTasks ?? {};
        store.solverTasks[taskId] = result;
        saveStore(rootStore);
        return jsonResponse(result);
      }
      if (/^\/api\/v2\/(first-event|events\/[^/]+\/event-templates\/builtin)\/preview$/.test(path)) {
        return jsonResponse({
          scenarioKey: String(body.scenarioKey ?? 'summit'),
          name: String(body.name ?? '内置演示活动'),
          seatCount: 48,
          warnings: [],
        });
      }
      if (/^\/api\/v2\/(first-event|events\/[^/]+\/event-templates\/builtin)\/create$/.test(path)) {
        const eventId = `blank-${rootStore.seq++}`;
        const draftId = `draft-${eventId}`;
        const planId = `plan-${eventId}`;
        const eventName = String(body.candidate?.eventName ?? body.settings?.name ?? `内置会场 ${rootStore.seq}`);
        const doc = cloneJson(buildShowcaseDocument('banquet-gala', eventName) ?? DEMO_DOCUMENT) as AnyDoc;
        rootStore.extraEvents = rootStore.extraEvents ?? {};
        rootStore.extraEvents[eventId] = createEmptyEventStore(eventId, eventName, draftId, planId, doc);
        saveStore(rootStore);
        return jsonResponse({ eventId, draftId, planId, name: eventName }, 201);
      }
      if (/^\/api\/v2\/events\/[^/]+\/event-templates\/(preview|create)$/.test(path)) {
        if (path.endsWith('/preview')) {
          return jsonResponse({ name: String(body.name ?? '模板活动'), version: Number(body.version ?? 1), warnings: [] });
        }
        const eventId = `blank-${rootStore.seq++}`;
        const draftId = `draft-${eventId}`;
        const planId = `plan-${eventId}`;
        const eventName = String(body.eventName ?? `复制活动 ${rootStore.seq}`);
        rootStore.extraEvents = rootStore.extraEvents ?? {};
        rootStore.extraEvents[eventId] = createEmptyEventStore(eventId, eventName, draftId, planId, cloneJson(store.document));
        saveStore(rootStore);
        return jsonResponse({ eventId, draftId, planId, name: eventName }, 201);
      }
      if (/^\/api\/v2\/events\/[^/]+\/event-templates$/.test(path)) {
        store.eventTemplates = store.eventTemplates ?? [];
        const tpl = {
          templateId: `etpl-${store.seq++}`,
          version: 1,
          name: String(body.name ?? '活动模板'),
          createdAt: new Date().toISOString(),
        };
        store.eventTemplates.push(tpl);
        saveStore(rootStore);
        return jsonResponse(tpl);
      }
      if (method === 'POST' && /^\/api\/v2\/events\/[^/]+\/people\/batch$/.test(path)) {
        const commandId = String(body.commandId ?? `batchp-${Date.now()}-${store.seq++}`);
        const mode = String(body.mode ?? 'skip').toLowerCase() === 'upsert' ? 'upsert' : 'skip';
        const items = Array.isArray(body.items) ? body.items : [];
        if (!items.length || items.length > 500) {
          return jsonResponse({ code: 'INVALID_BATCH_ITEMS', message: '批量导入每次须包含 1 到 500 条人员记录' }, 422);
        }
        const seen = new Set<string>();
        const lockedSeatIds = new Set(store.seatStates.filter((s) => s.locked).map((s) => s.seatId));
        for (let i = 0; i < items.length; i++) {
          const item = items[i] ?? {};
          const rowNo = i + 1;
          const ext = String(item.externalId ?? '').trim();
          const name = String(item.name ?? '').trim();
          if (!ext || !name) {
            return jsonResponse({ code: 'INVALID_PERSON', message: `第 ${rowNo} 行工号和姓名不能为空` }, 422);
          }
          if (seen.has(ext.toLowerCase())) {
            return jsonResponse({ code: 'DUPLICATE_EXTERNAL_ID', message: `第 ${rowNo} 行工号在当前批次重复：${ext}` }, 422);
          }
          seen.add(ext.toLowerCase());
          const status = String(item.status ?? 'CONFIRMED').toUpperCase();
          if (mode === 'upsert' && status !== 'CONFIRMED') {
            const existing = store.people.find((p) => p.externalId.toLowerCase() === ext.toLowerCase());
            if (existing && store.assignments.some((a) => a.personId === existing.personId && (a.locked || lockedSeatIds.has(a.seatId)))) {
              return jsonResponse({ code: 'PERSON_LOCKED_IN_PLAN', message: `第 ${rowNo} 行人员「${existing.name}」处于锁定席位，请先解锁` }, 422);
            }
          }
        }
        let createdCount = 0;
        let updatedCount = 0;
        let skippedCount = 0;
        const resultPeople: any[] = [];
        for (const item of items) {
          const ext = String(item.externalId).trim();
          const existing = store.people.find((p) => p.externalId.toLowerCase() === ext.toLowerCase());
          const vipRaw = String(item.vipLevel ?? 'STANDARD').trim().toUpperCase();
          const vipLevel = vipRaw === 'NONE' || vipRaw === 'VIP' ? vipRaw : 'STANDARD';
          const statusRaw = String(item.status ?? 'CONFIRMED').trim().toUpperCase();
          const status = statusRaw === 'ABSENT' || statusRaw === 'CANCELLED' ? statusRaw : 'CONFIRMED';
          const providedCustom = item.customFields && typeof item.customFields === 'object' ? item.customFields : null;
          if (existing) {
            if (mode === 'skip') {
              skippedCount += 1;
              continue;
            }
            existing.externalId = ext;
            existing.name = String(item.name).trim();
            existing.department = String(item.department ?? '').trim();
            existing.title = String(item.title ?? '').trim();
            existing.vipLevel = vipLevel;
            existing.status = status;
            if (providedCustom) {
              existing.customFields = { ...(existing.customFields ?? {}), ...providedCustom };
            }
            if (status !== 'CONFIRMED') {
              store.assignments = store.assignments.filter((a) => a.personId !== existing.personId);
            }
            updatedCount += 1;
            resultPeople.push(cloneJson(existing));
          } else {
            const person = {
              personId: `p-local-${store.seq++}`,
              externalId: ext,
              name: String(item.name).trim(),
              department: String(item.department ?? '').trim(),
              title: String(item.title ?? '').trim(),
              vipLevel,
              status,
              customFields: providedCustom ? cloneJson(providedCustom) : {},
            };
            store.people.push(person);
            createdCount += 1;
            resultPeople.push(cloneJson(person));
          }
        }
        if (createdCount + updatedCount > 0) store.planRevision += 1;
        saveStore(rootStore);
        return jsonResponse({ commandId, createdCount, updatedCount, skippedCount, people: resultPeople });
      }
      const personMatch = path.match(/^\/api\/v2\/events\/[^/]+\/people\/([^/]+)$/);
      if (personMatch && method === 'PATCH') {
        const personId = decodeURIComponent(personMatch[1]);
        const target = store.people.find((p) => p.personId === personId);
        if (!target) return jsonResponse({ code: 'PERSON_NOT_FOUND', message: '活动内没有此人员' }, 404);
        const ext = String(body.externalId ?? '').trim();
        const name = String(body.name ?? '').trim();
        if (!ext || !name) return jsonResponse({ code: 'INVALID_PERSON', message: '工号和姓名不能为空' }, 422);
        if (store.people.some((p) => p.personId !== personId && p.externalId.toLowerCase() === ext.toLowerCase())) {
          return jsonResponse({ code: 'DUPLICATE_EXTERNAL_ID', message: `该人员编号已存在：${ext}` }, 409);
        }
        const statusRaw = String(body.status ?? 'CONFIRMED').trim().toUpperCase();
        const status = statusRaw === 'ABSENT' || statusRaw === 'CANCELLED' ? statusRaw : 'CONFIRMED';
        let removedAssignmentCount = 0;
        if (status !== 'CONFIRMED') {
          const lockedSeatIds = new Set(store.seatStates.filter((s) => s.locked).map((s) => s.seatId));
          if (store.assignments.some((a) => a.personId === personId && (a.locked || lockedSeatIds.has(a.seatId)))) {
            return jsonResponse({ code: 'PERSON_LOCKED_IN_PLAN', message: '该人员处于锁定席位，请先解锁后再标记为缺席或取消' }, 422);
          }
          const beforeLen = store.assignments.length;
          store.assignments = store.assignments.filter((a) => a.personId !== personId);
          removedAssignmentCount = beforeLen - store.assignments.length;
        }
        target.externalId = ext;
        target.name = name;
        target.department = String(body.department ?? '').trim();
        target.title = String(body.title ?? '').trim();
        const vipRaw = String(body.vipLevel ?? 'STANDARD').trim().toUpperCase();
        target.vipLevel = vipRaw === 'NONE' || vipRaw === 'VIP' ? vipRaw : 'STANDARD';
        target.status = status;
        if (body.customFields && typeof body.customFields === 'object') {
          target.customFields = cloneJson(body.customFields);
        }
        store.planRevision += 1;
        saveStore(rootStore);
        return jsonResponse({
          commandId: String(body.commandId ?? `upd-${Date.now()}-${store.seq++}`),
          person: cloneJson(target),
          removedAssignmentCount,
        });
      }
      if (personMatch && method === 'DELETE') {
        const personId = decodeURIComponent(personMatch[1]);
        const idx = store.people.findIndex((p) => p.personId === personId);
        if (idx < 0) return jsonResponse({ code: 'PERSON_NOT_FOUND', message: '活动内没有此人员' }, 404);
        const lockedSeatIds = new Set(store.seatStates.filter((s) => s.locked).map((s) => s.seatId));
        if (store.assignments.some((a) => a.personId === personId && (a.locked || lockedSeatIds.has(a.seatId)))) {
          return jsonResponse({ code: 'PERSON_LOCKED_IN_PLAN', message: '该人员处于锁定席位，请先解锁后再删除' }, 422);
        }
        const refRule = ((store.ruleSet?.rules ?? []) as any[]).find(
          (r) => r?.params?.personId === personId || r?.selector?.personId === personId,
        );
        if (refRule) {
          return jsonResponse({
            code: 'PERSON_REFERENCED_IN_RULES',
            message: `该人员已被排座规则「${refRule.name ?? refRule.id}」引用，请先修改或移除相关规则后再删除`,
          }, 422);
        }
        const beforeLen = store.assignments.length;
        store.assignments = store.assignments.filter((a) => a.personId !== personId);
        const removedAssignmentCount = beforeLen - store.assignments.length;
        store.people.splice(idx, 1);
        store.planRevision += 1;
        saveStore(rootStore);
        return jsonResponse({ deleted: true, personId, removedAssignmentCount });
      }
      if (/^\/api\/v2\/events\/[^/]+\/people$/.test(path)) {
        const commandId = String(body.commandId ?? `addp-${Date.now()}-${store.seq++}`);
        const ext = String(body.externalId ?? '').trim();
        if (!String(body.name ?? '').trim()) {
          return jsonResponse({ code: 'INVALID_PERSON', message: '姓名不能为空' }, 400);
        }
        if (ext && store.people.some((p) => p.externalId.toLowerCase() === ext.toLowerCase())) {
          return jsonResponse({ code: 'DUPLICATE_EXTERNAL_ID', message: `编号 ${ext} 已存在` }, 409);
        }
        const person = {
          personId: `p-local-${store.seq++}`,
          externalId: ext || `TEMP-${store.seq}`,
          name: String(body.name).trim(),
          department: String(body.department ?? '').trim(),
          title: String(body.title ?? '').trim(),
          vipLevel: String(body.vipLevel ?? 'STANDARD'),
          status: String(body.status ?? 'CONFIRMED'),
          customFields: body.customFields && typeof body.customFields === 'object' ? body.customFields : {},
        };
        store.people.push(person);
        saveStore(rootStore);
        return jsonResponse({ commandId, person });
      }
      if (/^\/api\/v2\/events\/[^/]+\/plans$/.test(path)) {
        const commandId = String(body.commandId ?? `mkplan-${Date.now()}-${store.seq++}`);
        store.planId = String(body.planId ?? `plan-local-${store.seq++}`);
        store.planName = String(body.name ?? '新建演示方案').trim() || '新建演示方案';
        const carryOver = parsed.searchParams.get('carryOverAssignments') === 'true';
        if (!carryOver) {
          store.assignments = [];
        }
        store.planRevision += 1;
        const receipt = { commandId, state: planStateView(store) };
        store.commandReceipts[commandId] = cloneJson(receipt);
        saveStore(rootStore);
        return jsonResponse(receipt);
      }
      if (/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+\/rules\/validate$/.test(path)) {
        return jsonResponse({ issues: [] });
      }
      if (/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+\/rules$/.test(path)) {
        store.ruleSet = cloneJson(body.ruleSet ?? store.ruleSet);
        store.ruleRevision += 1;
        saveStore(rootStore);
        return jsonResponse({
          eventId: store.eventId || DEMO_EVENT_ID,
          planId: store.planId,
          ruleRevision: store.ruleRevision,
          ruleSet: store.ruleSet,
          updatedBy: '本地演示用户',
          updatedAt: new Date().toISOString(),
        });
      }
      if (/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+\/commands$/.test(path)) {
        return applyPlanCommand(store, rootStore, body);
      }
      const activateMatch = path.match(/^\/api\/v2\/events\/[^/]+\/releases\/([^/]+)\/activate$/);
      if (activateMatch && method === 'POST') {
        const targetId = decodeURIComponent(activateMatch[1]);
        const found = store.releases.find((r) => r.summary.releaseId === targetId);
        if (!found) {
          return jsonResponse({ code: 'RELEASE_NOT_FOUND', message: '活动内没有此发布版本' }, 404);
        }
        store.activeReleaseId = targetId;
        saveStore(rootStore);
        return jsonResponse({
          activeReleaseId: store.activeReleaseId,
          items: store.releases.map((r) => r.summary),
        });
      }
      if (/^\/api\/v2\/events\/[^/]+\/releases$/.test(path)) {
        return applyPublishRelease(store, rootStore, body);
      }
      return jsonResponse({ code: 'STATIC_DEMO_UNSUPPORTED', message: '本地演示模式暂未模拟该写入接口。' }, 400);
    }

    if (path === '/api/v2/events') {
      const extras = Object.values(rootStore.extraEvents ?? {}).map((b) => ({
        eventId: b.eventId!,
        name: b.eventName || b.document.room.name,
        canEdit: true,
      }));
      const legacyExtras = Object.values(rootStore.blankEvents ?? {})
        .filter((b) => !rootStore.extraEvents?.[b.eventId])
        .map((b) => ({ eventId: b.eventId, name: b.name, canEdit: true }));
      return jsonResponse([DEMO_EVENT, ...extras, ...legacyExtras]);
    }
    if (path === '/api/v2/first-event') return jsonResponse({ allowed: true });
    if (/^\/api\/v2\/events\/[^/]+\/showcase-cases$/.test(path)) {
      return jsonResponse(DEMO_SHOWCASE_CASES);
    }
    if (/^\/api\/v2\/events\/[^/]+\/scene-drafts$/.test(path)) {
      return jsonResponse([{ draftId: store.draftId || DEMO_DRAFT_ID, revision: store.draftRevision, roomName: store.document.room.name }]);
    }
    if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/review-versions$/.test(path)) {
      return jsonResponse({ items: [...(store.reviews ?? [])].reverse().map((r) => r.summary), nextBeforeVersion: null });
    }
    const revMatch = path.match(/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/review-versions\/([^/]+)$/);
    if (revMatch) {
      const rid = decodeURIComponent(revMatch[1]);
      const found = (store.reviews ?? []).find((r) => r.summary?.reviewId === rid);
      if (!found) return jsonResponse({ code: 'REVIEW_NOT_FOUND', message: '未找到评审快照' }, 404);
      return jsonResponse({ currentRevision: store.draftRevision, version: found });
    }
    if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/template-instances$/.test(path)) {
      return jsonResponse([]);
    }
    if (/^\/api\/v2\/events\/[^/]+\/venue-templates$/.test(path)) {
      return jsonResponse(store.venueTemplates ?? []);
    }
    const solverMatch = path.match(/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+\/solver-tasks\/([^/]+)$/);
    if (solverMatch) {
      const tid = decodeURIComponent(solverMatch[1]);
      const found = store.solverTasks?.[tid];
      if (!found) return jsonResponse({ code: 'SOLVER_TASK_NOT_FOUND', message: '未找到求解任务' }, 404);
      return jsonResponse(found);
    }
    if (/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+\/rule-presets$/.test(path) || path.endsWith('/rule-presets')) {
      return jsonResponse(store.rulePresets ?? []);
    }
    if (path.endsWith('/event-templates')) {
      return jsonResponse(store.eventTemplates ?? []);
    }
    if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+\/space-reports\/latest$/.test(path)) {
      return jsonResponse({ currentRevision: store.draftRevision, report: store.lastSpaceReport });
    }
    if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+$/.test(path)) {
      return jsonResponse(draftStateView(store));
    }
    if (/^\/api\/v2\/events\/[^/]+\/(presets|object-presets)$/.test(path)) return jsonResponse(DEMO_PRESETS);
    if (/^\/api\/v2\/events\/[^/]+\/people$/.test(path)) {
      const q = (parsed.searchParams.get('q') ?? '').trim().toLowerCase();
      const items = q
        ? store.people.filter((p) => p.name.toLowerCase().includes(q) || p.department.toLowerCase().includes(q))
        : store.people;
      return jsonResponse({ totalCount: items.length, items });
    }
    const cmdMatch = path.match(/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+\/commands\/([^/]+)$/);
    if (cmdMatch) {
      const cid = decodeURIComponent(cmdMatch[1]);
      const found = store.commandReceipts[cid];
      if (found) return jsonResponse(found);
      return jsonResponse({ code: 'COMMAND_NOT_FOUND', message: '未找到该命令回执' }, 404);
    }
    if (/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+\/rules$/.test(path)) {
      return jsonResponse({
        eventId: store.eventId || DEMO_EVENT_ID,
        planId: store.planId,
        ruleRevision: store.ruleRevision,
        ruleSet: store.ruleSet,
        updatedBy: '本地演示用户',
        updatedAt: new Date().toISOString(),
      });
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
    if (path.endsWith('/event-templates') || path.endsWith('/templates') || path.endsWith('/rule-presets') || path.endsWith('/showcase-cases') || path.endsWith('/spatial-reports')) {
      return jsonResponse([]);
    }
    return jsonResponse({ items: [] });
  };
}

/**
 * 通过 `registerApiTransport` 注入本地数据适配器并挂载可折叠演示工具条
 * （仅在 `VITE_DATA_SOURCE=mock` 下调用；不再全局覆盖 `window.fetch`）。
 */
export function installStaticShowcaseFetchMock(appKind: 'admin' | 'h5') {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  registerApiTransport(
    createStaticShowcaseTransport({
      storage: window.sessionStorage,
      baseOrigin: window.location.origin,
      fallback: (input, init) => globalThis.fetch(input, init),
    }),
    'mock',
  );

  /*
   * 挂载可折叠的本地交互演示角标、重置按钮及双端互跳链接。
   * 默认折叠为极小胶囊，避开 PC 底栏/人员列表/规则卡片以及 H5 底部状态栏/撤销/SeatSheet，
   * 点击后展开完整重置与切换操作。
   */
  const mountBadge = () => {
    if (document.getElementById('ssp-static-demo-badge')) return;
    const base = import.meta.env.BASE_URL || '/';
    const switchHref = appKind === 'admin' ? `${base}h5/` : base.replace(/h5\/?$/, '');
    const switchLabel = appKind === 'admin' ? 'H5 查座' : '管理端';
    const bar = document.createElement('div');
    bar.id = 'ssp-static-demo-badge';
    const posStyle =
      appKind === 'h5'
        ? 'position:fixed;left:8px;bottom:calc(34px + env(safe-area-inset-bottom, 0px));z-index:10;'
        : 'position:fixed;right:8px;bottom:0;z-index:1200;';
    bar.setAttribute(
      'style',
      `${posStyle}display:flex;align-items:center;gap:6px;padding:1px 6px;border-radius:999px;background:rgba(15,23,42,.82);color:#f8fafc;font:500 11px/1.2 system-ui,-apple-system,sans-serif;box-shadow:0 2px 8px rgba(15,23,42,.18);backdrop-filter:blur(4px);`,
    );
    let expanded = false;
    const render = () => {
      if (!expanded) {
        bar.innerHTML = `<button id="ssp-demo-toggle" type="button" aria-expanded="false" aria-label="展开演示工具条" style="display:flex;align-items:center;gap:5px;background:none;border:none;color:#f8fafc;font:inherit;min-height:24px;padding:0 4px;cursor:pointer;"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:#34d399;"></span><span>演示</span></button>`;
      } else {
        bar.innerHTML = `<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:#34d399;margin-left:4px;"></span><span>会话演示</span><button id="ssp-demo-reset" type="button" style="background:none;border:none;border-left:1px solid rgba(148,163,184,.4);min-height:26px;padding:0 6px;color:#fca5a5;font:inherit;cursor:pointer;">重置</button><a href="${switchHref}" style="display:inline-flex;align-items:center;min-height:26px;color:#7dd3fc;text-decoration:none;border-left:1px solid rgba(148,163,184,.4);padding:0 6px;">${switchLabel}</a><button id="ssp-demo-toggle" type="button" aria-expanded="true" aria-label="收起演示工具条" style="background:none;border:none;border-left:1px solid rgba(148,163,184,.4);min-height:26px;padding:0 6px;color:#cbd5e1;font:inherit;cursor:pointer;">×</button>`;
      }
      bar.querySelector('#ssp-demo-toggle')?.addEventListener('click', () => {
        expanded = !expanded;
        render();
      });
      bar.querySelector('#ssp-demo-reset')?.addEventListener('click', () => {
        try {
          window.sessionStorage.removeItem(STORAGE_KEY);
        } catch {
          // 忽略清理异常
        }
        window.location.reload();
      });
    };
    render();
    document.body.appendChild(bar);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountBadge, { once: true });
  } else {
    mountBadge();
  }
}

export { DEMO_EVENT_ID, DEMO_DRAFT_ID };
