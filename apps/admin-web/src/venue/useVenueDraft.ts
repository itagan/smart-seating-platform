import { computed, ref, shallowRef } from "vue";
import {
  venueDraftApi, VenueHttpError,
  type DraftState, type DraftSummary, type EventSummary, type ObjectPreset,
  type ObjectPose, type PendingBatch, type PendingMeeting, type PendingTable, type PendingTemplateInstance,
  type HistoryItem,
  type PendingVenueCommand, type PendingRoomCommand, type PlacementInput, type RoomInput,
  type TableInput, type TablePreview, type VenueRoom,
} from "./venue-draft-api";
import { fitsVenueRoom, samePose, stepYaw, suggestInsideRoom } from "./venue-footprint";
import { canConfigureTable, tableInputIssue, tableInputs } from "./venue-table-form";
import { batchBoundary } from "./venue-batch-bounds";
import { batchInput, batchIssue, newBatchForm, type BatchForm, type BatchPreview } from "./venue-batch";
import { meetingInputIssue, newMeetingInput, summarizeMeetingClearTargets, type MeetingDensity, type MeetingInput, type MeetingOptions, type MeetingProposal } from "./venue-meeting";
import { templateRoomInput, type TemplateInstance, type TemplateInstancePreview, type TemplateReconciliation } from "./venue-templates";
import { useVenueTemplates } from "./useVenueTemplates";
import { useVenueFeatures } from "./useVenueFeatures";
import { useVenueSpatialReview } from "./useVenueSpatialReview";
import { useVenueReviewVersions } from './useVenueReviewVersions';
import type { GestureBase } from "./pixi-runtime";
import { VENUE_MAX_OBJECTS, VENUE_MAX_ROOM_HEIGHT, VENUE_MAX_ROOM_METERS } from "./venue-scale";

