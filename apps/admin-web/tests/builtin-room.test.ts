import { expect, it } from 'vitest';
import { suggestBuiltinRoom } from '../src/seating/builtin-room';

it('人数或组数非法时不显示旧的估算', () => {
  for (const count of [NaN,1,24.5,10001]) {
    expect(suggestBuiltinRoom('BANQUET',count,10,'BALANCED')).toBeUndefined();
  }
  expect(suggestBuiltinRoom('WORKSHOP',24,0,'COMPACT')).toBeUndefined();
});

it('均衡长桌三组居中时仅需一排，圆桌两侧留过道并按完整桌组计席', () => {
  expect(suggestBuiltinRoom('WORKSHOP',24,8,'BALANCED')).toEqual({
    width:19,depth:8,groups:3,seats:24,rows:1,columns:3,
  });
  expect(suggestBuiltinRoom('BANQUET',299,10,'BALANCED')).toMatchObject({groups:30,seats:300});
});

it('最大人数的估算仍在房间输入范围内，课桌每排不超过 20 组', () => {
  for (const scenario of ['BANQUET','CLASSROOM','WORKSHOP'] as const) {
    for (const density of ['COMPACT','BALANCED','SPACIOUS'] as const) {
      const room = suggestBuiltinRoom(scenario,10000,scenario === 'CLASSROOM' ? 0 : 6,density)!;
      expect(Math.max(room.width,room.depth)).toBeLessThanOrEqual(400);
      expect(room.seats).toBe(10002);
      if (scenario === 'CLASSROOM') expect(room.columns).toBeLessThanOrEqual(20);
      if (scenario === 'BANQUET') expect(room.columns % 2).toBe(0);
    }
  }
});
