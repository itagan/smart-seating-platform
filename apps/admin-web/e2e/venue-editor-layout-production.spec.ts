import { test, expect, type Page } from '@playwright/test';
import { createRoom, addObject, selectObject, pickOption, openVenueManagement } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function connect(page: Page, actor = 'editor') {
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact: true }).fill(actor);
  await page.getByLabel('服务密码', { exact: true }).fill(`${actor}-local`);
  await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A');
}
async function room(page: Page) {
  await connect(page);
  await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(`布局精修-${crypto.randomUUID().slice(0, 6)}`);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await expect(page.getByText('已确认 · 修订 1', { exact: true })).toBeVisible();
}

for (const width of [1280, 1366, 1920]) {
  test(`same-state visual comparison and navigation preserve the draft at ${width}`, async ({ page }, info) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.setViewportSize({ width, height: width === 1280 ? 720 : width === 1366 ? 768 : 1080 });
    if (width === 1280) {
      await createRoom(page);
      await page.screenshot({ path: info.outputPath('prototype-empty.png'), animations:'disabled' });
      await addObject(page, '圆桌', 5, 4); await selectObject(page);
      await button(page, '2D').click();
      await page.locator('#venue-library').evaluate(element => element.scrollTo(0, 0));
      await page.screenshot({ path: info.outputPath('prototype-selected.png'), animations:'disabled' });
      await page.getByLabel('对象 X', { exact:true }).fill('5.5');
      await button(page, '预览对象修改').click();
      await page.screenshot({ path:info.outputPath('prototype-candidate.png'), animations:'disabled' });
      await button(page, '3D').click();
      await expect(page.locator('.room-three canvas')).toBeVisible();
      await page.screenshot({ path:info.outputPath('prototype-3d.png'), animations:'disabled' });
      await button(page, '适应候选范围').click();
      await expect(page.locator('.venue-interactive-svg')).toBeVisible();
      await page.screenshot({ path:info.outputPath('prototype-candidate-fit.png'), animations:'disabled' });
    }
    await room(page);
    const library = page.getByRole('region', { name: '物品库预设', exact: true });
    await expect(library.getByRole('button')).toHaveCount(8);
    await expect(button(page, '调整房间')).toBeEnabled();
    await expect(page.getByRole('heading', { name: '会场草稿', exact: true })).toBeHidden();
    await expect(page.locator('.scene-management')).not.toHaveAttribute('open');
    const canvas = page.getByRole('region', { name: '会场平面', exact: true });
    const bounds = await canvas.boundingBox();
    await page.screenshot({ path: info.outputPath('production-empty.png'), animations:'disabled' });
    await openVenueManagement(page);
    await expect(button(page, '评审版本')).toBeVisible();
    await page.locator('.scene-management summary').press('Escape');
    await expect(page.locator('.scene-management summary')).toBeFocused();
    expect(await canvas.boundingBox()).toEqual(bounds);
    await button(page, '圆桌 10 席').click();
    await page.getByLabel('X 坐标（米）', { exact: true }).fill('5');
    await page.getByLabel('Z 坐标（米）', { exact: true }).fill('4');
    await button(page, '预览放置').click(); await button(page, '确认保存').click();
    await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
    await canvas.locator('[data-venue-entity]').click();
    await button(page, '2D').click();
    const objectX = page.getByLabel('X 坐标（米）', { exact: true });
    await expect(objectX).toHaveValue('5');
    await expect(button(page, '预览修改')).toBeDisabled();
    await expect(button(page, '旋转 +15°')).toBeEnabled();
    await page.screenshot({ path: info.outputPath('production-selected.png'), animations:'disabled' });

    await objectX.fill('5.5');
    await expect(objectX).toBeFocused();
    await expect(button(page, '旋转 +15°')).toHaveCount(0);
    await page.screenshot({ path:info.outputPath('production-input.png'), animations:'disabled' });
    await openVenueManagement(page); await page.locator('.scene-management summary').press('Escape');
    await expect(page.getByLabel('X 坐标（米）', { exact: true })).toHaveValue('5.5');
    await button(page, '预览修改').click();
    const overlay = page.getByRole('region', { name:'画布候选确认' });
    await expect(overlay.getByRole('heading', { name:'确认物品修改' })).toBeFocused();
    await expect(objectX).toHaveValue('5.5');
    await expect(objectX).toBeDisabled();
    const overlayBounds = (await overlay.boundingBox())!;
    expect(overlayBounds.y + overlayBounds.height).toBeLessThanOrEqual(bounds!.y + bounds!.height);
    expect(overlayBounds.y).toBeGreaterThan(bounds!.y + bounds!.height / 2);
    await button(page, '收起属性').click();
    await expect(overlay.getByRole('button', { name:'取消预览' })).toBeVisible();
    await expect(page.getByRole('complementary', { name:'房间属性' })).toBeHidden();
    await button(page, '展开属性').click();
    await page.screenshot({ path: info.outputPath('production-candidate.png'), animations:'disabled' });
    expect(await canvas.boundingBox()).toEqual(bounds);
    const svg = canvas.locator(':scope > svg');
    const beforeFit = await svg.getAttribute('viewBox');
    await button(page, '3D').click();
    await expect(page.locator('.three-surface canvas')).toBeVisible();
    await expect(overlay.getByRole('button', { name:'确认保存' })).toBeVisible();
    const camera = page.getByRole('group', { name:'3D观察定位' });
    const preferences = page.getByRole('group', { name:'3D观察工具' });
    expect((await camera.boundingBox())!.y).toBeLessThan((await preferences.boundingBox())!.y);
    await expect(page.getByText('候选未保存', { exact:true })).toBeVisible();
    await expect(page.getByText(/^3D观察 · 修订/)).toHaveCount(0);
    const help = preferences.getByText('观察状态与操作说明', { exact:true });
    await help.click();
    await expect(preferences.getByText(/浏览器报告的渲染后端/)).toBeVisible();
    await help.press('Escape');
    await expect(help).toBeFocused();
    await expect(overlay.getByRole('button', { name:'确认保存' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('production-3d.png'), animations:'disabled' });
    const fit = overlay.getByRole('button', { name:'适应候选范围' });
    await fit.click();
    await expect(canvas).toBeVisible();
    await expect(svg).not.toHaveAttribute('viewBox', beforeFit!);
    await expect(fit).toBeFocused();
    const projected = (await svg.locator('g.preview').boundingBox())!;
    const currentOverlay = (await overlay.boundingBox())!;
    expect(projected.y + projected.height).toBeLessThan(currentOverlay.y);
    expect(projected.y).toBeGreaterThan(bounds!.y);
    expect(await canvas.boundingBox()).toEqual(bounds);
    await expect(page.getByText('已确认 · 修订 2', { exact:true })).toBeVisible();
    await page.screenshot({ path:info.outputPath('production-candidate-fit.png'), animations:'disabled' });
    await button(page, '取消预览').click();
    await expect(objectX).toHaveValue('5.5');
    await expect(objectX).toBeEnabled();
    await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
    expect(await canvas.boundingBox()).toEqual(bounds);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(errors).toEqual([]);
  });
}

