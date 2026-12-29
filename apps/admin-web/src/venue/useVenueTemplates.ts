import { createUuid } from "../../../shared/uuid";
import { ref, shallowRef, type Ref } from "vue";
import { VenueHttpError, type DraftState, type EventSummary, type VenueEntity, type venueDraftApi } from "./venue-draft-api";
import {
  validTemplateName, type TemplateDetail, type TemplateKind, type TemplateSaveCommand, type TemplateSaveInput,
  type TemplateSavePreview, type TemplateSummary,
} from "./venue-templates";

type Dependencies = {
  api: () => ReturnType<typeof venueDraftApi> | undefined;
  event: Readonly<Ref<EventSummary | undefined>>;
  state: Readonly<Ref<DraftState | undefined>>;
  selectedEntity: Readonly<Ref<VenueEntity | undefined>>;
  available: () => boolean;
  acceptReload: (next: DraftState) => void;
  report: (message: string) => void;
};
const tableKinds: readonly string[] = ["ROUND_TABLE", "LONG_TABLE", "U_SHAPE", "CLASSROOM", "THEATER"];

/** 模板保存与草稿编辑各自持有命令；库打开时固定活动，保存结果未知时固定原请求。 */
export function useVenueTemplates(deps: Dependencies) {
  const view = ref<"library" | "save">();
  const busy = ref(false);
  const error = ref("");
  const phase = ref<"ready" | "conflict" | "unknown">("ready");
  const list = shallowRef<TemplateSummary[]>([]);
  const detail = shallowRef<TemplateDetail>();
  const roomName = ref("");
  const choice = shallowRef<TemplateSummary>();
  const input = shallowRef<TemplateSaveInput>({ name: "", templateId: null });
  const saveKind = ref<TemplateKind>("ROOM");
  const preview = shallowRef<TemplateSavePreview>();
  let sourceEntityId: string | null = null;
  let pending: TemplateSaveCommand | undefined;

  async function run(work: () => Promise<void>, fallback: string) {
    if (busy.value) return;
    busy.value = true;
    error.value = "";
    try {
      await work();
    } catch (cause) {
      error.value = cause instanceof VenueHttpError ? cause.message : fallback;
    } finally {
      busy.value = false;
    }
  }

  async function open() {
    const client = deps.api(), event = deps.event.value;
    if (!client || !event || !deps.available() || view.value) return;
    view.value = "library";
    list.value = [];
    detail.value = choice.value = undefined;
    roomName.value = "";
    phase.value = "ready";
    await run(async () => { list.value = await client.templates(event.eventId); }, "无法读取模板库，请重试。");
  }

  function close() {
    if (busy.value || phase.value === "unknown") return;
    error.value = "";
    if (view.value === "save") {
      phase.value = "ready";
      preview.value = pending = undefined;
      view.value = "library";
    } else {
      view.value = undefined;
    }
  }

  async function select(templateId: string, version?: number) {
    const client = deps.api(), event = deps.event.value;
    if (view.value !== "library" || !client || !event || busy.value) return;
    const header = list.value.find(item => item.templateId === templateId);
    if (!header) return;
    choice.value = header;
    detail.value = undefined;
    await run(async () => {
      detail.value = await client.template(event.eventId, { templateId, version: version ?? header.latestVersion });
      roomName.value = detail.value.snapshot.room?.name ?? "";
    }, "无法读取该版本，请重试。");
  }

  function startSave(kind: TemplateKind) {
    if (view.value !== "library" || busy.value || !deps.event.value?.canEdit || !deps.state.value) return;
    const selected = deps.selectedEntity.value;
    if (kind === "TABLE" && (!selected || !tableKinds.includes(selected.kind))) return;
    sourceEntityId = kind === "TABLE" ? selected!.entityId : null;
    input.value = { name: "", templateId: null };
    saveKind.value = kind;
    preview.value = pending = undefined;
    phase.value = "ready";
    error.value = "";
    view.value = "save";
  }

  function update(next: TemplateSaveInput) {
    if (busy.value || phase.value !== "ready" || preview.value) return;
    input.value = { ...next };
    error.value = "";
  }

  function back() {
    if (busy.value || phase.value !== "ready") return;
    preview.value = pending = undefined;
    error.value = "";
  }

  async function previewSave() {
    const client = deps.api(), event = deps.event.value, state = deps.state.value;
    const { name, templateId } = input.value;
    if (view.value !== "save" || busy.value || phase.value !== "ready" || preview.value
        || !client || !event?.canEdit || !state || !validTemplateName(name)) return;
    const template = list.value.find(item => item.templateId === templateId && item.kind === saveKind.value);
    if (templateId && !template) return;
    const command: TemplateSaveCommand = {
      eventId: event.eventId, draftId: state.draftId, commandId: createUuid(), baseRevision: state.revision,
      kind: saveKind.value, entityId: sourceEntityId, name: name.trim(), templateId, expectedLatestVersion: template?.latestVersion ?? null,
    };
    await run(async () => {
      try {
        preview.value = await client.previewTemplateSave(command);
        pending = command;
      } catch (cause) {
        if (cause instanceof VenueHttpError && cause.status === 409) phase.value = "conflict";
        if (cause instanceof VenueHttpError && cause.status >= 500) {
          error.value = "无法读取保存预览，请重试。";
          return;
        }
        throw cause;
      }
    }, "无法读取保存预览，请重试。");
  }

  async function confirmSave() {
    const client = deps.api(), command = pending;
    if (!client || !command || !preview.value || busy.value || phase.value === "conflict") return;
    await run(async () => {
      let saved;
      try {
        saved = await client.saveTemplate(command);
      } catch (cause) {
        if (!(cause instanceof VenueHttpError) || cause.status >= 500) {
          phase.value = "unknown";
          error.value = "保存结果待确认，请使用原请求重试。";
          return;
        }
        if (phase.value === "unknown" && !["REVISION_CONFLICT", "TEMPLATE_VERSION_CONFLICT", "IDEMPOTENCY_KEY_REUSED"].includes(cause.code)) {
          error.value = "本次重试被拒绝，之前的保存结果仍待确认。";
          return;
        }
        preview.value = pending = undefined;
        phase.value = cause.status === 409 ? "conflict" : "ready";
        throw cause;
      }
      const header = { templateId: saved.templateId, kind: saved.kind, name: saved.name, latestVersion: saved.version };
      list.value = [...list.value.filter(item => item.templateId !== saved.templateId), header];
      preview.value = pending = undefined;
      phase.value = "ready";
      view.value = "library";
      choice.value = header;
      detail.value = undefined;
      deps.report(`已保存模板「${saved.name}」v${saved.version}，草稿不变。`);
      const [headers, exact] = await Promise.all([client.templates(command.eventId), client.template(command.eventId, headerVersion(header))]);
      list.value = headers;
      choice.value = headers.find(item => item.templateId === saved.templateId) ?? header;
      detail.value = exact;
      roomName.value = exact.snapshot.room?.name ?? "";
    }, "模板已保存，但未能读取版本详情。");
  }

  async function reload() {
    const client = deps.api(), event = deps.event.value, state = deps.state.value;
    if (!client || !event || !state || phase.value !== "conflict") return;
    await run(async () => {
      const [next, headers] = await Promise.all([client.load(event.eventId, state.draftId), client.templates(event.eventId)]);
      deps.acceptReload(next);
      list.value = headers;
      preview.value = pending = undefined;
      phase.value = "ready";
    }, "无法加载最新草稿和模板版本。");
  }

  function dismissForUse() {
    if (view.value !== "library" || busy.value || !detail.value) return false;
    view.value = undefined;
    return true;
  }

  /** 返回的是已经选定的不可变版本，无需重新取得最新版本来替换它。 */
  function returnToLibrary() {
    if (!busy.value && detail.value) view.value = "library";
  }

  return { view, busy, error, phase, list, detail, choice, roomName, input, saveKind, preview,
    open, close, select, startSave, update, back, previewSave, confirmSave, reload, dismissForUse, returnToLibrary };
}

function headerVersion(header: TemplateSummary) {
  return { templateId: header.templateId, version: header.latestVersion };
}
