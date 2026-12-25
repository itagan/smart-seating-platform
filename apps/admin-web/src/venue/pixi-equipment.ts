import {
  createEntityRegistry,
  type EntityRenderContext,
} from '@itagan/venue-engine/objects';
import type { ViewerTheme } from '@itagan/venue-engine/viewer';

export const MEETING_ROOM_THEME: Pick<ViewerTheme, 'room' | 'features'> = {
  room: { stroke: '#99aabb', fill: '#ffffff', fillAlpha: 0.6 },
  features: {
    zone: { stroke: '#7096ce', fill: '#dbeafe', fillAlpha: 0.28 },
    entrance: { stroke: '#d97706', fill: '#fef3c7', fillAlpha: 0.35 },
    exit: { stroke: '#15803d', fill: '#dcfce7', fillAlpha: 0.35 },
    corridor: { stroke: '#ca8a04', fill: '#fef08a', fillAlpha: 0.25 },
    obstacle: { stroke: '#64748b', fill: '#cbd5e1', fillAlpha: 0.45 },
  },
};

/**
 * 基于 SDK `createEntityRegistry` 的声明式 x-* 自定义设备注册表。
 * 与 H5 2D 查看器共享同构绘制语义；其余内置实体继续走 SDK 默认渲染。
 */
export const meetingEntityRegistry = createEntityRegistry({
  'x-screen': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      const hw = w / 2;
      const hh = h / 2;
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
    },
  },
  'x-podium': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      const hw = w / 2;
      const hh = h / 2;
      g.roundRect(-hw, -hh, w, h, Math.min(6, w * 0.2, h * 0.2))
        .fill({ color: '#78350f', alpha: 0.9 })
        .stroke({ color: '#f59e0b', width: 1.5 });
      g.circle(0, 0, Math.max(2, Math.min(w, h) * 0.16)).fill({
        color: '#fde68a',
        alpha: 0.95,
      });
      return true;
    },
  },
  'x-av-desk': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      const hw = w / 2;
      const hh = h / 2;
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
    },
  },
  'x-camera': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      const r = Math.max(3, Math.min(w / 2, h / 2) * 0.8);
      g.circle(0, 0, r)
        .fill({ color: '#334155', alpha: 0.92 })
        .stroke({ color: '#cbd5e1', width: 1.5 });
      g.circle(0, 0, r * 0.45).fill({ color: '#0ea5e9', alpha: 0.9 });
      return true;
    },
  },
  'x-light': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      const r = Math.max(3, Math.min(w / 2, h / 2) * 0.75);
      g.circle(0, 0, r)
        .fill({ color: '#fef08a', alpha: 0.75 })
        .stroke({ color: '#eab308', width: 1.5 });
      return true;
    },
  },
  'x-barrier': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      g.rect(-w / 2, -h / 2, w, h)
        .fill({ color: '#475569', alpha: 0.82 })
        .stroke({ color: '#f97316', width: 1.5 });
      return true;
    },
  },
  'x-reception': {
    draw2D({ width: w, height: h, graphics: g }: EntityRenderContext) {
      g.roundRect(-w / 2, -h / 2, w, h, Math.min(6, h * 0.35))
        .fill({ color: '#0f766e', alpha: 0.88 })
        .stroke({ color: '#5eead4', width: 1.5 });
      return true;
    },
  },
});

/** 兼容现有直接调用：委托至声明式 `meetingEntityRegistry`。 */
export function drawMeetingEquipment(ctx: EntityRenderContext): boolean {
  return meetingEntityRegistry.get(ctx.entity.kind)?.draw2D?.(ctx) === true;
}
