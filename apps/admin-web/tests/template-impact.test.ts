import { expect, it } from 'vitest';
import { compareImpact, type ImpactReport } from '../src/seating/template-impact';
import { layoutOptions, layoutRequest, migrationMapping, migrationRules, type MigrationSource } from '../src/seating/template-migration';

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
it('迁移按场馆来源拆分移除和新增，本场自建物品不能被批量移除',() => {
  const data = sample();
  data.next.template.roomId = 'other';
  data.plan.document.entities.push({...data.plan.document.entities[0],entityId:'local',anchors:[]});
  const source = data as unknown as MigrationSource;
  const rows = layoutOptions(source);
  expect(rows).toMatchObject([{removeId:'desk',locked:1,assigned:1},{adoptKey:'k'}]);
  expect(layoutRequest(source,rows,new Set([rows[1].id]),false)).toMatchObject({
    adoptKeys:['k'],removeIds:[],ruleSet:null,moves:[],followRoom:false,
  });
});

it('本场有效映射默认保留，失去原席和切换来源均需重新选择',() => {
  const data = sample();
  const source = data as unknown as MigrationSource;
  const local = migrationRules(source,source.plan,new Set());
  expect(migrationMapping(local,{}).rules?.rules[0]).toEqual(host);
  const incoming = migrationRules(source,source.plan,new Set(['host']));
  expect(migrationMapping(incoming,{}).missing.map(item => item.label)).toEqual(['指定人员','固定席']);
  expect(migrationMapping(incoming,{}).rules).toBeNull();
  expect(incoming.fields[0].choices?.[0].name).toBe('甲 · 02');
  const edits = {[incoming.fields[0].key]:'guest',[incoming.fields[1].key]:'A'};
  expect(migrationMapping(incoming,edits).rules?.rules[0].params).toEqual({personId:'guest',seatId:'A'});
  expect(migrationMapping(local,edits).rules?.rules[0]).toEqual(host);
  data.plan.document.entities[0].anchors.shift();
  const missing = migrationRules(source,source.plan,new Set());
  expect(migrationMapping(missing,edits).missing.map(item => item.label)).toEqual(['固定席']);
  expect(migrationMapping(missing,edits).rules).toBeNull();
  expect(migrationMapping(missing,{[missing.fields[1].key]:'A'}).rules?.rules[0].params).toEqual({personId:'guest',seatId:'A'});
  expect(data.next.rules[0]).toEqual(sourceRule);
});

it('来源多条件须重新指定本场字段和值，保留运算符和任一条件语义',() => {
  const data = sample();
  Object.assign(data.plan.people[0],{customFields:{代表团:'北'}});
  const selector = {kind:'MATCH',matchMode:'ANY',conditions:[
    {field:'custom:地区',op:'CONTAINS',value:'南'}, {field:'department',op:'EQUALS',value:'运营'},
  ]};
  Object.assign(data.next.rules[0],{type:'RESTRICT_DOMAIN',selector,params:{allowedEntityIds:['old'],allowedZoneIds:[]}});
  const source = data as unknown as MigrationSource;
  const config = migrationRules(source,source.plan,new Set(['host']));
  const values = ['desk','custom:代表团','北','department','会务'];
  const edits = Object.fromEntries(config.fields.map((f,i) => [f.key,values[i]]));
  expect(migrationMapping(config,{...edits,[config.fields[1].key]:'custom:地区',[config.fields[4].key]:'  '})
    .missing.map(item => item.path)).toEqual([['selector','conditions',0,'field'],['selector','conditions',1,'value']]);
  expect(migrationMapping(config,{...edits,[config.fields[1].key]:'custom:地区'}).rules).toBeNull();
  expect(migrationMapping(config,edits).rules?.rules[0]).toMatchObject({selector:{matchMode:'ANY',conditions:[
    {field:'custom:代表团',op:'CONTAINS',value:'北'},{field:'department',op:'EQUALS',value:'会务'},
  ]}});
});

it('跨预设同号规则分别核对，同时保留时阻断，明确移除本场后可重新映射',() => {
  const data = sample();
  data.next.template.presetName = '另一套预设';
  const source = data as unknown as MigrationSource;
  const collision = migrationRules(source,source.plan,new Set(['new:host']));
  expect(collision.conflicts).toEqual(['主持人席']);
  expect(migrationMapping(collision,{}).rules).toBeNull();
  const config = migrationRules(source,source.plan,new Set(['local:host','new:host']));
  expect(config.origins).toEqual(['new:host']);
  expect(config.conflicts).toEqual([]);
  expect(config.fields.every(item => item.incoming && !item.initial)).toBeTruthy();
});
