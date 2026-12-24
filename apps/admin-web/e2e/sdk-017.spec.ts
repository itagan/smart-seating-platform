import { test, expect } from '@playwright/test';
import { pickOption } from './helpers';
test.skip(process.env.VENUE_LIVE_E2E !== '1', '仅在本地一次性合成库运行');
test('0.17 场地放置、版本、三维切换和撤销重做', async ({
  page,
  context,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  const revision = (n: number) =>
    expect(page.getByText('已确认 · 修订 ' + n, { exact: true })).toBeVisible();
  const canvas = page.locator('.pixi-surface[aria-busy=false] canvas');
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact: true }).fill('editor');
  await page.getByLabel('服务密码', { exact: true }).fill('editor-local');
  await button('连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A');
  await button('新建房间').click();
  const name = 'SDK017-' + crypto.randomUUID().slice(0, 8);
  await page.getByLabel('房间名称', { exact: true }).fill(name);
  await button('预览房间').click();
  await button('确认保存').click();
  await revision(1);
  await expect(canvas).toBeVisible();
  await button('长桌 8 席').click();
  await page.locator('#venue-placement-x').fill('9');
  await page.locator('#venue-placement-z').fill('6');
  await button('预览放置').click();
  await revision(1);
  const command = () =>
    page.waitForResponse(
      (r) => r.url().endsWith('/commands') && r.request().method() === 'POST',
    );
  const placed = command();
  await button('确认保存').click();
  const doc = (await (await placed).json()).state.document;
  expect(doc.entities[0].anchors).toHaveLength(8);
  await revision(2);
  await button('3D').click();
  await expect(
    page.locator('.three-surface canvas:visible').first(),
  ).toBeVisible();
  await expect(button('3D')).toHaveAttribute('aria-pressed', 'true');
  await button('2D').click();
  await expect(canvas).toBeVisible();
  await revision(2);
  const undo = command();
  await button(/^撤销：/).click({ timeout: 5000 });
  expect((await (await undo).json()).state.document.entities).toHaveLength(0);
  await revision(3);
  const redo = command();
  await button(/^重做：/).click({ timeout: 5000 });
  expect((await (await redo).json()).state.document).toEqual(doc);
  await revision(4);
  await page.screenshot({ path: info.outputPath('sdk017.png') });
  /** 第二个工作台读同一修订，先提交撤销，旧工作台不得覆盖最新结果。 */
  const peer = await context.newPage();
  await peer.goto('/venue');
  await peer.getByLabel('服务账户', { exact: true }).fill('editor');
  await peer.getByLabel('服务密码', { exact: true }).fill('editor-local');
  await peer.getByRole('button', { name: '连接会场服务', exact: true }).click();
  await pickOption(peer, '当前活动', '正式版合成活动 A');
  await peer
    .getByRole('button', { name: new RegExp(name + ' 修订 4') })
    .click({ timeout: 5000 });
  await peer.getByRole('button', { name: /^撤销：/ }).click();
  await expect(
    peer.getByText('已确认 · 修订 5', { exact: true }),
  ).toBeVisible();
  const stale = command();
  await button(/^撤销：/).click();
  expect((await stale).status()).toBe(409);
  await revision(4);
  await page
    .getByRole('button', { name: /加载最新修订/ })
    .click({ timeout: 5000 });
  await revision(5);
  await peer.close();
  expect(errors).toEqual([]);
});
