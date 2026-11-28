import {BoundsIndex,gridRange} from "./room-spatial-index";
import {
  geometrySnapshot,
  trackOverrides,
  type RoomState,
  type SpaceCheckIssue,
  type SpaceCheckReport,
  type SpaceFeature,
} from "./room-core";
import {
  featureBounds,
  intersects,
  spaceFeatureKinds,
  validateSpaceFeatures,
} from "./space-feature-rules";

export { featureBounds, spaceFeatureKinds, validateSpaceFeatures };

export type SpaceFeatureCommand = { baseRevision: number } & (
  | { type: "CreateSpaceFeature"; feature: SpaceFeature }
  | { type: "UpdateSpaceFeature"; feature: SpaceFeature }
  | { type: "DeleteSpaceFeature"; featureId: string }
);

function contains(feature: SpaceFeature, x: number, z: number) {
  const b = featureBounds(feature);
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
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

/** 撤销历史操作标签：空间要素的新增/修改/删除 + 类型与名称。 */
function featureHistoryLabel(state: RoomState, command: SpaceFeatureCommand): string {
  const action = { CreateSpaceFeature: "新增", UpdateSpaceFeature: "修改", DeleteSpaceFeature: "删除" }[command.type];
  const feature = command.type === "DeleteSpaceFeature"
    ? state.features?.find((f) => f.featureId === command.featureId)
    : command.feature;
  const kind = feature ? { ZONE: "分区", ENTRANCE: "入口", EMERGENCY_EXIT: "消防出口", COLUMN: "柱体", NO_PLACEMENT: "禁放区", CHANNEL: "主通道" }[feature.kind] : "空间要素";
  return `${action}${kind} ${feature?.name || ""}`.trimEnd();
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
    history: [...state.history, geometrySnapshot(state, featureHistoryLabel(state, command))],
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
  const walkable=new Uint8Array(rows*columnsX);walkable.fill(1);
  for(const b of blockers){
    const range=gridRange(b,columnsX,rows,step);
    for(let row=range.z0;row<=range.z1;row++)for(let column=range.x0;column<=range.x1;column++){
      const x=Math.min(room.width-.01,(column+.5)*step),z=Math.min(room.depth-.01,(row+.5)*step);
      if(x>=b.minX&&x<=b.maxX&&z>=b.minZ&&z<=b.maxZ)walkable[row*columnsX+column]=0;
    }
  }
  const cells=(feature:SpaceFeature)=>{
    const result:number[]=[],range=gridRange(featureBounds(feature),columnsX,rows,step);
    for(let row=range.z0;row<=range.z1;row++)for(let column=range.x0;column<=range.x1;column++){
      const x=Math.min(room.width-.01,(column+.5)*step),z=Math.min(room.depth-.01,(row+.5)*step),index=row*columnsX+column;
      if(contains(feature,x,z)&&walkable[index])result.push(index);
    }return result;
  };
  const entrances = features.filter((f) => f.kind === "ENTRANCE"),
    zones = features.filter((f) => f.kind === "ZONE");
  const queue=new Int32Array(rows*columnsX),seen=new Uint8Array(rows*columnsX);let tail=0;
  const visit=(index:number)=>{if(walkable[index]&&!seen[index]){seen[index]=1;queue[tail++]=index;}};
  for(const index of entrances.flatMap(cells))visit(index);
  for(let head=0;head<tail;head++){
    const index=queue[head],row=Math.floor(index/columnsX),column=index%columnsX;
    if(row>0)visit(index-columnsX);if(row+1<rows)visit(index+columnsX);if(column>0)visit(index-1);if(column+1<columnsX)visit(index+1);
  }
  return zones.map(zone=>({zone,reachable:cells(zone).some(index=>!!seen[index])}));
}

export function runSpaceChecks(state: RoomState): SpaceCheckReport {
  if (!state.room) throw Error("请先确认创建房间");
  const features = state.features || [],
    blockers = features.filter((f) => f.kind === "COLUMN" || f.kind === "NO_PLACEMENT"),
    issues: SpaceCheckIssue[] = [];
  const objectIndex=new BoundsIndex(state.objects,o=>o),blockerIndex=new BoundsIndex(blockers,featureBounds);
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
      blockerIndex.query(o).filter((f) => intersects(featureBounds(f), o)).map((f) => ({ o, f })),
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
      const occupied = objectIndex.query(featureBounds(channel)).filter((o) => intersects(featureBounds(channel), o)),
        blockingFeatures = blockerIndex.query(featureBounds(channel)).filter((f) =>
          intersects(featureBounds(channel), featureBounds(f)),
        ),
        unsupportedFeatures = features.filter((f) =>
          !spaceFeatureKinds.some((k) => k.kind === f.kind) &&
          intersects(featureBounds(channel), featureBounds(f)),
        ),
        thresholdKnown = Number.isFinite(channel.minimumWidth) &&
          channel.minimumWidth! >= 0.2 && !!channel.thresholdSource?.trim(),
        narrow = channel.minimumWidth! > Math.min(channel.width, channel.depth) + 0.001;
      if (!thresholdKnown || unsupportedFeatures.length)
        return [issue("SP03", "UNKNOWN", `SP03 主通道无法判定：${channel.name}`, unsupportedFeatures.length
          ? `通道区域存在未支持要素${unsupportedFeatures.map((f) => `${f.name}（${f.featureId}）`).join("、")}，不能判净空。`
          : "通道阈值或来源输入不完整，不能判净空。", {
          featureIds: [channel.featureId, ...unsupportedFeatures.map((f) => f.featureId)],
          x: channel.x,
          z: channel.z,
        })];
      if (narrow || occupied.length || blockingFeatures.length)
        return [issue("SP03", "FAIL", `SP03 主通道冲突：${channel.name}`, narrow
          ? `配置宽度短边${Math.min(channel.width, channel.depth).toFixed(2)}米小于阈值。`
          : `通道区域被${[
            ...occupied.map((o) => o.entity?.name || o.entityId),
            ...blockingFeatures.map((f) => `${f.name}（${f.featureId}）`),
          ].join("、")}占用。`, {
          objectIds: occupied.map((o) => o.entityId),
          featureIds: [channel.featureId, ...blockingFeatures.map((f) => f.featureId)],
          measured: "受阻（AABB代理）",
          expected: `${channel.minimumWidth?.toFixed(2)}m`,
          x: channel.x,
          z: channel.z,
        })];
      return [issue("SP03", "PASS", `SP03 主通道区域净空：${channel.name}`, "仅检查本矩形区域无对象、柱体/禁放区占用且配置短边达到录入阈值；不是连续最小净宽或消防认证。", {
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
