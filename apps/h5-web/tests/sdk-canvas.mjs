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
  /**
   * 在独立查看器中检查会务默认限额、场景覆盖和实例覆盖，避免影响正在验证的组件。
   */
  const budgets = await page.evaluate(async () => {
    const { buildH5VenueDocument, createCompactH5Viewer } = await import("/src/lib/venue-sdk-viewer.ts");
    const { scene, seats } = await import("/tests/sdk-scene.ts");
    const doc = buildH5VenueDocument(scene, seats).document;
    return [{}, { config: { cacheBudget: { rowBytes: 0, overviewBytes: 1048576 } },
      cacheBudget: { overviewBytes: 2097152 } }].map(options => {
      const viewer = createCompactH5Viewer(doc, options);
      const limits = viewer.textureBudget().limits;
      viewer.destroy();
      return limits;
    });
  });
  expect(budgets[0]).toMatchObject({ overviewBytes: 4194304, rowBytes: 12582912 });
  // 2 MiB 能容纳的最大 RGBA8 正方形边长为 724 像素。
  expect(budgets[1]).toMatchObject({ overviewBytes: 724 ** 2 * 4, rowBytes: 0 });
  const pills = page.locator(".h5-sdk-pill.marker");
  await expect(pills).toHaveText(["我","原","东入口","1号圆桌"], {timeout:15000});
  await expect(page.getByText("1号圆桌", {exact:true})).toHaveCount(1);
  await page.screenshot({path:"../admin-web/test-results/sdk-h5-markers.png"});
  // 标签与标记分开绘制，按最终 DOM 边界检查实际遮挡。
  const collisions = await page.evaluate(() => {
    const pills = [...document.querySelectorAll(".h5-sdk-pill")];
    return pills.flatMap((pill, i) => {
      const a = pill.getBoundingClientRect();
      return pills.slice(i + 1).filter(other => {
        const b = other.getBoundingClientRect();
        return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      }).map(other => [pill.textContent, other.textContent]);
    });
  });
  expect(collisions).toEqual([]);
  const canvas = await page.locator("canvas").elementHandle();
  // 隐藏路线与座位提示后再恢复，校验实际画面、标记和画布身份。
  const snapshot = async (routes, overlays) => {
    await page.evaluate(async ([r, o]) => {
      window.layers(r, o);
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, [routes, overlays]);
    await expect(pills).toHaveCount(4);
    expect(await canvas.evaluate(el => el.isConnected)).toBe(true);
    return canvas.screenshot();
  };
  const both = await snapshot(true, true);
  const hints = await snapshot(false, true);
  expect(hints.equals(both)).toBe(false);
  expect((await snapshot(false, false)).equals(hints)).toBe(false);
  expect((await snapshot(true, true)).equals(both)).toBe(true);
  const sourceBefore = await page.locator('[data-marker="source"]').boundingBox();
  await page.evaluate(() => window.swapToSelf());
  const personal = page.locator('[data-marker="personal"]');
  const box = await personal.boundingBox();
  await expect.poll(async () => {
    const source = await page.locator('[data-marker="source"]').boundingBox();
    return source && source.x !== sourceBefore.x ? Math.abs(box.y - source.y) : 0;
  }).toBeGreaterThanOrEqual(box.height);

  await page.mouse.click(box.x + box.width/2, box.y + box.height / 2);
  await expect(page.locator("body")).toHaveAttribute("data-picked","s-1");
  expect(await page.evaluate(() => window.picks)).toEqual(["seat:s-1"]);
  await page.evaluate(() => window.dark());
  await expect(personal).toHaveCSS("background-color","rgb(253, 164, 175)");
  await expect(pills).toHaveCount(4);
  await page.evaluate(() => window.clearMarks());
  await expect(pills).toHaveCount(0);
  expect(await canvas.evaluate(el => el.isConnected)).toBe(true);
  // 清除标记后直接点座，只触发一次座位事件，不能同时选择所属桌。
  await page.evaluate(async () => {
    window.focusFirst();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await canvas.click();
  expect(await page.evaluate(() => window.picks)).toEqual(["seat:s-1", "seat:s-1"]);
  await canvas.click({ delay: 700 });
  expect(await page.evaluate(() => window.picks)).toHaveLength(2);
  await canvas.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".keyboard-cursor")).toBeVisible();
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => window.picks)).toEqual(["seat:s-1","seat:s-1","seat:s-1"]);
  await page.keyboard.press("Escape");
  await expect(page.locator(".keyboard-cursor")).toHaveCount(0);
  await page.evaluate(async () => {
    window.remount();
    await Promise.resolve();
    window.remount();
    // Vue 已切换文档，WebGL 尚在初始化。模拟深链接在 nextTick 后定位。
    await Promise.resolve();
    window.focusFirst();
  });
  await expect(page.locator('[aria-busy="false"] canvas')).toHaveCount(1);
  await expect(page.locator("canvas")).toHaveCount(1);
  expect(await page.locator("body").getAttribute("data-failure")).toBeNull();
  await page.locator("canvas").click();
  await expect.poll(() => page.evaluate(() => window.picks)).toEqual(Array(4).fill("seat:s-1"));
  expect(errors).toEqual([]);
  console.log("H5 390×844 三种锚点、避让、点选、主题热更新、清除与连续切图通过");
} finally {
  await browser?.close();
  await server.close();
}
