import {test,expect} from 'vitest';
import * as T from 'three';
import {DEFAULT_VENUE_LAYERS,objectVisible,featureVisible} from '../src/venue-layers';
import {createObject} from '../src/room-objects';
import {RoomObjectProjection} from '../src/room-object-projection';
import {roomHitIdentity} from '../src/room-three-batches';
import {pickVenueObject} from '../src/venue-hit';
test('hiding removes actual pick targets, restoring keeps seat identities and source facts',()=>{
 const a=createObject('圆桌','table',5,5),b=createObject('舞台','stage',12,5),objects=[a,b],before=JSON.stringify(objects),layers={...DEFAULT_VENUE_LAYERS,tables:false},projection=new RoomObjectProjection(4096);
 const visible=objects.filter(o=>objectVisible(o,layers));expect(pickVenueObject(visible,{x:5,z:5},10)).toBeUndefined();expect(pickVenueObject(visible,{x:12,z:5},10)).toBe('stage');
 projection.sync(visible,{selected:'table',occupied:[a.entity!.seats[0].seatId]},false);expect(projection.groups.has('table')).toBe(false);projection.root.updateMatrixWorld(true);
 const s=a.entity!.seats[0],point=new T.Vector3(5+s.x,5,5+s.z),ray=new T.Raycaster(point,new T.Vector3(0,-1,0));expect(ray.intersectObject(projection.root,true).map(roomHitIdentity).find(Boolean)).toBeUndefined();
 projection.sync(objects.filter(o=>objectVisible(o,DEFAULT_VENUE_LAYERS)),{},false);projection.root.updateMatrixWorld(true);expect(ray.intersectObject(projection.root,true).map(roomHitIdentity).find(Boolean)).toEqual({entityId:'table',seatId:s.seatId});expect(JSON.stringify(objects)).toBe(before);projection.dispose();
 expect(featureVisible({featureId:'zone',kind:'ZONE',name:'unit zone',x:2,z:2,width:2,depth:2,source:'SYNTHETIC'},{...DEFAULT_VENUE_LAYERS,ZONE:false})).toBe(false);expect(Object.values(DEFAULT_VENUE_LAYERS).every(Boolean)).toBe(true);
});
