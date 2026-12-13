import { describe, expect, it } from 'vitest';
import { fitsVenueRoom, suggestInsideRoom } from '../src/venue/venue-footprint';

const room = {width:10,depth:8,height:4};
const body = {width:2,depth:1,height:1};
const seats = [{slot:'1',code:'A',x:2,z:0}];
const pose = {x:9,z:3.12345678,rotationY:0,name:'桌组'};

describe('越界坐标建议', () => {
  it('非对称席位限制右侧，合法轴保持原始精度', () => {
    expect(suggestInsideRoom(room,body,seats,pose)?.changes).toEqual({x:7.75});
    expect(suggestInsideRoom(room,body,seats,{...pose,x:-1})?.changes).toEqual({x:1});
  });
  it('旋转后按当前朝向计算椅圈和桌身边界', () => {
    expect(suggestInsideRoom(room,body,seats,{...pose,x:0,z:0,rotationY:Math.PI/2})?.changes)
      .toEqual({x:.5,z:2.25});
    for (let degree=-180;degree<=180;degree+=5) {
      const input = {...pose,x:-100,z:100,rotationY:degree*Math.PI/180};
      const result = {...input,...suggestInsideRoom(room,body,seats,input)?.changes};
      expect(fitsVenueRoom(room,body,seats,result.x,result.z,result.rotationY)).toBe(true);
    }
  });
  it('无需调整、无效输入、高度不足和当前朝向放不下时不生成操作', () => {
    expect(suggestInsideRoom(room,body,seats,{...pose,x:4})).toBeUndefined();
    expect(suggestInsideRoom(room,body,seats,{...pose,x:NaN})).toBeUndefined();
    expect(suggestInsideRoom(room,{...body,height:5},seats,pose)).toBeUndefined();
    expect(suggestInsideRoom({...room,width:3},body,seats,pose)).toBeUndefined();
  });
});
