import { expect, test } from '@playwright/test';
import { confirmObject, createRoom, objects, revision, selectObject, undo, addObject, pickOption } from './helpers';

async function addFeature(
  page: import('@playwright/test').Page,
  feature: {
    kind: string; name: string; x: number; z: number; width: number; depth: number;
    minimumWidth?: number; thresholdSource?: string;
  },
) {
  await page.getByRole('button', { name: '空间要素', exact: true }).click();
  const kindLabels: Record<string, string> = { ZONE: '分区', ENTRANCE: '入口', COLUMN: '柱体', NO_PLACEMENT: '禁放区', CHANNEL: '主通道' };
  await pickOption(page, '空间要素类型', kindLabels[feature.kind]);
  await page.getByLabel('空间要素名称', { exact: true }).fill(feature.name);
  for (const [name, value] of [
    ['要素中心X', feature.x], ['要素中心Z', feature.z],
    ['要素宽X', feature.width], ['要素深Z', feature.depth],
    ['通道最小净宽', feature.minimumWidth], ['通道阈值来源', feature.thresholdSource],
  ] as const) {
    if (value !== undefined) await page.getByLabel(name, { exact: true }).fill(String(value));
  }
  await page.getByRole('button', { name: '预览新增要素', exact: true }).click();
  await page.getByRole('button', { name: '确认空间要素操作', exact: true }).click();
}

