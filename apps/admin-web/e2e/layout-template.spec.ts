import { expect, test } from '@playwright/test';
import { createRoom, objects, revision, undo, addObject } from './helpers';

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

  await addObject(page,'讲台',15,4);
  await expect(entry).toBeDisabled();
  await expect(entry).toHaveAttribute('title','标准会议布局仅支持无物品空场');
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
