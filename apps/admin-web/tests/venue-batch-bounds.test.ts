import { expect, it } from 'vitest';
import { batchIssue, newBatchForm } from '../src/venue/venue-batch';
import { batchBoundary, findBatchOverlaps, selectionZoneRect } from '../src/venue/venue-batch-bounds';
import type { VenueEntity, VenueRoom } from '../src/venue/venue-draft-api';

const room:VenueRoom = {name:'厅',roomId:'1',width:12,depth:10,height:5,source:{kind:'SYNTHETIC',detail:''}};
const table:VenueEntity = {
  name:'桌',entityId:'t',templateVersionId:'v',assetVersionId:null,locked:false,kind:'LONG_TABLE',
  x:4,z:5,width:2,depth:1,height:1,rotationY:0,
  anchors:[{x:2,z:0,slot:'a',code:'A',anchorId:'1',seatId:'1',locked:false}],
};

it('混选按所有物品占地交集修正两轴，旋转时保留中心，复制忽略旋转量', () => {
  const other = {...table,entityId:'t2',name:'第二桌',x:8,z:2};
  const move = {...newBatchForm('move'),dx:3,dz:-5,yawDegrees:90};
  const repair = batchBoundary(room,[table,other],move)?.repair;
  expect(repair?.changes).toEqual({dz:.25});
  expect(batchBoundary(room,[table,other],{...move,...repair?.changes})).toBeUndefined();
  const copy = {...move,mode:'copy' as const};
  expect(batchBoundary(room,[table,other],copy)?.repair?.changes).toEqual({dx:1.75,dz:-1.5});
});

it('矩形按来源首格和完整椅圈减列，不能生成新物品时不推荐空操作', () => {
  const grid = {...newBatchForm('array'),columns:8,rows:8};
  expect(batchBoundary(room,[table],grid)?.repair?.changes).toEqual({columns:2,rows:2});
  expect(batchBoundary(room,[table],{...grid,spacingX:10,spacingZ:10})?.repair).toBeUndefined();
  expect(batchIssue({...grid,rows:1,columns:1},1)).toContain('首格');
});

it('整圆与反向扇形修正圆心后满足边界，半径过大不给出错误建议', () => {
  for (const yawDegrees of [360,-360,135,-150]) {
    const arc = {...newBatchForm('arc_array'),dx:100,dz:-2,spacingX:2,rows:8,yawDegrees};
    const suggestion = batchBoundary(room,[table],arc)?.repair;
    expect(suggestion).toBeDefined();
    expect(batchBoundary(room,[table],{...arc,...suggestion?.changes})).toBeUndefined();
    expect(batchBoundary(room,[table],{...arc,spacingX:30})?.repair).toBeUndefined();
  }
});

it('阵列与复制候选与现有保留物品占地重叠时返回碰撞对象名称', () => {
  const other = { ...table, entityId: 't2', name: '第二桌', x: 8, z: 5 };
  const overlaps = findBatchOverlaps([table, other], {
    ghosts: [{ sourceId: 't', x: 7.5, z: 5, rotationY: 0, copy: true }],
    removedIds: [],
  });
  expect(overlaps).toEqual(['第二桌']);
  const clear = findBatchOverlaps([table, other], {
    ghosts: [{ sourceId: 't', x: 1, z: 1, rotationY: 0, copy: true }],
    removedIds: [],
  });
  expect(clear).toEqual([]);
});

it('按多选物品包围盒生成带安全边距并裁剪至房间的分区矩形', () => {
  const t1 = { ...table, entityId: 't1', x: 2, z: 2 };
  const t2 = { ...table, entityId: 't2', x: 6, z: 4 };
  const rect = selectionZoneRect([t1, t2], room, 0.5);
  expect(rect).toBeDefined();
  expect(rect!.x).toBe(4.63);
  expect(rect!.z).toBe(3);
  expect(rect!.width).toBeGreaterThan(4);
  expect(rect!.depth).toBeGreaterThan(2);
  const clamped = selectionZoneRect([{ ...table, entityId: 't0', x: 1, z: 0.5 }], room, 1);
  expect(clamped!.x - clamped!.width / 2).toBeGreaterThanOrEqual(0);
  expect(clamped!.z - clamped!.depth / 2).toBeGreaterThanOrEqual(0);
  expect(selectionZoneRect([], room)).toBeUndefined();
});
