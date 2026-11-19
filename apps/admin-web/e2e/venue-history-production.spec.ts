import { test, expect, type Page } from '@playwright/test';
import { pickOption, openVenueManagement } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const menu = (page: Page) => page.getByLabel('撤销历史', { exact: true });
const panel = (page: Page) => page.getByRole('group', { name: '撤销历史检查点', exact: true });
const revision = (page: Page, value: number) => expect(page.getByText(`已确认 · 修订 ${value}`, { exact: true })).toBeVisible();
const canvas = (page: Page) => page.getByRole('region', { name: '会场平面', exact: true });

async function connect(page: Page, actor = 'editor') {
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact: true }).fill(actor);
  await page.getByLabel('服务密码', { exact: true }).fill(`${actor}-local`);
  await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A');
}
async function resizeRoom(page: Page, width: number) {
  await button(page, '调整房间').click();
  await page.getByLabel('房间宽度', { exact: true }).fill(String(width));
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await expect(button(page, '调整房间')).toBeEnabled();
}
async function scene(page: Page, steps = 3) {
  await connect(page);
  const name = `历史-${crypto.randomUUID().slice(0, 8)}`;
  await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(name);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await revision(page, 1);
  for (let index = 1; index <= steps; index++) await resizeRoom(page, 18 + index);
  await revision(page, steps + 1);
  return name;
}
async function open(page: Page) {
  await menu(page).click();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByText('正在读取历史…', { exact: true })).toHaveCount(0);
}
async function checkpoint(page: Page, direction: '撤销' | '重做', steps: number) {
  await panel(page).getByRole('button', { name: `${direction} ${steps} 步：调整房间`, exact: true }).click();
}

test('multi-level restore uses one revision and persisted redo survives reopening', async ({ page }) => {
  const name = await scene(page);
  await open(page); await checkpoint(page, '撤销', 3);
  await revision(page, 5); await expect(canvas(page)).toContainText('X · 18 米');
  await open(page); await checkpoint(page, '重做', 2);
  await revision(page, 6); await expect(canvas(page)).toContainText('X · 20 米');
  await button(page, '撤销：调整房间').click(); await revision(page, 7);
  await connect(page);
  await page.getByRole('button', { name: `${name} 修订 7`, exact: true }).click();
  await open(page);
  await expect(panel(page).getByRole('button', { name: '重做 2 步：调整房间', exact: true })).toBeVisible();
  await expect(canvas(page)).toContainText('X · 19 米');
});

