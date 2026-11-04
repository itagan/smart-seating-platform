import { expect, test } from '@playwright/test';
import { createRoom, addObject, objects, world } from './helpers';

test('right-click opens object menu and delete action previews through the shared pipeline', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  const p = await world(page, 5, 5);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  const menu = page.getByRole('menu', { name: '对象操作菜单' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: '删除预览' })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: '查看属性' })).toBeEnabled();
  await menu.getByRole('menuitem', { name: '删除预览' }).click();
  await expect(page.locator('.candidate-conclusion')).toContainText('删除对象');
  await page.getByRole('button', { name: '取消对象预览', exact: true }).click();
  await expect(objects(page)).toHaveCount(1);
});

test('Esc closes the menu back to canvas and blank right-click opens nothing', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  const p = await world(page, 5, 5);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  const menu = page.getByRole('menu', { name: '对象操作菜单' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  const blank = await world(page, 17, 12);
  await page.mouse.click(blank.x, blank.y, { button: 'right' });
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('context copy enters the shared placement flow with a fresh identity', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  const p = await world(page, 5, 5);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  await page.getByRole('menuitem', { name: '复制' }).click();
  const target = await world(page, 9, 8);
  await page.mouse.click(target.x, target.y);
  await expect(objects(page)).toHaveCount(2);
  const ids = await objects(page).evaluateAll(es => es.map(e => e.getAttribute('data-entity-id')));
  expect(new Set(ids).size).toBe(2);
});
