import { expect, test, type Page } from '@playwright/test';
import type { PlanState } from '../src/seating/seating-types';
import { pickOption } from './helpers';

test.skip(process.env.SEATING_RULE_LIVE_E2E !== '1','只连接隔离 MySQL 的合成活动');
const root = '/api/v2/events/showcase-100/plans';
const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};

async function enter(page:Page, name:RegExp, user = 'editor') {
  await page.goto('/seating-rules');
  await page.getByLabel('服务账户',{exact:true}).fill(user);
  await page.getByLabel('服务密码',{exact:true}).fill(user + '-local');
  await page.getByRole('button',{name:'连接会场服务'}).click();
  await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
  await pickOption(page,'选择排座方案',name);
  await expect(page.locator('.seat-node')).toHaveCount(120);
}

/** 真实 DOM 命中检查，同时覆盖工具条与场景底部席位。 */
async function checkCanvas(page:Page) {
  const seats = page.locator('.seat-node .seat-dot');
  await expect(seats).toHaveCount(120);
  await expect.poll(() => seats.evaluateAll(nodes => nodes.filter(node => {
    const b = node.getBoundingClientRect();
    const hit = document.elementFromPoint(b.x + b.width/2,b.y + b.height/2);
    return hit?.closest('.seat-node') !== node.closest('.seat-node');
  }).length)).toBe(0);
  for (const selector of ['.viewport-tools','.zone-jump-bar','.review-tools']) {
    const tools = page.locator(selector);
    const svg = await page.locator('.room-canvas > svg').boundingBox();
    expect(await tools.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const area = await tools.boundingBox();
    expect(area!.y + area!.height).toBeLessThanOrEqual(svg!.y + 1);
  }
}

for (const width of [1200,1280,1440]) {
  test('键盘查人、定位、并发恢复与换座撤销 ' + width, async ({page,request},info) => {
    const id = crypto.randomUUID();
    const name = '键盘核对-' + id.slice(0,8);
    const created = await request.post(root + '?carryOverAssignments=true',{headers:{...headers,'Idempotency-Key':id},
      data:{commandId:id,planId:id,draftId:'draft-case-100',name}});
    expect(created.status()).toBe(201);
    const read = async ():Promise<PlanState> => (await request.get(root + '/' + id,{headers})).json();
    const plan = await read();
    const assigned = new Set(plan.assignments.map(a => a.seatId));
    const disabled = new Set(plan.seatStates.filter(s => s.disabled || s.locked).map(s => s.seatId));
    const [first,second,third] = plan.document.entities.flatMap(t => t.anchors)
      .filter(s => !s.locked && !assigned.has(s.seatId) && !disabled.has(s.seatId));
    const person = plan.people.find(p => !plan.assignments.some(a => a.personId === p.personId))!;
    const errors:string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', message => {
      if (message.type() === 'error' && !message.text().includes('409')) errors.push(message.text());
    });
    await page.setViewportSize({width,height:width === 1200 ? 650 : width === 1280 ? 720 : 900});
    await enter(page,new RegExp(name));
    const search = page.getByLabel('查找席位',{exact:true});
    const press = (key:string) => page.keyboard.press(key);
    const type = (text:string) => page.keyboard.insertText(text);
    const status = page.getByRole('group',{name:'当前席位'});
    const assignment = page.getByRole('button',{name:/^安排「|^从 .* 移动「/});
    const revision = (n:number) => expect.poll(async () => (await read()).planRevision).toBe(n);
    await page.getByRole('button',{name:'试排预览',exact:true}).press('Enter');
    const review = page.getByRole('region',{name:'规则试排差异预览'});
    await expect(review).toContainText('新排 8 人');
    await checkCanvas(page);
    await page.screenshot({path:info.outputPath('trial.jpg'),animations:'disabled'});
    await page.getByRole('button',{name:'聚焦桌席'}).press('Enter');
    await expect(review).toContainText('新排 8 人');
    await page.getByRole('button',{name:'适应全场'}).press('Enter');
    await search.focus();
    await type(first.code);
    await press('Escape');
    await expect(review).toContainText('新排 8 人');
    await type(first.code);
    await press('Enter');
    await expect(page.locator('.seat-node.selected')).toHaveAttribute('data-seat-id',first.seatId);
    await expect(review).toContainText('新排 8 人');
    await page.getByRole('button',{name:/3. 排座与发布/}).press('Enter');
    await checkCanvas(page);
    const people = page.getByLabel('查找人员',{exact:true});
    // 已切换到排座页，从活动导航按 Tab 依次进入人员搜索。
    for (let i = 0; i < 24 && !await people.evaluate(el => el === document.activeElement); i++) await press('Tab');
    await expect(people).toBeFocused();
    await type(person.externalId);
    await press('ArrowDown');
    await expect(page.locator('.person-row').first()).toBeFocused();
    await press('Enter');
    await expect(search).toBeFocused();
    await type('找不到的席号');
    await expect(page.getByText(/未找到席位/)).toBeVisible();
    await press('Escape');
    await type(first.code.toLowerCase());
    await expect(page.getByRole('option',{selected:true})).toContainText(first.code);
    await press('Enter');
    await expect(assignment).toBeFocused();
    await expect(assignment).toContainText(person.name);
    await expect(assignment).toContainText(first.code);
    const sameTable = plan.document.entities.find(e => e.anchors.some(s => s.seatId === first.seatId))!;
    for (const seat of sameTable.anchors) {
      await expect(page.locator('.seat-node[data-seat-id="' + seat.seatId + '"] .seat-dot')).toBeInViewport({ratio:1});
    }
    await revision(1);
    await page.screenshot({path:info.outputPath('confirm.jpg'),animations:'disabled'});
    // 另一位操作者锁定当前目标，确认必须命中真实的 409 并保留恢复路径。
    const commandId = crypto.randomUUID();
    const path = root + '/' + id + '/commands';
    const locked = await request.post(path,{headers:{...headers,'Idempotency-Key':commandId},
      data:{commandId,type:'SetSeatLock',seatId:first.seatId,locked:true,baseRevision:1}});
    expect(locked.ok(),await locked.text()).toBe(true);
    await press('Enter');
    const reload = page.getByRole('button',{name:'重新加载最新方案'});
    await expect(reload).toBeFocused();
    expect((await read()).assignments).toEqual(plan.assignments);
    await page.screenshot({path:info.outputPath('recover.jpg'),animations:'disabled'});
    await press('Enter');
    await expect(status).toBeFocused();
    await expect(status).toContainText('已锁定');
    await expect(assignment).toHaveCount(0);
    await press('Escape');
    await expect(search).toBeFocused();
    await type(second.code);
    await press('Enter');
    await expect(assignment).toBeFocused();
    await press('Enter');
    await expect(status).toBeFocused();
    await expect(status).toContainText(person.name);
    const at = async () => (await read()).assignments.filter(a => a.personId === person.personId).map(a => a.seatId);
    expect(await at()).toEqual([second.seatId]);
    await press('Escape');
    await type(third.code);
    await press('Enter');
    await expect(assignment).toContainText(second.code);
    await press('Enter');
    await expect(status).toBeFocused();
    await expect(status).toContainText(third.code);
    expect(await at()).toEqual([third.seatId]);
    await press('Control+z');
    await revision(5);
    expect(await at()).toEqual([second.seatId]);
    await expect(page.getByRole('button',{name:'重做',exact:true})).toBeEnabled();
    await expect(assignment).toBeFocused();
    await press('Control+Shift+z');
    await revision(6);
    expect(await at()).toEqual([third.seatId]);
    await expect(page.getByRole('button',{name:'撤销',exact:true})).toBeEnabled();
    await press('Control+z');
    await revision(7);
    await expect(assignment).toBeFocused();
    await press('Control+z');
    await revision(8);
    expect((await read()).assignments).toEqual(plan.assignments);
    expect(errors).toEqual([]);
  });
}

