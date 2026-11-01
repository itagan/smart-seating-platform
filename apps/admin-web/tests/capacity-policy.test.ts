import {expect,test} from 'vitest';
import {STANDARD_CAPACITY,capacityFromSearch,capacityLimit,experimentalCapacity} from '../src/room-object-budget';
import {commitRoom,emptyRoomState,syntheticRoom,undoRoom} from '../src/room-core';
import {createObject,commitObject,previewObject,type ObjectCommand} from '../src/room-objects';
function seeded(){let s=commitRoom(emptyRoomState(),{type:'ConfigureRoom',baseRevision:0,room:{...syntheticRoom('r'),width:160,depth:160}},true);s=commitObject(s,{type:'CreateObject',baseRevision:s.revision,object:createObject('圆桌','source',5,5)},true);return s;}
test('experimental capacity applies to preview, atomic commit and undo; standard remains protected',()=>{
 const s=seeded(),policy=experimentalCapacity('PERF-GMIX-VENUE-500');
 const first:ObjectCommand={type:'ArrangeObjects',baseRevision:s.revision,entityId:'source',rows:10,columns:10,spacingX:3,spacingZ:3,x:5,z:5,newIds:Array.from({length:99},(_,i)=>`a${i}`)};
 let n=commitObject(s,first,true,policy);
 n=commitObject(n,{...first,baseRevision:n.revision,newIds:Array.from({length:99},(_,i)=>`b${i}`)},true,policy);
 n=commitObject(n,{type:'CreateObject',baseRevision:n.revision,object:createObject('讲台','equipment',60,6)},true,policy);expect(n.objects).toHaveLength(200);
 const command:ObjectCommand={type:'CopyObject',baseRevision:n.revision,entityId:'source',newId:'copy',x:65,z:6};const snapshot=structuredClone(n);
 expect(()=>previewObject(n,command)).toThrow('最多200');const candidate=previewObject(n,command,policy);expect(candidate.objects).toHaveLength(201);expect(n).toEqual(snapshot);
 expect(()=>commitObject(n,command,true)).toThrow('最多200');expect(()=>commitObject(n,command,false,policy)).toThrow('只读');
 const committed=commitObject(n,command,true,policy);expect(committed.objects).toHaveLength(201);expect(committed.assignments).toEqual(n.assignments);expect(committed.objects.at(-1)?.entity?.locked).toBe(false);
 const restored=undoRoom(committed,true,policy);expect(restored.objects.map(o=>o.entityId)).toEqual(n.objects.map(o=>o.entityId));expect(restored.objects[0].entity?.seats).toEqual(n.objects[0].entity?.seats);
 expect(n).toEqual(snapshot);
});
test('capacity contexts reject arbitrary limits and unknown profile; URL only selects registered empty session',()=>{
 expect(capacityFromSearch('')).toEqual(STANDARD_CAPACITY);expect(capacityFromSearch('?venueLab=PERF-G10R').objectLimit).toBe(1000);
 expect(()=>capacityFromSearch('?venueLab=PERF-G10T')).toThrow('未支持');expect(()=>capacityLimit({mode:'experiment',profileId:'PERF-G10R',objectLimit:10000})).toThrow('不合法');
});
