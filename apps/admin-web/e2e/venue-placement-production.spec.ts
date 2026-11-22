import { test, expect, type Page } from '@playwright/test';
import { createRoom, library as openLibrary, pickOption } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const toggle = (page: Page) => page.getByRole('checkbox', { name: '连续放置同类对象', exact: true });
const x = (page: Page) => page.getByLabel('X 坐标（米）', { exact: true });
const z = (page: Page) => page.getByLabel('Z 坐标（米）', { exact: true });
const shapes = (page: Page) => page.getByRole('region', { name: '会场平面', exact: true }).locator('[data-venue-entity]');
const revision = (page: Page, value: number) => expect(page.getByText(`已确认 · 修订 ${value}`, { exact: true })).toBeVisible();

async function connect(page: Page, actor = 'editor') {
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact: true }).fill(actor);
  await page.getByLabel('服务密码', { exact: true }).fill(`${actor}-local`);
  await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A');
}
async function scene(page: Page) {
  await connect(page);
  const name = `连续放置-${crypto.randomUUID().slice(0, 8)}`;
  await button(page, '新建房间').click(); await page.getByLabel('房间名称', { exact: true }).fill(name);
  await button(page, '预览房间').click(); await button(page, '确认保存').click(); await revision(page, 1);
  await button(page, '物品库').click();
  // Element Plus的可见文字承载鼠标命中，装饰span覆盖透明原生input；按用户可见入口点击。
  await page.getByText('连续放置同类对象', { exact: true }).click();
  await expect(toggle(page)).toBeChecked();
  await button(page, '圆桌 10 席').click();
  return name;
}
async function place(page: Page, px: number, pz: number) {
  await x(page).fill(String(px)); await z(page).fill(String(pz));
  await button(page, '预览放置').click(); await button(page, '确认保存').click();
  await expect(x(page)).toHaveValue(''); await expect(z(page)).toHaveValue('');
}

