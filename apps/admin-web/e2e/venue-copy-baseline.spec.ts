import { test, expect } from '@playwright/test';
import { createRoom, addObject, selectObject, objects, surface, world, revision, confirmObject } from './helpers';

test('prototype single-copy button places directly while paste stays a confirmed batch', async ({ page }, info) => {
  await createRoom(page); await addObject(page, '圆桌', 5, 4); await selectObject(page);
  const original = await objects(page).getAttribute('data-entity-id');
  const start = await revision(page);
  await page.getByRole('button', { name: '在画布放置副本', exact: true }).click();
  const point = await world(page, 11, 8); await page.mouse.move(point.x, point.y);
  // 原型live集合含临时投影，确认事实以修订与确认摘要核验。
  expect(await revision(page)).toBe(start);
  await expect(page.getByText('1 个物品 · 10 业务席位', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('copy-pointer.png') });
  await page.mouse.click(point.x, point.y);
  await expect(objects(page)).toHaveCount(2); expect(await revision(page)).toBe(start + 1);
  const ids = await objects(page).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-entity-id')));
  expect(new Set(ids).size).toBe(2); expect(ids).toContain(original);
  await selectObject(page, 0); await surface(page).press('Control+c'); await surface(page).press('Control+v');
  await expect(page.getByRole('button', { name: '确认对象操作', exact: true })).toBeVisible();
  expect(await revision(page)).toBe(start + 1);
  await confirmObject(page); await expect(objects(page)).toHaveCount(3);
  expect(await revision(page)).toBe(start + 2);
});

test('prototype single-selection duplicate shortcut uses pointer placement and Escape cancels', async ({ page }) => {
  await createRoom(page); await addObject(page, '讲台', 3, 3); await selectObject(page);
  const start = await revision(page);
  await surface(page).press('Control+d');
  const point = await world(page, 9, 6); await page.mouse.move(point.x, point.y);
  await surface(page).press('Escape'); await page.mouse.click(point.x, point.y);
  await expect(objects(page)).toHaveCount(1); expect(await revision(page)).toBe(start);
  await selectObject(page); await surface(page).press('Control+d');
  await page.mouse.click(point.x, point.y);
  await expect(objects(page)).toHaveCount(2); expect(await revision(page)).toBe(start + 1);
});
