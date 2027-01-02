/**
 * 静态演示模式纯函数辅助模块（零 DOM、零网络依赖，可直接单测）。
 * 提供参数化桌型预览、会场布局方案生成、内置演示案例文档以及轻量排座求解，
 * 确保用户在无后端部署的静态站点中也能完整体验「创建 → 搭场 → 排座 → 发布 → 查座」。
 */

export type MockSlot = { slot: string; code: string; x: number; z: number };

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * 根据桌型与参数计算局部席位槽位（相对桌心，单位米）。
 */
export function buildTableSlots(
  kind: string,
  input: {
    width?: number;
    depth?: number;
    seatsA?: number;
    seatsB?: number;
    numberPrefix?: string;
    numberStart?: number;
  },
): { width: number; depth: number; slots: MockSlot[] } {
  const width = Number.isFinite(input.width) && (input.width ?? 0) > 0 ? Number(input.width) : kind === 'ROUND_TABLE' ? 1.8 : 4;
  const depth =
    kind === 'ROUND_TABLE'
      ? width
      : Number.isFinite(input.depth) && (input.depth ?? 0) > 0
        ? Number(input.depth)
        : 1.2;
  const seatsA = Math.max(1, Math.min(24, Math.floor(Number(input.seatsA ?? (kind === 'ROUND_TABLE' ? 10 : 4)))));
  const seatsB = Math.max(0, Math.min(12, Math.floor(Number(input.seatsB ?? (kind === 'ROUND_TABLE' || kind === 'VIP_SOFA' ? 0 : 4)))));
  const prefix = String(input.numberPrefix ?? '').trim();
  const start = Math.max(1, Math.floor(Number(input.numberStart ?? 1)));
  const slots: MockSlot[] = [];

  const push = (slot: string, x: number, z: number) => {
    const idx = start + slots.length;
    slots.push({
      slot,
      code: `${prefix}${idx < 10 ? `0${idx}` : idx}`,
      x: round3(x),
      z: round3(z),
    });
  };

  if (kind === 'ROUND_TABLE') {
    const r = width / 2 + 0.3;
    for (let i = 0; i < seatsA; i++) {
      const a = (i / seatsA) * Math.PI * 2 - Math.PI / 2;
      push(`ring-${i + 1}`, Math.cos(a) * r, Math.sin(a) * r);
    }
  } else if (kind === 'VIP_SOFA') {
    const gap = Math.min(0.85, Math.max(0.45, (width - 0.4) / seatsA));
    for (let i = 0; i < seatsA; i++) {
      push(`A-${i + 1}`, (i - (seatsA - 1) / 2) * gap, 0);
    }
  } else {
    for (let i = 0; i < seatsA; i++) {
      push(`A-${i + 1}`, -width / 2 + (width * (i + 0.5)) / seatsA, -(depth / 2 + 0.3));
    }
    for (let i = 0; i < seatsB; i++) {
      push(`B-${i + 1}`, -width / 2 + (width * (i + 0.5)) / seatsB, depth / 2 + 0.3);
    }
  }

  return { width: round3(width), depth: round3(depth), slots };
}

function makeRoundAnchors(prefix: string, seatPrefix: string, count: number, radius: number) {
  return Array.from({ length: count }, (_, idx) => {
    const angle = (idx / count) * Math.PI * 2 - Math.PI / 2;
    return {
      seatId: `${prefix}-s-${idx + 1}`,
      anchorId: `${prefix}-a-${idx + 1}`,
      slot: `S${idx + 1}`,
      code: `${seatPrefix}${idx + 1}`,
      x: round3(Math.cos(angle) * radius),
      z: round3(Math.sin(angle) * radius),
      locked: false,
    };
  });
}

