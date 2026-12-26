import { equipmentSpecs } from '../../../shared/meeting-equipment';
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
export const meetingEntityRegistry = createEntityRegistry(equipmentSpecs);

/** 兼容现有直接调用：委托至声明式 `meetingEntityRegistry`。 */
export function drawMeetingEquipment(ctx: EntityRenderContext): boolean {
  return meetingEntityRegistry.get(ctx.entity.kind)?.draw2D?.(ctx) === true;
}
