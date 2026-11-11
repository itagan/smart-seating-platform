import type { RoomInput, VenueEntity } from "./venue-draft-api";

export const featureKinds = { ZONE: "分区", ENTRANCE: "入口", COLUMN: "柱体", NO_PLACEMENT: "禁放区", CHANNEL: "主通道" } as const;
export type FeatureKind = keyof typeof featureKinds;
export type FeatureInput = {
  kind: FeatureKind; name: string; x: number; z: number; width: number; depth: number;
  source: RoomInput["source"]; channelThreshold: { minimumWidth: number; sourceDetail: string } | null;
};
export type VenueFeature = Readonly<Omit<FeatureInput, "source"> & {
  featureId: string; source: { kind: RoomInput["source"]["kind"] | "SURVEYED"; detail: string };
}>;
export type FeatureForm = {
  kind: FeatureKind; name: string; x: number | undefined; z: number | undefined;
  width: number | undefined; depth: number | undefined; sourceKind: RoomInput["source"]["kind"]; sourceDetail: string;
  minimumWidth: number | undefined; thresholdSource: string;
};
export type FeatureOperation =
  | Readonly<{ type: "CreateSpaceFeature" | "UpdateSpaceFeature"; featureId: string | null; feature: FeatureInput }>
  | Readonly<{ type: "DeleteSpaceFeature"; featureId: string }>;
export type FeaturePreview = Readonly<{
  baseRevision: number; type: FeatureOperation["type"]; featureId: string | null; feature: Omit<VenueFeature, "featureId">;
  beforeCount: number; afterCount: number; objectCount: number; seatCount: number;
}>;

/** 空位置和来源需要用户填写，避免把默认样例伪装成场地数据。 */
export const newFeatureForm = (): FeatureForm => ({
  kind: "ZONE", name: "", x: undefined, z: undefined, width: undefined, depth: undefined,
  sourceKind: "USER_UNVERIFIED", sourceDetail: "", minimumWidth: undefined, thresholdSource: "",
});

export function featureForm(input: VenueFeature): FeatureForm {
  return { kind: input.kind, name: input.name, x: input.x, z: input.z, width: input.width, depth: input.depth,
    sourceKind: input.source.kind === "SURVEYED" ? "USER_UNVERIFIED" : input.source.kind,
    sourceDetail: input.source.detail, minimumWidth: input.channelThreshold?.minimumWidth, thresholdSource: input.channelThreshold?.sourceDetail ?? "" };
}

export function featureInput(input: FeatureForm): FeatureInput {
  return { kind: input.kind, name: input.name.trim(), x: input.x!, z: input.z!, width: input.width!, depth: input.depth!,
    source: { kind: input.sourceKind, detail: input.sourceDetail.trim() },
    channelThreshold: input.kind === "CHANNEL"
      ? { minimumWidth: input.minimumWidth!, sourceDetail: input.thresholdSource.trim() } : null };
}

/** 本地只检查必填与范围；分区、入口和房间的联合校验以服务端预览为准。 */
export function featureInputIssue(input: FeatureForm) {
  const text = (value: string, max: number) => value.trim().length > 0 && Array.from(value).length <= max;
  if (!text(input.name, 40)) return "请填写 1–40 字的空间要素名称。";
  if (![input.x, input.z, input.width, input.depth].every(value => typeof value === "number" && Number.isFinite(value))
      || input.width! < 0.2 || input.depth! < 0.2) return "位置和尺寸须为有限数字，宽深至少为 0.2 米。";
  if (!text(input.sourceDetail, 240)) return "请填写 1–240 字的要素来源说明。";
  if (input.kind === "CHANNEL" && (input.minimumWidth === undefined || !Number.isFinite(input.minimumWidth)
    || input.minimumWidth < 0.2 || input.minimumWidth > Math.min(input.width!, input.depth!) || !text(input.thresholdSource, 120))) {
    return "主通道须填写 0.2 米至通道短边的阈值，以及 1–120 字阈值来源。";
  }
  return "";
}

export function zoneMembership(feature: VenueFeature, entities: readonly VenueEntity[]) {
  if (feature.kind !== "ZONE") return;
  const inside = entities.filter(item => item.x >= feature.x - feature.width / 2 && item.x <= feature.x + feature.width / 2
    && item.z >= feature.z - feature.depth / 2 && item.z <= feature.z + feature.depth / 2);
  return { objects: inside.length, seats: inside.reduce((count, entity) => count + entity.anchors.length, 0) };
}
