import { mountObjectEditor } from '@itagan/venue-engine/objects';
import { meetingDocument } from './meeting-sdk-document';
import type { CanvasFrame, MountCanvas } from '../../src/venue/pixi-runtime';

/**
 * 此模块是可选 SDK 包的正式入口。只读取服务端原始锚点及物品锁，
 * 不导入验证页、示例、模拟传输，也不在视图内维护第二份历史。
 */
function snapshot({ document, draftId, revision, selection }: CanvasFrame) {
  return {
    document: meetingDocument(document),
    draftId,
    revision,
    selection,
    locked: document.entities.filter((e) => e.locked).map((e) => e.entityId),
  };
}
export const mount: MountCanvas = async (host, frame, actions) => {
  const editor = await mountObjectEditor(host, snapshot(frame), {
    ...actions,
    cacheBudget: { overviewBytes: 16 * 1024 ** 2, rowBytes: 12 * 1024 ** 2, releaseInactive: true },
  });
  return { ...editor, syncTool: editor.toolkit.sync, update: (next) => editor.update(snapshot(next)) };
};