function makeRectAnchors(prefix: string, rows: number, cols: number, colGap: number, rowGap: number) {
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
      anchors.push({
        seatId: `${prefix}-s-${r + 1}-${c + 1}`,
        anchorId: `${prefix}-a-${r + 1}-${c + 1}`,
        slot: `R${r + 1}C${c + 1}`,
        code: `${r + 1}-${c + 1}`,
        x: round3((c - (cols - 1) / 2) * colGap),
        z: round3((r - (rows - 1) / 2) * rowGap),
        locked: false,
      });
    }
  }
  return anchors;
}

export const DEMO_SHOWCASE_CASES = [
  {
    caseKey: 'summit-standard',
    eventId: 'showcase-summit-2027',
    title: '峰会标准主厅（混合排布）',
    scaleBadge: '48 席',
    seatCount: 48,
    width: 30,
    depth: 20,
    height: 6,
    description: '包含凹多边形贵宾区、主舞台、大屏、2 排剧院席与 4 张宴会圆桌，适合体验完整搭建与分座流程。',
  },
  {
    caseKey: 'banquet-gala',
    eventId: 'showcase-summit-2027',
    title: '颁奖晚宴圆桌厅',
    scaleBadge: '60 席',
    seatCount: 60,
    width: 28,
    depth: 22,
    height: 6,
    description: '双侧对称 6 张 10 座宴会圆桌、中央主通道与主舞台，适合体验圆桌礼宾排座与部门聚拢。',
  },
  {
    caseKey: 'board-vip',
    eventId: 'showcase-summit-2027',
    title: '高管闭门评审厅',
    scaleBadge: '16 席',
    seatCount: 16,
    width: 16,
    depth: 12,
    height: 4.5,
    description: '紧凑会议厅含 2 张长桌、主大屏与讲台，适合快速演示精细调整与小范围排座。',
  },
] as const;

