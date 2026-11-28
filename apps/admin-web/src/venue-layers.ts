/** Shared session visibility only. Hidden entities remain in every business/check input. */
import type {RoomObject,SpaceFeature,ObjectKind} from './room-core';
export const VENUE_LAYERS=[{key:'tables',label:'桌椅'},{key:'equipment',label:'设备'},{key:'ZONE',label:'分区'},{key:'CHANNEL',label:'通道'},{key:'COLUMN',label:'柱体'},{key:'NO_PLACEMENT',label:'禁放区'},{key:'ENTRANCE',label:'入口'},{key:'EMERGENCY_EXIT',label:'消防出口'}] as const;
export type VenueLayer=typeof VENUE_LAYERS[number]['key'];
export type VenueLayers=Record<VenueLayer,boolean>;
export const DEFAULT_VENUE_LAYERS:VenueLayers={tables:true,equipment:true,ZONE:true,CHANNEL:true,COLUMN:true,NO_PLACEMENT:true,ENTRANCE:true,EMERGENCY_EXIT:true};
export function objectLayer(o:RoomObject):VenueLayer{return o.entity?.seats.length?'tables':'equipment';}
export function objectVisible(o:RoomObject,layers?:VenueLayers){return layers?.[objectLayer(o)]!==false;}
export function featureVisible(f:SpaceFeature,layers?:VenueLayers){return layers?.[f.kind]!==false;}

export function kindLayer(kind:ObjectKind):VenueLayer{return ['舞台','大屏','讲台','音控台','摄像机位','签到台'].includes(kind)?'equipment':'tables';}
