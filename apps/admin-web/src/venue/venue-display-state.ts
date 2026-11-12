import type { VenueEntity } from './venue-draft-api';
import type { VenueLayers } from '../venue-layers';
import type { VenueView } from './venue-view-projection';

/**
 * 正式物品依确认席位分类；设备没有席位，不按名称猜测类型。
 * 返回值只供显示过滤，不写入领域文档。
 */
export function entityDisplayLayer(entity: Pick<VenueEntity, 'anchors'>): 'tables' | 'equipment' {
  return entity.anchors.length ? 'tables' : 'equipment';
}

/**
 * 两种视图使用相同的席位分类规则，未知可见设置默认保留。
 */
export function entityDisplayed(entity: Pick<VenueEntity, 'anchors'>, layers: VenueLayers) {
  return layers[entityDisplayLayer(entity)];
}

/**
 * 仅过滤3D渲染投影，保留完整业务计数和候选标识。
 * 确认文档、空间报告与稳定选择均不消费这个过滤结果。
 */
export function displayVenueView(view: VenueView | undefined, layers: VenueLayers): VenueView | undefined {
  if (!view) return undefined;
  return { ...view, objects: view.objects.filter(item => layers[item.entity?.seats.length ? 'tables' : 'equipment']) };
}
