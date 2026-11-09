import {expect, test} from '@playwright/test';
import {createRoom, addObject, objects, revision, selectObject, surface} from './helpers';

test('shortcut help explains current intent and restores focus without resizing the canvas', async ({page}) => {
  // hasRoom 区分（17734be 起）：确认房间后未选择时意图为「未选择物品」；空场意图不单独渲染独立条。
  await createRoom(page);
  const box = await surface(page).boundingBox();
  await expect(page.locator('.canvas-intent.standalone')).toHaveText(/未选择物品/);
  await page.getByRole('button', {name: '快捷键', exact: true}).click();
  await expect(page.getByRole('dialog', {name: '会场编辑快捷键'})).toBeVisible();
  await expect(page.getByRole('dialog', {name: '会场编辑快捷键'})).toContainText('松键一次提交');
  await page.getByRole('dialog', {name: '会场编辑快捷键'}).screenshot({path: 'test-results/venue-polish-r1-shortcuts.png'});
  await page.getByRole('button', {name: '关闭快捷键说明', exact: true}).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', {name: '关闭快捷键说明', exact: true})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', {name: '会场编辑快捷键'})).toBeHidden();
  await expect(page.getByRole('button', {name: '快捷键', exact: true})).toBeFocused();
  expect(await surface(page).boundingBox()).toEqual(box);
});

test('intent follows selection, dirty input and candidate while canvas geometry stays fixed', async ({page}) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(String(error)));
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await selectObject(page);
  const box = await surface(page).boundingBox(), revisionBefore = await revision(page);
  const intent = page.locator('.selection-shortcuts .selection-intent');
  await expect(intent).toContainText('已选 1 个物品');
  await page.getByLabel('对象名称', {exact: true}).fill('未预览的长名称');
  await expect(intent).toContainText('输入未预览');
  await page.getByRole('button', {name: '预览对象修改', exact: true}).click();
  await expect(page.locator('.canvas-intent.standalone')).toContainText('候选待确认');
  await expect(page.locator('.selection-shortcuts')).toHaveCount(0);
  await page.getByRole('button', {name: '取消对象预览', exact: true}).click();
  await expect(page.getByLabel('对象名称', {exact: true})).not.toHaveValue('未预览的长名称');
  expect(await revision(page)).toBe(revisionBefore);
  expect(await surface(page).boundingBox()).toEqual(box);
  await page.screenshot({path: 'test-results/venue-polish-r1-intent.png'});
  expect(errors).toEqual([]);
});

test('primary and secondary selections remain visually distinct after list selection', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await addObject(page, '讲台', 12, 5);
  await selectObject(page);
  await page.getByRole('button', {name: '场景对象', exact: true}).click();
  await page.locator('.selection-list input[type=checkbox]').nth(1).check();
  await expect(objects(page).first()).toHaveClass(/venue-object-primary/);
  await expect(objects(page).nth(1)).toHaveClass(/venue-object-secondary/);
  await expect(objects(page).nth(1)).not.toHaveClass(/venue-object-primary/);
  await expect(page.locator('.selection-shortcuts .selection-intent')).toContainText('已选 2 个物品');
  await page.screenshot({path: 'test-results/venue-polish-r1-selection-states.png'});
});
