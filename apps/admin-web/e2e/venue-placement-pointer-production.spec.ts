import { expect, test, type Page } from '@playwright/test';
import { pickOption } from './helpers';

test.skip(process.env.VENUE_LIVE_E2E !== '1', 'requires isolated Java/MySQL fixture');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const canvas = (page: Page) => page.getByRole('region', { name: '会场平面', exact: true });
const svg = (page: Page) => canvas(page).locator(':scope > svg');
const shapes = (page: Page) => canvas(page).locator('[data-venue-entity]');
/**
 * 悬停临时预览：g.preview 永远不携带 data-venue-entity，确认对象只看 shapes。
 */
const previewGlyph = (page: Page) => svg(page).locator('g.preview');
const toggle = (page: Page) => page.getByRole('checkbox', { name: '连续放置同类对象', exact: true });
const x = (page: Page) => page.getByLabel('X 坐标（米）', { exact: true });
const z = (page: Page) => page.getByLabel('Z 坐标（米）', { exact: true });
const revision = (page: Page, value: number) => expect(page.getByText(`已确认 · 修订 ${value}`, { exact: true })).toBeVisible();

async function connect(page: Page, actor = 'editor') {
  await page.goto('/venue');
  await page.getByLabel('服务账户', { exact: true }).fill(actor);
  await page.getByLabel('服务密码', { exact: true }).fill(`${actor}-local`);
  await button(page, '连接会场服务').click();
  await pickOption(page, '当前活动', '正式版合成活动 A');
}

/**
 * 建合成房间（默认 18×12.5×4.5）并从物品库进入圆桌放置；修订从 1 起。
 */
async function scene(page: Page) {
  await connect(page);
  const name = `指针放置-${crypto.randomUUID().slice(0, 8)}`;
  await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(name);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await revision(page, 1);
  await button(page, '物品库').click(); await button(page, '圆桌 10 席').click();
  await expect(x(page)).toBeVisible();
  return name;
}

/**
 * 恢复放置：中断可能已退出模式；卡片不可见时先切回物品库页签再选卡。
 */
async function enterPlacement(page: Page) {
  const card = button(page, '圆桌 10 席');
  if (!(await card.isVisible())) await button(page, '物品库').click();
  await card.click();
  await expect(x(page)).toBeVisible();
}

/**
 * 收集全部 POST 的 URL；用长度差断言悬停/候选/中断期间没有网络写入。
 */
function posts(page: Page) {
  const urls: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') urls.push(request.url()); });
  return urls;
}

/**
 * 只读实际 DOM 投影（getScreenCTM + DOMPoint）把世界坐标换成鼠标 client 坐标。
 */
async function at(page: Page, xCoord: number, zCoord: number) {
  return svg(page).evaluate((element, point) => {
    const value = new DOMPoint(point.x, point.z).matrixTransform((element as SVGSVGElement).getScreenCTM()!);
    return { x: value.x, y: value.y };
  }, { x: xCoord, z: zCoord });
}

