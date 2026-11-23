import { expect, test, type Page } from '@playwright/test';
import { pickOption } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const canvas = (page: Page) => page.getByRole('region', { name: '会场平面', exact: true });
const menu = (page: Page) => page.locator('summary[aria-label="画布显示"]');
async function scene(page: Page) {
  await page.goto('/venue'); await page.getByLabel('服务账户', { exact: true }).fill('editor');
  await page.getByLabel('服务密码', { exact: true }).fill('editor-local'); await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A'); await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(`显示验收-${crypto.randomUUID().slice(0, 7)}`);
  await button(page, '预览房间').click(); await button(page, '确认保存').click(); await button(page, '物品库').click();
  await button(page, '圆桌 10 席').click(); await button(page, '预览放置').click(); await button(page, '确认保存').click();
  await canvas(page).locator('[data-venue-entity]').click();
}

test('labels use real screen bounds and observation preferences never write a revision', async ({ page }) => {
  await scene(page);
  const labels = canvas(page).locator('[data-label-visible="true"]');
  await expect.poll(() => labels.count()).toBeGreaterThan(0);
  expect(await labels.count()).toBeLessThanOrEqual(11);
  const bounds = await labels.evaluateAll(nodes => nodes.map(node => {
    const glyph = node.querySelector('tspan[visibility="visible"]')!;
    const box = glyph.getBoundingClientRect(), scale = (node as SVGTextElement).getScreenCTM()!;
    return { x: box.x, y: box.y, width: box.width, height: box.height,
      font: parseFloat(getComputedStyle(glyph).fontSize) * Math.hypot(scale.a, scale.b) };
  }));
  for (const [index, box] of bounds.entries()) {
    expect([8, 11]).toContain(Math.round(box.font));
    for (const other of bounds.slice(index + 1)) expect(box.x < other.x + other.width && box.x + box.width > other.x &&
      box.y < other.y + other.height && box.y + box.height > other.y).toBe(false);
  }
  const area = await canvas(page).boundingBox();
  await menu(page).click(); await pickOption(page, '2D名称显示', '隐藏');
  await expect(canvas(page).locator('[data-label-kind="name"][data-label-visible="true"]')).toHaveCount(0);
  await pickOption(page, '2D席号显示', '隐藏'); await expect(labels).toHaveCount(0);
  await page.getByRole('checkbox', { name: '显示画布网格', exact: true }).press('Space');
  await expect(canvas(page).locator('[data-room-floor]')).toHaveAttribute('fill', '#fbfdff');
  await page.getByRole('checkbox', { name: '显示标尺与刻度', exact: true }).press('Space');
  await expect(page.getByRole('checkbox', { name: '显示标尺与刻度', exact: true })).toBeChecked();
  await expect(canvas(page).locator('g.rulers')).toBeVisible();
  await pickOption(page, '2D席号显示', '全席号压力对照'); await expect(labels).toHaveCount(10);
  await page.keyboard.press('Escape'); await expect(menu(page)).toBeFocused();
  expect(await canvas(page).boundingBox()).toEqual(area);
  await button(page, '放大画布').click(); await expect(labels).toHaveCount(10);
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
});

test('automatic seat codes use compact labels at overview and full codes close up', async ({ page }, info) => {
  await page.setViewportSize({ width:1280, height:720 });
  await scene(page);
  const seatLabels = canvas(page).locator('[data-label-kind="seat"]');
  await expect(seatLabels).toHaveCount(10);
  const compact = seatLabels.locator('tspan[data-compact-seat][visibility="visible"]');
  const full = seatLabels.locator('tspan:not([data-compact-seat])[visibility="visible"]');
  await expect.poll(() => compact.count()).toBeGreaterThan(0);
  await expect(full).toHaveCount(0);
  const firstCompact = compact.first();
  await expect(firstCompact).toHaveText(/^\d{2,4}$/);
  await expect(firstCompact).toHaveCSS('stroke', 'none');
  const originalCode = await firstCompact.locator('xpath=..').locator('title').textContent();
  expect(originalCode).toBe(`R2-${await firstCompact.textContent()}`);
  await page.screenshot({ path:info.outputPath('auto-seat-overview.png'), animations:'disabled' });
  await button(page, '定位所选').click();
  await expect.poll(() => full.count()).toBeGreaterThan(0);
  await page.screenshot({ path:info.outputPath('auto-seat-close-up.png'), animations:'disabled' });
  await button(page, '适应全场').click();
  await expect.poll(() => compact.count()).toBeGreaterThan(0);
  await expect(full).toHaveCount(0);
  await expect(page.getByText('已确认 · 修订 2', { exact:true })).toBeVisible();
});

