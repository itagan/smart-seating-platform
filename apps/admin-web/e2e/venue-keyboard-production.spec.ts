import { expect, test, type Locator, type Page } from '@playwright/test';
import { pickOption, openVenueManagement } from './helpers';
import type { DraftState } from '../src/venue/venue-draft-api';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const canvas = (page: Page) => page.getByRole('region', { name: '会场平面', exact: true });
async function connect(page: Page, actor = 'editor') {
  await page.goto('/venue'); await page.getByLabel('服务账户', { exact: true }).fill(actor);
  await page.getByLabel('服务密码', { exact: true }).fill(`${actor}-local`);
  await button(page, '连接会场服务').click(); await pickOption(page, '当前活动', '正式版合成活动 A');
}
async function makeScene(page: Page) {
  await connect(page); const name = `键盘验收-${crypto.randomUUID().slice(0, 7)}`;
  await button(page, '新建房间').click(); await page.getByLabel('房间名称', { exact: true }).fill(name);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await button(page, '物品库').click(); await button(page, '圆桌 10 席').click();
  await button(page, '预览放置').click(); await button(page, '确认保存').click();
  await canvas(page).locator('[data-venue-entity]').click();
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  return name;
}
async function position(target: Locator) {
  const value = await target.getAttribute('transform'); const numbers = value!.match(/translate\(([-\d.]+) ([-\d.]+)\)/)!;
  return [Number(numbers[1]), Number(numbers[2])];
}
async function revision(page: Page, value: number) { await expect(page.getByText(`已确认 · 修订 ${value}`, { exact: true })).toBeVisible(); }

test('keyboard hold freezes step and identity, saves once on release and undoes once', async ({ page }) => {
  await makeScene(page); const shape = canvas(page).locator('[data-venue-entity]');
  const id = await shape.getAttribute('data-venue-entity'), before = await position(shape), size = await canvas(page).boundingBox();
  const requests: string[] = []; page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/commands')) requests.push(request.postData()!); });
  await canvas(page).focus(); await page.keyboard.down('ArrowRight'); await page.keyboard.down('ArrowRight');
  await page.keyboard.down('Shift'); await page.keyboard.down('ArrowRight'); await page.keyboard.up('Shift');
  expect(await position(shape)).toEqual(before); await revision(page, 2);
  expect(await position(canvas(page).locator(`[data-nudge-entity="${id}"]`))).toEqual([before[0]! + .3, before[1]]);
  expect(await canvas(page).boundingBox()).toEqual(size); expect(requests).toHaveLength(0);
  await page.keyboard.up('ArrowRight'); await revision(page, 3);
  expect(requests).toHaveLength(1); expect(JSON.parse(requests[0]!)).toMatchObject({ type: 'TransformObject', entityId: id, baseRevision: 2 });
  await expect(shape).toHaveAttribute('data-venue-entity', id!);
  await page.getByRole('button', { name: /^撤销：/ }).click(); await revision(page, 4);
  expect(await position(shape)).toEqual(before);
  await canvas(page).focus(); await page.keyboard.down('Shift'); await page.keyboard.press('ArrowDown'); await page.keyboard.up('Shift');
  await revision(page, 5); expect(await position(shape)).toEqual([before[0], before[1]! + 1]);
});

for (const interruption of ['escape', 'history', 'blur', 'focus', 'resize', 'view', 'hidden', 'dialog'] as const) {
  test(`keyboard ${interruption} cancels the preview and late release cannot save`, async ({ page }) => {
    await makeScene(page); const shape = canvas(page).locator('[data-venue-entity]'), before = await position(shape);
    await canvas(page).focus(); await page.keyboard.down('ArrowRight');
    await expect(canvas(page).locator('[data-keyboard-preview]')).toBeVisible();
    if (interruption === 'escape') await page.keyboard.press('Escape');
    if (interruption === 'history') await page.keyboard.press('Control+z');
    // 事件模拟只覆盖取消状态机；不冒充真实设备输入/窗口切换资格。
    if (interruption === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    if (interruption === 'focus') await button(page, '3D').focus();
    if (interruption === 'resize') await page.setViewportSize({ width: 1366, height: 768 });
    if (interruption === 'view') { await button(page, '3D').click(); await button(page, '2D').click(); }
    if (interruption === 'hidden') await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    if (interruption === 'dialog') { await openVenueManagement(page); await button(page, '空间检查报告').click(); }
    await page.keyboard.up('ArrowRight');
    if (interruption === 'hidden') await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange'));
    });
    if (interruption === 'dialog') await button(page, '返回画布').click();
    await revision(page, 2); expect(await position(shape)).toEqual(before);
    await expect(canvas(page).locator('[data-keyboard-preview]')).toHaveCount(0);
    await expect(shape).toHaveClass(/selected/);
    await page.getByRole('button', { name: /^撤销：/ }).click();
    await expect(canvas(page).locator('[data-venue-entity]')).toHaveCount(0);
  });
}

