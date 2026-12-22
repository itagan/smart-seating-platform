import {
  mountObjectEditor,
  type EntityRenderContext,
} from '@itagan/venue-engine/objects';
import { meetingDocument } from './meeting-sdk-document';
import { EDITOR_MARKER_OPTIONS } from '../../src/venue/pixi-overlays';
import type { CanvasFrame, MountCanvas } from '../../src/venue/pixi-runtime';

/**
 * 与 H5 2D 查看器同构的 x-* 自定义设备绘制钩子。
 * 返回 true 表示接管绘制，其余内置实体继续走 SDK 默认渲染。
 */
function drawMeetingEquipment(ctx: EntityRenderContext): boolean {
  const { entity, width: w, height: h, graphics: g } = ctx;
  const hw = w / 2;
  const hh = h / 2;

  switch (entity.kind) {
    case 'x-screen': {
      g.rect(-hw, -hh, w, h)
        .fill({ color: '#0f172a', alpha: 0.92 })
        .stroke({ color: '#38bdf8', width: 2 });
      const inset = Math.min(3, w * 0.08, h * 0.25);
      g.rect(
        -hw + inset,
        -hh + inset,
        Math.max(2, w - inset * 2),
        Math.max(2, h - inset * 2),
      ).fill({ color: '#1e3a8a', alpha: 0.65 });
      return true;
    }
    case 'x-podium': {
      g.roundRect(-hw, -hh, w, h, Math.min(6, w * 0.2, h * 0.2))
        .fill({ color: '#78350f', alpha: 0.9 })
        .stroke({ color: '#f59e0b', width: 1.5 });
      g.circle(0, 0, Math.max(2, Math.min(w, h) * 0.16)).fill({
        color: '#fde68a',
        alpha: 0.95,
      });
      return true;
    }
    case 'x-av-desk': {
      g.roundRect(-hw, -hh, w, h, 3)
        .fill({ color: '#1e293b', alpha: 0.9 })
        .stroke({ color: '#94a3b8', width: 1.5 });
      const cols = Math.max(2, Math.min(4, Math.floor(w / 10)));
      const gap = w / (cols + 1);
      for (let i = 1; i <= cols; i++) {
        g.circle(-hw + gap * i, 0, Math.max(1.2, Math.min(w, h) * 0.1)).fill({
          color: '#38bdf8',
          alpha: 0.85,
        });
      }
      return true;
    }
    case 'x-camera': {
      const r = Math.max(3, Math.min(hw, hh) * 0.8);
      g.circle(0, 0, r)
        .fill({ color: '#334155', alpha: 0.92 })
        .stroke({ color: '#cbd5e1', width: 1.5 });
      g.circle(0, 0, r * 0.45).fill({ color: '#0ea5e9', alpha: 0.9 });
      return true;
    }
    case 'x-light': {
      const r = Math.max(3, Math.min(hw, hh) * 0.75);
      g.circle(0, 0, r)
        .fill({ color: '#fef08a', alpha: 0.75 })
        .stroke({ color: '#eab308', width: 1.5 });
      return true;
    }
    case 'x-barrier': {
      g.rect(-hw, -hh, w, h)
        .fill({ color: '#475569', alpha: 0.82 })
        .stroke({ color: '#f97316', width: 1.5 });
      return true;
    }
    case 'x-reception': {
      g.roundRect(-hw, -hh, w, h, Math.min(6, h * 0.35))
        .fill({ color: '#0f766e', alpha: 0.88 })
        .stroke({ color: '#5eead4', width: 1.5 });
      return true;
    }
    default:
      return false;
  }
}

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
  let active = true;
  let lastMarkerSignature = '';
  let editorRef: Awaited<ReturnType<typeof mountObjectEditor>> | undefined;
  function syncMarkers() {
    if (!active || !editorRef || !actions.onMarkers) return;
    const projected = editorRef.projectMarkers();
    const signature = projected
      .map((m) => `${m.id}:${m.x.toFixed(1)},${m.y.toFixed(1)}:${m.label}:${m.background}`)
      .join('|');
    if (signature === lastMarkerSignature) return;
    lastMarkerSignature = signature;
    actions.onMarkers(projected);
  }
  const editor = await mountObjectEditor(host, snapshot(frame), {
    ...actions,
    markers: EDITOR_MARKER_OPTIONS,
    onRender: () => syncMarkers(),
    showRoom: true,
    showFeatures: true,
    theme: {
      room: { stroke: '#99aabb', fill: '#ffffff', fillAlpha: 0.6 },
      features: {
        zone: { stroke: '#7096ce', fill: '#dbeafe', fillAlpha: 0.28 },
        entrance: { stroke: '#d97706', fill: '#fef3c7', fillAlpha: 0.35 },
        exit: { stroke: '#15803d', fill: '#dcfce7', fillAlpha: 0.35 },
        corridor: { stroke: '#ca8a04', fill: '#fef08a', fillAlpha: 0.25 },
        obstacle: { stroke: '#64748b', fill: '#cbd5e1', fillAlpha: 0.45 },
      },
    },
    renderHooks: { drawEntity: drawMeetingEquipment },
    cacheBudget: { overviewBytes: 16 * 1024 ** 2, rowBytes: 12 * 1024 ** 2, releaseInactive: true },
  });
  editorRef = editor;
  return {
    ...editor,
    syncTool: editor.toolkit.sync,
    update: (next) => editor.update(snapshot(next)),
    destroy: () => {
      active = false;
      editorRef = undefined;
      editor.destroy();
    },
  };
};