test('automatic names leave room for complete seat codes in the mixed display mode', async ({ page }, info) => {
  await page.setViewportSize({ width:1280, height:720 });
  await scene(page);
  const name = '会场主席台前第一排礼宾接待工作人员圆桌';
  await page.getByLabel('物品名称', { exact:true }).fill(name);
  await button(page, '预览修改').click();
  await button(page, '确认保存').click();
  const tableName = canvas(page).locator('[data-label-kind="name"]');
  await expect(tableName).toHaveAttribute('data-label-visible', 'true');
  await expect(page.getByText('已确认 · 修订 3', { exact:true })).toBeVisible();

  await menu(page).focus();
  await menu(page).press('Enter');
  await pickOption(page, '2D席号显示', '全席号压力对照');
  await page.keyboard.press('Escape');
  await expect(canvas(page).locator('[data-label-kind="seat"][data-label-visible="true"]')).toHaveCount(10);
  await expect(tableName).toHaveAttribute('data-label-visible', 'false');
  await expect(page.getByText('已确认 · 修订 3', { exact:true })).toBeVisible();
  await page.screenshot({ path:info.outputPath('full-seats-auto-name.png'), animations:'disabled' });
});

test('hidden selection stays factual, cannot edit, and explicit reveal restores the stable object', async ({ page }) => {
  await scene(page);
  const shape = canvas(page).locator('[data-venue-entity]'), id = await shape.getAttribute('data-venue-entity');
  await menu(page).click(); await page.getByRole('checkbox', { name: '显示桌椅', exact: true }).press('Space');
  await expect(shape).toHaveCount(0); await page.keyboard.press('Escape');
  await expect(page.getByText('1 件物品 · 10 席', { exact: true })).toBeVisible();
  await expect(page.getByLabel('物品名称', { exact: true })).toHaveCount(0); await expect(button(page, '复制与阵列')).toBeDisabled();
  await canvas(page).focus(); await page.keyboard.press('ArrowRight');
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await button(page, '3D').click();
  const gpu = page.locator('canvas[aria-label="会场3D观察画布"]');
  await expect(gpu).toHaveAttribute('data-rendered-seat-count', '0');
  await expect(gpu).toHaveAttribute('data-seat-count', '10');
  await menu(page).click(); await expect(page.getByLabel('2D席号显示')).toHaveCount(0);
  await page.keyboard.press('Escape'); await button(page, '2D').click();
  await button(page, '显示所选物品分类').click();
  await expect(shape).toHaveAttribute('data-venue-entity', id!); await expect(shape).toHaveClass(/selected/);
  await expect(page.getByLabel('物品名称', { exact: true })).toBeEnabled();
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await canvas(page).focus(); await page.keyboard.press('Control+c');
  await menu(page).click(); await page.getByRole('checkbox', { name: '显示桌椅', exact: true }).press('Space');
  await menu(page).press('Escape'); await button(page, '返回物品列表').click();
  await canvas(page).focus(); await page.keyboard.press('Control+v');
  await expect(page.getByRole('alert')).toHaveText('复制来源分类已隐藏，请先显示来源分类再粘贴。');
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
});

test('candidate freezes all seven categories, observing labels can change, and cancellation restores editing', async ({ page }) => {
  await scene(page);
  await page.getByLabel('X 坐标（米）', { exact: true }).fill('10');
  await button(page, '预览修改').click(); await menu(page).click();
  for (const name of ['桌椅', '设备', '分区', '通道', '柱体', '禁放区', '入口'])
    await expect(page.getByRole('checkbox', { name: `显示${name}`, exact: true })).toBeDisabled();
  await pickOption(page, '2D名称显示', '隐藏');
  await page.keyboard.press('Escape'); await expect(button(page, '确认保存')).toBeVisible();
  await button(page, '取消预览').click(); await button(page, '还原并退出').click();
  await menu(page).click(); await expect(page.getByRole('checkbox', { name: '显示桌椅', exact: true })).toBeEnabled();
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
});

for (const size of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`display menu stays inside the viewport without resizing the canvas at ${size.width}×${size.height}`, async ({ page }) => {
    await page.setViewportSize(size); await scene(page);
    const before = await canvas(page).boundingBox(); await menu(page).click();
    const panel = page.locator('.venue-display-options'); await expect(panel).toBeVisible();
    const bounds = (await panel.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(size.height);
    expect(await canvas(page).boundingBox()).toEqual(before);
    await menu(page).press('Escape'); await expect(menu(page)).toBeFocused();
    await button(page, '3D').click(); await expect(page.locator('canvas[aria-label="会场3D观察画布"]')).toBeVisible();
    const trigger = (await menu(page).boundingBox())!;
    expect(trigger.x + trigger.width).toBeLessThanOrEqual(size.width - 272);
    await menu(page).click(); await expect(page.getByRole('checkbox', { name: '显示入口', exact: true })).toBeVisible();
  });
}
