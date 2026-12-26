import { expect, test } from '@playwright/test';
import type { PlanState } from '../src/seating/seating-types';
import { pickOption } from './helpers';

test.skip(process.env.SEATING_RULE_LIVE_E2E !== '1', '仅在隔离 MySQL 百人合成活动上运行');

/** 每次使用独立方案，保留底稿及已发布的 108 位人员，允许原样重跑。 */
for (const width of [1440, 1280]) {
  test(`规则候选核对与原子采纳 ${width}`, async ({ page, request }, info) => {
    const event = '/api/v2/events/showcase-100';
    const id = crypto.randomUUID();
    const name = '规则采纳验收-' + id;
    const authorization = 'Basic ' + Buffer.from('editor:editor-local').toString('base64');
    const created = await request.post(event + '/plans?carryOverAssignments=true', {
      headers: {authorization, 'Idempotency-Key': id},
      data: {commandId: id, planId: id, draftId: 'draft-case-100', name},
    });
    expect(created.status()).toBe(201);
    const original = (await created.json()).state;
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({width, height: width === 1440 ? 900 : 720});
    await page.goto('/seating-rules');
    await page.getByLabel('服务账户', {exact: true}).fill('editor');
    await page.getByLabel('服务密码', {exact: true}).fill('editor-local');
    await page.getByRole('button', {name: '连接会场服务'}).click();
    await pickOption(page, '当前活动', '百人案例 · 圆桌宴会厅 (120席)');
    await pickOption(page, '选择排座方案', new RegExp(name));
    const button = (title: string) => page.getByRole('button', {name:title, exact:true});
    await page.getByRole('button', {name:/3\. 排座与发布/}).click();
    await button('前往规则试排').click();
    await page.getByRole('textbox', {name:'规则名称'}).fill('已核对的前排规则');
    await expect(page.getByText(/已自动保存 r[1-9]/)).toBeVisible();
    await button('试排预览').click();
    const preview = page.getByRole('region', {name:'规则试排差异预览'});
    await expect(preview).toContainText('新排 8 人');
    await expect(preview).toContainText('仍未排 4 人');
    const summary = preview.getByRole('button',{name:/核对全部变更/});
    const breakdown = page.getByRole('region',{name:'人席变更与试排原因'});
    const canvas = page.locator('.rules-canvas-stage .canvas-host-wrap');
    const before = await canvas.boundingBox();
    await page.screenshot({path:info.outputPath('summary.jpg'),animations:'disabled'});
    await summary.press('Enter');
    await expect(breakdown).toBeVisible();
    await expect(breakdown).toContainText('新增 8 · 换座 0 · 退回未排 0');
    await expect(page.getByRole('region',{name:'仍未排'}).locator('p')).toHaveCount(4);
    await expect(breakdown.getByRole('region',{name:'未满足的偏好'}).locator('p')).toHaveCount(2);
    expect(await canvas.boundingBox()).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(summary).toBeFocused();
    await expect(breakdown).not.toBeVisible();
    await page.getByText('清空未锁定重排', {exact:true}).click();
    await expect(preview).toHaveCount(0);
    await button('试排预览').click();
    await expect(preview).toContainText('重排 112 人');
    await button('取消预览').click();
    await expect(button('试排预览')).toBeFocused();
    await page.getByText('清空未锁定重排', {exact:true}).click();
    await button('试排预览').click();
    await summary.click();
    await expect(breakdown).toBeVisible();
    const changes = await breakdown.locator('li').allTextContents();
    expect(changes).toHaveLength(8);
    await page.screenshot({path:info.outputPath('review.jpg')});
    await page.keyboard.press('Escape');
    const commands = event + '/plans/' + id + '/commands';
    await page.route('**' + commands, route => route.fulfill({status:422,
      json:{code:'INVALID_JSON', message:'旧服务不支持候选命令'}}), {times:1});
    await button('确认应用').click();
    await expect(page.getByRole('alert')).toContainText('旧服务');
    await expect(preview).toBeVisible();
    const result = page.waitForResponse(response => response.url().endsWith(commands) && response.status() === 200);
    await button('确认应用').click();
    const response = await result;
    const payload = response.request().postDataJSON();
    const {state} = await response.json();
    expect(payload.assignments).toHaveLength(8);
    for (const pair of payload.assignments) {
      expect(state.assignments).toContainEqual({...pair, locked:false});
      const person = state.people.find((p: {personId:string}) => p.personId === pair.personId);
      const entity = state.document.entities.find((e:{name?:string; anchors:{seatId:string}[]}) =>
        e.anchors.some(s => s.seatId === pair.seatId));
      const seat = entity.anchors.find((s:{seatId:string}) => s.seatId === pair.seatId);
      const seatLabel = entity.name ? `${entity.name} · ${seat.code}` : seat.code;
      expect(changes).toContain(`${person.name}：未排 → ${seatLabel}`);
    }
    await expect(preview).toHaveCount(0);
    await page.screenshot({path:info.outputPath('applied.jpg')});
    await page.getByRole('button', {name:/3\. 排座与发布/}).click();
    const read = async () => (await request.get(event + '/plans/' + id,{headers:{authorization}})).json();
    await button('撤销').click();
    await expect.poll(async () => (await read()).assignments).toEqual(original.assignments);
    await button('重做').click();
    await expect.poll(async () => (await read()).assignments).toEqual(state.assignments);
    expect((await read()).planRevision).toBe(original.planRevision + 3);
    expect(errors).toEqual([]);
  });
}

