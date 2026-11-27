import type { EntityKind, PresetSlot } from "./venue-draft-api";
import { VENUE_MAX_ATTENDANCE } from "./venue-scale";

export const meetingKinds = {
  BOARDROOM: "董事会式", U_SHAPE: "U 型", CLASSROOM: "课桌式",
  THEATER: "剧院式", BANQUET: "宴会圆桌", WORKSHOP: "分组研讨",
} as const;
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
export const hasSeatGroups = (kind: MeetingKind) => kind === "BANQUET" || kind === "WORKSHOP";

/** 切换会议类型时清除已经不适用的选项，避免隐藏字段带入命令。 */
export function changeMeetingKind(input: MeetingInput, kind: MeetingKind): MeetingInput {
  return { ...input, kind, includeStage: allowsStage(kind) && input.includeStage,
    unitSeatCount: kind === "BANQUET" ? 10 : kind === "WORKSHOP" ? 8 : null,
    workshopTableKind: kind === "WORKSHOP" ? "LONG_TABLE" : null };
}

export function meetingInputIssue({ targetAttendance }: MeetingInput) {
  return targetAttendance === undefined || !Number.isInteger(targetAttendance) || targetAttendance < 2 || targetAttendance > VENUE_MAX_ATTENDANCE
    ? `目标人数须为 2–${VENUE_MAX_ATTENDANCE} 的整数。` : "";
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
