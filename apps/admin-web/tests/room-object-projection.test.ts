import {test,expect} from 'vitest';
import * as T from 'three';
import {RoomObjectProjection} from '../src/room-object-projection';
import {createObject,bounded} from '../src/room-objects';
import {roomHitIdentity} from '../src/room-three-batches';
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
test('shared resources survive individual removals and dispose exactly once on view teardown',()=>{
 const a=createObject('圆桌','a',5,5),b=createObject('长桌','b',15,5),layer=new RoomObjectProjection(4096);let disposed=0;
 for(const r of [layer.box,layer.cylinder,layer.material])r.addEventListener('dispose',()=>disposed++);
 layer.sync([a,b],{},false);layer.sync([b],{},false);expect(disposed).toBe(0);layer.dispose();layer.dispose();expect(disposed).toBe(3);expect(layer.batches.size).toBe(0);
});
