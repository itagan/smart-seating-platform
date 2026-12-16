import { checkImpact, checkRelocation } from './template-impact-journey';
import { checkFieldChange } from './roster-field-journey';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { batchInput, newBatchForm } from '../src/venue/venue-batch';
import { pickOption } from './helpers';

test.skip(process.env.SEATING_RULE_LIVE_E2E !== '1', '需要隔离 MySQL 百人合成活动');

test('个人预设保存、取消、应用及历史座次保持一致', async ({page, request}, info) => {
  const event = '/api/v2/events/showcase-100';
  const id = crypto.randomUUID();
  const name = '预设核对-' + id.slice(0,8);
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const read = async (path: string) => {
    const response = await request.get(event + path, {headers});
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const created = await request.post(event + '/plans?carryOverAssignments=true', {
    headers:{...headers, 'Idempotency-Key':id}, data:{planId:id, commandId:id, draftId:'draft-case-100', name},
  });
  expect(created.status()).toBe(201);
  const path = '/plans/' + id;
  const before = await read(path);
  const release = await read('/releases/active');
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.setViewportSize({width:1280,height:720});
  await page.goto('/seating-rules');
  await page.getByLabel('服务账户', {exact:true}).fill('editor');
  await page.getByLabel('服务密码', {exact:true}).fill('editor-local');
  const button = (label: string) => page.getByRole('button', {name:label, exact:true});
  await button('连接会场服务').click();
  await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
  await pickOption(page,'选择排座方案',new RegExp(name));
  await button('我的规则预设').click();
  await button('保存当前规则为预设').click();
  await page.getByLabel('预设名称').fill(name);
  await button('保存为 v1').click();
  const row = page.getByRole('dialog').locator('.version').filter({hasText:name + ' · v1'});
  await expect(row).toBeVisible();
  await button('关闭').click();
  expect((await read(path + '/rules')).ruleRevision).toBe(0);
  await page.getByRole('textbox',{name:'规则名称'}).fill('临时调整的规则名');
  await expect(page.getByText('已自动保存 r1',{exact:true})).toBeVisible();
  await button('我的规则预设').click();
  await row.getByRole('button',{name:'查看差异'}).click();
  await expect(page.getByRole('dialog')).toContainText('修改');
  await page.screenshot({path:info.outputPath('preset-review.jpg')});
  await button('取消').click();
  expect((await read(path + '/rules')).ruleRevision).toBe(1);
  await button('我的规则预设').click();
  await row.getByRole('button',{name:'查看差异'}).click();
  await button('确认套用').click();
  await expect(page.getByText('已自动保存 r2',{exact:true})).toBeVisible();
  await button('我的规则预设').click();
  await row.getByRole('button',{name:'查看差异'}).click();
  await expect(button('确认套用')).toBeDisabled();
  await expect(page.getByRole('dialog')).toContainText('配置与顺序均相同');
  expect((await read(path)).assignments).toEqual(before.assignments);
  expect((await read(path)).planRevision).toBe(before.planRevision);
  expect(await read('/releases/active')).toEqual(release);
  expect(errors).toEqual([]);
});

test('跨活动规则重新映射，取消零写入，确认只更新目标规则', async ({page,request}, info) => {
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const target = '/api/v2/events/showcase-100';
  const source = '/api/v2/events/venue-event-a';
  const id = crypto.randomUUID();
  const name = '跨场复用-' + id.slice(0,8);
  const get = async (path: string) => {
    const reply = await request.get(path,{headers});
    expect(reply.ok()).toBeTruthy();
    return reply.json();
  };
  const sourcePlan = source + '/plans/plan-h5-demo';
  const entity = (await get(sourcePlan)).document.entities.find((e:{anchors:unknown[]}) => e.anchors.length);
  const rule = {id:'guest-domain', name:'嘉宾区', type:'RESTRICT_DOMAIN', enabled:true, strength:'SOFT',
    priorityTier:2, weight:60, selector:{kind:'MATCH',matchMode:'ALL',conditions:[{field:'department',op:'EQUALS',value:'原部门'}]},
    params:{allowedEntityIds:[entity.entityId],allowedZoneIds:['zone-main']}};
  const snapshot = await request.post(sourcePlan + '/rule-presets',{headers:{...headers,'Idempotency-Key':id},
    data:{commandId:id,name,baseVersion:0,ruleSet:{schemaVersion:1,rules:[rule]}}});
  expect(snapshot.ok()).toBeTruthy();
  // 同一来源活动中的只读成员只能看到自己的预设；跨活动读取仍受成员资格约束。
  const viewer = {Authorization:'Basic ' + Buffer.from('viewer:viewer-local').toString('base64')};
  const personal = await request.get(source + '/rule-presets',{headers:viewer});
  expect(personal.status()).toBe(200);
  expect(await personal.json()).not.toContainEqual(expect.objectContaining({name}));
  const inaccessible = await request.get('/api/v2/events/venue-event-b/rule-presets',{headers:viewer});
  expect(inaccessible.status()).toBe(403);
  const result = await request.post(target + '/plans?carryOverAssignments=true',{headers:{...headers,'Idempotency-Key':id},
    data:{commandId:id,planId:id,name,draftId:'draft-case-100'}});
  expect(result.status()).toBe(201);
  const path = target + '/plans/' + id;
  const before = await get(path);
  const table = before.document.entities.find((e:{anchors:unknown[]}) => e.anchors.length);
  const value = before.people.find((p:{title:string}) => p.title)?.title ?? '合成职务';
  const btn = (label:string) => page.getByRole('button',{name:label,exact:true});
  await page.goto('/seating-rules');
  await page.getByLabel('服务账户',{exact:true}).fill('editor');
  await page.getByLabel('服务密码',{exact:true}).fill('editor-local');
  await btn('连接会场服务').click();
  await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
  await pickOption(page,'选择排座方案',new RegExp(name));
  async function map() {
    await btn('我的规则预设').click();
    await pickOption(page,'预设来源活动','正式版合成活动 A');
    await page.getByRole('dialog').locator('.version').filter({hasText:name}).getByRole('button').click();
    await expect(btn('检查目标活动')).toBeDisabled();
    await pickOption(page,'嘉宾区 · 限定桌台',table.name);
    await pickOption(page,'嘉宾区 · 限定分区','前排嘉宾桌区');
    await pickOption(page,'嘉宾区 · 条件字段','职务');
    await page.getByRole('textbox',{name:'嘉宾区 · 条件值'}).fill(value);
    await btn('检查目标活动').click();
    await expect(btn('查看套用差异')).toBeEnabled();
  }
  await map();
  await page.screenshot({path:info.outputPath('cross-event-mapping.jpg')});
  await btn('查看套用差异').click();
  await btn('取消').click();
  expect((await get(path + '/rules')).ruleRevision).toBe(0);
  await map();
  await btn('查看套用差异').click();
  await btn('确认套用').click();
  await expect(page.getByText('已自动保存 r1',{exact:true})).toBeVisible();
  const deniedKey = crypto.randomUUID();
  const denied = await request.put(path + '/rules',{headers:{...viewer,'Idempotency-Key':deniedKey},
    data:{commandId:deniedKey,baseRevision:1,ruleSet:{schemaVersion:1,rules:[]}}});
  expect(denied.status()).toBe(403);
  expect((await get(path + '/rules')).ruleRevision).toBe(1);
  const saved = (await get(path + '/rules')).ruleSet.rules[0];
  expect(saved.params.allowedEntityIds).toEqual([table.entityId]);
  expect(saved.params.allowedZoneIds).toEqual(['zone-vip']);
  expect(saved.selector.conditions[0]).toEqual({field:'title',op:'EQUALS',value});
  expect((await get(path)).assignments).toEqual(before.assignments);
  expect((await get(source + '/rule-presets')).find((v:{name:string}) => v.name === name).ruleSet.rules[0]).toEqual(rule);
});

test('组合模板固定场馆与规则版本并可从个人库重新查看', async ({ page, request }, info) => {
  const root = '/api/v2/events/showcase-100';
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const id = crypto.randomUUID();
  const label = '宴会组合-' + id.slice(0, 8);
  const post = async (path: string, body: object) => {
    const commandId = crypto.randomUUID();
    const response = await request.post(root + path, {headers:{...headers, 'Idempotency-Key':commandId},
      data:{...body, commandId}});
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const draft = '/scene-drafts/draft-case-100';
  const scene = await request.get(root + draft, {headers});
  expect(scene.ok()).toBeTruthy();
  const room = await post(draft + '/template-versions', {name:label, baseRevision:(await scene.json()).revision,
    kind:'ROOM', entityId:null, templateId:null, expectedLatestVersion:null});
  await post('/plans', {draftId:'draft-case-100', planId:id, name:label});
  const plan = await (await request.get(root + '/plans/' + id, {headers})).json();
  const rule = {id:'host', name:'主持人固定席', type:'FIXED_SEAT', enabled:true, strength:'HARD',
    params:{personId:plan.people[0].personId, seatId:plan.document.entities.find((e:{anchors:unknown[]}) => e.anchors.length).anchors[0].seatId}};
  await post('/plans/' + id + '/rule-presets', {name:label, baseVersion:0, ruleSet:{schemaVersion:1, rules:[rule]}});
  await page.setViewportSize({width:1280, height:720});
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/seating-rules');
  await page.getByLabel('服务账户', {exact:true}).fill('editor');
  await page.getByLabel('服务密码', {exact:true}).fill('editor-local');
  const button = (name: string) => page.getByRole('button', {name, exact:true});
  await button('连接会场服务').click();
  await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
  await pickOption(page,'选择排座方案',new RegExp(label));
  await button('我的规则预设').click();
  await button('我的活动模板').click();
  await expect(button('保存为 v1')).toBeDisabled();
  await pickOption(page, '场馆模板', label);
  await pickOption(page, '规则预设版本', label + ' · v1');
  await page.getByLabel('活动模板名称', {exact:true}).fill(label);
  await button('查看本场升级影响').click();
  await expect(page.getByText(/当前方案没有可读取的个人组合来源/)).toBeVisible();
  await button('返回模板库').click();
  await expect(page.getByLabel('活动模板名称',{exact:true})).toHaveValue(label);
  await button('保存为 v1').click();
  await expect(page.getByRole('status').filter({hasText:'已保存「' + label + '」v1'})).toBeVisible();
  const entry = page.getByRole('listitem').filter({hasText:label + ' · v1'});
  await entry.getByText('引用核对（1 项需在新活动指定）', {exact:true}).click();
  await expect(entry.getByText('主持人固定席 · 固定席 · 已关联场馆模板')).toBeVisible();
  const footer = await button('关闭').boundingBox();
  expect(footer!.y + footer!.height).toBeLessThanOrEqual(720);
  await page.screenshot({path:info.outputPath('event-template-versions.jpg')});
  // 另一会话先追加同名版本；工作台须保留名称和来源，更新确认版本号。
  await post('/plans/' + id + '/rule-presets',{name:label,baseVersion:1,ruleSet:{schemaVersion:1,rules:[]}});
  await post('/event-templates', {name:label, baseVersion:1, roomId:room.templateId, roomVersion:1,
    presetName:label, presetVersion:2});
  await button('核对升级差异').click();
  await button('确认升级为 v2').click();
  await expect(page.getByRole('alert')).toContainText('同名模板已有新版本');
  await expect(page.getByLabel('活动模板名称', {exact:true})).toHaveValue(label);
  await button('核对升级差异').click();
  await expect(page.getByText('新增 · 主持人固定席',{exact:false})).toBeVisible();
  await button('确认升级为 v3').click();
  await expect(page.getByRole('status').filter({hasText:'已保存「' + label + '」v3'})).toBeVisible();
  await button('关闭').click();
  await button('我的规则预设').click();
  await button('我的活动模板').click();
  await expect(page.getByRole('list', {name:'已保存活动模板'})).toContainText('场馆：' + label + ' v1 · 规则：' + label + ' v1');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** 用真实 SVG 文字、椅圈和命中目标核对读图效果，排除隐藏标签或丢失席位造成的假通过。 */
async function checkZoneLabel(page:Page, info:TestInfo, scenario:string, count:number, zoneIds:string[]) {
  const canvas = page.locator('.seating-canvas-host');
  const label = canvas.locator('text.zone-label').filter({hasText:'本场嘉宾区'});
  const jump = canvas.getByRole('button',{name:'定位分区：本场嘉宾区'});
  const whole = canvas.getByRole('button',{name:'适应全场',exact:true});
  const ids = () => canvas.locator('.seat-node').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-seat-id')));
  const initial = await ids();
  expect(initial).toHaveLength(count);

  expect(zoneIds).toHaveLength(30);
  async function check(mode: "whole" | "zoom" | "zone") {
    await expect(label).toBeVisible();
    await expect.poll(() => label.evaluate((node,{mode,zoneIds}) => {
      const svg = node.closest('svg')!;
      const text = node.querySelector('tspan')!.getBoundingClientRect();
      const viewport = svg.getBoundingClientRect();
      const problems:string[] = [];
      if (text.width < 1 || text.height < 10 || text.left < viewport.left || text.top < viewport.top
        || text.right > viewport.right || text.bottom > viewport.bottom) problems.push('分区名未完整显示');
      const hits = new Map<string,string>();
      const captions = Array.from(svg.querySelectorAll('text[data-caption-seat-id][data-label-visible="true"]'));
      const rects = captions.map(item => item.querySelector('tspan')!.getBoundingClientRect());
      const overlaps = (a: DOMRect, b: DOMRect) => a.right + 2 > b.left && a.left - 2 < b.right
        && a.bottom + 2 > b.top && a.top - 2 < b.bottom;
      if (mode === 'zone' && !captions.length) problems.push('缺少近景姓名或席号');
      if (mode !== 'zone' && captions.length) problems.push('远景出现双层标注');
      for (const dot of svg.querySelectorAll('.seat-dot')) {
        const box = dot.getBoundingClientRect();
        const x = box.left + box.width/2;
        const y = box.top + box.height/2;
        const seat = dot.closest('.seat-node')!;
        if (overlaps(box,text) || rects.some(rect => overlaps(box,rect))) {
          problems.push('重叠 ' + seat.getAttribute('aria-label'));
        }
        if (x < viewport.left + 2 || x > viewport.right - 2 || y < viewport.top + 2 || y > viewport.bottom - 2) continue;
        hits.set(seat.getAttribute('data-seat-id')!,seat.getAttribute('aria-label')!);
        if (document.elementFromPoint(x,y)?.closest('.seat-node') !== seat) problems.push('拾取失败 ' + seat.getAttribute('aria-label'));
      }
      if (mode !== 'zoom' && zoneIds.some(id => !hits.has(id))) problems.push('分区三桌未全部可见');
      captions.forEach((caption,i) => {
        const value = caption.querySelector('tspan')!.textContent!;
        const seat = hits.get(caption.getAttribute('data-caption-seat-id')!);
        if (!seat || !(seat.endsWith(' · ' + value) || seat.includes(' ' + value + '号席 · 空闲可用'))) {
          problems.push('标注截断或挂错席位 ' + value);
        }
        if (rects[i].height < 10 || overlaps(text,rects[i]) || rects.slice(0,i).some(other => overlaps(other,rects[i]))) {
          problems.push('标注过小或被遮挡 ' + value);
        }
      });
      return problems;
    },{mode,zoneIds})).toEqual([]);
  }

  await check('whole');
  const original = await label.boundingBox();
  await page.screenshot({path:info.outputPath(scenario + '-overview.jpg'),animations:'disabled'});
  await canvas.getByRole('button',{name:'放大画布'}).click();
  await expect(canvas.locator('.zoom-value')).toHaveText('125%');
  await check('zoom');
  await jump.press('Enter');
  await expect(jump).toHaveAttribute('aria-pressed','true');
  await expect(canvas.locator('.zoom-value')).not.toHaveText('125%');
  await check('zone');
  await page.screenshot({path:info.outputPath(scenario + '-focused.jpg'),animations:'disabled'});
  await whole.press('Enter');
  await expect(jump).toHaveAttribute('aria-pressed','false');
  await expect(canvas.locator('.zoom-value')).toHaveText('100%');
  await check('whole');
  await expect.poll(() => label.boundingBox()).toEqual(original);
  expect(await ids()).toEqual(initial);
}

for (const [capacity,create,custom] of [
  [120,false,false], [120,true,false], [300,false,false], [300,true,false], [120,true,true],
] as const) {
const conference = capacity === 300;
const count = conference ? 300 : custom ? 22 : 21;
test((conference ? '300 席分区会议 ' : custom ? '自定义名单字段 ' : '') + (create ? '活动原子创建丢响应后重放并进入规则工作台' : '新活动候选可修复嘉宾区缺口并核对固定席，取消保留来源'), async ({page,request}, info) => {
  const root = '/api/v2/events/showcase-100';
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  if (conference && create) test.setTimeout(100000);
  const id = crypto.randomUUID();
  const name = '候选核对-' + id.slice(0,8);
  const get = async (path: string) => {
    const reply = await request.get(root + path,{headers});
    expect(reply.ok()).toBeTruthy();
    return reply.json();
  };
  const post = async (path: string, input: object) => {
    const commandId = crypto.randomUUID();
    const reply = await request.post(root + path,{headers:{...headers,'Idempotency-Key':commandId},data:{...input,commandId}});
    expect(reply.ok(),await reply.text()).toBeTruthy();
    return reply.json();
  };
  const draftId = conference ? crypto.randomUUID() : 'draft-case-100';
  const draft = '/scene-drafts/' + draftId;
  if (conference) {
    await post('/scene-drafts',{draftId,room:{name,width:38,depth:30,height:7,source:{kind:'SYNTHETIC',detail:'分区会议'}}});
    await post(draft + '/commands',{type:'PlaceObject',baseRevision:1,templateVersionId:'round-v1',x:4,z:4});
  }
  const room = await post(draft + '/template-versions',{name,baseRevision:(await get(draft)).revision,
    kind:'ROOM',entityId:null,templateId:null,expectedLatestVersion:null});
  if (conference) {
    const source = (await get(draft)).document.entities[0].entityId;
    await post(draft + '/commands',{type:'BatchObjects',baseRevision:2,
      batch:batchInput({...newBatchForm('array'),rows:5,columns:6,spacingX:5,spacingZ:5},[source])});
    const ids = (await get(draft)).document.entities.map((e:{entityId:string}) => e.entityId);
    await post(draft + '/commands',{type:'BatchObjects',baseRevision:3,batch:batchInput(newBatchForm('numbering'),ids)});
    await post(draft + '/commands',{type:'CreateSpaceFeature',baseRevision:4,featureId:null,
      feature:{kind:'ZONE',name:'发言区',x:12,z:4,width:20,depth:4,source:{kind:'SYNTHETIC',detail:'分区会议'},channelThreshold:null}});
    await post(draft + '/template-versions',{name,baseRevision:5,kind:'ROOM',entityId:null,templateId:room.templateId,expectedLatestVersion:1});
  }
  await post('/plans',{draftId,planId:id,name});
  const planPath = '/plans/' + id;
  const plan = await get(planPath);
  const tables = plan.document.entities.filter((t:{anchors:unknown[]}) => t.anchors.length);
  if (conference) await post(planPath + '/rule-presets',{name,baseVersion:0,ruleSet:{schemaVersion:1,rules:[]}});
  await post(planPath + '/rule-presets',{name,baseVersion:conference ? 1 : 0,ruleSet:{schemaVersion:1,rules:[
    {id:'scope',name:'嘉宾区限定',type:'RESTRICT_DOMAIN',enabled:true,strength:'HARD',selector:conference ? {kind:'PERSON',personId:plan.people[0].personId}
      : custom ? {kind:'MATCH',matchMode:'ALL',conditions:[{field:'department',op:'NOT_EQUALS',value:'外部'}]} : {kind:'ALL'},
      params:{allowedZoneIds:[conference ? plan.document.features[0].featureId : 'zone-vip'],allowedEntityIds:[]}},
    {id:'host',name:'主持人席',type:'FIXED_SEAT',enabled:true,strength:'HARD',
      params:{personId:plan.people[0].personId,seatId:tables[3].anchors[0].seatId}},
  ]}});
  await post('/event-templates',{name,baseVersion:0,presetName:name,presetVersion:1,roomId:room.templateId,roomVersion:1});
  await page.setViewportSize({width:1280,height:720});
  const errors: string[] = [];
  page.on('pageerror',e => errors.push(e.message));
  page.on('console',message => {
    // 锁定桌、旧修订与字段并发由旅程逐一断言响应状态及恢复行为。
    if (conference && /template-impact\/(preview|apply)$/.test(message.location().url) && /\b(422|409)\b/.test(message.text())) return;
    if (custom && message.location().url.endsWith('/person-fields') && message.text().includes('409 (Conflict)')) return;
    if (message.type() === 'error' && !message.text().includes('net::ERR_FAILED')) errors.push(message.text());
  });
  const fromLogin = !conference && !custom && create;
  await page.goto(fromLogin ? '/venue' : '/seating-rules');
  await page.getByLabel('服务账户',{exact:true}).fill('editor');
  await page.getByLabel('服务密码',{exact:true}).fill('editor-local');
  const button = (text:string) => page.getByRole('button',{name:text,exact:true});
  await button('连接会场服务').click();
  if (fromLogin) {
    await button('活动模板').press('Enter');
    await expect(page.getByText(/请先选择保存模板的活动/)).toBeVisible();
    await page.screenshot({path:info.outputPath('finder-start.jpg'),animations:'disabled'});
    await pickOption(page,'模板来源活动','百人案例 · 圆桌宴会厅 (120席)');
    await page.getByLabel('查找模板').fill(name);
  } else {
    await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
    await pickOption(page,'选择排座方案',new RegExp(name));
    await button('我的规则预设').click();
    await button('我的活动模板').click();
  }
  const entry = (version:number) => page.getByRole('listitem').filter({hasText:name + ' · v' + version});
  if (conference) {
    await entry(1).getByRole('button',{name:'升级模板'}).click();
    await button('核对升级差异').click();
    await expect(page.getByRole('heading',{name:name + ' · v1 → v2'})).toBeFocused();
    await expect(page.getByText('30 个物品 · 300 席')).toBeVisible();
    await expect(page.getByText('规则变化 · 2 项')).toBeVisible();
    await page.getByText('新增 · 主持人席',{exact:false}).click();
    await expect(page.getByText('新规则 · 主持人席 · 必须满足 · 指定人员和固定席')).toBeVisible();
    await page.screenshot({path:info.outputPath('upgrade-review.jpg')});
    await button('返回修改').click();
    await expect(button('核对升级差异')).toBeFocused();
    expect((await get('/event-templates')).filter((x:{name:string}) => x.name === name)).toHaveLength(1);
    await button('核对升级差异').click();
    await button('确认升级为 v2').click();
    await expect(entry(1)).toContainText('场馆：' + name + ' v1');
    await expect(entry(2)).toContainText('规则：' + name + ' v2');
    await button('关闭').click();
    await page.getByRole('button',{name:/1. 会场搭建/}).click();
    await page.setViewportSize({width:1200,height:650});
    await button('活动模板').click();
    await page.getByLabel('查找模板').fill('不存在-' + name);
    await expect(page.getByText(/未找到匹配模板/)).toBeVisible();
    await page.getByLabel('查找模板').fill(name);
    await expect(entry(2)).toBeVisible();
    await expect(entry(1)).toHaveCount(0);
    await page.getByLabel('含历史版本').check();
    await expect(entry(1)).toBeVisible();
    await expect(entry(1)).toContainText('10 席');
    await expect(entry(2)).toContainText('300 席');
    await page.screenshot({path:info.outputPath('finder-history.jpg'),animations:'disabled'});
    const attendance = page.getByLabel('预计人数',{exact:true});
    await attendance.fill('0');
    await expect(page.getByText(/预计人数请填正整数/)).toBeVisible();
    await attendance.fill('301');
    await expect(page.getByText(/没有已知席数达到预计人数/)).toBeVisible();
    await button('清除人数').click();
    await expect(entry(1)).toBeVisible();
    await attendance.fill('280');
    await expect(entry(1)).toHaveCount(0);
    await expect(entry(2)).toContainText('余 20 席');
    await expect(button('查看本场升级影响')).toBeInViewport({ratio:1});
    await page.screenshot({path:info.outputPath('finder-capacity.jpg'),animations:'disabled'});
    await attendance.fill('300');
    await expect(entry(2)).toContainText('刚好满席');
    await page.setViewportSize({width:1280,height:720});
  }
  const opener = entry(conference ? 2 : 1).getByRole('button',{name:'预览新活动'});
  const eventsBefore = await (await request.get('/api/v2/events',{headers})).json();
  await opener.click();
  await expect(page.getByRole('heading',{name:name + (conference ? ' · v2' : ' · v1')})).toBeFocused();
  await page.getByLabel('新活动名称',{exact:true}).fill('新活动-' + id);
  if (custom) {
    await page.getByText('自定义人员字段（可选）').click();
    await page.getByLabel('自定义列名').fill('代表团，部门');
    await expect(page.getByText(/第 8 列「部门」与已有字段重名/)).toBeVisible();
    await expect(button('检查本场配置')).toBeDisabled();
    await button('修正名单 · 1 项').click();
    await expect(page.getByLabel('自定义列名')).toBeFocused();
    await page.getByLabel('自定义列名').fill('代表团，参会方式');
  }
  await page.getByLabel('本场名单',{exact:true}).fill(Array.from({length:count},(_,i) =>
    (i+1) + '\t嘉宾' + (i === 1 ? 1 : i+1) + (custom ? '\t\t\t\t\t' + (i < 21 ? '北区' : '') + '\t现场' : '')).join('\n'));
  if (custom) {
    await expect(page.getByText('第 7 列 · 代表团 · 21/22 人已填写')).toBeVisible();
    await page.getByText('第 7 列 · 代表团 · 21/22 人已填写').scrollIntoViewIfNeeded();
    await expect(page.getByText('第 7 列 · 代表团 · 21/22 人已填写')).toBeInViewport();
    await page.screenshot({path:info.outputPath('custom-import.jpg')});
    await button('待配置 4 项 · 前往划定分区').click();
    await expect(page.getByLabel('分区名',{exact:true})).toBeFocused();
    await pickOption(page,'嘉宾区限定 · 条件字段','代表团');
    await page.getByLabel('嘉宾区限定 · 条件值',{exact:true}).fill('南区');
  }
  await page.getByLabel('分区名',{exact:true}).fill('本场嘉宾区');
  await pickOption(page,'起点桌台',tables[0].name);
  await pickOption(page,'终点桌台',tables[1].name);
  await button('加入候选分区').click();
  await pickOption(page,'嘉宾区限定 · 限定分区','本场嘉宾区');
  await page.getByLabel('分区名',{exact:true}).fill('本场嘉宾区');
  await expect(page.getByText('分区名称已使用，请改名或调整已有分区。')).toBeVisible();
  await button('放弃本次范围调整').click();
  if (conference) await pickOption(page,'嘉宾区限定 · 适用人员','嘉宾1 · 1');
  await pickOption(page,'主持人席 · 指定人员','嘉宾1 · 1');
  await button('检查本场配置').click();
  if (!conference) await expect(page.getByText(/命中 21 人，但允许域内仅 20 个可用席位（缺口 1）/)).toBeVisible();
  await expect(page.getByText('固定席「主持人席」落在「嘉宾区限定」允许范围外')).toBeVisible();
  await expect(page.getByRole('region',{name:'本地预检结果'})).toBeFocused();
  await page.screenshot({path:info.outputPath('event-preview-capacity.jpg')});
  await button('调整主持人席').click();
  await expect(page.getByRole('combobox',{name:'主持人席 · 固定席'})).toBeFocused();
  await button('调整范围').click();
  await expect(page.getByText(/本地预检 ·/)).toHaveCount(0);
  await pickOption(page,'终点桌台',tables[2].name);
  await button('更新范围').click();
  await pickOption(page,'主持人席 · 固定席',tables[1].name + ' · ' + tables[1].anchors[0].code);
  await button('检查本场配置').click();
  await expect(page.getByText('本地预检 · 0 项阻断')).toBeVisible();
  if (custom) {
    await expect(page.getByText('代表团 不等于「南区」',{exact:false})).toBeVisible();
    await page.getByLabel('自定义列名').fill('地区，参会方式');
    await expect(button('创建活动并应用')).toHaveCount(0);
    await expect(button('检查本场配置')).toBeDisabled();
    await pickOption(page,'嘉宾区限定 · 条件字段','地区');
    await page.getByLabel('自定义列名').fill('代表团，参会方式');
    await pickOption(page,'嘉宾区限定 · 条件字段','代表团');
    await button('检查本场配置').click();
    await expect(page.getByText('本地预检 · 0 项阻断')).toBeVisible();
  }
  if (create) {
    const attempts: string[] = [];
    let target = '';
    await page.route('**/event-templates/create', async route => {
      attempts.push(route.request().postData()!);
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({response});
      const receipt = await response.json();
      target = '/api/v2/events/' + receipt.eventId + '/plans/' + receipt.planId;
      if (attempts.length === 1) return route.abort('failed');
      return route.fulfill({response});
    });
    await page.screenshot({path:info.outputPath('event-create-confirm.jpg')});
    await button('创建活动并应用').click();
    await button('重试原请求').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.el-select').filter({hasText:'新活动-' + id})).toBeVisible();
    await expect(page.getByText('嘉宾区限定',{exact:true}).first()).toBeVisible();
    await expect(page.getByRole('status').filter({hasText:name})).toHaveCount(0);
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toEqual(attempts[1]);
    const result = await (await request.get(target,{headers})).json();
    expect(result.people).toHaveLength(count);
    expect(result.assignments).toHaveLength(0);
    const zoneIds = result.document.entities.filter((t:{anchors:unknown[]}) => t.anchors.length)
      .slice(0,3).flatMap((t:{anchors:{seatId:string}[]}) => t.anchors.map(a => a.seatId));
    expect(result.document.features[0].name).toBe('本场嘉宾区');
    let saved = await (await request.get(target + '/rules',{headers})).json();
    expect(saved.ruleSet).toEqual(JSON.parse(attempts[0]).ruleSet);
    if (custom) {
      expect(saved.ruleSet.rules[0].selector.conditions[0].field).toBe('custom:代表团');
      await page.setViewportSize({width:1440,height:900});
      await page.locator('[data-rule-id="scope"] .rule-card-name').click();
      await expect(page.getByText(/适用人员范围（当前命中 21 人）/)).toBeVisible();
      await pickOption(page,'条件字段 1','参会方式');
      await expect(page.getByText(/适用人员范围（当前命中 22 人）/)).toBeVisible();
      await pickOption(page,'条件字段 1','代表团');
      await page.getByLabel('条件值 1',{exact:true}).fill('东区');
      await expect(page.getByText(/适用人员范围（当前命中 21 人）/)).toBeVisible();
      await expect(page.getByText(/已自动保存 r[2-9]/)).toBeVisible();
      await expect.poll(async () => {
        saved = await (await request.get(target + '/rules',{headers})).json();
        return saved.ruleSet.rules[0].selector.conditions[0].value;
      }).toBe('东区');
      await page.screenshot({path:info.outputPath('custom-editor.jpg')});
      await page.setViewportSize({width:1280,height:720});
      const review = page.getByText('核对人员 · 1 人缺值');
      await review.focus();
      await page.keyboard.press('Enter');
      await button('缺值').click();
      await expect(page.getByRole('list',{name:'人员核对结果'})).toContainText('嘉宾22 · 22 · 未命中');
      await page.getByLabel('查找核对人员').fill('22');
      await expect(page.getByText('缺少代表团')).toBeInViewport({ratio:1});
      await page.screenshot({path:info.outputPath('custom-missing.jpg')});
      await button('服务端校验').scrollIntoViewIfNeeded();
      await expect(button('服务端校验')).toBeInViewport();
      await button('服务端校验').click();
      await expect(page.getByText(/已完成服务端规则校验/)).toBeVisible();
      await page.setViewportSize({width:1440,height:900});
    }
    if (custom || conference) {
      await checkZoneLabel(page,info,'zone-rules-' + capacity,capacity,zoneIds);
      expect(await (await request.get(target,{headers})).json()).toEqual(result);
    }
    await page.screenshot({path:info.outputPath('event-created.jpg')});
    await button('试排预览').click();
    await button('确认应用').click();
    await page.getByRole('button',{name:'3. 排座与发布 ' + count + '/' + capacity}).click();
    await expect(page.getByText('初始排座（' + count + '/' + capacity + '席 · r2）',{exact:true}).first()).toBeVisible();
    await expect(page.getByText('发布前复核规则 r' + saved.ruleRevision)).toBeVisible();
    await button('发布不可变排座版本').click();
    if (await button('确认仍然发布').isVisible()) await button('确认仍然发布').click();
    await button('查看规则依据').click();
    await expect(page.getByText('发布规则 r' + saved.ruleRevision + ' · 2 条',{exact:true})).toBeVisible();
    await expect(page.getByText('发布时校验通过',{exact:true})).toBeVisible();
    const published = await (await request.get(target.split('/plans/')[0] + '/releases/active',{headers})).json();
    expect(published.assignments).toHaveLength(count);
    if (custom) {
      expect(published.people).toEqual(result.people);
      await expect(page.getByText('代表团 不等于「东区」')).toBeVisible();
      await page.screenshot({path:info.outputPath('custom-release.jpg')});
    }
    const host = result.people.find((person:{externalId:string}) => person.externalId === '1');
    const seat = result.document.entities.filter((table:{anchors:unknown[]}) => table.anchors.length)[1].anchors[0];
    expect(published.assignments).toContainEqual(expect.objectContaining({personId:host.personId, seatId:seat.seatId}));
    expect(new Set(published.assignments.map((a:{seatId:string}) => a.seatId)).size).toBe(count);
    expect(new Set(published.assignments.map((a:{personId:string}) => a.personId)).size).toBe(count);
    expect(published.ruleBasis.ruleSet).toEqual(saved.ruleSet);
    if (custom || conference) {
      const before = await (await request.get(target,{headers})).json();
      await checkZoneLabel(page,info,'zone-release-' + capacity,capacity,zoneIds);
      expect(await (await request.get(target,{headers})).json()).toEqual(before);
    }
    await page.screenshot({path:info.outputPath('event-rule-release.jpg')});
    if (custom) await checkFieldChange(page,info,target,headers);
    // 来源预设和组合都追加新版，再按原发布身份读取，核对旧名单、座次、规则及修订。
    await post(planPath + '/rule-presets',{name,baseVersion:conference ? 2 : 1,ruleSet:{schemaVersion:1,rules:[]}});
    await post('/event-templates',{name,baseVersion:conference ? 2 : 1,presetName:name,presetVersion:conference ? 3 : 2,roomId:room.templateId,roomVersion:1});
    if (conference) {
      await post('/event-templates',{name,baseVersion:3,presetName:name,presetVersion:2,roomId:room.templateId,roomVersion:2});
      await button('活动模板').click();
      await expect(page.getByText(/此来源暂无个人活动模板/)).toBeVisible();
      await page.getByLabel('预计人数',{exact:true}).fill('300');
      await pickOption(page,'模板来源活动','百人案例 · 圆桌宴会厅 (120席)');
      await page.getByLabel('查找模板').fill(name);
      await expect(entry(4)).toContainText('刚好满席');
      await page.getByLabel('含历史版本').check();
      await expect(entry(2)).toContainText('刚好满席');
      await expect(entry(3)).toHaveCount(0);
      await expect(page.getByText(/符合人数 2 个版本 · 席数不足 2 个/)).toBeVisible();
      await page.screenshot({path:info.outputPath('finder-source.jpg'),animations:'disabled'});
      await button('查看本场升级影响').click();
      await expect(page.getByRole('region',{name:'本场升级影响'})).toContainText('固定来源 v2');
      await button('返回模板库').click();
      await expect(button('查看本场升级影响')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(button('活动模板')).toBeFocused();
      await checkImpact(page,info,target,headers,seat.seatId);
      const copy = await post(draft + '/template-versions',{name:name+'副本',baseRevision:5,kind:'ROOM',entityId:null,
        templateId:null,expectedLatestVersion:null});
      await post('/event-templates',{name,baseVersion:4,presetName:name,presetVersion:2,roomId:copy.templateId,roomVersion:1});
      const migrated = await checkRelocation(page,info,target,headers);
      await post('/event-templates',{name,baseVersion:5,presetName:name,presetVersion:2,roomId:copy.templateId,roomVersion:1});
      await button('直接打开我的活动模板').click();
      await button('查看本场升级影响').click();
      const impact = page.getByRole('region',{name:'本场升级影响'});
      await expect(impact).toContainText('固定来源 v5');
      await expect(impact).toContainText('v6 · 300 席');
      const report = await (await request.get(migrated + '/template-impact',{headers})).json();
      expect(Object.keys(report.keys.entities)).toHaveLength(1);
      expect(Object.keys(report.keys.seats)).toHaveLength(10);
      await page.screenshot({path:info.outputPath('migration-lineage.jpg'),animations:'disabled'});
      await button('编排迁移候选').click();
      await button('会场全部跟随新版').click();
      await button('检查候选会场').click();
      const panel = page.getByRole('region',{name:/迁移候选 ·/});
      await expect(panel.getByRole('alert')).toContainText('桌心重合');
      await button('全部保留本场').click();
      await button('检查候选会场').click();
      await expect(panel).toContainText('保持原席 300 人');
      await button('退出候选').click();
      await button('返回模板库').click();
      await page.keyboard.press('Escape');
      await page.getByRole('button',{name:/3. 排座与发布/}).click();
      const context = page.locator('.release-context');
      await expect(context).toContainText('查座使用 v1 · 初始排座 r2');
      await expect(context).toContainText('编辑 r1 · 分区会议 · 复核方案');
      const switchPlan = button('核对并切换发布方案');
      await switchPlan.click();
      const review = page.getByRole('group',{name:'确认切换查座方案'});
      await expect(review).toBeFocused();
      await expect(review).toContainText('300 人座次');
      await page.screenshot({path:info.outputPath('release-context.jpg'),animations:'disabled'});
      await page.keyboard.press('Escape');
      await expect(switchPlan).toBeFocused();
      const releasesPath = target.split('/plans/')[0] + '/releases';
      expect((await (await request.get(releasesPath,{headers})).json()).activeReleaseId).toBe(published.summary.releaseId);
      await switchPlan.click();
      await page.getByPlaceholder(/发布版本名称/).fill('分区会议终版');
      await expect(review).toHaveCount(0);
      await switchPlan.click();
      await button('确认切换并发布').click();
      await expect(context).toContainText('查座使用 v2 · 分区会议 · 复核方案');
      await expect(page.getByText(/历史 v1 · 初始排座/)).toBeVisible();
      const active = await (await request.get(releasesPath + '/active',{headers})).json();
      expect(active.summary).toMatchObject({name:'分区会议终版',planId:migrated.split('/').pop(),versionNumber:2});
      const nextPlan = await (await request.get(migrated,{headers})).json();
      expect(active.assignments).toHaveLength(300);
      expect(active.assignments).toEqual(expect.arrayContaining(nextPlan.assignments));
    }
    const history = target.split('/plans/')[0] + '/releases/' + published.summary.releaseId;
    expect(await (await request.get(history,{headers})).json()).toEqual(published);
  } else {
    await button('取消预览').click();
    await expect(opener).toBeFocused();
    expect(await (await request.get('/api/v2/events',{headers})).json()).toEqual(eventsBefore);
  }
  expect(await get(planPath)).toEqual(plan);
  expect(errors).toEqual([]);
});
}