test('只读工作台可按姓名和席号查找、翻页，无写入口',async ({page},info) => {
  await enter(page,/百人圆桌宴会厅 · 初始排座/,'viewer');
  await page.getByRole('button',{name:'聚焦桌席'}).press('Enter');
  await expect(page.locator('.seating-canvas-host:visible .room-canvas')).toBeFocused();
  await page.getByRole('button',{name:'适应全场'}).press('Enter');
  const finder = page.getByRole('button',{name:'活动模板',exact:true});
  await finder.press('Enter');
  await expect(page.getByText('只读权限下仅可预览。')).toBeVisible();
  await expect(page.getByRole('button',{name:'创建活动并应用'})).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(finder).toBeFocused();
  const menu = page.locator('.rules-more-menu summary');
  await menu.press('Enter');
  await page.getByRole('button',{name:'本场名单字段'}).press('Enter');
  const fields = page.getByRole('dialog',{name:'本场名单字段'});
  await expect(fields).toBeVisible();
  await expect(fields.getByRole('button',{name:/新增字段|核对变更影响|删除字段/})).toHaveCount(0);
  await expect(fields.getByLabel('字段名称')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await page.getByRole('button',{name:/3. 排座与发布/}).press('Enter');
  const search = page.getByLabel('查找席位',{exact:true});
  await search.focus();
  await page.keyboard.insertText('圆桌');
  await page.keyboard.press('PageDown');
  const choice = page.getByRole('option',{selected:true});
  await expect(choice).toHaveAttribute('aria-posinset','7');
  await page.screenshot({path:info.outputPath('readonly.jpg'),animations:'disabled'});
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group',{name:'当前席位'})).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.insertText('刘勇');
  await expect(page.getByRole('option',{selected:true})).toContainText('刘勇');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group',{name:'当前席位'})).toContainText('刘勇');
  await expect(page.getByRole('button',{name:/取消此席排座|锁定此席|发布不可变排座版本/})).toHaveCount(0);
  const basis = page.getByRole('button',{name:'查看规则依据'}).first();
  for (let i = 0; i < 8 && !await basis.evaluate(el => el === document.activeElement); i++) await page.keyboard.press('Tab');
  await expect(basis).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/此版本未记录规则依据|发布规则 r/)).toBeVisible();
  // 回到查找框，用鼠标翻页和选中，确认点击结果不会因输入框失焦而丢失。
  await search.click();
  await page.getByRole('button',{name:'下一页',exact:true}).click();
  await expect(choice).toHaveAttribute('aria-posinset','7');
  await choice.click();
  await expect(page.getByRole('group',{name:'当前席位'})).toContainText('T01-07');
});

