import { getApiTransport, type ApiTransport } from "../../../shared/api-transport";
import type {
  CreateSeatingPlanInput,
  DraftSummary,
  EventSummary,
  PeoplePage,
  PublishSeatingReleaseInput,
  SeatLookupReply,
  SeatingPlanCommand,
  SeatingPlanCommandResult,
  SeatingPlanState,
  SeatingPlanSummary,
  SeatingReleaseDetail,
  SeatingReleaseList,
} from "../types/seating";

/**
 * 排座与 H5 服务错误；保留后端返回的权威修订及可重试标记，便于冲突重载与丢响应查回。
 */
export class SeatingHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly currentRevision: number | null = null,
    readonly retryable = false,
  ) {
    super(message);
  }
}

/**
 * 同源排座与发布态 API 客户端，严格对接 contracts/seating-h5-api-v2.openapi.json。
 * 不在底层悄悄重试写命令，所有断线或 503 交由调用方按 commandId 查回或显式原键重试。
 */
export function h5SeatingApi(authorization: string, transport: ApiTransport = getApiTransport()) {
  const root = "/api/v2/events";

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await transport(path, {
      ...init,
      headers: {
        Authorization: authorization,
        ...(init?.headers ?? {}),
      },
    });
    const text = await response.text();
    let payload: Record<string, unknown> | null = null;
    if (text) {
      try {
        payload = JSON.parse(text) as Record<string, unknown>;
      } catch {
        payload = null;
      }
    }
    if (!response.ok) {
      const code = typeof payload?.code === "string" ? payload.code : `HTTP_${response.status}`;
      const message = typeof payload?.message === "string" ? payload.message : `请求失败 (${response.status})`;
      const currentRevision = typeof payload?.currentRevision === "number" ? payload.currentRevision : null;
      const retryable = Boolean(payload?.retryable);
      throw new SeatingHttpError(response.status, code, message, currentRevision, retryable);
    }
    return payload as T;
  }

  return {
    listEvents: () => request<EventSummary[]>(root),
    listDrafts: (eventId: string) =>
      request<DraftSummary[]>(`${root}/${encodeURIComponent(eventId)}/scene-drafts`),
    listPeople: (eventId: string, q?: string, limit = 200) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (q && q.trim()) params.set("q", q.trim());
      return request<PeoplePage>(`${root}/${encodeURIComponent(eventId)}/people?${params.toString()}`);
    },
    listPlans: (eventId: string) =>
      request<SeatingPlanSummary[]>(`${root}/${encodeURIComponent(eventId)}/plans`),
    createPlan: (
      eventId: string,
      input: CreateSeatingPlanInput,
      options?: { carryOverAssignments?: boolean; sourcePlanId?: string },
    ) => {
      const params = new URLSearchParams();
      if (options?.carryOverAssignments) params.set("carryOverAssignments", "true");
      if (options?.sourcePlanId?.trim()) params.set("sourcePlanId", options.sourcePlanId.trim());
      const query = params.toString();
      return request<SeatingPlanCommandResult>(
        `${root}/${encodeURIComponent(eventId)}/plans${query ? `?${query}` : ""}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": input.commandId },
          body: JSON.stringify(input),
        },
      );
    },
    getPlanRules: (eventId: string, planId: string) =>
      request<{ ruleRevision: number }>(
        `${root}/${encodeURIComponent(eventId)}/plans/${encodeURIComponent(planId)}/rules`,
      ),
    addPerson: (
      eventId: string,
      input: {
        commandId: string;
        externalId: string;
        name: string;
        department: string;
        title: string;
        vipLevel: string;
        status: string;
        customFields: Readonly<Record<string, string>>;
      },
    ) =>
      request<{ commandId: string; person: import("../types/seating").PersonSummary }>(
        `${root}/${encodeURIComponent(eventId)}/people`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": input.commandId },
          body: JSON.stringify(input),
        },
      ),
    getPlan: (eventId: string, planId: string) =>
      request<SeatingPlanState>(`${root}/${encodeURIComponent(eventId)}/plans/${encodeURIComponent(planId)}`),
    executePlanCommand: (eventId: string, planId: string, command: SeatingPlanCommand) =>
      request<SeatingPlanCommandResult>(
        `${root}/${encodeURIComponent(eventId)}/plans/${encodeURIComponent(planId)}/commands`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": command.commandId },
          body: JSON.stringify(command),
        },
      ),
    lookupPlanCommand: (eventId: string, planId: string, commandId: string) =>
      request<SeatingPlanCommandResult>(
        `${root}/${encodeURIComponent(eventId)}/plans/${encodeURIComponent(planId)}/commands/${encodeURIComponent(commandId)}`,
      ),
    listReleases: (eventId: string) =>
      request<SeatingReleaseList>(`${root}/${encodeURIComponent(eventId)}/releases`),
    getActiveRelease: (eventId: string) =>
      request<SeatingReleaseDetail>(`${root}/${encodeURIComponent(eventId)}/releases/active`),
    getRelease: (eventId: string, releaseId: string) =>
      request<SeatingReleaseDetail>(`${root}/${encodeURIComponent(eventId)}/releases/${encodeURIComponent(releaseId)}`),
    publishRelease: (eventId: string, input: PublishSeatingReleaseInput) =>
      request<SeatingReleaseDetail>(`${root}/${encodeURIComponent(eventId)}/releases`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": input.commandId },
        body: JSON.stringify(input),
      }),
    staffSeatLookup: (eventId: string, q: string, releaseId?: string) => {
      const params = new URLSearchParams({ q: q.trim() });
      if (releaseId) params.set("releaseId", releaseId);
      return request<SeatLookupReply>(`${root}/${encodeURIComponent(eventId)}/staff-seat-lookup?${params.toString()}`);
    },
  };
}
