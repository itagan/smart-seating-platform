import { computed, ref, shallowRef } from "vue";
import {
  venueDraftApi, VenueHttpError,
  type DraftState, type DraftSummary, type EventSummary, type PendingRoomCommand, type RoomInput,
} from "./venue-draft-api";

const blankRoom = (): RoomInput => ({
  name: "合成会议厅", width: 18, depth: 12.5, height: 4.5,
  source: { kind: "SYNTHETIC", detail: "工程合成尺寸，非实测场地" },
});

function authorization(user: string, password: string) {
  const bytes = new TextEncoder().encode(`${user}:${password}`);
  return `Basic ${btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""))}`;
}

/** Return the first actionable input issue; server-side validation remains authoritative. */
function roomInputIssue(room: RoomInput) {
  const validRange = (n: number, max: number) => Number.isFinite(n) && n >= 1 && n <= max;
  if (!room.name.trim() || Array.from(room.name).length > 80) return "请输入 1–80 字的房间名称。";
  if (!validRange(room.width, 200)) return "房间宽度须为 1–200 米。";
  if (!validRange(room.depth, 200)) return "房间进深须为 1–200 米。";
  if (!validRange(room.height, 30)) return "房间高度须为 1–30 米。";
  if (!room.source.detail.trim() || Array.from(room.source.detail).length > 240) return "请填写 1–240 字的尺寸来源说明。";
  return "";
}

/**
 * Coordinates one desktop draft session. Form input is mutable; the preview freezes a
 * command; state changes only after Java acknowledges or returns that exact command.
 * Credentials remain in this composable's closure and are cleared at sign-out.
 */
