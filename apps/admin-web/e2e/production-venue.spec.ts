import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { addObject, createRoom, pickOption, openVenueManagement } from "./helpers";

// This journey writes real data. Enable only against a disposable, local v2 fixture.
test.skip(process.env.VENUE_LIVE_E2E !== "1", "requires a dedicated Java/MySQL fixture");

async function connect(page: Page, account = "editor") {
  await page.goto("/venue");
  await page.getByLabel("服务账户", { exact: true }).fill(account);
  await page.getByLabel("服务密码", { exact: true }).fill(`${account}-local`);
  await page.getByRole("button", { name: "连接会场服务", exact: true }).click();
  await pickOption(page, "当前活动", "正式版合成活动 A");
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test("3D shares identities and candidates, keeps view preferences outside history and recovers to 2D", async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 720 });
  await connect(page);
  await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(`3D验收-${crypto.randomUUID().slice(0, 7)}`);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await button(page, '物品库').click(); await button(page, '圆桌 10 席').click();
  await button(page, '预览放置').click(); await button(page, '确认保存').click();
  const flat = page.getByRole('region', { name: '会场平面', exact: true });
  const id = await flat.locator('[data-venue-entity]').first().getAttribute('data-venue-entity');
  await flat.locator('[data-venue-entity]').first().click();
  await button(page, '3D').click();
  const gpu = page.locator('canvas[aria-label="会场3D观察画布"]');
  await expect(gpu).toHaveAttribute('data-object-count', '1');
  await expect(gpu).toHaveAttribute('data-seat-count', '10');
  await expect(gpu).toHaveAttribute('data-selected-entity-id', id!);
  const observation = page.getByRole('group', { name:'3D观察工具', exact:true }).getByText(/观察只读 · 拖动移动相机/);
  await expect(observation).toContainText('圆桌');
  const software = await gpu.getAttribute('data-backend-kind') === 'software';
  if (software) await expect(observation).toContainText('软件后端，建议低配');
  const viewport = await gpu.boundingBox();
  const overviewLabels = Number(await gpu.getAttribute('data-label-count'));
  await button(page, '所选对象').click();
  await expect(gpu).toHaveAttribute('data-camera-mode', 'selected');
  await expect.poll(async () => Number(await gpu.getAttribute('data-label-count'))).toBeGreaterThan(overviewLabels);
  await button(page, '切换低配').click();
  await expect(button(page, '切换标准')).toBeFocused();
  await expect(gpu).toHaveAttribute('data-quality', 'low');
  await expect(observation).not.toContainText('建议低配');
  await expect(gpu).toHaveAttribute('data-pixel-ratio', '1');
  await expect(gpu).toHaveAttribute('data-label-count', '0');
  await button(page, '隐藏近侧墙').click();
  await expect(button(page, '显示全部墙面')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await button(page, '2D').click(); await button(page, '3D').click();
  await expect(gpu).toHaveAttribute('data-camera-mode', 'selected');
  await expect(button(page, '显示全部墙面')).toBeEnabled();
  await expect(gpu).toHaveAttribute('data-quality', 'low');
  await button(page, '切换标准').click();
  await expect(gpu).toHaveAttribute('data-quality', 'standard');
  await expect(page.getByLabel('物品名称', { exact: true })).toHaveCount(0);
  await button(page, '2D').click();
  const objectX = page.getByLabel('X 坐标（米）', { exact: true });
  await objectX.fill('5');
  await button(page, '3D').click();
  await expect(objectX).toHaveCount(0);
  await expect(page.getByText('已保留未保存的属性输入，返回后可继续修改。', { exact:true })).toBeVisible();
  await expect(button(page, '预览修改')).toHaveCount(0);
  await expect(button(page, '删除预览')).toHaveCount(0);
  await expect(button(page, '复制与阵列')).toHaveCount(0);
  await button(page, '返回 2D 编辑').click();
  await expect(objectX).toHaveValue('5');
  await expect(objectX).toBeFocused();
  await expect(objectX).toBeInViewport({ ratio:1 });
  await expect(button(page, '预览修改')).toBeInViewport({ ratio:1 });
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  await page.screenshot({ path:info.outputPath('production-resumed-pose-1280.png'), animations:'disabled' });
  await button(page, '预览修改').click();
  await button(page, '3D').click();
  await expect(gpu).toHaveAttribute('data-preview-count', '1');
  await expect(gpu).toHaveAttribute('data-object-count', '1');
  await expect(page.getByText('候选待确认', { exact: true })).toBeVisible();
  expect((await gpu.boundingBox())?.height).toBe(viewport?.height);
  // DOM事件模拟覆盖故障恢复状态机，不冒充真实驱动/GPU故障资格证据。
  await gpu.dispatchEvent('webglcontextlost', { cancelable: true });
  await expect(flat).toBeVisible();
  await expect(page.getByRole('heading', { name: '确认物品修改', exact: true })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: '3D图形上下文丢失' })).toBeVisible();
  await button(page, '重试3D').click();
  await expect(gpu).toHaveAttribute('data-preview-count', '1');
  await button(page, '取消预览').click();
  await expect(gpu).toHaveAttribute('data-preview-count', '0');
  await expect(objectX).toHaveCount(0);
  await button(page, '返回 2D 编辑').click();
  await expect(objectX).toHaveValue('5');
  await button(page, '还原并退出').click();
  await expect(page.locator('.inspector .object-title')).toBeFocused();
  await expect(flat.locator(`[data-venue-entity="${id}"]`)).toHaveCount(1);
  await expect(page.getByText('已确认 · 修订 2', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("spatial reports persist, recover a lost response, go stale and keep measurement outside history", async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await connect(page);
  const name = `报告验收-${crypto.randomUUID().slice(0, 7)}`;
  await button(page, "新建房间").click();
  await page.getByLabel("房间名称", { exact: true }).fill(name);
  await button(page, "预览房间").click(); await button(page, "确认保存").click();
  await button(page, "物品库").click(); await button(page, "圆桌 10 席").click();
  await button(page, "预览放置").click(); await button(page, "确认保存").click();
  await button(page, "空间要素").click();
  for (const [kind, title, x, z, width, depth] of [
    ["柱体", "中央柱", "9", "6.25", "1", "1"], ["分区", "东分区", "14", "9", "3", "3"],
    ["入口", "东入口", "17.5", "6", "1", "2"], ["主通道", "中央通道", "9", "6", "2", "10"],
  ]) {
    await button(page, "新增空间要素").click(); await pickOption(page, "空间要素类型", kind!);
    await page.getByLabel("空间要素名称", { exact: true }).fill(title!);
    for (const [label, value] of [["要素中心X", x], ["要素中心Z", z], ["要素宽X", width], ["要素深Z", depth]])
      await page.getByLabel(label!, { exact: true }).fill(value!);
    await page.getByLabel("要素来源说明", { exact: true }).fill("合成测试，待核验");
    if (kind === "主通道") {
      await page.getByLabel("通道最小净宽", { exact: true }).fill("1.8");
      await page.getByLabel("通道阈值来源", { exact: true }).fill("工程阈值，非合规标准");
    }
    await button(page, "预览新增要素").click(); await button(page, "确认保存").click();
  }
  await button(page, '3D').click();
  const three = page.locator('canvas[aria-label="会场3D观察画布"]');
  await expect(three).toHaveAttribute('data-feature-count', '4');
  await button(page, '入口人眼').click();
  await expect(three).toHaveAttribute('data-camera-mode', 'eye');
  await page.getByText('要素图层', { exact: true }).click();
  await page.getByRole('checkbox', { name: '入口', exact: true }).press('Space');
  await expect(three).toHaveAttribute('data-visible-feature-count', '3');
  await expect(three).toHaveAttribute('data-feature-count', '4');
  await button(page, '入口人眼').click();
  await expect(page.getByText('入口分类已隐藏，请先显示入口要素再使用入口人眼。', { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: '入口', exact: true }).press('Space');
  await page.getByText('要素图层', { exact: true }).click();
  await button(page, '2D').click();
  const canvas = page.getByRole("region", { name: "会场平面" });
  const baseline = await canvas.boundingBox();
  await page.getByText("要素图层", { exact: true }).click();
  await page.getByRole("checkbox", { name: "柱体", exact: true }).press("Space");
  await openVenueManagement(page); await button(page, "空间检查报告").click();
  const dialog = page.getByRole("dialog", { name: "基础空间检查" });
  await expect(dialog.getByText("尚未检查", { exact: true })).toBeVisible();
  let dropped = false;
  const requests: string[] = [];
  await page.route("**/space-reports", async route => {
    requests.push(route.request().postData()!);
    if (!dropped) { dropped = true; await route.fetch(); await route.abort("connectionfailed"); }
    else await route.continue();
  });
  await button(page, "执行基础检查").click();
  await expect(dialog.getByRole("alert")).toContainText("结果待确认");
  await expect(dialog.getByText("报告生成结果待确认", { exact: true })).toBeVisible();
  await button(page, "使用原检查请求重试").click();
  await expect(dialog.locator('[data-check-id="SP02"][data-check-status="FAIL"]')).toContainText("中央柱");
  await expect(dialog.getByLabel("空间检查摘要", { exact: true })).toBeFocused();
  expect(requests).toHaveLength(2); expect(requests[0]).toBe(requests[1]);
  await expect(dialog.locator('[data-check-id="SP05"][data-check-status="UNKNOWN"]')).toBeVisible();
  await dialog.locator('[data-check-id="SP03"]').getByRole("button", { name: "定位并查看属性", exact: true }).click();
  await expect(page.getByRole("heading", { name: "中央通道", exact: true })).toBeVisible();
  await openVenueManagement(page); await button(page, "空间检查报告").click();
  await dialog.locator('[data-check-id="SP02"]').getByRole("button", { name: "定位并查看属性", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(canvas.locator('[data-spatial-marker^="SP02:"][data-stale="false"]')).toHaveCount(1);
  await expect(page.getByText("已确认 · 修订 6", { exact: true })).toBeVisible();
  expect((await canvas.boundingBox())?.height).toBe(baseline?.height);
  await page.getByLabel('画布显示', { exact: true }).click();
  await page.getByRole('checkbox', { name: '显示标尺与刻度', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: '显示标尺与刻度', exact: true }).press('Escape');
  await button(page, "两点测量").click();
  await canvas.press("Escape");
  await expect(button(page, "两点测量")).toHaveAttribute("aria-pressed", "false");
  await button(page, "两点测量").click();
  const point = async (x: number, z: number) => canvas.locator(":scope > svg").evaluate((svg, value) => {
    const matrix = (svg as SVGSVGElement).getScreenCTM()!;
    const projected = new DOMPoint(value.x, value.z).matrixTransform(matrix);
    // 显式选择整数CSS像素，按该像素的实际世界投影验证测距；避免布局改变后固定误差阈值失真。
    const screen = { x: Math.round(projected.x), y: Math.round(projected.y) };
    const actual = new DOMPoint(screen.x, screen.y).matrixTransform(matrix.inverse());
    return { ...screen, worldX: actual.x, worldZ: actual.y };
  }, { x, z });
  const points = [await point(1, 1), await point(4, 5)];
  for (const p of points) await page.mouse.click(p.x, p.y);
  await expect(canvas.getByRole("status")).toContainText("距离");
  const distance = (await canvas.getByRole("status").innerText()).match(/距离 ([\d.]+) 米/);
  const expectedDistance = Math.hypot(points[1]!.worldX - points[0]!.worldX, points[1]!.worldZ - points[0]!.worldZ);
  expect(Math.abs(Number(distance?.[1]) - expectedDistance)).toBeLessThan(0.001); // 毫米取整。
  await expect(page.getByText("已确认 · 修订 6", { exact: true })).toBeVisible();
  await page.getByLabel("X 坐标（米）", { exact: true }).fill("5");
  await button(page, "预览修改").click(); await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 7", { exact: true })).toBeVisible();
  await expect(canvas.getByText(/距离 [\d.]+ 米/)).toHaveCount(0);
  await expect(canvas.locator('[data-spatial-marker^="SP02:"][data-stale="true"]')).toHaveCount(1);
  await button(page, "空间检查：上次报告已过期，请重检").click();
  await expect(dialog.getByText("上次检查已过期", { exact: true })).toBeVisible();
  await button(page, "重新检查当前布局").click();
  await expect(dialog.locator('[data-check-id="SP02"][data-check-status="PASS"]')).toBeVisible();
  await button(page, "返回画布").click();
  await expect(button(page, "空间检查：已有当前修订的受限报告")).toBeFocused();
  const viewer = await context.newPage(); await connect(viewer, "viewer");
  await viewer.getByRole("button", { name: `${name} 修订 7`, exact: true }).click();
  await openVenueManagement(viewer); await button(viewer, "空间检查报告").click();
  await expect(viewer.getByRole("dialog", { name: "基础空间检查" })).toContainText("当前活动只读");
  await expect(button(viewer, "重新检查当前布局")).toHaveCount(0);
  await button(viewer, '返回画布').click();
  await button(viewer, '3D').click();
  await expect(viewer.locator('canvas[aria-label="会场3D观察画布"]')).toHaveAttribute('data-seat-count', '10');
  await expect(button(viewer, '新建房间')).toHaveCount(0);
  await viewer.close();
});

test("space features preserve seats, support reversible edits and prevent invalid room resizing", async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await connect(page);
  const name = `空间验收-${crypto.randomUUID().slice(0, 7)}`;
  await button(page, "新建房间").click();
  await page.getByLabel("房间名称", { exact: true }).fill(name);
  await button(page, "预览房间").click();
  await button(page, "确认保存").click();
  await button(page, "物品库").click();
  await page.getByRole("button", { name: /^圆桌/ }).click();
  await button(page, "预览放置").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await button(page, "空间要素").click();
  const canvas = page.getByRole("region", { name: "会场平面" });
  const baseline = await canvas.boundingBox();
  await button(page, "新增空间要素").click();
  const fillFeature = async (kind: string, title: string, x: string, z: string, width: string, depth: string) => {
    await pickOption(page, "空间要素类型", kind);
    await page.getByLabel("空间要素名称", { exact: true }).fill(title);
    await page.getByLabel("要素中心X", { exact: true }).fill(x);
    await page.getByLabel("要素中心Z", { exact: true }).fill(z);
    await page.getByLabel("要素宽X", { exact: true }).fill(width);
    await page.getByLabel("要素深Z", { exact: true }).fill(depth);
    await page.getByLabel("要素来源说明", { exact: true }).fill("工程验收录入，待核验");
  };
  await fillFeature("分区", "A 分区", "9", "6.25", "6", "6");
  await button(page, "预览新增要素").click();
  await expect(page.getByRole("heading", { name: "确认空间要素" })).toBeFocused();
  await expect(canvas.locator("[data-feature-id]")).toHaveCount(0);
  await expect(page.getByText("1 件物品 · 10 席", { exact: true }).first()).toBeVisible();
  expect((await canvas.boundingBox())?.height).toBe(baseline?.height);
  await button(page, "取消预览").click();
  await expect(page.getByLabel("空间要素名称", { exact: true })).toHaveValue("A 分区");
  await button(page, "预览新增要素").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();
  await expect(page.getByText("分区内 1 件物品 · 10 席")).toBeVisible();
  await page.getByText("要素图层", { exact: true }).click();
  await page.getByRole("checkbox", { name: "分区", exact: true }).press("Space");
  await expect(canvas.locator("[data-feature-id]")).toHaveCount(0);
  await expect(button(page, "编辑空间要素")).toBeDisabled();
  await button(page, "显示所选要素分类").click();
  await expect(canvas.locator("[data-feature-id]")).toHaveCount(1);
  await button(page, "新增空间要素").click();
  await fillFeature("分区", "重叠分区", "9", "6.25", "5", "5");
  await button(page, "预览新增要素").click();
  await expect(page.getByRole("alert")).toContainText("重叠");
  await pickOption(page, "空间要素类型", "柱体");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByLabel("要素宽X", { exact: true }).fill("1");
  await page.getByLabel("要素深Z", { exact: true }).fill("1");
  await button(page, "取消编辑").click();
  await button(page, "新增空间要素").click();
  await fillFeature("入口", "东入口", "17.5", "6", "1", "2");
  await button(page, "预览新增要素").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 4", { exact: true })).toBeVisible();
  await button(page, "返回房间属性").click();
  await button(page, "调整房间").click();
  await page.getByLabel("房间宽度", { exact: true }).fill("20");
  await button(page, "预览房间").click();
  await expect(page.getByRole("alert")).toContainText("东入口");
  await expect(page.getByText("已确认 · 修订 4", { exact: true })).toBeVisible();
  await button(page, "取消编辑").click();
  await page.getByRole("button", { name: /^A 分区/ }).click();
  await button(page, "编辑空间要素").click();
  await page.getByLabel("空间要素名称", { exact: true }).fill("重命名分区");
  await button(page, "预览修改要素").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 5", { exact: true })).toBeVisible();
  await button(page, "预览删除要素").click();
  await button(page, "取消预览").click();
  await expect(page.getByText("已确认 · 修订 5", { exact: true })).toBeVisible();
  await button(page, "预览删除要素").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 6", { exact: true })).toBeVisible();
  await button(page, "撤销：删除分区 重命名分区").click();
  await expect(page.getByText("已确认 · 修订 7", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^重命名分区/ })).toBeVisible();
  expect((await canvas.boundingBox())?.height).toBe(baseline?.height);
  const viewer = await context.newPage();
  await connect(viewer, "viewer");
  await viewer.getByRole("button", { name: new RegExp(name) }).click();
  await button(viewer, "空间要素").click();
  await viewer.getByRole("button", { name: /^东入口/ }).click();
  await expect(button(viewer, "新增空间要素")).toHaveCount(0);
  await expect(button(viewer, "编辑空间要素")).toHaveCount(0);
  await viewer.close();
});

test("template instance reviews changes on canvas, upgrades and resets the fixed source with undo", async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await connect(page);
  const tag = crypto.randomUUID().slice(0, 7);
  const origin = `升级来源-${tag}`, clone = `活动覆盖-${tag}`, template = `升级模板-${tag}`;
  await button(page, "新建房间").click();
  await page.getByLabel("房间名称", { exact: true }).fill(origin);
  await button(page, "预览房间").click();
  await button(page, "确认保存").click();
  await button(page, "模板库").click();
  await button(page, "保存场馆模板").click();
  await page.getByLabel("模板名称", { exact: true }).fill(template);
  await button(page, "预览保存").click();
  await button(page, "确认保存模板").click();
  await page.getByLabel("新草稿房间名称", { exact: true }).fill(clone);
  await button(page, "预览创建草稿").click();
  await button(page, "确认保存").click();
  await expect(page.getByRole("heading", { level: 1, name: clone, exact: true })).toBeVisible();
  await openVenueManagement(page); await button(page, "草稿").press("Enter");
  await expect(page.locator(".scene-management summary")).toBeFocused();
  await expect(page.locator(".management-menu")).toBeHidden();
  await page.getByRole("button", { name: `${origin} 修订 1`, exact: true }).click();
  await button(page, "物品库").click();
  await button(page, "舞台 0 席").click();
  await button(page, "预览放置").click();
  await button(page, "确认保存").click();
  await button(page, "模板库").click();
  await button(page, "保存场馆模板").click();
  await pickOption(page, "保存方式", `${template} · v1（保存新版）`);
  await button(page, "预览保存").click();
  await button(page, "确认保存模板").click();
  await expect(page.getByRole("button", { name: `${template} 场馆模板 · 最新 v2` })).toBeVisible();
  await button(page, "关闭模板库").click();
  await openVenueManagement(page); await button(page, "草稿").click();
  await page.getByRole("button", { name: `${clone} 修订 1`, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: clone, exact: true })).toBeVisible();

  await openVenueManagement(page); await button(page, "模板来源").click();
  await expect(page.getByText("固定 v1 · 最新 v2 · 1 项本地覆盖")).toBeVisible();
  await button(page, "升级版本").click();

  // 另一个编辑者追加 v3。当前用户重载后仍应保持已选择的 v2，不自动切换目标。
  const peer = await context.newPage();
  await connect(peer);
  await peer.getByRole("button", { name: `${origin} 修订 2`, exact: true }).click();
  await button(peer, "模板库").click();
  await button(peer, "保存场馆模板").click();
  await pickOption(peer, "保存方式", `${template} · v2（保存新版）`);
  await button(peer, "预览保存").click();
  await button(peer, "确认保存模板").click();
  await expect(peer.getByRole("button", { name: `${template} 场馆模板 · 最新 v3` })).toBeVisible();
  await peer.close();
  await button(page, "预览模板变更").click();
  await expect(page.getByRole("alert")).toContainText("模板版本已变化");
  await expect(button(page, "预览模板变更")).toBeDisabled();
  await button(page, "加载最新状态并保留选择").click();
  await expect(page.getByRole("dialog", { name: "模板来源" }).getByText("v2", { exact: true })).toBeVisible();
  await button(page, "预览模板变更").click();
  await expect(page.getByRole("heading", { name: "确认模板变更" })).toBeFocused();
  await expect(page.getByText("0 件物品 · 0 席", { exact: true })).toBeVisible();
  await button(page, "查看变更明细").click();
  const diff = page.getByRole("dialog", { name: "模板变更明细" });
  await expect(diff.getByRole("columnheader", { name: "待应用值" })).toBeVisible();
  await expect(diff.getByText("添加 · 0 席")).toBeVisible();
  await expect(diff.getByText("保留覆盖")).toBeVisible();
  await button(page, "返回画布确认").click();
  await expect(button(page, "查看变更明细")).toBeFocused();
  await button(page, "取消预览").click();
  await expect(page.getByRole("dialog", { name: "模板来源" })).toBeVisible();
  await button(page, "预览模板变更").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: clone, exact: true })).toBeVisible();
  await expect(page.getByText("1 件物品 · 0 席", { exact: true }).first()).toBeVisible();

  await openVenueManagement(page); await button(page, "模板来源").click();
  await button(page, "恢复固定版本").click();
  await button(page, "预览模板变更").click();
  await expect(page.getByText("恢复固定 v2", { exact: true })).toBeVisible();
  await button(page, "确认保存").click();
  await expect(page.getByRole("heading", { level: 1, name: origin, exact: true })).toBeVisible();
  await button(page, "撤销：恢复固定模板").click();
  await expect(page.getByRole("heading", { level: 1, name: clone, exact: true })).toBeVisible();
  await button(page, "撤销：升级模板版本").click();
  await expect(page.getByText("0 件物品 · 0 席", { exact: true })).toBeVisible();
  const viewer = await context.newPage();
  await connect(viewer, "viewer");
  await viewer.getByRole("button", { name: `${clone} 修订 5`, exact: true }).click();
  await openVenueManagement(viewer); await button(viewer, "模板来源").click();
  await expect(viewer.getByText("当前活动只读，可查看固定来源。")).toBeVisible();
  await expect(button(viewer, "预览模板变更")).toHaveCount(0);
  await viewer.close();
});

