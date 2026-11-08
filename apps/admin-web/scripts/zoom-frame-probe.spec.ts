// 缩放态平移的 2D 帧间隔 p95 探针（视口剔除收益对比）。不在常规 e2e 套件内（testDir=e2e）。
// 用法：在 apps/admin-web 下 npx playwright test scripts/zoom-frame-probe.spec.ts --config playwright.config.ts；输出 ZOOMPROBE 行。
import {test,expect} from '@playwright/test';
import {budgetFixture} from './fixtures';
import {surface} from './helpers';

test('zoomed pan frame probe', async ({page}) => {
  test.setTimeout(300000);
  await budgetFixture(page, 200);
  // 放大三档：视口约 51×41 米，200 物品中约四分之一可见
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: '放大画布', exact: true }).click();
    await page.waitForTimeout(200);
  }
  await page.getByRole('button', { name: '平移', exact: true }).click();
  await page.evaluate(() => {
    const p = (window as any).__venueZoomProbe = { frames: [], phase: true, raf: 0, previous: performance.now() };
    const frame = (now: number) => { if (p.phase) { p.frames.push(now - p.previous); p.previous = now; } p.raf = requestAnimationFrame(frame); };
    p.raf = requestAnimationFrame(frame);
  });
  const area = surface(page);
  const r = (await area.boundingBox())!;
  const start = Date.now();
  let i = 0;
  while (Date.now() - start < 12000) {
    const t = (Date.now() - start) / 1000;
    const x = r.x + r.width * .5 + Math.sin(t * Math.PI) * 40;
    const y = r.y + r.height * .6 + Math.cos(t * Math.PI) * 30;
    await page.mouse.move(x, y);
    i++;
    await page.waitForTimeout(16);
  }
  const frames = await page.evaluate(() => {
    const p = (window as any).__venueZoomProbe;
    p.phase = false; cancelAnimationFrame(p.raf);
    const visible = document.querySelector('.venue-interactive-svg')!.querySelectorAll('g[data-entity-id]').length;
    const s = [...p.frames].sort((a: number, b: number) => a - b);
    return { n: s.length, p50: s[Math.floor(s.length * .5)], p95: s[Math.floor(s.length * .95)], visible };
  });
  console.log('ZOOMPROBE:', JSON.stringify(frames));
  expect(frames.n).toBeGreaterThan(100);
});
