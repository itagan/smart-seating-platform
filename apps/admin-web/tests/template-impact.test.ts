import { expect, it } from 'vitest';
import { compareImpact, type ImpactReport } from '../src/seating/template-impact';

const a = {key:'a',slot:'left',code:'01',x:0,z:1};
const b = {key:'b',slot:'right',code:'02',x:0,z:-1};
const table = {key:'k',name:'主桌',x:2,z:3,rotationY:0,slots:[a,b]};
const template = {name:'大会',roomId:'room',presetName:'preset',bindings:[]};
const host = {type:'FIXED_SEAT',enabled:true,name:'主持人席',id:'host',params:{personId:'guest',seatId:'B'}};
const sourceRule = {...host,params:{personId:'source-person',seatId:'source-seat'}};
const room = {width:12,depth:8,height:4};
const base = {template,room:{room,objects:[table]},rules:[sourceRule]};
function sample() {
  return {
    available:true, fixed:base, next:structuredClone(base),
    keys:{entities:{desk:'k'},seats:{A:'a',B:'b'}},
    initialRules:{rules:[host]}, currentRules:{rules:[structuredClone(host)]},
    plan:{
      document:{room,entities:[{...table,entityId:'desk',anchors:[{...b,seatId:'B'},{...a,seatId:'A'}]}],features:[]},
      people:[{name:'甲',personId:'guest',externalId:'02'}],
      assignments:[{personId:'guest',seatId:'B',locked:false}],
      seatStates:[{seatId:'A',locked:true}],
    },
  };
}
const compare = (value:ReturnType<typeof sample>) => compareImpact(value as unknown as Extract<ImpactReport,{available:true}>)!;

it('建场映射和锚点顺序不算本场覆盖，改编号只影响对应席位',() => {
  const value = sample();
  expect(compare(value)).toMatchObject({changes:[],overrides:[],references:[],seats:[]});
  value.next.room.objects[0].slots[1].code = '09';
  const result = compare(value);
  expect(result.seats).toHaveLength(1);
  expect(result.seats[0]).toMatchObject({person:'甲 · 02',place:'主桌 · 02',reason:'席号改为 09',removed:false});
  expect(value.plan.document.entities[0].anchors[0].code).toBe('02');
});

it('跨场馆即便键相同仍移除原席，锁定空席及失效固定席必须显示',() => {
  const value = sample();
  value.next.template.roomId = 'another';
  const result = compare(value);
  expect(result.seats).toHaveLength(2);
  expect(result.seats[0]).toMatchObject({locked:true,person:'空席',removed:true});
  expect(result).toMatchObject({locked:1,assigned:1});
  expect(result.references[0].detail).toContain('主桌 · 02');
});

it('来源与本场分别比较，撤掉规则但保留席位时仍复核涉及的人员',() => {
  const value = sample();
  value.next.rules = [];
  value.currentRules.rules[0].name = '本场主持人';
  const result = compare(value);
  expect(result.seats[0]).toMatchObject({removed:false,reason:'复核「本场主持人」'});
  expect(result.changes[0].name).toBe('主持人席');
  expect(result.overrides[0].name).toBe('本场主持人');
  expect(result.overrides[0].detail).toContain('新版也有变化');
});

it('保留原桌但移除槽位时定位具体人员和引用，禁用规则仍提示失效',() => {
  const value = sample();
  value.next.room.objects[0].slots.pop();
  value.currentRules.rules[0].enabled = false;
  const result = compare(value);
  expect(result.references).toHaveLength(1);
  expect(result.seats[0].reason).toBe('新版移除席位');
  expect(result.locked).toBe(0);
});

it('显式解锁覆盖锚点默认状态，不覆盖独立的人席锁',() => {
  const value = sample();
  value.next.room.objects = [];
  Object.assign(value.plan.document.entities[0].anchors[1],{locked:true});
  value.plan.seatStates[0].locked = false;
  value.plan.assignments[0].locked = true;
  expect(compare(value).seats).toMatchObject([{person:'甲 · 02',locked:true}]);
});
