/** Shared session visibility only. Hidden entities remain in every business/check input. */
export const VENUE_LAYERS=[{key:'tables',label:'桌椅'},{key:'equipment',label:'设备'},{key:'ZONE',label:'分区'},{key:'CHANNEL',label:'通道'},{key:'COLUMN',label:'柱体'},{key:'NO_PLACEMENT',label:'禁放区'},{key:'ENTRANCE',label:'入口'},{key:'EMERGENCY_EXIT',label:'消防出口'}] as const;
export type VenueLayer=typeof VENUE_LAYERS[number]['key'];
export type VenueLayers=Record<VenueLayer,boolean>;
export const DEFAULT_VENUE_LAYERS:VenueLayers={tables:true,equipment:true,ZONE:true,CHANNEL:true,COLUMN:true,NO_PLACEMENT:true,ENTRANCE:true,EMERGENCY_EXIT:true};
export function objectLayer(o:{entity?:{seats:readonly unknown[]}}):VenueLayer{return o.entity?.seats.length?'tables':'equipment';}
export function objectVisible(o:{entity?:{seats:readonly unknown[]}},layers?:VenueLayers){return layers?.[objectLayer(o)]!==false;}
export function featureVisible(f:{kind:VenueLayer|string},layers?:VenueLayers){return layers?.[f.kind as VenueLayer]!==false;}

export function kindLayer(kind:string):VenueLayer{return ['舞台','大屏','讲台','音控台','摄像机位','签到台'].includes(kind)?'equipment':'tables';}