const blankRoom = (): RoomInput => ({
  name: "新建会议厅", width: 18, depth: 12.5, height: 4.5,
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
  if (!validRange(room.width, VENUE_MAX_ROOM_METERS)) return `房间宽度须为 1–${VENUE_MAX_ROOM_METERS} 米。`;
  if (!validRange(room.depth, VENUE_MAX_ROOM_METERS)) return `房间进深须为 1–${VENUE_MAX_ROOM_METERS} 米。`;
  if (!validRange(room.height, VENUE_MAX_ROOM_HEIGHT)) return `房间高度须为 1–${VENUE_MAX_ROOM_HEIGHT} 米。`;
  if (!room.source.detail.trim() || Array.from(room.source.detail).length > 240) return "请填写 1–240 字的尺寸来源说明。";
  return "";
}

/**
 * 与服务端共用保守占地边界；下一件尚未定位时只给操作提示。
 * 空间冲突与通行净空仍由独立检查处理，此处不冒称物理合格。
 */
function placementIssue(room: VenueRoom, { preset, x, z, rotationY = 0 }: PlacementInput) {
  if (Number.isNaN(x) && Number.isNaN(z)) return "请选择下一个落点，或输入 X、Z 坐标。";
  if (![x, z].every(Number.isFinite)) return "请输入有效的 X、Z 坐标。";
  if (!fitsVenueRoom(room, preset, preset.slots, x, z, rotationY)) {
    return "物品或座位超出房间，请调整放置位置。";
  }
  return "";
}

/**
 * 统一协调一个桌面草稿会话：可变表单在预览时冻结为命令，只有Java确认或
 * 查回同一命令后才更新确认态。连续放置也经过此出口，不建立第二套草稿。
 * 认证仅保留在闭包，退出即清除，不进入场景、偏好或候选。
 */
export function useVenueDraft(transport?: typeof fetch) {
  let client: ReturnType<typeof venueDraftApi> | undefined;
  let activeAuth = "";
  const signedIn = ref(false);
  const events = shallowRef<EventSummary[]>([]);
  const drafts = shallowRef<DraftSummary[]>([]);
  const event = shallowRef<EventSummary>();
  const state = shallowRef<DraftState>();
  const form = ref(blankRoom());
  const presets = shallowRef<ObjectPreset[]>([]);
  const placement = shallowRef<PlacementInput>();
  /**
   * 连续放置是当前草稿的操作偏好，不进入文档、历史或服务请求。
   * 画布单击或数值确认均走同一命令；完成当前命令后才准备下一落点。
   */
  const continuousPlacement = ref(false);
  const selectedIds = shallowRef<readonly string[]>([]);
  const selectedId = computed(() => selectedIds.value.length === 1 ? selectedIds.value[0] : undefined);
  const selectedEntity = computed(() => state.value?.document.entities.find(item => item.entityId === selectedId.value));
  const transformForm = shallowRef<ObjectPose>();
  const tableForm = shallowRef<TableInput>();
  const tableCandidate = shallowRef<TablePreview>();
  const batchForm = shallowRef<BatchForm>();
  const batchCandidate = shallowRef<BatchPreview>();
  /**
   * 冻结来源修订与目标baseRevision分离，不随冲突重载改写。
   */
  const batchSourceRevision = shallowRef<number>();
  const batchTargets = shallowRef<readonly string[]>([]);
  const meetingForm = shallowRef(newMeetingInput());
  const meetingOptions = shallowRef<MeetingOptions>();
  const meetingCandidate = shallowRef<MeetingProposal>();
  const clearingMeeting = ref(false);
  const meetingClearSummary = computed(() => summarizeMeetingClearTargets(state.value?.document.entities ?? []));
  let meetingRequest: PendingMeeting | undefined;
  const instanceSources = shallowRef<TemplateInstance[]>([]);
  const instancePreview = shallowRef<TemplateInstancePreview>();
  const instanceIntent = shallowRef<{ entityId: string | null; type: TemplateReconciliation["type"]; target: number }>();
  const editMode = ref<"create" | "configure" | "place" | "transform" | "table" | "delete" | "history" | "batch" | "meeting" | "template-create" | "template-instance" | "feature">();
  const candidate = shallowRef<PendingVenueCommand>();
  const roomCandidate = computed(() => instancePreview.value?.room ??
    (candidate.value && "room" in candidate.value ? candidate.value.room : undefined));
  const templateRoomCandidate = computed(() => candidate.value && "roomTemplate" in candidate.value ? candidate.value : undefined);
  const placementCandidate = computed(() => candidate.value && "placement" in candidate.value ? candidate.value.placement : undefined);
  const transformCandidate = computed(() => candidate.value && "transform" in candidate.value ? candidate.value.transform : undefined);
  const deleting = computed(() => candidate.value && "remove" in candidate.value ? selectedEntity.value : undefined);
  const historyCandidate = computed(() => candidate.value && "history" in candidate.value ? candidate.value : undefined);
  const phase = ref<"ready" | "unknown" | "conflict">("ready");
  const busy = ref(false);
  const error = ref("");
  const message = ref("");
  const templates = useVenueTemplates({
    api: () => client, event, state, selectedEntity,
    available: () => !busy.value && !editMode.value,
    acceptReload: next => {
      state.value = next;
      selectedIds.value = selectedIds.value.filter(id => next.document.entities.some(entity => entity.entityId === id));
    },
    report: text => { message.value = text; },
  });
  const spatial = useVenueSpatialReview({
    api: () => client, event, state, available: () => !lockedNavigation.value,
    reloadDraft: async () => {
      if (!client || !event.value || !state.value) return;
      state.value = await client.load(event.value.eventId, state.value.draftId);
    },
  });
  const reviews = useVenueReviewVersions({
    api: () => client, event, state, available: () => !lockedNavigation.value,
    reloadDraft: async () => {
      if (!client || !event.value || !state.value) return;
      state.value = await client.load(event.value.eventId, state.value.draftId);
      selectedIds.value = selectedIds.value.filter(id => state.value?.document.entities.some(entity => entity.entityId === id));
    },
  });
  const features = useVenueFeatures({
    api: () => client, event, state, run,
    available: () => !lockedNavigation.value,
    begin: () => {
      if (!state.value || !event.value?.canEdit || lockedNavigation.value || phase.value !== "ready") return false;
      editMode.value = "feature";
      error.value = message.value = "";
      return true;
    },
    canWork: () => editMode.value === "feature" && !busy.value && !candidate.value && phase.value === "ready",
    selectOnly: () => { selectedIds.value = []; },
    acceptPreview: pending => { candidate.value = pending; },
    conflict: () => { phase.value = "conflict"; },
    report: text => { message.value = text; },
  });
  const deleteIssue = computed(() => {
    const target = selectedEntity.value;
    if (!target) return "该物品已不在最新草稿中。";
    if (target.locked) return "物品已锁定，不能删除。";
    const locked = target.anchors.filter(seat => seat.locked);
    return locked.length ? `不能移除锁定席位：${locked.map(seat => seat.code).join("、")}` : "";
  });
  /**
   * 同一份校验供字段提示、预览和手势使用；越界涉及完整占地，
   * 由当前朝向下的完整占地计算各轴可用范围。
   */
  function transformProblem(input: ObjectPose): { message: string; fields: (keyof ObjectPose)[]; repair?: ReturnType<typeof suggestInsideRoom> } | undefined {
    const entity = selectedEntity.value;
    if (!entity || !state.value) return { message:"物品已不在最新草稿中，请结束编辑。", fields:[] };
    if (entity.locked) return { message:"物品已锁定，不能调整。", fields:[] };
    if (!input.name.trim() || Array.from(input.name).length > 80) {
      return { message:"请输入 1–80 字的物品名称。", fields:["name"] };
    }
    const fields = (["x", "z", "rotationY"] as const).filter(field => !Number.isFinite(input[field])
      || field === "rotationY" && Math.abs(input.rotationY) > Math.PI);
    if (fields.length) return { message:"请输入有效的坐标和 −180° 到 180° 的朝向。", fields };
    if (samePose(input, entity)) return { message:"物品属性没有变化。", fields:[] };
    const room = state.value.document.room;
    if (!fitsVenueRoom(room, entity, entity.anchors, input.x, input.z, input.rotationY)) {
      // 只标记需要修正的坐标。当前朝向下无可用位置时不提供无效的一键操作。
      const repair = suggestInsideRoom(room,entity,entity.anchors,input);
      if (!repair) return {message:"物品或座位超出房间，请调整朝向或尺寸。", fields:["x","z","rotationY"]};
      const outside = (["x","z"] as const).filter(axis => repair.changes[axis] !== undefined);
      return {message:"物品或座位超出房间，可填范围：" + repair.range,fields:outside,repair};
    }
  }
  const transformInputProblem = computed(() => editMode.value === "transform" && transformForm.value
    ? transformProblem(transformForm.value) : undefined);
  /**
   * 剪贴板可能指向历史修订，当前房间内的同名物品不能代表当时的几何。
   * 仅对输入合法且目标仍齐全的当前批次提供即时边界反馈。
   */
  const batchSources = computed(() => {
    if (batchSourceRevision.value !== undefined || editMode.value !== "batch") return;
    const targets = new Set(batchTargets.value);
    return state.value?.document.entities.filter(entity => targets.has(entity.entityId)) ?? [];
  });
  const batchBounds = computed(() => {
    const form = batchForm.value, doc = state.value?.document, sources = batchSources.value;
    if (!doc || !form || !sources || sources.length !== batchTargets.value.length ||
        phase.value !== "ready" || batchIssue(form,sources.length)) return;
    return batchBoundary(doc.room,sources,form);
  });
  /**
   * 未预览时只估算新生成的副本。矩形阵列首格是来源，扇形的全部格子都是副本。
   * 不以本地数量替代服务端候选或确认统计。
   */
  const batchEstimate = computed(() => {
    const form = batchForm.value, sources = batchSources.value;
    if (!form || !sources?.length || previewIssue.value || phase.value !== "ready") return;
    const copies = form.mode === "array" ? form.rows * form.columns - 1 :
      form.mode === "arc_array" ? form.rows : form.mode === "copy" ? 1 : 0;
    if (!copies) return;
    const seats = sources.reduce((sum,source) => sum + source.anchors.length,0);
    return `预计新增 ${sources.length * copies} 件 · ${seats * copies} 席`;
  });
  const previewIssue = computed(() => {
    if (editMode.value === "feature") return features.issue.value;
    if (editMode.value === "batch" && batchForm.value) {
      if (batchSources.value && batchSources.value.length !== batchTargets.value.length) {
        return "有物品已不在最新草稿中，请退出后重新选择。";
      }
      return batchIssue(batchForm.value, batchTargets.value.length) || batchBounds.value?.message || "";
    }
    if (editMode.value === "table" && tableForm.value) {
      if (!selectedEntity.value || selectedEntity.value.locked || !canConfigureTable(selectedEntity.value)) {
        return "最新草稿中此桌型不可调整，请结束编辑。";
      }
      return tableInputIssue(tableForm.value, selectedEntity.value.kind === "ROUND_TABLE", selectedEntity.value.kind);
    }
    if (editMode.value === "transform" && transformForm.value) return transformInputProblem.value?.message ?? "";
    if (editMode.value !== "place") return roomInputIssue(form.value);
    if (!state.value || !placement.value) return "请先选择要放置的物品。";
    if (state.value.document.entities.length >= VENUE_MAX_OBJECTS) return `此草稿已达到 ${VENUE_MAX_OBJECTS} 件物品。`;
    return placementIssue(state.value.document.room, placement.value);
  });
  const canPreview = computed(() => !!event.value?.canEdit && !previewIssue.value &&
    !busy.value && !candidate.value && phase.value === "ready");
  // Opening another event while editing could silently discard input or lose an unknown command.
  const lockedNavigation = computed(() => busy.value || spatial.busy.value || reviews.view.value || !!editMode.value || !!templates.view.value);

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

  /** 仅在空账号引导中刷新，管理员补充成员关系后无需重新输入密码。 */
  async function refreshEmptyAccount() {
    const session = client;
    if (!session || events.value.length) return;
    const list = await session.events();
    if (client === session && !events.value.length && list.length) {
      events.value = list;
      message.value = "选择一个活动开始建房或打开草稿。";
    }
  }

  async function signIn(user: string, password: string) {
    await run(async () => {
      const auth = authorization(user.trim(), password);
      const nextClient = venueDraftApi(auth, transport);
      const list = await nextClient.events();
      client = nextClient;
      activeAuth = auth;
      events.value = list;
      signedIn.value = true;
      message.value = list.length ? "选择一个活动开始建房或打开草稿。" : "当前账户暂无可访问活动。";
    });
  }

  /**
   * 未完成命令不能退出；正常退出同时清除认证及当前草稿的连续偏好。
   */
  function signOut() {
    if (busy.value || spatial.busy.value || phase.value === "unknown") return;
    if (editMode.value || candidate.value) cancelEdit();
    reviews.view.value = false;
    templates.view.value = undefined;
    continuousPlacement.value = false;
    client = undefined;
    activeAuth = "";
    signedIn.value = false;
    events.value = [];
    drafts.value = [];
    presets.value = [];
    selectedIds.value = [];
    event.value = state.value = undefined;
    error.value = message.value = "";
  }

  /**
   * 切活动先读取授权列表，再清空旧草稿选择与连续偏好；读取失败保留原上下文。
   */
  async function chooseEvent(eventId: string) {
    if (!client || busy.value || spatial.busy.value || phase.value === "unknown") return;
    if (editMode.value || candidate.value) cancelEdit();
    reviews.view.value = false;
    templates.view.value = undefined;
    const next = events.value.find(item => item.eventId === eventId);
    if (!next) return;
    await run(async () => {
      drafts.value = await client!.drafts(next.eventId);
      event.value = next;
      state.value = undefined;
      continuousPlacement.value = false;
      selectedIds.value = [];
      presets.value = [];
      message.value = drafts.value.length ? "可打开已保存的会场草稿。" : "该活动还没有会场草稿。";
    });
  }

  /**
   * 明确打开草稿后建立新的操作会话，不继承另一个草稿的连续模式。
   */
  async function openDraft(draftId: string) {
    if (!client || !event.value || lockedNavigation.value) return;
    await run(async () => {
      state.value = await client!.load(event.value!.eventId, draftId);
      continuousPlacement.value = false;
      selectedIds.value = [];
      message.value = `已从服务端加载修订 ${state.value.revision}。`;
    });
  }

  /** 迁移返回独立草稿。新旧桌席可能同号或同身份，禁止沿用原场选择及连续放置模式。 */
  function enterMigratedDraft(next: DraftState) {
    if (lockedNavigation.value) throw new Error('请先结束当前会场编辑。');
    continuousPlacement.value = false;
    selectedIds.value = [];
    accept(next);
  }

  /**
   * 修改房间复制当前确认事实；新建房间使用空表单并重置旧会话偏好。
   */
  function start(mode: "create" | "configure") {
    if (!event.value?.canEdit || lockedNavigation.value) return;
    if (mode === "configure") {
      const document = state.value?.document;
      if (!document) return;
      const { name, width, depth, height, source } = document.room;
      const { kind, detail } = source;
      if (kind === "SURVEYED") return;
      form.value = { name, width, depth, height, source: { kind, detail } };
    } else {
      form.value = blankRoom();
      continuousPlacement.value = false;
    }
    editMode.value = mode;
    phase.value = "ready";
    error.value = "";
    message.value = "";
  }

  async function openLibrary() {
    if (!client || !event.value?.canEdit || !state.value || lockedNavigation.value || presets.value.length) return;
    await run(async () => {
      presets.value = await client!.presets(event.value!.eventId);
      message.value = "选择一种物品，再在画布上定位或输入坐标。";
    });
  }

  /**
   * 选卡只准备放置输入，不分配身份、不写草稿；候选或未知结果禁止替换来源。
   */
  function startPlacement(preset: ObjectPreset) {
    const room = state.value?.document.room;
    if (!room || !event.value?.canEdit || busy.value || candidate.value || phase.value !== "ready"
        || (editMode.value && editMode.value !== "place")) return;
    placement.value = { preset, x: room.width / 2, z: room.depth / 2 };
    editMode.value = "place";
    selectedIds.value = [];
    features.selectedId.value = undefined;
    error.value = "";
    message.value = "移动指针查看预览，单击画布创建；输入坐标后预览确认。";
  }

  /**
   * 候选、冲突或未知结果期间冻结偏好，防止旧回执按新的选择解释。
   * 普通未预览的放置可随时改回单次；结束按钮仍走既有取消守卫。
   */
  function setContinuousPlacement(value: boolean) {
    if (!event.value?.canEdit || !state.value || busy.value || candidate.value || phase.value !== 'ready'
        || (editMode.value && editMode.value !== 'place')) return;
    continuousPlacement.value = value;
  }

  /**
   * 先关闭模板弹窗再进入统一候选流程，只记录实际选择的固定版本。
   * 新建房间清除旧连续偏好，桌型复用保留固定来源供后续同类放置。
   */
  function useTemplate(roomName: string) {
    const detail = templates.detail.value;
    const selectedEvent = event.value;
    if (!detail || !selectedEvent?.canEdit || busy.value || editMode.value) return;
    const { templateId, version, kind, name } = detail.version;
    if (kind === "ROOM") {
      const room = templateRoomInput(detail, roomName);
      if (!room || !templates.dismissForUse()) return;
      continuousPlacement.value = false;
      editMode.value = "template-create";
      candidate.value = {
        eventId: selectedEvent.eventId, draftId: crypto.randomUUID(), commandId: crypto.randomUUID(), baseRevision: null,
        room, roomTemplate: { templateId, version }, objects: detail.snapshot.objects, features: detail.snapshot.features,
        featureCount: detail.version.featureCount, templateName: name,
      };
      error.value = "";
      message.value = "模板草稿预览尚未创建，确认后才保存。";
    } else {
      const preset = detail.snapshot.objects[0];
      const room = state.value?.document.room;
      if (!room || !preset || !templates.dismissForUse()) return;
      startPlacement(preset);
      placement.value = { preset, x: room.width / 2, z: room.depth / 2, rotationY: preset.rotationY, template: { templateId, version } };
      message.value = `使用「${name}」v${version}，请选择位置后预览。`;
    }
  }

  async function readInstanceSources() {
    if (!client || !state.value || !event.value) return;
    const sources = await client.templateInstances(event.value.eventId, state.value.draftId);
    const current = instanceIntent.value;
    const matching = sources.find(item => current ? item.entityId === current.entityId : item.entityId === selectedId.value);
    const selected = current ? matching : matching ?? sources[0];
    instanceSources.value = sources;
    // 重新加载不能把已消失的目标悄悄换成另一个场馆或桌组。
    if (current && !selected) return;
    if (!selected) {
      instanceIntent.value = undefined;
    } else if (current && selected.entityId === current.entityId) {
      instanceIntent.value = { ...current, target: current.type === "ResetTemplate" ? selected.version : current.target };
    } else {
      instanceIntent.value = { entityId: selected.entityId, type: "ResetTemplate", target: selected.version };
    }
  }

  async function startTemplateInstance() {
    if (!state.value?.document.templateBindings?.length || !event.value || lockedNavigation.value) return;
    instanceSources.value = [];
    instanceIntent.value = undefined;
    editMode.value = "template-instance";
    phase.value = "ready";
    message.value = "";
    await run(readInstanceSources);
  }

  async function reloadTemplateInstance() {
    if (phase.value === "conflict") await reloadForReview();
    else await run(readInstanceSources);
  }

  function updateInstanceIntent(next: NonNullable<typeof instanceIntent.value>) {
    if (busy.value || phase.value !== "ready" || candidate.value) return;
    instanceIntent.value = next;
    error.value = "";
  }

  /** 预览只读，冻结来源、目标和草稿修订；确认重用同一请求，冲突时要求重新预览。 */
  async function previewInstance() {
    const intent = instanceIntent.value;
    const source = intent && instanceSources.value.find(item => item.entityId === intent.entityId);
    if (!source || !intent || editMode.value !== "template-instance" || !event.value?.canEdit || !state.value || !client
        || busy.value || candidate.value || phase.value !== "ready") return;
    const pending: PendingTemplateInstance = {
      eventId: event.value.eventId, draftId: state.value.draftId, baseRevision: state.value.revision, commandId: crypto.randomUUID(),
      reconciliation: { type: intent.type, entityId: source.entityId, sourceVersion: source.version, targetVersion: intent.target,
        expectedLatestVersion: intent.type === "UpgradeTemplate" ? source.latestVersion : null },
    };
    await run(async () => {
      try {
        const preview = await client!.previewTemplateInstance(pending);
        if (preview.baseRevision !== pending.baseRevision) {
          phase.value = "conflict";
          error.value = "草稿已变化，请加载后重新预览。";
          return;
        }
        instancePreview.value = preview;
        candidate.value = pending;
        message.value = "模板变更预览尚未保存。";
      } catch (cause) {
        if (cause instanceof VenueHttpError && cause.status === 409) phase.value = "conflict";
        if (cause instanceof VenueHttpError && cause.status >= 500) {
          error.value = "无法读取模板变更预览，请重试。";
          return;
        }
        throw cause;
      }
    });
  }

  function locatePlacement(x: number, z: number) {
    if (editMode.value !== "place" || !placement.value || candidate.value || busy.value || phase.value !== "ready") return;
    placement.value = { ...placement.value, x, z };
  }

  /**
   * 有效画布单击直接进入既有冻结/提交出口；指针只能提交按下时的草稿和修订。
   * 数值输入仍只修改表单，调用preview后由操作者确认，不复用这个快捷出口。
   */
  async function placeOnCanvas(base: GestureBase, x: number, z: number) {
    if (!event.value?.canEdit || !state.value || editMode.value !== 'place' || !placement.value
        || busy.value || candidate.value || phase.value !== 'ready'
        || state.value.draftId !== base.draftId || state.value.revision !== base.revision) return;
    locatePlacement(x, z);
    if (!canPreview.value) { error.value = previewIssue.value; return; }
    preview();
    await submit();
  }

  function selectObject(id?: string, toggle = false) {
    if (lockedNavigation.value) return;
    features.selectedId.value = undefined;
    if (!id || !state.value?.document.entities.some(item => item.entityId === id)) {
      if (!toggle) selectedIds.value = [];
    } else if (toggle) {
      selectedIds.value = selectedIds.value.includes(id) ? selectedIds.value.filter(item => item !== id) : [...selectedIds.value, id];
    } else {
      selectedIds.value = [id];
    }
  }

  /**
   * 框选和清单全选共用确认文档中的稳定身份。替换对象选择时退出空间要素选择，
   * 避免右栏保留旧要素的编辑上下文；选择本身不生成业务修订。
   */
  function selectMany(ids: readonly string[]) {
    if (lockedNavigation.value) return;
    features.selectedId.value = undefined;
    const requested = new Set(ids);
    selectedIds.value = state.value?.document.entities.filter(entity => requested.has(entity.entityId)).map(entity => entity.entityId) ?? [];
  }

  function startTransform() {
    const entity = selectedEntity.value;
    if (!event.value?.canEdit || !entity || entity.locked || lockedNavigation.value) return;
    const { name, x, z, rotationY } = entity;
    transformForm.value = { name, x, z, rotationY };
    editMode.value = "transform";
    error.value = "";
    message.value = "调整名称、坐标或朝向，预览后确认保存。";
  }

  /** Gesture commits use the revision frozen at pointer-down and never overwrite a newer draft. */
  async function commitGesture(id: string, baseRevision: number, pose: ObjectPose) {
    if (lockedNavigation.value || state.value?.revision !== baseRevision || selectedId.value !== id
        || !event.value?.canEdit || !selectedEntity.value) return;
    const issue = transformProblem(pose)?.message;
    if (issue) {
      if (!samePose(pose, selectedEntity.value)) error.value = issue;
      return;
    }
    startTransform();
    transformForm.value = pose;
    preview();
    await submit();
  }

  function rotateSelected(deltaDegrees: number) {
    const entity = selectedEntity.value;
    if (!entity || !state.value) return;
    const { name, x, z, rotationY } = entity;
    void commitGesture(entity.entityId, state.value.revision, { name, x, z, rotationY: stepYaw(rotationY, deltaDegrees) });
  }

  function startTable() {
    const entity = selectedEntity.value;
    if (!event.value?.canEdit || !entity || entity.locked || lockedNavigation.value || !canConfigureTable(entity)) return;
    tableForm.value = tableInputs(entity);
    editMode.value = "table";
    error.value = "";
    message.value = "调整尺寸、席数或编号，先核对新增与移除的席位。";
  }

  /** A server preview uses the same immutable intent as commit but allocates no IDs and writes no rows. */
  async function previewTable() {
    if (!canPreview.value || !event.value || !state.value || !selectedEntity.value || !tableForm.value || !client) return;
    const pending: PendingTable = {
      eventId: event.value.eventId, draftId: state.value.draftId, baseRevision: state.value.revision,
      commandId: crypto.randomUUID(), entityId: selectedEntity.value.entityId, table: { ...tableForm.value },
    };
    await run(async () => {
      try {
        tableCandidate.value = await client!.previewTable(pending);
        candidate.value = pending;
        message.value = "桌型与席位预览尚未保存。";
      } catch (cause) {
        if (cause instanceof VenueHttpError && cause.code === "REVISION_CONFLICT") phase.value = "conflict";
        throw cause;
      }
    });
  }

  /**
   * 普通批量操作冻结当前选择；快照复制只冻结来源ID与修订，不把已删除的来源塞回选择。
   * 来源修订在冲突重载时保留，目标修订在每次预览时读取最新确认态。
   */
  function startBatch(mode: BatchForm["mode"] = "move", ids = selectedIds.value, sourceRevision?: number) {
    if (!event.value?.canEdit || !state.value || !ids.length || lockedNavigation.value) return;
    if (sourceRevision === undefined) selectedIds.value = [...ids];
    batchSourceRevision.value = sourceRevision;
    batchTargets.value = [...ids];
    batchForm.value = newBatchForm(mode);
    editMode.value = "batch";
    error.value = "";
    message.value = "设置批量参数，核对影响后确认。";
  }

  /**
   * 来源只以可信服务端修订引用，不上传本地快照几何。
   * 成功后保存完整命令供确认/结果未知时原样重试；失败不产生新的本地业务身份。
   */
  async function previewBatch() {
    if (!canPreview.value || !event.value || !state.value || !batchForm.value || !client) return;
    const pending: PendingBatch = {
      eventId: event.value.eventId, draftId: state.value.draftId, baseRevision: state.value.revision,
      commandId: crypto.randomUUID(), sourceRevision: batchSourceRevision.value, batch: batchInput(batchForm.value, batchTargets.value),
    };
    await run(async () => {
      try {
        batchCandidate.value = await client!.previewBatch(pending);
        candidate.value = pending;
        message.value = "批量候选尚未保存。";
      } catch (cause) {
        if (cause instanceof VenueHttpError && cause.code === "REVISION_CONFLICT") phase.value = "conflict";
        throw cause;
      }
    });
  }

  function clearMeetingOptions() {
    meetingRequest = undefined;
    meetingOptions.value = meetingCandidate.value = undefined;
  }

  function startMeeting() {
    if (!event.value?.canEdit || !state.value || lockedNavigation.value) return;
    meetingForm.value = newMeetingInput();
    clearMeetingOptions();
    editMode.value = "meeting";
    error.value = message.value = "";
  }

  function updateMeeting(input: MeetingInput) {
    if (editMode.value !== "meeting" || busy.value || candidate.value || phase.value !== "ready") return;
    meetingForm.value = input;
    clearMeetingOptions();
    error.value = "";
  }

  /** 冻结同一份参数与基线；修改表单、冲突或拒绝都会使旧方案失效。 */
  async function compareMeeting() {
    if (editMode.value !== "meeting" || phase.value !== "ready" || candidate.value || busy.value
        || !event.value?.canEdit || !state.value || !client || meetingInputIssue(meetingForm.value)) return;
    const pending: PendingMeeting = {
      eventId: event.value.eventId, draftId: state.value.draftId, baseRevision: state.value.revision,
      commandId: crypto.randomUUID(), meeting: { ...meetingForm.value }, density: null,
    };
    clearMeetingOptions();
    await run(async () => {
      try {
        const options = await client!.previewMeeting(pending);
        if (options.baseRevision !== pending.baseRevision) {
          phase.value = "conflict";
          error.value = "方案对应的草稿已变化，请加载最新修订后重新比选。";
          return;
        }
        meetingOptions.value = options;
        meetingRequest = pending;
      } catch (cause) {
        if (cause instanceof VenueHttpError && cause.code === "REVISION_CONFLICT") phase.value = "conflict";
        if (!(cause instanceof VenueHttpError) || cause.status >= 500) {
          error.value = "无法读取会议方案，请重新比选。";
          return;
        }
        throw cause;
      }
    });
  }

  function chooseMeeting(density: MeetingDensity) {
    const proposal = meetingOptions.value?.proposals.find(item => item.density === density && item.canGenerate);
    if (editMode.value !== "meeting" || phase.value !== "ready" || busy.value || candidate.value
        || !proposal || !meetingRequest || meetingRequest.baseRevision !== state.value?.revision) return;
    meetingCandidate.value = proposal;
    candidate.value = { ...meetingRequest, density };
    message.value = "会议布局尚未保存，请在画布核对后确认。";
  }

  /**
   * 清空当前草稿内未锁定物品（优先仅清空桌椅以复用舞台/屏幕等设备），
   * 保留用户当前会议参数并立即重新比选三档方案；清空本身作为独立可撤销批次提交。
   */
  async function clearAndCompareMeeting(scope: "furniture" | "all") {
    if (editMode.value !== "meeting" || phase.value !== "ready" || candidate.value || busy.value
        || !event.value?.canEdit || !state.value || !client) return;
    const summary = meetingClearSummary.value;
    const ids = scope === "furniture" ? summary.furnitureClearableIds : summary.allClearableIds;
    if (!ids.length) return;
    const clearPending: PendingBatch = {
      eventId: event.value.eventId,
      draftId: state.value.draftId,
      baseRevision: state.value.revision,
      commandId: crypto.randomUUID(),
      batch: batchInput(newBatchForm("delete"), ids),
    };
    clearMeetingOptions();
    clearingMeeting.value = true;
    let cleared = false;
    try {
      await run(async () => {
        try {
          const next = (await client!.commit(clearPending)).state;
          state.value = next;
          selectedIds.value = selectedIds.value.filter(id => next.document.entities.some(entity => entity.entityId === id));
          const skipped = summary.lockedCount > 0 ? `（跳过 ${summary.lockedCount} 件已锁定）` : "";
          message.value = `已清空 ${ids.length} 件物品${skipped}，修订 ${next.revision}；可在历史记录中撤销。`;
          cleared = true;
        } catch (cause) {
          if (cause instanceof VenueHttpError && cause.code === "REVISION_CONFLICT") phase.value = "conflict";
          throw cause;
        }
      });
    } finally {
      clearingMeeting.value = false;
    }
    if (cleared && !meetingInputIssue(meetingForm.value)) {
      await compareMeeting();
    }
  }

  /**
   * 一次有效松手对应一个批量回执。复制包括单件，来源修订固定为按下时的确认态。
   * 冲突或结果未知时保留原命令和偏移，不能把重试切换成普通移动或重分配身份。
   */
  async function commitBatchGesture(base: GestureBase, ids: readonly string[], dx: number, dz: number, yawDegrees = 0) {
    /**
     * 同批各对象绕自身中心同步旋转，沿用 MOVE 原子提交和历史。
     * 复制不携带增量。避免非法数值经 JSON 序列化为 null。
     */
    if (!Number.isFinite(yawDegrees) || Math.abs(yawDegrees) > 180 || (base.copy && yawDegrees !== 0)) return;
    if (!state.value || state.value.draftId !== base.draftId || state.value.revision !== base.revision || lockedNavigation.value
        || !event.value?.canEdit || ids.length < (base.copy ? 1 : 2) || ids.length !== selectedIds.value.length
        || ids.some(id => !selectedIds.value.includes(id))) return;
    startBatch(base.copy ? "copy" : "move", ids, base.copy ? base.revision : undefined);
    batchForm.value = { ...newBatchForm(base.copy ? "copy" : "move"), dx, dz, yawDegrees };
    candidate.value = { eventId: event.value.eventId, draftId: base.draftId, baseRevision: base.revision,
      commandId: crypto.randomUUID(), sourceRevision: base.copy ? base.revision : undefined, batch: batchInput(batchForm.value, batchTargets.value) };
    message.value = "正在保存整体位移。";
    await submit();
  }

  function previewDelete() {
    const entity = selectedEntity.value;
    if (!entity || !state.value || !event.value?.canEdit || deleteIssue.value || busy.value || candidate.value ||
        phase.value !== "ready" || (editMode.value && editMode.value !== "delete")) return;
    editMode.value = "delete";
    candidate.value = {
      eventId: event.value.eventId, draftId: state.value.draftId, baseRevision: state.value.revision,
      commandId: crypto.randomUUID(), remove: entity.entityId,
    };
    error.value = "";
    message.value = "删除尚未确认，当前物品与席位不变。";
  }

  /** Send only the action shown for this confirmed revision. A conflict is never silently retargeted. */
  async function runHistory(undo: boolean) {
    const history = state.value?.history?.[undo ? "undo" : "redo"];
    if (!history || !state.value || !event.value?.canEdit || lockedNavigation.value) return;
    editMode.value = "history";
    candidate.value = {
      eventId: event.value.eventId, draftId: state.value.draftId, baseRevision: state.value.revision,
      commandId: crypto.randomUUID(), undo, history,
    };
    await submit();
  }

  /**
   * 检查点跳转只提交原操作身份；服务端一次事务验证整条历史链。
   * 列表基线失效时不按当前按钮重新解释旧意图，原有输入和候选保持不变。
   */
  async function runHistoryTo(undo: boolean, history: HistoryItem, revision: number) {
    if (!state.value || !event.value?.canEdit || lockedNavigation.value) return;
    if (state.value.revision !== revision) {
      error.value = '历史列表已过期，请重新读取后选择。';
      return;
    }
    editMode.value = 'history';
    candidate.value = {
      eventId: event.value.eventId, draftId: state.value.draftId, baseRevision: revision,
      commandId: crypto.randomUUID(), undo, history, restoreTo: true,
    };
    await submit();
  }

  /** A preview copies input and allocates the IDs needed to recover a lost create response. */
  function preview() {
    if (!canPreview.value || !editMode.value || !event.value) return;
    if (editMode.value === "meeting" || editMode.value === "template-create" || editMode.value === "template-instance") return;
    if (editMode.value === "feature") { void features.compare(); return; }
    if (editMode.value === "table") {
      void previewTable();
      return;
    }
    if (editMode.value === "batch") {
      void previewBatch();
      return;
    }
    if (editMode.value === "transform") {
      if (!state.value || !selectedEntity.value || !transformForm.value) return;
      candidate.value = {
        eventId: event.value.eventId, draftId: state.value.draftId, baseRevision: state.value.revision,
        commandId: crypto.randomUUID(), entityId: selectedEntity.value.entityId, transform: { ...transformForm.value },
      };
      error.value = "";
      message.value = "物品修改尚未保存。";
      return;
    }
    if (editMode.value === "place") {
      if (!state.value || !placement.value) return;
      candidate.value = {
        eventId: event.value.eventId, draftId: state.value.draftId, baseRevision: state.value.revision,
        commandId: crypto.randomUUID(), placement: { ...placement.value },
      };
      error.value = "";
      message.value = "物品预览未写入数据库，请核对后确认。";
      return;
    }
    const existing = editMode.value === "configure" ? state.value : undefined;
    if (editMode.value === "configure" && !existing) return;
    const room = form.value;
    const pending: PendingRoomCommand = {
      eventId: event.value.eventId,
      draftId: existing?.draftId ?? crypto.randomUUID(),
      commandId: crypto.randomUUID(),
      baseRevision: existing?.revision ?? null,
      room: { ...room, source: { ...room.source } },
    };
    if (existing) {
      return run(async () => {
        try {
          const result = await client!.previewRoom(pending);
          if (result.baseRevision !== pending.baseRevision) {
            phase.value = "conflict";
            throw new VenueHttpError(409, "REVISION_CONFLICT", "房间预览基线已变化，请重新加载后预览。");
          }
          candidate.value = pending;
          message.value = "房间调整预览尚未保存，物品与空间要素原位保留。";
        } catch (cause) {
          if (cause instanceof VenueHttpError && cause.status === 409) phase.value = "conflict";
          if (!(cause instanceof VenueHttpError) || cause.status >= 500) {
            throw new VenueHttpError(503, "ROOM_PREVIEW_UNAVAILABLE", "无法读取房间调整预览，请重试。");
          }
          throw cause;
        }
      });
    }
    candidate.value = pending;
    error.value = "";
    message.value = "预览未写入数据库，请核对后确认。";
  }

  function cancelPreview() {
    if (busy.value || phase.value === "unknown") return;
    if (editMode.value === "template-create") {
      cancelEdit();
      templates.returnToLibrary();
      message.value = "已取消模板草稿预览，原草稿不变。";
      return;
    }
    candidate.value = undefined;
    if (editMode.value === "feature") {
      features.preview.value = undefined;
      if (features.mode.value === "delete") { features.end(); editMode.value = undefined; }
    }
    tableCandidate.value = undefined;
    batchCandidate.value = undefined;
    meetingCandidate.value = undefined;
    instancePreview.value = undefined;
    if (editMode.value === "delete") editMode.value = undefined;
    // 取消的只是候选，放置会话仍然保持：明确告知仍处于放置状态，避免下一次画布单击被当成意外创建。
    message.value = editMode.value === "place" && placement.value
      ? `已取消预览，服务端草稿不变。仍在放置「${placement.value.preset.name}」：单击画布创建，Esc 结束放置。`
      : "已取消预览，服务端草稿不变。";
  }

  function cancelEdit() {
    if (busy.value || phase.value === "unknown") return;
    candidate.value = undefined;
    editMode.value = undefined;
    placement.value = undefined;
    transformForm.value = undefined;
    tableForm.value = tableCandidate.value = undefined;
    batchForm.value = batchCandidate.value = undefined;
    batchTargets.value = [];
    batchSourceRevision.value = undefined;
    clearMeetingOptions();
    instancePreview.value = instanceIntent.value = undefined;
    instanceSources.value = [];
    features.end();
    phase.value = "ready";
    error.value = "";
    message.value = "已结束编辑，未保存的输入已清除。";
  }

  /**
   * 接纳确认态后统一清理旧候选；只允许本草稿刚确认的放置准备下一件。
   * 下一件坐标留空，避免回执到达后按原落点误连发；恢复过程不发送命令。
   */
  function accept(next: DraftState, acknowledged?: PendingVenueCommand) {
    /**
     * 确认必须属于仍在等待的同一候选和修订；其他命令回执不启动连续放置。
     * 普通200物品保护仍生效，达到上限后正常结束，不预建第201件。
     */
    const acceptedNextRevision = acknowledged && candidate.value === acknowledged
      && state.value?.revision === acknowledged.baseRevision && acknowledged.eventId === event.value?.eventId
      && acknowledged.draftId === state.value?.draftId && next.draftId === acknowledged.draftId
      && typeof acknowledged.baseRevision === 'number' && next.revision === acknowledged.baseRevision + 1;
    const nextPlacement = continuousPlacement.value && acknowledged && 'placement' in acknowledged
      && acceptedNextRevision && next.document.entities.length < VENUE_MAX_OBJECTS ? acknowledged.placement : undefined;
    /**
     * 会议布局确认后选中新生成的物品，供立即批量调整。
     * 只从当前命令的相邻修订识别服务端新增 ID，复用设备及其他写入不会被选入。
     */
    const meetingBeforeIds = acknowledged && 'meeting' in acknowledged && acceptedNextRevision
      ? new Set(state.value?.document.entities.map(entity => entity.entityId)) : undefined;
    features.accept(next);
    state.value = next;
    selectedIds.value = meetingBeforeIds
      ? next.document.entities.filter(entity => !meetingBeforeIds.has(entity.entityId)).map(entity => entity.entityId)
      : selectedIds.value.filter(id => next.document.entities.some(entity => entity.entityId === id));
    const summary = { draftId: next.draftId, revision: next.revision, roomName: next.document.room.name };
    drafts.value = [...drafts.value.filter(item => item.draftId !== next.draftId), summary];
    candidate.value = undefined;
    editMode.value = undefined;
    placement.value = undefined;
    transformForm.value = undefined;
    tableForm.value = tableCandidate.value = undefined;
    batchForm.value = batchCandidate.value = undefined;
    batchTargets.value = [];
    batchSourceRevision.value = undefined;
    clearMeetingOptions();
    instancePreview.value = instanceIntent.value = undefined;
    instanceSources.value = [];
    phase.value = "ready";
    message.value = `已保存到服务端 · 修订 ${next.revision}。`;
    if (nextPlacement) {
      placement.value = { ...nextPlacement, x: Number.NaN, z: Number.NaN };
      editMode.value = 'place';
      message.value += ' 连续放置：请选择下一落点，或结束放置。';
    }
  }

  /**
   * 提交或重放冻结请求；网络结果不明确时保留候选与命令身份，不解除编辑保护。
   * 成功回执统一接纳，连续模式也不能另发下一件或改写原命令。
   */
  async function submit() {
    const pending = candidate.value;
    if (!pending || !client || phase.value === "conflict") return;
    await run(async () => {
      try {
        accept((await client!.commit(pending)).state, pending);
      } catch (cause) {
        if (!(cause instanceof VenueHttpError) || cause.status >= 500) {
          phase.value = "unknown";
          error.value = "保存结果未知。先查回；如需重试，将使用同一条命令。";
          return;
        }
        // A rejected retry cannot prove that a previously uncertain request did not commit.
        if (phase.value === "unknown" && !["REVISION_CONFLICT", "DRAFT_ALREADY_EXISTS", "IDEMPOTENCY_KEY_REUSED",
          "TEMPLATE_VERSION_CONFLICT", "TEMPLATE_SOURCE_CONFLICT"].includes(cause.code)) {
          error.value = "本次重试被拒绝，之前的保存结果仍待查回。";
          return;
        }
        candidate.value = undefined;
        features.preview.value = undefined;
        tableCandidate.value = undefined;
        batchCandidate.value = undefined;
        if ("meeting" in pending) clearMeetingOptions();
        if ("reconciliation" in pending) instancePreview.value = undefined;
        if ("roomTemplate" in pending) {
          editMode.value = undefined;
          templates.returnToLibrary();
          templates.error.value = cause.message;
        } else if (editMode.value === "history" && cause.code !== "REVISION_CONFLICT") {
          // 历史回退因锁定等业务约束被拒绝时，退出 history 占位态，避免编辑器卡在“历史操作未完成”。
          editMode.value = undefined;
        }
        phase.value = cause.code === "REVISION_CONFLICT" || "reconciliation" in pending && cause.status === 409
          ? "conflict" : "ready";
        error.value = cause.message;
        message.value = "";
      }
    });
  }

  /**
   * 查回404不能证明原写入失败，继续保留原请求；成功后才接纳并准备下一件。
   */
  async function lookup() {
    const pending = candidate.value;
    if (!pending || !client || phase.value !== "unknown") return;
    await run(async () => {
      try {
        accept((await client!.lookup(pending)).state, pending);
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
      if (editMode.value === "template-instance") await readInstanceSources();
      phase.value = "ready";
      if (editMode.value === "history") {
        editMode.value = undefined;
        message.value = `已加载修订 ${state.value.revision}，请核对后重新选择历史操作。`;
      } else {
        message.value = `已加载修订 ${state.value.revision}，输入仍保留，请重新预览。`;
      }
    });
  }

  /**
   * 历史读请求发现更新后，由操作者显式加载最新确认态。
   * 仅在无编辑输入、候选或未知命令时执行，不能借读取历史重置未完成意图。
   */
  async function reloadForHistory() {
    if (!state.value || !event.value || !client || lockedNavigation.value) return;
    const eventId = event.value.eventId, draftId = state.value.draftId;
    await run(async () => {
      const next = await client!.load(eventId, draftId);
      accept(next);
      message.value = `已加载最新修订 ${next.revision}，请核对后重新选择历史检查点。`;
    });
  }

  /**
   * 依据后端多规模案例目录，在当前可编辑活动内快速生成并打开百人/千人/三千人/万人草稿。
   */
  async function loadShowcaseCases() {
    if (!client || !event.value) return [];
    return await client.showcaseCases(event.value.eventId);
  }

  async function createShowcaseDraft(caseKey: string, customName?: string) {
    if (!client || !event.value?.canEdit || lockedNavigation.value) return false;
    await run(async () => {
      const eventId = event.value!.eventId;
      const created = await client!.createShowcaseDraft(eventId, caseKey, customName);
      const [nextDrafts, nextState] = await Promise.all([
        client!.drafts(eventId),
        client!.load(eventId, created.draftId),
      ]);
      drafts.value = nextDrafts;
      continuousPlacement.value = false;
      selectedIds.value = [];
      accept(nextState);
      message.value = `已生成并打开案例草稿「${nextState.document.room.name}」。`;
    });
    return !error.value;
  }

  /**
   * 基于当前已确认草稿直接创建排座方案并发布一份 H5 只读生效快照，不改动当前草稿历史或修订。
   */
  async function publishCurrentDraftToH5(releaseName: string, carryOverAssignments = true) {
    if (!client || !event.value?.canEdit || !state.value || lockedNavigation.value) return null;
    const eventId = event.value.eventId;
    const draftId = state.value.draftId;
    const roomName = state.value.document.room.name;
    let reply = null as {
      planName: string;
      releaseId: string;
      versionNumber: number;
      name: string;
      seatCount: number;
      assignedCount: number;
    } | null;
    await run(async () => {
      const planId = `plan-${crypto.randomUUID().slice(0, 8)}`;
      const planCmd = `mkplan-${crypto.randomUUID().slice(0, 10)}`;
      const createdPlan = await client!.createSeatingPlanFromDraft(
        eventId,
        {
          planId,
          commandId: planCmd,
          draftId,
          name: `${roomName} · H5同步方案`,
        },
        carryOverAssignments,
      );
      const releaseId = `rel-${crypto.randomUUID().slice(0, 10)}`;
      const relCmd = `pub-${crypto.randomUUID().slice(0, 10)}`;
      const published = await client!.publishSeatingRelease(eventId, {
        releaseId,
        commandId: relCmd,
        planId: createdPlan.state.planId,
        baseRevision: createdPlan.state.planRevision,
        name: releaseName.trim() || `${roomName} · H5 发布版`,
      });
      reply = {
        planName: createdPlan.state.name,
        releaseId: published.summary.releaseId,
        versionNumber: published.summary.versionNumber,
        name: published.summary.name,
        seatCount: published.summary.seatCount,
        assignedCount: published.summary.assignedCount,
      };
      message.value = `已将「${roomName}」发布至 H5 查看端（v${published.summary.versionNumber}，带入 ${published.summary.assignedCount} 人）。`;
    });
    return reply;
  }

  /**
   * 常规可撤销编辑一步直存：先复用既有预览/冻结校验，仅当生成合法候选且非破坏性操作时立即提交。
   * 删除、批量删除、整场标准会议布局与模板升级仍保留显式两步确认。
   */
  async function savePreviewDirectly() {
    if (!canPreview.value || !editMode.value || !event.value) return;
    if (editMode.value === "meeting" || editMode.value === "template-create" || editMode.value === "template-instance" || editMode.value === "delete") return;
    if (editMode.value === "batch" && batchForm.value?.mode === "delete") {
      await previewBatch();
      return;
    }
    if (editMode.value === "feature") {
      await features.compare(false);
    } else if (editMode.value === "table") {
      await previewTable();
    } else if (editMode.value === "batch") {
      await previewBatch();
    } else {
      await preview();
    }
    if (candidate.value && phase.value === "ready") {
      await submit();
    }
  }

  async function saveFeatureDirectly() {
    if (editMode.value !== "feature") return;
    await features.compare(false);
    if (candidate.value && phase.value === "ready") {
      await submit();
    }
  }

  return {
    signedIn, events, drafts, event, state, form, editMode, candidate, phase, busy, error, message,
    presets, placement, continuousPlacement, setContinuousPlacement, roomCandidate, placementCandidate, openLibrary, startPlacement, locatePlacement, placeOnCanvas,
    selectedId, selectedIds, selectedEntity, transformForm, transformCandidate, selectObject, selectMany, startTransform, commitGesture, rotateSelected,
    tableForm, tableCandidate, startTable, previewTable,
    deleting, deleteIssue, previewDelete, historyCandidate, runHistory, runHistoryTo,
    batchForm, batchCandidate, batchTargets, batchSourceRevision, startBatch, previewBatch, commitBatchGesture,
    meetingForm, meetingOptions, meetingCandidate, meetingClearSummary, clearingMeeting,
    startMeeting, updateMeeting, compareMeeting, chooseMeeting, clearAndCompareMeeting,
    templates, templateRoomCandidate, useTemplate,
    features, spatial, reviews,
    /**
     * 只向只读历史列表提供当前认证客户端，不向展示组件传递凭据。
     */
    historyApi: () => client,
    authHeader: () => activeAuth, refreshEmptyAccount,
    instanceSources, instancePreview, instanceIntent, startTemplateInstance, updateInstanceIntent, previewInstance, reloadTemplateInstance,
    canPreview, previewIssue, batchBounds, batchEstimate, transformInputProblem, lockedNavigation, signIn, signOut, chooseEvent, openDraft, enterMigratedDraft, start, preview, savePreviewDirectly, saveFeatureDirectly, cancelPreview,
    cancelEdit, submit, lookup, reloadForReview, reloadForHistory, loadShowcaseCases, createShowcaseDraft, publishCurrentDraftToH5,
  };
}
