import type { ObjectPreset, RoomInput } from "./venue-draft-api";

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
export type TemplateDetail = Readonly<{
  version: TemplateVersion;
  snapshot: {
    kind: TemplateKind;
    room: (Omit<RoomInput, "source"> & { sourceKind: "SYNTHETIC" | "USER_UNVERIFIED" | "SURVEYED" }) | null;
    objects: readonly TemplateObject[];
  };
}>;
export type FixedTemplate = Readonly<{ templateId: string; version: number }>;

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
