import type { EntityKind, PresetSlot, VenueEntity } from "./venue-draft-api";
import { isEquipmentKind } from "./venue-table-form";
import { VENUE_MAX_ATTENDANCE } from "./venue-scale";

export const meetingKinds = {
  BOARDROOM: "董事会式",
  U_SHAPE: "U 型",
  CLASSROOM: "课桌式",
  FISHBONE: "鱼骨斜排",
  THEATER: "剧院式",
  ARENA_ARC: "扇形圆弧",
  BANQUET: "宴会圆桌",
  CRESCENT: "错列观演宴会",
  WORKSHOP: "分组研讨",
} as const;
export const meetingKindDescriptions: Record<keyof typeof meetingKinds, string> = {
  BOARDROOM: "单张长桌围坐，适合 6–24 人高管闭门会或决策评审。",
  U_SHAPE: "开口面向主屏幕，适合互动汇报、圆桌论坛与多媒体演示。",
  CLASSROOM: "标准横排带桌面课桌，适合记笔记的讲座与考试培训。",
  FISHBONE: "左右两翼 ±18° 斜向中轴大屏，兼顾笔记桌面与舒适直视视线。",
  THEATER: "高密度剧院排椅（最高 10,000 席），适合千人至万人峰会发布。",
  ARENA_ARC: "以主舞台为圆心放射状弧形排布，增强环抱观演与演讲沉浸感。",
  BANQUET: "对称双侧圆桌配合中央主通道，适合正式颁奖晚宴或分桌席。",
  CRESCENT: "奇偶排圆桌错列交错，减少前排遮挡舞台的视觉盲区。",
  WORKSHOP: "按组拆分长桌或课桌单元，适合工作坊讨论与协同共创。",
};
export const meetingDensities = { COMPACT: "紧凑", BALANCED: "均衡", SPACIOUS: "宽松" } as const;
export const meetingDirections = { AUTO: "自动判断", NORTH: "北", EAST: "东", SOUTH: "南", WEST: "西" } as const;
export const directionSources = {
  USER: "手动指定", EXISTING_EQUIPMENT: "既有设备", ENTRANCE: "入口位置", DEFAULT: "默认",
} as const;
export type MeetingKind = keyof typeof meetingKinds;
export type MeetingDensity = keyof typeof meetingDensities;
export type MeetingInput = {
  version: "standard-meeting-v1"; kind: MeetingKind; targetAttendance: number | undefined;
  includeStage: boolean; unitSeatCount: number | null; workshopTableKind: "LONG_TABLE" | "CLASSROOM" | null;
  direction: keyof typeof meetingDirections; targetFeatureId: string | null;
};
type MeetingObject = Readonly<{
  key: string; name: string; kind: EntityKind; x: number; z: number; rotationY: number;
  width: number; depth: number; height: number; templateVersionId: string; slots: readonly PresetSlot[];
}>;
export type MeetingProposal = Readonly<{
  density: MeetingDensity; objects: readonly MeetingObject[];
  itemCount: number; tableCount: number; equipmentCount: number; seatCount: number; canGenerate: boolean;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null; risks: readonly string[];
  direction: Exclude<MeetingInput["direction"], "AUTO">; directionSource: keyof typeof directionSources;
  reusedEquipmentIds: readonly string[]; targetRegionLabel: string; avoidedFeatureCount: number;
}>;
export type MeetingOptions = Readonly<{ baseRevision: number; proposals: readonly MeetingProposal[] }>;

export const newMeetingInput = (): MeetingInput => ({
  version: "standard-meeting-v1", kind: "THEATER", targetAttendance: 48, includeStage: false,
  unitSeatCount: null, workshopTableKind: null, direction: "AUTO", targetFeatureId: null,
});
export const allowsStage = (kind: MeetingKind) => kind !== "BOARDROOM" && kind !== "U_SHAPE";
export const hasSeatGroups = (kind: MeetingKind) => kind === "BANQUET" || kind === "CRESCENT" || kind === "WORKSHOP";

/** 切换会议类型时清除已经不适用的选项，避免隐藏字段带入命令。 */
export function changeMeetingKind(input: MeetingInput, kind: MeetingKind): MeetingInput {
  return { ...input, kind, includeStage: allowsStage(kind) && input.includeStage,
    unitSeatCount: kind === "BANQUET" ? 10 : kind === "CRESCENT" || kind === "WORKSHOP" ? 8 : null,
    workshopTableKind: kind === "WORKSHOP" ? "LONG_TABLE" : null };
}

export function meetingInputIssue({ targetAttendance }: MeetingInput) {
  return targetAttendance === undefined || !Number.isInteger(targetAttendance) || targetAttendance < 2 || targetAttendance > VENUE_MAX_ATTENDANCE
    ? `目标人数须为 2–${VENUE_MAX_ATTENDANCE} 的整数。` : "";
}

export type MeetingClearSummary = Readonly<{
  totalCount: number;
  furnitureCount: number;
  equipmentCount: number;
  lockedCount: number;
  lockedFurnitureCount: number;
  furnitureClearableIds: readonly string[];
  allClearableIds: readonly string[];
}>;

/**
 * 统计标准会议布局前可安全清空的未锁定物品（排除对象锁定及含锁定席位的桌组）。
 * 默认区分桌椅与设备，优先保留可原位复用的舞台/屏幕/讲台。
 */
export function summarizeMeetingClearTargets(entities: readonly VenueEntity[]): MeetingClearSummary {
  const furnitureClearableIds: string[] = [];
  const allClearableIds: string[] = [];
  let furnitureCount = 0;
  let equipmentCount = 0;
  let lockedCount = 0;
  let lockedFurnitureCount = 0;
  for (const entity of entities) {
    const equipment = isEquipmentKind(entity.kind);
    if (equipment) equipmentCount += 1;
    else furnitureCount += 1;
    const locked = Boolean(entity.locked) || entity.anchors.some(anchor => anchor.locked);
    if (locked) {
      lockedCount += 1;
      if (!equipment) lockedFurnitureCount += 1;
      continue;
    }
    allClearableIds.push(entity.entityId);
    if (!equipment) furnitureClearableIds.push(entity.entityId);
  }
  return {
    totalCount: entities.length,
    furnitureCount,
    equipmentCount,
    lockedCount,
    lockedFurnitureCount,
    furnitureClearableIds,
    allClearableIds,
  };
}

/** 场景接口已保留空间要素；等空间编辑上线后，分区会直接出现在这里。 */
export function meetingZones(features: readonly unknown[]) {
  return features.flatMap(item => {
    if (item && typeof item === "object" && "kind" in item && item.kind === "ZONE"
      && "featureId" in item && typeof item.featureId === "string" && "name" in item && typeof item.name === "string") {
      return [{ id: item.featureId, name: item.name }];
    }
    return [];
  });
}
