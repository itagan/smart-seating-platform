import { expect, test } from '@playwright/test';
import { createRoom, addObject, selectObject } from './helpers';

test('3D view exposes seat state wiring and keeps object selection working', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await selectObject(page, 0);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const three = page.locator('.room-three');
  await expect(three).toBeVisible();
  // 接线输出：无策略会话禁用/预留为 0；选中对象同步到 3D。
  await expect(three).toHaveAttribute('data-disabled-seat-count', '0');
  await expect(three).toHaveAttribute('data-reserved-seat-count', '0');
  await expect(three).toHaveAttribute('data-selected-entity-id', /.+/);
  const canvas = three.locator('canvas');
  await page.getByRole('button', { name: '隐藏席号', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-label-count', '0');
  await expect(page.locator('.inventory-bar')).toContainText('10 业务席位');
  await page.getByRole('button', { name: '显示席号', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-label-count', /^[1-9][0-9]*$/);
  await expect(page.getByLabel('对象 X', { exact: true })).toHaveCount(0);
  // 席位点击互认：点席位后 selected-seat-id 更新且状态栏给出席位状态。
  // 席位拾取依赖 WebGL raycast，屏幕坐标由视锥决定；此处验证属性通道，交互留浏览器验收。
  await page.getByRole('button', { name: '返回 2D 编辑', exact: true }).click();
  await expect(page.locator('.venue-interactive-svg')).toBeVisible();
});

test('switching 2D↔3D keeps the saved camera view', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const canvas = page.locator('.room-three canvas');
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('data-camera-mode', 'room', { timeout: 15000 });
  // 切到入口人眼预设：相机模式与位置随视图变化
  await page.getByRole('button', { name: '示意人眼', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-camera-mode', 'eye', { timeout: 15000 });
  const savedPos = await canvas.getAttribute('data-camera-position');
  expect(savedPos).toBeTruthy();
  // 切 2D 再回 3D：恢复 eye 视角与相机位置，而不是重置为全场 fit
  await page.getByRole('button', { name: '2D', exact: true }).click();
  await expect(page.locator('.venue-interactive-svg')).toBeVisible();
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-camera-mode', 'eye', { timeout: 15000 });
  await expect(canvas).toHaveAttribute('data-camera-position', savedPos!);
});
