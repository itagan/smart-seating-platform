export type SpaceFeatureKind =
  | "ZONE"
  | "ENTRANCE"
  | "COLUMN"
  | "NO_PLACEMENT"
  | "CHANNEL"
  | "EMERGENCY_EXIT";

export type SpaceFeature = {
  featureId: string;
  kind: SpaceFeatureKind;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  source: "SYNTHETIC" | "USER_UNVERIFIED";
  minimumWidth?: number;
  thresholdSource?: string;
};

export type RoomDimensions = {
  width: number;
  depth: number;
};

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

export function featureBounds(feature: Pick<SpaceFeature, "x" | "z" | "width" | "depth">) {
  return {
    minX: feature.x - feature.width / 2,
    maxX: feature.x + feature.width / 2,
    minZ: feature.z - feature.depth / 2,
    maxZ: feature.z + feature.depth / 2,
  };
}

export function intersects(
  a: { minX: number; maxX: number; minZ: number; maxZ: number },
  b: { minX: number; maxX: number; minZ: number; maxZ: number },
) {
  return a.minX < b.maxX - 0.001 && a.maxX > b.minX + 0.001 &&
    a.minZ < b.maxZ - 0.001 && a.maxZ > b.minZ + 0.001;
}

export function validateSpaceFeatures(
  room: RoomDimensions,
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
      throw Error(
        `空间要素超出范围：“${f.name}”（${f.featureId}）；当前范围 X ${b.minX.toFixed(2)}–${b.maxX.toFixed(2)} / Z ${b.minZ.toFixed(2)}–${b.maxZ.toFixed(2)}，房间 ${room.width.toFixed(2)}×${room.depth.toFixed(2)}米`,
      );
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
      throw Error(
        `入口须接触房间边界：“${f.name}”（${f.featureId}）；当前位置 X ${f.x.toFixed(2)} / Z ${f.z.toFixed(2)}，房间 ${room.width.toFixed(2)}×${room.depth.toFixed(2)}米`,
      );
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
