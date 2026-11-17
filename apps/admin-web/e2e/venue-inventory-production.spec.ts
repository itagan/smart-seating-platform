import { test, expect } from '@playwright/test';
import { pickOption } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires local Java/MySQL fixture');
for (const size of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`confirmed inventory stays independent from candidates and layers at ${size.width}`, async ({ page }, info) => {
    await page.setViewportSize(size);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto('/venue');
    await page.getByLabel('服务账户', { exact: true }).fill('editor');
    await page.getByLabel('服务密码', { exact: true }).fill('editor-local');
    await button('连接会场服务').click(); await pickOption(page, '当前活动', '正式版合成活动 A');
    await button('新建房间').click();
    await page.getByLabel('房间名称', { exact: true }).fill(`确认统计长名称-${crypto.randomUUID()}`);
    await button('预览房间').click(); await button('确认保存').click();
    const summary = page.getByLabel('确认分类统计', { exact: true });
    await expect(summary).toHaveText('0 桌组 · 0 设备 · 0 空间要素');
    await button('物品库').click(); await button('圆桌 10 席').click();
    await button('预览放置').click(); await expect(summary).toHaveText('0 桌组 · 0 设备 · 0 空间要素');
    await button('确认保存').click();
    await button('大屏 0 席').click(); await button('预览放置').click(); await button('确认保存').click();
    await expect(summary).toHaveText('1 桌组 · 1 设备 · 0 空间要素');
    await button('空间要素').click(); await button('新增空间要素').click();
    await page.getByLabel('空间要素名称', { exact: true }).fill('统计分区');
    await page.getByLabel('要素中心X', { exact: true }).fill('9');
    await page.getByLabel('要素中心Z', { exact: true }).fill('6');
    await page.getByLabel('要素宽X', { exact: true }).fill('4');
    await page.getByLabel('要素深Z', { exact: true }).fill('4');
    await page.getByLabel('要素来源说明', { exact: true }).fill('合成验收，不作场地结论');
    await button('预览新增要素').click();
    await expect(summary).toHaveText('1 桌组 · 1 设备 · 0 空间要素');
    await button('确认保存').click();
    await expect(summary).toHaveText('1 桌组 · 1 设备 · 1 空间要素');
    await page.getByLabel('画布显示', { exact: true }).click();
    await page.getByRole('checkbox', { name: '显示桌椅', exact: true }).press('Space');
    await page.keyboard.press('Escape');
    await expect(summary).toHaveText('1 桌组 · 1 设备 · 1 空间要素');
    await button('物品库').click(); await button('圆桌 10 席').click();
    await button('3D').click();
    await expect(page.getByText('放置已暂停 · 返回2D继续', { exact: true })).toBeVisible();
    await expect(summary).toHaveText('1 桌组 · 1 设备 · 1 空间要素');
    const bounds = (await summary.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.width);
    const main = (await page.getByRole('main').boundingBox())!;
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(main.x + main.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('inventory.png') });
  });
}
