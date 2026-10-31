import {
  geometrySnapshot,
  trackOverrides,
  type RoomState,
  type SpaceCheckIssue,
  type SpaceCheckReport,
  type SpaceFeature,
  type SpaceFeatureKind,
} from "./room-core";

export type SpaceFeatureCommand = { baseRevision: number } & (
  | { type: "CreateSpaceFeature"; feature: SpaceFeature }
  | { type: "UpdateSpaceFeature"; feature: SpaceFeature }
  | { type: "DeleteSpaceFeature"; featureId: string }
);

export const spaceFeatureKinds: {
  kind: SpaceFeatureKind;
  label: string;
  blocked: boolean;
}[] = [
  { kind: "ZONE", label: "分区", blocked: false },
  { kind: "ENTRANCE", label: "入口", blocked: false },
  { kind: "COLUMN", label: "柱体", blocked: true },
  { kind: "NO_PLACEMENT", label: "禁放区", blocked: true },
  { kind: "CHANNEL", label: "主通道", blocked: false },
];

export function featureBounds(feature: SpaceFeature) {
  return {
    minX: feature.x - feature.width / 2,
    maxX: feature.x + feature.width / 2,
    minZ: feature.z - feature.depth / 2,
    maxZ: feature.z + feature.depth / 2,
  };
}

function intersects(
  a: { minX: number; maxX: number; minZ: number; maxZ: number },
  b: { minX: number; maxX: number; minZ: number; maxZ: number },
) {
  return a.minX < b.maxX - 0.001 && a.maxX > b.minX + 0.001 &&
    a.minZ < b.maxZ - 0.001 && a.maxZ > b.minZ + 0.001;
}

