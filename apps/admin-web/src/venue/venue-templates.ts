import type { EntityKind, ObjectPreset, PresetSlot, RoomInput, VenueRoom } from "./venue-draft-api";
import type { FeatureInput } from "./venue-features";

export type TemplateKind = "ROOM" | "TABLE";
export type TemplateSummary = Readonly<{
  templateId: string; kind: TemplateKind; name: string; latestVersion: number;
}>;
export type TemplateSaveInput = { name: string; templateId: string | null };
export type TemplateSaveCommand = Readonly<{
  eventId: string; draftId: string; commandId: string; baseRevision: number;
  kind: TemplateKind; entityId: string | null; name: string; templateId: string | null; expectedLatestVersion: number | null;
}>;
export type TemplateSavePreview = Readonly<{
  name: string; nextVersion: number; sourceRevision: number; objectCount: number; seatCount: number; featureCount: number;
}>;
export type TemplateVersion = Readonly<Omit<TemplateSavePreview, "nextVersion"> & {
  templateId: string; kind: TemplateKind; version: number;
}>;
export type TemplateObject = ObjectPreset & Readonly<{ key: string; x: number; z: number; rotationY: number }>;
/** 旧 v1 快照的空间几何只读展示，不把局部模板键伪装成活动 featureId。 */
export type TemplateFeature = Readonly<Pick<FeatureInput, "kind" | "name" | "x" | "z" | "width" | "depth"> & { key: string }>;
export type TemplateDetail = Readonly<{
  version: TemplateVersion;
  snapshot: {
    schemaVersion: 1 | 2;
    kind: TemplateKind;
    room: (Omit<RoomInput, "source"> & { sourceKind: "SYNTHETIC" | "USER_UNVERIFIED" | "SURVEYED" }) | null;
    objects: readonly TemplateObject[];
    features: readonly TemplateFeature[];
  };
}>;
export type FixedTemplate = Readonly<{ templateId: string; version: number }>;
export type TemplateInstance = Readonly<{
  templateId: string; name: string; kind: TemplateKind; entityId: string | null; entityName: string;
  version: number; latestVersion: number; overrideCount: number;
}>;
export type TemplateReconciliation = Readonly<{
  type: "UpgradeTemplate" | "ResetTemplate"; entityId: string | null; sourceVersion: number;
  targetVersion: number; expectedLatestVersion: number | null;
}>;
export type LayoutGhost = Readonly<{
  key: string; kind: EntityKind; name: string; x: number; z: number; rotationY: number; width: number; depth: number;
  height: number; templateVersionId: string;
  slots: readonly PresetSlot[];
}>;
export type TemplateDifference = Readonly<{
  subject: string; field: string; fixed: string; current: string; next: string; override: boolean;
}>;
export type TemplateInstancePreview = Readonly<{
  baseRevision: number; sourceVersion: number; targetVersion: number; adoptedCount: number;
  objectCount: number; seatCount: number; featureCount: number; room: VenueRoom;
  objects: readonly LayoutGhost[]; differences: readonly TemplateDifference[];
}>;

/** 复用的是模板尺寸；新草稿的来源不会继续声明实测。 */
export function templateRoomInput(detail: TemplateDetail, name: string): RoomInput | undefined {
  const room = detail.snapshot.room;
  if (!room || !validTemplateName(name)) return;
  const { width, depth, height, sourceKind } = room;
  const synthetic = sourceKind === "SYNTHETIC";
  return { name: name.trim(), width, depth, height, source: {
    kind: synthetic ? "SYNTHETIC" : "USER_UNVERIFIED",
    detail: synthetic ? "从合成尺寸模板复用" : "从模板复用，现场尺寸仍需核验",
  } };
}

export function validTemplateName(name: string) {
  const size = Array.from(name.trim()).length;
  return size >= 1 && size <= 80;
}
