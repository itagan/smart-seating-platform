import { expect, it } from 'vitest';
import { placeZoneLabel, type ScreenBox } from '../src/venue/zone-label-placement';
import { footprintBounds } from '../src/venue/venue-footprint';

const view = {x:0,y:0,width:500,height:400};
const zone = {x:50,y:50,width:200,height:80};
const size = {width:60,height:14};
const place = (boxes:ScreenBox[], neighbors:ScreenBox[] = []) => placeZoneLabel(zone,size,view,boxes,neighbors);

it('优先在分区内寻找空白，顺序与物品数组无关', () => {
  const first = {x:50,y:50,width:35,height:80};
  const second = {x:170,y:50,width:80,height:80};
  expect(place([])).toMatchObject({x:54,y:54});
  expect(place([second,first])).toEqual(place([first,second]));
  expect(place([second,first])).toMatchObject({x:89,y:54});
  expect(place([{...zone,height:40}])).toMatchObject({x:54,y:112});
});

it('旋转外接席位参与排版，即使没有席号节点也不能遮住它', () => {
  const bounds = footprintBounds({width:30,depth:10},[{x:35,z:0}],80,89,Math.PI/2);
  const table = {x:bounds.minX,y:bounds.minZ,width:bounds.maxX-bounds.minX,height:bounds.maxZ-bounds.minZ};
  expect(place([table])!.x).toBeGreaterThan(bounds.maxX);
});

it('紧凑分区贴真实边沿避开相邻分区，四周占满时放弃显示', () => {
  const above = {...zone,y:10,height:40};
  const below = {...zone,y:130,height:50};
  expect(place([zone])).toMatchObject({x:50,y:32});
  expect(place([zone],[above])).toMatchObject({x:50,y:134});
  expect(place([zone],[above,below])).toBeUndefined();
});

it('裁剪时不能把屏外分区名贴在视口边缘，长名不能被截成半个字', () => {
  expect(placeZoneLabel({...zone,x:-220},size,view,[],[])).toBeUndefined();
  expect(placeZoneLabel({...zone,x:-100},size,view,[],[])).toMatchObject({x:4});
  expect(placeZoneLabel({...zone,x:465},size,view,[],[])).toBeUndefined();
  expect(placeZoneLabel({...zone,width:25},size,view,[],[])).toMatchObject({x:50,y:32});
});
