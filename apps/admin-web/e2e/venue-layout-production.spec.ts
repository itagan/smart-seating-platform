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
  await expect(library.getByRole('button')).toHaveCount(25);
  await page.getByLabel('搜索物品', { exact: true }).fill('圆桌');
  await expect(library.getByRole('button')).toHaveCount(3);
  for (const name of ['圆桌 10 席','小圆桌 6 席','大宴会圆桌 12 席']) {
    await expect(library.getByRole('button', { name, exact:true })).toBeVisible();
  }
  await page.getByLabel('搜索物品', { exact: true }).fill('不存在的类型');
  await expect(library).toContainText('没有匹配的物品');
  await page.getByLabel('搜索物品', { exact: true }).fill('');
  await button(page, '圆桌 10 席').click(); await button(page, '预览放置').click();
  await expect(button(page, '长桌 8 席')).toBeDisabled();
  await expect(page.getByText('已确认 · 修订 1', { exact: true })).toBeVisible();
  await button(page, '取消预览').click();
  await expect(page.getByRole('region', { name: '会场平面', exact: true }).locator('[data-venue-entity]')).toHaveCount(0);
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`context changes keep the drawing and footer stable at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await scene(page);
    await button(page, '物品库').click(); await button(page, '圆桌 10 席').click();
    await button(page, '预览放置').click(); await button(page, '确认保存').click();
    await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
    const canvas = page.getByRole('region', { name: '会场平面', exact: true });
    const dimensions = await canvas.boundingBox();
    const footer = page.locator('.editor-status');
    const footerBounds = await footer.boundingBox();
    expect(footerBounds?.x).toBe(0);
    expect(footerBounds?.width).toBe(viewport.width);
    expect(footerBounds!.y + footerBounds!.height).toBe(viewport.height);
    await canvas.locator('[data-venue-entity]').click();
    await expect(page.getByRole('heading', { level: 2, name: /^圆桌/ })).toBeVisible();
    expect(await canvas.boundingBox()).toEqual(dimensions);

    await page.getByLabel('X 坐标（米）', { exact: true }).fill('9.5');
    expect(await canvas.boundingBox()).toEqual(dimensions);
    await button(page, '预览修改').click();
    await expect(page.getByText('候选待确认', { exact: true })).toBeVisible();
    expect(await canvas.boundingBox()).toEqual(dimensions);
    await button(page, '取消预览').click();
    await expect(page.getByLabel('X 坐标（米）', { exact: true })).toHaveValue('9.5');
    expect(await canvas.boundingBox()).toEqual(dimensions);
    await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  });
}

test('room summary undoes the confirmed action through scene history', async ({ page }) => {
  await scene(page);
  const undo = button(page, '撤销上次场景操作');
  await expect(undo).toBeDisabled();
  await button(page, '调整房间').click();
  await page.getByLabel('房间宽度', { exact: true }).fill('19');
  await button(page, '预览房间').click();
  await button(page, '确认保存').click();
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await undo.click();
  await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
  await expect(undo).toBeDisabled();
  await expect(button(page, '重做：调整房间')).toBeEnabled();
});