function contains(feature: SpaceFeature, x: number, z: number) {
  const b = featureBounds(feature);
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

export function validateSpaceFeatures(
  room: NonNullable<RoomState["room"]>,
  features: readonly SpaceFeature[],
) {
  if (features.length > 100) throw Error("本轮原型最多100个空间要素");
  if (new Set(features.map((f) => f.featureId)).size !== features.length)
    throw Error("空间要素身份重复");
  const zones: SpaceFeature[] = [];
  for (const f of features) {
    if (!f.featureId.trim() || !f.name.trim() || f.name.length > 40)
      throw Error("空间要素需有1–40字名称");
    if (!spaceFeatureKinds.some((k) => k.kind === f.kind))
      throw Error("不支持的空间要素类型");
    if (
      ![f.x, f.z, f.width, f.depth].every(Number.isFinite) ||
      f.width < 0.2 ||
      f.depth < 0.2
    )
      throw Error("空间要素位置和0.2米以上尺寸须为有限数字");
    const b = featureBounds(f);
    if (b.minX < -0.001 || b.minZ < -0.001 || b.maxX > room.width + 0.001 || b.maxZ > room.depth + 0.001)
      throw Error("空间要素超出房间范围");
    if (!["SYNTHETIC", "USER_UNVERIFIED"].includes(f.source))
      throw Error("空间要素来源不受支持");
    if (f.kind === "ZONE") {
      if (zones.some((z) => intersects(featureBounds(z), b)))
        throw Error("分区不能重叠；请调整边界或拆分编号区域");
      zones.push(f);
    }
    if (f.kind === "ENTRANCE" && !(
      Math.abs(b.minX) <= 0.05 || Math.abs(b.maxX - room.width) <= 0.05 ||
      Math.abs(b.minZ) <= 0.05 || Math.abs(b.maxZ - room.depth) <= 0.05
    ))
      throw Error("入口须接触房间边界");
    if (f.kind === "CHANNEL") {
      if (
        f.minimumWidth === undefined ||
        !Number.isFinite(f.minimumWidth) ||
        f.minimumWidth < 0.2 ||
        f.minimumWidth > Math.min(f.width, f.depth)
      )
        throw Error("主通道须输入不小于0.2米且不超过通道短边的阈值");
      if (!f.thresholdSource?.trim() || f.thresholdSource.length > 120)
        throw Error("主通道阈值须有1–120字来源说明");
    }
  }
}

export function previewSpaceFeature(
  state: RoomState,
  command: SpaceFeatureCommand,
): RoomState {
  if (command.baseRevision !== state.revision)
    throw Error("空间要素输入修订已过期，请重新预览");
  if (!state.room) throw Error("请先确认创建房间");
  const features = structuredClone(state.features || []) as SpaceFeature[];
  if (command.type === "CreateSpaceFeature") {
    const known = new Set<string>([
      ...features.map((f) => f.featureId),
      ...state.history.flatMap((h) => (h.features || []).map((f) => f.featureId)),
      ...(state.usedFeatureIds || []),
    ]);
    if (known.has(command.feature.featureId))
      throw Error("空间要素身份已使用，不能复用");
    features.push(structuredClone(command.feature));
  } else if (command.type === "UpdateSpaceFeature") {
    const index = features.findIndex((f) => f.featureId === command.feature.featureId);
    if (index < 0) throw Error("空间要素不存在");
    features[index] = structuredClone(command.feature);
  } else {
    if (!features.some((f) => f.featureId === command.featureId))
      throw Error("空间要素不存在");
    return { ...state, features: features.filter((f) => f.featureId !== command.featureId) };
  }
  validateSpaceFeatures(state.room, features);
  return { ...state, features };
}

export function commitSpaceFeature(
  state: RoomState,
  command: SpaceFeatureCommand,
  canEdit: boolean,
): RoomState {
  if (!canEdit) throw Error("当前演示角色只读，不能修改空间要素");
  const next = previewSpaceFeature(state, command);
  validateSpaceFeatures(next.room!, next.features || []);
  return trackOverrides(state, {
    ...next,
    revision: state.revision + 1,
    usedFeatureIds: [
      ...new Set([
        ...(state.usedFeatureIds || []),
        ...(next.features || []).map((f) => f.featureId),
      ]),
    ],
    history: [...state.history, geometrySnapshot(state)],
  });
}

function issue(
  checkId: SpaceCheckIssue["checkId"],
  status: SpaceCheckIssue["status"],
  title: string,
  detail: string,
  extra: Partial<SpaceCheckIssue> = {},
): SpaceCheckIssue {
  return {
    checkId,
    status,
    title,
    detail,
    objectIds: extra.objectIds || [],
    featureIds: extra.featureIds || [],
    ...extra,
  };
}

function reachable(
  room: NonNullable<RoomState["room"]>,
  features: readonly SpaceFeature[],
  objects: RoomState["objects"],
) {
  const step = 0.25;
  const columnsX = Math.max(1, Math.ceil(room.width / step)),
    rows = Math.max(1, Math.ceil(room.depth / step));
  const blockers = [
    ...features.filter((f) => f.kind === "COLUMN" || f.kind === "NO_PLACEMENT").map(featureBounds),
    ...objects.map((o) => ({ minX: o.minX, maxX: o.maxX, minZ: o.minZ, maxZ: o.maxZ })),
  ];
  const walkable = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: columnsX }, (_, column) => {
      const x = Math.min(room.width - 0.01, (column + 0.5) * step),
        z = Math.min(room.depth - 0.01, (row + 0.5) * step);
      return !blockers.some((b) => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ);
    }),
  );
  const cells = (feature: SpaceFeature) => {
    const result: [number, number][] = [];
    for (let row = 0; row < rows; row++) for (let column = 0; column < columnsX; column++) {
      const x = Math.min(room.width - 0.01, (column + 0.5) * step),
        z = Math.min(room.depth - 0.01, (row + 0.5) * step);
      if (contains(feature, x, z) && walkable[row][column]) result.push([row, column]);
    }
    return result;
  };
  const entrances = features.filter((f) => f.kind === "ENTRANCE"),
    zones = features.filter((f) => f.kind === "ZONE");
  const starts = entrances.flatMap(cells),
    queue = [...starts],
    seen = new Set(starts.map(([r, c]) => `${r}:${c}`));
  for (let index = 0; index < queue.length; index++) {
    const [row, column] = queue[index];
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const next = [row + dr, column + dc] as [number, number];
      if (next[0] < 0 || next[1] < 0 || next[0] >= rows || next[1] >= columnsX) continue;
      const key = `${next[0]}:${next[1]}`;
      if (!walkable[next[0]][next[1]] || seen.has(key)) continue;
      seen.add(key);
      queue.push(next);
    }
  }
  return zones.map((zone) => ({
    zone,
    reachable: cells(zone).some(([row, column]) => seen.has(`${row}:${column}`)),
  }));
}