test('限定范围容量与服务诊断一致，按桌扩容后重新校验并试排', async ({page,request},info) => {
  const plans = '/api/v2/events/showcase-100/plans';
  const id = crypto.randomUUID(), name = '容量复核-' + id.slice(0,8);
  const authorization = 'Basic ' + Buffer.from('editor:editor-local').toString('base64');
  const create = await request.post(plans + '?carryOverAssignments=false',{
    headers:{authorization,'Idempotency-Key':id},data:{commandId:id,planId:id,draftId:'draft-case-100',name},
  });
  expect(create.status()).toBe(201);
  const plan = (await create.json()).state;
  const table = plan.document.entities.find((e:{name:string}) => e.name === '03号圆桌');
  const rule = {id:'domain',name:'嘉宾优先区',type:'RESTRICT_DOMAIN',strength:'HARD',enabled:true,priorityTier:1,weight:100,
    selector:{kind:'DEPARTMENT',department:'特邀嘉宾'},params:{allowedZoneIds:[],allowedEntityIds:[table.entityId]}};
  const key = crypto.randomUUID();
  const path = plans + '/' + id;
  const save = await request.put(path + '/rules',{headers:{authorization,'Idempotency-Key':key},
    data:{commandId:key,baseRevision:0,ruleSet:{schemaVersion:1,rules:[rule]}}});
  expect(save.ok()).toBe(true);
  const read = async (suffix='') => (await request.get(path+suffix,{headers:{authorization}})).json();
  const btn = (name:string) => page.getByRole('button',{name,exact:true});
  await page.setViewportSize({width:1280,height:720});
  await page.goto('/seating-rules');
  await page.getByLabel('服务账户',{exact:true}).fill('editor');
  await page.getByLabel('服务密码',{exact:true}).fill('editor-local');
  await btn('连接会场服务').click();
  await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
  await pickOption(page,'选择排座方案',new RegExp(name));
  const panel = page.getByRole('region',{name:'限定范围容量'});
  await expect(panel).toContainText('缺 8 席');
  await btn('服务端校验').click();
  await expect(page.getByText(/限定域命中 18 人，只有 10 个可用席位/)).toBeVisible();
  await btn('核对范围').press('Enter');
  await expect(panel.locator('summary')).toBeFocused();
  await expect(panel.getByRole('button',{name:/加入桌台 03号圆桌/})).toHaveCount(0);
  expect((await read('/rules')).ruleRevision).toBe(1);
  const add = panel.getByRole('button',{name:/加入桌台/}).first();
  await add.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('capacity-before.jpg'),animations:'disabled'});
  await add.press('Enter');
  await expect(panel).toContainText('容量够用');
  await expect(panel.locator('header')).toBeFocused();
  await expect(panel.locator('details')).not.toHaveAttribute('open','');
  await expect.poll(async () => (await read('/rules')).ruleRevision).toBe(2);
  await btn('服务端校验').click();
  await expect(page.getByText(/已完成服务端规则校验，共发现 0 项/)).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('capacity-fixed.jpg'),animations:'disabled'});
  const updated = (await read('/rules')).ruleSet.rules[0];
  expect(updated.strength).toBe('HARD');
  expect(updated.params.allowedEntityIds).toHaveLength(2);
  await btn('试排预览').click();
  await expect(btn('确认应用')).toBeEnabled();
  await page.screenshot({path:info.outputPath('capacity-after.jpg'),animations:'disabled'});
  await btn('取消预览').click();
  expect((await read()).assignments).toEqual(plan.assignments);
  await btn('试排预览').click();
  const response = page.waitForResponse(res => res.url().endsWith(path + '/commands') && res.ok());
  await btn('确认应用').click();
  await response;
  const result:PlanState = await read();
  const allowed = new Set(result.document.entities.filter(entity => updated.params.allowedEntityIds.includes(entity.entityId))
    .flatMap(entity => entity.anchors.map(seat => seat.seatId)));
  const guests = result.people.filter(person => person.department === '特邀嘉宾');
  expect(guests).toHaveLength(18);
  for (const guest of guests) {
    const assigned = result.assignments.find(pair => pair.personId === guest.personId);
    expect(assigned && allowed.has(assigned.seatId)).toBe(true);
  }
  await btn('退出').click();
  await page.getByLabel('服务账户',{exact:true}).fill('viewer');
  await page.getByLabel('服务密码',{exact:true}).fill('viewer-local');
  await btn('连接会场服务').click();
  await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
  await pickOption(page,'选择排座方案',new RegExp(name));
  await expect(panel).toContainText('命中 18 人 · 可用 20 席');
  await panel.locator('summary').click();
  await expect(panel.locator('.option').first()).toBeVisible();
  await expect(panel.getByRole('button',{name:/加入桌台/})).toHaveCount(0);
});

