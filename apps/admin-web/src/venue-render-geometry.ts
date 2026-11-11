import type { RoomEntity, RoomObject } from './room-core';

/** 共享低模渲染器只消费几何与稳定引用，不携带原型/服务端的来源、权限或可写状态。 */
export type RenderEntity = Pick<RoomEntity, 'kind' | 'name' | 'x' | 'z' | 'rotationY' | 'width' | 'depth' | 'height'
  | 'templateVersionId' | 'locked' | 'seats' | 'tableConfiguration'>;
export type RenderObject = Omit<RoomObject, 'entity'> & { entity?: RenderEntity };
