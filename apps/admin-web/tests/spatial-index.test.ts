import {test,expect} from 'vitest';
import {BoundsIndex} from '../src/room-spatial-index';
import {intersects} from '../src/space-feature-rules';
import {emptyRoomState,syntheticRoom,type SpaceFeature,type RoomState} from '../src/room-core';
import {createObject} from '../src/room-objects';
import {runSpaceChecks} from '../src/space-features';
import {runSpaceChecks as referenceChecks} from './fixtures/space-check-reference';
test('broad phase keeps boundary/fallback candidates and duplicate IDs in original order',()=>{
 const boxes=[{id:'same',minX:0,maxX:1,minZ:0,maxZ:1},{id:'same',minX:.5,maxX:3,minZ:.5,maxZ:2},{id:'far',minX:40,maxX:50,minZ:30,maxZ:40},{id:'huge',minX:-Infinity,maxX:Infinity,minZ:-1,maxZ:1}];
 const index=new BoundsIndex(boxes,o=>o);
 for(const query of [{minX:.9,maxX:1.1,minZ:.9,maxZ:1.1},{minX:-.001,maxX:0,minZ:0,maxZ:1},{minX:1e30,maxX:1e30,minZ:0,maxZ:2},{minX:-100,maxX:100,minZ:-100,maxZ:100}])
  expect(index.query(query).filter(b=>intersects(query,b))).toEqual(boxes.filter(b=>intersects(query,b)));
});
test('indexed checks and rasterized four-neighbor grid match frozen exhaustive reports',()=>{
 let seed=19;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 for(let sample=0;sample<40;sample++){
  const room={...syntheticRoom('oracle'),width:sample%2?8.13:18,depth:sample%3?7.87:12.5};
  const feature=(id:string,kind:SpaceFeature['kind'],x:number,z:number,width:number,depth:number):SpaceFeature=>({featureId:id,kind,name:id,x,z,width,depth,source:sample%4?'SYNTHETIC':'USER_UNVERIFIED'});
  const state:RoomState={...emptyRoomState(),room,revision:sample,objects:Array.from({length:25},(_,i)=>createObject(i%2?'圆桌':'讲台',String(i),random()*room.width,random()*room.depth)),features:[
   feature('left','ZONE',room.width/4,room.depth/2,room.width/2-.2,room.depth-1),feature('right','ZONE',room.width*.75,room.depth/2,room.width/2-.2,room.depth-1),
   feature('entry','ENTRANCE',room.width/2,.25,2,.5),feature('column','COLUMN',random()*room.width,random()*room.depth,1,1),
   {...feature('channel','CHANNEL',room.width/2,room.depth/2,room.width-.2,1.2),minimumWidth:1,thresholdSource:'合成差异测试阈值'},
  ]};
  const before=JSON.stringify(state),{generatedAt:a,...actual}=runSpaceChecks(state),{generatedAt:b,...expected}=referenceChecks(state);
  expect(actual).toEqual(expected);expect(JSON.stringify(state)).toBe(before);
 }
});
