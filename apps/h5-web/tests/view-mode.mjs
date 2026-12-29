/**
 * 直接运行构建产物，用本地合成快照核对首屏网络开销及二维、三维切换。
 * 所有 API 均由测试拦截，禁止连接外部服务。
 */
import { createRequire } from "node:module";
import { preview } from "vite";
import { scene } from "./sdk-scene.ts";
const { chromium, expect } = createRequire(new URL("../../admin-web/package.json", import.meta.url))("@playwright/test");
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
let browser;
try {
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  const counts = new Map();
  const requests = [];
  const url = server.resolvedUrls.local[0];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", req => requests.push(req.url()));
  await page.route("**/*", async route => {
    const href = route.request().url();
    if (!href.startsWith(url)) return route.abort();
    const path = new URL(href).pathname;
    if (!path.startsWith("/api/")) return route.continue();
    counts.set(path, (counts.get(path) ?? 0) + 1);
    const summary = { releaseId: "r", name: "模拟快照", versionNumber: 1, seatCount: 0 };
    if (path === "/api/v2/events")
      return route.fulfill({ json: [{ eventId: "local", name: "主会场" }, {eventId: "other", name: "分会场"}] });
    if (path.endsWith("/releases")) return route.fulfill({ json: { items: [summary], activeReleaseId: "r" } });
    if (path.endsWith("/releases/active"))
      return route.fulfill({ json: { summary, document: scene, assignments: [], people: [], seatStates: [] } });
    return route.abort();
  });
  const flat = page.locator('.h5-sdk-canvas[aria-busy="false"] canvas');
  const three = page.locator('.h5-canvas-3d canvas');
  const button = name => page.getByRole("button", { name, exact: true });
  const chunks = () => requests.filter(href => /H5Canvas3D-.*\.js$/.test(href));
  await page.goto(url + "#event=local");
  await expect(flat).toBeVisible({ timeout: 15000 });
  console.log(Object.fromEntries(counts));
  expect(counts.get("/api/v2/events/local/releases")).toBe(1);
  expect(counts.get("/api/v2/events/local/releases/active")).toBe(1);
  expect(chunks()).toHaveLength(0);
  // 延迟首次下载并主动切回二维，模块迟到时不能覆盖新选择。
  const chunk = /H5Canvas3D-.*\.js$/;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route(chunk, async route => { await pending; await route.continue(); }, { times: 1 });
  await button("3D").click();
  await expect(button("3D")).toBeDisabled();
  await expect.poll(() => chunks().length).toBe(1);
  await button("2D").click();
  const downloaded = page.waitForResponse(chunk);
  release();
  await downloaded;
  await page.waitForLoadState("networkidle");
  await expect(flat).toBeVisible();
  await expect(three).toHaveCount(0);
  await button("3D").click();
  await expect(three).toBeVisible({ timeout: 15000 });
  expect(chunks()).toHaveLength(1);
  await button("2D").click();
  await expect(flat).toBeVisible();
  await button("3D").click();
  await expect(three).toBeVisible();
  expect(chunks()).toHaveLength(1);
  await button("2D").click();
  await page.goto(url + "#event=other");
  await expect.poll(() => counts.get("/api/v2/events/other/releases/active")).toBe(1);
  await expect(flat).toBeVisible();
  expect(counts.get("/api/v2/events/other/releases")).toBe(1);
  await page.locator(".event-select .van-picker-pill").click();
  await page.locator(".van-action-sheet__item", { hasText: "主会场" }).click();
  await expect.poll(() => counts.get("/api/v2/events/local/releases/active")).toBe(2);
  await expect(flat).toBeVisible();
  // 断网时保留原有二维画布，未选座时也应能看到错误提示。
  await page.reload();
  await expect(flat).toBeVisible();
  await page.route(chunk, route => route.abort());
  await button("3D").click();
  await expect(page.getByText("3D 加载失败，请刷新重试。")).toBeVisible();
  await expect(flat).toBeVisible();
  expect(errors).toEqual([]);
  console.log("活动读取去重与 3D 按需加载通过");
} finally {
  await browser?.close();
  await server.close();
}
