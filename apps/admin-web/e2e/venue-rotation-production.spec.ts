import { expect, test, type Page } from '@playwright/test';
import { pickOption } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const canvas = (page: Page) => page.getByRole('region', { name: '会场平面', exact: true });
const handle = (page: Page) => canvas(page).getByRole('button', { name: '拖动旋转选中对象', exact: true });
const shape = (page: Page) => canvas(page).locator('[data-venue-entity]');
async function scene(page: Page) {
  await page.goto('/venue'); await page.getByLabel('服务账户', { exact: true }).fill('editor');
  await page.getByLabel('服务密码', { exact: true }).fill('editor-local'); await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A'); await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(`旋转验收-${crypto.randomUUID().slice(0, 7)}`);
  await button(page, '预览房间').click(); await button(page, '确认保存').click(); await button(page, '物品库').click();
  await button(page, '长桌 8 席').click(); await button(page, '预览放置').click(); await button(page, '确认保存').click();
  await shape(page).click(); await expect(handle(page)).toBeVisible();
}
async function at(page: Page, x: number, z: number) {
  return canvas(page).locator(':scope > svg').evaluate((node, point) => {
    const value = new DOMPoint(point.x, point.z).matrixTransform((node as SVGSVGElement).getScreenCTM()!);
    return { x: value.x, y: value.y };
  }, { x, z });
}
async function rotate(page: Page, x = 11, z = 6.25) {
  const hit = (await handle(page).locator('.hit').boundingBox())!;
  await page.mouse.move(hit.x + hit.width / 2, hit.y + hit.height / 2); await page.mouse.down();
  const point = await at(page, x, z); await page.mouse.move(point.x, point.y, { steps: 5 });
  await expect(canvas(page).locator('g.preview')).toHaveCount(1);
}

test('rotation only previews until release, keeps identities and undoes as one edit after zoom', async ({ page }) => {
  await scene(page); const before = await shape(page).getAttribute('transform');
  const id = await shape(page).getAttribute('data-venue-entity');
  const keys = await canvas(page).locator('[data-label-kind="seat"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-label-key')));
  await button(page, '放大画布').click(); await rotate(page);
  expect(await shape(page).getAttribute('transform')).toBe(before);
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await expect(canvas(page).locator('g.preview')).toHaveAttribute('transform', /rotate\(90/);
  await page.mouse.up(); await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
  await expect(shape(page)).toHaveAttribute('transform', /rotate\(90/); await expect(shape(page)).toHaveAttribute('data-venue-entity', id!);
  expect(await canvas(page).locator('[data-label-kind="seat"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-label-key')))).toEqual(keys);
  await page.getByRole('button', { name: /^撤销：/ }).click();
  await expect(page.getByText('已确认 · 修订 4', { exact: true })).toBeVisible();
  await expect(shape(page)).toHaveAttribute('transform', before!);
});

test('size annotation avoids the upper rotation handle and moves above when the lower edge is clipped', async ({ page }, info) => {
  await scene(page);
  const label = canvas(page).locator('[data-selection-dimensions]');
  const svg = canvas(page).locator(':scope > svg');
  const currentView = await svg.getAttribute('viewBox');
  const labelZ = Number(await label.getAttribute('y'));
  // 手柄在上侧时尺寸优先放在下侧，向下平移到下沿才应触发换边。
  expect(labelZ).toBeGreaterThan(6.25);
  const moveDown = await svg.evaluate((node, z) => {
    const surface = node as SVGSVGElement;
    const view = surface.viewBox.baseVal;
    return (view.y + view.height - z) * surface.getScreenCTM()!.d + 4;
  }, labelZ);
  const start = (await svg.boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height * 0.25);
  await page.mouse.down({ button:'middle' });
  await page.mouse.move(start.x + start.width / 2, start.y + start.height * 0.25 + moveDown, { steps:6 });
  await page.mouse.up({ button:'middle' });
  await expect(svg).not.toHaveAttribute('viewBox', currentView!);
  await expect(label).toBeVisible();
  expect(Number(await label.getAttribute('y'))).toBeLessThan(6.25);
  const visible = await label.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const surface = element.closest('svg')!.getBoundingClientRect();
    return bounds.top >= surface.top && bounds.bottom <= surface.bottom
      && bounds.left >= surface.left && bounds.right <= surface.right;
  });
  expect(visible).toBe(true);
  await expect(page.getByText('已确认 · 修订 2', { exact:true })).toBeVisible();
  await page.screenshot({ path:info.outputPath('production-dimensions-edge.png'), animations:'disabled' });
});

