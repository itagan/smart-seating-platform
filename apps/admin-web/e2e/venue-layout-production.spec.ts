import { test, expect, type Page } from '@playwright/test';
import { pickOption } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function scene(page: Page) {
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact: true }).fill('editor');
  await page.getByLabel('服务密码', { exact: true }).fill('editor-local');
  await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A');
  await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(`布局-${crypto.randomUUID().slice(0, 7)}`);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await expect(page.getByText('已确认 · 修订 1', { exact: true })).toBeVisible();
  await expect(button(page, '调整房间')).toBeEnabled();
}

test('independent panels and focus preserve dirty room input without writing a revision', async ({ page }) => {
  await scene(page); await button(page, '调整房间').click();
  await page.getByLabel('房间宽度', { exact: true }).fill('19');
  await button(page, '收起属性').click();
  await expect(page.getByRole('complementary', { name: '房间属性' })).toBeHidden();
  await button(page, '专注画布').click();
  await expect(page.getByRole('complementary', { name: '活动与会场草稿' })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(button(page, '专注画布')).toBeVisible();
  await expect(page.getByRole('complementary', { name: '房间属性' })).toBeHidden();
  await button(page, '展开属性').click();
  await expect(page.getByLabel('房间宽度', { exact: true })).toHaveValue('19');
  await expect(page.getByText('已确认 · 修订 1', { exact: true })).toBeVisible();
});

test('candidate stays reachable when the inspector is hidden in focused canvas', async ({ page }) => {
  await scene(page); await button(page, '调整房间').click();
  await page.getByLabel('房间宽度', { exact: true }).fill('19');
  await button(page, '预览房间').click();
  await button(page, '专注画布').click();
  await expect(button(page, '确认保存')).toBeVisible();
  await expect(button(page, '取消预览')).toBeVisible();
  await button(page, '取消预览').click();
  await expect(page.getByRole('complementary', { name: '房间属性' })).toBeHidden();
  await button(page, '退出专注').click();
  await expect(page.getByLabel('房间宽度', { exact: true })).toHaveValue('19');
  await expect(page.getByText('已确认 · 修订 1', { exact: true })).toBeVisible();
});

test('top observation tools use the same viewport and hide during 3D observation', async ({ page }) => {
  await scene(page);
  const top = page.locator('#production-observation-tools');
  await expect(top.getByRole('button', { name: '放大画布', exact: true })).toBeVisible();
  await button(page, '放大画布').click();
  await expect(top.getByText('125%', { exact: true })).toBeVisible();
  await button(page, '3D').click();
  await expect(top).toBeHidden();
  await button(page, '2D').click();
  await expect(top.getByText('125%', { exact: true })).toBeVisible();
  await button(page, '适应全场').click();
  await expect(top.getByText('100%', { exact: true })).toBeVisible();
  await expect(page.getByText('已确认 · 修订 1', { exact: true })).toBeVisible();
});

test('thumbnail library filters locally and cannot change a pending placement', async ({ page }) => {
  await scene(page); await button(page, '物品库').click();
  const library = page.getByRole('region', { name: '物品库预设', exact: true });
  await expect(library.getByRole('button')).toHaveCount(8);
  await page.getByLabel('搜索物品', { exact: true }).fill('圆桌');
  await expect(library.getByRole('button')).toHaveCount(1);
  await page.getByLabel('搜索物品', { exact: true }).fill('不存在的类型');
  await expect(library).toContainText('没有匹配的物品');
  await page.getByLabel('搜索物品', { exact: true }).fill('');
  await button(page, '圆桌 10 席').click(); await button(page, '预览放置').click();
  await expect(button(page, '长桌 8 席')).toBeDisabled();
  await expect(page.getByText('已确认 · 修订 1', { exact: true })).toBeVisible();
  await button(page, '取消预览').click();
  await expect(page.getByRole('region', { name: '会场平面', exact: true }).locator('[data-venue-entity]')).toHaveCount(0);
});