test('mixed keyboard move is atomic, and rejected range does not consume history', async ({ page }) => {
  await makeScene(page); await button(page, '物品库').click(); await button(page, '讲台 0 席').click();
  await page.getByLabel('X 坐标（米）', { exact: true }).fill('12');
  await button(page, '预览放置').click(); await button(page, '确认保存').click();
  const shapes = canvas(page).locator('[data-venue-entity]');
  await shapes.first().click(); await shapes.nth(1).click({ modifiers: ['Control'] });
  const before = await shapes.evaluateAll(items => items.map(item => item.getAttribute('transform')));
  await canvas(page).focus(); await page.keyboard.down('Shift'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('Shift');
  await revision(page, 4); await page.getByRole('button', { name: /^撤销：/ }).click(); await revision(page, 5);
  expect(await shapes.evaluateAll(items => items.map(item => item.getAttribute('transform')))).toEqual(before);
  await canvas(page).focus(); await page.keyboard.down('Shift');
  for (let index = 0; index < 20; index++) await page.keyboard.down('ArrowLeft');
  await page.keyboard.up('ArrowLeft'); await page.keyboard.up('Shift');
  await revision(page, 5); await expect(page.getByRole('alert')).toContainText('超出房间');
  expect(await shapes.evaluateAll(items => items.map(item => item.getAttribute('transform')))).toEqual(before);
  await expect(page.getByRole('button', { name: /^重做：/ })).toBeEnabled();
});

test('inputs, dirty forms, 3D and readonly accounts never start keyboard edits', async ({ page, context }) => {
  const name = await makeScene(page); const shape = canvas(page).locator('[data-venue-entity]'), before = await position(shape);
  await button(page, '编辑属性').click(); await page.getByLabel('物品名称', { exact: true }).fill('未保存名称');
  await page.getByLabel('物品名称', { exact: true }).press('ArrowRight');
  await canvas(page).focus(); await page.keyboard.press('ArrowRight');
  await revision(page, 2); await expect(page.getByLabel('物品名称', { exact: true })).toHaveValue('未保存名称');
  await button(page, '还原并退出').click(); await button(page, '3D').click(); await button(page, '3D').press('ArrowRight');
  await revision(page, 2); await button(page, '2D').click(); expect(await position(shape)).toEqual(before);
  const viewer = await context.newPage(); await connect(viewer, 'viewer'); await button(viewer, `${name} 修订 2`).click();
  const readonlyShape = canvas(viewer).locator('[data-venue-entity]'); await readonlyShape.click();
  await canvas(viewer).focus(); await viewer.keyboard.press('ArrowRight'); await revision(viewer, 2);
  expect(await position(readonlyShape)).toEqual(before); await expect(canvas(viewer).locator('[data-keyboard-preview]')).toHaveCount(0);
  await viewer.close();
});

test('locked HTTP fixture rejects keyboard before any write request', async ({ page }) => {
  const name = await makeScene(page);
  // 仅修改读取响应以覆盖前端锁定分支；此夹具不作为真实数据库锁定资格证据。
  await page.route(/\/scene-drafts\/[^/?]+$/, async route => {
    if (route.request().method() !== 'GET') { await route.continue(); return; }
    const response = await route.fetch(); const state = await response.json() as DraftState;
    await route.fulfill({ response, json: { ...state, document: { ...state.document,
      entities: state.document.entities.map(entity => ({ ...entity, locked: true })) } } });
  });
  await openVenueManagement(page); await button(page, '草稿').click();
  await button(page, `${name} 修订 2`).click();
  const shape = canvas(page).locator('[data-venue-entity]'); await shape.click(); const before = await position(shape);
  const writes: string[] = []; page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/commands')) writes.push(request.url()); });
  await canvas(page).focus(); await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('alert')).toContainText('物品已锁定');
  expect(await position(shape)).toEqual(before); expect(writes).toEqual([]);
  await revision(page, 2); await expect(canvas(page).locator('[data-keyboard-preview]')).toHaveCount(0);
});

test('shortcut help cancels a held gesture, traps focus and returns to its trigger', async ({ page }) => {
  await makeScene(page); const shape = canvas(page).locator('[data-venue-entity]'), before = await position(shape);
  await canvas(page).focus(); await page.keyboard.down('ArrowRight');
  await expect(canvas(page).locator('[data-keyboard-preview]')).toBeVisible();
  await button(page, '快捷键').click(); await page.keyboard.up('ArrowRight');
  const dialog = page.getByRole('dialog', { name: '会场编辑快捷键', exact: true });
  await expect(dialog).toBeVisible(); await revision(page, 2);
  expect(await position(shape)).toEqual(before);
  await expect(dialog).toContainText('首次按方向键时同时按 Shift');
  await expect(dialog).toContainText('打开复制参数，预览后确认才保存');
  await page.keyboard.press('Control+z'); await page.keyboard.press('Delete'); await page.keyboard.press('ArrowRight');
  await revision(page, 2); await expect(shape).toHaveCount(1);
  await button(page, '关闭快捷键说明').focus(); await page.keyboard.press('Tab');
  expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  await expect(button(page, '快捷键')).toBeFocused();
  await button(page, '快捷键').click(); await button(page, '关闭快捷键说明').click();
  await expect(button(page, '快捷键')).toBeFocused();
});

test('keyboard release fences a peer revision and keeps the rejected pose for explicit review', async ({ page, context }) => {
  const name = await makeScene(page); const peer = await context.newPage(); await connect(peer);
  await button(peer, `${name} 修订 2`).click(); await canvas(peer).locator('[data-venue-entity]').click();
  await button(peer, '编辑属性').click(); await peer.getByLabel('X 坐标（米）', { exact: true }).fill('8');
  await button(peer, '预览修改').click(); await button(peer, '确认保存').click(); await revision(peer, 3);
  const shape = canvas(page).locator('[data-venue-entity]'), before = await position(shape);
  await canvas(page).focus(); await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('alert')).toContainText('草稿已变化'); await revision(page, 2);
  expect(await position(shape)).toEqual(before);
  await button(page, '加载最新修订并保留输入').click(); await revision(page, 3);
  expect(await position(shape)).toEqual([8, before[1]]);
  await expect(page.getByLabel('X 坐标（米）', { exact: true })).toHaveValue(String(before[0]! + .1));
  await expect(button(page, '确认保存')).toHaveCount(0);
  await button(page, '还原并退出').click(); await revision(page, 3); await peer.close();
});
