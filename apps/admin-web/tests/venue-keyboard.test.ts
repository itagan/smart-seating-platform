import {test,expect} from 'vitest';
import {nudgeEdit,type KeyNudge} from '../src/venue-keyboard';
import {emptyTemplateWorkspace,activeActivity,replaceActiveScene} from '../src/template-core';
import {emptyRoomState,syntheticRoom,commitRoom,undoRoom} from '../src/room-core';
import {createObject,commitObject,objectKinds} from '../src/room-objects';
import {commitVenueEdit} from '../src/venue-editing';
test('one keyboard hold preserves identities and allocation, commits atomically, and rejects a stale fence',()=>{
 let state=commitRoom(emptyRoomState(),{type:'ConfigureRoom',baseRevision:0,room:syntheticRoom('room')},true);
 for(const [id,x] of [['a',5],['b',12]] as const)state=commitObject(state,{type:'CreateObject',baseRevision:state.revision,object:createObject(objectKinds[0],id,x,5)},true);
 state={...state,assignments:[{personId:'explicit-unit-person',seatId:state.objects[0].entity!.seats[0].seatId,locked:true}]};
 const base=emptyTemplateWorkspace(),workspace={...base,activities:base.activities.map(a=>a.id===base.activeId?{...a,scene:state}:a)},snapshot=structuredClone(workspace);
 const gesture:KeyNudge={key:'ArrowRight',step:.1,ticks:7,objects:state.objects,activityId:workspace.activeId,workspaceRevision:workspace.revision,revision:state.revision};
 const edit=nudgeEdit(gesture),next=commitVenueEdit(workspace,edit,true),scene=activeActivity(next).scene;
 expect(workspace).toEqual(snapshot);expect(scene.objects.map(o=>o.entity!.x)).toEqual([5.7,12.7]);expect(scene.objects.map(o=>o.entity!.seats)).toEqual(state.objects.map(o=>o.entity!.seats));expect(scene.assignments).toEqual(state.assignments);expect(scene.history.length).toBe(state.history.length+1);
 expect(undoRoom(scene,true).objects).toEqual(state.objects);expect(()=>commitVenueEdit(next,edit,true)).toThrow();
 expect(()=>commitVenueEdit(workspace,nudgeEdit({...gesture,ticks:1000}),true)).toThrow();expect(workspace).toEqual(snapshot);
 const locked=structuredClone(workspace);activeActivity(locked).scene.objects[1].entity!.locked=true;const before=structuredClone(locked);expect(()=>commitVenueEdit(locked,edit,true)).toThrow();expect(locked).toEqual(before);expect(()=>commitVenueEdit(workspace,edit,false)).toThrow();
});
