import { expect, test, type Page } from '@playwright/test';
import { pickOption, openVenueManagement, reopenCurrentDraft } from './helpers';
import type { DraftState } from '../src/venue/venue-draft-api';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const canvas = (page: Page) => page.getByRole('region', { name: '会场平面', exact: true });
const shapes = (page: Page) => canvas(page).locator('[data-venue-entity]');

async function scene(page: Page) {
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact: true }).fill('editor');
  await page.getByLabel('服务密码', { exact: true }).fill('editor-local');
  await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A');
  await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(`剪贴板-${crypto.randomUUID().slice(0, 7)}`);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await button(page, '物品库').click(); await button(page, '圆桌 10 席').click();
  await button(page, '预览放置').click(); await button(page, '确认保存').click();
  await shapes(page).click();
}

test('cut keeps immutable sources after deletion and paste creates new identities', async ({ page }) => {
  await scene(page);
  const original = await shapes(page).getAttribute('data-venue-entity');
  await page.keyboard.press('Control+x');
  await button(page, '确认删除').click();
  await expect(shapes(page)).toHaveCount(0);
  await page.keyboard.press('Control+v');
  await expect(page.getByText('批量模式 · 复制剪贴板快照', { exact:true })).toBeVisible();
  await expect(page.getByRole('group', { name:'批量模式' })).toHaveCount(0);
  await button(page, '预览批量操作').click();
  await expect(canvas(page).locator('g.preview')).toHaveCount(1);
  await expect(shapes(page)).toHaveCount(0);
  await button(page, '确认保存').click();
  await expect(shapes(page)).toHaveCount(1);
  expect(await shapes(page).getAttribute('data-venue-entity')).not.toBe(original);
  await page.getByRole('button', { name: /^撤销：/ }).click();
  await expect(shapes(page)).toHaveCount(0);
});

test('clipboard paste previews without changing the document and cancels cleanly', async ({ page }) => {
  await scene(page);
  const original = await shapes(page).getAttribute('data-venue-entity');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await button(page, '预览批量操作').click();
  await expect(shapes(page)).toHaveCount(1);
  await expect(canvas(page).locator('g.preview')).toHaveCount(1);
  await button(page, '取消预览').click();
  await button(page, '取消').click();
  await expect(shapes(page)).toHaveAttribute('data-venue-entity', original!);
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
});

test('cancelled cut retains the original snapshot after source rename', async ({ page }) => {
  await scene(page);
  await page.keyboard.press('Control+x');
  await button(page, '取消预览').click();

  await page.getByLabel('物品名称', { exact: true }).fill('后来改名');
  await button(page, '预览修改').click(); await button(page, '确认保存').click();
  await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
  await page.keyboard.press('Control+v');
  await button(page, '预览批量操作').click();
  await expect(page.getByRole('heading', { name: '确认批量操作', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: '画布候选确认' })).not.toContainText('后来改名 副本');
  await expect(shapes(page)).toHaveCount(1);
  await button(page, '确认保存').click();
  await expect(shapes(page)).toHaveCount(2);
  await expect(page.getByText('已确认 · 修订 4', { exact: true })).toBeVisible();
});

test('switching drafts clears clipboard and does not open a stale paste', async ({ page }) => {
  await scene(page);
  await page.keyboard.press('Control+c');
  await openVenueManagement(page); await button(page, '草稿').click();
  await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(`空白目标-${crypto.randomUUID().slice(0, 7)}`);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await page.keyboard.press('Control+v');
  await expect(button(page, '预览批量操作')).toHaveCount(0);
  await expect(shapes(page)).toHaveCount(0);
  await expect(page.getByText('已确认 · 修订 1', { exact: true })).toBeVisible();
});

test('paste anchors group center using the current SVG matrix after zoom', async ({ page }) => {
  await scene(page);
  await page.keyboard.press('Control+c');
  await button(page, '放大画布').click();
  const point = await canvas(page).locator(':scope > svg').evaluate(node => {
    const mapped = new DOMPoint(12, 8).matrixTransform((node as SVGSVGElement).getScreenCTM()!);
    return { x: mapped.x, y: mapped.y };
  });
  await page.mouse.move(point.x, point.y);
  await page.keyboard.press('Control+v');
  await expect(page.getByLabel('复制偏移 dX（米）', { exact: true })).toHaveValue('3');
  await expect(page.getByLabel('复制偏移 dZ（米）', { exact: true })).toHaveValue('1.75');
  await expect(shapes(page)).toHaveCount(1);
});

