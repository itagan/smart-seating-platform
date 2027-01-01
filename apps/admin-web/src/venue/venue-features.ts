import { inside as sdkInside } from "@itagan/venue-engine/geometry";
import type { RoomInput, VenueEntity } from "./venue-draft-api";
import { pointInVenueFeature } from "../../../shared/spatial-feature-projection";

export const featureKinds = { ZONE: "分区", ENTRANCE: "入口", EMERGENCY_EXIT: "消防出口", COLUMN: "柱体", NO_PLACEMENT: "禁放区", CHANNEL: "主通道" } as const;
export type FeatureKind = keyof typeof featureKinds;

export type SpaceFeaturePreset = Readonly<{
  kind: FeatureKind;
  label: string;
  width: number;
  depth: number;
  defaultName: string;
  hint: string;
  sourceDetail: string;
  minimumWidth?: number;
  thresholdSource?: string;
}>;

/**
 * 物品库内“空间与动线”直达预设：提供合理默认尺度和来源声明，
 * 用户在 2D 画布落点后仍走正式 CreateSpaceFeature 预览与修订确认链路。
 */
export const SPACE_PRESETS: readonly SpaceFeaturePreset[] = [
  {
    kind: "ENTRANCE",
    label: "入口",
    width: 4,
    depth: 1,
    defaultName: "入口",
    hint: "导览与可达起点",
    sourceDetail: "会场搭建预设入口（待现场核验）",
  },
  {
    kind: "EMERGENCY_EXIT",
    label: "消防出口",
    width: 2.4,
    depth: 0.8,
    defaultName: "消防出口",
    hint: "疏散净距边界出口",
    sourceDetail: "会场搭建预设消防出口（待现场核验）",
  },
  {
    kind: "CHANNEL",
    label: "主通道",
    width: 3,
    depth: 12,
    defaultName: "主通道",
    hint: "净宽校验走廊",
    sourceDetail: "会场搭建预设主通道（待现场核验）",
    minimumWidth: 2,
    thresholdSource: "规范默认净宽参考（待核验）",
  },
  {
    kind: "ZONE",
    label: "分区",
    width: 12,
    depth: 10,
    defaultName: "分区",
    hint: "桌区/看台划分",
    sourceDetail: "会场搭建预设分区（待现场核验）",
  },
  {
    kind: "COLUMN",
    label: "柱体",
    width: 1,
    depth: 1,
    defaultName: "结构柱",
    hint: "自动避让障碍",
    sourceDetail: "会场搭建预设柱体（待现场核验）",
  },
  {
    kind: "NO_PLACEMENT",
    label: "禁放区",
    width: 4,
    depth: 3,
    defaultName: "禁放区",
    hint: "禁止摆桌区域",
    sourceDetail: "会场搭建预设禁放区（待现场核验）",
  },
];

export function buildFeatureFormFromPreset(
  preset: SpaceFeaturePreset,
  existing: readonly VenueFeature[],
  x: number,
  z: number,
): FeatureForm {
  const existingNames = new Set(existing.map(item => item.name));
  let seq = existing.filter(item => item.kind === preset.kind).length + 1;
  let name = `${preset.defaultName} ${seq}`;
  while (existingNames.has(name)) {
    seq += 1;
    name = `${preset.defaultName} ${seq}`;
  }
  const round1 = (v: number) => Math.round(v * 10) / 10;
  return {
    kind: preset.kind,
    name,
    x: round1(x),
    z: round1(z),
    width: preset.width,
    depth: preset.depth,
    sourceKind: "USER_UNVERIFIED",
    sourceDetail: preset.sourceDetail,
    minimumWidth: preset.minimumWidth,
    thresholdSource: preset.thresholdSource ?? "",
  };
}
/** 空间要素世界米制三维轮廓点（Y 向上，XZ 平面）。 */
export type FeaturePoint3D = Readonly<{ x: number; y: number; z: number }>;

/** 空间要素可选绘制样式（与 @itagan/venue-engine 0.48 SpatialFeatureStyle 对齐）。 */
export type FeatureStyle = Readonly<{
  fill?: string;
  fillAlpha?: number;
  stroke?: string;
  strokeWidth?: number;
  dashed?: boolean;
  dashPx?: number;
  gapPx?: number;
}>;

export type FeatureInput = {
  kind: FeatureKind; name: string; x: number; z: number; width: number; depth: number;
  source: RoomInput["source"]; channelThreshold: { minimumWidth: number; sourceDetail: string } | null;
  /** 可选多边形轮廓点列（REQ-020）。 */
  outline?: readonly FeaturePoint3D[];
  /** 可选独立绘制样式。 */
  style?: FeatureStyle;
  /** 可选名称显隐控制。 */
  showLabel?: boolean;
  /** 可选锁定状态。 */
  locked?: boolean;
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
  /* 使用 SDK 射线法精确判断多边形轮廓内归属，避免凹多边形外接框误计入。 */
  const inside = entities.filter(item => pointInVenueFeature(item.x, item.z, feature, sdkInside, 0));
  return { objects: inside.length, seats: inside.reduce((count, entity) => count + entity.anchors.length, 0) };
}
