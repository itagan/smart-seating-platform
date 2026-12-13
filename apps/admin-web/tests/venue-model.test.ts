import {test,expect} from 'vitest';
import * as T from 'three';
import {venueModelParts} from '../src/venue-model';
import {RoomObjectProjection} from '../src/room-object-projection';
import {roomHitIdentity} from '../src/room-three-batches';
import type {RenderEntity,RenderObject,RenderObjectKind} from '../src/venue-render-geometry';
const objectKinds:RenderObjectKind[]=['圆桌','长桌','U 型','课桌式','剧院式','舞台','大屏','讲台','贵宾沙发','音控台','摄像机位','签到台'];
function createObject(kind:RenderObjectKind,entityId:string,x:number,z:number):RenderObject{
 const seats=kind==='圆桌'||kind==='长桌'||kind==='U 型'||kind==='课桌式'||kind==='剧院式'
  ?[{seatId:`${entityId}-s1`,anchorId:`${entityId}-a1`,x:0,z:kind==='圆桌'?-1.1:-.8,locked:false}]:[];
 const width=kind==='舞台'?6:kind==='大屏'?4.8:kind==='U 型'?2.65:1.8,depth=kind==='舞台'?2:kind==='大屏'?.6:kind==='U 型'?1.2:1.8,height=kind==='大屏'?2.4:kind==='音控台'||kind==='摄像机位'?1.4:kind==='签到台'||kind==='讲台'?1.15:kind==='贵宾沙发'?.8:kind==='舞台'?.45:.75;
 const pad=seats.length?1.5:0;
 return {entityId,minX:x-width/2-pad,maxX:x+width/2+pad,minZ:z-depth/2-pad,maxZ:z+depth/2+pad,topY:Math.max(height,seats.length?.9:0),
  entity:{kind,name:kind,x,z,rotationY:0,width,depth,height,templateVersionId:'v1',locked:false,seats}};
}
function worldPoint(e:Pick<RenderEntity,'x'|'z'|'rotationY'>,lx:number,lz:number){
 const c=Math.cos(e.rotationY),s=Math.sin(e.rotationY);
 return {x:e.x+lx*c+lz*s,z:e.z-lx*s+lz*c};
}
test('all visual assemblies remain inside business proxies and reference exactly the existing seats',()=>{
 for(const kind of objectKinds){const o=createObject(kind,kind,10,10),e=o.entity!,before=JSON.stringify(o);
  for(const standard of [true,false]){const parts=venueModelParts(e,standard),seatIds=new Set(parts.flatMap(p=>p.seatId?[p.seatId]:[]));expect([...seatIds].sort()).toEqual(e.seats.map(s=>s.seatId).sort());
   for(const p of parts){expect(p.y-p.height/2).toBeGreaterThanOrEqual(-.000001);expect(p.y+p.height/2).toBeLessThanOrEqual(o.topY+.000001);
    for(const x of [-p.width/2,p.width/2])for(const z of [-p.depth/2,p.depth/2]){const a=p.rotationY||0,point=worldPoint(e,p.x+x*Math.cos(a)+z*Math.sin(a),p.z-x*Math.sin(a)+z*Math.cos(a));expect(point.x).toBeGreaterThanOrEqual(o.minX-.000001);expect(point.x).toBeLessThanOrEqual(o.maxX+.000001);expect(point.z).toBeGreaterThanOrEqual(o.minZ-.000001);expect(point.z).toBeLessThanOrEqual(o.maxZ+.000001);}}
  }expect(JSON.stringify(o)).toBe(before);
 }
});
test('standard chair surfaces keep real ray identities, preview colors preserve occupied seats and low restoration owns resources',()=>{
 const o=createObject('圆桌','a',5,5),layer=new RoomObjectProjection(4096),seat=o.entity!.seats[0];let disposed=0;layer.material.addEventListener('dispose',()=>disposed++);layer.flatMaterial.addEventListener('dispose',()=>disposed++);
 layer.sync([o],{},true);const builds=layer.topologyBuilds;layer.sync([o],{selected:'a',previewIds:['a'],occupied:[seat.seatId]},true);expect(layer.topologyBuilds).toBe(builds);expect(layer.stats().previewCount).toBe(1);
 layer.root.updateMatrixWorld(true);const ray=new T.Raycaster(new T.Vector3(5+seat.x,4,5+seat.z),new T.Vector3(0,-1,0));expect(ray.intersectObject(layer.root,true).map(roomHitIdentity).find(Boolean)).toEqual({entityId:'a',seatId:seat.seatId});
 const c=new T.Color();for(const b of layer.batches.values())b.bindings.forEach((v,i)=>{if(v.seatId===seat.seatId){b.mesh.getColorAt(i,c);expect(c.getHex()).toBe(new T.Color('#d6a23f').getHex());}});
 const standard=layer.stats().bodyInstances;layer.sync([o],{},false);expect(layer.stats().bodyInstances).toBeLessThan(standard);expect(layer.stats().materialProfile).toBe('flat');layer.sync([o],{},true);expect(layer.stats().bodyInstances).toBe(standard);layer.dispose();layer.dispose();expect(disposed).toBe(2);
});
