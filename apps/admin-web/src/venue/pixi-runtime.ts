import { createGeometryProjection } from './geometry-projection';
import {
  mountObjectEditor,
  type ObjectPreviewShape,
  type ObjectPreviewStyle,
  type ProjectedMarker,
  type VenueMarker,
} from '@itagan/venue-engine/objects';
import type { DraftState } from './venue-draft-api';
import type { dispatchObjectEdit } from './dispatch-object-edit';
import { meetingDocument } from './meeting-sdk-document';
import {
  MEETING_ROOM_THEME,
  meetingEntityRegistry,
} from './pixi-equipment';
import { EDITOR_MARKER_OPTIONS } from './pixi-overlays';

/**
 * 工作台只交付可见场景和草稿基线。SDK 不接收鉴权、名单或历史写入能力。
 */
export type GestureBase = Readonly<{ draftId: string; revision: number; copy?: boolean }>;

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

export type EditorPreviewStyle = ObjectPreviewStyle;
export type EditorPreviewShape = ObjectPreviewShape;
export type EditorMarkerAnchor = VenueMarker['anchor'];
export type EditorMarker = VenueMarker;
export type ProjectedEditorMarker = ProjectedMarker;

export type CanvasActions = {
  tools: () => CanvasTools;
  draft: (event: CanvasDraft) => void;
  enabled: () => boolean;
  snap: () => boolean;
  select: (ids: string[]) => void;
  commit: (intent: Parameters<typeof dispatchObjectEdit>[1]) => void;
  onMarkers?: (markers: ProjectedEditorMarker[]) => void;
  onPlaceHover?: (point: { x: number; z: number } | undefined) => void;
  onPlaceClick?: (point: { x: number; z: number }) => void;
};

export type CanvasInstance = {
  update: (frame: CanvasFrame) => void;
  select: (ids: readonly string[]) => void;
  fit: () => void;
  focusBounds: (bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, options?: { padding?: number; maxScale?: number }) => void;
  focusEntity: (entityId: string, options?: { padding?: number; maxScale?: number }) => void;
  /**
   * 工具或吸附模式切换时结束当前预览，并重新读取宿主的编辑模式。
   */
  syncTool: () => void;
  setPlacingMode: (active: boolean) => void;
  worldPointFromClient: (clientX: number, clientY: number) => { x: number; z: number } | undefined;
  screenPoint: (x: number, z: number) => { x: number; y: number };
  getViewport: () => { scale: number; center: { x: number; z: number } };
  setViewport: (state: Partial<{ scale: number; center: { x: number; z: number } }>) => void;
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

export const mount: MountCanvas = async (host, frame, actions) => {
  const project = createGeometryProjection(meetingDocument);
  /**
   * 选择和锁定只替换交互快照。切草稿时强制更新几何。
   */
  function snapshot({document, draftId, revision, selection}: CanvasFrame) {
    const projection = project(document, draftId);
    return {
      document: projection.document, geometryRevision: projection.geometryRevision, draftId, revision, selection,
      locked: document.entities.filter(e => e.locked).map(e => e.entityId),
    };
  }
  let active = true;
  let placingMode = false;
  let editorRef: Awaited<ReturnType<typeof mountObjectEditor>> | undefined;

  function syncMarkers() {
    if (!active || !editorRef || !actions.onMarkers) return;
    actions.onMarkers(editorRef.projectMarkers());
  }

  const editor = await mountObjectEditor(host, snapshot(frame), {
    ...actions,
    markers: EDITOR_MARKER_OPTIONS,
    onViewChange: () => syncMarkers(),
    showRoom: true,
    showFeatures: true,
    clearSelectionOnEscape: true,
    theme: MEETING_ROOM_THEME,
    entityRegistry: meetingEntityRegistry,
    cacheBudget: {
      overviewBytes: 16 * 1024 ** 2,
      rowBytes: 12 * 1024 ** 2,
      releaseInactive: true,
    },
  });
  editorRef = editor;

  editor.toolkit.register('meeting.place', {
    move({ x, z }) {
      if (!active || !placingMode) return;
      actions.onPlaceHover?.({ x, z });
    },
    end() {
      // 点击落位由宿主容器 click + worldPointFromClient 统一派发，此处仅占位以抑制默认框选/拖拽。
    },
    leave() {
      actions.onPlaceHover?.(undefined);
    },
    cancel() {
      actions.onPlaceHover?.(undefined);
    },
  });

  return {
    ...editor,
    syncTool: () => {
      if (placingMode) {
        editor.toolkit.activate('meeting.place');
      } else {
        editor.toolkit.sync();
      }
    },
    setPlacingMode: (next: boolean) => {
      placingMode = next;
      if (next) {
        editor.toolkit.activate('meeting.place');
      } else {
        actions.onPlaceHover?.(undefined);
        editor.toolkit.sync();
      }
    },
    worldPointFromClient: (clientX: number, clientY: number) => {
      if (!active) return undefined;
      const canvasEl = host.querySelector('canvas');
      const rect = (canvasEl ?? host).getBoundingClientRect();
      if (!rect.width || !rect.height) return undefined;
      const p0 = editor.screenPoint(0, 0);
      const p1 = editor.screenPoint(1, 1);
      const sx = p1.x - p0.x;
      const sz = p1.y - p0.y;
      if (!Number.isFinite(sx) || !Number.isFinite(sz) || Math.abs(sx) < 1e-6 || Math.abs(sz) < 1e-6) {
        return undefined;
      }
      return {
        x: Math.round(((clientX - rect.left - p0.x) / sx) * 100) / 100,
        z: Math.round(((clientY - rect.top - p0.y) / sz) * 100) / 100,
      };
    },
    update: (next) => editor.update(snapshot(next)),
    destroy: () => {
      active = false;
      placingMode = false;
      editorRef = undefined;
      editor.destroy();
    },
  };
};