test('hover shows only a temporary preview, a legal click commits once, then the numeric path still previews', async ({ page }, testInfo) => {
  const writes = posts(page);
  await scene(page);
  const before = writes.length;
  const point = await at(page, 6, 4);
  await page.mouse.move(point.x, point.y);
  await expect(previewGlyph(page)).toHaveCount(1);
  // 预览是临时 ghost：不携带业务身份，也绝不产生网络写入或修订变化。
  expect(await previewGlyph(page).getAttribute('data-venue-entity')).toBeNull();
  // 截图输出到本用例输出目录（hover.png）：仅为待运行产物准备位置，运行前不存在。
  await page.screenshot({ path: testInfo.outputPath('hover.png') });
  expect(writes.length).toBe(before);
  await revision(page, 1);
  await expect(shapes(page)).toHaveCount(0);
  // 越界悬停：圆桌在 17.99/4 处右缘超出房间，红色无效预览（g.preview.removing）可见；
  // 点击不产生网络写入、不新增对象，修订不变。
  const invalid = await at(page, 17.99, 4);
  await page.mouse.move(invalid.x, invalid.y);
  await expect(svg(page).locator('g.preview.removing')).toBeVisible();
  await page.mouse.click(invalid.x, invalid.y);
  expect(writes.length).toBe(before);
  await revision(page, 1);
  await expect(shapes(page)).toHaveCount(0);
  // 离开画布影像后 ghost 隐藏；回到画布内合法位置重新出现。
  const bounds = (await canvas(page).boundingBox())!;
  await page.mouse.move(bounds.x - 15, bounds.y + 60);
  await expect(previewGlyph(page)).toBeHidden();
  const legal = await at(page, 6, 4);
  await page.mouse.move(legal.x, legal.y);
  await expect(previewGlyph(page)).toHaveCount(1);
  // 同一 primary 按下/松手且位移小于 4 CSS px：直接创建，一次一个新修订。
  await page.mouse.click(legal.x, legal.y);
  await revision(page, 2);
  await expect(shapes(page)).toHaveCount(1);
  // 单次放置退出：预览 ghost 与坐标表单一并消失。
  await expect(previewGlyph(page)).toHaveCount(0);
  await expect(x(page)).toHaveCount(0);
  // 数值路径不改变：仍走预览放置/确认保存，候选阶段无写入。
  await enterPlacement(page);
  await x(page).fill('10'); await z(page).fill('6');
  const beforePreview = writes.length;
  await button(page, '预览放置').click();
  await expect(button(page, '确认保存')).toBeEnabled();
  expect(writes.length).toBe(beforePreview);
  await button(page, '确认保存').click();
  await revision(page, 3);
  await expect(shapes(page)).toHaveCount(2);
});

/**
 * 读取画布中全部座位标签键：data-label-kind="seat" 的 text 元素，其 data-label-key
 * 含真实 seatId（DOM 可观测）。只比对键集合，不声称该 DOM 验证了 anchorId。
 */
const seatKeys = (page: Page) => svg(page).locator('text[data-label-kind="seat"]')
  .evaluateAll(items => items.map(item => item.getAttribute('data-label-key')));

