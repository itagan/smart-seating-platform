import {test,expect} from 'vitest';
import {visibleLabelKeys,gridStep,compactObjectName} from '../src/venue-display';
const viewport={x:0,y:0,width:100,height:100};
test('overlapping labels prefer selected priority and stable identity; offscreen labels stay out',()=>{
 const xs=[{key:'b',x:10,y:10,width:30,height:11,priority:2},{key:'selected',x:11,y:10,width:30,height:11,priority:0},{key:'a',x:60,y:10,width:30,height:11,priority:2},{key:'outside',x:98,y:10,width:20,height:11,priority:0}];
 expect([...visibleLabelKeys(xs,viewport)]).toEqual(['selected','a']);expect([...visibleLabelKeys([...xs].reverse(),viewport)]).toEqual(['selected','a']);
 expect(visibleLabelKeys(xs,viewport,1).size).toBe(1);
});
test('full label pressure bypasses automatic culling budget without redefining geometry',()=>{
 const b={key:'a',x:10,y:10,width:30,height:11,priority:0,full:true};expect(visibleLabelKeys([b,{...b,key:'b'}],viewport,0).size).toBe(2);
 expect(gridStep(.01)).toBe(.5);expect(gridStep(.1)).toBe(5);expect(compactObjectName('圆桌 a1b2c3 R1C2')).toBe('圆桌 R1C2');expect(compactObjectName('礼宾圆桌')).toBe('礼宾圆桌');
});

test('forced labels reserve space for automatic labels without consuming their budget', () => {
 const occupied = {key:'seat',x:10,y:10,width:30,height:11,priority:4,full:true};
 const overlapping = {key:'name',x:11,y:10,width:30,height:11,priority:0};
 const clear = {key:'clear',x:60,y:10,width:30,height:11,priority:3};
 expect([...visibleLabelKeys([overlapping, occupied, clear], viewport, 1, true)]).toEqual(['seat','clear']);
});

test('自动文字避开跨分桶的席位标记，未显示文字的席位也占空间但不消耗标签额度', () => {
  const marker = {x:60,y:10,width:12,height:12};
  const crossed = {key:'crossed',x:68,y:10,width:20,height:11,priority:1};
  const clear = {...crossed,key:'clear',y:40,priority:2};
  expect([...visibleLabelKeys([crossed,clear],viewport,1,true,[marker])]).toEqual(['clear']);
});
