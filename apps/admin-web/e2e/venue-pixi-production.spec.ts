import { test, expect, type Page } from '@playwright/test';
import { pickOption } from './helpers';
import type { DraftState } from '../src/venue/venue-draft-api';

test.skip(process.env.VENUE_LIVE_E2E !== '1', '需要隔离 Java/MySQL');
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' });

const canvas = (page: Page) =>
  page.locator('.pixi-surface[aria-busy=false] canvas');
const revision = (page: Page, n: number) =>
  expect(page.getByText('已确认 · 修订 ' + n, { exact: true })).toBeVisible();
const response = (page: Page, type: string) =>
  page.waitForResponse(
    (r) =>
      r.url().endsWith('/commands') &&
      r.request().method() === 'POST' &&
      r.request().postDataJSON()?.type === type,
  );
async function connect(page: Page, user = 'editor') {
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact: true }).fill(user);
  await page.getByLabel('服务密码', { exact: true }).fill(user + '-local');
  await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A');
}
async function scene(page: Page) {
  await connect(page);
  const name = '共享-' + crypto.randomUUID().slice(0, 8);
  await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(name);
  await button(page, '预览房间').click();
  await button(page, '确认保存').click();
  await revision(page, 1);
  await expect(canvas(page)).toBeVisible();
  await button(page, '长桌 8 席').click();
  await page.locator('#venue-placement-x').fill('9');
  await page.locator('#venue-placement-z').fill('6.25');
  await button(page, '预览放置').click();
  const placed = response(page, 'PlaceObject');
  await button(page, '确认保存').click();
  await revision(page, 2);
  const state: DraftState = (await (await placed).json()).state;
  await expect(canvas(page)).toBeVisible({ timeout: 12000 });
  return { name, state };
}
async function drag(page: Page, dx = 50, dz = 0) {
  const b = (await canvas(page).boundingBox())!;
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dz, { steps: 6 });
  await page.mouse.up();
}
async function step(
  page: Page,
  command: string,
  action: () => Promise<void>,
  n: number,
) {
  const pending = response(page, command);
  await action();
  const reply = await pending;
  expect(reply.status()).toBe(200);
  const body = await reply.json();
  expect(body.commandId).toBe(reply.request().postDataJSON().commandId);
  await revision(page, n);
  await expect(page.locator('.pixi-surface')).toHaveAttribute(
    'data-revision',
    String(n),
  );
  return body.state as DraftState;
}

test('共享画布写入真实修订，跨渲染器撤销重做、检查点回滚与重开', async ({
  page,
}, info) => {
  const { name, state } = await scene(page);
  const start = state.document.entities[0];
  const moved = await step(page, 'TransformObject', () => drag(page), 3);
  expect(moved.document.entities[0].x).toBeGreaterThan(start.x);
  expect(moved.document.entities[0].anchors).toEqual(start.anchors);
  await page.screenshot({ path: info.outputPath('pixi.png') });
  await button(page, '3D').click();
  await expect(page.locator('.three-surface canvas').first()).toBeVisible();
  await expect(button(page, '3D')).toHaveAttribute('aria-pressed', 'true');
  await button(page, /^撤销：/).click();
  await revision(page, 4);
  await button(page, '2D').click();
  await expect(canvas(page)).toBeVisible();
  const redo = await step(
    page,
    'RedoDraft',
    () => button(page, /^重做：/).click(),
    5,
  );
  expect(redo.document).toEqual(moved.document);
  await page.getByLabel('撤销历史', { exact: true }).click();
  const back = await step(
    page,
    'RestoreDraftHistory',
    () => button(page, /^撤销 2 步：/).click(),
    6,
  );
  expect(back.document.entities).toHaveLength(0);
  await page.getByLabel('撤销历史', { exact: true }).click();
  const restored = await step(
    page,
    'RestoreDraftHistory',
    () => button(page, /^重做 2 步：/).click(),
    7,
  );
  expect(restored.document).toEqual(moved.document);
  await connect(page);
  await button(page, new RegExp(name + ' 修订 7')).click();
  await revision(page, 7);
  await expect(canvas(page)).toBeVisible();
  const undone = await step(
    page,
    'UndoDraft',
    () => button(page, /^撤销：/).click(),
    8,
  );
  expect(undone.document).toEqual(state.document);
});

