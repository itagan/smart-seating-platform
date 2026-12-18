import type { DraftState } from './venue-draft-api';
import type { dispatchObjectEdit } from './dispatch-object-edit';

/**
 * 工作台只交付可见场景和草稿基线。SDK 不接收鉴权、名单或历史写入能力。
 * 默认构建没有本地 SDK 依赖，开启构建开关时由 Vite 替换为真实适配器。
 */
export type CanvasFrame = Pick<
  DraftState,
  'draftId' | 'revision' | 'document'
> & { selection: readonly string[] };
export type CanvasActions = {
  enabled: () => boolean;
  snap: () => boolean;
  select: (ids: string[]) => void;
  commit: (intent: Parameters<typeof dispatchObjectEdit>[1]) => void;
};
export type CanvasInstance = {
  update: (frame: CanvasFrame) => void;
  select: (ids: readonly string[]) => void;
  fit: () => void;
  cancel: () => void;
  destroy: () => void;
};
export type MountCanvas = (
  host: HTMLElement,
  frame: CanvasFrame,
  actions: CanvasActions,
) => Promise<CanvasInstance>;
export const mount: MountCanvas = async () => {
  throw new Error('未启用 PixiJS');
};