export function buildShowcaseDocument(caseKey: string, roomName?: string) {
  const safeName = roomName?.trim();
  if (caseKey === 'banquet-gala') {
    const entities = [];
    entities.push({
      entityId: 'gala-stage',
      templateVersionId: 'tpl-stage-1',
      kind: 'STAGE',
      name: '颁奖主舞台',
      x: 14,
      z: 2.5,
      rotationY: 0,
      width: 12,
      depth: 3,
      height: 0.6,
      assetVersionId: null,
      locked: true,
      anchors: [],
    });
    const positions = [
      [7, 9, 'A1', 'T1-'],
      [21, 9, 'A2', 'T2-'],
      [7, 14, 'B1', 'T3-'],
      [21, 14, 'B2', 'T4-'],
      [7, 18.5, 'C1', 'T5-'],
      [21, 18.5, 'C2', 'T6-'],
    ] as const;
    positions.forEach(([x, z, label, prefix], idx) => {
      entities.push({
        entityId: `gala-t-${idx + 1}`,
        templateVersionId: 'tpl-round-10',
        kind: 'ROUND_TABLE',
        name: `${label} 主桌`,
        x,
        z,
        rotationY: 0,
        width: 2,
        depth: 2,
        height: 0.75,
        assetVersionId: null,
        locked: false,
        anchors: makeRoundAnchors(`gala-t-${idx + 1}`, prefix, 10, 1.3),
      });
    });
    return {
      schemaVersion: 2 as const,
      sceneId: 'scene-gala-2027',
      coordinateSystem: 'Y_UP_METERS' as const,
      origin: 'NORTHWEST_FLOOR' as const,
      room: {
        roomId: 'room-gala',
        name: safeName || '颁奖晚宴圆桌厅',
        width: 28,
        depth: 22,
        height: 6,
        source: { kind: 'SYNTHETIC' as const, detail: '内置演示案例（无真实后端）' },
      },
      features: [
        {
          featureId: 'gala-ent',
          kind: 'ENTRANCE',
          name: '主入口',
          x: 14,
          z: 21.5,
          width: 4,
          depth: 0.8,
          source: { kind: 'SYNTHETIC' as const, detail: '演示入口' },
          channelThreshold: null,
        },
        {
          featureId: 'gala-ch',
          kind: 'CHANNEL',
          name: '中央礼宾通道',
          x: 14,
          z: 13.5,
          width: 2.6,
          depth: 14,
          source: { kind: 'SYNTHETIC' as const, detail: '演示通道' },
          channelThreshold: { minimumWidth: 1.8, sourceDetail: '演示阈值' },
        },
      ],
      entities,
    };
  }

  if (caseKey === 'board-vip') {
    return {
      schemaVersion: 2 as const,
      sceneId: 'scene-board-2027',
      coordinateSystem: 'Y_UP_METERS' as const,
      origin: 'NORTHWEST_FLOOR' as const,
      room: {
        roomId: 'room-board',
        name: safeName || '高管闭门评审厅',
        width: 16,
        depth: 12,
        height: 4.5,
        source: { kind: 'SYNTHETIC' as const, detail: '内置演示案例（无真实后端）' },
      },
      features: [
        {
          featureId: 'board-ent',
          kind: 'ENTRANCE',
          name: '门厅入口',
          x: 8,
          z: 11.6,
          width: 2.4,
          depth: 0.6,
          source: { kind: 'SYNTHETIC' as const, detail: '演示入口' },
          channelThreshold: null,
        },
      ],
      entities: [
        {
          entityId: 'board-screen',
          templateVersionId: 'tpl-screen-1',
          kind: 'SCREEN',
          name: '会议大屏',
          x: 8,
          z: 1.2,
          rotationY: 0,
          width: 5,
          depth: 0.3,
          height: 2.4,
          assetVersionId: null,
          locked: true,
          anchors: [],
        },
        {
          entityId: 'board-t-1',
          templateVersionId: 'tpl-long-8',
          kind: 'LONG_TABLE',
          name: '主评审长桌',
          x: 8,
          z: 5.5,
          rotationY: 0,
          width: 4.8,
          depth: 1.4,
          height: 0.75,
          assetVersionId: null,
          locked: false,
          anchors: buildTableSlots('LONG_TABLE', { width: 4.8, depth: 1.4, seatsA: 4, seatsB: 4, numberPrefix: 'B1-' }).slots.map((s, i) => ({
            ...s,
            seatId: `board-t1-s-${i + 1}`,
            anchorId: `board-t1-a-${i + 1}`,
            locked: false,
          })),
        },
        {
          entityId: 'board-t-2',
          templateVersionId: 'tpl-long-8',
          kind: 'LONG_TABLE',
          name: '列席长桌',
          x: 8,
          z: 9,
          rotationY: 0,
          width: 4.8,
          depth: 1.2,
          height: 0.75,
          assetVersionId: null,
          locked: false,
          anchors: buildTableSlots('LONG_TABLE', { width: 4.8, depth: 1.2, seatsA: 4, seatsB: 4, numberPrefix: 'B2-' }).slots.map((s, i) => ({
            ...s,
            seatId: `board-t2-s-${i + 1}`,
            anchorId: `board-t2-a-${i + 1}`,
            locked: false,
          })),
        },
      ],
    };
  }

  return null;
}

/**
 * 为静态演示模式的 `meeting-options` 生成 COMPACT / BALANCED / SPACIOUS 三档真实可落盘提案。
 */
