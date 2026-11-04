import { expect, type Page } from '@playwright/test';
export const surface = (page: Page) => page.locator('.venue-interactive-svg');
export const objects = (page: Page) => surface(page).locator('g[data-entity-id]');
export async function revision(page: Page) {
  return Number((await page.locator('.revision-state').innerText()).match(/修订 (\d+)/)![1]);
}
export async function createRoom(page: Page, width = 18, depth = 12.5, path = '/') {
  await page.goto(path);
  await page.getByLabel('房间宽度', { exact: true }).fill(String(width));
  await page.getByLabel('房间进深', { exact: true }).fill(String(depth));
  await page.getByRole('button', { name: '预览创建房间', exact: true }).click();
  await page.getByRole('button', { name: '确认房间创建', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await expect(surface(page)).toBeVisible();
}
export async function library(page: Page) {
  const expand = page.getByRole('button', { name: '展开资源', exact: true });
  if (await expand.isVisible()) await expand.click();
  await page.getByRole('button', { name: '物品库', exact: true }).click();
}
export async function addObject(page: Page, kind = '圆桌', x = 5, z = 5) {
  await library(page);
  await pickOption(page, '添加对象类型', kind);
  if (!await page.getByLabel('添加 X', { exact: true }).isVisible())
    await page.getByText(`按坐标添加 ${kind}`, { exact: true }).click();
  await page.getByLabel('添加 X', { exact: true }).fill(String(x));
  await page.getByLabel('添加 Z', { exact: true }).fill(String(z));
  await page.getByRole('button', { name: '按坐标预览添加', exact: true }).click();
  await confirmObject(page);
}
export async function confirmObject(page: Page) {
  await page.getByRole('button', { name: '确认对象操作', exact: true }).click();
  await expect(page.getByRole('button', { name: '确认对象操作', exact: true })).toHaveCount(0);
}
export async function selectObject(page: Page, index = 0) {
  await objects(page).nth(index).press('Enter');
  const expand = page.getByRole('button', { name: '展开属性', exact: true });
  if (await expand.isVisible()) await expand.click();
}
export async function world(page: Page, x: number, z: number) {
  return surface(page).evaluate((svg, point) => {
    const matrix = (svg as SVGSVGElement).getScreenCTM()!;
    return { x: matrix.a * point.x + matrix.c * point.z + matrix.e,
      y: matrix.b * point.x + matrix.d * point.z + matrix.f };
  }, { x, z });
}
export async function drag(page: Page, from: [number, number], to: [number, number], release = true) {
  const a = await world(page, ...from), b = await world(page, ...to);
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  if (release) await page.mouse.up();
}
export async function undo(page: Page) {
  await page.getByRole('button', { name: '撤销上次场景操作', exact: true }).first().click();
}
export async function array(page: Page, rows: number, columns: number, spacingX: number, spacingZ: number) {
  if (!await page.getByLabel('阵列行数', { exact: true }).isVisible())
    await page.locator('.selection-shortcuts').getByRole('button', { name: '阵列', exact: true }).click();
  for (const [label, value] of [['阵列行数', rows], ['阵列列数', columns], ['阵列X间距', spacingX], ['阵列Z间距', spacingZ]] as const)
    await page.getByLabel(label, { exact: true }).fill(String(value));
  await page.getByRole('button', { name: '预览生成阵列', exact: true }).click();
  await confirmObject(page);
}

/** Element Plus select：click 触发下拉后点选 option（teleport 到 body）。 */
export async function pickOption(page: Page, label: string, option: string | { label: string }) {
  const text = typeof option === 'string' ? option : option.label;
  // EP select 的内部 input 因布局过渡对 Playwright 不稳定；点击其 wrapper 触发下拉。
  const combo = page.getByRole('combobox', { name: label, exact: true });
  await combo.locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();
  // dropdown 可能存在隐藏克隆节点；只点可见实例。
  const opt = page.getByRole('option', { name: text, exact: true }).locator('visible=true');
  await opt.click();
  await expect(opt).toHaveCount(0);
}
