import { getApiTransport, type ApiTransport } from '../../../shared/api-transport';
import type { MigrationCommand, MigrationInput, MigrationPreview, MigrationReceipt, MigrationReview, MigrationSelection } from './template-migration';
import type { ImpactReport } from './template-impact';
import type { FieldChange, FieldConfirmation, FieldPreview, FieldReceipt } from './roster-field-change';
import { VenueHttpError } from '../venue/venue-draft-api';
import type {
  BuiltinSettings, BuiltinPreview,
  EventTemplateVersion,
  EventTemplatePreview,
  CreateTemplateEvent,
  CreatedTemplateEvent,
  SaveEventTemplate,
  PeoplePage,
  PersonSummary,
  RulePresetVersion,
  PlanRuleSetState,
  PlanState,
  PlanSummary,
  ReleaseList,
  ReleaseSummary,
  RuleSetV1,
  RuleValidationIssue,
  SavePlanRuleSetInput,
  SeatingCommand,
  SeatingCommandResult,
} from './seating-types';

export type SolverTaskStatus = 'FEASIBLE' | 'PARTIAL' | 'INFEASIBLE' | 'TIMEOUT';

export interface SolverTaskIssue {
  readonly person: PersonSummary;
  readonly category: string;
  readonly reason: string;
  readonly ruleId: string | null;
  readonly ruleIds: readonly string[];
}

export interface SolverTaskResult {
  readonly taskId: string;
  readonly status: SolverTaskStatus;
  readonly planRevision: number;
  readonly ruleRevision: number;
  readonly validated: boolean;
  readonly elapsedMs: number;
  readonly timedOut: boolean;
  readonly pairs: readonly { readonly personId: string; readonly seatId: string; readonly reason: string }[];
  readonly unseated: readonly SolverTaskIssue[];
  readonly relaxed: readonly SolverTaskIssue[];
}

/**
 * 新版桌面端排座 API 客户端，直接对接 `/api/v2/events/{eventId}`（SeatingController）。
 * 所有写操作均携带 `Idempotency-Key` 与 `baseRevision`，不自动重试模糊结果，由工作台显式查回。
 */