test('两个工作台并发编辑，冲突后保留输入并显式重新预览', async ({
  page,
  context,
}) => {
  const { name } = await scene(page);
  const peer = await context.newPage();
  await connect(peer);
  await button(peer, new RegExp(name + ' 修订 2')).click();
  await expect(canvas(peer)).toBeVisible();
  await step(peer, 'TransformObject', () => drag(peer, -40), 3);
  const denied = response(page, 'TransformObject');
  await drag(page);
  const failed = await denied;
  expect(failed.status()).toBe(409);
  await revision(page, 2);
  const value = await page.locator('#venue-object-x').inputValue();
  await button(page, '加载最新修订并保留输入').click();
  await revision(page, 3);
  await expect(page.locator('#venue-object-x')).toHaveValue(value);
  await button(page, '预览修改').click();
  const result = await step(
    page,
    'TransformObject',
    () => button(page, '确认保存').click(),
    4,
  );
  expect(result.document.entities[0].x).toBeCloseTo(Number(value), 4);
  await peer.close();
});

test('服务已落库但应答丢失时按原 ID 查回，不能再次拖动或重复写', async ({
  page,
}) => {
  await scene(page);
  const ids: string[] = [];
  await page.route('**/commands', async (route) => {
    const cmd = route.request().postDataJSON();
    if (cmd.type !== 'TransformObject') return route.continue();
    ids.push(cmd.commandId);
    const receipt = await route.fetch();
    expect(receipt.ok()).toBeTruthy();
    await route.abort('connectionfailed');
  });
  await drag(page);
  await expect(button(page, '查回命令结果')).toBeVisible();
  await drag(page);
  await revision(page, 2);
  const get = page.waitForResponse((r) =>
    r.url().endsWith('/commands/' + ids[0]),
  );
  await button(page, '查回命令结果').click();
  expect((await (await get).json()).commandId).toBe(ids[0]);
  await revision(page, 3);
  await expect(canvas(page)).toBeVisible();
  expect(ids).toHaveLength(1);
});

test('只读用户不可编辑，WebGL 上下文丢失后重建画布', async ({
  page,
  context,
}) => {
  const { name } = await scene(page);
  const viewer = await context.newPage();
  await connect(viewer, 'viewer');
  await button(viewer, new RegExp(name + ' 修订 2')).click();
  await expect(canvas(viewer)).toBeVisible();
  await expect(button(viewer, '物品库')).toHaveCount(0);
  const writes: string[] = [];
  viewer.on('request', (request) => {
    if (request.url().endsWith('/commands') && request.method() === 'POST')
      writes.push(request.url());
  });
  await drag(viewer);
  await revision(viewer, 2);
  expect(writes).toEqual([]);
  await viewer.close();
  // 主画布已常驻。通过真实浏览器事件入口验证资源重建，避免依赖旧版模块名。
  await canvas(page).dispatchEvent('webglcontextlost');
  await expect(
    page.getByRole('alert').filter({ hasText: '上下文已丢失' }),
  ).toBeVisible();
  await button(page, '重新加载画布').click();
  await expect(canvas(page)).toBeVisible();
  await revision(page, 2);
  const recovered = await step(page, 'TransformObject', () => drag(page), 3);
  expect(recovered.document.entities[0].x).toBeGreaterThan(9);
});

test('放置时保留共享画布，框选两桌后原子移动、同步旋转及整体回滚', async ({
  page,
}) => {
  await scene(page);
  await button(page, '圆桌 10 席').click();
  await expect(canvas(page)).toBeVisible();
  await page.locator('#venue-placement-x').fill('4');
  await page.locator('#venue-placement-z').fill('6.25');
  await button(page, '预览放置').click();
  const initial = await step(
    page,
    'PlaceObject',
    () => button(page, '确认保存').click(),
    3,
  );
  await expect(canvas(page)).toBeVisible();
  const b = (await canvas(page).boundingBox())!;
  const unit = Math.min(60, (b.width - 32) / 19.44, (b.height - 74) / 13.94);
  const cx = b.x + b.width / 2,
    cy = b.y + b.height / 2;
  await page.mouse.move(cx - 7 * unit, cy - 2 * unit);
  await page.mouse.down();
  await page.mouse.move(cx + 3 * unit, cy + 2 * unit, { steps: 6 });
  await page.mouse.up();
  const moved = await step(page, 'BatchObjects', () => drag(page, 0, unit), 4);
  for (const [i, obj] of moved.document.entities.entries()) {
    const old = initial.document.entities[i];
    expect(obj.entityId).toBe(old.entityId);
    expect(obj.z - old.z).toBeCloseTo(1, 1);
    expect(obj.anchors).toEqual(old.anchors);
  }
  const table = moved.document.entities[0];
  const x = cx + (table.x - 9) * unit,
    y = cy + (table.z - 6.25) * unit;
  const rotated = await step(
    page,
    'BatchObjects',
    async () => {
      await page.mouse.move(x, y - (0.9 + 11.5 / 40) * unit - 24);
      await page.mouse.down();
      await page.mouse.move(x + 2 * unit, y, { steps: 8 });
      await page.mouse.up();
    },
    5,
  );
  for (const obj of rotated.document.entities)
    expect(obj.rotationY).toBeCloseTo(-Math.PI / 2, 5);
  await page.getByLabel('撤销历史', { exact: true }).click();
  const restored = await step(
    page,
    'RestoreDraftHistory',
    () => button(page, /^撤销 2 步：/).click(),
    6,
  );
  expect(restored.document).toEqual(initial.document);
});

