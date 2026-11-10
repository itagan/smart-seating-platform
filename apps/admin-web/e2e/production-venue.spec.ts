import { expect, test, type Page } from "@playwright/test";
import { pickOption } from "./helpers";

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

test("desktop venue persists create, recovers a dropped reply and fences a stale edit", async ({ page, context }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await connect(page);
  await button(page, "新建房间").click();
  const name = `联调会场-${crypto.randomUUID().slice(0, 8)}`;
  await page.getByLabel("房间名称", { exact: true }).fill(name);
  const width = page.getByLabel("房间宽度", { exact: true });
  await width.fill("201");
  await expect(button(page, "预览房间")).toBeDisabled();
  await expect(page.getByText("房间宽度须为 1–200 米。", { exact: true })).toBeVisible();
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
  await page.getByRole("region", { name: "会场平面" }).locator("svg").click();
  await expect(page.getByRole("heading", { name: "确认物品预览" })).toBeVisible();
  await button(page, "确认保存").click();
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();

  const viewer = await context.newPage();
  await connect(viewer, "viewer");
  await viewer.getByRole("button", { name: new RegExp(name) }).click();
  await expect(viewer.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();
  const inspector = viewer.getByRole("complementary", { name: "房间属性" });
  await expect(inspector.getByText("2 件物品 · 10 席", { exact: true })).toBeVisible();
  await expect(inspector.getByRole("listitem").filter({ hasText: /舞台 .+ · 0 席/ })).toBeVisible();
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
  await expect(page.getByText("X 5 米 · Z 5 米", { exact: true })).toBeVisible();

  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 80, center.y + 35, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByText("已确认 · 修订 3", { exact: true })).toBeVisible();
  await expect(page.getByText("X 5 米 · Z 5 米", { exact: true })).toHaveCount(0);
  await button(page, "旋转 +15°").click();
  await expect(page.getByText("已确认 · 修订 4", { exact: true })).toBeVisible();
  await expect(page.getByText("15°", { exact: true })).toBeVisible();

  await button(page, "编辑属性").click();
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
  await viewer.getByRole("button", { name: "主桌 · 10 席" }).click();
  await expect(viewer.getByRole("heading", { name: "主桌" })).toBeVisible();
  await expect(viewer.getByText("15°", { exact: true })).toBeVisible();
  await expect(button(viewer, "编辑属性")).toHaveCount(0);
});

test("table configuration previews capacity and labels before saving the same table", async ({ page }) => {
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
  await page.getByRole("button", { name: /^圆桌 .+ · 10 席$/ }).click();
  await button(page, "配置桌型与席位").click();
  const count = page.getByLabel("圆桌席数", { exact: true });
  await count.fill("25");
  await expect(button(page, "预览席位配置")).toBeDisabled();
  await count.fill("12");
  await page.getByLabel("直径（米）", { exact: true }).fill("2.2");
  await page.getByLabel("席号前缀", { exact: true }).fill("A1");
  await page.getByLabel("起始编号", { exact: true }).fill("7");
  await button(page, "预览席位配置").click();
  await expect(page.getByRole("heading", { name: "确认席位配置" })).toBeFocused();
  await expect(page.getByText("保留 10 · 新增 2 · 移除 0", { exact: true })).toBeVisible();
  await expect(page.getByText("1 件物品 · 10 席", { exact: true })).toBeVisible();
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
  await page.getByRole("button", { name: /^圆桌 .+ · 12 席$/ }).click();
  await button(page, "配置桌型与席位").click();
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
  const round = page.getByRole("button", { name: /^圆桌 .+ · 10 席$/ });
  await round.click();
  await button(page, "预览删除").click();
  await expect(page.getByRole("heading", { name: "确认删除物品" })).toBeFocused();
  await expect(page.getByText("1 件物品 · 10 席", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page, "预览删除")).toBeFocused();
  await expect(page.getByText("已确认 · 修订 2", { exact: true })).toBeVisible();
  await button(page, "预览删除").click();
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

test("mixed multi-selection rejects an invalid move and pastes both objects as one edit", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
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
  await button(page, "已放置").click();
  const library = page.getByRole("complementary", { name: "活动与会场草稿" });
  await library.getByRole("button", { name: /^圆桌 .+ 10 席$/ }).click();
  await library.getByRole("button", { name: /^舞台 .+ 0 席$/ }).click();
  await expect(page.getByRole("heading", { name: "已选 2 件物品" })).toBeVisible();
  await button(page, "批量操作").click();
  await page.getByLabel("水平偏移 dX（米）", { exact: true }).fill("4");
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
});
