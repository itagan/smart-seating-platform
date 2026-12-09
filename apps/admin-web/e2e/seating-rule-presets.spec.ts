import { expect, test } from '@playwright/test';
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