export function buildMeetingProposals(
  doc: { room: { width: number; depth: number; height: number }; features?: any[]; entities?: any[] },
  layout: Record<string, any>,
  baseRevision: number,
) {
  const kind = String(layout.kind ?? 'THEATER').toUpperCase();
  const targetAttendance = Math.max(2, Math.min(400, Math.floor(Number(layout.targetAttendance ?? 40))));
  const includeStage = Boolean(layout.includeStage) && kind !== 'BOARDROOM' && kind !== 'U_SHAPE';
  const unitSeatCount = Math.max(
    4,
    Math.min(12, Math.floor(Number(layout.unitSeatCount ?? (kind === 'BANQUET' ? 10 : 8)))),
  );
  const targetFeatureId = layout.targetFeatureId ? String(layout.targetFeatureId) : null;
  const targetFeature = targetFeatureId
    ? ((doc.features ?? []) as any[]).find((f) => f.featureId === targetFeatureId)
    : null;

  const regionMinX = targetFeature ? Math.max(0.8, targetFeature.x - targetFeature.width / 2 + 0.5) : 1.5;
  const regionMaxX = targetFeature
    ? Math.min(doc.room.width - 0.8, targetFeature.x + targetFeature.width / 2 - 0.5)
    : Math.max(6, doc.room.width - 1.5);
  const regionMinZ = targetFeature ? Math.max(1.2, targetFeature.z - targetFeature.depth / 2 + 0.5) : includeStage ? 4.8 : 2;
  const regionMaxZ = targetFeature
    ? Math.min(doc.room.depth - 0.8, targetFeature.z + targetFeature.depth / 2 - 0.5)
    : Math.max(6, doc.room.depth - 1.5);
  const regionW = Math.max(4, regionMaxX - regionMinX);
  const regionD = Math.max(3, regionMaxZ - regionMinZ);
  const centerX = (regionMinX + regionMaxX) / 2;

  const reusedEquipmentIds: string[] = [];
  if (includeStage && targetFeature) {
    for (const e of (doc.entities ?? []) as any[]) {
      if (e.kind === 'STAGE' || e.kind === 'SCREEN') reusedEquipmentIds.push(e.entityId);
    }
  }

  const densities: { key: 'COMPACT' | 'BALANCED' | 'SPACIOUS'; factor: number }[] = [
    { key: 'COMPACT', factor: 0.85 },
    { key: 'BALANCED', factor: 1.0 },
    { key: 'SPACIOUS', factor: 1.2 },
  ];

  const proposals = densities.map(({ key, factor }) => {
    const objects: Record<string, any>[] = [];
    let keySeq = 1;
    let tableCount = 0;
    let equipmentCount = 0;
    let seatCount = 0;

    if (includeStage && reusedEquipmentIds.length === 0) {
      const stageW = round3(Math.min(12, Math.max(4, regionW * 0.5)));
      objects.push({
        key: `m-stage-${keySeq++}`,
        name: '主舞台',
        kind: 'STAGE',
        x: round3(centerX),
        z: round3(Math.max(1.8, regionMinZ - 2.2)),
        rotationY: 0,
        width: stageW,
        depth: 2.6,
        height: 0.6,
        templateVersionId: 'tpl-stage-1',
        slots: [],
      });
      equipmentCount += 1;
    }

    if (kind === 'BANQUET' || kind === 'CRESCENT') {
      const tableDiameter = unitSeatCount >= 10 ? 2.0 : 1.8;
      const spacingX = round3(Math.max(tableDiameter + 1.8, 3.8 * factor));
      const spacingZ = round3(Math.max(tableDiameter + 1.8, 3.6 * factor));
      const perRow = Math.max(1, Math.min(6, Math.floor(regionW / spacingX)));
      const tablesNeeded = Math.max(1, Math.ceil(targetAttendance / unitSeatCount));
      for (let i = 0; i < tablesNeeded; i++) {
        const r = Math.floor(i / perRow);
        const c = i % perRow;
        const rowOffset = kind === 'CRESCENT' && r % 2 === 1 ? spacingX * 0.35 : 0;
        const x = round3(centerX + (c - (Math.min(perRow, tablesNeeded - r * perRow) - 1) / 2) * spacingX + rowOffset);
        const z = round3(Math.min(regionMaxZ - tableDiameter / 2, regionMinZ + tableDiameter / 2 + 0.8 + r * spacingZ));
        const { slots } = buildTableSlots('ROUND_TABLE', {
          width: tableDiameter,
          seatsA: unitSeatCount,
          numberPrefix: `T${i + 1}-`,
        });
        objects.push({
          key: `m-table-${keySeq++}`,
          name: `圆桌 T${i + 1}`,
          kind: 'ROUND_TABLE',
          x: Math.max(regionMinX + tableDiameter / 2, Math.min(regionMaxX - tableDiameter / 2, x)),
          z,
          rotationY: 0,
          width: tableDiameter,
          depth: tableDiameter,
          height: 0.75,
          templateVersionId: 'tpl-round-10',
          slots,
        });
        tableCount += 1;
        seatCount += slots.length;
      }
    } else if (kind === 'BOARDROOM') {
      const w = round3(Math.min(Math.max(3.2, targetAttendance * 0.45), Math.max(4, regionW * 0.8)));
      const seatsA = Math.ceil(targetAttendance / 2);
      const seatsB = targetAttendance - seatsA;
      const { slots } = buildTableSlots('LONG_TABLE', { width: w, depth: 1.4, seatsA, seatsB, numberPrefix: 'B-' });
      objects.push({
        key: `m-board-${keySeq++}`,
        name: '董事会主长桌',
        kind: 'LONG_TABLE',
        x: round3(centerX),
        z: round3((regionMinZ + regionMaxZ) / 2),
        rotationY: 0,
        width: w,
        depth: 1.4,
        height: 0.75,
        templateVersionId: 'tpl-long-8',
        slots,
      });
      tableCount += 1;
      seatCount += slots.length;
    } else if (kind === 'CLASSROOM' || kind === 'WORKSHOP' || kind === 'FISHBONE') {
      const unitKind = kind === 'WORKSHOP' ? (layout.workshopTableKind === 'CLASSROOM' ? 'CLASSROOM' : 'LONG_TABLE') : 'CLASSROOM';
      const seatsPerTable = kind === 'WORKSHOP' ? unitSeatCount : Math.min(6, Math.max(3, Math.ceil(targetAttendance / 4)));
      const tablesNeeded = Math.max(1, Math.ceil(targetAttendance / seatsPerTable));
      const tw = 3.2;
      const spacingX = round3(Math.max(tw + 0.8, 3.8 * factor));
      const spacingZ = round3(Math.max(2.0, 2.2 * factor));
      const perRow = Math.max(1, Math.min(5, Math.floor(regionW / spacingX)));
      for (let i = 0; i < tablesNeeded; i++) {
        const r = Math.floor(i / perRow);
        const c = i % perRow;
        const x = round3(centerX + (c - (Math.min(perRow, tablesNeeded - r * perRow) - 1) / 2) * spacingX);
        const z = round3(Math.min(regionMaxZ - 1, regionMinZ + 1 + r * spacingZ));
        const { slots } = buildTableSlots(unitKind, {
          width: tw,
          depth: 0.9,
          seatsA: Math.ceil(seatsPerTable / 2),
          seatsB: Math.floor(seatsPerTable / 2),
          numberPrefix: `C${i + 1}-`,
        });
        objects.push({
          key: `m-cls-${keySeq++}`,
          name: `${kind === 'WORKSHOP' ? '研讨桌' : '课桌'} ${i + 1}`,
          kind: unitKind,
          x: Math.max(regionMinX + tw / 2, Math.min(regionMaxX - tw / 2, x)),
          z,
          rotationY: kind === 'FISHBONE' ? (c < perRow / 2 ? 0.25 : -0.25) : 0,
          width: tw,
          depth: 0.9,
          height: 0.75,
          templateVersionId: unitKind === 'CLASSROOM' ? 'tpl-classroom-6' : 'tpl-long-8',
          slots,
        });
        tableCount += 1;
        seatCount += slots.length;
      }
    } else if (kind === 'U_SHAPE') {
      const { slots } = buildTableSlots('LONG_TABLE', { width: 4, depth: 1.2, seatsA: 4, seatsB: 4, numberPrefix: 'U-' });
      objects.push({
        key: `m-u-${keySeq++}`,
        name: 'U 型主桌',
        kind: 'U_SHAPE',
        x: round3(centerX),
        z: round3((regionMinZ + regionMaxZ) / 2),
        rotationY: 0,
        width: 4,
        depth: 1.2,
        height: 0.75,
        templateVersionId: 'tpl-u-8',
        slots,
      });
      tableCount += 1;
      seatCount += slots.length;
    } else {
      // THEATER / ARENA_ARC
      const colGap = round3(0.75 * factor);
      const rowGap = round3(1.15 * factor);
      const maxCols = Math.max(4, Math.min(18, Math.floor((regionW - 1) / colGap)));
      const rows = Math.max(1, Math.min(10, Math.ceil(targetAttendance / maxCols)));
      const cols = Math.min(maxCols, Math.ceil(targetAttendance / rows));
      const bw = round3(cols * colGap);
      const bd = round3(rows * rowGap);
      const anchors = makeRectAnchors(`m-th-${key}`, rows, cols, colGap, rowGap);
      objects.push({
        key: `m-th-${keySeq++}`,
        name: kind === 'ARENA_ARC' ? '弧形观演席块' : '剧院排座区',
        kind: 'THEATER',
        x: round3(centerX),
        z: round3(Math.min(regionMaxZ - bd / 2, regionMinZ + bd / 2 + 0.5)),
        rotationY: 0,
        width: bw,
        depth: bd,
        height: 0.9,
        templateVersionId: 'tpl-theater-12',
        slots: anchors.map((a) => ({ slot: a.slot, code: a.code, x: a.x, z: a.z })),
      });
      tableCount += 1;
      seatCount += anchors.length;
    }

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const o of objects) {
      minX = Math.min(minX, o.x - o.width / 2);
      maxX = Math.max(maxX, o.x + o.width / 2);
      minZ = Math.min(minZ, o.z - o.depth / 2);
      maxZ = Math.max(maxZ, o.z + o.depth / 2);
    }
    const risks: string[] = [];
    if (seatCount < targetAttendance) risks.push(`当前区域约可容纳 ${seatCount} 席，少于目标 ${targetAttendance} 人`);
    if (regionD < 4) risks.push('目标区域纵深较紧，建议核对通道净距');

    return {
      density: key,
      objects,
      itemCount: objects.length,
      tableCount,
      equipmentCount,
      seatCount,
      canGenerate: objects.length > 0,
      bounds: Number.isFinite(minX) ? { minX: round3(minX), maxX: round3(maxX), minZ: round3(minZ), maxZ: round3(maxZ) } : null,
      risks,
      direction: 'NORTH' as const,
      directionSource: reusedEquipmentIds.length ? ('EXISTING_EQUIPMENT' as const) : ('DEFAULT' as const),
      reusedEquipmentIds,
      targetRegionLabel: targetFeature ? String(targetFeature.name) : '整个会场',
      avoidedFeatureCount: targetFeature ? 1 : 0,
    };
  });

  return { baseRevision, proposals };
}