export function useVenueDraft() {
  let client: ReturnType<typeof venueDraftApi> | undefined;
  const signedIn = ref(false);
  const events = shallowRef<EventSummary[]>([]);
  const drafts = shallowRef<DraftSummary[]>([]);
  const event = shallowRef<EventSummary>();
  const state = shallowRef<DraftState>();
  const form = ref(blankRoom());
  const editMode = ref<"create" | "configure">();
  const candidate = shallowRef<PendingRoomCommand>();
  const phase = ref<"ready" | "unknown" | "conflict">("ready");
  const busy = ref(false);
  const error = ref("");
  const message = ref("");
  const previewIssue = computed(() => roomInputIssue(form.value));
  const canPreview = computed(() => !!event.value?.canEdit && !previewIssue.value &&
    !busy.value && !candidate.value && phase.value === "ready");
  // Opening another event while editing could silently discard input or lose an unknown command.
  const lockedNavigation = computed(() => busy.value || !!editMode.value);

  async function run(work: () => Promise<void>) {
    if (busy.value) return;
    busy.value = true;
    error.value = "";
    try {
      await work();
    } catch (cause) {
      error.value = cause instanceof VenueHttpError ? cause.message : "无法连接会场服务，请重试";
    } finally {
      busy.value = false;
    }
  }

  async function signIn(user: string, password: string) {
    await run(async () => {
      const nextClient = venueDraftApi(authorization(user.trim(), password));
      const list = await nextClient.events();
      client = nextClient;
      events.value = list;
      signedIn.value = true;
      message.value = list.length ? "选择一个活动开始建房或打开草稿。" : "当前账户暂无可访问活动。";
    });
  }

  function signOut() {
    if (lockedNavigation.value) return;
    client = undefined;
    signedIn.value = false;
    events.value = [];
    drafts.value = [];
    event.value = state.value = undefined;
    error.value = message.value = "";
  }

  async function chooseEvent(eventId: string) {
    if (!client || lockedNavigation.value) return;
    const next = events.value.find(item => item.eventId === eventId);
    if (!next) return;
    await run(async () => {
      drafts.value = await client!.drafts(next.eventId);
      event.value = next;
      state.value = undefined;
      message.value = drafts.value.length ? "可打开已保存的会场草稿。" : "该活动还没有会场草稿。";
    });
  }

  async function openDraft(draftId: string) {
    if (!client || !event.value || lockedNavigation.value) return;
    await run(async () => {
      state.value = await client!.load(event.value!.eventId, draftId);
      message.value = `已从服务端加载修订 ${state.value.revision}。`;
    });
  }

  function start(mode: "create" | "configure") {
    if (!event.value?.canEdit || lockedNavigation.value) return;
    if (mode === "configure") {
      const document = state.value?.document;
      if (!document || document.entities.length || document.features.length) return;
      const { name, width, depth, height, source } = document.room;
      const { kind, detail } = source;
      if (kind === "SURVEYED") return;
      form.value = { name, width, depth, height, source: { kind, detail } };
    } else {
      form.value = blankRoom();
    }
    editMode.value = mode;
    phase.value = "ready";
    error.value = "";
    message.value = "";
  }

  /** A preview copies input and allocates the IDs needed to recover a lost create response. */
  function preview() {
    if (!canPreview.value || !editMode.value || !event.value) return;
    const existing = editMode.value === "configure" ? state.value : undefined;
    if (editMode.value === "configure" && !existing) return;
    const room = form.value;
    candidate.value = {
      eventId: event.value.eventId,
      draftId: existing?.draftId ?? crypto.randomUUID(),
      commandId: crypto.randomUUID(),
      baseRevision: existing?.revision ?? null,
      room: { ...room, source: { ...room.source } },
    };
    error.value = "";
    message.value = "预览未写入数据库，请核对后确认。";
  }

  function cancelPreview() {
    if (busy.value || phase.value === "unknown") return;
    candidate.value = undefined;
    message.value = "已取消预览，服务端草稿不变。";
  }

  function cancelEdit() {
    if (busy.value || phase.value === "unknown") return;
    candidate.value = undefined;
    editMode.value = undefined;
    phase.value = "ready";
    error.value = "";
    message.value = "已结束编辑，未保存的输入已清除。";
  }

  function accept(next: DraftState) {
    state.value = next;
    const summary = { draftId: next.draftId, revision: next.revision, roomName: next.document.room.name };
    drafts.value = [...drafts.value.filter(item => item.draftId !== next.draftId), summary];
    candidate.value = undefined;
    editMode.value = undefined;
    phase.value = "ready";
    message.value = `已保存到服务端 · 修订 ${next.revision}。`;
  }

  /** Commit or replay the frozen payload. An ambiguous network result does not release the editing fence. */
  async function submit() {
    const pending = candidate.value;
    if (!pending || !client || phase.value === "conflict") return;
    await run(async () => {
      try {
        accept((await client!.commit(pending)).state);
      } catch (cause) {
        if (!(cause instanceof VenueHttpError) || cause.status >= 500) {
          phase.value = "unknown";
          error.value = "保存结果未知。先查回；如需重试，将使用同一条命令。";
          return;
        }
        // A rejected retry cannot prove that a previously uncertain request did not commit.
        if (phase.value === "unknown" && !["REVISION_CONFLICT", "DRAFT_ALREADY_EXISTS", "IDEMPOTENCY_KEY_REUSED"].includes(cause.code)) {
          error.value = "本次重试被拒绝，之前的保存结果仍待查回。";
          return;
        }
        candidate.value = undefined;
        phase.value = cause.code === "REVISION_CONFLICT" ? "conflict" : "ready";
        error.value = cause.message;
        message.value = "";
      }
    });
  }

  /** A lookup 404 is inconclusive: the original write could still be in flight. */
  async function lookup() {
    const pending = candidate.value;
    if (!pending || !client || phase.value !== "unknown") return;
    await run(async () => {
      try {
        accept((await client!.lookup(pending)).state);
      } catch (cause) {
        if (cause instanceof VenueHttpError && cause.status === 404) {
          error.value = "尚未查到已接纳的命令，可继续查回或使用原命令重试。";
          return;
        }
        throw cause;
      }
    });
  }

  /** Refresh the confirmed baseline without overwriting the operator’s uncommitted form. */
  async function reloadForReview() {
    if (!state.value || !event.value || !client || phase.value !== "conflict") return;
    await run(async () => {
      state.value = await client!.load(event.value!.eventId, state.value!.draftId);
      phase.value = "ready";
      message.value = `已加载修订 ${state.value.revision}，输入仍保留，请重新预览。`;
    });
  }

  return {
    signedIn, events, drafts, event, state, form, editMode, candidate, phase, busy, error, message,
    canPreview, previewIssue, lockedNavigation, signIn, signOut, chooseEvent, openDraft, start, preview, cancelPreview,
    cancelEdit, submit, lookup, reloadForReview,
  };
}
