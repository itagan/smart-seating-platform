import { expect, test, type Locator, type Page } from '@playwright/test';
import { pickOption, openVenueManagement } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const canvas = (page: Page) => page.getByRole('region', { name: '会场平面', exact: true });
// 观察工具迁到宿主顶栏，继续验证实际DOM显示；不读取组件内部视口状态。
const observation = (page: Page) => page.locator('#production-observation-tools');
const svg = (page: Page) => canvas(page).locator(':scope > svg');
async function connect(page: Page, actor = 'editor') {
  await page.goto('/venue'); await page.getByLabel('服务账户', { exact: true }).fill(actor);
  await page.getByLabel('服务密码', { exact: true }).fill(`${actor}-local`);
  await button(page, '连接会场服务').click(); await pickOption(page, '当前活动', '正式版合成活动 A');
}
async function scene(page: Page) {
  await connect(page); const name = `视口验收-${crypto.randomUUID().slice(0, 7)}`;
  await button(page, '新建房间').click(); await page.getByLabel('房间名称', { exact: true }).fill(name);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await button(page, '物品库').click(); await button(page, '圆桌 10 席').click();
  await button(page, '预览放置').click(); await button(page, '确认保存').click();
  await canvas(page).locator('[data-venue-entity]').click();
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible(); return name;
}
async function at(page: Page, x: number, z: number) {
  // 只读取实际DOM投影；不依赖视口store、Vue或任何业务内部状态。
  return svg(page).evaluate((element, point) => {
    const value = new DOMPoint(point.x, point.z).matrixTransform((element as SVGSVGElement).getScreenCTM()!);
    return { x: value.x, y: value.y };
  }, { x, z });
}
async function move(page: Page, x: number, z: number) { const point = await at(page, x, z); await page.mouse.move(point.x, point.y); }
async function position(shape: Locator) {
  return (await shape.getAttribute('transform'))!.match(/translate\(([-\d.]+) ([-\d.]+)\)/)!.slice(1, 3).map(Number);
}

test('viewport zoom/pan preserve facts and transformed editing/measurement use real world coordinates', async ({ page }) => {
  await scene(page); const shape = canvas(page).locator('[data-venue-entity]'), id = await shape.getAttribute('data-venue-entity');
  const size = await canvas(page).boundingBox(), initial = await svg(page).getAttribute('viewBox');
  await button(page, '放大画布').click(); await button(page, '放大画布').click();
  await expect(observation(page)).toContainText('156%'); expect(await canvas(page).boundingBox()).toEqual(size);
  const enlarged = await svg(page).getAttribute('viewBox'); expect(enlarged).not.toBe(initial);
  await button(page, '平移画布').click(); await move(page, 9, 6.25); await page.mouse.down();
  await page.mouse.move((await at(page, 9, 6.25)).x + 80, (await at(page, 9, 6.25)).y + 30); await page.mouse.up();
  expect(await svg(page).getAttribute('viewBox')).not.toBe(enlarged); expect(await position(shape)).toEqual([9, 6.25]);
  await expect(shape).toHaveClass(/selected/); await page.keyboard.press('Escape');
  await expect(button(page, '平移画布')).toHaveAttribute('aria-pressed', 'false');
  await move(page, 9, 6.25); await page.mouse.down(); await move(page, 10, 6.25); await page.mouse.up();
  await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
  const moved = await position(shape); expect(moved[0]).toBeCloseTo(10, 2); expect(moved[1]).toBeCloseTo(6.25, 2);
  await expect(shape).toHaveAttribute('data-venue-entity', id!);
  await button(page, '两点测量').click(); await move(page, 6, 4); await page.mouse.click((await at(page, 6, 4)).x, (await at(page, 6, 4)).y);
  await move(page, 9, 8); await page.mouse.click((await at(page, 9, 8)).x, (await at(page, 9, 8)).y);
  // 浏览器输入按CSS像素量化，不假定鼠标精确落在无穷小世界点。
  const measured = Number((await canvas(page).innerText()).match(/距离 ([\d.]+) 米/)![1]);
  expect(Math.abs(measured - 5)).toBeLessThan(.03); await expect(page.getByText('已确认 · 修订 3', { exact: true })).toBeVisible();
  await button(page, '适应全场').click(); expect(await svg(page).getAttribute('viewBox')).toBe(initial);
});

