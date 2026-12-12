import { expect, test } from '@playwright/test';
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
  });
}
