import {test,expect} from 'vitest';
import {emptyRoomState,syntheticRoom,commitRoom} from '../src/room-core';
import {createObject,commitObject,previewObject,type ObjectCommand} from '../src/room-objects';
import {VenueOperationError} from '../src/venue-errors';
test('batch rejection identifies the actual invalid objects and fields without changing confirmed identities',()=>{
 let state=commitRoom(emptyRoomState(),{type:'ConfigureRoom',baseRevision:0,room:syntheticRoom('r')},true);
 for(const [id,x] of [['a',5],['b',12]] as const)state=commitObject(state,{type:'CreateObject',baseRevision:state.revision,object:createObject('圆桌',id,x,5)},true);
 const before=structuredClone(state), command:ObjectCommand={type:'BatchTransformObject',baseRevision:state.revision,moves:state.objects.map(o=>({entityId:o.entityId,name:o.entity!.name,x:o.entity!.x+3,z:5,rotationY:0}))};
 command.moves[1].x=20;
 try{previewObject(state,command);throw Error('expected rejection');}catch(e){expect(e).toBeInstanceOf(VenueOperationError);expect(e).toMatchObject({code:'BOUNDS',objectIds:['b'],fields:['x']});}
 expect(state).toEqual(before);
 state.objects[0].entity!.locked=true;
 expect(()=>previewObject(state,command)).toThrow(expect.objectContaining({code:'LOCKED',objectIds:['a']}));
 state=before;state.assignments=[{personId:'explicit-protection-person',seatId:state.objects[0].entity!.seats[0].seatId,locked:true}];
 expect(()=>previewObject(state,{type:'DeleteObject',baseRevision:state.revision,entityId:'a'})).toThrow(expect.objectContaining({code:'REFERENCES',objectIds:['a'],fields:['seats']}));
 expect(()=>previewObject(state,{...command,baseRevision:0})).toThrow(expect.objectContaining({code:'STALE'}));
});
