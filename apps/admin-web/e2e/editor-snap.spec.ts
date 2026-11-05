import { expect, test } from '@playwright/test';
import { createRoom, addObject, objects, world } from './helpers';

test('dragging onto a neighbour edge shows guide lines and commits the snapped position', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await addObject(page, '圆桌', 10, 5);
  const before = await objects(page).first().getAttribute('transform');
  // 目标 (7.1,5)：恰好把拖动桌右边缘对齐邻桌左边界（8.55−1.45），xz 都在 6px 阈值内。
  const a = await world(page, 5, 5), b = await world(page, 7.1, 5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await expect(page.locator('.venue-snap-guides line').first()).toHaveCount(1);
  await page.mouse.up();
  const after = await objects(page).first().getAttribute('transform');
  expect(after).toBe('translate(7.1,5) rotate(0)');
  expect(after).not.toBe(before);
  // 松手后参考线与手势状态条消失。
  await expect(page.locator('.venue-snap-guides')).toHaveCount(0);
  await expect(page.locator('.venue-gesture-state')).toHaveCount(0);
});

test('dragging away from every guide stays free and commits the raw pointer position', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await addObject(page, '圆桌', 10, 5);
  // 目标 (6.5,7)：到任何边/中心/房间线参考都远于 6px（回归：阈值曾退化为数百米导致处处吸附）。
  const a = await world(page, 5, 5), b = await world(page, 6.5, 7);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await expect(page.locator('.venue-snap-guides')).toHaveCount(0);
  await page.mouse.up();
  await expect(objects(page).first()).toHaveAttribute('transform', 'translate(6.5,7) rotate(0)');
});

test('Alt bypass keeps the raw pointer position without guide lines', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await addObject(page, '圆桌', 10, 5);
  const before = await objects(page).first().getAttribute('transform');
  const a = await world(page, 5, 5), b = await world(page, 8.7, 5.2);
  await page.keyboard.down('Alt');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await expect(page.locator('.venue-snap-guides line')).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up('Alt');
  // 无吸附时提交原始位移 (8.7,5.2)，而非吸附点。
  await expect(objects(page).first()).toHaveAttribute('transform', 'translate(8.7,5.2) rotate(0)');
  expect(before).toBe('translate(5,5) rotate(0)');
});