test('Alt drag previews a copy and creates one undo step while preserving the original', async ({ page }) => {
  await scene(page);
  const before = await shapes(page).getAttribute('transform');
  const sourceId = await shapes(page).getAttribute('data-venue-entity');
  const bounds = (await shapes(page).boundingBox())!;
  await page.keyboard.down('Alt');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.keyboard.up('Alt');
  await page.mouse.move(bounds.x + bounds.width / 2 + 80, bounds.y + bounds.height / 2, { steps: 5 });
  await expect(canvas(page).locator('g.preview')).toHaveCount(1);
  await expect(shapes(page)).toHaveCount(1);
  await expect(shapes(page)).toHaveAttribute('transform', before!);
  await page.mouse.up();
  await expect(shapes(page)).toHaveCount(2);
  await expect(canvas(page).locator(`[data-venue-entity="${sourceId}"]`)).toHaveAttribute('transform', before!);
  await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^撤销：/ }).click();
  await expect(shapes(page)).toHaveCount(1);
  await expect(shapes(page)).toHaveAttribute('data-venue-entity', sourceId!);
});

for (const reason of ['escape', 'blur', 'resize'] as const) {
  test(`copy drag ${reason} cancels and a late release cannot create a copy`, async ({ page }) => {
    await scene(page);
    const bounds = (await shapes(page).boundingBox())!;
    const sourceId = await shapes(page).getAttribute('data-venue-entity');
    await page.keyboard.down('Alt');
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.keyboard.up('Alt');
    await page.mouse.move(bounds.x + bounds.width / 2 + 80, bounds.y + bounds.height / 2, { steps: 4 });
    await expect(canvas(page).locator('g.preview')).toHaveCount(1);
    if (reason === 'escape') await page.keyboard.press('Escape');
    if (reason === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    if (reason === 'resize') await page.setViewportSize({ width: 1280, height: 720 });
    await page.mouse.up();
    await expect(canvas(page).locator('g.preview')).toHaveCount(0);
    await expect(shapes(page)).toHaveCount(1);
    await expect(shapes(page)).toHaveAttribute('data-venue-entity', sourceId!);
    await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  });
}

test('unavailable historical source surfaces recovery without changing the confirmed document', async ({ page }) => {
  await scene(page);
  const sourceId = await shapes(page).getAttribute('data-venue-entity');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  /*
   * 这里只注入HTTP故障以验证前端恢复；真实410与无半批写入由隔离MySQL测试覆盖。
   */
  await page.route('**/batch-preview', route => route.fulfill({ status: 410, contentType: 'application/json',
    body: JSON.stringify({ code: 'CLIPBOARD_SOURCE_UNAVAILABLE', message: '复制来源快照已不可用，请重新复制',
      currentRevision: 2, retryable: false, traceId: 'clipboard-fault-fixture' }) }));
  await button(page, '预览批量操作').click();
  await expect(page.getByRole('alert')).toContainText('复制来源快照已不可用');
  await expect(canvas(page).locator('g.preview')).toHaveCount(0);
  await expect(shapes(page)).toHaveAttribute('data-venue-entity', sourceId!);
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await button(page, '取消').click();
  await expect(button(page, '预览批量操作')).toHaveCount(0);
});

test('real viewer account never opens clipboard edits or writes commands', async ({ page, context }) => {
  await scene(page);
  const name = await page.getByRole('heading', { level: 1 }).innerText();
  const viewer = await context.newPage();
  await viewer.goto('/venue');
  await viewer.getByLabel('服务账户', { exact: true }).fill('viewer');
  await viewer.getByLabel('服务密码', { exact: true }).fill('viewer-local');
  await button(viewer, '连接会场服务').click();
  await pickOption(viewer, '当前活动', '正式版合成活动 A');
  await button(viewer, `${name} 修订 2`).click();
  await shapes(viewer).click();
  const writes: string[] = [];
  viewer.on('request', request => { if (request.method() === 'POST') writes.push(request.url()); });
  for (const key of ['c', 'x', 'd', 'v']) await viewer.keyboard.press(`Control+${key}`);
  await expect(button(viewer, '预览批量操作')).toHaveCount(0);
  await expect(button(viewer, '确认删除')).toHaveCount(0);
  await expect(shapes(viewer)).toHaveCount(1);
  await expect(viewer.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  expect(writes).toEqual([]);
  await viewer.close();
});

test('cut blocked by a locked seat keeps the snapshot and explains why no deletion happened', async ({ page }) => {
  await scene(page);
  const name = await page.getByRole('heading', { level: 1 }).innerText();
  /*
   * 只改读取响应，覆盖前端拒绝反馈；不冒充服务端锁定或真实数据库变更。
   */
  await page.route(/\/scene-drafts\/[^/?]+$/, async route => {
    if (route.request().method() !== 'GET') { await route.continue(); return; }
    const response = await route.fetch();
    const state = await response.json() as DraftState;
    await route.fulfill({ response, json: { ...state, document: { ...state.document,
      entities: state.document.entities.map(entity => ({ ...entity,
        anchors: entity.anchors.map((seat, index) => ({ ...seat, locked: index === 0 })) })) } } });
  });
  await reopenCurrentDraft(page, name, 2);
  await shapes(page).click();
  const protection = page.getByRole('group', { name:'当前选择摘要', exact:true });
  await expect(protection).toContainText('0 件锁定物品 · 1 个锁定席位');
  await button(page, '3D').click();
  await expect(protection).toContainText('0 件锁定物品 · 1 个锁定席位');
  await button(page, '2D').click();
  await page.getByRole('region', { name:'会场平面', exact:true }).focus();
  const writes: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') writes.push(request.url()); });
  await page.keyboard.press('Control+x');
  await expect(page.getByRole('alert')).toContainText('已保留复制快照，但未删除来源：不能移除锁定席位');
  await expect(button(page, '确认删除')).toHaveCount(0);
  await expect(shapes(page)).toHaveCount(1);
  expect(writes).toEqual([]);
  await page.keyboard.press('Control+v');
  await expect(button(page, '预览批量操作')).toBeVisible();
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
});

for (const recovery of ['lookup', 'retry'] as const) {
  test(`accepted snapshot copy recovers a lost response through ${recovery} without duplicating identities`, async ({ page }) => {
    await scene(page);
    const sourceId = await shapes(page).getAttribute('data-venue-entity');
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    await button(page, '预览批量操作').click();
    const requests: unknown[] = [];
    /*
     * 真实服务先提交，再丢弃第一次响应；重试仍发送同一命令，服务端应重放同一回执。
     * 仅读取合成命令体，不读取或记录Authorization等凭据。
     */
    await page.route('**/scene-drafts/*/commands', async route => {
      requests.push(route.request().postDataJSON());
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      if (requests.length === 1) await route.abort();
      else await route.fulfill({ response });
    });
    await button(page, '确认保存').click();
    await expect(page.getByRole('heading', { name: '保存结果待确认', exact: true })).toBeVisible();
    await expect(shapes(page)).toHaveCount(1);
    await button(page, recovery === 'lookup' ? '查回命令结果' : '使用原命令重试').click();
    await expect(shapes(page)).toHaveCount(2);
    await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
    const ids = await shapes(page).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-venue-entity')));
    expect(new Set(ids).size).toBe(2);
    expect(ids).toContain(sourceId);
    expect(requests).toHaveLength(recovery === 'lookup' ? 1 : 2);
    if (recovery === 'retry') expect(requests[1]).toEqual(requests[0]);
  });
}

test('locked single selection disables array while keeping offset copy available', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await scene(page);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await page.getByLabel('复制偏移 dX（米）').fill('4');
  await button(page, '预览批量操作').click();
  await button(page, '确认保存').click();
  await expect(shapes(page)).toHaveCount(2);
  const name = await page.getByRole('heading', { level: 1 }).innerText();
  /*
   * 在读取响应中注入锁定标志，仅验证工作台按确认快照呈现入口。
   * 此夹具不模拟数据库锁定，也不提交复制。
   */
  await page.route(/\/scene-drafts\/[^/?]+$/, async route => {
    if (route.request().method() !== 'GET') { await route.continue(); return; }
    const response = await route.fetch();
    const state = await response.json() as DraftState;
    await route.fulfill({ response, json: { ...state, document: { ...state.document,
      entities: state.document.entities.map((entity, index) => ({ ...entity, locked: index === 0 })) } } });
  });
  await reopenCurrentDraft(page, name, 3);
  await shapes(page).first().click();

  await expect(canvas(page).getByText('布局锁定', { exact: true })).toBeVisible();
  await expect(button(page, '阵列')).toBeDisabled();
  await page.screenshot({ path: info.outputPath('locked-selection.png'), animations: 'disabled' });
  await button(page, '按偏移复制').click();
  await expect(page.getByText('布局锁定 · 按偏移复制', { exact: true })).toBeVisible();
  const modes = page.getByRole('group', { name: '批量模式', exact: true });
  await expect(modes.getByRole('button', { name: '复制', exact: true })).toHaveAttribute('aria-pressed','true');
  // 只可复制或变更保护状态，不允许通过批量面板绕过锁定修改原件。
  await expect(modes.getByRole('button', { disabled: false })).toHaveText(['复制','锁定','解锁']);
  await expect(modes.getByRole('button', { disabled: true })).toHaveText(['移动','对齐','分布','阵列','扇形','编号','删除']);
  await button(page, '预览批量操作').click();
  await expect(canvas(page).locator('g.preview')).toHaveCount(1);
  await expect(shapes(page)).toHaveCount(2);
  await button(page, '取消预览').click();
  await button(page, '取消').click();
  await expect(button(page, '阵列')).toBeDisabled();
  await expect(shapes(page)).toHaveCount(2);
  await shapes(page).nth(1).click({ modifiers: ['Control'] });
  await expect(button(page, '排列')).toBeDisabled();
  await expect(page.getByRole('heading', { name: '批量移动与排布' })).toHaveCount(0);
  await canvas(page).focus();
  await page.keyboard.press('Delete');
  await expect(button(page, '预览批量操作')).toHaveCount(0);
  await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
});
