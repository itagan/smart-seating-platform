import { expect, test, type Page } from '@playwright/test';
import { addObject, createRoom, pickOption, world } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const canvas = (page: Page) => page.getByRole('region', { name: '会场平面', exact: true });
const glyphs = (page: Page) => canvas(page).locator('[data-venue-entity]');
async function connect(page: Page, actor = 'editor') {
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact:true }).fill(actor);
  await page.getByLabel('服务密码', { exact:true }).fill(`${actor}-local`);
  await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A');
}
async function point(page: Page, x: number, z: number) {
  return canvas(page).locator(':scope > svg').evaluate((surface, p) => {
    const hit = new DOMPoint(p.x, p.z).matrixTransform((surface as SVGSVGElement).getScreenCTM()!);
    return { x:hit.x, y:hit.y };
  }, { x, z });
}
async function createScene(page: Page) {
  const name = `右键验收-${crypto.randomUUID().slice(0, 7)}`;
  await connect(page);
  await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact:true }).fill(name);
  await button(page, '预览房间').click();
  await button(page, '确认保存').click();
  await button(page, '圆桌 10 席').click();
  await page.getByLabel('X 坐标（米）', { exact:true }).fill('5');
  await page.getByLabel('Z 坐标（米）', { exact:true }).fill('4');
  await button(page, '预览放置').click();
  await button(page, '确认保存').click();
  await expect(glyphs(page)).toHaveCount(1);
  return name;
}
test('right click selects the hit object and shares delete preview and pointer copy', async ({ page, context }, info) => {
  await page.setViewportSize({ width:1280, height:720 });
  const prototype = await context.newPage();
  await prototype.setViewportSize({ width:1280, height:720 });
  await createRoom(prototype);
  await addObject(prototype, '圆桌', 5, 4);
  await prototype.locator('#venue-library').evaluate(el => el.scrollTo(0,0));
  const prototypePoint = await world(prototype, 5, 4);
  await prototype.mouse.click(prototypePoint.x, prototypePoint.y, { button:'right' });
  await expect(prototype.getByRole('menu', { name:'对象操作菜单' })).toBeVisible();
  await prototype.screenshot({ path:info.outputPath('prototype-context.png') });
  await prototype.close();

  const name = await createScene(page);
  const originalId = await glyphs(page).first().getAttribute('data-venue-entity');
  const hit = await point(page, 5, 4);
  const openMenu = () => page.mouse.click(hit.x, hit.y, { button:'right' });
  const menu = page.getByRole('menu', { name:'对象操作菜单' });
  await openMenu();
  const copy = menu.getByRole('menuitem', { name:'复制', exact:true });
  await expect(copy).toBeFocused();
  await page.screenshot({ path:info.outputPath('production-context.png') });
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name:'查看属性' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('menuitem', { name:'删除预览' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(canvas(page)).toBeFocused();
  await expect(menu).toHaveCount(0);
  await expect(page.getByLabel('物品名称', { exact:true })).toBeVisible();
  await openMenu();
  await menu.getByRole('menuitem', { name:'删除预览' }).click();
  await expect(page.getByRole('heading', { name:'确认删除物品' })).toBeVisible();
  await button(page, '取消预览').click();
  await expect(glyphs(page).first()).toHaveAttribute('data-venue-entity', originalId!);
  await expect(page.getByText('已确认 · 修订 2', { exact:true })).toBeVisible();
  await page.getByLabel('物品名称', { exact:true }).fill('尚未保存');
  await openMenu();
  await expect(menu).toHaveCount(0);
  await expect(page.getByLabel('物品名称', { exact:true })).toHaveValue('尚未保存');
  await button(page, '还原并退出').click();
  await openMenu();
  await copy.click();
  const target = await point(page, 10, 8);
  await page.mouse.move(target.x, target.y);
  await page.mouse.click(target.x, target.y);
  await expect(page.getByText('已确认 · 修订 3', { exact:true })).toBeVisible();
  await expect(glyphs(page)).toHaveCount(2);
  expect(new Set(await glyphs(page).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-venue-entity')))).size).toBe(2);

  const viewer = await context.newPage();
  await connect(viewer, 'viewer');
  await button(viewer, `${name} 修订 3`).click();
  const viewerHit = await point(viewer, 5, 4);
  await viewer.mouse.click(viewerHit.x, viewerHit.y, { button:'right' });
  const viewerMenu = viewer.getByRole('menu', { name:'对象操作菜单' });
  // 只读用户可扩展选择和查看属性，菜单不得提供写入入口。
  await expect(viewerMenu.getByRole('menuitem')).toHaveText(['选中同类','查看属性']);
  await expect(viewerMenu.getByRole('menuitem', { name:'选中同类' })).toBeFocused();
  await viewer.keyboard.press('ArrowDown');
  await expect(viewerMenu.getByRole('menuitem', { name:'查看属性' })).toBeFocused();
  await viewer.keyboard.press('Escape');
  await expect(canvas(viewer)).toBeFocused();
  await viewer.close();
});

test('right-click preserves a selected group and opens the shared arrangement form', async ({ page }) => {
  await createScene(page);
  await button(page, '舞台 0 席').click();
  await page.getByLabel('X 坐标（米）', { exact:true }).fill('11');
  await page.getByLabel('Z 坐标（米）', { exact:true }).fill('8');
  await button(page, '预览放置').click();
  await button(page, '确认保存').click();
  await expect(glyphs(page)).toHaveCount(2);
  const first = await point(page, 5, 4);
  const second = await point(page, 11, 8);
  await page.mouse.click(first.x, first.y);
  await page.keyboard.down('Control');
  await page.mouse.click(second.x, second.y);
  await page.keyboard.up('Control');
  await page.mouse.click(first.x, first.y, { button:'right' });
  const menu = page.getByRole('menu', { name:'多选对象操作菜单' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name:'排列与分布…', exact:true }).click();
  await expect(page.getByRole('heading', { name:'批量操作', exact:true })).toBeFocused();
  await expect(page.getByText('已确认 · 修订 3', { exact:true })).toBeVisible();
  const blank = await point(page, 17, 12);
  await page.mouse.click(blank.x, blank.y, { button:'right' });
  await expect(page.getByRole('menu')).toHaveCount(0);
});
