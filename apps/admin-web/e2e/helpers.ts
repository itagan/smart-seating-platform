import { expect, type Page } from '@playwright/test';
/**
 * 正式工作台低频入口归入会场管理；只操作可见DOM，不旁路菜单或修改Vue状态。
 */
export async function openVenueManagement(page: Page) {
  const menu = page.locator('.scene-management');
  if (!(await menu.evaluate(element => (element as HTMLDetailsElement).open))) {
    await menu.getByText('会场管理', { exact: true }).click();
  }
}
/** 重读当前草稿，确保锁定夹具作用在原选择所在的修订。 */
export async function reopenCurrentDraft(page: Page, name: string, revision: number) {
  const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  await openVenueManagement(page);
  await button(page, '草稿').click();
  const currentDraft = button(page, `${name} 修订 ${revision} · 当前`);
  await expect(currentDraft).toHaveAttribute('aria-current', 'true');
  await currentDraft.click();
}

/** Element Plus select：click 触发下拉后点选 option（teleport 到 body）。 */
export async function pickOption(page: Page, label: string, option: string | { label: string } | RegExp) {
  const text = typeof option === 'string' ? option : option instanceof RegExp ? option : option.label;
  // EP select 的内部 input 因布局过渡对 Playwright 不稳定；点击其 wrapper 触发下拉。
  const combo = page.getByRole('combobox', { name: label, exact: true });
  await combo.locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();
  // 只在打开中的 EP popper（aria-hidden=false）内点选：页面其他 role=option 元素
  // （如空间要素列表项）与隐藏克隆不参与匹配；RegExp 选项名用于带内联计数等动态文案。
  const opt = page.locator('.el-select__popper[aria-hidden="false"]')
    .getByRole('option', { name: text, exact: typeof text === 'string' })
    .locator('visible=true');
  await opt.click();
  // 收尾等待隐藏而非卸载：EP 下拉关闭动画在受限 rAF 的自动化环境可能滞后。
  await expect(opt.first()).toBeHidden({ timeout: 10000 });
}