test('两条硬限定各自有余席时仍提示共同缺口并支持逐桌修复',async ({page,request},info) => {
  const plans = '/api/v2/events/showcase-100/plans';
  const id = crypto.randomUUID(), name = '共同范围-' + id.slice(0,8);
  const authorization = 'Basic ' + Buffer.from('editor:editor-local').toString('base64');
  const create = await request.post(plans + '?carryOverAssignments=false',{
    headers:{authorization,'Idempotency-Key':id},data:{commandId:id,planId:id,draftId:'draft-case-100',name},
  });
  expect(create.status()).toBe(201);
  const plan:PlanState = (await create.json()).state;
  const tables = plan.document.entities.filter(entity => entity.anchors.length);
  const rules = ['嘉宾接待区','发言席范围'].map((name,index) => ({
    id:'area-'+index,name,type:'RESTRICT_DOMAIN',strength:'HARD',enabled:true,priorityTier:1,weight:100,
    selector:{kind:'DEPARTMENT',department:'特邀嘉宾'},
    params:{allowedZoneIds:[],allowedEntityIds:tables.slice(2+index*2,4+index*2).map(entity => entity.entityId)},
  }));
  const key = crypto.randomUUID();
  const path = plans + '/' + id;
  const save = await request.put(path + '/rules',{headers:{authorization,'Idempotency-Key':key},
    data:{commandId:key,baseRevision:0,ruleSet:{schemaVersion:1,rules}}});
  expect(save.ok()).toBe(true);
  const read = async (suffix='') => (await request.get(path+suffix,{headers:{authorization}})).json();
  const btn = (name:string) => page.getByRole('button',{name,exact:true});
  await page.setViewportSize({width:1280,height:720});
  await page.goto('/seating-rules');
  await page.getByLabel('服务账户',{exact:true}).fill('editor');
  await page.getByLabel('服务密码',{exact:true}).fill('editor-local');
  await btn('连接会场服务').click();
  await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
  await pickOption(page,'选择排座方案',new RegExp(name));
  const panel = page.getByRole('region',{name:'限定范围容量'});
  const trigger = btn('范围冲突 1 组');
  await expect(trigger).toBeVisible();
  await expect(panel).toContainText('仅本条够用');
  await expect(panel).toContainText('至少缺 18 席');
  await btn('服务端校验').click();
  await expect(page.getByText(/共发现 0 项提示.*本地检查发现 1 组/)).toBeVisible();
  await btn('试排预览').click();
  await expect(page.getByText('范围冲突 1 组未解决')).toBeVisible();
  await btn('取消预览').click();
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog',{name:'硬规则范围冲突'});
  await expect(dialog).toContainText('18 人 · 没有共同席位');
  await dialog.locator('summary').click();
  await expect(dialog.locator('li')).toHaveCount(18);
  await page.screenshot({path:info.outputPath('disjoint.jpg'),animations:'disabled'});
  await btn('核对规则 发言席范围').press('Enter');
  await expect(panel.locator('summary')).toBeFocused();
  expect((await read('/rules')).ruleRevision).toBe(1);
  await btn('加入桌台 03号圆桌').click();
  await expect(panel).toContainText('至少缺 8 席');
  await trigger.click();
  await expect(dialog).toContainText('共同可用 10 席');
  await expect(dialog).toContainText('缺 8 席');
  await page.screenshot({path:info.outputPath('partial.jpg'),animations:'disabled'});
  await btn('返回工作台').click();
  await expect(dialog).toHaveCount(0);
  await btn('加入桌台 04号圆桌').click();
  await expect(trigger).toHaveCount(0);
  await expect.poll(async () => (await read('/rules')).ruleSet.rules[1].params.allowedEntityIds.length).toBe(4);
  expect((await read()).assignments).toEqual(plan.assignments);
  await btn('试排预览').click();
  await btn('确认应用').click();
  await expect.poll(async () => (await read()).assignments.length).toBeGreaterThan(0);
  const result:PlanState = await read();
  const common = new Set(tables.slice(2,4).flatMap(t => t.anchors.map(s => s.seatId)));
  for (const guest of result.people.filter(p => p.department === '特邀嘉宾')) {
    const seat = result.assignments.find(a => a.personId === guest.personId);
    expect(seat && common.has(seat.seatId)).toBe(true);
  }
});

