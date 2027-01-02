import { getApiTransport, type ApiTransport } from "../../../shared/api-transport";
import type { batchInput, BatchPreview } from "./venue-batch";
import type { MeetingDensity, MeetingInput, MeetingOptions } from "./venue-meeting";
import type { FeatureOperation, FeaturePreview, VenueFeature } from "./venue-features";
import type { PendingSpaceReport, SpaceReportReply } from "./venue-spatial-review";
import type { PendingReview, ReviewPage, ReviewReply } from './venue-review-version';
import type { HistoryDirection, HistoryPage } from './venue-history';
import type { FixedTemplate, TemplateDetail, TemplateFeature, TemplateInstance, TemplateInstancePreview, TemplateObject, TemplateReconciliation,
  TemplateSaveCommand, TemplateSavePreview, TemplateSummary, TemplateVersion } from "./venue-templates";

/** Editable dimensions in declared metres. The form cannot claim a surveyed source. */
export type RoomInput = {
  name: string;
  width: number;
  depth: number;
  height: number;
  source: { kind: "SYNTHETIC" | "USER_UNVERIFIED"; detail: string };
};

export type VenueRoom = Omit<RoomInput, "source"> & {
  roomId: string;
  source: { kind: RoomInput["source"]["kind"] | "SURVEYED"; detail: string };
};

export type EntityKind = "ROUND_TABLE" | "LONG_TABLE" | "U_SHAPE" | "CLASSROOM" | "THEATER" | "STAGE" | "SCREEN" | "PODIUM" | "VIP_SOFA" | "AV_BOOTH" | "CAMERA_SPOT" | "RECEPTION_DESK";
export type PresetSlot = Readonly<{ slot: string; code: string; x: number; z: number }>;
export type ObjectPreset = Readonly<{
  templateVersionId: string; kind: EntityKind; name: string;
  width: number; depth: number; height: number; slots: readonly PresetSlot[];
}>;
export type VenueEntity = Readonly<Omit<ObjectPreset, "slots"> & {
  entityId: string; x: number; z: number; rotationY: number; assetVersionId: string | null; locked: boolean;
  anchors: readonly (PresetSlot & { seatId: string; anchorId: string; locked: boolean })[];
  numbering?: { prefix: string; start: number };
}>;

export type DraftState = {
  draftId: string;
  revision: number;
  history?: { undo: HistoryItem | null; redo: HistoryItem | null };
  document: {
    schemaVersion: 2;
    sceneId: string;
    coordinateSystem: "Y_UP_METERS";
    origin: "NORTHWEST_FLOOR";
    room: VenueRoom;
    entities: readonly VenueEntity[];
    features: readonly VenueFeature[];
    templateBindings?: readonly { templateId: string; targetEntityId: string | null; version: number }[];
  };
};
export type HistoryItem = Readonly<{ commandId: string; label: string }>;