test('查回失败后重放原请求，不能产生第二次变换', async ({ page }) => {
  await scene(page);
  const posts: string[] = [];
  await page.route('**/commands', async (route) => {
    if (route.request().postDataJSON().type !== 'TransformObject')
      return route.continue();
    posts.push(route.request().postData()!);
    if (posts.length > 1) return route.continue();
    const accepted = await route.fetch();
    expect(accepted.ok()).toBeTruthy();
    await route.abort('connectionfailed');
  });
  await drag(page);
  await page.route(
    '**/commands/*',
    (route) => route.abort('connectionfailed'),
    { times: 1 },
  );
  await button(page, '查回命令结果').click();
  await button(page, '使用原命令重试').click();
  await revision(page, 3);
  expect(posts).toHaveLength(2);
  expect(posts[0]).toBe(posts[1]);
  await expect(canvas(page)).toBeVisible();
  const undone = await step(
    page,
    'UndoDraft',
    () => button(page, /^撤销：/).click(),
    4,
  );
  expect(undone.document.entities[0].x).toBe(9);
});

test('历史面板打开后他人抢先写入，回滚拒绝旧检查点并重新核对', async ({
  page,
  context,
}) => {
  const { name } = await scene(page);
  const peer = await context.newPage();
  await connect(peer);
  await button(peer, new RegExp(name + ' 修订 2')).click();
  await expect(canvas(peer)).toBeVisible();
  await page.getByLabel('撤销历史', { exact: true }).click();
  const old = button(page, /^撤销 1 步：/);
  await expect(old).toBeEnabled();
  const newer = await step(peer, 'TransformObject', () => drag(peer), 3);
  const rejected = response(page, 'RestoreDraftHistory');
  await old.click();
  expect((await rejected).status()).toBe(409);
  await button(page, '加载最新修订并重新核对').click();
  await revision(page, 3);
  await expect(canvas(page)).toBeVisible();
  await page.getByLabel('撤销历史', { exact: true }).click();
  await step(
    page,
    'RestoreDraftHistory',
    () => button(page, /^撤销 1 步：/).click(),
    4,
  );
  const redo = await step(
    page,
    'RedoDraft',
    () => page.keyboard.press('Control+Shift+z'),
    5,
  );
  expect(redo.document).toEqual(newer.document);
  await peer.close();
});