test('paused 3D placement counts only confirmed facts until an explicit numeric preview exists', async ({ page, context }, info) => {
  await page.setViewportSize({ width:1280, height:720 });
  const prototype = await context.newPage();
  await prototype.setViewportSize({ width:1280, height:720 });
  await createRoom(prototype);
  await openLibrary(prototype);
  await prototype.locator('.catalog-item').filter({ hasText:'圆桌' }).click();
  await button(prototype, '3D').click();
  await expect(prototype.getByRole('status').filter({ hasText:'放置已暂停' })).toBeVisible();
  await expect(prototype.locator('.room-three canvas')).toHaveAttribute('data-render-token', /.+/);
  await prototype.screenshot({ path:info.outputPath('prototype-paused-placement.png'), animations:'disabled' });
  await prototype.close();
  await scene(page);
  await x(page).fill('5'); await z(page).fill('4');
  await button(page, '3D').click();
  const three = page.locator('canvas[aria-label="会场3D观察画布"]');
  await expect(page.getByText('放置已暂停 · 返回2D继续', { exact: true })).toBeVisible();
  const pause = page.getByRole('region', { name:'画布放置暂停', exact:true });
  await expect(pause.getByRole('button', { name:'结束放置' })).toBeVisible();
  await expect(page.locator('.editor-status')).toHaveText('返回 2D 继续放置，或结束本次放置。');
  const library = page.getByRole('region', { name:'物品库预设', exact:true });
  await expect(library.getByRole('button', { name:'大屏 0 席', exact:true })).toBeDisabled();
  await expect(library.getByRole('button', { name:'圆桌 10 席', exact:true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('textbox', { name:'搜索物品', exact:true })).toBeEnabled();
  await expect(x(page)).toHaveCount(0);
  await expect(button(page, '预览放置')).toHaveCount(0);
  await page.screenshot({ path:info.outputPath('paused-preset-library.png'), animations:'disabled' });
  await expect(three).toHaveAttribute('data-object-count', '0');
  await expect(three).toHaveAttribute('data-seat-count', '0');
  await expect(page.getByText('候选待确认', { exact: true })).toHaveCount(0);
  await revision(page, 1);
  await button(page, '返回 2D 继续放置').click();
  await expect(x(page)).toBeFocused();
  await expect(page.locator('.editor-status')).toContainText('单击画布创建');
  await expect(x(page)).toHaveValue('5'); await expect(z(page)).toHaveValue('4');
  await button(page, '3D').click();
  await button(page, '专注画布').click();
  await expect(pause.getByRole('button', { name:'结束放置' })).toBeInViewport({ ratio:1 });
  await pause.getByRole('button', { name:'返回 2D 继续放置' }).press('Enter');
  await expect(page.getByRole('region', { name:'会场平面', exact:true })).toBeFocused();
  await expect(x(page)).toBeHidden();
  await expect(pause).toHaveCount(0);
  await revision(page, 1);
  await page.screenshot({ path:info.outputPath('paused-placement-resumed-focus.png'), animations:'disabled' });
  await button(page, '退出专注').click();
  await expect(x(page)).toHaveValue('5');
  await expect(z(page)).toHaveValue('4');
  await button(page, '预览放置').click(); await button(page, '3D').click();
  await expect(three).toHaveAttribute('data-object-count', '1');
  await expect(three).toHaveAttribute('data-seat-count', '10');
  await expect(page.getByText('候选待确认', { exact: true })).toBeVisible();
  await button(page, '取消预览').click();
  await expect(three).toHaveAttribute('data-object-count', '0');
  await expect(three).toHaveAttribute('data-seat-count', '0');
  await button(page, '专注画布').click();
  const finish = pause.getByRole('button', { name:'结束放置' });
  await finish.press('Enter');
  await expect(pause).toHaveCount(0);
  await expect(button(page, '3D')).toBeFocused();
  await expect(three).toHaveAttribute('data-object-count', '0');
  await revision(page, 1);
  await page.screenshot({ path:info.outputPath('paused-placement-ended-focus.png'), animations:'disabled' });
});

test('continuous placements have independent persisted identities and one-step undo', async ({ page, context }) => {
  const name = await scene(page);
  await place(page, 5, 4); await revision(page, 2);
  const original = await shapes(page).getAttribute('data-venue-entity');
  await expect(button(page, '预览放置')).toBeDisabled();
  await place(page, 11, 8); await revision(page, 3);
  const ids = await shapes(page).evaluateAll(items => items.map(item => item.getAttribute('data-venue-entity')));
  expect(new Set(ids).size).toBe(2); expect(ids).toContain(original);
  await button(page, '结束放置').click();
  await page.getByRole('button', { name: /^撤销：/ }).click(); await revision(page, 4);
  await expect(shapes(page)).toHaveCount(1); await expect(shapes(page)).toHaveAttribute('data-venue-entity', original!);
  const viewer = await context.newPage(); await connect(viewer, 'viewer');
  await viewer.getByRole('button').filter({ hasText: name }).click(); await revision(viewer, 4);
  await expect(shapes(viewer)).toHaveCount(1); await expect(toggle(viewer)).toHaveCount(0);
  await viewer.close();
});

test('uncertain placement cannot change mode or end and retry uses exactly the original command', async ({ page }, info) => {
  await page.setViewportSize({ width:1280, height:720 });
  await scene(page);
  const canvas = page.getByRole('region', { name:'会场平面', exact:true });
  const canvasBounds = await canvas.boundingBox();
  const bodies: string[] = []; let dropped = false;
  await page.route('**/commands', async route => {
    if (route.request().postDataJSON()?.type !== 'PlaceObject') { await route.continue(); return; }
    bodies.push(route.request().postData()!);
    if (!dropped) { dropped = true; await route.fetch(); await route.abort('connectionfailed'); }
    else await route.continue();
  });
  await x(page).fill('5'); await z(page).fill('4'); await button(page, '预览放置').click();
  await expect(toggle(page)).toBeDisabled(); await button(page, '确认保存').click();
  const overlay = page.getByRole('region', { name:'画布候选确认' });
  await expect(overlay.getByRole('heading', { name:'保存结果待确认' })).toBeFocused();
  for (const area of ['.workspace-heading', '.inspector', '.editor-status']) {
    await expect(page.locator(area)).toContainText('保存结果待查回');
  }
  await expect(page.getByText('预览 · 尚未保存', { exact:true })).toHaveCount(0);
  const placementNote = page.locator('.placement-note');
  await expect(placementNote).toHaveText('先查回结果，或使用原命令重试。');
  await expect(overlay.getByRole('button', { name:'查回命令结果' })).toBeInViewport({ ratio:1 });
  await expect(overlay.getByRole('button', { name:'使用原命令重试' })).toBeInViewport({ ratio:1 });
  await expect(overlay.getByRole('button', { name:'取消预览' })).toHaveCount(0);
  await revision(page, 1);
  expect(await canvas.boundingBox()).toEqual(canvasBounds);
  await expect(button(page, '结束放置')).toBeDisabled(); await expect(toggle(page)).toBeDisabled();
  await page.screenshot({ path:info.outputPath('production-placement-unknown-1280.png'), animations:'disabled' });
  await page.keyboard.press('Escape');
  await expect(overlay).toBeVisible();
  await button(page, '使用原命令重试').click(); await revision(page, 2);
  expect(bodies).toHaveLength(2); expect(bodies[1]).toBe(bodies[0]);
  await expect(shapes(page)).toHaveCount(1); await expect(x(page)).toHaveValue('');
  await expect(placementNote).toContainText('Esc 或结束放置退出');
  await expect(toggle(page)).toBeEnabled(); await button(page, '结束放置').click();
});

test('stale next placement keeps input until explicit reload and requires a new preview', async ({ page, context }) => {
  const name = await scene(page); await place(page, 5, 4);
  const peer = await context.newPage(); await connect(peer);
  await peer.getByRole('button').filter({ hasText: name }).click();
  await button(peer, '调整房间').click(); await peer.getByLabel('房间宽度', { exact: true }).fill('20');
  await button(peer, '预览房间').click(); await button(peer, '确认保存').click(); await revision(peer, 3);
  await x(page).fill('10'); await z(page).fill('8'); await button(page, '预览放置').click();
  await button(page, '确认保存').click(); await expect(button(page, '加载最新修订并保留输入')).toBeVisible();
  await expect(toggle(page)).toBeDisabled(); await expect(x(page)).toHaveValue('10');
  await expect(page.locator('.placement-note')).toHaveText('先加载最新修订，再核对当前输入。');
  await button(page, '加载最新修订并保留输入').click(); await revision(page, 3);
  await expect(x(page)).toHaveValue('10'); await expect(shapes(page)).toHaveCount(1);
  await button(page, '预览放置').click(); await button(page, '确认保存').click(); await revision(page, 4);
  await expect(shapes(page)).toHaveCount(2); await expect(x(page)).toHaveValue(''); await peer.close();
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`continuous mode keeps the canvas stable and cancellation safe at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport); await scene(page);
    const canvas = page.getByRole('region', { name: '会场平面', exact: true });
    const before = await canvas.boundingBox();
    await place(page, 5, 4); await revision(page, 2);
    expect(await canvas.boundingBox()).toEqual(before);
    await x(page).fill('17.99'); await z(page).fill('4');
    await expect(button(page, '预览放置')).toBeDisabled();
    await expect(shapes(page)).toHaveCount(1);
    await x(page).fill('10'); await button(page, '预览放置').click();
    await page.keyboard.press('Escape'); await expect(x(page)).toHaveValue('10');
    await expect(shapes(page)).toHaveCount(1); await revision(page, 2);
    await canvas.focus(); await page.keyboard.press('Escape');
    await expect(x(page)).toHaveCount(0); await revision(page, 2);
    expect(await canvas.boundingBox()).toEqual(before);
  });
}
