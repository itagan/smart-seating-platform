import {test,expect} from 'vitest';
import * as T from 'three';
import {RoomObjectProjection} from '../src/room-object-projection';
import {roomHitIdentity} from '../src/room-three-batches';
import type {RenderEntity,RenderObject,RenderObjectKind} from '../src/venue-render-geometry';
function createObject(kind:RenderObjectKind,entityId:string,x:number,z:number):RenderObject{
 const isRound=kind==='圆桌',isLong=kind==='长桌';
 const width=isRound?1.8:isLong?2.4:1.2,depth=isRound?1.8:isLong?1.2:.8,height=isRound||isLong?.75:1.15;
 const seats=isRound||isLong?Array.from({length:isRound?10:8},(_,i)=>({seatId:`${entityId}-s${i+1}`,anchorId:`${entityId}-a${i+1}`,x:Math.cos(i*Math.PI/4)*1.1,z:Math.sin(i*Math.PI/4)*1.1,locked:false})):[];
 const pad=seats.length?1.5:0;
 return {entityId,minX:x-width/2-pad,maxX:x+width/2+pad,minZ:z-depth/2-pad,maxZ:z+depth/2+pad,topY:Math.max(height,seats.length?.9:0),
  entity:{kind,name:`${kind} ${entityId}`,x,z,rotationY:0,width,depth,height,templateVersionId:'v1',locked:false,seats}};
}
function bounded(entityId:string,entity:RenderEntity):RenderObject{
 const pad=entity.seats.length?1.5:0;
 return {entityId,minX:entity.x-entity.width/2-pad,maxX:entity.x+entity.width/2+pad,minZ:entity.z-entity.depth/2-pad,maxZ:entity.z+entity.depth/2+pad,topY:Math.max(entity.height,entity.seats.length?.9:0),entity};
}
function hit(layer:RoomObjectProjection,target:T.Vector3){layer.root.updateMatrixWorld(true);return new T.Raycaster(target.clone().add(new T.Vector3(0,5,0)),new T.Vector3(0,-1,0)).intersectObject(layer.root,true).map(roomHitIdentity).find(Boolean);}
test('selection and occupied colors reuse geometry, instances and topology without changing business facts',()=>{
 const a=createObject('圆桌','a',5,5),b=createObject('长桌','b',15,5),before=JSON.stringify([a,b]),layer=new RoomObjectProjection(4096);
 layer.sync([a,b],{},false);const meshes=[...layer.batches.values()].map(b=>b.mesh),count=layer.topologyBuilds;
 layer.sync([a,b],{selected:'a',occupied:[a.entity!.seats[0].seatId]},false);
 expect(layer.topologyBuilds).toBe(count);expect([...layer.batches.values()].map(b=>b.mesh)).toEqual(meshes);expect(layer.colorUpdates).toBeGreaterThan(0);expect(JSON.stringify([a,b])).toBe(before);
 const seat=a.entity!.seats[0],color=new T.Color();let found=false;
 for(const batch of layer.batches.values()){const i=batch.bindings.findIndex(v=>v.seatId===seat.seatId);if(i>=0){batch.mesh.getColorAt(i,color);expect(color.getHex()).toBe(new T.Color('#d6a23f').getHex());found=true;}}
 expect(found).toBe(true);layer.dispose();
});
test('hover tints bodies and seats below selection priority and clears without topology rebuild',()=>{
 const a=createObject('圆桌','a',5,5),b=createObject('长桌','b',15,5),layer=new RoomObjectProjection(4096);
 layer.sync([a,b],{},false);const meshes=[...layer.batches.values()].map(v=>v.mesh),count=layer.topologyBuilds;
 const colorOf=(entityId:string,seatId?:string)=>{const c=new T.Color();let hex='';for(const batch of layer.batches.values()){const i=batch.bindings.findIndex(v=>v.entityId===entityId&&v.seatId===seatId);if(i>=0){batch.mesh.getColorAt(i,c);hex=c.getHexString();}}return hex;};
 const bodyBase=colorOf('a',undefined);
 layer.setHover('a');
 expect(layer.topologyBuilds).toBe(count);expect([...layer.batches.values()].map(v=>v.mesh)).toEqual(meshes);
 expect(colorOf('a',undefined)).toBe('b9d4f2');
 expect(colorOf('b',undefined)).toBe(bodyBase);
 // 选中优先于悬停：selected 色不被 hover 覆盖
 layer.sync([a,b],{selected:'a'},false);layer.setHover('a');
 expect(colorOf('a',undefined)).toBe('8fbdf5');
 // 清除悬停恢复基色
 layer.setHover(undefined);
 expect(colorOf('a',undefined)).toBe('8fbdf5'); // selected 仍在
 layer.sync([a,b],{},false);
 expect(colorOf('a',undefined)).toBe(bodyBase);
 layer.dispose();
});