test('制图工具测距、参考线、微调取消与长按合并', async ({ page }, info) => {
  const { state } = await scene(page);
  const c = canvas(page);
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/commands') && r.method() === 'POST')
      writes.push(r.postDataJSON().type);
  });
  await expect(c).toHaveAttribute('data-labels', /^[1-9]/);
  await button(page, '标尺').click();
  await button(page, '测量').click();
  const b = (await c.boundingBox())!;
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2;
  await page.mouse.click(x, y);
  await page.mouse.click(x + 100, y + 80);
  await expect(c).toHaveAttribute('aria-label', /· [1-9].* m/);
  await page.screenshot({ path: info.outputPath('measure.png') });
  await page.keyboard.press('Escape');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y + 2);
  await expect(c).toHaveAttribute('data-guides', /^[1-9]/);
  await page.keyboard.down('Alt');
  await page.mouse.move(x + 51, y + 2);
  await expect(c).toHaveAttribute('data-guides', '0');
  await page.keyboard.up('Alt');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.mouse.click(x, y);
  await page.keyboard.down('ArrowRight');
  await expect(c).toHaveAttribute('aria-label', /微调/);
  await page.keyboard.press('Escape');
  await page.keyboard.up('ArrowRight');
  expect(writes).toEqual([]);
  const moved = await step(
    page,
    'TransformObject',
    async () => {
      await page.keyboard.down('ArrowRight');
      await page.keyboard.down('ArrowRight');
      await page.keyboard.up('ArrowRight');
    },
    3,
  );
  expect(moved.document.entities[0].x).toBeCloseTo(
    state.document.entities[0].x + 0.2,
  );
  expect(writes).toEqual(['TransformObject']);
  await c.focus();
  const fast = await step(
    page,
    'TransformObject',
    () => page.keyboard.press('Shift+ArrowDown'),
    4,
  );
  expect(fast.document.entities[0].z).toBeCloseTo(
    state.document.entities[0].z + 1,
  );
});

test('制图工具放置入口、贴墙拖动、锁定穿透', async ({ page }) => {
  await scene(page);
  await button(page, /空间要素：入口/).click();
  const b = (await canvas(page).boundingBox())!;
  const x = b.x + b.width / 2,
    y = b.y + b.height / 2;
  const placed = await step(
    page,
    'CreateSpaceFeature',
    () => page.mouse.click(x, y - 120),
    3,
  );
  const f = placed.document.features[0];
  expect(f.z).toBe(0.5);
  const u = Math.min(60, (b.width - 32) / 19.44, (b.height - 74) / 13.94);
  const top = y - 5.75 * u;
  const move = async () => {
    await page.mouse.move(x, top);
    await page.mouse.down();
    await page.mouse.move(x + 80, top + 16, { steps: 5 });
    await page.mouse.up();
  };
  const changed = await step(page, 'UpdateSpaceFeature', move, 4);
  expect(changed.document.features[0].x).toBeGreaterThan(f.x);
  expect(changed.document.features[0].z).toBe(0.5);
  await button(page, '底图可拖').click();
  await move();
  await revision(page, 4);
  const restored = await step(
    page,
    'UndoDraft',
    () => page.keyboard.press('Control+z'),
    5,
  );
  expect(restored.document.features).toEqual(placed.document.features);
  await expect(canvas(page)).toBeVisible();
});

test('制图工具反向拖框仅回填表单，确认后保存', async ({ page }) => {
  await scene(page);
  await button(page, '空间要素').click();
  await button(page, '新增空间要素').click();
  await button(page, '在画布拖框绘制区域').click();
  await expect(canvas(page)).toBeVisible();
  const b = (await canvas(page).boundingBox())!;
  const unit = Math.min(60, (b.width - 32) / 19.44, (b.height - 74) / 13.94);
  await drag(page, -120, -80);
  await revision(page, 2);
  expect(
    Number(await page.getByLabel('要素宽X', { exact: true }).inputValue()),
  ).toBeCloseTo(120 / unit, 1);
  await button(page, '预览新增要素').click();
  await step(
    page,
    'CreateSpaceFeature',
    () => button(page, '确认保存').click(),
    3,
  );
});

test('制图工具的显示偏好跨画布共享，焦点离开取消微调', async ({ page }) => {
  await scene(page);
  const c = canvas(page);
  const menu = page.locator('summary[aria-label="画布显示"]');
  await c.click();
  await page.keyboard.down('ArrowRight');
  await expect(c).toHaveAttribute('aria-label', /微调/);
  await menu.focus();
  await page.keyboard.up('ArrowRight');
  await expect(c).not.toHaveAttribute('aria-label', /微调/);
  await menu.click();
  await pickOption(page, '2D名称显示', '隐藏');
  await pickOption(page, '2D席号显示', '隐藏');
  await expect(c).toHaveAttribute('data-labels', '0');
  await pickOption(page, '2D席号显示', '全席号压力对照');
  await expect(c).toHaveAttribute('data-labels', '8');
  await menu.click();
  await button(page, '标尺').click();
  await button(page, '3D').click();
  await button(page, '2D').click();
  await expect(button(page, '标尺')).toHaveAttribute('aria-pressed', 'true');
  await expect(c).toHaveAttribute('data-labels', '8');
  await revision(page, 2);
});
