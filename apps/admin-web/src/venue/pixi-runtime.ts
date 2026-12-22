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
export type EditorPreviewStyle = {
  floorId?: string;
  fill?: string | null;
  fillAlpha?: number;
  stroke?: string | null;
  strokeWidth?: number;
  strokeAlpha?: number;
  dash?: boolean | readonly [number, number];
};
export type EditorPreviewShape = EditorPreviewStyle &
  (
    | { kind: 'rect'; x: number; z: number; width: number; depth: number; rotation?: number }
    | { kind: 'circle'; x: number; z: number; radius: number }
    | { kind: 'polygon'; points: readonly { x: number; z: number }[] }
  );
export type EditorMarkerAnchor =
  | { kind: 'seat'; id: string }
  | { kind: 'entity'; id: string }
  | { kind: 'point'; floorId: string; x: number; y?: number; z: number };
export type EditorMarker = {
  id: string;
  anchor: EditorMarkerAnchor;
  label: string;
  style?: string;
  priority?: number;
  minScale?: number;
  maxScale?: number;
  offset?: { x: number; y: number };
  interactive?: boolean;
};
export type ProjectedEditorMarker = {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  background: string;
  color: string;
  interactive: boolean;
};
export type CanvasActions = {
  tools: () => CanvasTools;
  draft: (event: CanvasDraft) => void;
  enabled: () => boolean;
  snap: () => boolean;
  select: (ids: string[]) => void;
  commit: (intent: Parameters<typeof dispatchObjectEdit>[1]) => void;
  onMarkers?: (markers: ProjectedEditorMarker[]) => void;
};
export type CanvasInstance = {
  update: (frame: CanvasFrame) => void;
  select: (ids: readonly string[]) => void;
  fit: () => void;
  /**
   * 工具或吸附模式切换时结束当前预览，并重新读取宿主的编辑模式。
   */
  syncTool: () => void;
  setPreviewShapes: (items: readonly EditorPreviewShape[]) => void;
  setMarkers: (items: readonly EditorMarker[]) => void;
  patchMarkers: (changes: Iterable<readonly [string, EditorMarker | null]>) => void;
  projectMarkers: () => ProjectedEditorMarker[];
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
