import type { VenueEntity } from './venue-draft-api';

/**
 * 桌组按领域类型分类，不按当前席位数量或名称猜测；零席桌组仍不是设备。
 * 此集合不参与显示过滤或业务命令，只用于确认事实摘要；包含带席位的贵宾沙发（VIP_SOFA）。
 */
const TABLE_KINDS = new Set<VenueEntity['kind']>(['ROUND_TABLE', 'LONG_TABLE', 'U_SHAPE', 'CLASSROOM', 'THEATER', 'VIP_SOFA']);

/**
 * 只消费完整确认集合；调用方不得传候选或按显隐/名称筛选后的渲染集合。
 * 席位数来自语义锚点，空间要素独立计数，不推断人员分配或可用容量。
 */
export function inventoryCounts(entities: readonly Pick<VenueEntity, 'kind' | 'anchors'>[], featureCount: number) {
  return { objects: entities.length, tables: entities.filter(entity => TABLE_KINDS.has(entity.kind)).length,
    equipment: entities.filter(entity => !TABLE_KINDS.has(entity.kind)).length,
    seats: entities.reduce((total, entity) => total + entity.anchors.length, 0), features: featureCount };
}
