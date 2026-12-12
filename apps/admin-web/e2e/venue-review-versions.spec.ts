import { expect, test, type Page } from '@playwright/test';
import { pickOption, openVenueManagement } from './helpers';

// 仅向独立本地 Java/MySQL 夹具写入合成数据；评审不是正式发布。
test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires dedicated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function connect(page: Page, actor = 'editor') {
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact: true }).fill(actor);
  await page.getByLabel('服务密码', { exact: true }).fill(`${actor}-local`);
  await button(page, '连接会场服务').click(); await pickOption(page, '当前活动', '正式版合成活动 A');
}
async function createRoom(page: Page, name: string) {
  await button(page, '新建房间').click(); await page.getByLabel('房间名称', { exact: true }).fill(name);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
}

test('fixed review survives dropped response, later edits, reload and viewer access', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connect(page); const name = `固定评审-${crypto.randomUUID().slice(0, 6)}`;
  await createRoom(page, name);
  await button(page, '物品库').click(); await button(page, '圆桌 10 席').click();
  await button(page, '预览放置').click(); await button(page, '确认保存').click();
  const entityId = await page.getByRole('region', { name: '会场平面', exact: true })
    .locator('[data-venue-entity]').getAttribute('data-venue-entity');
  await openVenueManagement(page); await button(page, '空间检查报告').click(); await button(page, '执行基础检查').click();
  await expect(page.getByRole('dialog', { name: '基础空间检查' }).getByText('本次受限检查完成', { exact: true })).toBeVisible();
  await button(page, '返回画布').click();
  await openVenueManagement(page); await button(page, '评审版本').click();
  const dialog = page.getByRole('dialog', { name: '评审版本', exact: true });
  await expect(dialog.getByText('尚无评审版本', { exact: true })).toBeVisible();
  await dialog.getByLabel('评审名称', { exact: true }).fill('场务第一轮');
  const requests: string[] = []; let lost = false;
  await page.route('**/review-versions', async route => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    requests.push(route.request().postData()!);
    if (!lost) { lost = true; await route.fetch(); await route.abort('connectionfailed'); }
    else await route.continue();
  });
  await dialog.getByRole('button', { name: '保存当前确认态评审', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('结果待确认');
  await expect(dialog.getByLabel('评审名称', { exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: '使用原评审请求重试', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: '场务第一轮', exact: true })).toBeVisible();
  expect(requests).toHaveLength(2); expect(requests[0]).toBe(requests[1]);
  await expect(dialog.getByText('10 席', { exact: false }).first()).toBeVisible();
  const fixed = dialog.getByRole('region', { name: '固定评审布局', exact: true });
  await expect(fixed.locator(`[data-venue-entity="${entityId}"]`)).toHaveCount(1);
  await fixed.getByRole('button', { name: '3D', exact: true }).click();
  await expect(fixed.locator('canvas')).toHaveAttribute('data-seat-count', '10');
  await expect(fixed.getByRole('button', { name:'显示全部墙面', exact:true })).toHaveAttribute('aria-pressed', 'true');
  // 元数据展开应只滚动资料区，不改变三维画布高度。
  const before = await fixed.boundingBox();
  await dialog.getByText('固定身份、时间与来源', { exact: true }).click();
  const after = await fixed.boundingBox(); expect(after?.height).toBe(before?.height);
  await dialog.getByText('当时空间报告（基线修订 2）', { exact: true }).click();
  await expect(dialog.getByText(/报告按固定输入计算/)).toBeVisible();
  // 资料区可滚动，但不能把顶部创建表单卷进 overflow:hidden 的外层而无法用鼠标返回。
  await expect(dialog.getByLabel('评审名称', { exact: true })).toBeInViewport();
  expect(await dialog.locator('.el-dialog__body').evaluate(element => element.scrollTop)).toBe(0);
  await dialog.getByRole('button', { name: '返回草稿', exact: true }).click();
  // 打开评审时管理菜单收起，返回后焦点须落在可见的管理入口。
  const management = page.locator('.scene-management summary');
  await expect(management).toBeVisible();
  await expect(management).toBeFocused();
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await page.getByRole('region', { name: '会场平面', exact: true }).locator('[data-venue-entity]').click();
  await page.getByLabel('圆桌席数', { exact: true }).fill('12');
  await button(page, '预览席位配置').click(); await button(page, '确认保存').click();
  await openVenueManagement(page); await button(page, '评审版本').click();
  await expect(dialog.getByText(/评审基于旧修订/)).toBeVisible();
  await dialog.getByLabel('评审名称', { exact: true }).fill('场务第二轮');
  await dialog.getByRole('button', { name: '保存当前确认态评审', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: '场务第二轮', exact: true })).toBeVisible();
  await expect(dialog.getByText('此版本未附当前修订的空间报告。', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: /评审 #1 · 场务第一轮/ }).click();
  await fixed.getByRole('button', { name: '3D', exact: true }).click();
  await expect(fixed.locator('canvas')).toHaveAttribute('data-seat-count', '10');
  await dialog.getByRole('button', { name: '返回草稿', exact: true }).click();
  await page.reload(); await connect(page);
  await button(page, `${name} 修订 3`).click(); await openVenueManagement(page); await button(page, '评审版本').click();
  await dialog.getByRole('button', { name: /评审 #1 · 场务第一轮/ }).click();
  await expect(dialog.getByRole('region', { name: '固定评审布局', exact: true })
    .locator(`[data-venue-entity="${entityId}"]`)).toHaveCount(1);
  const viewer = await context.newPage(); await connect(viewer, 'viewer');
  await button(viewer, `${name} 修订 3`).click(); await openVenueManagement(viewer); await button(viewer, '评审版本').click();
  const readOnly = viewer.getByRole('dialog', { name: '评审版本', exact: true });
  await expect(readOnly.getByLabel('评审名称', { exact: true })).toHaveCount(0);
  await readOnly.getByRole('button', { name: /评审 #1 · 场务第一轮/ }).click();
  await expect(readOnly.getByRole('heading', { name: '场务第一轮', exact: true })).toBeVisible();
  await viewer.close(); expect(errors).toEqual([]);
});

test('stale review creation preserves its name and requires an explicit reload before a new baseline', async ({ page, context }) => {
  await connect(page); const name = `评审冲突-${crypto.randomUUID().slice(0, 6)}`;
  await createRoom(page, name);
  const other = await context.newPage(); await connect(other);
  await button(other, `${name} 修订 1`).click();
  await openVenueManagement(page); await button(page, '评审版本').click();
  const dialog = page.getByRole('dialog', { name: '评审版本', exact: true });
  await dialog.getByLabel('评审名称', { exact: true }).fill('保留名称');
  await button(other, '调整房间').click(); await other.getByRole('spinbutton', { name: '房间宽度', exact: true }).fill('22');
  await button(other, '预览房间').click(); await button(other, '确认保存').click();
  await dialog.getByRole('button', { name: '保存当前确认态评审', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('草稿已变化');
  await expect(dialog.getByLabel('评审名称', { exact: true })).toHaveValue('保留名称');
  await dialog.getByRole('button', { name: '加载最新草稿并核对', exact: true }).click();
  await expect(dialog.getByLabel('评审名称', { exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: '保存当前确认态评审', exact: true }).click();
  await expect(dialog.getByText('基线修订 2 · 当前草稿修订 2', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '返回草稿', exact: true }).click();
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await other.close();
});
