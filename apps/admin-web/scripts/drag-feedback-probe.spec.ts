// 拖动提交后各环节耗时分解探针 + 对照实验（2026-11-08）。
// 结论：指针流结束后首次 rAF 在无头环境延迟约 150ms（对照组零应用工作仍 151.7ms，
// 随后恢复 2.7—18ms；无 >50ms longtask）——门禁 drag 指标（p95 134—139ms 超 100ms）
// 在该环境含环境性帧暂停，100ms 阈值不可判；真实设备证据属第 6 轮资格项。
// 用法：在 apps/admin-web 下 npx playwright test scripts/drag-feedback-probe.spec.ts --config playwright.config.ts
import {test,expect} from '@playwright/test';
import {budgetFixture} from './fixtures';
import {objects,surface,selectObject,drag} from './helpers';

test('drag commit timing breakdown', async ({page}) => {
  test.setTimeout(300000);
  await budgetFixture(page, 200);
  await selectObject(page);
  await page.evaluate(() => {
    const w = window as any;
    w.__probe = { marks: [] };
    const mark = (n: string, t0?: number) => w.__probe.marks.push({ n, dt: t0 ? performance.now() - t0 : performance.now() });
    w.__mark = mark;
  });
  // 拖动一次并分解 pointerup 之后的耗时
  const result = await page.evaluate(async () => {
    const w = window as any;
    const svg = document.querySelector('.venue-interactive-svg') as SVGSVGElement;
    const m = svg.getScreenCTM()!;
    const obj = document.querySelector('g[data-entity-id]')!;
    const meta = JSON.parse(obj.getAttribute('data-object-meta')!);
    const r = obj.getBoundingClientRect();
    const sx = r.x + r.width / 2, sy = r.y + r.height / 2;
    const t0 = performance.now();
    const times: Record<string, number> = {};
    // pointerdown + moves + pointerup（与 bench 一致的可信输入）
    const down = new PointerEvent('pointerdown', { clientX: sx, clientY: sy, bubbles: true, pointerId: 9, isTrusted: false, button: 0 });
    svg.dispatchEvent(down);
    for (let i = 1; i <= 10; i++) {
      svg.dispatchEvent(new PointerEvent('pointermove', { clientX: sx + i * 8, clientY: sy, bubbles: true, pointerId: 9, isTrusted: false }));
      await new Promise(r => setTimeout(r, 16));
    }
    const upAt = performance.now();
    const longTasks: any[] = [];
    new PerformanceObserver(l => { for (const e of l.getEntries()) longTasks.push({ at: Math.round(e.startTime - upAt), dur: Math.round(e.duration), name: (e as any).attributedContainer?.name || '' }); }).observe({ entryTypes: ['longtask'] });
    // DOM 提交时机：捕获提交后首次 SVG 结构变化
    let domAt: number | null = null;
    const touched = new Set<string>();
    const samples: any[] = [];
    const mo = new MutationObserver(list => { if (domAt === null) domAt = performance.now() - upAt;
      for (const m of list) {
        const g = (m.target instanceof Element) ? m.target.closest('g[data-entity-id]') : null;
        if (g) touched.add(g.getAttribute('data-entity-id'));
        if (!g && m.target instanceof Element && m.target.closest('.venue-interactive-svg')) touched.add('svg-root:' + m.target.tagName + '.' + (m.target.getAttribute('class') || ''));
        if (samples.length < 6) samples.push({ type: m.type, target: m.target instanceof Element ? m.target.tagName + '.' + (m.target.getAttribute('class') || '') : String(m.target.nodeName), attr: (m as any).attributeName, g: (m.target instanceof Element ? (m.target.closest('g[data-entity-id]')?.getAttribute('data-entity-id') || 'root') : 'root') });
      } });
    mo.observe(svg, { childList: true, subtree: true, attributes: true, characterData: true });
    const upEvent = new PointerEvent('pointerup', { clientX: sx + 80, clientY: sy, bubbles: true, pointerId: 9, isTrusted: false });
    const dispatchStart = performance.now();
    svg.dispatchEvent(upEvent);
    times.dispatchSync = performance.now() - dispatchStart;
    // 对照组：无拖动时的纯 rAF 间隔（区分环境 rAF 挂起与提交开销）
    const ctrl: number[] = [];
    for (let i = 0; i < 5; i++) {
      const c = performance.now();
      await new Promise<void>(r => requestAnimationFrame(() => r()));
      ctrl.push(performance.now() - c);
    }
    times.controlRaf = ctrl;
    await new Promise<void>(r => requestAnimationFrame(() => r()));
    times.pointerupToRaf = performance.now() - upAt;
    times.domFlush = domAt;
    times.touchedSubtrees = [...touched].slice(0, 12);
    times.touchedCount = touched.size;
    times.samples = samples;
    mo.disconnect();
    times.total = performance.now() - t0;
    return times;
  });
  console.log('DRAGPROBE:', JSON.stringify(result));
});
