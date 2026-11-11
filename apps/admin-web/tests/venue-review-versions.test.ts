import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, shallowRef } from 'vue';
import { useVenueReviewVersions } from '../src/venue/useVenueReviewVersions';
import { VenueHttpError, type DraftState, type EventSummary } from '../src/venue/venue-draft-api';
import type { PendingReview, ReviewPage, ReviewReply } from '../src/venue/venue-review-version';

const scopes: ReturnType<typeof effectScope>[] = [];
afterEach(() => { scopes.splice(0).forEach(scope => scope.stop()); });
const document: DraftState['document'] = {
  schemaVersion: 2, sceneId: 'scene-fixed', coordinateSystem: 'Y_UP_METERS', origin: 'NORTHWEST_FLOOR',
  room: { roomId: 'room-fixed', name: '会场', width: 18, depth: 12.5, height: 4.5,
    source: { kind: 'USER_UNVERIFIED', detail: '测试来源' } }, entities: [], features: [],
};
function reply(id = 'old', version = 1, baseRevision = 3, currentRevision = baseRevision): ReviewReply {
  return { currentRevision, version: { summary: { reviewId: id, version, name: `评审${version}`, baseRevision,
    createdAt: '2026-11-11T00:00:00Z', createdBy: 'editor', documentHash: 'a'.repeat(64),
    objectCount: 0, seatCount: 0, featureCount: 0 }, snapshot: { formatVersion: 1, document, spaceReport: null } } };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function fixture(canEdit = true) {
  const state = shallowRef<DraftState | undefined>({ draftId: 'draft-a', revision: 3, document });
  const event = shallowRef<EventSummary | undefined>({ eventId: 'event-a', name: '活动', canEdit });
  const api = {
    reviewVersions: vi.fn(async (_event: string, _draft: string, _before?: number): Promise<ReviewPage> =>
      ({ items: [reply().version.summary], nextBeforeVersion: null })),
    reviewVersion: vi.fn(async (_event: string, _draft: string, id: string): Promise<ReviewReply> => reply(id)),
    createReview: vi.fn(async (request: PendingReview): Promise<ReviewReply> => reply(request.commandId, 2, request.baseRevision)),
  };
  const reloadDraft = vi.fn(async () => { state.value = { ...state.value!, revision: 4 }; });
  const scope = effectScope(); scopes.push(scope);
  const subject = scope.run(() => useVenueReviewVersions({ api: () => api, state, event, available: () => true, reloadDraft }))!;
  return { state, event, api, reloadDraft, subject };
}

describe('固定评审会话边界', () => {
  it('只读、窗口关闭及空名称不能创建；固定结果不会替换草稿或历史', async () => {
    const viewer = fixture(false); await viewer.subject.open(); viewer.subject.name.value = '只读';
    await viewer.subject.create(); expect(viewer.api.createReview).not.toHaveBeenCalled();
    const { state, api, subject } = fixture();
    subject.name.value = '窗口未开'; await subject.create(); expect(api.createReview).not.toHaveBeenCalled();
    await subject.open(); subject.name.value = ' '; await subject.create(); expect(api.createReview).not.toHaveBeenCalled();
    const baseline = state.value;
    subject.name.value = '场务确认'; await subject.create();
    expect(subject.detail.value?.summary.version).toBe(2);
    expect(state.value).toBe(baseline);
    expect(subject.items.value).toHaveLength(2);
  });

  it('丢响应后使用冻结请求重放；修改输入或草稿修订不覆盖原意图', async () => {
    const { state, api, subject } = fixture(); await subject.open(); subject.name.value = '原始名称';
    api.createReview.mockRejectedValueOnce(new TypeError('lost response'));
    await subject.create(); expect(subject.phase.value).toBe('unknown');
    const original = api.createReview.mock.calls[0]![0];
    subject.name.value = '程序侧新输入'; state.value = { ...state.value!, revision: 4 };
    api.createReview.mockResolvedValue(reply(original.commandId, 2, 3, 4));
    await subject.create(true);
    expect(api.createReview.mock.calls[1]![0]).toBe(original);
    expect(original).toMatchObject({ name: '原始名称', baseRevision: 3 });
    expect(subject.items.value.filter(item => item.reviewId === original.commandId)).toHaveLength(1);
    expect(subject.detail.value?.summary.baseRevision).toBe(3);
  });

  it('unknown期间读另一个版本不截断原请求重试，关闭重开仍可查回', async () => {
    const { api, subject } = fixture(); await subject.open(); subject.name.value = '原请求';
    api.createReview.mockRejectedValueOnce(new Error('network'));
    await subject.create(); const original = api.createReview.mock.calls[0]![0];
    api.reviewVersion.mockResolvedValueOnce(reply('different', 8, 4, 5));
    await subject.select('different');
    expect(subject.phase.value).toBe('unknown');
    subject.close(); await subject.open();
    await subject.create(true);
    expect(api.createReview.mock.calls[1]![0]).toBe(original);
  });

  it('409保留名称；重新加载失败可重试，随后按新基线生成新请求', async () => {
    const { state, api, reloadDraft, subject } = fixture(); await subject.open(); subject.name.value = '保留名称';
    api.createReview.mockRejectedValueOnce(new VenueHttpError(409, 'REVISION_CONFLICT', '旧基线'));
    await subject.create(); expect(subject.phase.value).toBe('conflict');
    const original = api.createReview.mock.calls[0]![0];
    reloadDraft.mockRejectedValueOnce(new Error('offline'));
    await subject.reload(); expect(subject.phase.value).toBe('conflict');
    await subject.reload(); expect(state.value?.revision).toBe(4);
    expect(subject.name.value).toBe('保留名称');
    await subject.create(); const next = api.createReview.mock.calls[1]![0];
    expect(next.baseRevision).toBe(4); expect(next.commandId).not.toBe(original.commandId);
  });

  it.each(['list', 'detail', 'create'] as const)('%s晚响应不能污染已切换的活动和草稿', async operation => {
    const { state, event, api, subject } = fixture(); await subject.open();
    const pendingReply = deferred<ReviewReply>(), pendingPage = deferred<ReviewPage>();
    let active: Promise<void>;
    if (operation === 'list') { api.reviewVersions.mockReturnValueOnce(pendingPage.promise); active = subject.refresh(); }
    else if (operation === 'detail') { api.reviewVersion.mockReturnValueOnce(pendingReply.promise); active = subject.select('old'); }
    else {
      subject.name.value = '旧活动保存'; api.createReview.mockReturnValueOnce(pendingReply.promise); active = subject.create();
    }
    expect(subject.busy.value).toBe(true);
    event.value = { eventId: 'event-b', name: '新活动', canEdit: true }; state.value = undefined;
    pendingReply.resolve(reply('late')); pendingPage.resolve({ items: [reply('late').version.summary], nextBeforeVersion: 1 });
    await active;
    expect(subject.view.value).toBe(false); expect(subject.detail.value).toBeUndefined();
    expect(subject.items.value).toEqual([]); expect(subject.name.value).toBe('');
    expect(subject.busy.value).toBe(false); expect(subject.error.value).toBe('');
  });

  it('busy禁止重复保存与关闭，成功后不重复计入相同评审', async () => {
    const { api, subject } = fixture(); await subject.open(); subject.name.value = '只保存一次';
    const pending = deferred<ReviewReply>(); api.createReview.mockReturnValueOnce(pending.promise);
    const first = subject.create(); await subject.create(); subject.close();
    expect(subject.view.value).toBe(true); expect(api.createReview).toHaveBeenCalledTimes(1);
    pending.resolve(reply('old')); await first;
    expect(subject.items.value.filter(item => item.reviewId === 'old')).toHaveLength(1);
  });

  it('分页追加去重且保留游标；刷新不会改写固定详情', async () => {
    const { api, subject } = fixture();
    api.reviewVersions.mockResolvedValueOnce({ items: [reply('new', 3).version.summary], nextBeforeVersion: 3 });
    await subject.open(); await subject.select('new'); const fixed = subject.detail.value;
    api.reviewVersions.mockResolvedValueOnce({ items: [reply('new', 3).version.summary, reply('old', 2).version.summary], nextBeforeVersion: 2 });
    await subject.refresh(true);
    expect(api.reviewVersions.mock.calls[1]![2]).toBe(3);
    expect(subject.items.value.map(item => item.reviewId)).toEqual(['new', 'old']);
    expect(subject.nextBeforeVersion.value).toBe(2);
    await subject.refresh(); expect(subject.detail.value).toBe(fixed);
  });

  it('列表失败保留旧列表；详情失败不能继续展示另一个版本的几何', async () => {
    const { api, subject } = fixture(); await subject.open(); await subject.select('old');
    const prior = subject.items.value; api.reviewVersions.mockRejectedValueOnce(new Error('offline'));
    await subject.refresh(); expect(subject.items.value).toBe(prior); expect(subject.error.value).toContain('无法读取');
    api.reviewVersion.mockRejectedValueOnce(new VenueHttpError(404, 'REVIEW_NOT_FOUND', '未找到此版本'));
    await subject.select('missing'); expect(subject.detail.value).toBeUndefined(); expect(subject.error.value).toBe('未找到此版本');
  });
});