test('pose updates and temporary cancellation preserve identities and real ray picking after rotation',()=>{
 const a=createObject('圆桌','a',5,5),layer=new RoomObjectProjection(4096);layer.sync([a],{},false);const count=layer.topologyBuilds;
 const moved=bounded('a',{...a.entity!,x:12,z:9,rotationY:Math.PI/2});layer.sync([moved],{},false);
 const s=a.entity!.seats[0],target=new T.Vector3(s.x,.425,s.z).applyAxisAngle(new T.Vector3(0,1,0),Math.PI/2).add(new T.Vector3(12,0,9));
 expect(hit(layer,target)).toEqual({entityId:'a',seatId:s.seatId});expect(layer.topologyBuilds).toBe(count);
 layer.previewPose('a',15,9,Math.PI/2);expect(hit(layer,target.clone().add(new T.Vector3(3,0,0)))).toEqual({entityId:'a',seatId:s.seatId});
 layer.previewPose('a',12,9,Math.PI/2);expect(hit(layer,target)).toEqual({entityId:'a',seatId:s.seatId});expect(a.entity!.x).toBe(5);layer.dispose();
});
test('compaction and cross-cell moves rebuild affected batches with stable identity mapping',()=>{
 const a=createObject('圆桌','a',5,5),b=createObject('长桌','b',15,5),far=createObject('讲台','far',70,5),layer=new RoomObjectProjection(4096);
 layer.sync([a,b,far],{},false);const distant=layer.batches.get('2,0/box')!.mesh;
 layer.sync([b,far],{},false);const seat=b.entity!.seats[0];expect(hit(layer,new T.Vector3(15+seat.x,.425,5+seat.z))).toEqual({entityId:'b',seatId:seat.seatId});expect(layer.batches.get('2,0/box')!.mesh).toBe(distant);
 const moved=bounded('b',{...b.entity!,x:40});layer.sync([moved,far],{},false);
 expect(hit(layer,new T.Vector3(40+seat.x,.425,5+seat.z))).toEqual({entityId:'b',seatId:seat.seatId});expect(layer.batches.get('2,0/box')!.mesh).toBe(distant);layer.dispose();
});
test('full-mode labels ignore camera motion while adaptive stays camera-sensitive',async()=>{
 const {vi}=await import('vitest');
 vi.stubGlobal('document',{createElement:()=>({width:0,height:0,getContext:()=>({fillText(){},measureText:(t:string)=>({width:t.length*10})})})});
 const a=createObject('圆桌','a',5,5),b=createObject('圆桌','b',12,5),layer=new RoomObjectProjection(4096);
 const camera=new T.PerspectiveCamera(45,1.5,.01,100);camera.position.set(9,30,25);camera.updateMatrixWorld(true);camera.updateProjectionMatrix();
 layer.sync([a,b],{},true,'full');layer.prepareLabels(camera,900);
 const buildsAfterSync=layer.labelBuilds;expect(buildsAfterSync).toBeGreaterThan(0);
 // full 模式：相机矩阵变化不触发重建（标签集合与相机关阵无关，朝向由着色器承担）
 camera.position.set(30,40,30);camera.updateMatrixWorld(true);
 layer.prepareLabels(camera,900);
 expect(layer.labelBuilds).toBe(buildsAfterSync);
 // labelVersion 变化（场景/席位变化）触发重建
 const moved=bounded('a',{...a.entity!,x:9,z:9});layer.sync([moved,b],{},true,'full');layer.prepareLabels(camera,900);
 expect(layer.labelBuilds).toBeGreaterThan(buildsAfterSync);
 layer.dispose();vi.unstubAllGlobals();
});