test('从规则页和排座页的 3D 视图查找，回到 2D 仍指向同一席位',async ({page},info) => {
  await enter(page,/百人圆桌宴会厅 · 初始排座/,'viewer');
  const search = page.getByLabel('查找席位',{exact:true});
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  for (const code of ['T02-01','T03-02']) {
    if (code === 'T03-02') await page.getByRole('button',{name:/3. 排座与发布/}).press('Enter');
    const id = await page.locator('.seat-node').filter({hasText:code}).first().getAttribute('data-seat-id');
    await button('3D').press('Enter');
    await expect(page.locator('.three-surface canvas')).toBeVisible({timeout:10000});
    await search.focus();
    await page.keyboard.insertText(code);
    await page.keyboard.press('Enter');
    await expect(button('所选对象')).toBeEnabled();
    await button('所选对象').press('Enter');
    await page.screenshot({path:info.outputPath(code + '-3d.jpg'),animations:'disabled'});
    await button('2D').press('Enter');
    await expect(page.locator('.seat-node.selected')).toHaveAttribute('data-seat-id',id!);
    await button('聚焦桌席').press('Enter');
    await expect(page.locator('.seat-node.selected')).toHaveAttribute('data-seat-id',id!);
    await button('适应全场').press('Enter');
    await expect(page.locator('.seat-node.selected')).toHaveAttribute('data-seat-id',id!);
  }
});