test('Shift quantizes the absolute target and keyboard activation consumes repeat without space pan', async ({ page }) => {
  await scene(page); await page.keyboard.down('Shift'); await rotate(page, 10, 4.25);
  await expect(canvas(page).locator('g.preview')).toHaveAttribute('transform', /rotate\(29\.999|rotate\(30/);
  await page.mouse.up(); await page.keyboard.up('Shift');
  await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
  await handle(page).focus(); await page.keyboard.down('Space'); await page.keyboard.down('Space');
  await expect(page.getByText('已确认 · 修订 4', { exact: true })).toBeVisible();
  await expect(handle(page)).toBeFocused(); await page.keyboard.down('Space'); await page.keyboard.up('Space');
  await expect(shape(page)).toHaveAttribute('transform', /rotate\(14\.999|rotate\(15/);
  await expect(button(page, '平移画布')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByLabel('物品名称', { exact: true })).toBeVisible();
});

for (const reason of ['escape', 'history', 'blur', 'focus', 'resize', 'view'] as const) {
  test(`rotation ${reason} cancels ownership and late release cannot commit`, async ({ page }) => {
    await scene(page); const before = await shape(page).getAttribute('transform'); await rotate(page);
    if (reason === 'escape') await page.keyboard.press('Escape');
    if (reason === 'history') await page.keyboard.press('Control+z');
    if (reason === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    if (reason === 'focus') await button(page, '快捷键').focus();
    if (reason === 'resize') await page.setViewportSize({ width: 1366, height: 768 });
    if (reason === 'view') {
      // DOM点击切换视图，保留按住的指针；不读取或修改Vue内部状态。
      await button(page, '3D').dispatchEvent('click');
      await expect(page.locator('canvas[aria-label="会场3D观察画布"]')).toBeVisible();
    }
    await page.mouse.up();
    if (reason === 'view') await button(page, '2D').click();
    await expect(canvas(page).locator('g.preview')).toHaveCount(0);
    await expect(shape(page)).toHaveAttribute('transform', before!);
    await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  });
}

test('center ambiguity is rejected and measurement/candidate states remove the handle', async ({ page }) => {
  await scene(page); await rotate(page, 9, 6.25);
  await expect(canvas(page)).toContainText('指针过于靠近旋转中心'); await page.mouse.up();
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await button(page, '两点测量').click(); await expect(handle(page)).toHaveCount(0);
  await canvas(page).press('Escape'); await expect(handle(page)).toBeVisible();
  await page.getByLabel('物品名称', { exact: true }).fill('未提交名称'); await expect(handle(page)).toHaveCount(0);
  await button(page, '还原并退出').click(); await expect(handle(page)).toBeVisible();
  await page.locator('summary[aria-label="画布显示"]').click();
  await page.getByRole('checkbox', { name: '显示桌椅', exact: true }).press('Space');
  await expect(handle(page)).toHaveCount(0); await page.locator('summary[aria-label="画布显示"]').press('Escape');
  await button(page, '显示所选物品分类').click(); await expect(handle(page)).toBeVisible();
  await button(page, '平移画布').click(); await expect(handle(page)).toHaveCount(0);
  await canvas(page).press('Escape'); await expect(handle(page)).toBeVisible();
});

test('real readonly account can select but never receives a rotation handle', async ({ page, context }) => {
  await scene(page); const name = await page.getByRole('heading', { level: 1 }).innerText();
  const viewer = await context.newPage(); await viewer.goto('/venue');
  await viewer.getByLabel('服务账户', { exact: true }).fill('viewer');
  await viewer.getByLabel('服务密码', { exact: true }).fill('viewer-local'); await button(viewer, '连接会场服务').click();
  await pickOption(viewer, '当前活动', '正式版合成活动 A'); await button(viewer, `${name} 修订 2`).click();
  await shape(viewer).click(); await expect(shape(viewer)).toHaveClass(/selected/);
  await expect(handle(viewer)).toHaveCount(0); await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await viewer.close();
});

test('out-of-room rotation rejects the whole gesture and a click alone creates no history', async ({ page }) => {
  await scene(page); await handle(page).click();
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await page.getByLabel('Z 坐标（米）', { exact: true }).fill('1.3');
  await button(page, '预览修改').click(); await button(page, '确认保存').click();
  await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
  const before = await shape(page).getAttribute('transform'); await rotate(page, 11, 1.3);
  await expect(canvas(page)).toContainText('物品或座位超出房间'); await page.mouse.up();
  await expect(page.getByRole('alert')).toContainText('物品或座位超出房间');
  await expect(shape(page)).toHaveAttribute('transform', before!);
  await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
});
