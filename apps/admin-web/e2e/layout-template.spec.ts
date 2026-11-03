import { expect, test } from '@playwright/test';
import { confirmObject, createRoom, objects, revision, selectObject, undo, addObject } from './helpers';

test('standard meeting layout compares proposals, cancels, commits and undoes as one operation', async ({page}) => {
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',message=>{ if(message.type()==='error') errors.push(message.text()); });
  await createRoom(page,30,24);
  const entry=page.getByRole('button',{name:'标准会议布局',exact:true});
  await expect(entry).toBeEnabled();
  const canvas=await page.locator('.room-stage').boundingBox(), beforeRevision=await revision(page);
  await entry.click();
  await page.getByLabel('会议形式',{exact:true}).selectOption({label:'剧院式'});
  await page.getByLabel('目标人数',{exact:true}).fill('48');
  await expect(page.getByLabel('三档布局方案',{exact:true}).locator('.layout-plan-card')).toHaveCount(3);
  await expect(page.locator('.layout-plan-card[data-density="BALANCED"]')).toContainText('满足 48 人');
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
  await expect(entry).toHaveAttribute('title','标准会议布局仅支持复用舞台、大屏、讲台；既有桌椅请先手动处理');
  expect(errors).toEqual([]);
});

test('standard layout keeps equipment semantics separate from business seats', async ({page}) => {
  await createRoom(page,18,12.5);
  await page.getByRole('button',{name:'标准会议布局',exact:true}).click();
  await page.getByLabel('会议形式',{exact:true}).selectOption({label:'董事会长桌'});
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

test('standard layout reads an existing column and generates an avoiding candidate', async ({page}) => {
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',message=>{ if(message.type()==='error') errors.push(message.text()); });
  await createRoom(page,24,16);
  await page.getByRole('button',{name:'空间要素',exact:true}).click();
  await page.getByLabel('空间要素类型',{exact:true}).selectOption('COLUMN');
  await page.getByLabel('空间要素名称',{exact:true}).fill('现有结构柱');
  for(const [name,value] of [['要素中心X','12'],['要素中心Z','8'],['要素宽X','1'],['要素深Z','1']] as const)
    await page.getByLabel(name,{exact:true}).fill(value);
  await page.getByRole('button',{name:'预览新增要素',exact:true}).click();
  await page.getByRole('button',{name:'确认空间要素操作',exact:true}).click();

  const entry=page.getByRole('button',{name:'标准会议布局',exact:true});
  await expect(entry).toBeEnabled();
  const canvas=await page.locator('.room-stage').boundingBox();
  await entry.click();
  await page.getByLabel('会议形式',{exact:true}).selectOption({label:'课桌式'});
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
  await page.getByLabel('空间要素类型',{exact:true}).selectOption('CHANNEL');
  await page.getByLabel('空间要素名称',{exact:true}).fill('前区主通道');
  for(const [name,value] of [['要素中心X','15'],['要素中心Z','2'],['要素宽X','10'],['要素深Z','1'],['通道最小净宽','.8'],['通道阈值来源','场务合成测试阈值']] as const)
    await page.getByLabel(name,{exact:true}).fill(value);
  await page.getByRole('button',{name:'预览新增要素',exact:true}).click();
  await page.getByRole('button',{name:'确认空间要素操作',exact:true}).click();

  await page.getByRole('button',{name:'标准会议布局',exact:true}).click();
  await page.getByLabel('会议形式',{exact:true}).selectOption({label:'董事会长桌'});
  await page.getByLabel('目标人数',{exact:true}).fill('7');
  const card=page.locator('.layout-plan-card[data-density="BALANCED"]');
  await expect(card).toContainText('SP01—04失败，禁止生成');
  await expect(card).toContainText('SP03 主通道冲突');
  await expect(card.getByRole('button',{name:'生成均衡预览',exact:true})).toBeDisabled();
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

  await page.getByRole('button',{name:'标准会议布局',exact:true}).click();
  await page.getByLabel('会议形式',{exact:true}).selectOption({label:'董事会长桌'});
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
  expect(await objects(page).first().boundingBox()).toEqual(screenBox);
  expect(errors).toEqual([]);
});

test('standard layout proposals stay reachable across desktop and compact viewports', async ({page}) => {
  for (const [width,height] of [[1280,720],[1366,768],[1440,900],[1920,1080],[1024,640]]) {
    await page.setViewportSize({width,height});
    await createRoom(page,30,24);
    await page.getByRole('button',{name:'标准会议布局',exact:true}).click();
    await page.getByLabel('会议形式',{exact:true}).selectOption({label:'剧院式'});
    await page.getByLabel('目标人数',{exact:true}).fill('48');
    const cards=page.getByLabel('三档布局方案',{exact:true}).locator('.layout-plan-card');
    await expect(cards).toHaveCount(3);
    for (const density of ['紧凑','均衡','宽松'])
      await expect(page.getByRole('button',{name:`生成${density}预览`,exact:true})).toBeVisible();
    await page.getByRole('button',{name:'关闭方案选择',exact:true}).click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await expect(page.getByRole('button',{name:'标准会议布局',exact:true})).toBeEnabled();
  }
});
