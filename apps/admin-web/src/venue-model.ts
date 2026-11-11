import type {RenderEntity as RoomEntity} from './venue-render-geometry';
import {bodyParts} from './room-objects';
export const VENUE_MODEL_VERSION='venue-lowpoly-v2';
export type ModelPart={kind:'box'|'cylinder';x:number;y:number;z:number;width:number;height:number;depth:number;rotationY?:number;seatId?:string;tone?:number;color?:string};
/** Visual assemblies stay inside existing body/seat proxies; they never define seats. */
export function venueModelParts(e:RoomEntity,standard:boolean):ModelPart[]{
 const parts:ModelPart[]=[];
 const box=(x:number,y:number,z:number,width:number,height:number,depth:number,extra:Partial<ModelPart>={})=>parts.push({kind:'box',x,y,z,width,height,depth,...extra});
 const cylinder=(y:number,width:number,height:number,depth=width,tone=1)=>parts.push({kind:'cylinder',x:0,y,z:0,width,height,depth,tone});
 const bodies=bodyParts(e);
 if(!standard){
  if(e.kind==='圆桌')cylinder(e.height/2,e.width,e.height,e.depth);
  for(const p of bodies)box(p.x,e.height/2,p.z,p.width,e.height,p.depth);
  for(const s of e.seats)box(s.x,.425,s.z,.4,.85,.4,{seatId:s.seatId});
  return parts;
 }
 if(e.kind==='舞台'){
  box(0,e.height/2,0,e.width,e.height,e.depth);box(0,e.height-.025,e.depth/2-.04,e.width*.94,.05,.08,{tone:.72});
 }else if(e.kind==='大屏'){
  box(0,(e.height+.45)/2,0,e.width,e.height-.45,e.depth*.55);
  box(0,(e.height+.45)/2,e.depth*.3,e.width-.12,e.height-.58,e.depth*.07,{color:'#dceaff'});
  box(-e.width*.28,.225,0,.09,.45,e.depth*.65,{tone:.8});box(e.width*.28,.225,0,.09,.45,e.depth*.65,{tone:.8});box(0,.035,0,e.width*.72,.07,e.depth,{tone:.8});
 }else if(e.kind==='讲台'){
  box(0,e.height/2,0,e.width*.76,e.height*.9,e.depth*.75);box(0,e.height-.04,0,e.width,.08,e.depth,{tone:1.06});box(0,.035,0,e.width,.07,e.depth,{tone:.75});
 }else if(e.kind==='圆桌'){
  cylinder(e.height-.04,e.width,.08,e.depth);cylinder((e.height-.08)/2,Math.min(.22,e.width*.13),e.height-.08,undefined,.75);cylinder(.035,e.width*.34,.07,e.depth*.34,.8);
 }else{
  for(const p of bodies){
   box(p.x,e.height-.04,p.z,p.width,.08,p.depth);
   const xs=p.width<.5?[0]:[-p.width/2+.1,p.width/2-.1],zs=p.depth<.5?[0]:[-p.depth/2+.1,p.depth/2-.1];
   for(const x of xs)for(const z of zs)box(p.x+x,(e.height-.08)/2,p.z+z,.07,e.height-.08,.07,{tone:.72});
  }
 }
 for(const s of e.seats){
  let yaw=0;
  if(e.kind==='圆桌')yaw=Math.atan2(s.x,s.z);
  else if(bodies.length){
   let best=Infinity;for(const p of bodies){const x=Math.max(p.x-p.width/2,Math.min(p.x+p.width/2,s.x)),z=Math.max(p.z-p.depth/2,Math.min(p.z+p.depth/2,s.z)),distance=Math.hypot(s.x-x,s.z-z);if(distance<best&&distance>.001){best=distance;yaw=Math.atan2(s.x-x,s.z-z);}}
  }
  box(s.x,.43,s.z,.34,.07,.34,{seatId:s.seatId,rotationY:yaw});
  box(s.x+Math.sin(yaw)*.145,.64,s.z+Math.cos(yaw)*.145,.34,.39,.05,{seatId:s.seatId,rotationY:yaw});
  for(const x of [-.13,.13])for(const z of [-.13,.13])box(s.x+x*Math.cos(yaw)+z*Math.sin(yaw),.1975,s.z-x*Math.sin(yaw)+z*Math.cos(yaw),.035,.395,.035,{seatId:s.seatId});
 }
 return parts;
}
