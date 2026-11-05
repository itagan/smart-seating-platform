import {test,expect} from 'vitest';
import {createObject,worldPoint} from '../src/room-objects';
import {pickVenueObject} from '../src/venue-hit';
test('thin rotated screen is selectable within 8 CSS px without changing footprint',()=>{
 const screen=createObject('大屏','screen',10,10);screen.entity!.rotationY=Math.PI/4;
 const before=JSON.stringify(screen);expect(pickVenueObject([screen],worldPoint(screen.entity!,0,.45),10)).toBe('screen');expect(pickVenueObject([screen],worldPoint(screen.entity!,0,.65),10)).toBeUndefined();expect(JSON.stringify(screen)).toBe(before);
});
test('actual shape wins over tolerance and hollow U stays hollow at low scale',()=>{
 const u=createObject('U 型','u',5,5);expect(pickVenueObject([u],{x:5,z:5},1)).toBeUndefined();expect(pickVenueObject([u],worldPoint(u.entity!,-1.2,0),1)).toBe('u');u.entity!.rotationY=Math.PI/3;expect(pickVenueObject([u],worldPoint(u.entity!,0,0),1)).toBeUndefined();
 const a=createObject('讲台','a',10,10),b=createObject('讲台','b',10.8,10);expect(pickVenueObject([a,b],{x:10.3,z:10},10,'b')).toBe('a');
 expect(pickVenueObject([a,{...a,entityId:'z'}],{x:10,z:10},10,'z')).toBe('z');
});
test('theater block is selectable across its whole footprint, not only seat circles',()=>{
 const th=createObject('剧院式','th',8,6);
 // 本体中部（座位之间空隙）与边缘内 0.1 米都应命中；超出占地 0.3 米不命中。
 expect(pickVenueObject([th],worldPoint(th.entity!,0,0),10)).toBe('th');
 expect(pickVenueObject([th],worldPoint(th.entity!,-1.9,0.5),10)).toBe('th');
 expect(pickVenueObject([th],worldPoint(th.entity!,-2.5,0),10)).toBeUndefined();
});