test('shared resources survive individual removals and dispose exactly once on view teardown',()=>{
 const a=createObject('圆桌','a',5,5),b=createObject('长桌','b',15,5),layer=new RoomObjectProjection(4096);let disposed=0;
 for(const r of [layer.box,layer.cylinder,layer.material])r.addEventListener('dispose',()=>disposed++);
 layer.sync([a,b],{},false);layer.sync([b],{},false);expect(disposed).toBe(0);layer.dispose();layer.dispose();expect(disposed).toBe(3);expect(layer.batches.size).toBe(0);
});

test('adaptive labels prioritize selection, pressure mode stays distinct, and low mode releases label resources',async()=>{
 const {vi}=await import('vitest');
 vi.stubGlobal('document',{createElement:()=>({width:0,height:0,getContext:()=>({fillText(){}})})});
 const layer=new RoomObjectProjection(512,32,30,60),objects=Array.from({length:100},(_,i)=>createObject('圆桌',String(i),5+i%10*3,5+Math.floor(i/10)*3));
 const camera=new T.PerspectiveCamera(45,1,.01,1000);camera.position.set(20,90,70);camera.lookAt(20,0,20);camera.updateMatrixWorld(true);
 try{
  layer.sync(objects,{selected:'99'},true,'adaptive');layer.prepareLabels(camera,900);expect(layer.labelCount).toBeLessThanOrEqual(30);
  const picked=[...layer.batches.values()].filter(b=>b.label).flatMap(b=>b.bindings);expect(picked.filter(b=>b.entityId==='99').length).toBeGreaterThan(0);
  camera.position.set(20,10,25);camera.lookAt(20,0,20);camera.updateMatrixWorld(true);layer.sync(objects,{selected:'55'},true,'adaptive');layer.prepareLabels(camera,900);expect(layer.labelCount).toBeGreaterThan(0);expect(layer.labelCount).toBeLessThanOrEqual(30);
  layer.sync(objects,{selected:'99'},true,'full');layer.prepareLabels(camera,900);expect(layer.labelCount).toBe(1000);expect(layer.atlas.cells.size).toBe(10);
  // 标准画质隐藏标签时允许缓存图集，随后切低配仍必须释放已占用的页。
  layer.sync(objects,{},true,'hidden');layer.prepareLabels(camera,900);
  expect(layer.labelCount).toBe(0);expect(layer.atlas.pages.length).toBeGreaterThan(0);
  layer.sync(objects,{},false,'adaptive');layer.prepareLabels(camera,900);expect(layer.labelCount).toBe(0);expect(layer.atlas.pages).toHaveLength(0);
  expect([...layer.batches.values()].flatMap(b=>b.bindings).filter(b=>b.seatId)).toHaveLength(1000);
 }finally{layer.dispose();vi.unstubAllGlobals();}
});

test('secondary selections update body colors without rebuilding or overriding occupied seats',()=>{
 const a=createObject('圆桌','a',5,5),b=createObject('长桌','b',15,5),layer=new RoomObjectProjection(4096);layer.sync([a,b],{selected:'a'},false);const builds=layer.topologyBuilds;
 layer.sync([a,b],{selected:'a',selectedIds:['a','b'],occupied:[b.entity!.seats[0].seatId]},false);
 expect(layer.topologyBuilds).toBe(builds);expect(layer.stats().selectedCount).toBe(2);
 const color=new T.Color();let body=false,occupied=false;
 for(const batch of layer.batches.values())batch.bindings.forEach((binding,i)=>{if(binding.entityId!=='b')return;batch.mesh.getColorAt(i,color);if(!binding.seatId){expect(color.getHex()).toBe(new T.Color('#8fbdf5').getHex());body=true;}if(binding.seatId===b.entity!.seats[0].seatId){expect(color.getHex()).toBe(new T.Color('#d6a23f').getHex());occupied=true;}});
 expect(body&&occupied).toBe(true);layer.dispose();
});
