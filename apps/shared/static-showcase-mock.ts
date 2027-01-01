/**
 * GitHub Pages 静态展示模式专用内存 Mock 适配器。
 * 仅在构建参数 VITE_DATA_SOURCE=mock 时加载并拦截 /api/v2/* 请求，
 * 使管理端（admin-web）与移动端查座（h5-web）无需 Java/MySQL 后端即可完整交互展示。
 * 普通构建（未设置 VITE_DATA_SOURCE=mock）不会引入或激活本模块。
 */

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

let installed = false;

/**
 * 安装静态演示 Fetch 拦截器与角标切换条（仅在 VITE_DATA_SOURCE=mock 下调用）。
 */
export function installStaticShowcaseFetchMock(appKind: 'admin' | 'h5') {
  if (installed || typeof window === 'undefined') return;
  installed = true;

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

    if (method !== 'GET') {
      return jsonResponse(
        {
          code: 'STATIC_DEMO_READ_ONLY',
          message: '当前为 GitHub Pages 静态演示模式（无真实后端），写入操作仅在连接 Java/MySQL 服务时开放。',
        },
        403,
      );
    }

    if (path === '/api/v2/events') return jsonResponse([DEMO_EVENT]);
    if (path === '/api/v2/first-event') return jsonResponse({ allowed: false });
    if (/^\/api\/v2\/events\/[^/]+\/scene-drafts$/.test(path)) {
      return jsonResponse([{ draftId: DEMO_DRAFT_ID, revision: DEMO_DRAFT_STATE.revision, roomName: DEMO_DOCUMENT.room.name }]);
    }
    if (/^\/api\/v2\/events\/[^/]+\/scene-drafts\/[^/]+$/.test(path)) {
      return jsonResponse(DEMO_DRAFT_STATE);
    }
    if (/^\/api\/v2\/events\/[^/]+\/(presets|object-presets)$/.test(path)) return jsonResponse(DEMO_PRESETS);
    if (/^\/api\/v2\/events\/[^/]+\/people$/.test(path)) {
      const q = (parsed.searchParams.get('q') ?? '').trim().toLowerCase();
      const items = q
        ? DEMO_PEOPLE.filter((p) => p.name.toLowerCase().includes(q) || p.department.toLowerCase().includes(q))
        : DEMO_PEOPLE;
      return jsonResponse({ totalCount: items.length, items });
    }
    if (/^\/api\/v2\/events\/[^/]+\/plans$/.test(path)) return jsonResponse([DEMO_PLAN_SUMMARY]);
    if (/^\/api\/v2\/events\/[^/]+\/plans\/[^/]+$/.test(path)) {
      return jsonResponse({
        ...DEMO_PLAN_SUMMARY,
        activeReleaseId: DEMO_RELEASE_ID,
        document: DEMO_DOCUMENT,
        people: DEMO_PEOPLE,
        assignments: DEMO_ASSIGNMENTS,
        seatStates: DEMO_SEAT_STATES,
      });
    }
    if (/^\/api\/v2\/events\/[^/]+\/releases$/.test(path)) {
      return jsonResponse({ activeReleaseId: DEMO_RELEASE_ID, items: [DEMO_RELEASE_SUMMARY] });
    }
    if (/^\/api\/v2\/events\/[^/]+\/releases\/(active|[^/]+)$/.test(path)) {
      return jsonResponse({
        summary: DEMO_RELEASE_SUMMARY,
        document: DEMO_DOCUMENT,
        people: DEMO_PEOPLE,
        assignments: DEMO_ASSIGNMENTS,
        seatStates: DEMO_SEAT_STATES,
      });
    }
    if (/^\/api\/v2\/events\/[^/]+\/staff-seat-lookup$/.test(path)) {
      return jsonResponse(handleLookup(parsed.searchParams.get('q') ?? ''));
    }
    if (path.endsWith('/history')) return jsonResponse({ items: [], nextCursor: null });
    if (path.endsWith('/templates') || path.endsWith('/rule-presets') || path.endsWith('/showcase-cases') || path.endsWith('/spatial-reports')) {
      return jsonResponse([]);
    }
    return jsonResponse({ items: [] });
  };

  /* 挂载醒目的演示模式角标及管理端/H5 互跳链接，遵守“演示与真实服务明确区分”约束。 */
  const mountBadge = () => {
    if (document.getElementById('ssp-static-demo-badge')) return;
    const base = import.meta.env.BASE_URL || '/';
    const switchHref = appKind === 'admin' ? `${base}h5/` : base.replace(/h5\/?$/, '');
    const switchLabel = appKind === 'admin' ? '打开 H5 查座演示' : '返回管理端演示';
    const bar = document.createElement('div');
    bar.id = 'ssp-static-demo-badge';
    bar.setAttribute(
      'style',
      'position:fixed;left:12px;bottom:12px;z-index:9999;display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:999px;background:rgba(15,23,42,.88);color:#f8fafc;font:500 12px/1.2 system-ui,-apple-system,sans-serif;box-shadow:0 4px 12px rgba(15,23,42,.2);backdrop-filter:blur(4px);',
    );
    bar.innerHTML = `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#38bdf8;"></span><span>静态演示 · 无需后端</span><a href="${switchHref}" style="color:#7dd3fc;text-decoration:none;border-left:1px solid rgba(148,163,184,.4);padding-left:8px;">${switchLabel}</a>`;
    document.body.appendChild(bar);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountBadge, { once: true });
  } else {
    mountBadge();
  }
}

export { DEMO_EVENT_ID, DEMO_DRAFT_ID };