for (const viewport of [{ width: 1280, height: 720 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`continuous pointer placements keep distinct identities and one undo removes only the last at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    // 各例建场前设置视口；其余测试保持默认视口不变。
    await page.setViewportSize(viewport);
    await connect(page);
    const name = `指针连续-${crypto.randomUUID().slice(0, 8)}`;
    await button(page, '新建房间').click();
    await page.getByLabel('房间名称', { exact: true }).fill(name);
    await button(page, '预览房间').click(); await button(page, '确认保存').click();
    await revision(page, 1);
    await button(page, '物品库').click();
    // EP 装饰 span 覆盖透明原生 input：按可见文字点击后以 checked 断言生效。
    await page.getByText('连续放置同类对象', { exact: true }).click();
    await expect(toggle(page)).toBeChecked();
    await button(page, '圆桌 10 席').click();
    // 放置前记录画布尺寸：放置流程与退出都不得挤压画布。
    const bounds = await canvas(page).boundingBox();
    const first = await at(page, 5, 4);
    await page.mouse.click(first.x, first.y);
    await revision(page, 2);
    await expect(shapes(page)).toHaveCount(1);
    const original = await shapes(page).first().getAttribute('data-venue-entity');
    const firstSeats = new Set(await seatKeys(page));
    expect(firstSeats.size).toBe(10);
    const second = await at(page, 11, 8);
    await page.mouse.click(second.x, second.y);
    await revision(page, 3);
    // 第二件保存后画布尺寸不变。
    expect(await canvas(page).boundingBox()).toEqual(bounds);
    // 两件各自新建 entityId；首件身份与首桌 10 个座位标签键在其后放置后保持不变。
    const ids = await shapes(page).evaluateAll(items => items.map(item => item.getAttribute('data-venue-entity')));
    expect(new Set(ids).size).toBe(2);
    expect(ids).toContain(original);
    const bothSeats = new Set(await seatKeys(page));
    expect(bothSeats.size).toBe(20);
    for (const key of firstSeats) expect(bothSeats.has(key)).toBe(true);
    // Esc 退出连续放置：旧对象不删、修订不变，画布尺寸仍不变。
    await canvas(page).focus(); await page.keyboard.press('Escape');
    await expect(x(page)).toHaveCount(0);
    await expect(shapes(page)).toHaveCount(2);
    await revision(page, 3);
    expect(await canvas(page).boundingBox()).toEqual(bounds);
    // 撤销一次只撤最后一件：剩余对象是首件原身份，座位标签键回到首桌集合。
    await page.getByRole('button', { name: /^撤销：/ }).click();
    await revision(page, 4);
    await expect(shapes(page)).toHaveCount(1);
    await expect(shapes(page).first()).toHaveAttribute('data-venue-entity', original!);
    expect([...(new Set(await seatKeys(page)))].sort()).toEqual([...firstSeats].sort());
  });
}

test('dragged and outside-origin presses never create but a following legal click does', async ({ page }) => {
  await scene(page);
  // 画布内按下后拖动超过 4 CSS px 再松手：视为拖拽，不创建。
  const from = await at(page, 5, 4), to = await at(page, 7, 6);
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 }); await page.mouse.up();
  await expect(shapes(page)).toHaveCount(0);
  await revision(page, 1);
  // 从画布外按下、移入画布内松手：按下起点不属于画布，不创建。
  // 起点选在左栏与画布之间的空隙（不落在任何按钮上），避免引入额外 UI 动作。
  const bounds = (await canvas(page).boundingBox())!;
  const inside = await at(page, 6, 5);
  await page.mouse.move(bounds.x - 15, bounds.y + 60); await page.mouse.down();
  await page.mouse.move(inside.x, inside.y, { steps: 4 }); await page.mouse.up();
  await expect(shapes(page)).toHaveCount(0);
  await revision(page, 1);
  // 中断后恢复：合法单击仍可直接创建。
  await enterPlacement(page);
  const legal = await at(page, 9, 6);
  await page.mouse.click(legal.x, legal.y);
  await revision(page, 2);
  await expect(shapes(page)).toHaveCount(1);
});

const interruptions: ReadonlyArray<{ name: string; interrupt: (page: Page) => Promise<void> }> = [
  {
    // 真实键盘：Esc 在按住期间退出放置，迟到的 pointerup 不再命中放置流。
    name: 'escape',
    interrupt: async page => { await page.keyboard.press('Escape'); },
  },
  {
    // 失焦无法用真实系统事件在自动化里稳定触发：按任务约定做明确的浏览器事件模拟
    // （向 window 派发 blur），这是本规格唯一的非真实输入注入点，特此记录。
    name: 'window blur',
    interrupt: async page => { await page.evaluate(() => window.dispatchEvent(new Event('blur'))); },
  },
  {
    // 真实窗口 resize：视口变化使按住期间的坐标系失效，迟到的松手不创建。
    name: 'window resize',
    interrupt: async page => { await page.setViewportSize({ width: 1480, height: 720 }); },
  },
  {
    // 2D→3D→2D 往返用真实键盘激活真实按钮：指针必须保持按住，若为点击按钮而移动
    // 鼠标会先引入“离开画布”的另一种手势，偏离本用例要验证的路径。
    name: '2D-3D round trip',
    interrupt: async page => {
      await button(page, '3D').focus(); await page.keyboard.press('Enter');
      // 3D 期间放置暂停：主开发已补暂停提示，断言可见后再返回 2D。
      await expect(page.getByText('放置已暂停 · 返回2D继续', { exact: true })).toBeVisible();
      await button(page, '2D').focus(); await page.keyboard.press('Enter');
    },
  },
];
for (const { name, interrupt } of interruptions) {
  test(`late pointer up after ${name} does not create and a recovered click commits`, async ({ page }) => {
    const writes = posts(page);
    await scene(page);
    const before = writes.length;
    const point = await at(page, 6, 4);
    await page.mouse.move(point.x, point.y); await page.mouse.down();
    await interrupt(page);
    await page.mouse.up();
    // 迟到的松手不创建：无新对象、无网络写入、修订不变。
    await expect(shapes(page)).toHaveCount(0);
    expect(writes.length).toBe(before);
    await revision(page, 1);
    // 恢复后合法单击可创建；中断可能已退出模式，enterPlacement 兼容两种状态。
    await enterPlacement(page);
    const legal = await at(page, 9, 6);
    await page.mouse.click(legal.x, legal.y);
    await revision(page, 2);
    await expect(shapes(page)).toHaveCount(1);
  });
}

test('wheel zoom and pan gestures during placement never commit but a clean click does', async ({ page }) => {
  await scene(page);
  const initial = await svg(page).getAttribute('viewBox');
  // 按住期间滚轮缩放：缩放真实发生（viewBox 变化），随后的松手不创建。
  const anchor = await at(page, 5, 3.5);
  await page.mouse.move(anchor.x, anchor.y); await page.mouse.down();
  await page.mouse.wheel(0, -100);
  // 滚轮事件分发与 viewBox 更新存在调度竞争：轮询等待真实变更后再继续。
  await expect.poll(async () => svg(page).getAttribute('viewBox')).not.toBe(initial);
  await page.mouse.up();
  await expect(shapes(page)).toHaveCount(0);
  await revision(page, 1);
  // 空格平移：按住空格拖动画布，是视图手势，不创建对象。
  await canvas(page).focus(); await page.keyboard.down('Space');
  const pan = await at(page, 8, 4);
  await page.mouse.move(pan.x, pan.y); await page.mouse.down();
  await page.mouse.move(pan.x + 70, pan.y); await page.mouse.up();
  await page.keyboard.up('Space');
  await expect(shapes(page)).toHaveCount(0);
  await revision(page, 1);
  // 中键平移同理：不创建对象。
  const middle = await at(page, 9, 6);
  await page.mouse.move(middle.x, middle.y); await page.mouse.down({ button: 'middle' });
  await page.mouse.move(middle.x - 70, middle.y); await page.mouse.up({ button: 'middle' });
  await expect(shapes(page)).toHaveCount(0);
  await revision(page, 1);
  // 缩放/平移后投影已变化：重新按真实 DOM 投影取点，合法单击仍可创建。
  await enterPlacement(page);
  const legal = await at(page, 10, 7);
  await page.mouse.click(legal.x, legal.y);
  await revision(page, 2);
  await expect(shapes(page)).toHaveCount(1);
});

test('stale pointer write is rejected by the real service and reload keeps input without replay', async ({ page, context }) => {
  const name = await scene(page);
  // peer 以真实 editor 登录打开同一命名草稿，并把房间加宽到 20：修订推进到 2。
  const peer = await context.newPage();
  await connect(peer);
  await peer.getByRole('button', { name: `${name} 修订 1`, exact: true }).click();
  await button(peer, '调整房间').click();
  await peer.getByLabel('房间宽度', { exact: true }).fill('20');
  await button(peer, '预览房间').click(); await button(peer, '确认保存').click();
  await revision(peer, 2);
  // 原页面仍持修订 1 的本地视图：画布单击按旧 baseRevision 发送，由真实服务以
  // 409 拒绝（不 mock 冲突响应）；不新增对象、本地修订仍为 1，坐标输入保留 5/4。
  const stale = await at(page, 5, 4);
  await page.mouse.click(stale.x, stale.y);
  await expect(button(page, '加载最新修订并保留输入')).toBeVisible();
  await expect(shapes(page)).toHaveCount(0);
  await revision(page, 1);
  await expect(x(page)).toHaveValue('5');
  await expect(z(page)).toHaveValue('4');
  // 显式加载修订 2 后不自动重放旧落点：仍无对象；再以新基线单击 11/8 才创建。
  await button(page, '加载最新修订并保留输入').click();
  await revision(page, 2);
  await expect(shapes(page)).toHaveCount(0);
  const fresh = await at(page, 11, 8);
  await page.mouse.click(fresh.x, fresh.y);
  await revision(page, 3);
  await expect(shapes(page)).toHaveCount(1);
  await peer.close();
});

test('readonly viewers get no placement affordances and pointer input sends nothing', async ({ page, context }) => {
  const name = await scene(page);
  // 退出放置，留下一个干净的修订 1 草稿供只读角色打开。
  await canvas(page).focus(); await page.keyboard.press('Escape');
  await expect(x(page)).toHaveCount(0);
  const viewer = await context.newPage();
  await connect(viewer, 'viewer');
  await viewer.getByRole('button', { name: `${name} 修订 1`, exact: true }).click();
  await revision(viewer, 1);
  const writes = posts(viewer);
  // 画布移动/单击：不出现放置 ghost，不新增对象或修订，也没有任何网络写入。
  const point = await at(viewer, 6, 4);
  await viewer.mouse.move(point.x, point.y);
  await expect(previewGlyph(viewer)).toHaveCount(0);
  await viewer.mouse.click(point.x, point.y);
  await expect(shapes(viewer)).toHaveCount(0);
  await revision(viewer, 1);
  expect(writes).toEqual([]);
  // 只读入口不渲染物品库卡片与连续放置开关（按现行只读 UI 命名查找，不注入假权限）。
  await expect(button(viewer, '圆桌 10 席')).toHaveCount(0);
  await expect(toggle(viewer)).toHaveCount(0);
  await viewer.close();
});

test('uncertain pointer write keeps one command and retry restores continuous placement', async ({ page }) => {
  await connect(page);
  const name = `指针不确定-${crypto.randomUUID().slice(0, 8)}`;
  await button(page, '新建房间').click();
  await page.getByLabel('房间名称', { exact: true }).fill(name);
  await button(page, '预览房间').click(); await button(page, '确认保存').click();
  await revision(page, 1);
  await button(page, '物品库').click();
  await page.getByText('连续放置同类对象', { exact: true }).click();
  await expect(toggle(page)).toBeChecked();
  await button(page, '圆桌 10 席').click();
  // 故障注入：先让真实写入到达服务（route.fetch），再对响应注入连接失败；
  // 不伪造成功响应体，客户端只能进入“保存结果待确认”。
  const bodies: string[] = [];
  let dropped = false;
  await page.route('**/commands', async route => {
    if (route.request().postDataJSON()?.type !== 'PlaceObject') { await route.continue(); return; }
    bodies.push(route.request().postData()!);
    if (!dropped) { dropped = true; await route.fetch(); await route.abort('connectionfailed'); }
    else await route.continue();
  });
  const first = await at(page, 5, 4);
  await page.mouse.click(first.x, first.y);
  await expect(page.getByRole('heading', { name: '保存结果待确认', exact: true })).toBeVisible();
  // 结果未知期间再点击画布：不产生新的 POST，也不能改变模式。
  const pending = await at(page, 11, 8);
  await page.mouse.click(pending.x, pending.y);
  await expect(toggle(page)).toBeDisabled();
  expect(bodies).toHaveLength(1);
  // 使用原命令重试：payload 逐字节相同（命令身份不变）。PlaceObject 公开请求是
  // 扁平字段（venue-draft-api.ts 实际契约：type/commandId/baseRevision/
  // templateVersionId/x/z），没有嵌套 placement 对象，按实际字段断言。
  await button(page, '使用原命令重试').click();
  await revision(page, 2);
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toBe(bodies[0]);
  for (const body of bodies) {
    const payload = JSON.parse(body);
    expect(payload.type).toBe('PlaceObject');
    expect(payload.commandId).toBeTruthy();
    expect(payload.templateVersionId).toBe('round-v1');
    expect(payload.x).toBe(5);
    expect(payload.z).toBe(4);
  }
  await expect(shapes(page)).toHaveCount(1);
  // 重试成功后连续模式恢复：下一次单击直接创建第二件，结束放置可用。
  const second = await at(page, 11, 8);
  await page.mouse.click(second.x, second.y);
  await revision(page, 3);
  await expect(shapes(page)).toHaveCount(2);
  await expect(button(page, '结束放置')).toBeEnabled();
  await button(page, '结束放置').click();
  await expect(x(page)).toHaveCount(0);
  await expect(shapes(page)).toHaveCount(2);
});

test('single copy button and Ctrl+D use pointer placement while paste still requires confirmation', async ({ page }, info) => {
  await scene(page);
  const source = await at(page, 5, 4);
  await page.mouse.click(source.x, source.y);
  await revision(page, 2);
  await shapes(page).click();
  const id = await shapes(page).getAttribute('data-venue-entity');
  const destination = await at(page, 11, 8);
  const writes = posts(page);
  await button(page, '在画布放置副本').click();
  await page.mouse.move(destination.x, destination.y);
  await expect(previewGlyph(page)).toHaveCount(1);
  await expect(shapes(page)).toHaveCount(1);
  expect(writes).toHaveLength(0);
  await page.screenshot({ path:info.outputPath('production-copy-pointer.png'), animations:'disabled' });
  const edge = await at(page, 0.2, 0.2);
  await page.mouse.click(edge.x, edge.y);
  await expect(page.getByRole('alert')).toContainText('超出房间');
  expect(writes).toHaveLength(0);
  await canvas(page).press('Escape');
  await page.mouse.click(destination.x, destination.y);
  await revision(page, 2);
  await shapes(page).click();
  await canvas(page).press('Control+d');
  await page.mouse.click(destination.x, destination.y);
  await revision(page, 3);
  await expect(shapes(page)).toHaveCount(2);
  const ids = await shapes(page).evaluateAll(items => items.map(item => item.getAttribute('data-venue-entity')));
  expect(new Set(ids).size).toBe(2);
  expect(ids).toContain(id);
  expect(writes).toHaveLength(1);
  await shapes(page).first().click();
  await canvas(page).press('Control+c');
  await canvas(page).press('Control+v');
  await button(page, '预览批量操作').click();
  await expect(page.getByRole('heading', { name:'确认批量操作' })).toBeVisible();
  await revision(page, 3);
  expect(writes.filter(url => url.endsWith('/commands'))).toHaveLength(1);
});

test('pointer copy keeps the original command after an accepted response is lost', async ({ page }) => {
  await scene(page);
  const start = await at(page, 5, 4);
  await page.mouse.click(start.x, start.y);
  await revision(page, 2);
  await shapes(page).click();
  const original = await shapes(page).getAttribute('data-venue-entity');
  const requests: unknown[] = [];
  await page.route('**/scene-drafts/*/commands', async route => {
    requests.push(route.request().postDataJSON());
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    if (requests.length === 1) await route.abort();
    else await route.fulfill({ response });
  });
  await button(page, '在画布放置副本').click();
  const point = await at(page, 11, 8);
  await page.mouse.click(point.x, point.y);
  const candidate = page.getByRole('region', { name:'画布候选确认' });
  await expect(candidate.getByRole('heading', { name:'保存结果待确认' })).toBeFocused();
  await canvas(page).press('Escape');
  await expect(shapes(page)).toHaveCount(1);
  await revision(page, 2);
  expect(requests[0]).toMatchObject({ baseRevision:2, sourceRevision:2, batch:{ mode:'COPY', entityIds:[original], dx:6, dz:4 } });
  await candidate.getByRole('button', { name:'使用原命令重试' }).click();
  await revision(page, 3);
  await expect(shapes(page)).toHaveCount(2);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  await page.getByRole('button', { name:/^撤销：/ }).click();
  await revision(page, 4);
  await expect(shapes(page)).toHaveAttribute('data-venue-entity', original!);
});
