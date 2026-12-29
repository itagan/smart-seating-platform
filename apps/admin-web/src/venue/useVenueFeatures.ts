import { createUuid } from "../../../shared/uuid";
import { computed, shallowRef, watch, type Ref } from "vue";
import { VenueHttpError, type DraftState, type EventSummary, type PendingFeature, type venueDraftApi } from "./venue-draft-api";
import { featureForm, featureInput, featureInputIssue, newFeatureForm, type FeaturePreview } from "./venue-features";

type Dependencies = {
  api: () => ReturnType<typeof venueDraftApi> | undefined;
  state: Readonly<Ref<DraftState | undefined>>; event: Readonly<Ref<EventSummary | undefined>>;
  available: () => boolean; begin: () => boolean; canWork: () => boolean;
  selectOnly: () => void; acceptPreview: (pending: PendingFeature) => void; conflict: () => void;
  report: (message: string) => void; run: (work: () => Promise<void>) => Promise<void>;
};

/** 空间编辑持有自己的表单与选择；确认态、请求栅栏和提交结果仍由唯一草稿会话管理。 */
export function useVenueFeatures(deps: Dependencies) {
  const selectedId = shallowRef<string>();
  const selected = computed(() => deps.state.value?.document.features.find(item => item.featureId === selectedId.value));
  const form = shallowRef(newFeatureForm());
  const mode = shallowRef<"create" | "update" | "delete">();
  const preview = shallowRef<FeaturePreview>();
  const issue = computed(() => mode.value === "delete" ? ""
    : mode.value === "update" && !selected.value ? "该要素已不在最新草稿中，请结束编辑。"
      : featureInputIssue(form.value));

  function select(id?: string) {
    if (!deps.available()) return;
    deps.selectOnly();
    selectedId.value = id;
  }

  function start(creating: boolean) {
    if (!creating && !selected.value || !deps.begin()) return;
    form.value = creating ? newFeatureForm() : featureForm(selected.value!);
    mode.value = creating ? "create" : "update";
    preview.value = undefined;
  }

  async function compare(deleting = false) {
    const state = deps.state.value, event = deps.event.value, api = deps.api();
    if (!state || !event?.canEdit || !api) return;
    if (deleting) {
      if (!selected.value || !deps.begin()) return;
      mode.value = "delete";
    }
    if (!deps.canWork() || issue.value) return;
    const target = selected.value;
    if (mode.value !== "create" && !target) return;
    const operation = mode.value === "delete"
      ? { type: "DeleteSpaceFeature" as const, featureId: target!.featureId }
      : { type: mode.value === "create" ? "CreateSpaceFeature" as const : "UpdateSpaceFeature" as const,
        featureId: mode.value === "create" ? null : target!.featureId, feature: featureInput(form.value) };
    const pending: PendingFeature = { eventId: event.eventId, draftId: state.draftId, baseRevision: state.revision,
      commandId: createUuid(), spaceFeature: operation };
    await deps.run(async () => {
      try {
        const candidate = await api.previewFeature(pending);
        if (candidate.baseRevision !== pending.baseRevision) {
          deps.conflict();
          throw new VenueHttpError(409, "REVISION_CONFLICT", "空间要素基线已变化，请重新加载后预览。");
        }
        preview.value = candidate;
        deps.acceptPreview(pending);
        deps.report("空间要素预览尚未保存，物品与席位保持不变。");
      } catch (cause) {
        if (cause instanceof VenueHttpError && cause.status === 409) deps.conflict();
        if (!(cause instanceof VenueHttpError) || cause.status >= 500) {
          throw new VenueHttpError(503, "FEATURE_PREVIEW_UNAVAILABLE", "无法读取空间要素预览，请重试。");
        }
        throw cause;
      }
    });
  }

  function accept(next: DraftState) {
    const previous = deps.state.value?.document.features ?? [];
    if (preview.value?.type === "CreateSpaceFeature") {
      selectedId.value = next.document.features.find(item => !previous.some(old => old.featureId === item.featureId))?.featureId;
      deps.selectOnly();
    } else if (selectedId.value && !next.document.features.some(item => item.featureId === selectedId.value)) {
      selectedId.value = undefined;
    }
    end();
  }

  /** 将已选空间要素同步进编辑表单并进入更新态，支持选中即编辑。 */
  function beginUpdateWith(next: ReturnType<typeof featureForm>) {
    if (!selected.value) return false;
    if (mode.value !== "update" && !deps.begin()) return false;
    form.value = next;
    mode.value = "update";
    preview.value = undefined;
    return true;
  }

  function end() {
    mode.value = preview.value = undefined;
    form.value = newFeatureForm();
  }

  watch(() => deps.state.value?.draftId, (next, previous) => {
    if (next !== previous) { selectedId.value = undefined; end(); }
  });

  return { selectedId, selected, form, mode, preview, issue, select, start, beginUpdateWith, compare, accept, end };
}