/**
 * 静态演示模式轻量求解器（用于 `POST .../solver-tasks`），
 * 尊重固定席、禁用席、锁定席与基础 VIP 前排偏好，不依赖后端 Java Solver。
 */
export function runDemoSolver(
  doc: { entities?: any[] },
  people: readonly any[],
  assignments: readonly any[],
  seatStates: readonly any[],
  ruleSet: { rules?: readonly any[] },
  options: { clearUnlocked?: boolean; limit?: number; planRevision: number; ruleRevision: number; taskId: string },
) {
  const started = Date.now();
  const clearUnlocked = Boolean(options.clearUnlocked);
  const limit = Math.max(1, Math.min(2000, Number(options.limit ?? 500)));
  const disabledSet = new Set(seatStates.filter((s) => s.disabled).map((s) => s.seatId));
  const lockedSet = new Set(seatStates.filter((s) => s.locked).map((s) => s.seatId));
  const occupiedSeats = new Set<string>();
  const seatedPeople = new Set<string>();

  for (const a of assignments) {
    const isLocked = a.locked || lockedSet.has(a.seatId);
    if (!clearUnlocked || isLocked) {
      occupiedSeats.add(a.seatId);
      seatedPeople.add(a.personId);
    }
  }

  const allSeats: { seatId: string; entityId: string; z: number; x: number }[] = [];
  for (const e of doc.entities ?? []) {
    for (const a of e.anchors ?? []) {
      if (disabledSet.has(a.seatId) || lockedSet.has(a.seatId) || occupiedSeats.has(a.seatId)) continue;
      allSeats.push({ seatId: a.seatId, entityId: e.entityId, z: Number(e.z ?? 0) + Number(a.z ?? 0), x: Number(e.x ?? 0) + Number(a.x ?? 0) });
    }
  }
  allSeats.sort((a, b) => a.z - b.z || a.x - b.x);

  const pairs: { personId: string; seatId: string; reason: string }[] = [];
  const unseated: { person: any; category: string; reason: string; ruleId: string | null; ruleIds: string[] }[] = [];
  const fixedRules = ((ruleSet?.rules ?? []) as any[]).filter((r) => r.enabled && r.type === 'FIXED_SEAT');
  const candidates = people.filter((p) => !seatedPeople.has(p.personId));

  // 先处理固定席
  for (const r of fixedRules) {
    const p = candidates.find((item) => item.personId === r.params?.personId);
    if (!p || seatedPeople.has(p.personId)) continue;
    const seatIdx = allSeats.findIndex((s) => s.seatId === r.params?.seatId);
    if (seatIdx >= 0 && pairs.length < limit) {
      const [seat] = allSeats.splice(seatIdx, 1);
      seatedPeople.add(p.personId);
      pairs.push({ personId: p.personId, seatId: seat.seatId, reason: `固定席：${r.name ?? '规则匹配'}` });
    }
  }

  // VIP 优先靠前，其余按列表顺序落座
  const remaining = candidates
    .filter((p) => !seatedPeople.has(p.personId))
    .sort((a, b) => {
      const av = String(a.vipLevel ?? '').includes('VIP') ? 0 : 1;
      const bv = String(b.vipLevel ?? '').includes('VIP') ? 0 : 1;
      return av - bv;
    });

  for (const p of remaining) {
    const status = String(p.status ?? 'CONFIRMED').toUpperCase();
    if (status !== 'CONFIRMED') {
      unseated.push({ person: p, category: 'ELIGIBILITY', reason: '已标记缺席/取消，不参与自动排座', ruleId: null, ruleIds: [] });
      continue;
    }
    if (pairs.length >= limit) {
      unseated.push({ person: p, category: 'BATCH_LIMIT', reason: '已达本次批量排座上限', ruleId: null, ruleIds: [] });
      continue;
    }
    const seat = allSeats.shift();
    if (!seat) {
      unseated.push({ person: p, category: 'NO_VACANCY', reason: '当前无可用空席', ruleId: null, ruleIds: [] });
      continue;
    }
    pairs.push({
      personId: p.personId,
      seatId: seat.seatId,
      reason: String(p.vipLevel ?? '').includes('VIP') ? 'VIP 前排优先（本地演示求解）' : '自动顺排（本地演示求解）',
    });
  }

  return {
    taskId: options.taskId,
    status: unseated.length === 0 ? 'FEASIBLE' : pairs.length > 0 ? 'PARTIAL' : 'INFEASIBLE',
    planRevision: options.planRevision,
    ruleRevision: options.ruleRevision,
    validated: true,
    elapsedMs: Math.max(1, Date.now() - started),
    timedOut: false,
    pairs,
    unseated,
    relaxed: [],
  };
}
