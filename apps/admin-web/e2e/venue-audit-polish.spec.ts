import { expect, test } from '@playwright/test';
import { addObject, createRoom, objects, revision, selectObject, surface } from './helpers';

test('venue toolbar controls own their hit targets with both desktop panels open', async ({ page }) => {
  await createRoom(page);
  await addObject(page);
  await selectObject(page);
  for (const width of [1235, 1280, 1366, 1517]) {
    await page.setViewportSize({ width, height: 768 });
    const missed = () => page.locator('.room-toolbar button, .room-toolbar summary').evaluateAll(nodes =>
      nodes.filter(node => {
        if (node.closest("details:not([open]) > :not(summary)")) return false;
        const { left, top, width, height } = node.getBoundingClientRect();
        return width > 0 && height > 0 && [4, width / 2, width - 4].some(dx =>
          !node.contains(document.elementFromPoint(left + dx, top + height / 2)));
      }).map(node => node.getAttribute('aria-label') || node.textContent?.trim()));
    await expect.poll(missed, { message: `desktop toolbar hit targets at ${width}px` }).toEqual([]);
  }
});

test('1366px standard layout keeps all candidates above the compact review', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/prototype');
  const setup = page.getByRole('button', { name: '预览空房间', exact: true });
  await setup.click();
  await page.getByRole('button', { name: '取消房间预览', exact: true }).click();
  await expect(setup).toBeFocused();
  expect(await revision(page)).toBe(0);
  await setup.click();
  await page.getByRole('button', { name: '确认房间创建', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  const before = await surface(page).boundingBox();
  const viewBefore = await surface(page).getAttribute('viewBox');
  const entry = page.getByRole('button', { name: '标准会议布局', exact: true });
  await entry.click();
  const cards = await page.locator('.layout-plan-card').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
  expect(new Set(cards).size).toBe(1);
  await page.getByRole('button', { name: '生成均衡预览', exact: true }).click();
  const review = page.getByLabel('对象操作预览', { exact: true });
  const details = review.getByRole('button', { name: '展开明细', exact: true });
  await expect(details).toHaveAttribute('aria-expanded', 'false');
  await expect(objects(page)).toHaveCount(6);
  await expect.poll(() => objects(page).evaluateAll(nodes => {
    const bar = document.querySelector('.object-review')!.getBoundingClientRect();
    const canvas = document.querySelector('.venue-interactive-svg')!.getBoundingClientRect();
    return nodes.every(n => {
      const r = n.getBoundingClientRect();
      return r.width > 0 && r.left >= canvas.left && r.right <= canvas.right && r.top >= canvas.top && r.bottom < bar.top;
    });
  })).toBe(true);
  await details.click();
  await expect(review.getByText('完整对象清单与稳定身份')).toBeVisible();
  expect(await surface(page).boundingBox()).toEqual(before);
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);
  await expect(objects(page)).toHaveCount(0);
  await expect(surface(page)).toHaveAttribute('viewBox', viewBefore!);
  expect(await revision(page)).toBe(1);
});

test('an out-of-bounds position remains uncommitted and editing the rejected field resets its error', async ({ page }) => {
  await createRoom(page);
  await addObject(page);
  await selectObject(page);
  const x = page.getByLabel('对象 X', { exact: true });
  const preview = page.getByRole('button', { name: '预览对象修改', exact: true });
  await x.fill('99');
  await preview.click();
  await expect(x).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: '修改相关字段', exact: true }).click();
  await expect(x).toBeFocused();
  await x.fill('8');
  await expect(page.locator('.editor-error')).toHaveCount(0);
  await expect(page.locator('.status-message')).toContainText('输入已修改，待重新校验');
  await expect(page.locator('[data-venue-ghost]')).toHaveCount(1);
  expect(await revision(page)).toBe(2);
  await preview.click();
  await page.getByRole('button', { name: '确认对象操作', exact: true }).click();
  expect(await revision(page)).toBe(3);
});

test('space check opens the report and suggests supported missing inputs without committing', async ({ page }) => {
  await createRoom(page);
  await page.getByRole('button', { name: '空间检查未执行', exact: true }).click();
  await expect(page.getByRole('heading', { name: '基础空间检查', exact: true })).toBeFocused();
  await page.getByRole('button', { name: '执行 / 重新检查', exact: true }).click();
  await page.getByRole('button', { name: '录入入口', exact: true }).click();
  const name = page.getByLabel('空间要素名称', { exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('入口');
  await expect(page.getByLabel('要素中心X', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: '预览新增要素', exact: true })).toBeDisabled();
  await expect(page.locator('[data-feature-id]')).toHaveCount(0);
  expect(await revision(page)).toBe(1);
});
