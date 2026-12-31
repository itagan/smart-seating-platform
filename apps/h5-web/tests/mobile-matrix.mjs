/**
 * 复用管理端 Playwright 依赖，在多款移动端设备配置（Android Chrome 与 iOS WebKit）下
 * 验证 H5 生产产物的首屏 2D 渲染、2D/3D 触摸切换与视口防溢出。
 * 所有 API 请求均在本地拦截返回合成快照，不连接真实后端或外部网络。
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { preview } from "vite";
import { scene } from "./sdk-scene.ts";

const { chromium, devices, expect, webkit } = createRequire(
  new URL("../../admin-web/package.json", import.meta.url),
)("@playwright/test");

/** 本地截图输出目录（仅保存在本地，不提交仓库）。 */
const RESULTS_DIR = new URL("../test-results", import.meta.url).pathname;

/**
 * 移动端设备矩阵配置。
 * 覆盖主流 Android Chrome 与 iOS WebKit（近似 Safari）内核、高 DPR 及小屏边界。
 */
const MOBILE_PROFILES = [
  {
    id: "android-pixel-7",
    label: "Android Chrome · Pixel 7",
    browserType: chromium,
    launchOptions: { args: ["--enable-unsafe-swiftshader"] },
    device: devices["Pixel 7"],
  },
  {
    id: "ios-iphone-15",
    label: "iOS WebKit · iPhone 15",
    browserType: webkit,
    launchOptions: {},
    device: devices["iPhone 15"],
  },
  {
    id: "ios-iphone-se",
    label: "iOS WebKit · iPhone SE",
    browserType: webkit,
    launchOptions: {},
    device: devices["iPhone SE"],
  },
];

/**
 * 断言当前视口不存在水平溢出，避免窄屏或 WebKit 出现横向滚动条。
 *
 * @param {import("@playwright/test").Page} page Playwright 页面实例。
 * @param {string} contextLabel 报错上下文标识。
 */
async function assertNoHorizontalOverflow(page, contextLabel) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `[${contextLabel}] horizontal overflow: scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

/**
 * 在单个移动设备配置下执行 2D 渲染、3D 切换与布局防溢出检查。
 *
 * @param {string} url 预览服务基础地址。
 * @param {typeof MOBILE_PROFILES[number]} profile 设备配置描述。
 */
async function runProfile(url, profile) {
  const startedAt = Date.now();
  const browser = await profile.browserType.launch(profile.launchOptions);
  const errors = [];

  try {
    const context = await browser.newContext({
      ...profile.device,
      locale: "zh-CN",
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));

    await page.route("**/*", async (route) => {
      const href = route.request().url();
      if (!href.startsWith(url)) return route.abort();
      const path = new URL(href).pathname;
      if (!path.startsWith("/api/")) return route.continue();
      const summary = {
        releaseId: "r",
        name: "模拟快照",
        versionNumber: 1,
        seatCount: 0,
      };
      if (path === "/api/v2/events") {
        return route.fulfill({ json: [{ eventId: "local", name: "主会场" }] });
      }
      if (path.endsWith("/releases")) {
        return route.fulfill({ json: { items: [summary], activeReleaseId: "r" } });
      }
      if (path.endsWith("/releases/active")) {
        return route.fulfill({
          json: {
            summary,
            document: scene,
            assignments: [],
            people: [],
            seatStates: [],
          },
        });
      }
      return route.abort();
    });

    const flat = page.locator('.h5-sdk-canvas[aria-busy="false"] canvas');
    const three = page.locator(".h5-canvas-3d canvas");
    const modeBtn = (name) => page.getByRole("button", { name, exact: true });

    await page.goto(`${url}#event=local`);
    await expect(flat).toBeVisible({ timeout: 15000 });
    await assertNoHorizontalOverflow(page, `${profile.id}/2d`);
    await page.screenshot({ path: `${RESULTS_DIR}/matrix-${profile.id}.png` });

    // 验证触摸切换至 3D（按需加载 Three.js）再切回 2D。
    await modeBtn("3D").tap();
    await expect(three).toBeVisible({ timeout: 15000 });
    await assertNoHorizontalOverflow(page, `${profile.id}/3d`);
    await modeBtn("2D").tap();
    await expect(flat).toBeVisible({ timeout: 15000 });

    expect(errors, `[${profile.id}] page errors`).toEqual([]);
    await context.close();
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(
      `PASS ${profile.label} (${profile.device.viewport.width}x${profile.device.viewport.height}, DPR ${profile.device.deviceScaleFactor}) in ${elapsed}s`,
    );
  } finally {
    await browser.close();
  }
}

/**
 * 解析筛选参数并执行移动端设备矩阵。
 */
async function run() {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const filter = (process.env.E2E_PROFILES || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const selected = filter.length
    ? MOBILE_PROFILES.filter((profile) => filter.includes(profile.id))
    : MOBILE_PROFILES;

  expect(
    selected.length,
    `No matching profiles for E2E_PROFILES=${process.env.E2E_PROFILES}`,
  ).toBeGreaterThan(0);

  const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  try {
    const url = server.resolvedUrls.local[0];
    for (const profile of selected) {
      await runProfile(url, profile);
    }
    console.log(`h5-web mobile device matrix passed (${selected.length} profiles).`);
  } finally {
    await server.close();
  }
}

await run();