export type DraftSummary = { draftId: string; revision: number; roomName: string };
export type EventSummary = { eventId: string; name: string; canEdit: boolean };
/** Null baseRevision means new draft; both stable request IDs are reused across retries. */
export type PendingRoomCommand = Readonly<{
  eventId: string;
  draftId: string;
  commandId: string;
  baseRevision: number | null;
  room: RoomInput;
}>;
export type PlacementInput = { preset: ObjectPreset; x: number; z: number; rotationY?: number; template?: FixedTemplate };
export type PendingPlacement = Readonly<{
  eventId: string; draftId: string; commandId: string; baseRevision: number; placement: Readonly<PlacementInput>;
}>;
/** Business pose: coordinates in metres and right-handed yaw in radians. */
export type ObjectPose = { name: string; x: number; z: number; rotationY: number };
export type PendingTransform = Readonly<{
  eventId: string; draftId: string; commandId: string; baseRevision: number;
  entityId: string; transform: Readonly<ObjectPose>;
}>;
export type TableInput = {
  width: number; depth: number; seatsA: number; seatsB: number; numberPrefix: string; numberStart: number;
};
export type TablePreview = Readonly<{
  baseRevision: number; width: number; depth: number; slots: readonly PresetSlot[];
  retained: number; added: number; removed: number;
}>;
export type PendingTable = Readonly<{
  eventId: string; draftId: string; commandId: string; baseRevision: number;
  entityId: string; table: Readonly<TableInput>;
}>;
type PendingEditIdentity = Readonly<{ eventId: string; draftId: string; commandId: string; baseRevision: number }>;
export type PendingDelete = PendingEditIdentity & { readonly remove: string };
export type PendingHistory = PendingEditIdentity & {
  readonly history: HistoryItem;
  readonly undo: boolean;
  /**
   * 显式检查点使用独立的原子恢复命令；缺省保持旧单步请求及其幂等摘要。
   */
  readonly restoreTo?: true;
};
export type PendingBatch = PendingEditIdentity & { readonly sourceRevision?: number; readonly batch: ReturnType<typeof batchInput> };
export type PendingMeeting = PendingEditIdentity & { readonly meeting: Readonly<MeetingInput>; readonly density: MeetingDensity | null };
export type PendingTemplateRoom = Omit<PendingRoomCommand, "baseRevision"> & Readonly<{
  baseRevision: null; roomTemplate: FixedTemplate; objects: readonly TemplateObject[]; features: readonly TemplateFeature[];
  featureCount: number; templateName: string;
}>;
export type PendingTemplateInstance = PendingEditIdentity & { readonly reconciliation: TemplateReconciliation };
export type PendingFeature = PendingEditIdentity & { readonly spaceFeature: FeatureOperation };
export type PendingVenueCommand = PendingRoomCommand | PendingPlacement | PendingTransform | PendingTable | PendingDelete | PendingHistory | PendingBatch | PendingMeeting | PendingTemplateRoom | PendingTemplateInstance | PendingFeature;

export type ShowcaseCase = Readonly<{
  caseKey: string;
  eventId: string;
  title: string;
  scaleBadge: string;
  seatCount: number;
  width: number;
  depth: number;
  height: number;
  description: string;
}>;

type CommandResult = { commandId: string; state: DraftState };

export class VenueHttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/**
 * Same-origin transport shared by dev and build previews. It never retries automatically:
 * the editing session must retain the command and explicitly look up an ambiguous outcome.
 */
