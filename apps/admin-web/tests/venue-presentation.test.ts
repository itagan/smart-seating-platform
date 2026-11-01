import { describe, it, expect } from 'vitest';
import { confirmedInventory, reconcileObjectInput } from '../src/venue-presentation';
import { createObject, commitObject, previewObject } from '../src/room-objects';
import { emptyRoomState, commitRoom, syntheticRoom } from '../src/room-core';
import { tableConfiguration } from '../src/table-configuration';

function room() {
  return commitRoom(emptyRoomState(),{type:'ConfigureRoom',baseRevision:0,room:syntheticRoom('room')},true);
}
describe('venue desktop business presentation', () => {
  it('keeps pure equipment and preview counts separate from confirmed seat inventory', () => {
    let s = room();
    for (const kind of ['舞台','大屏','讲台'] as const) {
      const c = {type:'CreateObject' as const,baseRevision:s.revision,object:createObject(kind,kind,9,5)};
      const before = confirmedInventory(s), preview = previewObject(s,c);
      expect(confirmedInventory(s)).toEqual(before);
      expect(confirmedInventory(preview).seats).toBe(0);
      s = commitObject(s,c,true);
    }
    expect(confirmedInventory(s)).toEqual({items:3,tables:0,equipment:3,seats:0,features:0});
    s = commitObject(s,{type:'CreateObject',baseRevision:s.revision,object:createObject('圆桌','table',5,8)},true);
    expect(confirmedInventory(s)).toEqual({items:4,tables:1,equipment:3,seats:10,features:0});
  });
  it('can select a table immediately after equipment without interpreting equipment as a table', () => {
    const device = createObject('讲台','device',4,2), table = createObject('圆桌','table',5,7);
    const synced = reconcileObjectInput(device,table,{x:4,z:2,degrees:0,name:device.entity!.name},tableConfiguration(table.entity!));
    expect(synced.pose).toEqual({x:5,z:7,degrees:0,name:table.entity!.name});
    expect(synced.configuration.seatsA).toBe(10);
  });
  it('preserves unpreviewed name and position when seat configuration commits', () => {
    const table = createObject('圆桌','table',5,7), config = tableConfiguration(table.entity!);
    let s = room();
    s = commitObject(s,{type:'CreateObject',baseRevision:s.revision,object:table},true);
    const next = commitObject(s,{type:'ConfigureTable',baseRevision:s.revision,entityId:'table',
      configuration:{...config,width:2,depth:2},newAnchorIds:{}},true).objects[0];
    const pose = {x:8,z:7,degrees:0,name:'尚未预览的长名称'};
    const synced = reconcileObjectInput(table,next,pose,{...config,width:2,depth:2});
    expect(synced.pose).toEqual(pose);
    expect(synced.configuration.width).toBe(2);
  });
  it('preserves unpreviewed seat input when position commits, and resyncs on explicit new selection', () => {
    const table = createObject('圆桌','table',5,7), config = tableConfiguration(table.entity!);
    const next = {...table,entity:{...table.entity!,x:6}};
    const synced = reconcileObjectInput(table,next,{x:6,z:7,degrees:0,name:table.entity!.name},{...config,seatsA:12});
    expect(synced.pose.x).toBe(6);
    expect(synced.configuration.seatsA).toBe(12);
    const second = createObject('长桌','second',9,8);
    expect(reconcileObjectInput(next,second,synced.pose,synced.configuration).configuration.seatsA).toBe(tableConfiguration(second.entity!).seatsA);
  });
});

import { presentSpaceIssue } from '../src/venue-presentation';
import type { SpaceCheckIssue } from '../src/room-core';
it('space issue labels expose current names and threshold provenance without changing frozen outcome',()=>{
  const s=room();s.objects=[createObject('讲台','device',5,5)];
  s.features=[{featureId:'channel',kind:'CHANNEL',name:'演讲通道',x:5,z:5,width:8,depth:2,source:'USER_UNVERIFIED',minimumWidth:1,thresholdSource:'场务录入测试阈值'}];
  const issue:SpaceCheckIssue={checkId:'SP03',status:'FAIL',title:'通道受阻',detail:'受阻',objectIds:['device'],featureIds:['channel']};
  const before=JSON.stringify(issue),view=presentSpaceIssue(s,issue);
  expect(view.targets).toContain('演讲通道');expect(view.targets.some(n=>n.includes('讲台'))).toBe(true);
  expect(view.sources.join('；')).toContain('场务录入测试阈值');expect(JSON.stringify(issue)).toBe(before);
});
it('old report targets are explicitly removed and unknown is never presented as pass',()=>{
  const view=presentSpaceIssue(room(),{checkId:'SP04',status:'UNKNOWN',title:'资料不足',detail:'未知',objectIds:['retired-object'],featureIds:['retired-feature']});
  expect(view.targets.every(n=>n.startsWith('已移除'))).toBe(true);
  expect(view.status).toBe('未知 / 未执行');expect(view.next).toContain('保持未知');
});
