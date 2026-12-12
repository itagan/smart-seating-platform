import { expect, test, type Page } from '@playwright/test';
import { addObject, createRoom, openVenueManagement, pickOption } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact:true });

/** 同一房间的八类预设落点，留出设备与桌椅边界；席数取预设的用户可见确认口径。 */
const items = [
  ['圆桌', 10, 3, 3], ['长桌', 8, 8, 3], ['U 型', 8, 13, 3],
  ['课桌式', 6, 4, 7], ['剧院式', 12, 10, 7],
  ['舞台', 0, 4, 10.5], ['大屏', 0, 10, 10.5], ['讲台', 0, 14, 10.5],
] as const;

async function connect(page: Page, actor = 'editor') {
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact:true }).fill(actor);
  await page.getByLabel('服务密码', { exact:true }).fill(`${actor}-local`);
  await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A');
}

for (const [width, height] of [[1280,720],[1366,768],[1440,900],[1920,1080]] as const) {
  test(`eight presets, shared viewing and persisted mixed scene at ${width}`, async ({ page, context }, info) => {
    await page.setViewportSize({ width, height });
    await createRoom(page);
    for (const [kind, , x, z] of items) await addObject(page, kind, x, z);
    await expect(page.getByText('8 个物品 · 44 业务席位', { exact:true })).toBeVisible();
    await expect(page.locator('#room-objects').getByRole('heading', { name:/^讲台 / })).toBeVisible();
    await page.locator('#venue-library').evaluate(element => element.scrollTo(0, 0));
    await page.screenshot({ path:info.outputPath('prototype-mixed-2d.png'), animations:'disabled' });
    await button(page, '3D').click();
    await expect(page.locator('.room-three canvas')).toBeVisible();
    await expect(page.locator('#room-objects').getByRole('heading', { name:/^讲台 / })).toBeVisible();
    await page.screenshot({ path:info.outputPath('prototype-mixed-3d.png'), animations:'disabled' });

    await connect(page);
    const name = `八类混排-${crypto.randomUUID().slice(0, 8)}`;
    await button(page, '新建房间').click();
    await page.getByLabel('房间名称', { exact:true }).fill(name);
    await button(page, '预览房间').click();
    await button(page, '确认保存').click();
    const catalog = page.getByRole('region', { name:'物品库预设' });
    await expect(catalog.getByRole('button')).toHaveCount(25);
    let revision = 1;
    let total = 0;
    for (const [kind, seats, x, z] of items) {
      await catalog.getByRole('button', { name:`${kind} ${seats} 席`, exact:true }).click();
      await page.getByLabel('X 坐标（米）', { exact:true }).fill(String(x));
      await page.getByLabel('Z 坐标（米）', { exact:true }).fill(String(z));
      await button(page, '预览放置').click();
      const pending = page.getByRole('region', { name:'画布候选确认' });
      await expect(pending).toBeVisible();
      await expect(page.getByText(`已确认 · 修订 ${revision}`, { exact:true })).toBeVisible();
      await expect(page.getByText(`${revision - 1} 件物品 · ${total} 席`, { exact:true })).toBeVisible();
      await pending.getByRole('button', { name:'确认保存' }).click();
      revision++;
      total += seats;
      await expect(page.getByText(`已确认 · 修订 ${revision}`, { exact:true })).toBeVisible();
    }
    const glyphs = page.getByRole('region', { name:'会场平面' }).locator('[data-venue-entity]');
    const ids = await glyphs.evaluateAll(items => items.map(item => item.getAttribute('data-venue-entity')).sort());
    expect(new Set(ids).size).toBe(8);
    const theaterFootprint = glyphs.locator('.theater-footprint');
    await expect(theaterFootprint).toHaveCount(1);
    await expect(theaterFootprint).toHaveCSS('pointer-events', 'none');
    await expect(page.getByText('8 件物品 · 44 席', { exact:true })).toBeVisible();
    await glyphs.last().press('Enter');
    await expect(page.getByRole('heading', { name:/^讲台 / })).toBeVisible();
    const longTableId = await page.getByRole('button', { name:/^画布物品：长桌/ }).getAttribute('data-venue-entity');
    const longTableCodes = page.getByRole('region', { name:'会场平面' })
      .locator(`[data-label-kind="seat"][data-label-key^="${longTableId}:seat:"]`);
    await expect(longTableCodes).toHaveCount(8);
    await expect.poll(() => longTableCodes.locator('[data-compact-seat][visibility="visible"]').count()).toBeGreaterThan(0);
    await expect(longTableCodes.first().locator('title')).toHaveText(/^R\d+-\d+$/);
    if (width === 1920) {
      const visibleShortCode = longTableCodes.locator('[data-compact-seat][visibility="visible"]').first();
      const pixels = await visibleShortCode.evaluate(node => {
        const matrix = (node as SVGTSpanElement).getScreenCTM()!;
        return parseFloat(getComputedStyle(node).fontSize) * Math.hypot(matrix.a, matrix.b);
      });
      expect(pixels).toBeCloseTo(11, 1);
    }
    await page.locator('.draft-list').evaluate(element => element.scrollTo(0, 0));
    await page.screenshot({ path:info.outputPath('production-mixed-2d.png'), animations:'disabled' });
    await button(page, '3D').click();
    const three = page.locator('canvas[aria-label="会场3D观察画布"]');
    await expect(three).toHaveAttribute('data-object-count', '8');
    await expect(three).toHaveAttribute('data-seat-count', '44');
    const visibleLabels = async () => Number(await three.getAttribute('data-label-count'));
    await expect.poll(visibleLabels).toBeGreaterThan(0);
    expect(await visibleLabels()).toBeLessThan(44);
    await expect(page.getByRole('complementary', { name:'房间属性' }).getByRole('heading', { name:/^讲台 / })).toBeVisible();
    await page.screenshot({ path:info.outputPath('production-mixed-3d.png'), animations:'disabled' });
    await button(page, '2D').click();
    expect(await glyphs.evaluateAll(items => items.map(item => item.getAttribute('data-venue-entity')).sort())).toEqual(ids);

    const viewer = await context.newPage();
    await viewer.setViewportSize({ width, height });
    await connect(viewer, 'viewer');
    await button(viewer, `${name} 修订 9`).click();
    await expect(viewer.getByText('8 件物品 · 44 席', { exact:true })).toBeVisible();
    await expect(button(viewer, '物品库')).toHaveCount(0);
    await openVenueManagement(viewer);
    await expect(button(viewer, '评审版本')).toBeVisible();
    const reopened = viewer.getByRole('region', { name:'会场平面' }).locator('[data-venue-entity]');
    expect(await reopened.evaluateAll(items => items.map(item => item.getAttribute('data-venue-entity')).sort())).toEqual(ids);
    await viewer.close();
  });
}