/** 验证页可注入仅本会话使用的传输层，正式入口仍走浏览器请求。 */
export function venueDraftApi(authorization: string, transport: ApiTransport = getApiTransport()) {
  const root = "/api/v2/events";
  const draftsPath = (eventId: string) => `${root}/${encodeURIComponent(eventId)}/scene-drafts`;
  const draftPath = (eventId: string, draftId: string) => `${draftsPath(eventId)}/${encodeURIComponent(draftId)}`;
  const templatesPath = (eventId: string) => `${root}/${encodeURIComponent(eventId)}/venue-templates`;
  const tableBody = ({ commandId, baseRevision, entityId, table }: PendingTable) =>
    ({ type: "ConfigureTable", commandId, baseRevision, entityId, table });
  const batchBody = ({ commandId, baseRevision, batch, sourceRevision }: PendingBatch) =>
    ({ type: "BatchObjects", commandId, baseRevision, batch, ...(sourceRevision === undefined ? {} : { sourceRevision }) });
  const meetingBody = ({ commandId, baseRevision, meeting, density }: PendingMeeting) =>
    ({ type: "GenerateMeetingLayout", commandId, baseRevision, layout: meeting, density });
  const instanceBody = ({ commandId, baseRevision, reconciliation }: PendingTemplateInstance) =>
    ({ commandId, baseRevision, ...reconciliation });
  const featureBody = ({ commandId, baseRevision, spaceFeature }: PendingFeature) => ({ commandId, baseRevision, ...spaceFeature });

  async function request<T>(url: string, body?: object, commandId?: string): Promise<T> {
    const response = await transport(url, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: authorization,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(commandId ? { "Idempotency-Key": commandId } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null) as { code?: string; message?: string } | null;
      throw new VenueHttpError(response.status, error?.code || "SERVICE_ERROR", error?.message || "服务请求未完成");
    }
    return await response.json() as T;
  }

  return {
    events: () => request<EventSummary[]>(root),
    drafts: (eventId: string) => request<DraftSummary[]>(draftsPath(eventId)),
    showcaseCases: (eventId: string) => request<ShowcaseCase[]>(`${root}/${encodeURIComponent(eventId)}/showcase-cases`),
    createShowcaseDraft: (eventId: string, caseKey: string, name?: string) =>
      request<{ draftId: string; caseKey: string; eventId: string }>(
        `${root}/${encodeURIComponent(eventId)}/showcase-drafts`,
        name ? { caseKey, name } : { caseKey },
      ),
    createSeatingPlanFromDraft: (
      eventId: string,
      input: { planId: string; commandId: string; draftId: string; name: string },
      carryOverAssignments = false,
      sourcePlanId?: string,
    ) => {
      const params = new URLSearchParams();
      if (carryOverAssignments) params.set("carryOverAssignments", "true");
      if (sourcePlanId?.trim()) params.set("sourcePlanId", sourcePlanId.trim());
      const query = params.toString();
      return request<{ commandId: string; state: { planId: string; planRevision: number; name: string } }>(
        `${root}/${encodeURIComponent(eventId)}/plans${query ? `?${query}` : ""}`,
        input,
        input.commandId,
      );
    },
    publishSeatingRelease: (eventId: string, input: { releaseId: string; commandId: string; planId: string; baseRevision: number; name: string }) =>
      request<{ summary: { releaseId: string; versionNumber: number; name: string; seatCount: number; assignedCount: number } }>(
        `${root}/${encodeURIComponent(eventId)}/releases`,
        input,
        input.commandId,
      ),
    presets: (eventId: string) => request<ObjectPreset[]>(`${root}/${encodeURIComponent(eventId)}/object-presets`),
    load: (eventId: string, draftId: string) => request<DraftState>(draftPath(eventId, draftId)),
    /**
     * 历史页绑定当前确认修订，分页标记只透传，不在浏览器计算或舍入位置。
     */
    historyPage: (eventId: string, draftId: string, revision: number, direction: HistoryDirection, boundary?: string) => {
      const query = new URLSearchParams({ revision: String(revision), direction });
      if (boundary !== undefined) query.set('boundary', boundary);
      return request<HistoryPage>(`${draftPath(eventId, draftId)}/history?${query}`);
    },
    reviewVersions: (eventId: string, draftId: string, before?: number) => request<ReviewPage>(
      `${draftPath(eventId, draftId)}/review-versions${before ? `?beforeVersion=${before}` : ''}`),
    reviewVersion: (eventId: string, draftId: string, reviewId: string) => request<ReviewReply>(
      `${draftPath(eventId, draftId)}/review-versions/${encodeURIComponent(reviewId)}`),
    createReview: ({ eventId, draftId, commandId, baseRevision, name }: PendingReview) => request<ReviewReply>(
      `${draftPath(eventId, draftId)}/review-versions`, { commandId, baseRevision, name }, commandId),
    latestSpaceReport: (eventId: string, draftId: string) => request<SpaceReportReply>(`${draftPath(eventId, draftId)}/space-reports/latest`),
    runSpaceReport: ({ eventId, draftId, commandId, baseRevision }: PendingSpaceReport) => request<SpaceReportReply>(
      `${draftPath(eventId, draftId)}/space-reports`, { commandId, baseRevision }, commandId),
    previewTable: (command: PendingTable) => request<TablePreview>(
      `${draftPath(command.eventId, command.draftId)}/table-preview`, tableBody(command)),
    previewBatch: (command: PendingBatch) => request<BatchPreview>(
      `${draftPath(command.eventId, command.draftId)}/batch-preview`, batchBody(command)),
    previewMeeting: (command: PendingMeeting) => request<MeetingOptions>(
      `${draftPath(command.eventId, command.draftId)}/meeting-options`, meetingBody(command)),
    templates: (eventId: string) => request<TemplateSummary[]>(templatesPath(eventId)),
    template: (eventId: string, template: FixedTemplate) => request<TemplateDetail>(
      `${templatesPath(eventId)}/${encodeURIComponent(template.templateId)}/versions/${template.version}`),
    previewTemplateSave: ({ eventId, draftId, ...command }: TemplateSaveCommand) => request<TemplateSavePreview>(
      `${draftPath(eventId, draftId)}/template-save-preview`, command),
    saveTemplate: ({ eventId, draftId, ...command }: TemplateSaveCommand) => request<TemplateVersion>(
      `${draftPath(eventId, draftId)}/template-versions`, command, command.commandId),
    templateInstances: (eventId: string, draftId: string) => request<TemplateInstance[]>(
      `${draftPath(eventId, draftId)}/template-instances`),
    previewTemplateInstance: (command: PendingTemplateInstance) => request<TemplateInstancePreview>(
      `${draftPath(command.eventId, command.draftId)}/template-instance-preview`, instanceBody(command)),
    previewFeature: (command: PendingFeature) => request<FeaturePreview>(
      `${draftPath(command.eventId, command.draftId)}/space-feature-preview`, featureBody(command)),
    previewRoom: (command: PendingRoomCommand) => request<{ baseRevision: number }>(
      `${draftPath(command.eventId, command.draftId)}/room-preview`, {
        type: "ConfigureRoom", commandId: command.commandId, baseRevision: command.baseRevision, room: command.room,
      }),
    commit: (command: PendingVenueCommand) => {
      const { eventId, draftId, commandId, baseRevision } = command;
      const commands = `${draftPath(eventId, draftId)}/commands`;
      if ("roomTemplate" in command) {
        return request<CommandResult>(`${draftsPath(eventId)}/from-template`, {
          draftId, commandId, ...command.roomTemplate, roomName: command.room.name,
        }, commandId);
      }
      if ("placement" in command) {
        const { preset, x, z, template } = command.placement;
        if (template) return request<CommandResult>(commands, {
          type: "PlaceTableTemplate", commandId, baseRevision, ...template, x, z,
        }, commandId);
        return request<CommandResult>(commands, {
          type: "PlaceObject", commandId, baseRevision, templateVersionId: preset.templateVersionId, x, z,
        }, commandId);
      }
      if ("transform" in command) {
        return request<CommandResult>(commands, {
          type: "TransformObject", commandId, baseRevision, entityId: command.entityId, ...command.transform,
        }, commandId);
      }
      if ("table" in command) return request<CommandResult>(commands, tableBody(command), commandId);
      if ("batch" in command) return request<CommandResult>(commands, batchBody(command), commandId);
      if ("meeting" in command) return request<CommandResult>(commands, meetingBody(command), commandId);
      if ("reconciliation" in command) return request<CommandResult>(commands, instanceBody(command), commandId);
      if ("spaceFeature" in command) return request<CommandResult>(commands, featureBody(command), commandId);
      if ("remove" in command) {
        return request<CommandResult>(commands, {
          type: "DeleteObject", commandId, baseRevision, entityId: command.remove,
        }, commandId);
      }
      if ("history" in command) {
        if (command.restoreTo) return request<CommandResult>(commands, {
          type: 'RestoreDraftHistory', commandId, baseRevision, targetCommandId: command.history.commandId,
          direction: command.undo ? 'UNDO' : 'REDO',
        }, commandId);
        return request<CommandResult>(commands, {
          type: command.undo ? "UndoDraft" : "RedoDraft", commandId, baseRevision, targetCommandId: command.history.commandId,
        }, commandId);
      }
      return baseRevision === null
        ? request<CommandResult>(draftsPath(eventId), { draftId, commandId, room: command.room }, commandId)
        : request<CommandResult>(commands, { type: "ConfigureRoom", commandId, baseRevision, room: command.room }, commandId);
    },
    lookup: (command: PendingVenueCommand) => request<CommandResult>(
      `${draftPath(command.eventId, command.draftId)}/commands/${encodeURIComponent(command.commandId)}`),
  };
}
