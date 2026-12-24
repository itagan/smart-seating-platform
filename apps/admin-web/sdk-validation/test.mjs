import { exercise } from './editor-test.mjs';
import { chromium, expect } from '@playwright/test';
import { preview } from 'vite';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const server = await preview({
  configFile: false,
  root: resolve('sdk-validation'),
  preview: { host: '127.0.0.1', port: 0 },
});
let browser;
try {
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({
    viewport: { width: 1366, height: 768 },
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (r.url().includes('/api/')) errors.push(r.url());
  });
  const url = server.resolvedUrls.local[0];
  await page.goto(url + '?invalid');
  await expect(page.getByText('分座人员不存在')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.getByText('重新加载示例').click();
  await expect(page.getByText('47 席核对通过')).toBeVisible({ timeout: 12000 });
  const canvas = page.locator('.viewer canvas');
  await expect(canvas).toBeVisible();
  const original = page.locator('.seating-pixi-host canvas');
  await expect(original).toBeVisible();
  const search = page.getByRole('combobox', {name:'查找席位'});
  await search.click();
  await expect(page.locator('[data-seat-id]')).toHaveCount(47);
  await page.keyboard.press('Escape');
  mkdirSync('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/sdk-comparison.png' });
  const out = page.locator('output[data-id]');
  for (const [id, state] of [
    ['ROUND_TABLE-ring-1', '已分配'],
    ['U_SHAPE-anchor-3', '空闲'],
    ['LONG_TABLE-A-1', '锁定'],
    ['THEATER-anchor-6', '停用'],
    ['VIP_SOFA-A-2', '空闲'],
    ['CLASSROOM-B-1', '空闲'],
  ]) {
    await search.click();
    await page.locator('[data-seat-id="'+id+'"]').click();
    await page.getByRole('button',{name:'定位所选'}).click();
    await expect(page.locator('.seating-label-pill.seat')).not.toHaveCount(0);
    await page.getByRole('button',{name:'清除选择'}).click();
    await expect(out).toHaveCount(0);
    await original.click();
    await expect(out).toHaveAttribute('data-id', id);
    await expect(out).toContainText(state);
    const focus = page.getByRole('button', { name: '定位 SDK 席位' });
    await focus.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: '清除选择' }).click();
    await expect(out).toHaveCount(0);
    await canvas.click();
    await expect(out).toHaveAttribute('data-id', id);
    await expect(page.getByRole('button',{name:'定位所选'})).toBeEnabled();
    await page.locator('.pane').last().getByText('适应全场').click();
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('.viewer canvas')).toHaveCount(1);
  await exercise(page, url);
  expect(errors).toEqual([]);
  console.log('双画布 47 席、六类桌椅双向点选、四态、键盘定位、错误恢复通过');
} finally {
  await browser?.close();
  server.httpServer.close();
}
