import { it, expect, vi } from 'vitest';
import { dispatchObjectEdit } from '../src/venue/dispatch-object-edit';
import { useVenueDraft } from '../src/venue/useVenueDraft';
import type { DraftState, VenueEntity } from '../src/venue/venue-draft-api';
import { scopedComposable } from './scoped-composable';

const createSession = scopedComposable(useVenueDraft);

/**
 * 用实际用例层、HTTP 序列化和独立回执核对命令，不复用验证页的模拟历史。
 */
async function setup(locked = false, canEdit = true) {
  const entity: VenueEntity = {
    entityId: 'a',
    kind: 'LONG_TABLE',
    name: '长桌',
    x: 4,
    z: 5,
    width: 2,
    depth: 1,
    height: 0.75,
    rotationY: 0,
    anchors: [],
    locked: false,
    assetVersionId: null,
    templateVersionId: 'demo',
  };
  const state: DraftState = {
    draftId: 'draft',
    revision: 4,
    document: {
      schemaVersion: 2,
      sceneId: 'scene',
      coordinateSystem: 'Y_UP_METERS',
      origin: 'NORTHWEST_FLOOR',
      room: {
        roomId: 'hall',
        name: '合成',
        width: 16,
        depth: 12,
        height: 4,
        source: { kind: 'SYNTHETIC', detail: '测试' },
      },
      features: [],
      entities: [entity, { ...entity, x: 9, entityId: 'b', locked }],
    },
  };
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      Response.json([{ eventId: 'e', canEdit, name: '活动' }]),
    )
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json(state));
  const session = createSession(fetch);
  await session.signIn('demo', '');
  await session.chooseEvent('e');
  await session.openDraft('draft');
  session.selectMany(['a', 'b']);
  const reply = () =>
    fetch.mockResolvedValueOnce(
      Response.json({ commandId: 'ok', state: { ...state, revision: 5 } }),
    );
  return { session, fetch, reply };
}
const edit = {
  draftId: 'draft',
  revision: 4,
  ids: ['a', 'b'],
  dx: 1,
  dz: 0,
  degrees: 90,
};
it('多选只投递一次 MOVE，按右手方向旋转，重复基线不会再次提交', async () => {
  const { session, fetch, reply } = await setup();
  reply();
  await dispatchObjectEdit(session, edit);
  expect(JSON.parse(String(fetch.mock.calls[3][1]?.body))).toMatchObject({
    type: 'BatchObjects',
    baseRevision: 4,
    batch: {
      mode: 'MOVE',
      entityIds: ['a', 'b'],
      dx: 1,
      dz: 0,
      yawDegrees: -90,
    },
  });
  await dispatchObjectEdit(session, edit);
  expect(fetch).toHaveBeenCalledTimes(4);
});
it('单件按原始身份提交世界坐标和弧度', async () => {
  const { session, fetch, reply } = await setup();
  reply();
  session.selectMany(['a']);
  await dispatchObjectEdit(session, { ...edit, ids: ['a'] });
  expect(JSON.parse(String(fetch.mock.calls[3][1]?.body))).toMatchObject({
    type: 'TransformObject',
    baseRevision: 4,
    entityId: 'a',
    x: 5,
    z: 5,
    rotationY: -Math.PI / 2,
  });
});
it('部分越界、无权限、锁定、过期、无效角度和选择漂移都不能发送', async () => {
  for (const [locked, editable] of [
    [true, true],
    [false, false],
    [false, true],
  ]) {
    const { session, fetch } = await setup(locked, editable);
    for (const change of [
      { dx: 7 },
      { draftId: 'other' },
      { revision: 2 },
      { degrees: NaN },
      { ids: ['a'] },
      { ids: ['a', 'a'] },
      ...(!editable || locked ? [{}] : []),
    ]) {
      expect(
        await dispatchObjectEdit(session, { ...edit, ...change }),
      ).toBeTruthy();
    }
    expect(fetch).toHaveBeenCalledTimes(3);
  }
});
it('响应丢失保留冻结命令，并阻止新手势', async () => {
  const { session, fetch } = await setup();
  fetch.mockRejectedValueOnce(new TypeError('offline'));
  await dispatchObjectEdit(session, edit);
  expect(session.phase.value).toBe('unknown');
  const pending = session.candidate.value;
  await dispatchObjectEdit(session, { ...edit, dx: 2 });
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(session.candidate.value).toBe(pending);
});