test('default library read failure waits for explicit retry and readonly opens scene objects', async ({ page, context }) => {
  let reads = 0;
  await page.route('**/object-presets', async route => {
    reads++;
    if (reads === 1) await route.fulfill({ status:503, contentType:'application/json', body:JSON.stringify({ message:'目录暂不可用' }) });
    else await route.continue();
  });
  await room(page);
  await expect(page.getByText('尚未载入物品，请重试物品库入口。', { exact:true })).toBeVisible();
  expect(reads).toBe(1);
  await button(page, '物品库').click();
  await expect(page.getByRole('region', { name:'物品库预设', exact:true }).getByRole('button')).toHaveCount(8);
  expect(reads).toBe(2);
  const name = await page.locator('.workspace-heading h1').innerText();
  const viewer = await context.newPage();
  let viewerReads = 0;
  viewer.on('request', request => { if (request.url().endsWith('/object-presets')) viewerReads++; });
  await connect(viewer, 'viewer');
  await button(viewer, `${name} 修订 1`).click();
  await expect(button(viewer, '场景对象')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(viewer, '物品库')).toHaveCount(0);
  await openVenueManagement(viewer); await expect(button(viewer, '评审版本')).toBeVisible();
  expect(viewerReads).toBe(0);
  await viewer.close();
});

test('selection shortcuts preserve the current object and open existing candidate paths', async ({ page }, info) => {
  await page.setViewportSize({ width:1280, height:720 });
  await room(page);
  await button(page, '圆桌 10 席').click();
  await page.getByLabel('X 坐标（米）', { exact:true }).fill('5');
  await page.getByLabel('Z 坐标（米）', { exact:true }).fill('4');
  await button(page, '预览放置').click();
  await button(page, '确认保存').click();
  const canvas = page.getByRole('region', { name:'会场平面', exact:true });
  const shape = canvas.locator('[data-venue-entity]');
  await shape.click();
  const id = await shape.getAttribute('data-venue-entity');
  const shortcuts = page.getByRole('group', { name:'选中快捷操作' });
  await expect(shortcuts.getByText(/^圆桌/)).toBeVisible();
  await page.screenshot({ path:info.outputPath('selection-shortcuts.png'), animations:'disabled' });
  await shortcuts.getByRole('button', { name:'快捷定位所选' }).click();
  const more = shortcuts.locator('summary');
  await more.click();
  await expect(button(page, '删除预览')).toBeVisible();
  await more.press('Escape');
  await expect(more).toBeFocused();
  await expect(shape).toHaveClass(/selected/);

  await button(page, '收起属性').click();
  await shortcuts.getByRole('button', { name:'阵列', exact:true }).click();
  await expect(page.getByRole('heading', { name:'批量操作', exact:true })).toBeFocused();
  await button(page, '预览批量操作').click();
  await expect(page.getByRole('heading', { name:'确认批量操作', exact:true })).toBeVisible();
  await button(page, '取消预览').click();
  await button(page, '取消').click();
  await expect(shape).toHaveAttribute('data-venue-entity', id!);
  await expect(page.getByText('已确认 · 修订 2', { exact:true })).toBeVisible();
});
