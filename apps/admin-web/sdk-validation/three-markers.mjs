import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';

// 直接加载管理端适配器，合成会场不依赖登录、后端或真实排座数据。
const server = await createServer({
  configFile: false,
  server: { host: '127.0.0.1', port: 0 },
  optimizeDeps: { exclude: ['@itagan/venue-engine', '@itagan/venue-three'] },
  plugins: [{
    name: 'three-test-page',
    configureServer(server) {
      server.middlewares.use('/fixture', (_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<main style="position:relative;width:740px;height:500px"></main>');
      });
    },
  }],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0] + 'fixture');
  await page.evaluate(async () => {
    const { SdkThreeEngine } = await import('/src/venue/venue-sdk-three-engine.ts');
    const prefs = { quality: 'low', theme: 'daylight', hideNearWall: true };
    window.hits = [];
    const engine = new SdkThreeEngine(document.querySelector('main'), {
      select(hit) { window.hits.push(hit); }, failed(msg) { throw Error(msg); }, mode() {}, backend() {},
    }, prefs);
    const entity = { name: '会议主桌', kind: '圆桌', width: 2, depth: 2, height: 1,
      x: 9, z: 6, rotationY: 0, seats: [] };
    const view = { room: { width: 20, depth: 12, height: 5, name: '合成厅' },
      objects: [{ entity, businessId: 'desk', entityId: 'display' }], features: [], seatCount: 0 };
    window.sync = (entityIds, enabled = true) => engine.sync(view, { entityIds, enabled }, prefs, []);
    window.engine = engine;
    window.sync(['desk']);
  });
  const pin = page.locator('[data-marker="selected:desk"]');
  await expect(pin).toHaveText('会议主桌');
  await expect(pin).toHaveCSS('pointer-events', 'none');
  const initial = await pin.boundingBox();
  const x = initial.x + initial.width / 2;
  const y = initial.y + initial.height / 2;
  await page.mouse.click(x, y);
  expect(await page.evaluate(() => window.hits)).toEqual([{ entityId: 'desk' }]);
  await page.evaluate(() => window.sync(['desk'], false));
  await page.mouse.click(x, y);
  await page.evaluate(() => window.sync(['desk']));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y);
  await page.mouse.move(x, y);
  await page.mouse.up();
  expect(await page.evaluate(() => window.hits)).toHaveLength(1);
  await page.evaluate(() => window.engine.locate('selected'));
  await expect.poll(async () => (await pin.boundingBox())?.x).not.toBe(initial.x);
  mkdirSync('test-results', { recursive: true });
  await page.locator('main').screenshot({ path: 'test-results/sdk-three-markers.png' });
  await page.locator('canvas').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.keyboard-cursor')).toBeVisible();
  // 切镜头后的连续帧不能被先前的轨道惯性移动。
  const drift = await page.evaluate(async () => {
    const before = window.engine.snapshot().position;
    for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    return Math.max(...window.engine.snapshot().position.map((n, i) => Math.abs(n - before[i])));
  });
  expect(drift).toBeLessThan(1e-6);
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.hits)).toHaveLength(2);
  await page.keyboard.press('Escape');
  await expect(page.locator('.keyboard-cursor')).toBeHidden();
  await page.evaluate(() => window.sync([]));
  await expect(pin).toHaveCount(0);
  await page.evaluate(() => window.sync(['desk']));
  await expect(pin).toBeVisible();
  await page.evaluate(() => window.engine.dispose());
  await expect(page.locator('main > *')).toHaveCount(0);
  expect(errors).toEqual([]);
  console.log('管理端 3D 桌位标记、相机定位、清空和释放通过');
} finally {
  await browser?.close();
  await server.close();
}