/**
 * 4A：两组人员争用 A 桌。A 桌仅余 2 席、B 桌仅余 1 席；甲组（产品设计·特邀嘉宾，2 人）与
 * 乙组（特邀嘉宾部门·特邀嘉宾，1 人）分别由不同硬规则限定在 A。其余人员无限定，
 * 仅作为背景，所以只对三位目标人员的席位和原因做断言。
 */
for (const viewport of [{width:1440,height:900},{width:1280,height:720},{width:1200,height:650}]) {
  test(`未排人员逐项纠错：争用原因、只读核对、改范围后候选失效并重试 ${viewport.width}`, async ({page,request},info) => {
    const root = '/api/v2/events/showcase-100/plans';
    const id = crypto.randomUUID(), name = '争用纠错-' + id.slice(0,8);
    const authorization = 'Basic ' + Buffer.from('editor:editor-local').toString('base64');
    const create = await request.post(root + '?carryOverAssignments=false',{
      headers:{authorization,'Idempotency-Key':id},data:{commandId:id,planId:id,draftId:'draft-case-100',name}});
    expect(create.status()).toBe(201);
    let plan:PlanState = (await create.json()).state;
    const path = root + '/' + id;
    const table = (title:string) => plan.document.entities.find(entity => entity.name === title)!;
    const [tableA,tableB] = [table('03号圆桌'),table('04号圆桌')];
    // A 仅留前 2 席，B 仅留前 1 席；停用经过服务端命令，保持修订链完整。
    const leave = new Map([[tableA.entityId,2],[tableB.entityId,1]]);
    for (const entity of [tableA,tableB]) {
      for (const anchor of entity.anchors.slice(leave.get(entity.entityId)!)) {
        const commandId = crypto.randomUUID();
        const response = await request.post(path + '/commands',{headers:{authorization,'Idempotency-Key':commandId},
          data:{type:'SetSeatDisabled',commandId,baseRevision:plan.planRevision,seatId:anchor.seatId,disabled:true}});
        expect(response.ok(),await response.text()).toBe(true);
        plan = (await response.json()).state;
      }
    }
    const group = (department:string) => plan.people.filter(person => person.department === department && person.title === '特邀嘉宾');
    const jia = group('产品设计'), yi = group('特邀嘉宾');
    expect([jia.length,yi.length]).toEqual([2,1]);
    const rule = (ruleId:string,title:string,department:string,tableIds:string[]) => ({id:ruleId,name:title,type:'RESTRICT_DOMAIN',
      strength:'HARD',enabled:true,priorityTier:1,weight:100,
      selector:{kind:'MATCH',matchMode:'ALL',conditions:[{field:'department',op:'EQUALS',value:department},
        {field:'title',op:'EQUALS',value:'特邀嘉宾'}]},params:{allowedZoneIds:[],allowedEntityIds:tableIds}});
    const key = crypto.randomUUID();
    const saved = await request.put(path + '/rules',{headers:{authorization,'Idempotency-Key':key},data:{commandId:key,baseRevision:0,
      ruleSet:{schemaVersion:1,rules:[rule('jia','甲组限 A 桌','产品设计',[tableA.entityId]),
        rule('yi','乙组限 A 桌','特邀嘉宾',[tableA.entityId])]}}});
    expect(saved.ok(),await saved.text()).toBe(true);
    const read = async (suffix='') => (await request.get(path + suffix,{headers:{authorization}})).json();
    const before:PlanState = await read();
    const errors:string[] = [];
    page.on('pageerror',error => errors.push(error.message));
    page.on('console',message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.setViewportSize(viewport);
    await page.goto('/seating-rules');
    await page.getByLabel('服务账户',{exact:true}).fill('editor');
    await page.getByLabel('服务密码',{exact:true}).fill('editor-local');
    await page.getByRole('button',{name:'连接会场服务'}).click();
    await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
    await pickOption(page,'选择排座方案',new RegExp(name));
    const btn = (title:string) => page.getByRole('button',{name:title,exact:true});
    await expect(page.getByText(/已自动保存|已同步|r1/).first()).toBeVisible();
    await btn('试排预览').click();
    const preview = page.getByRole('region',{name:'规则试排差异预览'});
    await expect(preview).toBeVisible();
    await preview.getByRole('button',{name:/核对全部变更/}).press('Enter');
    const unseated = page.getByRole('region',{name:'仍未排'});
    // 乙组唯一成员应被归为席位争用，且给出两条规则与 A 桌入口；背景人员的容量原因不与之混淆。
    await unseated.getByRole('button',{name:/^席位争用/}).click();
    const row = unseated.locator('[data-person-id="' + yi[0].personId + '"]');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('席位争用');
    await expect(row).toContainText('当前座次：未排');
    await expect(row.getByRole('button',{name:'核对规则「甲组限 A 桌」'})).toBeVisible();
    await expect(row.getByRole('button',{name:'核对规则「乙组限 A 桌」'})).toBeVisible();
    await expect(row.getByRole('button',{name:'查看桌席「03号圆桌」'})).toBeVisible();
    for (const person of jia) await expect(unseated.locator('[data-person-id="' + person.personId + '"]')).toHaveCount(0);
    // 搜索按编号命中同一人，且不会改变筛选状态之外的内容。
    await unseated.getByRole('textbox',{name:'按姓名或编号搜索未排人员'}).fill(yi[0].externalId);
    await expect(unseated.locator('p.issue')).toHaveCount(1);
    await page.screenshot({path:info.outputPath('contention.jpg'),animations:'disabled'});
    // 只读核对：查看桌席与核对规则均不改变座次、规则修订，候选仍可见。
    await row.getByRole('button',{name:'查看桌席「03号圆桌」'}).click();
    await expect(preview).toBeVisible();
    await preview.getByRole('button',{name:/核对全部变更/}).press('Enter');
    await row.getByRole('button',{name:'核对规则「乙组限 A 桌」'}).click();
    await expect(page.locator('.rule-card.active .rule-card-name')).toBeFocused();
    await expect(preview).toBeVisible();
    const afterLocate:PlanState = await read();
    expect(afterLocate.assignments).toEqual(before.assignments);
    expect(afterLocate.planRevision).toBe(before.planRevision);
    expect((await read('/rules')).ruleRevision).toBe(1);
    // 明确扩大乙组范围后，旧候选立即失效，不能再确认。
    await page.locator('label',{hasText:'允许桌台'}).locator('.el-select__wrapper').click();
    await page.locator('.el-select__popper[aria-hidden="false"]').getByRole('option',{name:/04号圆桌/}).click();
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    await expect(page.getByText('输入已变化，请重新试排。')).toBeVisible();
    await btn('试排预览').click();
    await expect(preview).toBeVisible();
    await preview.getByRole('button',{name:/核对全部变更/}).press('Enter');
    await expect(unseated.locator('[data-person-id="' + yi[0].personId + '"]')).toHaveCount(0);
    await expect(unseated).toContainText('对照上次试排：已解决 1 人');
    await expect(unseated).toContainText(yi[0].name);
    await page.screenshot({path:info.outputPath('retry.jpg'),animations:'disabled'});
    await page.keyboard.press('Escape');
    const commands = path + '/commands';
    const result = page.waitForResponse(response => response.url().endsWith(commands) && response.status() === 200);
    await btn('确认应用').click();
    const response = await result;
    const payload = response.request().postDataJSON();
    const seatOf = (personId:string) => payload.assignments.find((pair:{personId:string}) => pair.personId === personId)?.seatId;
    const aSeats = new Set(tableA.anchors.slice(0,2).map(anchor => anchor.seatId));
    // 确认请求逐项等于最后一次候选：甲组仍在 A 桌，乙组被安排到 B 桌的唯一空席。
    for (const person of jia) expect(aSeats.has(seatOf(person.personId))).toBe(true);
    expect(seatOf(yi[0].personId)).toBe(tableB.anchors[0].seatId);
    const {state} = await response.json();
    for (const pair of payload.assignments) expect(state.assignments).toContainEqual({...pair,locked:false});
    expect(errors).toEqual([]);
  });
}

test('4B 规则条件组件、四段语义摘要、不支持提示与保存试排闭环', async ({page,request},info) => {
  const plans = '/api/v2/events/showcase-100/plans';
  const id = crypto.randomUUID(), name = '规则配置4B-' + id.slice(0,8);
  const authorization = 'Basic ' + Buffer.from('editor:editor-local').toString('base64');
  const create = await request.post(plans + '?carryOverAssignments=false',{
    headers:{authorization,'Idempotency-Key':id},data:{commandId:id,planId:id,draftId:'draft-case-100',name},
  });
  expect(create.status()).toBe(201);
  const path = plans + '/' + id;
  const read = async (suffix='') => (await request.get(path + suffix,{headers:{authorization}})).json();
  const errors:string[] = [];
  page.on('pageerror',error => errors.push(error.message));
  page.on('console',message => { if (message.type() === 'error') errors.push(message.text()); });

  await page.setViewportSize({width:1280,height:720});
  await page.goto('/seating-rules');
  await page.getByLabel('服务账户',{exact:true}).fill('editor');
  await page.getByLabel('服务密码',{exact:true}).fill('editor-local');
  await page.getByRole('button',{name:'连接会场服务'}).click();
  await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
  await pickOption(page,'选择排座方案',new RegExp(name));

  // 清空建议规则或直接添加同组聚拢规则，检查四段语义摘要与能力支持提示
  await page.getByRole('button',{name:/添加同组聚拢/}).click();
  const summaryBox = page.getByRole('region',{name:'规则语义摘要'});
  await expect(summaryBox).toContainText('哪些人：');
  await expect(summaryBox).toContainText('坐哪里：');
  await expect(summaryBox).toContainText('必须还是尽量：');
  await expect(summaryBox).toContainText('未满足怎么办：');
  await expect(page.getByText('偏好权重（同顺位内按权重合计比较）')).toBeVisible();

  // 切换为必须满足但未勾选严格同桌时，显式提示能力边界
  await page.locator('label',{hasText:'约束强度'}).locator('.el-select__wrapper').click();
  await page.locator('.el-select__popper[aria-hidden="false"]').getByRole('option',{name:'必须满足（红线）'}).click();
  await expect(summaryBox.getByRole('note')).toContainText('严格同桌');
  await expect(page.getByText('偏好权重（同顺位内按权重合计比较）')).toHaveCount(0);

  // 勾选严格同桌并限定部门，能力提示消失
  await page.getByText('严格同桌（同一部门分散到多桌即阻断）').click();
  await expect(summaryBox.getByRole('note')).toHaveCount(0);
  await expect(summaryBox).toContainText('同一部门必须安排在同一桌台');

  // 添加分区/桌台限定规则，验证独立人员条件表单（MATCH 任意条件 + 添加条件 + 核对人员）
  await page.getByRole('button',{name:/添加分区\/桌台限定/}).click();
  await pickOption(page,'适用人员范围','按字段组合筛选');
  await pickOption(page,'条件关系','满足任意一条');
  await page.getByRole('button',{name:'+ 添加条件'}).click();
  await expect(page.getByText(/适用人员范围（当前命中 \d+ 人）/)).toBeVisible();
  await page.getByText('核对人员').click();
  const domainSummary = page.getByRole('region',{name:'规则语义摘要'});
  await expect(domainSummary).toContainText('或');
  await domainSummary.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('rule-summary-1280.jpg'),animations:'disabled'});

  // 等待自动保存或显式保存后，服务端校验与试排均正常
  await expect.poll(async () => (await read('/rules')).ruleSet.rules.length,{timeout:10000}).toBeGreaterThanOrEqual(2);
  await page.getByRole('button',{name:'服务端校验',exact:true}).click();
  await expect(page.getByText(/已完成服务端规则校验/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('服务端独立求解：返回已复核候选解并可经差异审阅确认应用', async ({page,request}) => {
  const root = '/api/v2/events/showcase-100/plans';
  const id = crypto.randomUUID(), name = '独立求解-' + id.slice(0,8);
  const authorization = 'Basic ' + Buffer.from('editor:editor-local').toString('base64');
  const create = await request.post(root + '?carryOverAssignments=false',{
    headers:{authorization,'Idempotency-Key':id},
    data:{commandId:id,planId:id,draftId:'draft-case-100',name},
  });
  expect(create.status()).toBe(201);
  const path = root + '/' + id;
  const ruleKey = crypto.randomUUID();
  const save = await request.put(path + '/rules',{
    headers:{authorization,'Idempotency-Key':ruleKey},
    data:{
      commandId:ruleKey,
      baseRevision:0,
      ruleSet:{
        schemaVersion:1,
        rules:[{
          id:'vip-front',name:'VIP 前排',type:'VIP_FRONT_TABLES',strength:'HARD',enabled:true,priorityTier:1,weight:100,
          params:{frontTableCount:2},
        }],
      },
    },
  });
  expect(save.ok()).toBe(true);
  const read = async () => (await request.get(path,{headers:{authorization}})).json() as Promise<PlanState>;
  const errors:string[] = [];
  page.on('pageerror', err => errors.push(String(err)));
  const btn = (label:string) => page.getByRole('button',{name:label,exact:true});
  await page.setViewportSize({width:1280,height:720});
  await page.goto('/seating-rules');
  await page.getByLabel('服务账户',{exact:true}).fill('editor');
  await page.getByLabel('服务密码',{exact:true}).fill('editor-local');
  await btn('连接会场服务').click();
  await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
  await pickOption(page,'选择排座方案',new RegExp(name));

  await btn('服务端独立求解').click();
  const review = page.getByRole('region',{name:'规则试排差异预览'});
  await expect(review).toContainText(/独立求解 (FEASIBLE|PARTIAL)/);
  await expect(review).toContainText('已复核');
  expect((await read()).assignments).toHaveLength(0);

  await btn('确认应用').click();
  await expect.poll(async () => (await read()).assignments.length).toBeGreaterThan(0);
  expect((await read()).planRevision).toBe(2);
  expect(errors).toEqual([]);
});
