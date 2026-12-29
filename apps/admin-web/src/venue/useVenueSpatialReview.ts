import { createUuid } from '../../../shared/uuid';
import { computed, shallowRef, watch, type Ref } from 'vue';
import { VenueHttpError, type DraftState, type EventSummary, type venueDraftApi } from './venue-draft-api';
import type { PendingSpaceReport, SpaceReport } from './venue-spatial-review';

type Dependencies = {
  api: () => ReturnType<typeof venueDraftApi> | undefined;
  state: Readonly<Ref<DraftState | undefined>>; event: Readonly<Ref<EventSummary | undefined>>;
  available: () => boolean; reloadDraft: () => Promise<void>;
};
/** 检查请求与几何命令分开持有；失联保留原请求，过期报告不覆盖当前草稿或表单。 */
export function useVenueSpatialReview(deps: Dependencies) {
  const report = shallowRef<SpaceReport>();
  const busy = shallowRef(false), error = shallowRef('');
  const phase = shallowRef<'ready' | 'unknown' | 'conflict'>('ready');
  const observedRevision = shallowRef(0);
  const revision = computed(() => Math.max(deps.state.value?.revision ?? 0, observedRevision.value));
  const stale = computed(() => !!report.value && report.value.baseRevision !== revision.value);
  let pending: PendingSpaceReport | undefined;
  let token = 0;
  const context = () => `${deps.event.value?.eventId ?? ''}/${deps.state.value?.draftId ?? ''}`;
  watch(context, () => { token++; report.value = pending = undefined; observedRevision.value = 0; phase.value = 'ready'; error.value = ''; busy.value = false; }, { flush: 'sync' });
  function observe(currentRevision: number) {
    observedRevision.value = currentRevision;
    if (currentRevision > (deps.state.value?.revision ?? 0)) {
      phase.value = 'conflict'; error.value = '服务端草稿已有新修订，请加载后核对；旧报告不授权当前布局。';
    }
  }

  async function load() {
    const api = deps.api(), state = deps.state.value, event = deps.event.value;
    if (!api || !state || !event || busy.value || phase.value === 'unknown') return;
    const current = ++token; busy.value = true; error.value = '';
    try {
      const result = await api.latestSpaceReport(event.eventId, state.draftId);
      if (current === token) { report.value = result.report ?? undefined; observe(result.currentRevision); }
    } catch (cause) {
      if (current === token) error.value = cause instanceof VenueHttpError ? cause.message : '无法读取最近报告，请重试。';
    } finally { if (current === token) busy.value = false; }
  }

  async function run(retry = false) {
    const api = deps.api(), state = deps.state.value, event = deps.event.value;
    if (!api || !state || !event?.canEdit || !deps.available() || busy.value) return;
    if (retry ? !pending || phase.value !== 'unknown' : phase.value !== 'ready') return;
    if (!retry) pending = { eventId: event.eventId, draftId: state.draftId, commandId: createUuid(), baseRevision: state.revision };
    const current = ++token; busy.value = true; error.value = '';
    try {
      const result = await api.runSpaceReport(pending!);
      if (current !== token) return;
      report.value = result.report ?? undefined;
      phase.value = 'ready'; pending = undefined;
      observe(result.currentRevision);
    } catch (cause) {
      if (current !== token) return;
      if (cause instanceof VenueHttpError && cause.status < 500) {
        phase.value = cause.status === 409 ? 'conflict' : 'ready'; pending = undefined;
        error.value = cause.message;
      } else {
        phase.value = 'unknown';
        error.value = '报告生成结果待确认；草稿几何不受影响，请使用原请求重试。';
      }
    } finally { if (current === token) busy.value = false; }
  }

  async function reload() {
    if (busy.value || phase.value !== 'conflict') return;
    const current = ++token; busy.value = true; error.value = '';
    try {
      await deps.reloadDraft();
      if (current !== token) return;
      phase.value = 'ready';
    } catch (cause) {
      if (current === token) error.value = cause instanceof VenueHttpError ? cause.message : '无法加载最新草稿，请重试。';
    } finally { if (current === token) busy.value = false; }
    if (current === token && phase.value === 'ready') await load();
  }
  return { report, busy, error, phase, stale, revision, load, run, reload };
}
