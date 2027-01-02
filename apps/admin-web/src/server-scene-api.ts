import { getApiTransport, type ApiTransport } from "../../shared/api-transport";
import type { State, Command, Result } from "./server-scene-core";
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}
export function sceneApi(credentials: string, transport: ApiTransport = getApiTransport()) {
  const path = "/api/v1/events/golden-event/scene-drafts/draft-1";
  async function request<T>(suffix = "", command?: Command): Promise<T> {
    const response = await transport(path + suffix, {
      method: command ? "POST" : "GET",
      headers: {
        Authorization: `Basic ${credentials}`,
        ...(command
          ? {
              "Content-Type": "application/json",
              "Idempotency-Key": command.commandId,
            }
          : {}),
      },
      body: command ? JSON.stringify(command) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    const body = await response.json();
    if (!response.ok)
      throw new ApiError(response.status, body.code || "SERVICE_ERROR");
    return body;
  }
  return {
    load: () => request<State>(),
    commit: (c: Command) => request<Result>("/commands", c),
    result: (id: string) =>
      request<Result>("/commands/" + encodeURIComponent(id)),
  };
}