test("template library saves versions without editing the source and reuses pinned room and table snapshots", async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await connect(page);
  const tag = crypto.randomUUID().slice(0, 7);
  const roomTemplate = `会场模板-${tag}`, tableTemplate = `桌型模板-${tag}`;
  await button(page, "新建房间").click();
  await page.getByLabel("房间名称", { exact: true }).fill(`模板来源-${tag}`);
  await button(page, "预览房间").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 1", { exact: true })).toBeVisible();
  await button(page, "模板库").click();
  await button(page, "保存场馆模板").click();
  await page.getByLabel("模板名称", { exact: true }).fill(roomTemplate);
  await button(page, "预览保存").click();
  await expect(page.getByRole("heading", { name: "保存预览" })).toBeFocused();
  await button(page, "返回编辑").click();
  await expect(page.getByLabel("模板名称", { exact: true })).toHaveValue(roomTemplate);
  await button(page, "预览保存").click();

  // 丢弃一次已经保存的响应；使用原请求重试时必须查到 v1，而不是追加重复版本。
  await page.route("**/template-versions", async route => {
    const saved = await route.fetch();
    expect(saved.status()).toBe(201);
    await route.abort();
  }, { times: 1 });
  await button(page, "确认保存模板").click();
  await expect(page.getByRole("alert")).toContainText("保存结果待确认");
  await expect(button(page, "返回编辑")).toBeDisabled();
  await button(page, "使用原请求重试").click();
  await expect(page.getByRole("button", { name: `${roomTemplate} 场馆模板 · 最新 v1` })).toBeVisible();
  await button(page, "关闭模板库").click();
  await expect(button(page, "模板库")).toBeFocused();
  await expect(page.getByText("已确认 · 修订 1", { exact: true })).toBeVisible();

  await button(page, "物品库").click();
  await page.getByRole("button", { name: /^圆桌/ }).click();
  await button(page, "预览放置").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await button(page, "场景对象").click();
  await page.getByRole("complementary", { name: "活动与会场草稿" }).getByRole("button", { name: /^圆桌.*10 席$/ }).click();
  await button(page, "模板库").click();
  await button(page, "保存桌型模板").click();
  await page.getByLabel("模板名称", { exact: true }).fill(tableTemplate);
  await button(page, "预览保存").click();
  await button(page, "确认保存模板").click();
  await expect(page.getByRole("button", { name: `${tableTemplate} 桌型模板 · 最新 v1` })).toBeVisible();
  await button(page, "保存场馆模板").click();
  await pickOption(page, "保存方式", `${roomTemplate} · v1（保存新版）`);
  await expect(page.getByLabel("模板名称", { exact: true })).toBeDisabled();
  await button(page, "预览保存").click();
  await expect(page.getByRole("region", { name: "模板保存预览" })).toContainText("v2");
  await button(page, "确认保存模板").click();
  await expect(page.getByRole("button", { name: `${roomTemplate} 场馆模板 · 最新 v2` })).toBeVisible();
  await pickOption(page, "固定版本", "v1");
  await page.getByLabel("新草稿房间名称", { exact: true }).fill(`复用旧版-${tag}`);
  await button(page, "预览创建草稿").click();
  await expect(page.getByRole("heading", { name: "确认从模板创建草稿" })).toBeFocused();
  await expect(page.getByRole("complementary", { name: "房间属性" })).toContainText("复制 0 件物品");
  await button(page, "取消预览").click();
  await expect(page.getByLabel("新草稿房间名称", { exact: true })).toHaveValue(`复用旧版-${tag}`);
  await button(page, "预览创建草稿").click();
  await button(page, "确认保存").click();
  await expect(page.getByRole("heading", { level: 1, name: `复用旧版-${tag}`, exact: true })).toBeVisible();
  await expect(page.getByText("0 件物品 · 0 席", { exact: true })).toBeVisible();

  await button(page, "模板库").click();
  await page.getByRole("button", { name: `${tableTemplate} 桌型模板 · 最新 v1` }).click();
  await button(page, "在当前草稿放置").click();
  await button(page, "预览放置").click();
  await expect(page.getByText("固定来源 · 桌型模板 v1")).toBeVisible();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await button(page, "撤销：放置桌型模板").click();
  await expect(page.getByText("0 件物品 · 0 席", { exact: true })).toBeVisible();

  const viewer = await context.newPage();
  await connect(viewer, "viewer");
  await button(viewer, "模板库").click();
  await viewer.getByRole("button", { name: `${roomTemplate} 场馆模板 · 最新 v2` }).click();
  await expect(viewer.getByText("当前活动只读，可查看固定版本。")).toBeVisible();
  await expect(button(viewer, "预览创建草稿")).toHaveCount(0);
});

