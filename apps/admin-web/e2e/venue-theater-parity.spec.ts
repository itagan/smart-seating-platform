import { expect, test, type Locator, type Page } from '@playwright/test';
import { createRoom, objects, pickOption } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact:true });

async function connect(page: Page, actor: 'editor' | 'viewer') {
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact:true }).fill(actor);
  await page.getByLabel('服务密码', { exact:true }).fill(`${actor}-local`);
  await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A');
}

/** 在模型坐标系读取 SVG 确认实例位置。两版各自分配稳定身份，位置与朝向才是几何对照项。 */
async function poses(glyphs: Locator) {
  return glyphs.evaluateAll(nodes => nodes.map(node => {
    const transforms = (node as SVGGElement).transform.baseVal;
    let matrix = new DOMMatrix();
    for (let index = 0; index < transforms.numberOfItems; index++) {
      matrix = matrix.multiply(transforms.getItem(index).matrix);
    }
    return [matrix.e, matrix.f, matrix.a, matrix.b].map(number => Number(number.toFixed(3)));
  }).sort((a,b) => a[1] - b[1] || a[0] - b[0]));
}

for (const [width, height] of [[1280,720], [1366,768], [1440,900], [1920,1080]] as const) {
  test(`balanced theater 48-seat prototype and production comparison at ${width}`, async ({ page, context }, info) => {
    await page.setViewportSize({ width, height });
    await createRoom(page);
    await button(page, '标准会议布局').click();
    await pickOption(page, '会议形式', '剧院式');
    await page.getByLabel('目标人数', { exact:true }).fill('48');
    await button(page, '生成均衡预览').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.inventory-bar')).toContainText('0 个物品 · 0 业务席位');
    await expect(button(page, '确认对象操作')).toBeInViewport({ ratio:1 });
    await page.screenshot({ path:info.outputPath('prototype-theater-candidate.png'), animations:'disabled' });
    await button(page, '确认对象操作').click();
    const prototypeGlyphs = objects(page);
    await expect(prototypeGlyphs).toHaveCount(6);
    await expect(prototypeGlyphs.and(page.locator('.venue-object-selected'))).toHaveCount(6);
    await expect(prototypeGlyphs.locator('[data-seat-id]')).toHaveCount(48);
    const prototypePoses = await poses(prototypeGlyphs);
    await page.screenshot({ path:info.outputPath('prototype-theater-2d.png'), animations:'disabled' });
    await button(page, '3D').click();
    await expect(page.locator('.room-three canvas')).toBeVisible();
    await page.screenshot({ path:info.outputPath('prototype-theater-3d.png'), animations:'disabled' });

    await connect(page, 'editor');
    const name = `剧院 48 席-${crypto.randomUUID().slice(0, 7)}`;
    await button(page, '新建房间').click();
    await page.getByLabel('房间名称', { exact:true }).fill(name);
    await button(page, '预览房间').click();
    await button(page, '确认保存').click();
    await expect(page.getByText('已确认 · 修订 1', { exact:true })).toBeVisible();
    const scene = page.getByRole('region', { name:'会场平面', exact:true });
    const bounds = await scene.boundingBox();
    const svg = scene.locator(':scope > svg');
    await button(page, '缩小画布').click();
    const beforeCandidate = await svg.getAttribute('viewBox');
    await button(page, '标准会议布局').click();
    await pickOption(page, '会议形式', '剧院式');
    const attendance = page.getByLabel('目标人数', { exact:true });
    await attendance.fill('48');
    await attendance.press('Tab');
    await button(page, '比选三档方案').click();
    await button(page, '预览均衡方案').click();
    const candidate = page.getByRole('region', { name:'画布候选确认' });
    await expect(candidate.getByRole('heading', { name:'确认会议布局' })).toBeFocused();
    await expect(page.getByText('0 件物品 · 0 席', { exact:true })).toBeVisible();
    await expect(candidate.getByRole('button', { name:'确认保存' })).toBeInViewport({ ratio:1 });
    await expect(svg).not.toHaveAttribute('viewBox', beforeCandidate!);
    const ghost = scene.locator('[data-meeting-ghost]');
    await expect(ghost).toHaveCount(6);
    await expect(ghost.first()).toHaveCSS('opacity', '0.65');
    await expect(ghost.locator('.candidate-outline')).toHaveCount(6);
    // 只计直接属于物品的椅圈，讲台装饰中的麦克风也包含一个圆形。
    await expect(ghost.locator(':scope > circle')).toHaveCount(48);
    await expect(scene.locator('[data-label-key^="meeting:"][data-label-visible="true"]').first()).toBeVisible();
    const panelTop = (await candidate.boundingBox())!.y;
    const bottom = await ghost.evaluateAll(nodes => Math.max(...nodes.map(node => node.getBoundingClientRect().bottom)));
    expect(bottom).toBeLessThan(panelTop);
    expect(await scene.boundingBox()).toEqual(bounds);
    await page.screenshot({ path:info.outputPath('production-theater-candidate.png'), animations:'disabled' });
    await button(page, '3D').click();
    await expect(page.locator('canvas[aria-label="会场3D观察画布"]')).toHaveAttribute('data-preview-count', '6');
    await expect(candidate.getByRole('button', { name:'取消预览' })).toBeInViewport({ ratio:1 });
    await candidate.getByRole('button', { name:'适应候选范围' }).click();
    await expect(scene).toBeVisible();
    await candidate.getByRole('button', { name:'取消预览' }).click();
    await expect(attendance).toHaveValue('48');
    await expect(svg).toHaveAttribute('viewBox', beforeCandidate!);
    await button(page, '预览均衡方案').click();
    if (width === 1366) {
      await page.route('**/scene-drafts/*/commands', async route => {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        await route.abort();
      }, { times:1 });
    }
    await candidate.getByRole('button', { name:'确认保存' }).click();
    if (width === 1366) {
      await expect(candidate.getByRole('heading', { name:'保存结果待确认' })).toBeFocused();
      await expect(page.getByText('已确认 · 修订 1', { exact:true })).toBeVisible();
      await candidate.getByRole('button', { name:'查回命令结果' }).click();
    }
    await expect(svg).toHaveAttribute('viewBox', beforeCandidate!);
    await button(page, '适应全场').click();
    await expect(page.getByText('已确认 · 修订 2', { exact:true })).toBeVisible();
    await expect(page.getByText('6 件物品 · 48 席', { exact:true })).toBeVisible();
    const glyphs = scene.locator('[data-venue-entity]');
    await expect(glyphs).toHaveCount(6);
    await expect(glyphs.and(page.locator('.selected'))).toHaveCount(6);
    const batch = page.getByRole('complementary', { name:'房间属性' });
    const dx = batch.getByLabel('水平偏移 dX（米）', { exact:true });
    const dz = batch.getByLabel('进深偏移 dZ（米）', { exact:true });
    await expect(dx).toHaveValue('0');
    await expect(dz).toHaveValue('0');
    const xBounds = (await dx.boundingBox())!;
    const zBounds = (await dz.boundingBox())!;
    expect(xBounds.y).toEqual(zBounds.y);
    await expect(batch.getByText('水平偏移 dX（米）', { exact:true })).toHaveCSS('margin-top', '0px');
    expect(xBounds.height).toBeLessThanOrEqual(32);
    await expect(batch.getByRole('button', { name:'预览整体移动' })).toBeInViewport({ ratio:1 });
    const productionPoses = await poses(glyphs);
    await info.attach('confirmed-geometry', { body:JSON.stringify({ prototypePoses, productionPoses }, null, 2), contentType:'application/json' });
    expect(productionPoses).toEqual(prototypePoses);
    const ids = await glyphs.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-venue-entity')).sort());
    await page.screenshot({ path:info.outputPath('production-theater-2d.png'), animations:'disabled' });
    await button(page, '3D').click();
    const three = page.locator('canvas[aria-label="会场3D观察画布"]');
    await expect(three).toHaveAttribute('data-object-count', '6');
    await expect(three).toHaveAttribute('data-seat-count', '48');
    await page.screenshot({ path:info.outputPath('production-theater-3d.png'), animations:'disabled' });

    const viewer = await context.newPage();
    await viewer.setViewportSize({ width, height });
    await connect(viewer, 'viewer');
    await button(viewer, `${name} 修订 2`).click();
    await expect(viewer.getByText('6 件物品 · 48 席', { exact:true })).toBeVisible();
    const reopened = viewer.locator('[data-venue-entity]');
    expect(await reopened.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-venue-entity')).sort())).toEqual(ids);
    await viewer.close();
  });
}