export function seatingApi(authorization: string, transport: ApiTransport = getApiTransport()) {
  const root = '/api/v2/events';

  async function request<T>(
    url: string,
    body?: object,
    commandId?: string,
    methodOverride?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    ruleRevision?: number,
  ): Promise<T> {
    const method = methodOverride ?? (body ? 'POST' : 'GET');
    const response = await transport(url, {
      method,
      headers: {
        Authorization: authorization,
        Accept: 'application/json',
        ...(ruleRevision === undefined ? {} : {'If-Rule-Revision':String(ruleRevision)}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(commandId ? { 'Idempotency-Key': commandId } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as {
        code?: string;
        message?: string;
      } | null;
      throw new VenueHttpError(
        response.status,
        payload?.code || 'SEATING_SERVICE_ERROR',
        payload?.message || '排座服务请求未完成',
      );
    }
    return await response.json() as T;
  }

  const eventRoot = (eventId: string) => `${root}/${encodeURIComponent(eventId)}`;

  /** 无来源活动的首场请求有单独的权限与回执范围。 */
  const builtinRoot = (event:string | undefined) => event === undefined
    ? '/api/v2/first-event' : eventRoot(event) + '/event-templates/builtin';

  return {
    firstEventAccess: () => request<{allowed:boolean}>(builtinRoot(undefined)),
    people: (eventId: string, query?: string, limit = 200) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (query?.trim()) params.set('q', query.trim());
      return request<PeoplePage>(`${eventRoot(eventId)}/people?${params}`);
    },
    plans: (eventId: string) => request<PlanSummary[]>(`${eventRoot(eventId)}/plans`),
    plan: (eventId: string, planId: string) =>
      request<PlanState>(`${eventRoot(eventId)}/plans/${encodeURIComponent(planId)}`),
    createPlan: (
      eventId: string,
      input: { planId: string; commandId: string; draftId: string; name: string },
      carryOverAssignments = false,
      sourcePlanId?: string,
    ) => {
      const params = new URLSearchParams();
      if (carryOverAssignments) params.set('carryOverAssignments', 'true');
      if (sourcePlanId?.trim()) params.set('sourcePlanId', sourcePlanId.trim());
      const query = params.toString();
      return request<SeatingCommandResult>(
        `${eventRoot(eventId)}/plans${query ? `?${query}` : ''}`,
        input,
        input.commandId,
      );
    },
    executeCommand: (eventId: string, planId: string, command: SeatingCommand) =>
      request<SeatingCommandResult>(
        `${eventRoot(eventId)}/plans/${encodeURIComponent(planId)}/commands`,
        command,
        command.commandId,
      ),
    commandResult: (eventId: string, planId: string, commandId: string) =>
      request<SeatingCommandResult>(
        `${eventRoot(eventId)}/plans/${encodeURIComponent(planId)}/commands/${encodeURIComponent(commandId)}`,
      ),
    releaseSnapshot: async (eventId: string, releaseId: string) =>
      request<{
        summary: ReleaseSummary;
        document: PlanState['document'];
        people: PlanState['people'];
        assignments: PlanState['assignments'];
        seatStates: PlanState['seatStates'];
        ruleBasis?: {
          ruleRevision: number; ruleSet: RuleSetV1; issues: readonly RuleValidationIssue[];
        } | null;
      }>(eventRoot(eventId) + '/releases/' + encodeURIComponent(releaseId)),
    releaseBasis: async (eventId: string, releaseId: string) => {
      const snapshot = await request<{ruleBasis?: {
        ruleRevision: number; ruleSet: RuleSetV1; issues: readonly RuleValidationIssue[];
      } | null}>(eventRoot(eventId) + '/releases/' + encodeURIComponent(releaseId));
      return snapshot.ruleBasis ?? null;
    },
    releases: (eventId: string) => request<ReleaseList>(`${eventRoot(eventId)}/releases`),
    activateRelease: (eventId: string, releaseId: string) =>
      request<ReleaseList>(
        `${eventRoot(eventId)}/releases/${encodeURIComponent(releaseId)}/activate`,
        {},
        undefined,
        'POST',
      ),
    publishRelease: (
      eventId: string,
      input: { releaseId: string; commandId: string; planId: string; baseRevision: number; name: string },
      ruleRevision?: number,
    ) =>
      request<{ summary: ReleaseSummary }>(
        `${eventRoot(eventId)}/releases`,
        input,
        input.commandId,
        'POST',
        ruleRevision,
      ),
    reviewMigration: (eventId:string, planId:string, selection:MigrationSelection) =>
      request<MigrationReview>(eventRoot(eventId) + '/plans/' + encodeURIComponent(planId)
        + '/template-impact/review',selection),
    applyMigration: (eventId:string, planId:string, command:MigrationCommand) =>
      request<MigrationReceipt>(eventRoot(eventId) + '/plans/' + encodeURIComponent(planId)
        + '/template-impact/apply',command,command.commandId),
    previewMigration: (eventId:string, planId:string, input:MigrationInput) =>
      request<MigrationPreview>(eventRoot(eventId) + '/plans/' + encodeURIComponent(planId)
        + '/template-impact/preview',input),
    templateImpact: (eventId:string, planId:string, version?:number) =>
      request<ImpactReport>(eventRoot(eventId) + '/plans/' + encodeURIComponent(planId)
        + '/template-impact' + (version === undefined ? '' : '?version=' + version)),
    previewBuiltin: (eventId: string | undefined, settings: BuiltinSettings) =>
      request<BuiltinPreview>(builtinRoot(eventId) + '/preview', settings),
    createBuiltin: (eventId: string | undefined, settings: BuiltinSettings, candidate: CreateTemplateEvent) =>
      request<CreatedTemplateEvent>(builtinRoot(eventId) + '/create',
        {settings,candidate}, candidate.commandId),
    createBlankEvent: (input: {
      commandId: string;
      eventName: string;
      roomName?: string;
      width?: number;
      depth?: number;
      height?: number;
    }) =>
      request<CreatedTemplateEvent>(
        `${root}/blank`,
        input,
        input.commandId,
        'POST',
      ),
    eventTemplates: (eventId: string) =>
      request<EventTemplateVersion[]>(eventRoot(eventId) + '/event-templates'),
    createTemplateEvent: (eventId: string, input: CreateTemplateEvent) =>
      request<CreatedTemplateEvent>(eventRoot(eventId) + '/event-templates/create', input, input.commandId),
    previewEventTemplate: (eventId: string, name: string, version: number) =>
      request<EventTemplatePreview>(eventRoot(eventId) + '/event-templates/preview', {name, version}),
    saveEventTemplate: (eventId: string, input: SaveEventTemplate) =>
      request<EventTemplateVersion>(eventRoot(eventId) + '/event-templates', input, input.commandId),
    rulePresets: (eventId: string) =>
      request<readonly RulePresetVersion[]>(eventRoot(eventId) + '/rule-presets'),
    savePreset: (eventId: string, planId: string, input: {
      commandId: string; name: string; baseVersion: number; ruleSet: RuleSetV1;
    }) => request<RulePresetVersion>(
      eventRoot(eventId) + '/plans/' + encodeURIComponent(planId) + '/rule-presets', input, input.commandId),
    previewField: (event: string, change: FieldChange) =>
      request<FieldPreview>(eventRoot(event) + '/person-fields/preview', change),
    confirmField: (event: string, command: FieldConfirmation) =>
      request<FieldReceipt>(eventRoot(event) + '/person-fields', command, command.commandId),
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
    ) => request<{ commandId: string; person: PersonSummary }>(
      eventRoot(eventId) + '/people',
      input,
      input.commandId,
    ),
    updatePerson: (
      eventId: string,
      personId: string,
      input: {
        commandId: string;
        externalId: string;
        name: string;
        department: string;
        title: string;
        vipLevel: string;
        status: string;
        customFields?: Readonly<Record<string, string>>;
      },
    ) => request<{ commandId: string; person: PersonSummary; removedAssignmentCount: number }>(
      `${eventRoot(eventId)}/people/${encodeURIComponent(personId)}`,
      input,
      input.commandId,
      'PATCH',
    ),
    deletePerson: (eventId: string, personId: string) =>
      request<{ deleted: boolean; personId: string; removedAssignmentCount: number }>(
        `${eventRoot(eventId)}/people/${encodeURIComponent(personId)}`,
        undefined,
        undefined,
        'DELETE',
      ),
    batchImportPeople: (
      eventId: string,
      input: {
        commandId: string;
        mode: 'skip' | 'upsert';
        items: readonly {
          externalId: string;
          name: string;
          department: string;
          title: string;
          vipLevel: string;
          status: string;
          customFields?: Readonly<Record<string, string>>;
        }[];
      },
    ) => request<{
      commandId: string;
      createdCount: number;
      updatedCount: number;
      skippedCount: number;
      people: readonly PersonSummary[];
    }>(
      `${eventRoot(eventId)}/people/batch`,
      input,
      input.commandId,
      'POST',
    ),
    getPlanRules: (eventId: string, planId: string) =>
      request<PlanRuleSetState>(`${eventRoot(eventId)}/plans/${encodeURIComponent(planId)}/rules`),
    savePlanRules: (eventId: string, planId: string, input: SavePlanRuleSetInput) =>
      request<PlanRuleSetState>(
        `${eventRoot(eventId)}/plans/${encodeURIComponent(planId)}/rules`,
        input,
        input.commandId,
        'PUT',
      ),
    validatePlanRules: (eventId: string, planId: string, ruleSet: RuleSetV1) =>
      request<{ issues: readonly RuleValidationIssue[] }>(
        `${eventRoot(eventId)}/plans/${encodeURIComponent(planId)}/rules/validate`,
        { ruleSet },
        undefined,
        'POST',
      ),
    createSolverTask: (
      eventId: string,
      planId: string,
      input: {
        baseRevision?: number;
        ruleRevision?: number;
        clearUnlocked?: boolean;
        limit?: number;
        timeoutMs?: number;
        rules?: readonly unknown[];
      },
    ) =>
      request<SolverTaskResult>(
        `${eventRoot(eventId)}/plans/${encodeURIComponent(planId)}/solver-tasks`,
        input,
        undefined,
        'POST',
      ),
    getSolverTask: (eventId: string, planId: string, taskId: string) =>
      request<SolverTaskResult>(
        `${eventRoot(eventId)}/plans/${encodeURIComponent(planId)}/solver-tasks/${encodeURIComponent(taskId)}`,
      ),
  };
}
