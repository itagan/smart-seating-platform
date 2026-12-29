import { createUuid } from '../../../shared/uuid';
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import { VenueHttpError, type DraftState, type EventSummary } from './venue-draft-api';
import type { PendingReview, ReviewApi, ReviewDetail, ReviewPhase, ReviewReply, ReviewSummary } from './venue-review-version';

type Dependencies = {
  api: () => ReviewApi | undefined;
  state: Readonly<Ref<DraftState | undefined>>; event: Readonly<Ref<EventSummary | undefined>>;
  available: () => boolean; reloadDraft: () => Promise<void>;
};

/**
 * 固定版本用例不接受草稿替换回调；旧几何只进 detail，绝不写 state。
 * 同一时刻只有一个请求；上下文令牌隔离晚响应，丢响应保留原创建意图供幂等重放。
 */
export function useVenueReviewVersions(deps: Dependencies) {
  const view = ref(false), name = ref('');
  const items = shallowRef<readonly ReviewSummary[]>([]), detail = shallowRef<ReviewDetail>();
  const nextBeforeVersion = shallowRef<number | null>(null);
  const busy = ref(false), error = ref(''), phase = ref<ReviewPhase>('ready');
  const observedRevision = ref(0);
  const currentRevision = computed(() => Math.max(deps.state.value?.revision ?? 0, observedRevision.value));
  let pending: PendingReview | undefined;
  let token = 0;
  onScopeDispose(() => { token++; pending = undefined; });
  const context = () => `${deps.event.value?.eventId ?? ''}/${deps.state.value?.draftId ?? ''}`;
  watch(context, () => {
    token++; view.value = false; busy.value = false; name.value = ''; error.value = '';
    phase.value = 'ready'; items.value = []; detail.value = pending = undefined;
    nextBeforeVersion.value = null; observedRevision.value = 0;
  }, { flush: 'sync' });

  function observe(reply: ReviewReply) {
    detail.value = reply.version;
    observedRevision.value = Math.max(observedRevision.value, reply.currentRevision);
    // 读取其他版本不能替代尚未查明的创建结果；保留原请求的重试通路。
    if (phase.value !== 'unknown' && currentRevision.value > (deps.state.value?.revision ?? 0)) {
      phase.value = 'conflict'; error.value = '草稿已有新修订；评审保持固定，请加载最新草稿并核对后再创建。';
    }
  }
  async function open() {
    if (!deps.state.value || !deps.event.value || !deps.available()) return;
    view.value = true;
    await refresh();
  }
  function close() {
    if (busy.value) return;
    view.value = false;
    // 未知请求在同一草稿内仍可重试；明确切换上下文才清除本地跟踪，已保存版本仍在列表。
  }

  async function refresh(more = false) {
    const api = deps.api(), state = deps.state.value, event = deps.event.value;
    if (!view.value || !api || !state || !event || busy.value || (more && nextBeforeVersion.value === null)) return;
    const current = ++token; busy.value = true;
    if (phase.value === 'ready') error.value = '';
    try {
      const page = await api.reviewVersions(event.eventId, state.draftId, more ? nextBeforeVersion.value! : undefined);
      if (current !== token) return;
      const merged = more ? [...items.value, ...page.items] : page.items;
      items.value = [...new Map(merged.map(item => [item.reviewId, item])).values()];
      nextBeforeVersion.value = page.nextBeforeVersion;
    } catch (cause) {
      if (current === token) error.value = cause instanceof VenueHttpError ? cause.message : '无法读取评审列表，请重试。';
    } finally { if (current === token) busy.value = false; }
  }

  async function select(reviewId: string) {
    const api = deps.api(), state = deps.state.value, event = deps.event.value;
    if (!view.value || !api || !state || !event || busy.value) return;
    const current = ++token; busy.value = true; detail.value = undefined;
    if (phase.value === 'ready') error.value = '';
    try {
      const reply = await api.reviewVersion(event.eventId, state.draftId, reviewId);
      if (current === token) observe(reply);
    } catch (cause) {
      if (current === token) error.value = cause instanceof VenueHttpError ? cause.message : '无法读取此评审版本，请重试。';
    } finally { if (current === token) busy.value = false; }
  }

  async function create(retry = false) {
    const api = deps.api(), state = deps.state.value, event = deps.event.value;
    if (!view.value || !api || !state || !event?.canEdit || busy.value) return;
    if (retry ? phase.value !== 'unknown' || !pending : phase.value !== 'ready') return;
    if (!retry) {
      const trimmed = name.value.trim();
      if (!trimmed || Array.from(trimmed).length > 80) { error.value = '请输入1–80字评审名称。'; return; }
      pending = Object.freeze({ eventId: event.eventId, draftId: state.draftId, baseRevision: state.revision,
        commandId: createUuid(), name: trimmed });
    }
    const current = ++token; busy.value = true; error.value = '';
    try {
      const reply = await api.createReview(pending!);
      if (current !== token) return;
      pending = undefined; phase.value = 'ready'; observe(reply);
      // 保留已载入页与游标；插入去重，不因保存新版本丢掉用户正在查看的历史范围。
      items.value = [reply.version.summary, ...items.value.filter(item => item.reviewId !== reply.version.summary.reviewId)]
        .sort((a, b) => b.version - a.version);
    } catch (cause) {
      if (current !== token) return;
      if (cause instanceof VenueHttpError && cause.status < 500) {
        phase.value = cause.status === 409 ? 'conflict' : 'ready'; pending = undefined; error.value = cause.message;
      } else {
        phase.value = 'unknown'; error.value = '评审保存结果待确认；请使用原请求重试，草稿几何未改变。';
      }
    } finally { if (current === token) busy.value = false; }
  }

  async function reload() {
    if (!view.value || busy.value || phase.value !== 'conflict') return;
    const current = ++token; busy.value = true; error.value = '';
    try {
      await deps.reloadDraft();
      if (current === token) { phase.value = 'ready'; observedRevision.value = deps.state.value?.revision ?? 0; }
    } catch (cause) {
      if (current === token) error.value = cause instanceof VenueHttpError ? cause.message : '无法加载最新草稿，请重试。';
    } finally { if (current === token) busy.value = false; }
  }
  return { view, name, items, detail, nextBeforeVersion, busy, error, phase, currentRevision,
    open, close, refresh, select, create, reload };
}
