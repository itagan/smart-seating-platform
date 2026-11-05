import type {RoomEntity,RoomObject} from './room-core';
import {bodyParts} from './room-objects';
import type {Point} from './venue-editing';
export const MIN_HIT_WIDTH_PX=8;
function localPoint(e:RoomEntity,p:Point){const dx=p.x-e.x,dz=p.z-e.z,c=Math.cos(e.rotationY),s=Math.sin(e.rotationY);return {x:dx*c-dz*s,z:dx*s+dz*c};}
function rectangleDistance(p:Point,r:{x:number;z:number;width:number;depth:number}){return Math.hypot(Math.max(0,Math.abs(p.x-r.x)-r.width/2),Math.max(0,Math.abs(p.z-r.z)-r.depth/2));}
export function objectHitDistance(e:RoomEntity,world:Point){
 const p=localPoint(e,world),parts=bodyParts(e);
 let distance=e.kind==='圆桌'?Math.max(0,Math.hypot(p.x,p.z)-e.width/2):Infinity;
 for(const part of parts)distance=Math.min(distance,rectangleDistance(p,part));
 // 剧院式无 body 部件（3D 共用该代理），命中按整块占地计算，避免只剩座位圆的小命中圈。
 if(e.kind==='剧院式')distance=Math.min(distance,rectangleDistance(p,{x:0,z:0,width:e.width,depth:e.depth}));
 for(const seat of e.seats)distance=Math.min(distance,Math.max(0,Math.hypot(p.x-seat.x,p.z-seat.z)-.2));
 if(distance<1e-9)return 0;
 if(e.kind==='U 型'){
  const [left,right,bridge]=parts;
  if(p.x>left!.x+left!.width/2&&p.x<right!.x-right!.width/2&&p.z>left!.z-left!.depth/2&&p.z<bridge!.z-bridge!.depth/2)return Infinity;
 }
 return distance;
}
/** Broad visual tolerance never changes occupancy or fills a hollow U-shaped body. */
export function pickVenueObject(objects:readonly RoomObject[],point:Point,cssPixelsPerWorld:number,selected=''){
 if(!Number.isFinite(cssPixelsPerWorld)||cssPixelsPerWorld<=0)return undefined;
 return objects.flatMap(o=>{if(!o.entity)return [];const distance=objectHitDistance(o.entity,point)*cssPixelsPerWorld;return distance<=MIN_HIT_WIDTH_PX/2?[{id:o.entityId,distance}]:[];}).sort((a,b)=>Number(a.distance>0)-Number(b.distance>0)||a.distance-b.distance||Number(b.id===selected)-Number(a.id===selected)||a.id.localeCompare(b.id))[0]?.id;
}