test("meeting options compare side by side, preview without saving and undo as one edit", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await connect(page);
  await button(page, "新建房间").click();
  await page.getByLabel("房间名称", { exact: true }).fill(`剧院布局-${crypto.randomUUID().slice(0, 8)}`);
  await button(page, "预览房间").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 1", { exact: true })).toBeVisible();
  const start = button(page, "标准会议布局");
  await start.click();
  const dialog = page.getByRole("dialog", { name: "标准会议布局" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(start).toBeFocused();
  await start.click();
  await button(page, "比选三档方案").click();
  const cards = dialog.getByRole("article");
  await expect(cards).toHaveCount(3);
  const positions = await cards.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
  expect(new Set(positions).size).toBe(1);
  const attendance = dialog.getByLabel("目标人数");
  await attendance.fill("99");
  await attendance.press("Tab");
  await expect(cards).toHaveCount(0);
  await button(page, "比选三档方案").click();
  await expect(dialog.getByText("不可生成").first()).toBeVisible();
  await attendance.fill("48");
  await attendance.press("Tab");
  await button(page, "比选三档方案").click();
  await button(page, "预览均衡方案").click();
  await expect(page.getByRole("heading", { name: "确认会议布局" })).toBeFocused();
  await expect(page.getByText("0 件物品 · 0 席", { exact: true })).toBeVisible();
  await expect(page.getByText("候选待确认", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: /^剧院布局-/ })).toBeVisible();
  await button(page, "取消预览").click();
  await expect(dialog).toBeVisible();
  await expect(attendance).toHaveValue("48");
  await button(page, "预览均衡方案").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await expect(page.getByText("6 件物品 · 48 席", { exact: true }).first()).toBeVisible();
  await button(page, "撤销：生成会议布局").click();
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();
  await expect(page.getByText("0 件物品 · 0 席", { exact: true })).toBeVisible();
});

