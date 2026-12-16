import { expect, test } from '@playwright/test';
import type { PlanState } from '../src/seating/seating-types';
import { pickOption } from './helpers';

test.skip(process.env.SEATING_RULE_LIVE_E2E !== '1','仅在隔离 MySQL 合成活动上运行');
test.use({viewport:{width:1280,height:720}});

test.beforeEach(async ({page}) => {
  await page.goto('/venue');
  await page.getByLabel('服务账户',{exact:true}).fill('editor');
  await page.getByLabel('服务密码',{exact:true}).fill('editor-local');
  await page.getByRole('button',{name:'连接会场服务'}).click();
  await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
});

test('运营入口、布局选择、模板直达与清空取消',async ({page},info) => {
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  await page.getByRole('button',{name:/百人圆桌宴会厅 修订/}).click();
  const meeting = button('标准会议布局');
  await expect(meeting).toBeEnabled();
  for (const control of [meeting,button('规则编排 →')]) {
    expect(await control.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.screenshot({animations:'disabled',path:info.outputPath('venue.jpg')});
  await meeting.click();
  await expect(page.getByRole('dialog').getByText('自动选择可用区域',{exact:true}).filter({visible:true})).toBeVisible();
  await page.screenshot({animations:'disabled',path:info.outputPath('meeting.jpg')});
  await page.keyboard.press('Escape');
  await button('规则编排 →').click();
  await pickOption(page,'选择排座方案',/百人圆桌宴会厅 · 初始排座/);
  await expect(page.getByText('本地建议未保存')).toBeVisible();
  const cards = page.locator('.rule-card');
  await expect(cards).toHaveCount(2);
  for (const [width,height] of [[1200,650],[1280,720],[1440,900]]) {
    await page.setViewportSize({width,height});
    await expect(cards.last()).toBeInViewport({ratio:1});
    await expect(page.locator('.template-card')).toHaveCount(6);
    await expect(page.locator('.template-card').last()).toBeInViewport({ratio:1});
    await page.screenshot({animations:'disabled',path:info.outputPath('rules-' + width + '.jpg')});
  }
  await page.setViewportSize({width:1280,height:720});
  const canvas = page.locator('.canvas-host-wrap');
  const bounds = await canvas.boundingBox();
  await button('展开说明').press('Enter');
  await expect(page.locator('.template-card small').first()).toBeVisible();
  await button('收起说明').press('Space');
  expect(await canvas.boundingBox()).toEqual(bounds);
  await cards.last().locator('.rule-card-name').press('Space');
  await expect(cards.last().locator('.rule-card-name')).toHaveAttribute('aria-pressed','true');
  await cards.first().locator('.rule-card-name').press('Enter');
  await page.screenshot({animations:'disabled',path:info.outputPath('rules.jpg')});
  await button('直接打开我的活动模板').click();
  await expect(page.getByRole('dialog',{name:'我的活动模板'})).toBeVisible();
  await button('关闭').click();
  await button('服务端校验').click();
  await expect(page.getByText('服务端 · 未发现冲突')).toBeVisible();
  await button('试排预览').click();
  const changes = page.getByRole('region',{name:'规则试排差异预览'});
  await expect(changes).toContainText('新排 8 人');
  await button('清空').click();
  await expect(page.getByRole('dialog')).toContainText('全部 2 条规则');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(changes).toContainText('新排 8 人');
  await button('取消预览').click();
  await page.getByRole('button',{name:/3. 排座与发布/}).click();
  await expect(page.getByText(/试排尚未写入|已生成试排预览/)).toHaveCount(0);
});

for (const table of [false,true]) {
  test((table ? '整桌' : '全场') + '快捷补排先核对，再一次提交，丢响应后重试',async ({page,request},info) => {
    const id = crypto.randomUUID();
    const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
    const root = '/api/v2/events/showcase-100/plans';
    const path = root + '/' + id;
    const name = '补排核对-' + id.slice(0,8);
    const created = await request.post(root + '?carryOverAssignments=true',{headers:{...headers,'Idempotency-Key':id},
      data:{commandId:id,planId:id,draftId:'draft-case-100',name}});
    expect(created.status()).toBe(201);
    const read = async () => (await request.get(path,{headers})).json();
    const original = await read();
    await page.getByRole('button',{name:/3. 排座与发布/}).click();
    await page.getByRole('button',{name:'刷新',exact:true}).click();
    await page.getByRole('button',{name:/2. 规则编排/}).click();
    await pickOption(page,'选择排座方案',new RegExp(name));
    await expect(page.getByText('本地建议未保存')).toBeVisible();
    await page.getByRole('button',{name:/3. 排座与发布/}).click();
    const button = (name:string) => page.getByRole('button',{name,exact:true});
    if (table) await page.locator('.seat-node.available').first().click();
    else await pickOption(page,'智能补排策略','VIP 优先前排');
    const trigger = button(table ? '预览本桌补排' : '预览智能补排');
    await trigger.click();
    const dialog = page.getByRole('dialog',{name:'核对智能补排'});
    await expect(dialog).toBeVisible();
    await dialog.locator('summary').press('Enter');
    const reasons = dialog.getByRole('region',{name:'快捷补排未排原因'});
    await expect(reasons).toBeVisible();
    await expect(reasons.locator('p')).toHaveCount(12 - await dialog.locator('tbody tr').count());
    await expect(reasons).toContainText(table ? '本桌没有剩余' : '全场没有剩余');
    await page.screenshot({path:info.outputPath('remaining.jpg'),animations:'disabled'});
    await button('取消补排').click();
    await expect(dialog).toHaveCount(0);
    expect(await read()).toEqual(original);
    await trigger.click();
    if (!table) {
      // 另一会话在确认前更新 r0，旧预览必须作废，重新读取后才允许提交。
      const commandId = crypto.randomUUID();
      const saved = await request.put(path + '/rules',{headers:{...headers,'Idempotency-Key':commandId},
        data:{commandId,baseRevision:0,ruleSet:{schemaVersion:1,rules:[]}}});
      expect(saved.ok(),await saved.text()).toBe(true);
      await button('确认补排').click();
      await expect(dialog).toHaveCount(0);
      expect((await read()).assignments).toEqual(original.assignments);
      await button('重新加载最新方案').click();
      await trigger.click();
      await expect(dialog).toContainText('复核已保存规则 r1');
    }
    const rows = await dialog.locator('tbody tr').allTextContents();
    expect(rows.length).toBeGreaterThan(0);
    if (!table) expect(rows.length).toBe(8);
    const attempts:string[] = [];
    await page.route('**' + path + '/commands',async route => {
      attempts.push(route.request().postData()!);
      const response = await route.fetch();
      if (attempts.length === 1 && response.ok()) return route.abort('failed');
      return route.fulfill({response});
    });
    await page.screenshot({animations:'disabled',path:info.outputPath('quick.jpg')});
    await button('确认补排').click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await button('确认补排').click();
    await expect(dialog).toHaveCount(0);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toBe(attempts[0]);
    const payload = JSON.parse(attempts[0]);
    expect(payload.type).toBe('ApplyRuleCandidate');
    expect(payload.assignments).toHaveLength(rows.length);
    const current = await read();
    expect(current.planRevision).toBe(original.planRevision+1);
    expect(current.assignments).toHaveLength(original.assignments.length + rows.length);
    for (const pair of payload.assignments) {
      expect(current.assignments).toContainEqual({...pair,locked:false});
      const person = original.people.find((p:{personId:string}) => p.personId === pair.personId);
      const seat = original.document.entities.flatMap((e:{anchors:unknown[]}) => e.anchors).find((s:{seatId:string}) => s.seatId === pair.seatId);
      expect(rows.some(row => row.includes(person.name) && row.includes(seat.code))).toBeTruthy();
    }
    await button('撤销').click();
    await expect.poll(async () => (await read()).assignments).toEqual(original.assignments);
    await button('重做').click();
    await expect.poll(async () => (await read()).assignments).toEqual(current.assignments);
    expect((await read()).planRevision).toBe(original.planRevision + 3);
  });
}

for (const width of [1280,1440]) {
  test('整桌核对、清空及锁定均可整批恢复 ' + width, async ({page,request},info) => {
    await page.setViewportSize({width,height:width === 1280 ? 720 : 900});
    const id = crypto.randomUUID();
    const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
    const root = '/api/v2/events/showcase-100/plans';
    const path = root + '/' + id;
    const name = '整桌核对-' + id.slice(0,8);
    const created = await request.post(root + '?carryOverAssignments=true',{headers:{...headers,'Idempotency-Key':id},
      data:{commandId:id,planId:id,draftId:'draft-case-100',name}});
    expect(created.status()).toBe(201);
    const read = async () => (await request.get(path,{headers})).json();
    const original = await read();
    const errors:string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    const button = (name:string) => page.getByRole('button',{name,exact:true});
    await page.getByRole('button',{name:/3. 排座与发布/}).click();
    await button('刷新').click();
    await page.getByRole('button',{name:/2. 规则编排/}).click();
    await pickOption(page,'选择排座方案',new RegExp(name));
    await expect(page.getByText('本地建议未保存')).toBeVisible();
    await page.getByRole('button',{name:/3. 排座与发布/}).click();
    const selected = page.locator('.seat-node.assigned').first();
    const seat = await selected.getAttribute('data-seat-id');
    await selected.click();
    const dialog = page.getByRole('dialog',{name:'核对整桌操作'});
    const clear = button('清空本桌未锁定排座');
    await clear.click();
    await expect(dialog).toContainText('退回未排');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await read()).toEqual(original);
    await clear.click();
    await expect(dialog).toBeVisible();
    const affected = await dialog.locator('tbody tr').count();
    expect(affected).toBeGreaterThan(1);
    await page.screenshot({animations:'disabled',path:info.outputPath('table-clear.jpg')});
    const revision = async (n:number) => expect.poll(async () => (await read()).planRevision).toBe(n);
    await button('确认清空').click();
    await expect(dialog).toHaveCount(0);
    await revision(2);
    const cleared = await read();
    expect(cleared.assignments.length).toBe(original.assignments.length - affected);
    expect(cleared.assignments).not.toContainEqual(expect.objectContaining({seatId:seat}));
    expect(cleared.assignments).toEqual(expect.arrayContaining(original.assignments.filter((a:{locked:boolean}) => a.locked)));
    // 服务已撤销、响应丢失。查回只能移动一次历史游标，重做应准确重现清空结果。
    await page.route('**' + path + '/commands',async route => {
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort('failed');
    },{times:1});
    await button('撤销').click();
    await button('查回命令结果').click();
    await expect(button('重做')).toBeEnabled();
    await revision(3);
    expect((await read()).assignments).toEqual(original.assignments);
    await button('重做').click();
    await revision(4);
    expect((await read()).assignments).toEqual(cleared.assignments);
    await button('撤销').click();
    await revision(5);
    await button('锁定整桌').click();
    await expect(dialog).toContainText('人员和座次不变');
    await page.screenshot({animations:'disabled',path:info.outputPath('table-lock.jpg')});
    await button('确认锁定').click();
    await revision(6);
    const locked = await read();
    expect(locked.assignments).toContainEqual(expect.objectContaining({seatId:seat,locked:true}));
    await button('解锁整桌').click();
    await button('确认解锁').click();
    await revision(7);
    expect((await read()).assignments).toContainEqual(expect.objectContaining({seatId:seat,locked:false}));
    await button('撤销').click();
    await revision(8);
    expect((await read()).assignments).toEqual(locked.assignments);
    await button('撤销').click();
    await revision(9);
    const restored = await read();
    expect(restored.assignments).toEqual(original.assignments);
    expect(restored.seatStates).toEqual(original.seatStates);
    // 同桌由另一会话先锁一席，原清空候选整体失效。
    await clear.click();
    const key = crypto.randomUUID();
    const changed = await request.post(path + '/commands',{headers:{...headers,'Idempotency-Key':key},
      data:{type:'SetSeatLock',commandId:key,seatId:seat,baseRevision:9,locked:true}});
    expect(changed.ok()).toBe(true);
    const expected = await read();
    await button('确认清空').click();
    await expect(dialog).toHaveCount(0);
    await button('重新加载最新方案').click();
    await expect(button('撤销')).toBeDisabled();
    expect(await read()).toEqual(expected);
    expect(errors).toEqual([]);
  });
}

test('限定满桌时逐人解释、定位规则，零配对不能提交',async ({page,request},info) => {
  const id = crypto.randomUUID();
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const root = '/api/v2/events/showcase-100/plans';
  const name = '满桌核对-' + id.slice(0,8);
  const created = await request.post(root + '?carryOverAssignments=true',{headers:{...headers,'Idempotency-Key':id},
    data:{commandId:id,planId:id,draftId:'draft-case-100',name}});
  expect(created.status()).toBe(201);
  const {state} = await created.json();
  const occupied = new Set(state.assignments.map((a:{seatId:string}) => a.seatId));
  const full = state.document.entities.find((e:{anchors:{seatId:string}[]}) =>
    e.anchors.length && e.anchors.every(a => occupied.has(a.seatId)));
  const commandId = crypto.randomUUID();
  const rule = {id:'limit',name:'限定已满桌台',enabled:true,strength:'HARD',priorityTier:1,weight:100,
    type:'RESTRICT_DOMAIN',selector:{kind:'ALL'},params:{allowedZoneIds:[],allowedEntityIds:[full.entityId]}};
  const saved = await request.put(root + '/' + id + '/rules',{headers:{...headers,'Idempotency-Key':commandId},
    data:{commandId,baseRevision:0,ruleSet:{schemaVersion:1,rules:[rule]}}});
  expect(saved.ok(),await saved.text()).toBe(true);
  await page.getByRole('button',{name:/3. 排座与发布/}).click();
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await page.getByRole('button',{name:/2. 规则编排/}).click();
  await pickOption(page,'选择排座方案',new RegExp(name));
  await expect(page.getByRole('textbox',{name:'规则名称'})).toHaveValue(rule.name);
  await page.getByRole('button',{name:'试排预览',exact:true}).click();
  const preview = page.getByRole('region',{name:'规则试排差异预览'});
  await expect(preview).toContainText('新排 0 人');
  await expect(preview).toContainText('仍未排 12 人');
  await expect(preview.getByRole('button',{name:'确认应用'})).toHaveCount(0);
  await preview.locator('summary').press('Enter');
  await expect(preview.locator('p')).toHaveCount(12);
  await expect(preview.locator('p').first()).toContainText('扩大允许范围');
  // 明细层与画布分区切换条重叠时，仍应由明细接收点击。
  const panel = preview.getByRole('region',{name:'人席变更与试排原因'});
  expect(await panel.evaluate(el => {
    const box = el.getBoundingClientRect();
    for (let y = box.top + 10; y < box.bottom; y += 15) {
      if (!el.contains(document.elementFromPoint(box.left + 54,y))) return false;
    }
    return true;
  })).toBe(true);
  await page.screenshot({path:info.outputPath('blocked.jpg'),animations:'disabled'});
  await preview.getByRole('button',{name:/核对规则/}).first().press('Enter');
  await expect(page.locator('.rule-card.active .rule-card-name')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button',{name:'试排预览',exact:true})).toBeFocused();
  const read = await request.get(root + '/' + id,{headers});
  expect((await read.json()).assignments).toEqual(state.assignments);
});


test('短屏规则清单添加、复制、移动和删除后焦点跟随规则', async ({page,request}) => {
  const id = crypto.randomUUID();
  const name = '清单操作-' + id.slice(0,8);
  const errors:string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const root = '/api/v2/events/showcase-100/plans';
  const created = await request.post(root,{headers:{...headers,'Idempotency-Key':id},
    data:{commandId:id,planId:id,draftId:'draft-case-100',name}});
  expect(created.status()).toBe(201);
  await page.getByRole('button',{name:/3. 排座与发布/}).click();
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await page.getByRole('button',{name:/2. 规则编排/}).click();
  await pickOption(page,'选择排座方案',new RegExp(name));
  await expect(page.getByText('本地建议未保存')).toBeVisible();
  await page.getByRole('button',{name:'添加固定席位'}).press('Enter');
  const active = page.locator('.rule-card.active');
  await expect(active.locator('.rule-card-name')).toBeFocused();
  await expect(active).toBeInViewport({ratio:1});
  await active.getByTitle('复制规则').press('Enter');
  await expect(active.locator('.rule-card-name')).toHaveText(/副本/);
  const copy = await active.getAttribute('data-rule-id');
  await active.getByTitle('上移').press('Enter');
  await expect(page.locator('.rule-card').nth(2)).toHaveAttribute('data-rule-id',copy!);
  await expect(active.locator('.rule-card-name')).toBeFocused();
  await active.getByTitle('删除').press('Enter');
  await expect(active.locator('.rule-card-name')).toBeFocused();
  await expect(active.locator('.rule-card-name')).toHaveText('固定席位绑定');
  await expect(page.getByText(/已自动保存 r/)).toBeVisible();
  const saved = await (await request.get(root + '/' + id + '/rules',{headers})).json();
  expect(saved.ruleSet.rules).toHaveLength(3);
  expect(saved.ruleSet.rules.some((r:{id:string}) => r.id === copy)).toBe(false);
  for (let remaining = 2; remaining >= 0; remaining--) {
    await active.getByTitle('删除').press('Enter');
    await expect(page.locator('.rule-card')).toHaveCount(remaining);
    if (remaining) await expect(active.locator('.rule-card-name')).toBeFocused();
  }
  await expect(page.getByRole('button',{name:'添加固定席位'})).toBeFocused();
  await expect.poll(async () => {
    const rules = await (await request.get(root + '/' + id + '/rules',{headers})).json();
    return rules.ruleSet.rules.length;
  }).toBe(0);
  expect(errors).toEqual([]);
});

test('活动模板切换来源时忽略迟到列表，失败可原地重试', async ({page}) => {
  const open = page.getByRole('button',{name:'活动模板',exact:true});
  const previous = '**/events/showcase-100/event-templates';
  const next = '**/events/showcase-1000/event-templates';
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route(previous,async route => {
    const response = await route.fetch();
    await delayed;
    await route.fulfill({response});
  });
  await page.route(next,route => route.abort('failed'),{times:1});
  const request = page.waitForRequest(previous);
  await open.click();
  await request;
  await pickOption(page,'模板来源活动','千人案例 · 国际会议中心 (1,008席)');
  await expect(page.getByRole('alert').filter({hasText:'无法读取模板'})).toBeVisible();
  const response = page.waitForResponse(previous);
  release();
  await response;
  await page.getByRole('button',{name:'重新读取',exact:true}).click();
  await expect(page.getByText(/此来源暂无个人活动模板/)).toBeVisible();
  await expect(page.getByText(/调整本场 · 百人案例/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
});

test('5A 换座影响核对、跨区硬限制阻断与确认撤销重做', async ({page,request},info) => {
  const id = crypto.randomUUID();
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const root = '/api/v2/events/showcase-100/plans';
  const name = '换座核对5A-' + id.slice(0,8);
  const created = await request.post(root + '?carryOverAssignments=true',{
    headers:{...headers,'Idempotency-Key':id},
    data:{commandId:id,planId:id,draftId:'draft-case-100',name},
  });
  expect(created.status()).toBe(201);
  const plan:PlanState = (await created.json()).state;
  const lockedSeats = new Set([
    ...plan.seatStates.filter(s => s.locked || s.disabled).map(s => s.seatId),
    ...plan.document.entities.flatMap(e => e.anchors.filter(a => a.locked).map(a => a.seatId)),
  ]);
  const unlocked = plan.assignments.filter(a => !a.locked && !lockedSeats.has(a.seatId));
  const seatToEntity = new Map(plan.document.entities.flatMap(e => e.anchors.map(a => [a.seatId, e.entityId])));
  const first = unlocked[0];
  const sameTableSecond = unlocked.find(a => a.seatId !== first.seatId && seatToEntity.get(a.seatId) === seatToEntity.get(first.seatId))!;
  const otherTable = unlocked.find(a => seatToEntity.get(a.seatId) !== seatToEntity.get(first.seatId))!;
  expect(sameTableSecond).toBeTruthy();
  expect(otherTable).toBeTruthy();

  // 为 first 所在人员配置硬限定：仅限其当前所在桌，换到 otherTable 必须被阻断
  const cmd = crypto.randomUUID();
  const rule = {
    id:'r-5a', name:'限定原桌5A', enabled:true, strength:'HARD', priorityTier:1, weight:100,
    type:'RESTRICT_DOMAIN', selector:{kind:'PERSON',personId:first.personId},
    params:{allowedZoneIds:[], allowedEntityIds:[seatToEntity.get(first.seatId)!]},
  };
  const saved = await request.put(root + '/' + id + '/rules',{
    headers:{...headers,'Idempotency-Key':cmd},
    data:{commandId:cmd, baseRevision:0, ruleSet:{schemaVersion:1, rules:[rule]}},
  });
  expect(saved.ok(), await saved.text()).toBe(true);

  await page.setViewportSize({width:1280,height:720});
  await page.getByRole('button',{name:/3. 排座与发布/}).click();
  const refreshBtn = page.getByRole('button',{name:'刷新',exact:true});
  await expect(refreshBtn).toBeEnabled();
  await refreshBtn.click();
  await expect(refreshBtn).toBeEnabled();
  await page.getByRole('button',{name:/2. 规则编排/}).click();
  await page.getByRole('combobox',{name:'选择排座方案',exact:true}).locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();
  await page.locator('.el-select__popper[aria-hidden="false"]').getByRole('option',{name:new RegExp(name)}).click();
  await page.getByRole('button',{name:/3. 排座与发布/}).click();

  // 1. 先点 first 席位，发起“与其他席位互换”，再点跨桌席位 otherTable -> 弹窗阻断确认互换
  await page.locator('.seat-node[data-seat-id="' + first.seatId + '"]').click();
  await page.getByRole('button',{name:'与其他席位互换'}).click();
  await page.locator('.seat-node[data-seat-id="' + otherTable.seatId + '"]').click();
  const dialog = page.getByRole('dialog',{name:'换座影响核对'});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('限定原桌5A');
  await expect(dialog.getByRole('button',{name:'确认互换'})).toBeDisabled();
  await page.screenshot({path:info.outputPath('swap-blocked-5a.jpg'),animations:'disabled'});
  await dialog.getByRole('button',{name:'取消'}).click();
  await expect(dialog).toHaveCount(0);

  // 2. 再次发起与同桌合法席位 sameTableSecond 互换 -> 允许确认，读回修订 +1，支持撤销/重做
  await page.locator('.seat-node[data-seat-id="' + first.seatId + '"]').click();
  await page.getByRole('button',{name:'与其他席位互换'}).click();
  await page.locator('.seat-node[data-seat-id="' + sameTableSecond.seatId + '"]').click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button',{name:'确认互换'})).toBeEnabled();
  await dialog.getByRole('button',{name:'确认互换'}).click();
  await expect(dialog).toHaveCount(0);

  const read = async ():Promise<PlanState> => (await request.get(root + '/' + id,{headers})).json();
  await expect.poll(async () => (await read()).planRevision).toBe(plan.planRevision + 1);
  const afterSwap = await read();
  expect(afterSwap.assignments.find(a => a.seatId === first.seatId)?.personId).toBe(sameTableSecond.personId);
  expect(afterSwap.assignments.find(a => a.seatId === sameTableSecond.seatId)?.personId).toBe(first.personId);

  await page.getByRole('button',{name:'撤销',exact:true}).click();
  await expect.poll(async () => (await read()).assignments.find(a => a.seatId === first.seatId)?.personId).toBe(first.personId);
  await page.getByRole('button',{name:'重做',exact:true}).click();
  await expect.poll(async () => (await read()).assignments.find(a => a.seatId === first.seatId)?.personId).toBe(sameTableSecond.personId);
});

test('5B 变更追溯、座次变化标记旧校验过期、撤销归零与 2D/3D 往返同席', async ({page,request},info) => {
  const id = crypto.randomUUID();
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const root = '/api/v2/events/showcase-100/plans';
  const name = '变更追溯5B-' + id.slice(0,8);
  const created = await request.post(root + '?carryOverAssignments=true',{
    headers:{...headers,'Idempotency-Key':id},
    data:{commandId:id,planId:id,draftId:'draft-case-100',name},
  });
  expect(created.status()).toBe(201);
  const plan:PlanState = (await created.json()).state;
  const assigned = new Set(plan.assignments.map(a => a.seatId));
  const disabled = new Set(plan.seatStates.filter(s => s.disabled || s.locked).map(s => s.seatId));
  const emptySeat = plan.document.entities.flatMap(e => e.anchors)
    .find(a => !a.locked && !assigned.has(a.seatId) && !disabled.has(a.seatId))!;
  const person = plan.people.find(p => !plan.assignments.some(a => a.personId === p.personId))!;

  await page.setViewportSize({width:1280,height:720});
  await page.getByRole('button',{name:/3. 排座与发布/}).click();
  const refreshBtn = page.getByRole('button',{name:'刷新',exact:true});
  await expect(refreshBtn).toBeEnabled();
  await refreshBtn.click();
  await expect(refreshBtn).toBeEnabled();

  await page.getByRole('button',{name:/2. 规则编排/}).click();
  await page.getByRole('combobox',{name:'选择排座方案',exact:true}).locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();
  await page.locator('.el-select__popper[aria-hidden="false"]').getByRole('option',{name:new RegExp(name)}).click();
  await page.getByRole('button',{name:'服务端校验',exact:true}).click();
  await expect(page.getByText(/已完成服务端规则校验/)).toBeVisible();

  await page.getByRole('button',{name:/3. 排座与发布/}).click();
  await expect(page.getByText('旧校验已过期', { exact: true })).toHaveCount(0);

  // 为未排人员安排空席 -> 立即标记旧校验已过期，且变更追溯记录新增 1
  await page.getByLabel('查找人员',{exact:true}).fill(person.externalId);
  await page.locator('.person-row').first().click();
  await page.getByLabel('查找席位',{exact:true}).fill(emptySeat.code);
  await page.getByLabel('查找席位',{exact:true}).press('Enter');
  await page.getByRole('button',{name:new RegExp('^安排「' + person.name)}).click();
  await expect(page.getByText('旧校验已过期', { exact: true })).toBeVisible();

  await page.getByRole('button',{name:/变更 \+1/}).click();
  const dialog = page.getByRole('dialog',{name:'本次调整变更与原因追溯'});
  await expect(dialog).toContainText(person.name);
  await expect(dialog).toContainText('新增 1');
  await page.screenshot({path:info.outputPath('trace-5b.jpg'),animations:'disabled'});
  await dialog.getByRole('button',{name:'定位席位'}).click();
  await expect(dialog).toHaveCount(0);

  // 2D -> 3D -> 2D 往返保持同一个选中席位
  await page.getByRole('button',{name:'3D'}).click();
  await page.getByRole('button',{name:'2D'}).click();
  await expect(page.locator('.seat-node.selected')).toHaveAttribute('data-seat-id', emptySeat.seatId);

  // 撤销后变更归零
  await page.getByRole('button',{name:'撤销',exact:true}).click();
  await expect(page.getByRole('button',{name:'变更追溯',exact:true})).toBeVisible();
});

test('6A 发布前核对、依赖变更取消确认、跨方案发布与查座版本一致', async ({page,request},info) => {
  const id = crypto.randomUUID();
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const root = '/api/v2/events/showcase-100/plans';
  const name = '发布核对6A-' + id.slice(0,8);
  const created = await request.post(root + '?carryOverAssignments=true',{
    headers:{...headers,'Idempotency-Key':id},
    data:{commandId:id,planId:id,draftId:'draft-case-100',name},
  });
  expect(created.status()).toBe(201);

  await page.setViewportSize({width:1280,height:720});
  await page.getByRole('button',{name:/3. 排座与发布/}).click();
  const refreshBtn = page.getByRole('button',{name:'刷新',exact:true});
  await expect(refreshBtn).toBeEnabled();
  await refreshBtn.click();
  await expect(refreshBtn).toBeEnabled();

  await page.getByRole('button',{name:/2. 规则编排/}).click();
  await page.getByRole('combobox',{name:'选择排座方案',exact:true}).locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();
  await page.locator('.el-select__popper[aria-hidden="false"]').getByRole('option',{name:new RegExp(name)}).click();
  await page.getByRole('button',{name:/3. 排座与发布/}).click();

  const preflight = page.getByRole('region',{name:'发布前核对'});
  await expect(preflight).toContainText(name);
  await expect(preflight).toContainText('座次 r1');
  await expect(preflight).toContainText('查座生效：');
  await expect(preflight).toContainText('未排人数：12 人（不阻断发布）');

  // 跨方案发布：打开核对后修改版本名称，必须取消确认要求重新核对
  await page.getByRole('button',{name:'核对并切换发布方案',exact:true}).click();
  await expect(page.getByRole('button',{name:'确认切换并发布',exact:true})).toBeVisible();
  await page.getByPlaceholder('发布版本名称（如：会前终版）').fill('6A终版-' + id.slice(0,6));
  await expect(page.getByRole('button',{name:'确认切换并发布',exact:true})).toHaveCount(0);

  await page.getByRole('button',{name:'核对并切换发布方案',exact:true}).click();
  await page.screenshot({path:info.outputPath('preflight-6a.jpg'),animations:'disabled'});
  await page.getByRole('button',{name:'确认切换并发布',exact:true}).click();
  await expect(page.getByText(/已发布不可变排座版本/)).toBeVisible();

  const activeRelease = await (await request.get('/api/v2/events/showcase-100/releases/active',{headers})).json();
  expect(activeRelease.summary.planId).toBe(id);
  expect(activeRelease.summary.name).toBe('6A终版-' + id.slice(0,6));
});

test('6B 发布丢响应查回不重发、并发抢先发布恢复与两版快照独立回读', async ({page,request},info) => {
  const id = crypto.randomUUID();
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const root = '/api/v2/events/showcase-100/plans';
  const name = '发布恢复6B-' + id.slice(0,8);
  const created = await request.post(root + '?carryOverAssignments=true',{
    headers:{...headers,'Idempotency-Key':id},
    data:{commandId:id,planId:id,draftId:'draft-case-100',name},
  });
  expect(created.status()).toBe(201);

  await page.setViewportSize({width:1280,height:720});
  await page.getByRole('button',{name:/3. 排座与发布/}).click();
  const refreshBtn = page.getByRole('button',{name:'刷新',exact:true});
  await expect(refreshBtn).toBeEnabled();
  await refreshBtn.click();
  await expect(refreshBtn).toBeEnabled();

  await page.getByRole('button',{name:/2. 规则编排/}).click();
  await page.getByRole('combobox',{name:'选择排座方案',exact:true}).locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();
  await page.locator('.el-select__popper[aria-hidden="false"]').getByRole('option',{name:new RegExp(name)}).click();
  await page.getByRole('button',{name:/3. 排座与发布/}).click();

  // 1. 模拟提交成功后丢响应（服务端已写入，但浏览器收到 502）：先查回，不产生重复版本
  const v1Name = '6B版本一-' + id.slice(0,6);
  await page.getByPlaceholder('发布版本名称（如：会前终版）').fill(v1Name);
  await page.route('**/api/v2/events/showcase-100/releases', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fetch();
    await route.fulfill({status:502, contentType:'application/json', body:'{"message":"gateway lost"}'});
  }, {times:1});

  await page.getByRole('button',{name:'核对并切换发布方案',exact:true}).click();
  await page.getByRole('button',{name:'确认切换并发布',exact:true}).click();
  const recovery = page.getByRole('alert',{name:'待查回发布结果'});
  await expect(recovery).toBeVisible();
  await page.screenshot({path:info.outputPath('publish-recovery-6b.jpg'),animations:'disabled'});
  await recovery.getByRole('button',{name:'查回发布结果'}).click();
  await expect(page.getByText(/已查回发布结果/)).toBeVisible();
  await expect(recovery).toHaveCount(0);

  const releasesAfterV1 = await (await request.get('/api/v2/events/showcase-100/releases',{headers})).json();
  const v1Matches = releasesAfterV1.items.filter((item:{name:string}) => item.name === v1Name);
  expect(v1Matches).toHaveLength(1);

  // 2. 另一操作者在后台抢先推进方案修订 -> 再发布必须命中 409 并提供刷新恢复
  const planNow:PlanState = await (await request.get(root + '/' + id,{headers})).json();
  const emptySeat = planNow.document.entities.flatMap(e => e.anchors)
    .find(a => !a.locked && !planNow.assignments.some(x => x.seatId === a.seatId)
      && !planNow.seatStates.some(s => s.seatId === a.seatId && (s.locked || s.disabled)))!;
  const extraPerson = planNow.people.find(p => !planNow.assignments.some(x => x.personId === p.personId))!;
  const cmd = crypto.randomUUID();
  const bumped = await request.post(root + '/' + id + '/commands',{
    headers:{...headers,'Idempotency-Key':cmd},
    data:{type:'AssignSeat',commandId:cmd,baseRevision:planNow.planRevision,personId:extraPerson.personId,seatId:emptySeat.seatId},
  });
  expect(bumped.ok()).toBe(true);

  const v2Name = '6B版本二-' + id.slice(0,6);
  await page.getByPlaceholder('发布版本名称（如：会前终版）').fill(v2Name);
  await page.getByRole('button',{name:'发布不可变排座版本',exact:true}).click();
  if (await page.getByRole('button',{name:'确认仍然发布'}).isVisible()) {
    await page.getByRole('button',{name:'确认仍然发布'}).click();
  }
  await expect(page.getByRole('button',{name:'重新加载最新方案'})).toBeVisible();
  await page.getByRole('button',{name:'重新加载最新方案'}).click();

  // 重新加载后发布 v2
  await page.getByPlaceholder('发布版本名称（如：会前终版）').fill(v2Name);
  await page.getByRole('button',{name:'发布不可变排座版本',exact:true}).click();
  if (await page.getByRole('button',{name:'确认仍然发布'}).isVisible()) {
    await page.getByRole('button',{name:'确认仍然发布'}).click();
  }
  await expect(page.getByText(/已发布不可变排座版本/)).toBeVisible();

  // 3. 分别回读 v1 与 v2 的独立快照：v1 保持 108 席，v2 为 109 席，互不污染
  const list = page.locator('.release-list li');
  await list.filter({hasText:v1Name}).getByRole('button',{name:'查看规则依据'}).click();
  await expect(list.filter({hasText:v1Name})).toContainText('已排 108 席');
  await expect(list.filter({hasText:v1Name})).toContainText('此版本未记录规则依据');

  await list.filter({hasText:v2Name}).getByRole('button',{name:'查看规则依据'}).click();
  await expect(list.filter({hasText:v2Name})).toContainText('已排 109 席');
});

test('5A 临时补人并入座，服务端校验资格与硬规则', async ({page,request}) => {
  const id = crypto.randomUUID();
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const root = '/api/v2/events/showcase-100/plans';
  const name = '临时补人-' + id.slice(0,8);
  const created = await request.post(root + '?carryOverAssignments=true',{
    headers:{...headers,'Idempotency-Key':id},
    data:{commandId:id,planId:id,draftId:'draft-case-100',name},
  });
  expect(created.status()).toBe(201);
  const plan:PlanState = (await created.json()).state;
  const assigned = new Set(plan.assignments.map(a => a.seatId));
  const disabled = new Set(plan.seatStates.filter(s => s.disabled || s.locked).map(s => s.seatId));
  const emptySeat = plan.document.entities.flatMap(e => e.anchors)
    .find(a => !a.locked && !assigned.has(a.seatId) && !disabled.has(a.seatId))!;

  await page.setViewportSize({width:1280,height:720});
  await page.getByRole('button',{name:/3. 排座与发布/}).click();
  const refreshBtn = page.getByRole('button',{name:'刷新',exact:true});
  await expect(refreshBtn).toBeEnabled();
  await refreshBtn.click();
  await expect(refreshBtn).toBeEnabled();
  await page.getByRole('combobox',{name:'选择排座方案',exact:true}).locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();
  await page.locator('.el-select__popper[aria-hidden="false"]').getByRole('option',{name:new RegExp(name)}).click();

  const extId = 'TEMP-' + id.slice(0,6);
  await page.getByRole('button',{name:'临时补人',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'临时补人'});
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder('输入参会人姓名').fill('临场嘉宾甲');
  await dialog.getByPlaceholder('如：TEMP-001').fill(extId);
  await dialog.getByRole('button',{name:'确认添加'}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.person-focus-box')).toContainText('临场嘉宾甲');
  await expect(page.getByRole('heading',{name:/^人员 · \d+$/})).toBeVisible();

  await page.getByLabel('查找席位',{exact:true}).fill(emptySeat.code);
  await page.getByLabel('查找席位',{exact:true}).press('Enter');
  await page.getByRole('button',{name:/^安排「临场嘉宾甲」/}).click();
  await expect.poll(async () => {
    const latest:PlanState = await (await request.get(root + '/' + id,{headers})).json();
    return latest.assignments.find(a => a.seatId === emptySeat.seatId)?.personId;
  }).toBeTruthy();
});
