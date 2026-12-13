import { expect, it } from 'vitest';
import { searchEventTemplates } from '../src/seating/event-template-search';
import type { EventTemplateVersion } from '../src/seating/seating-types';

const item = (name:string,version:number,seatCount?:number|null):EventTemplateVersion => ({
  name,version,seatCount,roomName:'分区会场',roomId:'room',roomVersion:version,presetName:'VIP',presetVersion:1,bindings:[],
});
const list = [item('甲',2,10),item('甲',1,300),item('乙',1,120),item('丙',1),item('丁',1,null)];

it('先锁定同名最新版，明确包含历史后才参与筛选，旧服务未知容量不当作零席',() => {
  expect(searchEventTemplates(list,'甲',false,'200')).toMatchObject({results:[],short:1,unknown:0});
  expect(searchEventTemplates(list,'vip',true,'120')).toMatchObject({
    results:[list[2],list[1]], count:120, short:1, unknown:2,
  });
  expect(searchEventTemplates(list,'分区',true,'').results).toEqual(list);
});

it('人数要求正整数，空白输入恢复全部规模，容量不足不影响原始版本排序',() => {
  for (const input of ['0','-2','1.5','1e3','一百','9007199254740992']) {
    expect(searchEventTemplates(list,'',false,input)).toMatchObject({invalid:true,results:[]});
  }
  expect(searchEventTemplates(list,'',true,'  10 ').results.map(t => t.seatCount)).toEqual([10,120,300]);
  expect(searchEventTemplates(list,'',true,' ').results.map(t => t.seatCount)).toEqual([10,300,120,undefined,null]);
});
