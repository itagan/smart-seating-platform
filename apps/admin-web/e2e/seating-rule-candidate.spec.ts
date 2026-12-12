import { expect, test } from '@playwright/test';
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
    const summary = preview.locator('summary');
    const canvas = page.locator('.rules-canvas-stage .canvas-host-wrap');
    const before = await canvas.boundingBox();
    await page.screenshot({path:info.outputPath('summary.jpg'),animations:'disabled'});
    await summary.press('Enter');
    await expect(preview.getByRole('region',{name:'人席变更与试排原因'})).toBeVisible();
    await expect(preview).toContainText('新增 8 · 换座 0 · 退回未排 0');
    await expect(preview.getByRole('region',{name:'仍未排'}).locator('p')).toHaveCount(4);
    await expect(preview.getByRole('region',{name:'未满足的偏好'}).locator('p')).toHaveCount(2);
    expect(await canvas.boundingBox()).toEqual(before);
    await summary.press('Escape');
    await expect(summary).toBeFocused();
    await expect(preview.locator('details')).not.toHaveAttribute('open','');
    await page.getByText('清空未锁定重排', {exact:true}).click();
    await expect(preview).toHaveCount(0);
    await button('试排预览').click();
    await expect(preview).toContainText('重排 112 人');
    await button('取消预览').click();
    await expect(button('试排预览')).toBeFocused();
    await page.getByText('清空未锁定重排', {exact:true}).click();
    await button('试排预览').click();
    await preview.locator('summary').click();
    const changes = await preview.locator('li').allTextContents();
    expect(changes).toHaveLength(8);
    await page.screenshot({path:info.outputPath('review.jpg')});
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
      const seat = state.document.entities.flatMap((e:{anchors:unknown[]}) => e.anchors)
        .find((s:{seatId:string}) => s.seatId === pair.seatId);
      expect(changes).toContain(person.name + '：未排 → ' + seat.code);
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