test('wheel keeps its pointer anchor, cancels a nudge and preserves numeric candidates across 3D', async ({ page }) => {
  await scene(page); const shape = canvas(page).locator('[data-venue-entity]'), before = await position(shape);
  const anchor = await at(page, 7, 5); await canvas(page).focus(); await page.keyboard.down('ArrowRight');
  await expect(canvas(page).locator('[data-keyboard-preview]')).toBeVisible();
  await page.mouse.move(anchor.x, anchor.y); await page.mouse.wheel(0, -100);
  await expect(observation(page)).toContainText('122%'); await page.keyboard.up('ArrowRight');
  const afterAnchor = await at(page, 7, 5);
  // 锚点保持在同一CSS像素内，容纳实际鼠标事件的亚像素取整。
  expect(Math.abs(afterAnchor.x - anchor.x)).toBeLessThan(1); expect(Math.abs(afterAnchor.y - anchor.y)).toBeLessThan(1);
  await expect(canvas(page).locator('[data-keyboard-preview]')).toHaveCount(0);
  expect(await position(shape)).toEqual(before); await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await button(page, '编辑属性').click(); await page.getByLabel('X 坐标（米）', { exact: true }).fill('9.5');
  await button(page, '预览修改').click(); const view = await svg(page).getAttribute('viewBox');
  await button(page, '3D').click(); await button(page, '2D').click(); expect(await svg(page).getAttribute('viewBox')).toBe(view);
  await expect(button(page, '确认保存')).toBeEnabled(); await button(page, '放大画布').click();
  await expect(button(page, '确认保存')).toBeEnabled(); await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await button(page, '取消预览').click(); await expect(page.getByLabel('X 坐标（米）', { exact: true })).toHaveValue('9.5');
});

test('space and middle pan cancel without history and a new room resets the view', async ({ page }) => {
  await scene(page); const initial = await svg(page).getAttribute('viewBox');
  await canvas(page).focus(); await page.keyboard.down('Space'); await move(page, 9, 6.25); await page.mouse.down();
  await page.mouse.move((await at(page, 9, 6.25)).x + 70, (await at(page, 9, 6.25)).y);
  expect(await svg(page).getAttribute('viewBox')).not.toBe(initial);
  await page.keyboard.press('Escape'); await page.mouse.up(); await page.keyboard.up('Space');
  expect(await svg(page).getAttribute('viewBox')).toBe(initial);
  await move(page, 9, 6.25); await page.mouse.down({ button: 'middle' });
  await page.mouse.move((await at(page, 9, 6.25)).x - 70, (await at(page, 9, 6.25)).y); await page.mouse.up({ button: 'middle' });
  expect(await svg(page).getAttribute('viewBox')).not.toBe(initial);
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^撤销：/ }).click();
  await expect(canvas(page).locator('[data-venue-entity]')).toHaveCount(0);
  await openVenueManagement(page); await button(page, '草稿').click(); await button(page, '新建房间').click();
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await expect(observation(page)).toContainText('100%');
});

test('readonly viewers can locate and navigate while no scene writes are sent', async ({ page, context }) => {
  const name = await scene(page); const viewer = await context.newPage(); await connect(viewer, 'viewer');
  await button(viewer, `${name} 修订 2`).click(); await canvas(viewer).locator('[data-venue-entity]').click();
  const writes: string[] = []; viewer.on('request', request => { if (request.method() === 'POST') writes.push(request.url()); });
  const initial = await svg(viewer).getAttribute('viewBox'); await button(viewer, '定位所选').click();
  expect(await svg(viewer).getAttribute('viewBox')).not.toBe(initial);
  await button(viewer, '缩小画布').click(); await button(viewer, '适应全场').click();
  expect(await svg(viewer).getAttribute('viewBox')).toBe(initial); expect(writes).toEqual([]);
  await expect(viewer.getByText('已确认 · 修订 2', { exact: true })).toBeVisible(); await viewer.close();
});


