import { expect, test, type Page } from '@playwright/test';
import { createRoom, objects, revision, addObject, undo } from './helpers';

const redoButton = (page: Page) =>
  page.getByRole('button', { name: '重做上次撤销的场景操作', exact: true });

test('redo restores the undone geometry with a fresh revision then disables again', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await expect(redoButton(page)).toBeDisabled();
  await undo(page);
  await expect(objects(page)).toHaveCount(0);
  const beforeRedo = await revision(page);
  await redoButton(page).click();
  await expect(objects(page)).toHaveCount(1);
  await expect.poll(() => revision(page)).toBe(beforeRedo + 1);
  await expect(redoButton(page)).toBeDisabled();
});

test('a new edit after undo clears the redo stack without polluting geometry', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await undo(page);
  await expect(objects(page)).toHaveCount(0);
  await expect(redoButton(page)).toBeEnabled();
  await addObject(page, '长桌', 8, 6);
  await expect(redoButton(page)).toBeDisabled();
  await expect(objects(page)).toHaveCount(1);
});

test('Ctrl/⌘+Shift+Z redoes and Ctrl/⌘+Z re-undo alternates through the shared history', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await undo(page);
  await expect(objects(page)).toHaveCount(0);
  const before = await revision(page);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(objects(page)).toHaveCount(1);
  await expect.poll(() => revision(page)).toBe(before + 1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(objects(page)).toHaveCount(0);
});