test('standard meeting layout compares proposals, cancels, commits and undoes as one operation', async ({page}) => {
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',message=>{ if(message.type()==='error') errors.push(message.text()); });
  await createRoom(page,30,24);
  const entry=page.getByRole('button',{name:'标准会议布局',exact:true});
  await expect(entry).toBeEnabled();
  const canvas=await page.locator('.room-stage').boundingBox(), beforeRevision=await revision(page);
  await entry.click();
  await pickOption(page, '会议形式', '剧院式');
  await page.getByLabel('目标人数',{exact:true}).fill('48');
  await expect(page.getByLabel('三档布局方案',{exact:true}).locator('.layout-plan-card')).toHaveCount(3);
  await expect(page.locator('.layout-plan-card[data-density="BALANCED"]')).toContainText('满足目标 48 人');
  await page.getByRole('button',{name:'生成均衡预览',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await expect(page.locator('.room-review[aria-label="对象操作预览"]')).toContainText('生成标准会议布局');
  await expect(page.locator('.room-review[aria-label="对象操作预览"]')).toContainText('目标 48 人');
  const firstIds=await objects(page).evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-entity-id')));
  expect(firstIds).toHaveLength(6);
  expect(await page.locator('.room-stage').boundingBox()).toEqual(canvas);
  await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
  await expect(objects(page)).toHaveCount(0);
  expect(await revision(page)).toBe(beforeRevision);

  await entry.click();
  await page.getByRole('button',{name:'生成均衡预览',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  const secondIds=await objects(page).evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-entity-id')));
  expect(new Set(secondIds).size).toBe(6);
  expect(secondIds).not.toEqual(firstIds);
  await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
  await expect(objects(page)).toHaveCount(6);
  await expect(page.locator('.inventory-bar')).toContainText('6 个物品 · 48 业务席位');
  await expect(objects(page).locator('[data-seat-id]')).toHaveCount(48);
  const committedRevision=await revision(page);
  await page.getByRole('button',{name:'3D',exact:true}).click();
  await expect(page.locator('.room-three canvas')).toBeVisible();
  await page.getByRole('button',{name:'2D',exact:true}).click();
  expect(await revision(page)).toBe(committedRevision);
  await undo(page);
  await expect(objects(page)).toHaveCount(0);
  await expect(page.locator('.inventory-bar')).toContainText('0 个物品 · 0 业务席位');
  await expect(entry).toBeEnabled();

  await addObject(page,'圆桌',15,4);
  await expect(entry).toBeDisabled();
  // 禁用原因移到可悬停的包裹元素与读屏文本上，禁用按钮本身不再携带 title。
  await expect(entry.locator('xpath=..')).toHaveAttribute('title','标准会议布局仅支持复用舞台、大屏、讲台；已有桌椅时，请先撤销试放或移除桌椅后再试');
  await expect(page.locator('.layout-entry-wrap .sr-only')).toContainText('标准会议布局不可用：标准会议布局仅支持复用舞台、大屏、讲台；已有桌椅时，请先撤销试放或移除桌椅后再试');
  expect(errors).toEqual([]);
});

test('standard layout keeps equipment semantics separate from business seats', async ({page}) => {
  await createRoom(page,18,12.5);
  await page.getByRole('button',{name:'标准会议布局',exact:true}).click();
  await pickOption(page, '会议形式', '董事会长桌');
  await page.getByLabel('目标人数',{exact:true}).fill('7');
  await page.getByRole('button',{name:'生成均衡预览',exact:true}).click();
  await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
  await expect(objects(page)).toHaveCount(2);
  await expect(page.locator('.inventory-bar')).toContainText('2 个物品 · 7 业务席位');
  await expect(page.locator('.inventory-bar')).toContainText('1 桌组 · 1 设备');
  const kinds=await objects(page).evaluateAll(nodes=>nodes.map(node=>JSON.parse(node.getAttribute('data-object-meta')||'{}').kind));
  expect(kinds).toEqual(expect.arrayContaining(['长桌','大屏']));
  expect(kinds.filter((kind:string)=>kind==='大屏')).toHaveLength(1);
});

test('banquet round-table template reserves an aisle and keeps equipment zero-seat', async ({page}) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const saveEvidence = process.env.VENUE_E2E_EVIDENCE === '1'
    ? (name: string) => page.screenshot({ path: `../../docs/design/screenshots/${name}.png`, fullPage: true })
    : () => Promise.resolve();

  await createRoom(page, 30, 24);
  await page.getByRole('button', { name: '标准会议布局', exact: true }).click();
  await pickOption(page, '会议形式', '宴会圆桌');
  await page.getByLabel('目标人数', { exact: true }).fill('80');
  await pickOption(page, '每桌席数', '10席');
  // ElCheckbox 原生 input 不可见；点击可见标签切换。
  await page.getByText('包含舞台', { exact: true }).click();
  await expect(page.getByRole('checkbox', { name: '包含舞台' })).toBeChecked();
  const balanced = page.locator('.layout-plan-card[data-density="BALANCED"]');
  await expect(balanced).toContainText('满足目标 80 人');
  await expect(balanced).toContainText('物品10（桌组 8 / 设备 2）');
  await expect(balanced).toContainText('业务席位');
  await saveEvidence('venue-banquet-template-proposals');
  await balanced.getByRole('button', { name: '生成均衡预览', exact: true }).click();
  await expect(page.locator('.room-review[aria-label="对象操作预览"]')).toContainText('目标 80 人');
  await saveEvidence('venue-banquet-template-candidate');
  await page.getByRole('button', { name: '确认对象操作', exact: true }).click();
  await expect(objects(page)).toHaveCount(10);
  await expect(page.locator('.inventory-bar')).toContainText('10 个物品 · 80 业务席位');
  await expect(page.locator('.inventory-bar')).toContainText('8 桌组 · 2 设备');
  await expect(objects(page).locator('[data-seat-id]')).toHaveCount(80);
  const kinds = await objects(page).evaluateAll(nodes =>
    nodes.map(node => JSON.parse(node.getAttribute('data-object-meta') || '{}').kind));
  expect(kinds.filter(kind => kind === '圆桌')).toHaveLength(8);
  expect(kinds.filter(kind => kind === '舞台' || kind === '大屏')).toHaveLength(2);
  await page.getByRole('button', { name: '空间检查未执行', exact: true }).click();
  await page.getByRole('button', { name: '执行 / 重新检查', exact: true }).click();
  await expect(page.locator('.check-result[data-check-id="SP01"]')).toHaveAttribute('data-check-status', 'PASS');
  expect(errors).toEqual([]);
});

test('workshop template supports long-table groups and fixed classroom seats', async ({page}) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const saveEvidence = process.env.VENUE_E2E_EVIDENCE === '1'
    ? (name: string) => page.screenshot({ path: `../../docs/design/screenshots/${name}.png`, fullPage: true })
    : () => Promise.resolve();

  await createRoom(page, 30, 24);
  await page.getByRole('button', { name: '标准会议布局', exact: true }).click();
  await pickOption(page, '会议形式', '分组研讨');
  await pickOption(page, '分组桌型', '长桌');
  await pickOption(page, '每组席数', '8席');
  await page.getByLabel('目标人数', { exact: true }).fill('24');
  const balanced = page.locator('.layout-plan-card[data-density="BALANCED"]');
  await expect(balanced).toContainText('物品4（桌组 3 / 设备 1）');
  await balanced.getByRole('button', { name: '生成均衡预览', exact: true }).click();
  await saveEvidence('venue-workshop-template-candidate');
  await page.getByRole('button', { name: '取消对象预览', exact: true }).click();
  await expect(objects(page)).toHaveCount(0);
  await page.getByRole('button', { name: '标准会议布局', exact: true }).click();
  await pickOption(page, '分组桌型', '课桌式');
  await page.getByLabel('目标人数', { exact: true }).fill('18');
  await expect(page.getByRole('combobox', { name: '每组席数', exact: true })).toBeDisabled();
  await expect(page.getByRole('combobox', { name: '每组席数', exact: true }).locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]')).toContainText('6席');
  await page.locator('.layout-plan-card[data-density="BALANCED"]')
    .getByRole('button', { name: '生成均衡预览', exact: true }).click();
  await page.getByRole('button', { name: '确认对象操作', exact: true }).click();
  await expect(objects(page)).toHaveCount(4);
  await expect(page.locator('.inventory-bar')).toContainText('4 个物品 · 18 业务席位');
  const kinds = await objects(page).evaluateAll(nodes =>
    nodes.map(node => JSON.parse(node.getAttribute('data-object-meta') || '{}').kind));
  expect(kinds.filter(kind => kind === '课桌式')).toHaveLength(3);
  await undo(page);
  await expect(objects(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('standard layout reads an existing column and generates an avoiding candidate', async ({page}) => {
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',message=>{ if(message.type()==='error') errors.push(message.text()); });
  await createRoom(page,24,16);
  await page.getByRole('button',{name:'空间要素',exact:true}).click();
  await pickOption(page, '空间要素类型', '柱体');
  await page.getByLabel('空间要素名称',{exact:true}).fill('现有结构柱');
  for(const [name,value] of [['要素中心X','12'],['要素中心Z','8'],['要素宽X','1'],['要素深Z','1']] as const)
    await page.getByLabel(name,{exact:true}).fill(value);
  await page.getByRole('button',{name:'预览新增要素',exact:true}).click();
  await page.getByRole('button',{name:'确认空间要素操作',exact:true}).click();

  const entry=page.getByRole('button',{name:'标准会议布局',exact:true});
  await expect(entry).toBeEnabled();
  const canvas=await page.locator('.room-stage').boundingBox();
  await entry.click();
  await pickOption(page, '会议形式', '课桌式');
  await page.getByLabel('目标人数',{exact:true}).fill('24');
  const compact=page.locator('.layout-plan-card[data-density="COMPACT"]');
  await expect(compact).toContainText('空间约束');
  await expect(compact).toContainText('避让 1 项');
  await expect(compact).toContainText('SP01—04存在未知项');
  await expect(page.locator('.layout-plan-card[data-density="SPACIOUS"] button')).toBeDisabled();
  await compact.getByRole('button',{name:'生成紧凑预览',exact:true}).click();
  await expect(page.locator('.room-review[aria-label="对象操作预览"]')).toContainText('生成标准会议布局');
  expect(await page.locator('.room-stage').boundingBox()).toEqual(canvas);
  await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
  await expect(page.locator('.inventory-bar')).toContainText('5 个物品 · 24 业务席位');
  await page.getByRole('button',{name:'空间检查未执行',exact:true}).click();
  await page.getByRole('button',{name:'执行 / 重新检查',exact:true}).click();
  await expect(page.locator('.check-result[data-check-id="SP02"]')).toHaveClass(/pass/);
  expect(errors).toEqual([]);
});

test('standard layout precheck locates fixed equipment occupying a channel', async ({page}) => {
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',message=>{ if(message.type()==='error') errors.push(message.text()); });
  await createRoom(page,30,24);
  await addObject(page,'大屏',15,2);
  await page.getByRole('button',{name:'空间要素',exact:true}).click();
  await pickOption(page, '空间要素类型', '主通道');
  await page.getByLabel('空间要素名称',{exact:true}).fill('前区主通道');
  for(const [name,value] of [['要素中心X','15'],['要素中心Z','2'],['要素宽X','10'],['要素深Z','1'],['通道最小净宽','.8'],['通道阈值来源','场务合成测试阈值']] as const)
    await page.getByLabel(name,{exact:true}).fill(value);
  await page.getByRole('button',{name:'预览新增要素',exact:true}).click();
  await page.getByRole('button',{name:'确认空间要素操作',exact:true}).click();

  await page.getByRole('button',{name:'标准会议布局',exact:true}).click();
  await pickOption(page, '会议形式', '董事会长桌');
  await page.getByLabel('目标人数',{exact:true}).fill('7');
  const card=page.locator('.layout-plan-card[data-density="BALANCED"]');
  await expect(card).toContainText('SP01—04失败，禁止生成');
  await expect(card).toContainText('SP03 主通道冲突');
  await expect(card.getByRole('button',{name:'生成均衡预览',exact:true})).toBeDisabled();
  await card.getByText('空间约束与预检',{exact:true}).click();
  await card.locator('.layout-precheck summary').click();
  await expect(card.locator('.layout-precheck')).toContainText('要素：');
  expect(errors).toEqual([]);
});

test('standard layout reuses existing unlocked equipment without moving it', async ({page}) => {
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',message=>{ if(message.type()==='error') errors.push(message.text()); });
  await createRoom(page,30,24);
  await addObject(page,'大屏',15,3);
  await selectObject(page);
  await page.getByLabel('对象角度',{exact:true}).fill('-90');
  await page.getByRole('button',{name:'预览对象修改',exact:true}).click();
  await confirmObject(page);
  const screenId=await objects(page).first().getAttribute('data-entity-id');
  const screenBox=await objects(page).first().boundingBox();
  // “不移动”的真实事实是确认态世界坐标：记录 meta 的 x/z/朝向，断言不受屏幕渲染抖动影响。
  const screenMeta=await objects(page).first().getAttribute('data-object-meta');

  await page.getByRole('button',{name:'标准会议布局',exact:true}).click();
  await pickOption(page, '会议形式', '董事会长桌');
  await page.getByLabel('目标人数',{exact:true}).fill('7');
  const balanced=page.locator('.layout-plan-card[data-density="BALANCED"]');
  await expect(balanced).toContainText('前方');
  await expect(balanced).toContainText('东 · 依既有大屏/舞台');
  await expect(balanced).toContainText('复用既有设备1个');
  await balanced.getByRole('button',{name:'生成均衡预览',exact:true}).click();
  await expect(page.locator('.room-review[aria-label="对象操作预览"]')).toContainText('新增 1 个普通桌组/设备对象');
  await expect(page.locator('.room-review[aria-label="对象操作预览"]')).toContainText('复用既有设备 1 个且不移动');
  await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
  await expect(page.locator('.inventory-bar')).toContainText('2 个物品 · 7 业务席位');
  await expect(page.locator('.inventory-bar')).toContainText('1 桌组 · 1 设备');
  expect(await objects(page).first().getAttribute('data-entity-id')).toBe(screenId);
  const metaAfter=JSON.parse((await objects(page).first().getAttribute('data-object-meta'))!);
  const metaBefore=JSON.parse(screenMeta!);
  expect([metaAfter.x,metaAfter.z,metaAfter.rotationY]).toEqual([metaBefore.x,metaBefore.z,metaBefore.rotationY]);
  // 屏幕包围盒保留为软校验（1.5px 容差）：全量套件长跑下渲染测量曾有 1px 抖动。
  const box=await objects(page).first().boundingBox();
  for(const k of ['x','y','width','height'] as const) expect(Math.abs(box![k]-screenBox![k])).toBeLessThanOrEqual(1.5);
  expect(errors).toEqual([]);
});

test('real-space standard layout completes target-zone, repair and 3D review', async ({page}) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await createRoom(page, 30, 24);
  await addFeature(page, { kind: 'ZONE', name: 'target-zone', x: 15, z: 14, width: 20, depth: 12 });
  await addFeature(page, { kind: 'CHANNEL', name: 'front-channel', x: 15, z: 2, width: 20, depth: 1, minimumWidth: .8, thresholdSource: '场务合成测试阈值' });
  await addFeature(page, { kind: 'COLUMN', name: 'side-column', x: 28, z: 14, width: 1, depth: 1 });
  await addFeature(page, { kind: 'ENTRANCE', name: 'north-entrance', x: 5, z: .25, width: 2, depth: .5 });

  const entry = page.getByRole('button', { name: '标准会议布局', exact: true });
  const saveEvidence = process.env.VENUE_E2E_EVIDENCE === '1'
    ? (name: string) => page.screenshot({ path: `../../docs/design/screenshots/${name}.png`, fullPage: true })
    : () => Promise.resolve();
  await entry.click();
  await pickOption(page, '会议形式', '课桌式');
  await page.getByLabel('目标人数', { exact: true }).fill('24');
  await pickOption(page, '目标分区', 'target-zone');
  await expect(page.getByRole('combobox', { name: '前方方向', exact: true }).locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]')).toContainText('自动');

  const compact = page.locator('.layout-plan-card[data-density="COMPACT"]');
  const balanced = page.locator('.layout-plan-card[data-density="BALANCED"]');
  await expect(compact).toContainText('target-zone');
  await expect(compact).toContainText('避让 3 项');
  await expect(compact).toContainText('南 · 依入口对侧');
  await expect(compact).toContainText('SP01—04受限通过');
  await expect(compact).toContainText('无既有固定设备');
  await expect(balanced.getByRole('button', { name: '生成均衡预览', exact: true })).toBeEnabled();
  await saveEvidence('venue-real-space-complex-proposals');

  const canvas = await page.locator('.room-stage').boundingBox();
  await balanced.getByRole('button', { name: '生成均衡预览', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  const review = page.locator('.room-review[aria-label="对象操作预览"]');
  await expect(review).toContainText('生成标准会议布局');
  await saveEvidence('venue-real-space-complex-candidate');
  const cancelledIds = await objects(page).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-entity-id')));
  expect(cancelledIds).toHaveLength(5);
  expect(await page.locator('.room-stage').boundingBox()).toEqual(canvas);
  await page.getByRole('button', { name: '取消对象预览', exact: true }).click();
  await expect(objects(page)).toHaveCount(0);

  await entry.click();
  await balanced.getByRole('button', { name: '生成均衡预览', exact: true }).click();
  const confirmedIds = await objects(page).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-entity-id')));
  expect(confirmedIds).toHaveLength(5);
  expect(new Set(confirmedIds).size).toBe(5);
  expect(confirmedIds).not.toEqual(cancelledIds);
  await page.getByRole('button', { name: '确认对象操作', exact: true }).click();
  await expect(page.locator('.inventory-bar')).toContainText('5 个物品 · 24 业务席位');
  await expect(page.locator('.inventory-bar')).toContainText('4 空间要素');

  const screenIndex = await objects(page).evaluateAll(nodes => nodes.findIndex(node =>
    JSON.parse(node.getAttribute('data-object-meta') || '{}').kind === '大屏'));
  expect(screenIndex).toBeGreaterThanOrEqual(0);
  await selectObject(page, screenIndex);
  const screenX = await page.getByLabel('对象 X', { exact: true }).inputValue();
  const screenZ = await page.getByLabel('对象 Z', { exact: true }).inputValue();
  await page.getByLabel('对象 X', { exact: true }).fill('15');
  await page.getByLabel('对象 Z', { exact: true }).fill('2');
  await page.getByRole('button', { name: '预览对象修改', exact: true }).click();
  await confirmObject(page);

  await page.getByRole('button', { name: '空间检查未执行', exact: true }).click();
  await page.getByRole('button', { name: '执行 / 重新检查', exact: true }).click();
  const channelIssue = page.locator('.check-result[data-check-id="SP03"]');
  await expect(channelIssue).toHaveAttribute('data-check-status', 'FAIL');
  await expect(channelIssue).toContainText('front-channel');
  await saveEvidence('venue-real-space-complex-check-fail');
  await page.getByRole('button', { name: '定位首个问题', exact: true }).click();
  await expect(page.getByLabel('对象 X', { exact: true })).toBeVisible();

  await page.getByLabel('对象 X', { exact: true }).fill(screenX);
  await page.getByLabel('对象 Z', { exact: true }).fill(screenZ);
  await page.getByRole('button', { name: '预览对象修改', exact: true }).click();
  await confirmObject(page);
  await page.getByRole('button', { name: /查看相关问题|返回检查报告/ }).click();
  await expect(page.getByLabel('检查摘要', { exact: true })).toContainText('上次检查已过期');
  await page.getByRole('button', { name: '执行 / 重新检查', exact: true }).click();
  await expect(channelIssue).toHaveAttribute('data-check-status', 'PASS');

  const seatIds = await objects(page).locator('[data-seat-id]').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-seat-id')));
  const reviewedRevision = await revision(page);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await expect(page.locator('.room-three canvas')).toBeVisible();
  await expect(page.locator('.room-three canvas')).toHaveAttribute('data-visible-feature-count', '4');
  await saveEvidence('venue-real-space-complex-3d');
  await page.getByRole('button', { name: '2D', exact: true }).click();
  expect(await revision(page)).toBe(reviewedRevision);
  expect(await objects(page).locator('[data-seat-id]').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-seat-id')))).toEqual(seatIds);
  expect(errors).toEqual([]);
});

test('standard layout proposals stay reachable across desktop and compact viewports', async ({page}) => {
  for (const [width,height] of [[1280,720],[1366,768],[1440,900],[1920,1080],[1024,640]]) {
    await page.setViewportSize({width,height});
    await createRoom(page,30,24);
    await page.getByRole('button',{name:'标准会议布局',exact:true}).click();
    await pickOption(page, '会议形式', '宴会圆桌');
    await page.getByLabel('目标人数',{exact:true}).fill('48');
    await pickOption(page, '每桌席数', '12席');
    const cards=page.getByLabel('三档布局方案',{exact:true}).locator('.layout-plan-card');
    await expect(cards).toHaveCount(3);
    for (const density of ['紧凑','均衡','宽松'])
      await expect(page.getByRole('button',{name:`生成${density}预览`,exact:true})).toBeVisible();
    await page.getByRole('button',{name:'关闭方案选择',exact:true}).click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await expect(page.getByRole('button',{name:'标准会议布局',exact:true})).toBeEnabled();
  }
});
