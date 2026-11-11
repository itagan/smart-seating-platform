import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, shallowRef } from 'vue';
import { useVenueReviewVersions } from '../src/venue/useVenueReviewVersions';
import { VenueHttpError, type DraftState, type EventSummary } from '../src/venue/venue-draft-api';
import type { PendingReview, ReviewPage, ReviewReply } from '../src/venue/venue-review-version';

/**
 * V5B-T02 补充边界,与 venue-review-versions.test.ts(只读,10项正常路径)互补,不重复其覆盖:
 * 1) 同一活动内 draft-a→draft-b 的旧详情/晚到创建响应(现有用例只切活动,未覆盖同活动换草稿);
 * 2) 403/422 明确拒绝后的请求生命周期;3) unknown 重试遇 409 的零写入;4) effectScope 销毁后的晚到响应;
 * 5) 创建传输字段契约与基线来源。全部通过返回的会话状态与API端口观察,不依赖实现内部变量。
 */
const scopes: ReturnType<typeof effectScope>[] = [];
afterEach(() => { scopes.splice(0).forEach(scope => scope.stop()); });

const baseDocument: DraftState['document'] = {
  schemaVersion: 2, sceneId: 'scene-fixed', coordinateSystem: 'Y_UP_METERS', origin: 'NORTHWEST_FLOOR',
  room: { roomId: 'room-fixed', name: '会场', width: 18, depth: 12.5, height: 4.5,
    source: { kind: 'USER_UNVERIFIED', detail: '测试来源' } }, entities: [], features: [],
};
function reply(id = 'old', version = 1, baseRevision = 3, currentRevision = baseRevision): ReviewReply {
  return { currentRevision, version: { summary: { reviewId: id, version, name: `评审${version}`, baseRevision,
    createdAt: '2026-11-11T00:00:00Z', createdBy: 'editor', documentHash: 'a'.repeat(64),
    objectCount: 0, seatCount: 0, featureCount: 0 }, snapshot: { formatVersion: 1, document: baseDocument, spaceReport: null } } };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
/** 与现有fixture同构,但额外暴露scope以便验证销毁边界;state可替换以模拟同活动内切换草稿。 */
function fixture() {
  const state = shallowRef<DraftState | undefined>({ draftId: 'draft-a', revision: 3, document: baseDocument });
  const event = shallowRef<EventSummary | undefined>({ eventId: 'event-a', name: '活动', canEdit: true });
  const api = {
    reviewVersions: vi.fn(async (_event: string, _draft: string, _before?: number): Promise<ReviewPage> =>
      ({ items: [reply().version.summary], nextBeforeVersion: null })),
    reviewVersion: vi.fn(async (_event: string, _draft: string, id: string): Promise<ReviewReply> => reply(id)),
    createReview: vi.fn(async (request: PendingReview): Promise<ReviewReply> => reply(request.commandId, 2, request.baseRevision)),
  };
  const reloadDraft = vi.fn(async () => { state.value = { ...state.value!, revision: 4 }; });
  const scope = effectScope(); scopes.push(scope);
  const subject = scope.run(() => useVenueReviewVersions({ api: () => api, state, event, available: () => true, reloadDraft }))!;
  return { state, event, api, reloadDraft, scope, subject };
}

describe('固定评审会话额外边界(V5B-T02)', () => {
  it('同活动切换草稿时已加载详情与游标立即复位,窗口此后绑定新草稿', async () => {
    const { state, api, subject } = fixture();
    await subject.open(); await subject.select('old');
    expect(subject.detail.value?.summary.reviewId).toBe('old');
    // 仅替换draftId、活动不变:旧草稿详情绝不能留在新草稿的评审窗口里。
    state.value = { ...state.value!, draftId: 'draft-b', revision: 7, document: baseDocument };
    expect(subject.view.value).toBe(false);
    expect(subject.detail.value).toBeUndefined();
    expect(subject.items.value).toEqual([]);
    expect(subject.nextBeforeVersion.value).toBeNull();
    expect(subject.name.value).toBe('');
    expect(subject.phase.value).toBe('ready');
    await subject.open();
    expect(api.reviewVersions).toHaveBeenLastCalledWith('event-a', 'draft-b', undefined);
  });

  it('同活动draft-a晚到的详情响应不写入draft-b,重开按新草稿取列表', async () => {
    const { state, api, subject } = fixture();
    await subject.open();
    const stale = deferred<ReviewReply>();
    api.reviewVersion.mockReturnValueOnce(stale.promise);
    const active = subject.select('old');
    state.value = { ...state.value!, draftId: 'draft-b', revision: 7, document: baseDocument };
    stale.resolve(reply('stale-detail'));
    await active;
    expect(subject.detail.value).toBeUndefined();
    await subject.open();
    expect(api.reviewVersions).toHaveBeenLastCalledWith('event-a', 'draft-b', undefined);
    expect(subject.items.value).toHaveLength(1);
    expect(subject.detail.value).toBeUndefined();
  });

  it('同活动draft-a晚到的创建响应不写入draft-b窗口,新创建使用新草稿基线', async () => {
    const { state, api, subject } = fixture();
    await subject.open(); subject.name.value = 'draft-a保存';
    const stale = deferred<ReviewReply>();
    api.createReview.mockReturnValueOnce(stale.promise);
    const active = subject.create();
    state.value = { ...state.value!, draftId: 'draft-b', revision: 7, document: baseDocument };
    stale.resolve(reply('stale-create', 2));
    await active;
    expect(subject.view.value).toBe(false);
    expect(subject.detail.value).toBeUndefined();
    expect(subject.items.value).toEqual([]);
    expect(api.createReview).toHaveBeenCalledTimes(1);
    await subject.open(); subject.name.value = 'draft-b保存';
    api.createReview.mockResolvedValueOnce(reply('fresh-b', 3, 7));
    await subject.create();
    expect(api.createReview.mock.calls[1]![0]).toMatchObject({ draftId: 'draft-b', baseRevision: 7 });
    expect(subject.items.value.map(item => item.reviewId)).toEqual(['fresh-b', 'old']);
    expect(subject.detail.value?.summary.reviewId).toBe('fresh-b');
  });

  const explicitRejections: ReadonlyArray<{ status: number; code: string; message: string }> = [
    { status: 403, code: 'FORBIDDEN', message: '无权限创建评审' },
    { status: 422, code: 'INVALID_REVIEW_NAME', message: '评审名称不合法' },
  ];
  it.each(explicitRejections)('$status属于明确拒绝:不进入unknown、原请求不再重发、新创建换commandId且保留名称',
    async rejection => {
      const { api, subject } = fixture();
      await subject.open(); subject.name.value = '保留名称';
      api.createReview.mockRejectedValueOnce(new VenueHttpError(rejection.status, rejection.code, rejection.message));
      await subject.create();
      expect(subject.phase.value).toBe('ready');
      expect(subject.error.value).toBe(rejection.message);
      const original = api.createReview.mock.calls[0]![0];
      await subject.create(true);
      expect(api.createReview).toHaveBeenCalledTimes(1);
      expect(subject.detail.value).toBeUndefined();
      await subject.create();
      expect(api.createReview).toHaveBeenCalledTimes(2);
      const next = api.createReview.mock.calls[1]![0];
      expect(next.commandId).not.toBe(original.commandId);
      expect(next).toMatchObject({ name: '保留名称', baseRevision: 3, eventId: 'event-a', draftId: 'draft-a' });
      expect(subject.detail.value?.summary.reviewId).toBe(next.commandId);
    });

  it('unknown重试随后409:进入conflict、不写详情或列表副本、重载恢复后按新基线创建', async () => {
    const { api, subject } = fixture();
    await subject.open();
    const priorItems = subject.items.value;
    subject.name.value = '原请求';
    api.createReview.mockRejectedValueOnce(new TypeError('lost response'));
    await subject.create();
    expect(subject.phase.value).toBe('unknown');
    const original = api.createReview.mock.calls[0]![0];
    api.createReview.mockRejectedValueOnce(new VenueHttpError(409, 'REVISION_CONFLICT', '草稿已有新修订'));
    await subject.create(true);
    expect(subject.phase.value).toBe('conflict');
    // 409只是拒绝,绝不是创建成功:不允许落下任何详情或列表副本,否则重载后会与真实列表混读。
    expect(subject.detail.value).toBeUndefined();
    expect(subject.items.value).toBe(priorItems);
    expect(subject.items.value.filter(item => item.reviewId === original.commandId)).toHaveLength(0);
    expect(subject.name.value).toBe('原请求');
    await subject.create(true);
    expect(api.createReview).toHaveBeenCalledTimes(2);
    await subject.reload();
    expect(subject.phase.value).toBe('ready');
    subject.name.value = '换基线重提';
    await subject.create();
    const next = api.createReview.mock.calls[2]![0];
    expect(next.baseRevision).toBe(4);
    expect(next.commandId).not.toBe(original.commandId);
    expect(subject.detail.value?.summary.reviewId).toBe(next.commandId);
  });

  it('effectScope销毁后晚到的创建响应不更新旧会话的view/detail/items', async () => {
    const { api, scope, subject } = fixture();
    await subject.open();
    const itemsBefore = subject.items.value, viewBefore = subject.view.value;
    subject.name.value = '晚到响应';
    const stale = deferred<ReviewReply>();
    api.createReview.mockReturnValueOnce(stale.promise);
    const active = subject.create();
    scope.stop();
    stale.resolve(reply('after-dispose', 2));
    await active;
    expect(subject.detail.value).toBeUndefined();
    expect(subject.items.value).toBe(itemsBefore);
    expect(subject.items.value.filter(item => item.reviewId === 'after-dispose')).toHaveLength(0);
    expect(subject.view.value).toBe(viewBefore);
  });

  it('创建传输仅含五项意图字段;选中旧评审后基线取当前草稿修订而非详情基线', async () => {
    const { state, api, subject } = fixture();
    await subject.open(); await subject.select('old');
    const detailBase = subject.detail.value?.summary.baseRevision;
    expect(detailBase).toBe(3);
    state.value = { ...state.value!, revision: 6 };
    subject.name.value = '基于当前草稿';
    await subject.create();
    const transport = api.createReview.mock.calls[0]![0];
    // 服务只应收到创建意图;选中旧评审的文档、报告与客户端权限都不能随请求外发。
    expect(Object.keys(transport).sort()).toEqual(['baseRevision', 'commandId', 'draftId', 'eventId', 'name']);
    expect(transport).toMatchObject({ eventId: 'event-a', draftId: 'draft-a', baseRevision: 6, name: '基于当前草稿' });
    expect(transport.baseRevision).not.toBe(detailBase);
  });
});
