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
type Size = { width: number; depth: number };
type Rect = Size & { x: number; z: number };
export type CanvasTools = {
  room: Size;
  features: readonly (Rect & {
    id: string;
    edgeOnly: boolean;
    wall: boolean;
    locked: boolean;
  })[];
  selected?: string;
  locked: boolean;
  preset?: Size & { wall: boolean };
  draw: boolean;
  measure: boolean;
  rulers: boolean;
} & import('../venue-display').CanvasDisplay;
export type CanvasDraft = Pick<CanvasFrame, 'draftId' | 'revision'> &
  (
    | { type: 'select'; id: string }
    | { type: 'move'; id: string; rect: Rect }
    | { type: 'place' | 'draw'; rect: Rect }
  );
export type CanvasActions = {
  tools: () => CanvasTools;
  draft: (event: CanvasDraft) => void;
  enabled: () => boolean;
  snap: () => boolean;
  select: (ids: string[]) => void;
  commit: (intent: Parameters<typeof dispatchObjectEdit>[1]) => void;
};
export type CanvasInstance = {
  update: (frame: CanvasFrame) => void;
  select: (ids: readonly string[]) => void;
  fit: () => void;
  /**
   * 工具或吸附模式切换时结束当前预览，并重新读取宿主的编辑模式。
   */
  syncTool: () => void;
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
