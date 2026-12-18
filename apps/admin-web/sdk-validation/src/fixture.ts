import type { DraftState, HistoryItem } from '../../src/venue/venue-draft-api';
import { sample } from './sample';

/**
 * 仅构造合成压力场景，每件圆桌 10 席。物体、锚点和座位 ID 均独立，
 * 号牌重复用于确认命中和历史恢复不依赖显示编号。
 */
export function fixture(large: boolean): DraftState {
  const doc = sample.document;
  const round = doc.entities.find((e) => e.kind === 'ROUND_TABLE')!;
  return {
    draftId: 'draft',
    revision: 1,
    document: large
      ? {
          ...doc,
          room: { ...doc.room, name: '万人厅', width: 160, depth: 100 },
          features: [],
          entities: Array.from({ length: 1000 }, (_, i) => ({
            ...round,
            name: '桌 ' + (i + 1),
            entityId: 'T' + i,
            x: 2 + (i % 40) * 4,
            z: 2 + Math.floor(i / 40) * 4,
            anchors: round.anchors.map((a) => ({
              ...a,
              seatId: i + '-' + a.seatId,
              anchorId: i + '-' + a.anchorId,
            })),
          })),
        }
      : {
          ...doc,
          entities: doc.entities.map((e) => ({
            ...e,
            locked: e.kind === 'STAGE',
          })),
        },
  };
}

/**
 * 会话内模拟服务只接受正式客户端序列化后的四类命令，不覆盖全局 fetch。
 * 历史保存前后快照，恢复时修订仍递增；服务回执按命令 ID 复用。
 */
export function localTransport(initial: DraftState): typeof fetch {
  type Entry = {
    item: HistoryItem;
    before: DraftState['document'];
    after: DraftState['document'];
  };
  const undo: Entry[] = [],
    redo: Entry[] = [];
  const replies = new Map<string, Response>();
  let state = initial;
  const root = '/api/v2/events',
    drafts = root + '/demo/scene-drafts',
    path = drafts + '/' + initial.draftId;
  return async (input, init) => {
    const url = String(input);
    if (url === root)
      return Response.json([{ eventId: 'demo', name: '验证', canEdit: true }]);
    if (url === drafts)
      return Response.json([
        {
          draftId: initial.draftId,
          revision: state.revision,
          roomName: state.document.room.name,
        },
      ]);
    if (url === path) return Response.json(state);
    if (url !== path + '/commands' || init?.method !== 'POST')
      throw new Error('不支持的验证请求');
    const cmd = JSON.parse(String(init.body));
    const fail = () =>
      Response.json(
        { message: '命令或历史基线无效', code: 'REVISION_CONFLICT' },
        { status: 409 },
      );
    if (
      !cmd.commandId ||
      new Headers(init.headers).get('Idempotency-Key') !== cmd.commandId
    )
      return fail();
    const existing = replies.get(cmd.commandId);
    if (existing) return existing.clone();
    if (cmd.baseRevision !== state.revision) return fail();
    const before = state.document;
    let document: typeof before;
    if (cmd.type === 'UndoDraft' || cmd.type === 'RedoDraft') {
      const back = cmd.type === 'UndoDraft',
        from = back ? undo : redo;
      const entry = from.at(-1);
      if (!entry || entry.item.commandId !== cmd.targetCommandId) return fail();
      from.pop();
      (back ? redo : undo).push(entry);
      document = back ? entry.before : entry.after;
    } else {
      const batch = cmd.type === 'BatchObjects' ? cmd.batch : undefined;
      if (batch ? batch.mode !== 'MOVE' : cmd.type !== 'TransformObject')
        return fail();
      const ids: string[] = batch ? batch.entityIds : [cmd.entityId];
      const targets = new Set(ids);
      if (
        !ids.length ||
        before.entities.filter((e) => targets.has(e.entityId) && !e.locked)
          .length !== ids.length
      )
        return fail();
      document = {
        ...before,
        entities: before.entities.map((e) => {
          if (!targets.has(e.entityId)) return e;
          if (!batch)
            return { ...e, x: cmd.x, z: cmd.z, rotationY: cmd.rotationY };
          const yaw = e.rotationY + (batch.yawDegrees * Math.PI) / 180;
          return {
            ...e,
            x: e.x + batch.dx,
            z: e.z + batch.dz,
            rotationY: Math.atan2(Math.sin(yaw), Math.cos(yaw)),
          };
        }),
      };
      undo.push({
        item: { commandId: cmd.commandId, label: cmd.type },
        before,
        after: document,
      });
      redo.length = 0;
    }
    state = {
      ...state,
      document,
      revision: state.revision + 1,
      history: {
        undo: undo.at(-1)?.item ?? null,
        redo: redo.at(-1)?.item ?? null,
      },
    };
    const response = Response.json({ state, commandId: cmd.commandId });
    replies.set(cmd.commandId, response.clone());
    return response;
  };
}
