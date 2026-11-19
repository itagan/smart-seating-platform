import { expect, test, type Page } from '@playwright/test';
import { pickOption } from './helpers';
test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const canvas = (page: Page) => page.getByRole('region', { name: '会场平面', exact: true });
async function room(page: Page, large = false) {
  await page.goto('/venue'); await page.getByLabel('服务账户', { exact: true }).fill('editor');
  await page.getByLabel('服务密码', { exact: true }).fill('editor-local'); await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A'); await button(page, '新建房间').click();
  const name = `命中验收-${crypto.randomUUID().slice(0, 6)}`;
  await page.getByLabel('房间名称', { exact: true }).fill(name);
  if (large) {
    await page.getByLabel('房间宽度', { exact: true }).fill('160'); await page.getByLabel('房间进深', { exact: true }).fill('160');
  }
  await button(page, '预览房间').click(); await button(page, '确认保存').click(); await button(page, '物品库').click(); return name;
}
async function clickWorld(page: Page, x: number, z: number) {
  const point = await canvas(page).locator(':scope > svg').evaluate((node, p) => {
    const value = new DOMPoint(p.x, p.z).matrixTransform((node as SVGSVGElement).getScreenCTM()!); return { x: value.x, y: value.y };
  }, { x, z }); await page.mouse.click(point.x, point.y);
}
test('narrow U outer contours accept pixel tolerance but the hollow remains empty after zoom', async ({ page }) => {
  await room(page, true); await button(page, 'U 型 8 席').click();
  await button(page, '预览放置').click(); await button(page, '确认保存').click();
  const shape = canvas(page).locator('[data-venue-entity]'), id = await shape.getAttribute('data-venue-entity');
  await clickWorld(page, 80 - 1.325 - .3, 80); await expect(shape).toHaveClass(/selected/);
  await clickWorld(page, 80, 80); await expect(shape).not.toHaveClass(/selected/);
  await button(page, '放大画布').click(); await clickWorld(page, 80 - 1.325 - .3, 80); await expect(shape).toHaveClass(/selected/);
  await expect(shape).toHaveAttribute('data-venue-entity', id!);
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
});
test('confirmed glyphs expose keyboard selection and nudge without starting space pan', async ({ page, context }) => {
  const name = await room(page); await button(page, '圆桌 10 席').click(); await button(page, '预览放置').click(); await button(page, '确认保存').click();
  const shape = canvas(page).locator('[data-venue-entity]'); await expect(shape).toHaveAttribute('role', 'button');
  await expect(shape).toHaveAttribute('tabindex', '0'); await expect(shape).toHaveAccessibleName(/圆桌.*10席/);
  await canvas(page).focus(); await page.keyboard.press('Tab'); await expect(shape).toBeFocused();
  await page.keyboard.press('Enter'); await expect(shape).toHaveAttribute('aria-pressed', 'true');
  await expect(shape.locator('[data-focus-ring]')).toBeVisible();
  await expect(shape.locator('[data-focus-ring]')).toHaveAttribute('vector-effect', 'non-scaling-stroke');
  expect(await shape.evaluate(node => getComputedStyle(node).outlineStyle)).toBe('none');
  await page.keyboard.down('Control'); await page.keyboard.down('Space'); await page.keyboard.down('Space');
  await expect(shape).toHaveAttribute('aria-pressed', 'false'); await page.keyboard.up('Space'); await page.keyboard.up('Control');
  await page.keyboard.press('Enter'); await expect(shape).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Space'); await expect(button(page, '平移画布')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('ArrowRight'); await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
  await page.getByLabel('物品名称', { exact: true }).fill('未提交名称'); await expect(shape).not.toHaveAttribute('tabindex', '0');
  await button(page, '还原并退出').click(); await button(page, '两点测量').click();
  await expect(shape).not.toHaveAttribute('tabindex', '0'); await canvas(page).press('ArrowRight');
  await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
  await canvas(page).press('Escape'); await expect(shape).toHaveAttribute('tabindex', '0');
  const viewer = await context.newPage(); await viewer.goto('/venue');
  await viewer.getByLabel('服务账户', { exact: true }).fill('viewer'); await viewer.getByLabel('服务密码', { exact: true }).fill('viewer-local');
  await button(viewer, '连接会场服务').click(); await pickOption(viewer, '当前活动', '正式版合成活动 A');
  await button(viewer, `${name} 修订 3`).click(); const readonlyShape = canvas(viewer).locator('[data-venue-entity]');
  const before = await readonlyShape.getAttribute('transform');
  await canvas(viewer).focus(); await viewer.keyboard.press('Tab'); await expect(readonlyShape).toBeFocused();
  await viewer.keyboard.press('Enter'); await expect(readonlyShape).toHaveAttribute('aria-pressed', 'true');
  await viewer.keyboard.press('ArrowRight'); expect(await readonlyShape.getAttribute('transform')).toBe(before);
  await expect(viewer.getByText('已确认 · 修订 3', { exact: true })).toBeVisible(); await viewer.close();
});