test('zoom limits and modal Escape do not leak into business history or hidden canvas tools', async ({ page }) => {
  await scene(page);
  for (let index = 0; index < 12 && await button(page, '放大画布').isEnabled(); index++) await button(page, '放大画布').click();
  await expect(observation(page)).toContainText('800%'); await expect(button(page, '放大画布')).toBeDisabled();
  for (let index = 0; index < 20 && await button(page, '缩小画布').isEnabled(); index++) await button(page, '缩小画布').click();
  await expect(observation(page)).toContainText('25%'); await expect(button(page, '缩小画布')).toBeDisabled();
  await button(page, '适应全场').click(); await button(page, '平移画布').click();
  await button(page, '快捷键').click(); await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '会场编辑快捷键', exact: true })).toHaveCount(0);
  await expect(button(page, '平移画布')).toHaveAttribute('aria-pressed', 'true');
  await canvas(page).focus(); await page.keyboard.press('Escape');
  await expect(button(page, '平移画布')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^撤销：/ }).click();
  await expect(canvas(page).locator('[data-venue-entity]')).toHaveCount(0);
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`viewport tools stay reachable without resizing the canvas at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport); await scene(page); const size = await canvas(page).boundingBox();
    for (const name of ['平移画布', '缩小画布', '放大画布', '适应全场', '定位所选']) {
      const bounds = await button(page, name).boundingBox(); expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.y).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
    }
    await button(page, '定位所选').click(); await button(page, '缩小画布').click(); await button(page, '适应全场').click();
    expect(await canvas(page).boundingBox()).toEqual(size);
    await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  });
}

test('fixed review navigation owns a separate viewport and cannot alter the draft camera or geometry', async ({ page }) => {
  await scene(page); await button(page, '放大画布').click();
  const draftView = await svg(page).getAttribute('viewBox');
  await openVenueManagement(page); await button(page, '评审版本').click(); const dialog = page.getByRole('dialog', { name: '评审版本', exact: true });
  await dialog.getByLabel('评审名称', { exact: true }).fill('独立视口证据');
  await dialog.getByRole('button', { name: '保存当前确认态评审', exact: true }).click();
  const fixed = dialog.getByRole('region', { name: '固定评审布局', exact: true });
  const fixedCanvas = fixed.getByRole('region', { name: '会场平面', exact: true });
  const fixedSvg = fixedCanvas.locator(':scope > svg'); const initial = await fixedSvg.getAttribute('viewBox');
  const shape = fixed.locator('[data-venue-entity]'); await shape.click(); const original = await position(shape);
  await fixed.getByRole('button', { name: '定位所选', exact: true }).click();
  expect(await fixedSvg.getAttribute('viewBox')).not.toBe(initial);
  const located = await fixedSvg.getAttribute('viewBox');
  await fixedCanvas.focus(); await page.keyboard.press('ArrowRight'); expect(await position(shape)).toEqual(original);
  await fixed.getByRole('button', { name: '3D', exact: true }).click();
  await fixed.getByRole('button', { name: '2D', exact: true }).click();
  expect(await fixedSvg.getAttribute('viewBox')).toBe(located);
  await dialog.getByRole('button', { name: '返回草稿', exact: true }).click();
  expect(await svg(page).getAttribute('viewBox')).toBe(draftView);
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
});

for (const mode of ['placement', 'measurement'] as const) {
  test(`pan release cannot feed a click into ${mode} when Space is released first`, async ({ page }) => {
    await scene(page);
    if (mode === 'placement') {
      await button(page, '物品库').click(); await button(page, '舞台 0 席').click();
      await page.getByLabel('X 坐标（米）', { exact: true }).fill('4');
      await page.getByLabel('Z 坐标（米）', { exact: true }).fill('4');
    } else {
      await button(page, '两点测量').click(); const point = await at(page, 4, 3); await page.mouse.click(point.x, point.y);
      await expect(canvas(page)).toContainText('请选择第二点');
    }
    await canvas(page).focus(); await page.keyboard.down('Space'); await move(page, 9, 6.25); await page.mouse.down();
    await move(page, 10, 6.25); await page.keyboard.up('Space'); await page.mouse.up();
    if (mode === 'placement') {
      await expect(page.getByLabel('X 坐标（米）', { exact: true })).toHaveValue('4');
      await expect(page.getByLabel('Z 坐标（米）', { exact: true })).toHaveValue('4');
      await expect(button(page, '确认保存')).toHaveCount(0);
    } else {
      await expect(canvas(page)).toContainText('请选择第二点'); await expect(canvas(page)).not.toContainText('距离');
    }
    await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  });
}
