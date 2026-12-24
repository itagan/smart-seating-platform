import { expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';

/** 在画布上通过实际坐标发起鼠标手势，断言只读 DOM 显示的修订与位姿，并验证 SDK 0.14 预览层与标记投影。 */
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
  const canvas = page.locator('.surface[data-ready=true] canvas');
  async function project(w, h) {
    await expect(canvas).toBeVisible({ timeout: 30000 });
    const b = await canvas.boundingBox();
    const unit = Math.min(
      60,
      (b.width - 64) / w,
      (b.height - 64) / h,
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
  const point = await project(18, 12);

  // 1. 验证自定义工具（取点）与 CSS 缩放坐标换算
  const probe = page.getByRole('button', { name: '取点' });
  await probe.click();
  await expect(canvas).toHaveAttribute('data-venue-tool', 'meeting.probe');
  await drag(point(3, 5), point(4, 5), true);
  await expect(probe).toHaveText('取点');
  await canvas.evaluate((el) => {
    el.style.transform = 'scale(0.5, 0.75)';
  });
  try {
    const box = await canvas.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  } finally {
    await canvas.evaluate((el) => {
      el.style.transform = '';
    });
  }
  await expect(probe).toHaveText('9.0, 6.0 m');
  await expect(canvas).toHaveAttribute('data-venue-tool', 'select');
  await revision(1);

  // 2. 验证 0.14 幽灵预览层（setPreviewShapes）与冲突标记投影（setMarkers / projectMarkers / onViewChange）不污染修订与撤销栈
  const previewToggle = page.getByLabel('幽灵预览层');
  const markerToggle = page.getByLabel('冲突标记投影');
  await page.getByText('幽灵预览层', {exact:true}).click();
  await expect(previewToggle).toBeChecked();
  await page.getByText('冲突标记投影', {exact:true}).click();
  await expect(markerToggle).toBeChecked();
  const entityMarker = page.locator('[data-marker-id="lab:entity"]');
  const pointMarker = page.locator('[data-marker-id="lab:point"]');
  await expect(entityMarker).toBeVisible();
  await expect(pointMarker).toBeVisible();
  const beforePanPos = await pointMarker.evaluate((el) => ({
    left: parseFloat(el.style.left),
    top: parseFloat(el.style.top),
  }));
  // 中键平移时，onViewChange 应驱动 projectMarkers 实时同步屏幕坐标
  await page.mouse.move(...point(8, 5));
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(...point(10, 6), { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  const afterPanPos = await pointMarker.evaluate((el) => ({
    left: parseFloat(el.style.left),
    top: parseFloat(el.style.top),
  }));
  expect(
    Math.hypot(afterPanPos.left - beforePanPos.left, afterPanPos.top - beforePanPos.top),
  ).toBeGreaterThan(20);
  await page.getByRole('button', { name: '适应全场', exact: true }).click();
  // 预览与标记操作均不能污染修订或撤销栈
  await revision(1);
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled();

  // 3. 锁定对象保护、Esc 取消、吸附拖动与拖动中撤销隔离
  await drag(point(9, 1.2), point(10, 1.2));
  await revision(1);
  await expect(page.locator('.bottom')).toContainText('含锁定');
  await drag(point(3, 5), point(4, 5), true);
  await revision(1);
  await drag(point(3, 5), point(4, 5.07));
  await revision(2);
  await expect(page.locator('.bottom')).toContainText('Z 5.00');
  // 拖动中撤销只回滚预览，不改修订
  await page.mouse.move(...point(4, 5));
  await page.mouse.down();
  await page.mouse.move(...point(6, 6), { steps: 4 });
  await page.keyboard.press('Control+z');
  await page.mouse.up();
  await revision(2);
  await expect(page.locator('.bottom')).toContainText('Z 5.00');

  // 4. 多选、Shift 轴锁批量移动、撤销/重做后标记坐标同步
  await page.keyboard.down('Shift');
  await page.mouse.click(...point(9, 5));
  await page.keyboard.up('Shift');
  await count(2);
  const pose = async () =>
    (await page.locator('.bottom [data-id]').innerText())
      .match(/X (-?[\d.]+) · Z (-?[\d.]+)/)
      .slice(1);
  const [previousX, previousZ] = await pose();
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

  // 撤销/重做后验证实体锚定标记同步更新
  const entityMarkerMoved = await entityMarker.evaluate((el) => parseFloat(el.style.top));
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await revision(4);
  await expect(page.locator('.bottom')).toContainText('Z 5.00');
  const entityMarkerUndone = await entityMarker.evaluate((el) => parseFloat(el.style.top));
  expect(entityMarkerUndone).not.toBe(entityMarkerMoved);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await revision(5);
  await expect(page.locator('.bottom')).not.toContainText('Z 5.00');

  // 清空预览与标记，验证清理干净且不影响修订
  await page.getByText('幽灵预览层', {exact:true}).click();
  await expect(previewToggle).not.toBeChecked();
  await page.getByText('冲突标记投影', {exact:true}).click();
  await expect(markerToggle).not.toBeChecked();
  await expect(page.locator('[data-marker-id]')).toHaveCount(0);
  await revision(5);

  // 5. 框选、旋转与快捷键撤销/重做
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
    'SDK 0.17 PixiJS 预览层、标记投影、锁定、取消、吸附、多选、批量移动、框选、旋转与历史通过',
  );

  // 6. 万人场景性能压测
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