test('dirty input and readonly history remain readable without restoration writes', async ({ page, context }) => {
  const name = await scene(page);
  await button(page, '调整房间').click();
  await page.getByLabel('房间宽度', { exact: true }).fill('22');
  await open(page);
  await expect(panel(page).getByRole('button', { name: '撤销 3 步：调整房间', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('房间宽度', { exact: true })).toHaveValue('22');
  await revision(page, 4);
  const viewer = await context.newPage(); await connect(viewer, 'viewer');
  await viewer.getByRole('button', { name: `${name} 修订 4`, exact: true }).click();
  const writes: string[] = [];
  viewer.on('request', request => { if (request.method() === 'POST') writes.push(request.url()); });
  await open(viewer);
  await expect(panel(viewer)).toContainText('当前活动只读');
  await expect(panel(viewer).getByRole('button', { name: '撤销 1 步：调整房间', exact: true })).toBeDisabled();
  expect(writes).toEqual([]);
  await viewer.close();
});

test('late history metadata cannot reopen or populate a different draft', async ({ page }) => {
  await scene(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/history?**', async route => { await gate; await route.continue(); });
  await menu(page).click();
  await expect(panel(page)).toContainText('正在读取历史…');
  await openVenueManagement(page); await button(page, '草稿').click(); await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(`新历史-${crypto.randomUUID().slice(0, 8)}`);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await revision(page, 1);
  release(); await page.unrouteAll({ behavior: 'wait' });
  await expect(panel(page)).toBeHidden();
  await open(page);
  await expect(panel(page)).toContainText('还没有场景操作');
  await expect(panel(page).getByRole('button', { name: /^撤销/ })).toHaveCount(0);
});

test('stale read needs explicit baseline reload and stale restore cannot retarget a peer edit', async ({ page, context }) => {
  const name = await scene(page);
  const peer = await context.newPage(); await connect(peer);
  await peer.getByRole('button', { name: `${name} 修订 4`, exact: true }).click();
  await resizeRoom(peer, 25); await revision(peer, 5);
  await open(page);
  await expect(panel(page).getByRole('alert')).toContainText('草稿已变化');
  await revision(page, 4);
  await page.keyboard.press('Escape');
  await button(page, '加载最新修订').click();
  await revision(page, 5);
  await expect(panel(page).getByRole('button', { name: '撤销 4 步：调整房间', exact: true })).toBeVisible();
  await resizeRoom(peer, 26); await revision(peer, 6);
  await checkpoint(page, '撤销', 4);
  await expect(button(page, '加载最新修订并重新核对')).toBeVisible();
  await button(page, '加载最新修订并重新核对').click(); await revision(page, 6);
  await expect(canvas(page)).toContainText('X · 26 米');
  await peer.close();
});

test('a committed restore with a dropped reply reuses the same command after inconclusive lookup', async ({ page }) => {
  await scene(page);
  const bodies: string[] = [];
  let dropped = false;
  await page.route('**/commands', async route => {
    if (route.request().postDataJSON()?.type !== 'RestoreDraftHistory') { await route.continue(); return; }
    bodies.push(route.request().postData()!);
    if (!dropped) { dropped = true; await route.fetch(); await route.abort('connectionfailed'); }
    else await route.continue();
  });
  await open(page); await checkpoint(page, '撤销', 3);
  await expect(page.getByRole('heading', { name: '保存结果待确认', exact: true })).toBeVisible();
  await page.route('**/commands/*', route => route.fulfill({ status: 404, contentType: 'application/json', body: '{"code":"NOT_FOUND","message":"仍在处理中"}' }));
  await button(page, '查回命令结果').click();
  await expect(button(page, '使用原命令重试')).toBeEnabled();
  await button(page, '使用原命令重试').click(); await revision(page, 5);
  expect(bodies).toHaveLength(2); expect(bodies[1]).toBe(bodies[0]);
  await expect(canvas(page)).toContainText('X · 18 米');
});

test('both directions load real persisted pages and cross a snapshot read chunk atomically', async ({ page }) => {
  test.setTimeout(90000);
  await scene(page, 21);
  await open(page);
  await expect(panel(page).getByRole('button', { name: /^撤销 \d+ 步：/ })).toHaveCount(20);
  await button(page, '更早的撤销步骤').click();
  await expect(panel(page).getByRole('button', { name: /^撤销 \d+ 步：/ })).toHaveCount(21);
  await checkpoint(page, '撤销', 21); await revision(page, 23);
  await open(page); await button(page, '更多重做步骤').click();
  await checkpoint(page, '重做', 21); await revision(page, 24);
  await expect(canvas(page)).toContainText('X · 39 米');
});

test('history read failure is retryable and never claims that known history is empty', async ({ page }) => {
  await scene(page, 1);
  await page.route('**/history?**', route => route.fulfill({ status: 503, contentType: 'application/json',
    body: '{"code":"READ_FAILED","message":"合成读取失败"}' }));
  await open(page);
  await expect(panel(page).getByRole('alert')).toContainText('合成读取失败');
  await expect(panel(page).getByText('还没有场景操作，确认修改后会出现检查点。', { exact: true })).toHaveCount(0);
  await page.unroute('**/history?**');
  await button(page, '重新读取历史').click();
  await expect(panel(page).getByRole('button', { name: '撤销 1 步：调整房间', exact: true })).toBeEnabled();
  await revision(page, 2);
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`history panel does not resize the canvas and Escape restores focus at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport); await scene(page, 1);
    const size = await canvas(page).boundingBox();
    await open(page);
    const bounds = await panel(page).boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
    expect(await canvas(page).boundingBox()).toEqual(size);
    await page.setViewportSize({ width: viewport.width + 100, height: viewport.height });
    await page.setViewportSize(viewport);
    const after = await panel(page).boundingBox();
    expect(Math.abs(after!.x - bounds!.x)).toBeLessThan(1);
    await page.keyboard.press('Escape'); await expect(panel(page)).toBeHidden(); await expect(menu(page)).toBeFocused();
    await revision(page, 2);
  });
}
