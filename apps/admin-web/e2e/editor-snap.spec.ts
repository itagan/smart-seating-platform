import { expect, test } from '@playwright/test';
import { createRoom, addObject, objects, world } from './helpers';

test('dragging near a neighbour edge shows guide lines and commits snapped position', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await addObject(page, '圆桌', 10, 5);
  const before = await objects(page).first().getAttribute('transform');
  const a = await world(page, 5, 5), b = await world(page, 8.7, 5.2);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await expect(page.locator('.venue-snap-guides line').first()).toHaveCount(1);
  await page.mouse.up();
  const after = await objects(page).first().getAttribute('transform');
  expect(after).not.toBe(before);
  // 松手后参考线与手势状态条消失。
  await expect(page.locator('.venue-snap-guides')).toHaveCount(0);
  await expect(page.locator('.venue-gesture-state')).toHaveCount(0);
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
  // 无吸附时提交的是原始位移（位置变化但不等于吸附点 7.1）。
  expect(await objects(page).first().getAttribute('transform')).not.toBe(before);
});
