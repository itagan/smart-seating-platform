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