export function runSpaceChecks(state: RoomState): SpaceCheckReport {
  if (!state.room) throw Error("请先确认创建房间");
  const features = state.features || [],
    blockers = features.filter((f) => f.kind === "COLUMN" || f.kind === "NO_PLACEMENT"),
    issues: SpaceCheckIssue[] = [];
  const outsideObjects = state.objects.filter((o) =>
    o.minX < -0.001 || o.minZ < -0.001 || o.maxX > state.room!.width + 0.001 ||
    o.maxZ > state.room!.depth + 0.001 || o.topY > state.room!.height + 0.001,
  );
  const outsideFeatures = features.filter((f) => {
    const b = featureBounds(f);
    return b.minX < -0.001 || b.minZ < -0.001 || b.maxX > state.room!.width + 0.001 || b.maxZ > state.room!.depth + 0.001;
  });
  issues.push(outsideObjects.length || outsideFeatures.length
    ? issue("SP01", "FAIL", "SP01 房间边界失败", "以下对象或空间要素越界，请移动或缩小代理。", {
      objectIds: outsideObjects.map((o) => o.entityId),
      featureIds: outsideFeatures.map((f) => f.featureId),
      x: outsideObjects[0]?.minX ?? outsideFeatures[0]?.x,
      z: outsideObjects[0]?.minZ ?? outsideFeatures[0]?.z,
    })
    : issue("SP01", "PASS", "SP01 房间边界通过（当前代理）", "对象/席位代理和空间要素均在房间边界内。"));
  if (!blockers.length) {
    issues.push(issue("SP02", "UNKNOWN", "SP02 未检查固定障碍/禁放", "尚无柱体或禁放区输入；空集合不能判合格。"));
  } else {
    const collisions = state.objects.flatMap((o) =>
      blockers.filter((f) => intersects(featureBounds(f), o)).map((f) => ({ o, f })),
    );
    issues.push(collisions.length
      ? issue("SP02", "FAIL", "SP02 固定障碍/禁放冲突", collisions.map(({ o, f }) => `${o.entity?.name || o.entityId} 与 ${f.name} 重叠`).join("；"), {
        objectIds: collisions.map(({ o }) => o.entityId),
        featureIds: collisions.map(({ f }) => f.featureId),
        x: collisions[0]?.o.minX,
        z: collisions[0]?.o.minZ,
      })
      : issue("SP02", "PASS", "SP02 固定障碍/禁放通过（AABB代理）", `已检查${blockers.length}个柱体/禁放区与全部对象包围盒。`));
  }
  const channels = features.filter((f) => f.kind === "CHANNEL");
  if (!channels.length) {
    issues.push(issue("SP03", "UNKNOWN", "SP03 未检查主通道", "尚无主通道区域、阈值和来源输入。"));
  } else {
    const channelIssues: SpaceCheckIssue[] = channels.flatMap((channel) => {
      const occupied = state.objects.filter((o) => intersects(featureBounds(channel), o)),
        narrow = channel.minimumWidth! > Math.min(channel.width, channel.depth) + 0.001;
      if (narrow || occupied.length)
        return [issue("SP03", "FAIL", `SP03 主通道冲突：${channel.name}`, narrow
          ? `配置宽度短边${Math.min(channel.width, channel.depth).toFixed(2)}米小于阈值。`
          : `通道区域被${occupied.map((o) => o.entity?.name || o.entityId).join("、")}占用。`, {
          objectIds: occupied.map((o) => o.entityId),
          featureIds: [channel.featureId],
          measured: `${Math.min(channel.width, channel.depth).toFixed(2)}m`,
          expected: `${channel.minimumWidth?.toFixed(2)}m`,
          x: channel.x,
          z: channel.z,
        })];
      return [issue("SP03", "PASS", `SP03 主通道区域净空：${channel.name}`, "仅检查本矩形区域无对象占用且配置短边达到录入阈值；不是连续最小净宽或消防认证。", {
        featureIds: [channel.featureId],
        measured: `${Math.min(channel.width, channel.depth).toFixed(2)}m`,
        expected: `${channel.minimumWidth?.toFixed(2)}m`,
        x: channel.x,
        z: channel.z,
      })];
    });
    issues.push(...channelIssues);
  }
  const entrances = features.filter((f) => f.kind === "ENTRANCE"),
    zones = features.filter((f) => f.kind === "ZONE");
  if (!entrances.length || !zones.length) {
    issues.push(issue("SP04", "UNKNOWN", "SP04 未检查入口可达", `入口${entrances.length}个、目标分区${zones.length}个；资料不足不能判合格。`, {
      featureIds: [...entrances, ...zones].map((f) => f.featureId),
    }));
  } else {
    const results = reachable(state.room, features, state.objects),
      failures = results.filter((r) => !r.reachable);
    issues.push(failures.length
      ? issue("SP04", "FAIL", "SP04 入口到分区不可达", failures.map((r) => `${r.zone.name}没有0.25米网格通路`).join("；"), {
        featureIds: failures.map((r) => r.zone.featureId),
        x: failures[0]?.zone.x,
        z: failures[0]?.zone.z,
      })
      : issue("SP04", "PASS", "SP04 入口到分区可达（0.25米网格）", `已从${entrances.length}个入口到${zones.length}个分区找到四邻接通路。`));
  }
  issues.push(issue("SP05", "UNKNOWN", "SP05 可达性席位未检查", "尚无人员需求、合格席位和辅助路径政策。"));
  issues.push(issue("SP06", "UNKNOWN", "SP06 视线/次要拥挤未检查", "尚无观察点、遮挡代理和次要通道政策。"));
  issues.push(issue("SP07", "UNKNOWN", "SP07 外部资质未检查", "平台不认证场地许可、建筑、消防或施工资质。"));
  const unverified = features.filter((f) => f.source === "USER_UNVERIFIED").length;
  return {
    checkVersion: "space-check-lite-v1",
    baseRevision: state.revision,
    generatedAt: new Date().toISOString(),
    sourceStatus: `${state.room.source === "SYNTHETIC" ? "房间合成尺寸" : "房间用户录入待核验"}；空间要素待核验${unverified}/${features.length}`,
    gridResolutionMeters: 0.25,
    issues,
  };
}

export function spaceReportStale(state: RoomState) {
  return !!state.spaceReport && state.spaceReport.baseRevision !== state.revision;
}
