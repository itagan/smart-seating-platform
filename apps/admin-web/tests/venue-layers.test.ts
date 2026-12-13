import {test,expect} from 'vitest';
import * as T from 'three';
import {DEFAULT_VENUE_LAYERS,objectVisible,featureVisible} from '../src/venue-layers';
import {RoomObjectProjection} from '../src/room-object-projection';
import {roomHitIdentity} from '../src/room-three-batches';
import type {RenderObject} from '../src/venue-render-geometry';
const makeTable=(entityId:string,x:number,z:number):RenderObject=>({
 entityId,minX:x-1.4,maxX:x+1.4,minZ:z-1.4,maxZ:z+1.4,topY:.9,
 entity:{kind:'圆桌',name:'圆桌',x,z,rotationY:0,width:1.8,depth:1.8,height:.75,templateVersionId:'v1',locked:false,
  seats:[{seatId:`${entityId}-s1`,anchorId:`${entityId}-a1`,x:0,z:-1.1,locked:false}]}
});
const makeStage=(entityId:string,x:number,z:number):RenderObject=>({
 entityId,minX:x-3,maxX:x+3,minZ:z-1,maxZ:z+1,topY:.45,
 entity:{kind:'舞台',name:'舞台',x,z,rotationY:0,width:6,depth:2,height:.45,templateVersionId:'v1',locked:false,seats:[]}
});
test('hiding removes actual pick targets, restoring keeps seat identities and source facts',()=>{
 const a=makeTable('table',5,5),b=makeStage('stage',12,5),objects=[a,b],before=JSON.stringify(objects),layers={...DEFAULT_VENUE_LAYERS,tables:false},projection=new RoomObjectProjection(4096);
 const visible=objects.filter(o=>objectVisible(o,layers));expect(visible.map(o=>o.entityId)).toEqual(['stage']);
 projection.sync(visible,{selected:'table',occupied:[a.entity!.seats[0].seatId]},false);expect(projection.groups.has('table')).toBe(false);projection.root.updateMatrixWorld(true);
 const s=a.entity!.seats[0],point=new T.Vector3(5+s.x,5,5+s.z),ray=new T.Raycaster(point,new T.Vector3(0,-1,0));expect(ray.intersectObject(projection.root,true).map(roomHitIdentity).find(Boolean)).toBeUndefined();
 projection.sync(objects.filter(o=>objectVisible(o,DEFAULT_VENUE_LAYERS)),{},false);projection.root.updateMatrixWorld(true);expect(ray.intersectObject(projection.root,true).map(roomHitIdentity).find(Boolean)).toEqual({entityId:'table',seatId:s.seatId});expect(JSON.stringify(objects)).toBe(before);projection.dispose();
 expect(featureVisible({kind:'ZONE'},{...DEFAULT_VENUE_LAYERS,ZONE:false})).toBe(false);expect(Object.values(DEFAULT_VENUE_LAYERS).every(Boolean)).toBe(true);
});