test("desktop venue persists create, recovers a dropped reply and fences a stale edit", async ({ page, context }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await connect(page);
  await button(page, "新建房间").click();
  const name = `联调会场-${crypto.randomUUID().slice(0, 8)}`;
  await page.getByLabel("房间名称", { exact: true }).fill(name);
  const width = page.getByLabel("房间宽度", { exact: true });
  await width.fill("401");
  await expect(button(page, "预览房间")).toBeDisabled();
  await expect(page.getByText("房间宽度须为 1–400 米。", { exact: true })).toBeVisible();
  await width.fill("18.5");
  await expect(width).toHaveValue("18.5");
  await button(page, "预览房间").click();
  await expect(page.getByRole("heading", { name: "确认房间预览" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("房间名称", { exact: true })).toHaveValue(name);
  await expect(page.getByLabel("活动与会场草稿").getByText(name, { exact: true })).toHaveCount(0);
  await button(page, "预览房间").click();

  // Let the real service commit before discarding the response at the browser boundary.
  await page.route("**/api/v2/events/venue-event-a/scene-drafts", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const committed = await route.fetch();
    expect(committed.status()).toBe(201);
    await route.abort();
  });
  await button(page, "确认保存").click();
  await expect(page.getByRole("heading", { name: "保存结果待确认" })).toBeVisible();
  await button(page, "查回命令结果").click();
  await expect(page.getByText("已确认 · 修订 1", { exact: true })).toBeVisible();

  const peer = await context.newPage();
  await connect(peer);
  await peer.getByRole("button", { name: new RegExp(name) }).click();
  await expect(peer.getByText("已确认 · 修订 1", { exact: true })).toBeVisible();
  await button(page, "调整房间").click();
  await button(peer, "调整房间").click();
  await page.getByLabel("房间宽度", { exact: true }).fill("19");
  await expect(page.getByLabel("房间宽度", { exact: true })).toHaveValue("19");
  await peer.getByLabel("房间宽度", { exact: true }).fill("20");
  await button(page, "预览房间").click();
  await button(peer, "预览房间").click();
  await button(peer, "确认保存").click();
  await expect(peer.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await button(page, "确认保存").click();
  await expect(page.getByRole("alert")).toContainText("草稿已变化");
  await expect(page.getByLabel("房间宽度", { exact: true })).toHaveValue("19");
  await expect(button(page, "预览房间")).toBeDisabled();
  await button(page, "加载最新修订并保留输入").click();
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await expect(page.getByLabel("房间宽度", { exact: true })).toHaveValue("19");
  await button(page, "取消编辑").click();
  await peer.close();

  const viewer = await context.newPage();
  await connect(viewer, "viewer");
  await viewer.getByRole("button", { name: new RegExp(name) }).click();
  await expect(viewer.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await expect(viewer.getByText("20 × 12.5 × 4.5 米", { exact: true })).toBeVisible();
  await expect(button(viewer, "调整房间")).toHaveCount(0);
});

for (const [width, height] of [[1280, 720], [1920, 1080]]) {
  test(`room form and candidate controls remain reachable at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await connect(page);
    await button(page, "新建房间").click();
    const field = page.getByLabel("房间宽度", { exact: true });
    await field.fill("");
    await expect(button(page, "预览房间")).toBeDisabled();
    await field.fill("18.75");
    await expect(field).toHaveValue("18.75");
    await expect(button(page, "预览房间")).toBeInViewport();
    await button(page, "预览房间").click();
    await expect(button(page, "确认保存")).toBeInViewport();
    await expect(page.getByText("18.75 × 12.5 × 4.5 米", { exact: false })).toBeVisible();
    await button(page, "取消预览").click();
    await expect(field).toHaveValue("18.75");
    await button(page, "取消编辑").click();
  });
}

test("places a round table and zero-seat equipment without writing the candidate", async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await connect(page);
  await button(page, "新建房间").click();
  const name = `物品验收-${crypto.randomUUID().slice(0, 8)}`;
  await page.getByLabel("房间名称", { exact: true }).fill(name);
  await button(page, "预览房间").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 1", { exact: true })).toBeVisible();
  await button(page, "物品库").click();
  await page.getByRole("button", { name: /^圆桌 10 席$/ }).click();
  const x = page.getByLabel("X 坐标（米）", { exact: true });
  await x.fill("17");
  await expect(button(page, "预览放置")).toBeDisabled();
  await expect(page.getByText("物品或座位超出房间，请调整放置位置。", { exact: true })).toBeVisible();
  await x.fill("5");
  await expect(x).toHaveValue("5");
  await button(page, "预览放置").click();
  await expect(page.getByRole("heading", { name: "确认物品预览" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByText("已确认 · 修订 1", { exact: true })).toBeVisible();
  await expect(x).toHaveValue("5");
  await button(page, "预览放置").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: /^舞台 0 席$/ }).click();
  // A physical click at the center of the SVG resolves to the room center.
  await page.getByRole("region", { name: "会场平面" }).locator(":scope > svg").click();
  // 画布单击直接创建；上方数值路径仍完整验证预览与显式确认。
  await expect(page.getByRole("heading", { name: "确认物品预览" })).toHaveCount(0);
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();

  const viewer = await context.newPage();
  await connect(viewer, "viewer");
  await viewer.getByRole("button", { name: new RegExp(name) }).click();
  await expect(viewer.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();
  await expect(viewer.getByText("2 件物品 · 10 席", { exact: true })).toBeVisible();
  await button(viewer, "场景对象").click();
  await expect(viewer.getByRole("complementary", { name: "活动与会场草稿" }).getByRole("listitem").filter({ hasText: /舞台 .+0 席/ })).toBeVisible();
  await expect(button(viewer, "物品库")).toHaveCount(0);
});

test("single object movement commits on release, while numeric edits require confirmation", async ({ page, context }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await connect(page);
  const name = `编辑验收-${crypto.randomUUID().slice(0, 8)}`;
  await button(page, "新建房间").click();
  await page.getByLabel("房间名称", { exact: true }).fill(name);
  await button(page, "预览房间").click();
  await button(page, "确认保存").click();
  await button(page, "物品库").click();
  await button(page, "圆桌 10 席").click();
  await page.getByLabel("X 坐标（米）", { exact: true }).fill("5");
  await page.getByLabel("Z 坐标（米）", { exact: true }).fill("5");
  await button(page, "预览放置").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  const glyph = page.locator("g[data-venue-entity] ellipse");
  const bounds = (await glyph.boundingBox())!;
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 80, center.y + 35, { steps: 3 });
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.getByLabel("X 坐标（米）", { exact: true })).toHaveValue("5");
  await expect(page.getByLabel("Z 坐标（米）", { exact: true })).toHaveValue("5");

  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 80, center.y + 35, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();
  await expect(page.getByLabel("X 坐标（米）", { exact: true })).not.toHaveValue("5");
  await button(page, "旋转 +15°").click();
  await expect(page.getByText("已确认 · 修订 4", { exact: true })).toBeVisible();
  await expect(page.getByLabel("朝向（°）", { exact: true })).toHaveValue("15");

  const objectName = page.getByLabel("物品名称", { exact: true });
  await objectName.fill("主桌");
  await page.getByLabel("X 坐标（米）", { exact: true }).fill("19");
  await expect(button(page, "预览修改")).toBeDisabled();
  await page.getByLabel("X 坐标（米）", { exact: true }).fill("6");
  await button(page, "预览修改").click();
  await expect(page.getByRole("heading", { name: "确认物品修改" })).toBeFocused();
  await button(page, "取消预览").click();
  await expect(objectName).toHaveValue("主桌");
  await expect(page.getByText("已确认 · 修订 4", { exact: true })).toBeVisible();
  await button(page, "预览修改").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 5", { exact: true })).toBeVisible();

  const viewer = await context.newPage();
  await connect(viewer, "viewer");
  await viewer.getByRole("button", { name: new RegExp(name) }).click();
  await button(viewer, "场景对象").click();
  await viewer.getByRole("button", { name: /^主桌.*10 席$/ }).click();
  await expect(viewer.getByRole("heading", { name: "主桌" })).toBeVisible();
  await expect(viewer.getByText("15°", { exact: true })).toBeVisible();
  await expect(viewer.getByLabel("物品名称", { exact: true })).toHaveCount(0);
});

test("table configuration previews capacity and labels before saving the same table", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await connect(page);
  const draft = `席位验收-${crypto.randomUUID().slice(0, 8)}`;
  await button(page, "新建房间").click();
  await page.getByLabel("房间名称", { exact: true }).fill(draft);
  await button(page, "预览房间").click();
  await button(page, "确认保存").click();
  await button(page, "物品库").click();
  await button(page, "圆桌 10 席").click();
  await button(page, "预览放置").click();
  await button(page, "确认保存").click();
  await button(page, "场景对象").click();
  await page.getByRole("complementary", { name: "活动与会场草稿" }).getByRole("button", { name: /^圆桌 .+10 席$/ }).click();
  const count = page.getByLabel("圆桌席数", { exact: true });
  await expect(count).toHaveValue("10");
  await expect(button(page, "旋转 +15°")).toBeEnabled();
  await expect(button(page, "预览席位配置")).toBeDisabled();
  await count.fill("25");
  await expect(count).toBeFocused();
  await expect(button(page, "预览席位配置")).toBeDisabled();
  await count.fill("12");
  const tableDetails = page.getByText("桌型、席位与编号", { exact:true });
  await tableDetails.press("Enter");
  await expect(tableDetails).toBeFocused();
  await expect(count).toBeHidden();
  await page.screenshot({ path:info.outputPath("production-table-input-collapsed.png"), animations:"disabled" });
  await expect(page.getByText("已确认 · 修订 2", { exact:true })).toBeVisible();
  await tableDetails.press("Enter");
  await expect(count).toHaveValue("12");
  await button(page, "3D").click();
  await expect(count).toHaveCount(0);
  await button(page, "返回 2D 编辑").click();
  await expect(count).toHaveValue("12");
  await expect(page.getByLabel("直径（米）", { exact: true })).toBeFocused();
  await expect(page.getByLabel("直径（米）", { exact: true })).toBeInViewport();
  await page.getByLabel("直径（米）", { exact: true }).fill("2.2");
  await page.getByLabel("席号前缀", { exact: true }).fill("A1");
  await page.getByLabel("起始编号", { exact: true }).fill("7");
  await button(page, "预览席位配置").click();
  await expect(page.getByRole("heading", { name: "确认席位配置" })).toBeFocused();
  await expect(page.getByText("保留 10 · 新增 2 · 移除 0", { exact: true })).toBeVisible();
  await expect(page.getByText("1 件物品 · 10 席", { exact: true })).toBeVisible();
  await button(page, "3D").click();
  const seatComparison = page.locator('dl[aria-label="桌型与席位变更对照"]');
  await expect(seatComparison.getByText("1.8 × 1.8 米", { exact:true })).toBeVisible();
  await expect(seatComparison.getByText("2.2 × 2.2 米", { exact:true })).toBeVisible();
  await expect(seatComparison).toContainText("10 → 12 席");
  await button(page, "返回 2D").click();
  await expect(page.getByRole("heading", { name: "确认席位配置" })).toBeFocused();
  await page.getByText("预览席号", { exact: true }).click();
  await expect(page.getByText("A107", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(count).toHaveValue("12");
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await button(page, "预览席位配置").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();

  await connect(page);
  await page.getByRole("button", { name: new RegExp(draft) }).click();
  await button(page, "场景对象").click();
  await page.getByRole("complementary", { name: "活动与会场草稿" }).getByRole("button", { name: /^圆桌 .+12 席$/ }).click();
  await expect(page.getByLabel("席号前缀", { exact: true })).toHaveValue("A1");
  await expect(page.getByLabel("起始编号", { exact: true })).toHaveValue("7");
  await expect(count).toHaveValue("12");
});

test("deletion can be cancelled, undone and redone after reopening the draft", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await connect(page);
  const draft = `删除验收-${crypto.randomUUID().slice(0, 8)}`;
  await button(page, "新建房间").click();
  await page.getByLabel("房间名称", { exact: true }).fill(draft);
  await button(page, "预览房间").click();
  await button(page, "确认保存").click();
  await button(page, "物品库").click();
  await button(page, "圆桌 10 席").click();
  await button(page, "预览放置").click();
  await button(page, "确认保存").click();
  const glyph = page.locator("g[data-venue-entity]");
  const identity = await glyph.getAttribute("data-venue-entity");
  await button(page, "场景对象").click();
  const round = page.getByRole("complementary", { name: "活动与会场草稿" }).getByRole("button", { name: /^圆桌 .+10 席$/ });
  await round.click();
  await button(page, "删除预览").click();
  await expect(page.getByRole("heading", { name: "确认删除物品" })).toBeFocused();
  await expect(page.getByText("1 件物品 · 10 席", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page, "删除预览")).toBeFocused();
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await button(page, "删除预览").click();
  await button(page, "确认删除").click();
  await expect(page.getByText("0 件物品 · 0 席", { exact: true })).toBeVisible();
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();

  const undo = button(page, "撤销：删除物品");
  await undo.focus();
  await page.keyboard.press("Control+z");
  await expect(page.getByText("已确认 · 修订 4", { exact: true })).toBeVisible();
  await expect(glyph).toHaveAttribute("data-venue-entity", identity!);
  await connect(page);
  await page.getByRole("button", { name: new RegExp(draft) }).click();
  await button(page, "重做：删除物品").click();
  await expect(page.getByText("已确认 · 修订 5", { exact: true })).toBeVisible();
  await expect(glyph).toHaveCount(0);
});

/**
 * 在相同选择下分别收起一侧。每次先复原，再测试另一侧，
 * 避免将单侧布局混成专注模式或用两个不同的选择状态配对。
 */
async function captureMultiPanelStates(page: Page, info: TestInfo, version: 'prototype' | 'production') {
  const selection = page.locator('.selection-shortcuts');
  const surface = page.locator(version === 'prototype' ? '.venue-interactive-svg' : '.room-canvas');
  const bounds = (await surface.boundingBox())!;
  await page.screenshot({ path:info.outputPath(`${version}-multi-shortcuts.png`), animations:'disabled' });
  for (const [side, label, prototypeId, productionId] of [
    ['resources', '资源', '#venue-library', '#production-resources'],
    ['inspector', '属性', '#room-objects', '#production-inspector'],
  ]) {
    const panel = page.locator(version === 'prototype' ? prototypeId : productionId);
    await button(page, `收起${label}`).click();
    await expect(panel).toBeHidden();
    await expect(selection).toContainText(/已选 2/);
    expect((await surface.boundingBox())!.width).toBeGreaterThan(bounds.width);
    await page.screenshot({ path:info.outputPath(`${version}-multi-${side}-collapsed.png`), animations:'disabled' });
    await button(page, `展开${label}`).click();
    await expect(panel).toBeVisible();
    await expect(selection).toContainText(/已选 2/);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(page.viewportSize()!.width);
}

for (const viewport of [{ width:1280, height:720 }, { width:1366, height:768 }, { width:1440, height:900 }, { width:1920, height:1080 }]) {
test(`mixed multi-selection rejects an invalid move and pastes both objects as one edit at ${viewport.width}`, async ({ page }, info) => {
  await page.setViewportSize(viewport);
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await addObject(page, '舞台', 12, 3);
  await button(page, '场景对象').click();
  const prototypeSelection = page.locator('.selection-list input[type=checkbox]');
  await prototypeSelection.first().check();
  await prototypeSelection.last().check();
  await expect(page.locator('.selection-shortcuts')).toContainText(/已选 2/);
  await captureMultiPanelStates(page, info, 'prototype');
  await button(page, '3D').click();
  await expect(page.locator('.room-three canvas')).toBeVisible();
  await expect(page.locator('#room-objects').getByRole('heading', { name:'已选 2 个物品', exact:true })).toBeVisible();
  await button(page, '所选对象').click();

  await page.screenshot({ path:info.outputPath('prototype-multi-3d.png'), animations:'disabled' });
  await connect(page);
  await button(page, "新建房间").click();
  await page.getByLabel("房间名称", { exact: true }).fill(`批量验收-${crypto.randomUUID().slice(0, 8)}`);
  await button(page, "预览房间").click();
  await button(page, "确认保存").click();
  await button(page, "物品库").click();
  for (const [kind, x, z] of [["圆桌 10 席", "5", "5"], ["舞台 0 席", "12", "3"]]) {
    await button(page, kind).click();
    await page.getByLabel("X 坐标（米）", { exact: true }).fill(x);
    await page.getByLabel("Z 坐标（米）", { exact: true }).fill(z);
    await button(page, "预览放置").click();
    await button(page, "确认保存").click();
  }
  await button(page, "场景对象").click();
  const library = page.getByRole("complementary", { name: "活动与会场草稿" });
  const roundRow = library.getByRole("button", { name: /^圆桌 .+ 10 席$/ });
  const stageRow = library.getByRole("button", { name: /^舞台 .+ 0 席$/ });
  await roundRow.click();
  await stageRow.click();
  await expect(roundRow).toHaveAttribute('aria-pressed', 'true');
  await expect(roundRow).toHaveAccessibleDescription('次选');
  await expect(stageRow).toHaveAccessibleDescription('主选');
  await expect(page.getByRole("heading", { name: "已选 2 件物品" })).toBeVisible();
  const shortcuts = page.getByRole('group', { name:'选中快捷操作' });
  await expect(shortcuts.getByText('已选 2 件物品', { exact:true })).toBeVisible();
  const selectionSummary = page.getByRole('group', { name:'当前选择摘要' });
  await expect(selectionSummary).toContainText(/主选 舞台/);
  await expect(selectionSummary).toContainText('1 桌组 · 1 设备 · 10 席');
  await expect(selectionSummary).toContainText('类型 混合 · 尺寸 不同值');
  await expect(selectionSummary).toContainText('X 不同值 · Z 不同值 · 朝向 0°');
  await expect(page.getByRole('heading', { name:'批量移动与排布' })).toBeVisible();
  const moveX = page.getByLabel('水平偏移 dX（米）', { exact:true });
  await expect(moveX).toHaveValue('0');
  await expect(page.getByRole('group', { name:'批量模式' })).toHaveCount(0);
  await expect(button(page, '预览整体移动')).toBeDisabled();
  await expect(shortcuts.getByRole('button', { name:'整体移动' })).toBeEnabled();
  const selectionGlyphs = page.locator('[data-venue-entity].selected');
  await expect(selectionGlyphs).toHaveCount(2);
  await expect(selectionGlyphs.first()).toHaveClass(/secondary/);
  await expect(selectionGlyphs.last()).not.toHaveClass(/secondary/);
  await expect(selectionGlyphs.locator('[data-selection-outline]')).toHaveCount(2);
  await expect(selectionGlyphs.first().locator('[data-selection-outline]')).toHaveCSS('pointer-events', 'none');
  await captureMultiPanelStates(page, info, 'production');
  await expect(page.getByText('已确认 · 修订 3', { exact:true })).toBeVisible();
  await button(page, '3D').click();
  await expect(page.locator('canvas[aria-label="会场3D观察画布"]')).toBeVisible();
  await expect(selectionSummary).toContainText(/主选 舞台/);
  await expect(selectionSummary).toContainText('1 桌组 · 1 设备 · 10 席');
  await expect(button(page, '所选对象')).toBeEnabled();
  await button(page, '收起属性').click();
  const threeShortcut = page.getByRole('group', { name:'3D选中快捷操作' });
  await expect(threeShortcut).toContainText('已选 2 件物品');
  await threeShortcut.getByRole('button', { name:'定位所选' }).click();
  await expect(page.locator('canvas[aria-label="会场3D观察画布"]')).toHaveAttribute('data-camera-mode', 'selected');
  await page.screenshot({ path:info.outputPath('production-multi-3d.png'), animations:'disabled' });
  const threeCanvas = page.locator('canvas[aria-label="会场3D观察画布"]');
  const expandedWidth = await threeCanvas.getAttribute('data-rendered-width');
  await button(page, '展开属性').click();
  await expect(threeCanvas).not.toHaveAttribute('data-rendered-width', expandedWidth!);
  await expect(threeCanvas).toHaveAttribute('data-camera-mode', 'selected');
  await page.screenshot({ path:info.outputPath('production-multi-3d-restored.png'), animations:'disabled' });
  await expect(page.getByText('已确认 · 修订 3', { exact:true })).toBeVisible();
  await button(page, '返回 2D 编辑').click();
  await expect(moveX).toBeFocused();
  await expect(moveX).toHaveValue('0');
  await expect(selectionGlyphs).toHaveCount(2);
  await shortcuts.getByRole('button', { name:'排列', exact:true }).click();
  await expect(page.getByRole('heading', { name:'批量操作', exact:true })).toBeFocused();
  await expect(selectionSummary).toContainText('1 桌组 · 1 设备 · 10 席');
  await expect(page.getByText('批量参数待预览', { exact:true })).toBeVisible();
  await page.screenshot({ path:info.outputPath('production-batch-context.png'), animations:'disabled' });
  await button(page, '取消').click();
  await moveX.fill('4');
  await expect(moveX).toBeFocused();
  await expect(shortcuts).toHaveCount(0);
  await button(page, "预览批量操作").click();
  await expect(page.getByRole("alert")).toContainText("物品或座位超出房间");
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();
  await page.getByRole("complementary", { name: "房间属性" }).getByRole("button", { name: "取消", exact: true }).click();

  const canvas = page.getByRole("region", { name: "会场平面" });
  await canvas.focus();
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await page.getByLabel("复制偏移 dX（米）", { exact: true }).fill("0");
  await page.getByLabel("复制偏移 dZ（米）", { exact: true }).fill("4");
  await button(page, "预览批量操作").click();
  await expect(page.getByRole("heading", { name: "确认批量操作" })).toBeVisible();
  await expect(page.getByText("2 件物品 · 10 席", { exact: true })).toBeVisible();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 4", { exact: true })).toBeVisible();
  await expect(page.getByText("4 件物品 · 20 席", { exact: true })).toBeVisible();
  await button(page, "撤销：复制物品").click();
  await expect(page.getByText("已确认 · 修订 5", { exact: true })).toBeVisible();
  await expect(page.getByText("2 件物品 · 10 席", { exact: true })).toBeVisible();
  // 多选快捷旋转已改为一次校验后直存，批量删除仍需显式确认。
  if (await roundRow.getAttribute('aria-pressed') !== 'true') await roundRow.click();
  if (await stageRow.getAttribute('aria-pressed') !== 'true') await stageRow.click();
  await expect(selectionSummary).toContainText('X 不同值 · Z 不同值 · 朝向 0°');
  await shortcuts.getByRole('button', { name:'旋转 +15°', exact:true }).click();
  await expect(page.getByText('已确认 · 修订 6', { exact:true })).toBeVisible();
  await expect(page.getByRole('region', { name:'画布候选确认' })).toHaveCount(0);
});

}

test("canvas box selection and group drag preserve one revision and recover a stale release", async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await connect(page);
  const draft = `框选验收-${crypto.randomUUID().slice(0, 8)}`;
  await button(page, "新建房间").click();
  await page.getByLabel("房间名称", { exact: true }).fill(draft);
  await button(page, "预览房间").click();
  await button(page, "确认保存").click();
  await button(page, "物品库").click();
  for (const [kind, x, z] of [["圆桌 10 席", "5", "5"], ["舞台 0 席", "12", "3"]]) {
    await button(page, kind).click();
    await page.getByLabel("X 坐标（米）", { exact: true }).fill(x);
    await page.getByLabel("Z 坐标（米）", { exact: true }).fill(z);
    await button(page, "预览放置").click();
    await button(page, "确认保存").click();
  }
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();
  const svg = page.getByRole("region", { name: "会场平面" }).locator(":scope > svg");
  const screen = (x: number, z: number) => svg.evaluate((node, p) => {
    const xy = new DOMPoint(p.x, p.z).matrixTransform((node as SVGSVGElement).getScreenCTM()!);
    return { x: xy.x, y: xy.y };
  }, { x, z });
  const move = async (x: number, z: number) => {
    const p = await screen(x, z);
    await page.mouse.move(p.x, p.y, { steps: 3 });
  };
  const box = async () => {
    await move(3, 1); await page.mouse.down(); await move(13, 7); await page.mouse.up();
  };
  await box();
  await expect(page.getByRole("heading", { name: /^圆桌 / })).toBeVisible();
  await page.keyboard.down("Control");
  await box();
  await page.keyboard.up("Control");
  await expect(page.getByRole("heading", { name: "已选 2 件物品" })).toBeVisible();
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();

  await move(5, 5); await page.mouse.down(); await move(6, 5.5);
  await expect(page.getByText("正在移动 2 件物品 · 松手保存", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape"); await page.mouse.up();
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();

  await move(5, 5); await page.mouse.down(); await move(9, 5);
  await page.mouse.up();
  await expect(page.getByRole("alert")).toContainText("舞台");
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();

  await move(5, 5); await page.mouse.down(); await page.keyboard.down("Shift");
  await move(6, 5.5); await page.mouse.up(); await page.keyboard.up("Shift");
  await expect(page.getByText("已确认 · 修订 4", { exact: true })).toBeVisible();
  const confirmed = svg.locator("g[data-venue-entity]");
  const translations = await confirmed.evaluateAll(nodes => nodes.map(node =>
    node.getAttribute("transform")!.match(/translate\(([-\d.]+) ([-\d.]+)\)/)!.slice(1, 3).map(Number)));
  expect(translations[0][1]).toBe(5);
  expect(translations[1][1]).toBe(3);
  expect(translations[1][0] - translations[0][0]).toBeCloseTo(7, 8);
  expect(translations[0][0]).toBeCloseTo(6, 1);

  const peer = await context.newPage();
  await connect(peer);
  await peer.getByRole("button", { name: new RegExp(draft) }).click();
  await button(peer, "撤销：批量变换").click();
  await expect(peer.getByText("已确认 · 修订 5", { exact: true })).toBeVisible();
  await move(6, 5); await page.mouse.down(); await move(7, 5); await page.mouse.up();
  await expect(page.getByRole("alert")).toContainText("草稿已变化");
  await button(page, "加载最新修订并保留输入").click();
  await expect(page.getByText("已确认 · 修订 5", { exact: true })).toBeVisible();
  await expect(page.getByLabel("水平偏移 dX（米）", { exact: true })).not.toHaveValue("0");
  await expect(button(page, "确认保存")).toHaveCount(0);
});

test("desktop arrangement, array and batch removal share the same preview and history", async ({ page }, info) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await connect(page);
  await button(page, "新建房间").click();
  await page.getByLabel("房间名称", { exact: true }).fill(`排列验收-${crypto.randomUUID().slice(0, 8)}`);
  await button(page, "预览房间").click(); await button(page, "确认保存").click();
  await button(page, "物品库").click();
  for (const [kind, x, z] of [["圆桌 10 席", "5", "3"], ["讲台 0 席", "10", "5"], ["舞台 0 席", "13", "6"]]) {
    await button(page, kind).click();
    await page.getByLabel("X 坐标（米）", { exact: true }).fill(x);
    await page.getByLabel("Z 坐标（米）", { exact: true }).fill(z);
    await button(page, "预览放置").click(); await button(page, "确认保存").click();
  }
  await button(page, "场景对象").click();
  const library = page.getByRole("complementary", { name: "活动与会场草稿" });
  const podium = library.getByRole("button", { name: /^讲台 .+ 0 席$/ });
  const stage = library.getByRole("button", { name: /^舞台 .+ 0 席$/ });
  const round = library.getByRole("button", { name: /^圆桌 .+ 10 席$/ });
  await round.click(); await podium.click(); await stage.click();
  const directions = page.getByRole("group", { name: "对齐目标", exact: true });
  const front = directions.getByRole("button", { name: "前缘", exact: true });
  await expect(page.getByLabel("水平偏移 dX（米）", { exact: true })).toBeVisible();
  await page.screenshot({ path:info.outputPath("arrangement-direct.png"), animations:"disabled" });
  await front.click();
  await expect(page.getByText("对齐物品", { exact: true })).toBeVisible();
  await expect(page.getByText("已确认 · 修订 4", { exact: true })).toBeVisible();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 5", { exact: true })).toBeVisible();
  await page.getByRole("group", { name: "分布轴", exact: true }).getByRole("button", { name: "X 轴", exact: true }).click();
  await expect(page.getByText("等距分布", { exact: true })).toBeVisible();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 6", { exact: true })).toBeVisible();

  await podium.click(); await stage.click();
  await button(page, "复制与阵列").click();
  await button(page, "预览批量操作").click();
  await expect(page.getByText("生成阵列", { exact: true })).toBeVisible();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 7", { exact: true })).toBeVisible();
  await stage.click();
  await button(page, "批量删除预览").click();
  await expect(page.getByText("批量删除", { exact: true })).toBeVisible();
  await button(page, "取消预览").click();
  await expect(page.getByText("已确认 · 修订 7", { exact: true })).toBeVisible();
  await button(page, "预览批量操作").click();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 8", { exact: true })).toBeVisible();
  await button(page, "撤销：批量删除").click();
  await expect(page.getByText("已确认 · 修订 9", { exact: true })).toBeVisible();
});
