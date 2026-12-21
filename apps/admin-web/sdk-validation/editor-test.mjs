import { expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';

/** 在画布上通过实际坐标发起鼠标手势，断言只读 DOM 显示的修订与位姿。 */
export async function exercise(page, url) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const revision = (n) =>
    expect(page.locator('[data-revision]')).toHaveAttribute(
      'data-revision',
      String(n),
      { timeout: 12000 },
    );
  const count = (n) =>
    expect(page.locator('[data-count]')).toHaveAttribute(
      'data-count',
      String(n),
    );
  const switchTo = async (label) => {
    await page.locator('.lab .el-select').click();
    await page.getByRole('option', { name: label }).click();
  };
  const canvas = page.locator('.surface[data-ready=true] canvas');
  async function project(w, h) {
    await expect(canvas).toBeVisible({ timeout: 30000 });
    const b = await canvas.boundingBox();
    const unit = Math.min(
      60,
      (b.width - 32) / (w + 0.08 * w),
      (b.height - 74) / (h + 0.08 * w),
    );
    return (x, z) => [
      b.x + b.width / 2 + (x - w / 2) * unit,
      b.y + b.height / 2 + (z - h / 2) * unit,
    ];
  }
  const drag = async (from, to, escape = false) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 6 });
    if (escape) await page.keyboard.press('Escape');
    await page.mouse.up();
  };
  await page.goto(url + '?edit');
  await revision(1);
  await switchTo('共享画布 · PixiJS');
  const point = await project(18, 12);
  const probe = page.getByRole('button', { name: '取点' });
  await probe.click();
  await expect(canvas).toHaveAttribute('data-venue-tool', 'meeting.probe');
  await drag(point(3, 5), point(4, 5), true);
  await expect(probe).toHaveText('取点');
  /**
   * 缩小画布且改变横纵比例，使用真实指针核对会场中心。
   * 取点结束后恢复原尺寸，后续拖动继续沿用初始投影。
   */
  await canvas.evaluate((el) => { el.style.transform = 'scale(0.5, 0.75)'; });
  try {
    const box = await canvas.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  } finally {
    await canvas.evaluate((el) => { el.style.transform = ''; });
  }
  await expect(probe).toHaveText('9.0, 6.0 m');
  await expect(canvas).toHaveAttribute('data-venue-tool', 'select');
  await revision(1);
  await drag(point(9, 1.2), point(10, 1.2));
  await revision(1);
  await expect(page.locator('.bottom')).toContainText('含锁定');
  await drag(point(3, 5), point(4, 5), true);
  await revision(1);
  await drag(point(3, 5), point(4, 5.07));
  await revision(2);
  await expect(page.locator('.bottom')).toContainText('Z 5.00');
  // 已有一笔历史。拖动中撤销应只回滚预览，修订和历史都不能改变。
  await page.mouse.move(...point(4, 5));
  await page.mouse.down();
  await page.mouse.move(...point(6, 6), { steps: 4 });
  await page.keyboard.press('Control+z');
  await page.mouse.up();
  await revision(2);
  await expect(page.locator('.bottom')).toContainText('Z 5.00');
  await page.keyboard.down('Shift');
  await page.mouse.click(...point(9, 5));
  await page.keyboard.up('Shift');
  await count(2);
  // 像素落点转回世界坐标会有舍入，按修订 2 的实际横坐标核对。
  const pose = async () => (await page.locator('.bottom [data-id]').innerText()).match(/X (-?[\d.]+) · Z (-?[\d.]+)/).slice(1);
  const [previousX, previousZ] = await pose();
  // 开始移动后按 Shift，预览和最终提交均只沿 Z 轴。
  await page.mouse.move(...point(4, 5));
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(...point(4.35, 5.7), { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await revision(3);
  const [nextX, nextZ] = await pose();
  expect(nextX).toBe(previousX);
  expect(Number(nextZ) - Number(previousZ)).toBeCloseTo(0.7, 1);
  await page.screenshot({ path: 'test-results/sdk-edit.png' });
  await switchTo('原画布 · SVG');
  await expect(canvas).toHaveCount(0);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await revision(4);
  await expect(page.locator('.bottom')).toContainText('Z 5.00');
  await switchTo('共享画布 · PixiJS');
  await expect(canvas).toBeVisible();
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await revision(5);
  await expect(page.locator('.bottom')).not.toContainText('Z 5.00');
  await drag(point(1, 3), point(11, 7));
  await count(2);
  await revision(5);
  await page.mouse.click(...point(3, 9.5));
  await count(1);
  const pos = point(3, 9.5),
    top = point(3, 9.5 - 0.9 - 11.5 / 40);
  await drag([top[0], top[1] - 24], [pos[0] + 80, pos[1]]);
  await revision(6);
  await expect(page.locator('.bottom')).toContainText('90.0°');
  await page.keyboard.press('Control+z');
  await revision(7);
  await page.keyboard.press('Control+Shift+z');
  await revision(8);
  console.log(
    'SVG / PixiJS 切换、锁定、取消、吸附、多选、批量移动、框选、旋转与历史通过',
  );
  await page.mouse.move(...point(8, 5));
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(...point(10, 6));
  await page.mouse.up({ button: 'middle' });
  await page.getByRole('button', { name: '适应全场', exact: true }).click();
  await revision(8);
  // 反向旅程也走原组件的指针命令，在共享画布撤销同一笔保存。
  await switchTo('原画布 · SVG');
  const endpoints = await page
    .locator('svg[aria-label="二维场景对象"]')
    .evaluate((svg) => {
      const matrix = svg.getScreenCTM();
      return [15, 14].map((x) => {
        const point = new DOMPoint(x, 5).matrixTransform(matrix);
        return [point.x, point.y];
      });
    });
  await page.mouse.click(...endpoints[0]);
  await drag(...endpoints);
  await revision(9);
  await expect(page.locator('.bottom')).toContainText('长桌');
  await switchTo('共享画布 · PixiJS');
  await expect(canvas).toBeVisible();
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await revision(10);
  await expect(page.locator('.bottom')).toContainText('X 15.00');
  // 在同一草稿中验证原画布的键盘微调，取消不能穿透到历史。
  await switchTo('原画布 · SVG');
  const stage = page.getByRole('region', { name: '会场平面', exact: true });
  // 等待 SVG 接管视口并完成首次 ResizeObserver 布局，布局变化会取消预览。
  await stage.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await stage.focus();
  await page.keyboard.down('ArrowLeft');
  await expect(stage.locator('[data-keyboard-preview]')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(stage.locator('[data-keyboard-preview]')).toHaveCount(0);
  await page.keyboard.up('ArrowLeft');
  await revision(10);
  await expect(page.locator('.bottom')).toContainText('X 15.00');
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.down('ArrowLeft');
  await expect(stage.locator('.nudge-note')).toContainText('× 2');
  await revision(10);
  await page.keyboard.up('ArrowLeft');
  await revision(11);
  await expect(page.locator('.bottom')).toContainText('X 14.80');
  await page.keyboard.press('Shift+ArrowLeft');
  await revision(12);
  await expect(page.locator('.bottom')).toContainText('X 13.80');
  await page.goto(url + '?edit&large&bench');
  await expect(page.locator('[data-revision]')).toContainText('10000 席');
  const big = await project(160, 100);
  const frames = () =>
    page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(performance.now())),
          ),
        ),
    );
  const loadMs = await frames();
  await page.screenshot({ path: 'test-results/sdk-10000.png' });
  const [x, y] = big(82, 50);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.keyboard.down('Alt');
  await page.evaluate(() => {
    window.samples = [];
    function sample(t) {
      window.samples.push(t);
      if (window.samples.length < 500)
        window.loop = requestAnimationFrame(sample);
    }
    window.loop = requestAnimationFrame(sample);
  });
  for (let i = 1; i <= 60; i++)
    await page.mouse.move(x + Math.sin(i / 8) * 8, y + i / 8);
  const times = await page.evaluate(() => {
    cancelAnimationFrame(window.loop);
    return window.samples;
  });
  const start = await page.evaluate(() => performance.now());
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await revision(2);
  const ackMs = (await frames()) - start;
  await count(1);
  await expect(page.locator('.bottom')).toContainText('桌 501');
  expect(times.length).toBeGreaterThan(2);
  const dt = times
    .slice(1)
    .map((v, i) => v - times[i])
    .sort((a, b) => a - b);
  const gpu = await canvas.evaluate((c) => {
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
  });
  const renders = await page.evaluate(() =>
    performance
      .getEntriesByName('object-preview')
      .map((v) => v.duration)
      .sort((a, b) => a - b),
  );
  expect(renders.length).toBeGreaterThan(2);
  const result = {
    previewFrames: renders.length,
    submitP95Ms: +renders[Math.ceil(renders.length * 0.95) - 1].toFixed(2),
    gpu,
    viewport: '1440x900',
    loadMs: Math.round(loadMs),
    frames: dt.length,
    rafFps: +((1000 * dt.length) / (times.at(-1) - times[0])).toFixed(1),
    p95Ms: +dt[Math.ceil(dt.length * 0.95) - 1].toFixed(1),
    ackMs: Math.round(ackMs),
  };
  console.log(result);
  writeFileSync('test-results/sdk-10000.json', JSON.stringify(result, null, 2));
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await revision(3);
  await expect(page.locator('.bottom')).toContainText('Z 50.00');
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -1100);
  await frames();
  await page.mouse.click(x, y);
  await expect(page.locator('.bottom')).toContainText('桌 501');
  await page.getByRole('button', { name: '适应全场', exact: true }).click();
  await frames();
  await revision(3);
}
