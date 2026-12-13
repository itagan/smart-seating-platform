import type {RenderEntity as RoomEntity} from './venue-render-geometry';

function bodyParts(e: Pick<RoomEntity, "kind" | "width" | "depth">) {
 if (e.kind === "圆桌" || e.kind === "剧院式") return [];
 if (e.kind === "U 型")
  return [
   { x: -1.2, z: 0, width: 0.25, depth: 1.2 },
   { x: 1.2, z: 0, width: 0.25, depth: 1.2 },
   { x: 0, z: 0.475, width: 2.65, depth: 0.25 },
  ];
 if (e.kind === "课桌式") {
  if (e.depth < 1.0) {
   return [{ x: 0, z: 0, width: e.width, depth: Math.min(0.55, e.depth * 0.7) }];
  }
  return [
   { x: 0, z: -0.45, width: e.width, depth: 0.3 },
   { x: 0, z: 0.45, width: e.width, depth: 0.3 },
  ];
 }
 return [{ x: 0, z: 0, width: e.width, depth: e.depth }];
}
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
  box(0,e.height-.03,0,e.width,.06,e.depth,{color:'#64748b'});
  box(0,e.height-.012,e.depth/2-.02,e.width,.024,.04,{color:'#94a3b8'});
  box(0,(e.height-.06)/2,0,e.width*.96,Math.max(.02,e.height-.06),e.depth*.94,{color:'#334155'});
  box(0,e.height-.05,e.depth/2-.03,e.width*.94,.04,.06,{color:'#38bdf8'});
  for(const sx of [-e.width*.34,e.width*.34]){
   box(sx,Math.min(e.height*.4,.14),e.depth/2-.1,.8,.05,.18,{color:'#94a3b8'});
   box(sx,Math.min(e.height*.75,.28),e.depth/2-.22,.8,.05,.18,{color:'#cbd5e1'});
  }
 }else if(e.kind==='大屏'){
  const frameDepth=e.depth*.44;
  const faceDepth=e.depth*.08;
  const faceZ=e.depth*.28;
  box(0,(e.height+.45)/2,0,e.width,e.height-.45,frameDepth,{color:'#1e293b'});
  box(0,(e.height+.45)/2,faceZ,e.width-.16,e.height-.62,faceDepth,{color:'#1e3a5f'});
  box(0,(e.height+.45)/2+.02,e.depth*.35,e.width-.32,e.height-.82,e.depth*.04,{color:'#254d7c'});
  box(0,e.height-.18,e.depth*.38,e.width*.52,.026,e.depth*.05,{color:'#60a5fa'});
  box(0,.52,e.depth*.38,e.width-.18,.045,e.depth*.06,{color:'#38bdf8'});
  box(0,(e.height+.45)/2,-faceZ,e.width*.86,e.height-.72,faceDepth,{color:'#334155'});
  box(-e.width*.28,.225,0,.09,.45,e.depth*.65,{color:'#334155'});
  box(e.width*.28,.225,0,.09,.45,e.depth*.65,{color:'#334155'});
  box(0,.035,0,e.width*.72,.07,e.depth,{color:'#1e293b'});
 }else if(e.kind==='讲台'){
  const bodyH=Math.max(.1,e.height-.11);
  box(0,e.height-.09,0,e.width,.06,e.depth,{color:'#64748b'});
  box(0,bodyH/2+.05,0,e.width*.72,bodyH,e.depth*.68,{color:'#475569'});
  box(0,bodyH*.68,e.depth*.36,e.width*.5,.045,.04,{color:'#38bdf8'});
  box(e.width*.18,e.height-.03,-e.depth*.12,.022,.06,.022,{color:'#1e293b'});
  box(e.width*.12,e.height-.008,-e.depth*.04,.045,.016,.045,{color:'#1e293b'});
  box(0,.025,0,e.width*.94,.05,e.depth*.94,{color:'#334155'});
 }else if(e.kind==='贵宾沙发'){
  box(0,.22,0,e.width*.92,.36,e.depth*.78,{color:'#64748b'});
  box(0,.52,-e.depth*.34,e.width*.96,.48,.2,{color:'#3b4f6b'});
  box(-e.width*.44,.38,0,.16,.44,e.depth*.84,{color:'#3b4f6b'});
  box(e.width*.44,.38,0,.16,.44,e.depth*.84,{color:'#3b4f6b'});
  box(-e.width*.3,.44,-e.depth*.16,.22,.16,.14,{color:'#94a3b8'});
  box(e.width*.3,.44,-e.depth*.16,.22,.16,.14,{color:'#94a3b8'});
 }else if(e.kind==='签到台'){
  const h=Math.max(.9,e.height);
  box(0,h-.03,0,e.width,.06,e.depth);
  box(0,(h-.06)/2,0,e.width*.92,h-.06,e.depth*.8,{tone:.78});
  box(0,h*.62,e.depth*.42,e.width*.72,.06,.04,{color:'#6366f1'});
 }else if(e.kind==='音控台'){
  box(0,.42,0,e.width*.9, .78,e.depth*.82,{tone:.62});
  box(0,.84,0,e.width,.06,e.depth*.88,{tone:.48});
  box(-e.width*.24,1.04,-e.depth*.12,e.width*.28,.34,.06,{color:'#334155'});
  box(e.width*.24,1.04,-e.depth*.12,e.width*.28,.34,.06,{color:'#334155'});
 }else if(e.kind==='摄像机位'){
  cylinder(.45,e.width*.32,.9,e.depth*.32,.46);
  box(0,1.08,0,e.width*.38,.28,e.depth*.56,{tone:.42});
  cylinder(1.08,.22,.32,undefined,.34);
 }else if(e.kind==='圆桌'){
  cylinder(e.height-.025,e.width,.05,e.depth);
  cylinder(e.height-.11,e.width*.94,.12,e.depth*.94,.86);
  parts.push({kind:'cylinder',x:0,y:e.height-.004,z:0,width:e.width*.44,height:.008,depth:e.depth*.44,color:'#dce6f2'});
  parts.push({kind:'cylinder',x:0,y:e.height+.008,z:0,width:Math.min(.28,e.width*.16),height:.016,depth:Math.min(.28,e.depth*.16),color:'#94a3b8'});
  parts.push({kind:'cylinder',x:0,y:(e.height-.05)/2,z:0,width:Math.min(.22,e.width*.13),height:e.height-.05,depth:Math.min(.22,e.width*.13),color:'#334155'});
  parts.push({kind:'cylinder',x:0,y:.03,z:0,width:e.width*.36,height:.06,depth:e.depth*.36,color:'#334155',tone:.9});
 }else{
  for(const p of bodies){
   box(p.x,e.height-.025,p.z,p.width,.05,p.depth);
   if(p.width>=1.8&&p.depth>=.7)box(p.x,e.height-.003,p.z,p.width*.86,.006,p.depth*.26,{color:'#dce6f2'});
   box(p.x,e.height-.1,p.z,Math.max(.18,p.width-.12),.1,Math.max(.18,p.depth-.12),{tone:.84});
   const xs=p.width<.5?[0]:[-p.width/2+.1,p.width/2-.1],zs=p.depth<.5?[0]:[-p.depth/2+.1,p.depth/2-.1];
   for(const x of xs)for(const z of zs)box(p.x+x,(e.height-.05)/2,p.z+z,.055,e.height-.05,.055,{color:'#334155'});
   if(p.width>=1)box(p.x,.14,p.z,p.width-.22,.03,.04,{color:'#475569'});
  }
 }
 for(const s of e.seats){
  let yaw=0;
  if(e.kind==='圆桌')yaw=Math.atan2(s.x,s.z);
  else if(bodies.length){
   let best=Infinity;for(const p of bodies){const x=Math.max(p.x-p.width/2,Math.min(p.x+p.width/2,s.x)),z=Math.max(p.z-p.depth/2,Math.min(p.z+p.depth/2,s.z)),distance=Math.hypot(s.x-x,s.z-z);if(distance<best&&distance>.001){best=distance;yaw=Math.atan2(s.x-x,s.z-z);}}
  }
  const c=Math.cos(yaw),sn=Math.sin(yaw);
  const chairPart=(lx:number,ly:number,lz:number,w:number,h:number,d:number,extra:Partial<ModelPart>={})=>
   box(s.x+lx*c+lz*sn,ly,s.z-lx*sn+lz*c,w,h,d,{rotationY:yaw,...extra});
  // 坐垫与靠背保留稳定 seatId 及统一基准色阶，确保状态色与上方射线点选精确一致。
  chairPart(0,.425,0,.35,.065,.34,{seatId:s.seatId});
  chairPart(0,.685,.142,.33,.24,.045,{seatId:s.seatId});
  chairPart(0,.815,.142,.34,.024,.05,{color:'#3f5878'});
  // 椅架、靠背立柱与四腿保持深色金属质感，不改变席位业务色调。
  chairPart(0,.38,0,.3,.025,.28,{color:'#334155',tone:.9});
  for(const sx of [-.135,.135]){
   chairPart(sx,.56,.14,.034,.27,.034,{color:'#334155',tone:.95});
  }
  for(const lx of [-.13,.13])for(const lz of [-.125,.125])chairPart(lx,.19,lz,.032,.38,.032,{color:'#334155',tone:.9});
 }
 return parts;
}
