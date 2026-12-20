/**
 * 复用管理端浏览器依赖，直接运行 H5 组件。合成席位不连接实际登录、排座服务。
 */
import { createRequire } from "node:module";
import { createServer } from "vite";
const { chromium, expect } = createRequire(new URL("../../admin-web/package.json", import.meta.url))("@playwright/test");
const server = await createServer({ server: { port: 0, host: "127.0.0.1" } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({args:["--enable-unsafe-swiftshader"]});
  const page = await browser.newPage({viewport:{width:390,height:844}});
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(server.resolvedUrls.local[0] + "tests/sdk-canvas.html");
  const pills = page.locator(".h5-sdk-pill.seat");
  await expect(pills).toHaveText(["原","我"], {timeout:15000});
  await page.screenshot({path:"../admin-web/test-results/sdk-h5-markers.png"});
  const canvas = await page.locator("canvas").elementHandle();
  const box = await pills.last().boundingBox();
  await page.mouse.click(box.x + box.width/2, box.y + box.height * 1.4);
  await expect(page.locator("body")).toHaveAttribute("data-picked","s-1");
  await page.evaluate(() => window.clearMarks());
  await expect(pills).toHaveCount(0);
  expect(await canvas.evaluate(el => el.isConnected)).toBe(true);
  await page.evaluate(async () => {
    window.remount();
    await Promise.resolve();
    window.remount();
  });
  await expect(page.locator('[aria-busy="false"] canvas')).toHaveCount(1);
  await expect(page.locator("canvas")).toHaveCount(1);
  expect(await page.locator("body").getAttribute("data-failure")).toBeNull();
  expect(errors).toEqual([]);
  console.log("H5 390×844 个人和换座标记、点选、增量清除、连续切图通过");
} finally {
  await browser?.close();
  await server.close();
}
