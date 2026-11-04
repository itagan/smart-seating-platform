import { test, expect, type Page } from '@playwright/test';
import { createRoom, addObject, array, library, objects, surface, revision, undo } from './helpers';
async function mixed(page:Page) {
  await createRoom(page); await addObject(page); await array(page,2,2,4,3);
  await addObject(page,'讲台',15,2); await library(page);
  await page.getByRole('button',{name:'场景对象',exact:true}).click();
  await page.locator('.selection-list input[type=checkbox]').first().check();
  await expect(page.locator('.selection-shortcuts')).toContainText('已选 2 个物品');
}
async function moveInput(page:Page,value:string) {
  await page.locator('.selection-shortcuts').getByRole('button',{name:'整体移动',exact:true}).click();
  await expect(page.getByLabel('批量X位移',{exact:true})).toBeFocused();
  await page.getByLabel('批量X位移',{exact:true}).fill(value);
}
test('mixed quick movement cancels, confirms and undoes atomically',async({page})=>{
  await mixed(page); const before=await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform'))),rev=await revision(page);
  await expect(page.getByLabel('圆桌或A边席数',{exact:true})).toHaveCount(0);
  await moveInput(page,'0.5');
  await page.getByRole('button',{name:'预览整体移动',exact:true}).click();
  expect(await revision(page)).toBe(rev);
  await expect(page.locator('.candidate-conclusion')).toContainText('影响 2 个物品；整批失败无部分提交。');
  await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
  expect(await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform')))).toEqual(before);
  await moveInput(page,'0.5');await page.getByRole('button',{name:'预览整体移动',exact:true}).click();
  await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
  await expect.poll(()=>revision(page)).toBe(rev+1);await undo(page);
  expect(await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform')))).toEqual(before);
  await expect(page.locator('.inventory-bar')).toContainText('40 业务席位');
});
test('batch input stays dirty across a revision change and prevents quick arrangement',async({page})=>{
  await mixed(page);await moveInput(page,'3');
  await page.getByRole('button',{name:'场景说明',exact:true}).click();
  await page.getByText('异常状态演示（本地）',{exact:true}).click();
  // This existing demo changes revision only when a candidate exists; use public demo control instead.
  await page.getByRole('button',{name:'关闭场景说明',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  const priorRevision=await revision(page);
  await page.getByRole('button',{name:'演示控制',exact:true}).click();
  await page.locator('.demo-bar').getByRole('button',{name:'模拟修订变化',exact:true}).click();
  await expect.poll(()=>revision(page)).toBe(priorRevision+1);
  await page.getByRole('button',{name:'演示控制',exact:true}).click();
  await expect(page.getByLabel('批量X位移',{exact:true})).toHaveValue('3');
  await page.locator('.selection-shortcuts').getByRole('button',{name:'排列',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'排列与分布预览'}).getByRole('button',{name:'左对齐',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'取消排列',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'排列与分布预览'})).toBeHidden();
  const before=await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform'))),rev=await revision(page);
  await page.getByRole('button',{name:'预览整体移动',exact:true}).click();
  await expect(page.locator('.editor-error')).toContainText(/超出范围.*讲台/);
  expect(await revision(page)).toBe(rev);
  expect(await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform')))).toEqual(before);
});
test('quick alignment is a shared preview, and an old candidate requires explicit repreview',async({page})=>{
  await mixed(page);
  await page.locator('.selection-shortcuts').getByRole('button',{name:'排列',exact:true}).click();
  await page.getByRole('dialog',{name:'排列与分布预览'}).getByRole('button',{name:'左对齐',exact:true}).click();
  await expect(page.getByRole('button',{name:'取消对象预览',exact:true})).toBeFocused();
  await page.getByRole('button',{name:'场景说明',exact:true}).click();
  await page.getByText('异常状态演示（本地）',{exact:true}).click();
  await page.getByRole('button',{name:'模拟房间旧修订',exact:true}).click();
  await page.getByRole('button',{name:'关闭场景说明',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await expect(page.getByRole('button',{name:'确认对象操作',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'按当前对象修订重新预览',exact:true}).click();
  await expect(page.getByRole('button',{name:'确认对象操作',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
});
test('equipment array states total, source and zero seat increment without a seat editor',async({page})=>{
  await createRoom(page);await addObject(page,'讲台');
  await page.locator('.selection-shortcuts').getByRole('button',{name:'阵列',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'阵列预览与容量核对'})).toBeVisible();
  await page.getByLabel('阵列行数',{exact:true}).fill('0');
  await expect(page.getByRole('button',{name:'预览生成阵列',exact:true})).toBeDisabled();
  await page.getByLabel('阵列行数',{exact:true}).fill('2');
  await expect(page.locator('.array-summary')).toContainText('共 6 个（含来源1个），新增 5 个；预计新增 0 业务席位');
  await page.getByRole('button',{name:'预览生成阵列',exact:true}).click();
  await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
  await expect(objects(page)).toHaveCount(6);
  await expect(page.locator('.inventory-bar')).toContainText('0 业务席位');
  await expect(page.getByLabel('圆桌或A边席数',{exact:true})).toHaveCount(0);
});

test('read-only disables quick mutations but never traps an existing candidate',async({page})=>{
  await mixed(page);const before=await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform')));
  await moveInput(page,'0.5');await page.getByRole('button',{name:'预览整体移动',exact:true}).click();
  await page.getByRole('button',{name:'演示控制',exact:true}).click();
  await page.locator('.demo-bar').getByRole('combobox').first().selectOption({label:'审核人员'});
  await expect(page.getByRole('button',{name:'确认对象操作',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
  expect(await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform')))).toEqual(before);
  await expect(page.locator('.selection-shortcuts').getByRole('button',{name:'整体移动',exact:true})).toBeDisabled();
});

test('multi rotate previews and commits one batch candidate and undoes as one operation',async({page})=>{
  await mixed(page); const rev=await revision(page);
  const before=await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform')));
  await page.locator('.selection-shortcuts').getByRole('button',{name:'旋转 +15°',exact:true}).click();
  await expect(page.locator('.candidate-conclusion')).toContainText('影响 2 个物品');
  await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
  await expect.poll(()=>revision(page)).toBe(rev+1);
  expect(await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform')))).not.toEqual(before);
  await undo(page);
  expect(await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform')))).toEqual(before);
});
test('batch delete previews aggregate impact and removes all selected in one undoable revision',async({page})=>{
  await createRoom(page);
  for (const [x,z] of [[5,5],[9,5],[13,5]] as const) await addObject(page,'圆桌',x,z);
  await library(page);
  await page.getByRole('button',{name:'场景对象',exact:true}).click();
  for (let i=0;i<2;i++) await page.locator('.selection-list input[type=checkbox]').nth(i).check();
  await expect(page.locator('.selection-shortcuts')).toContainText('已选 3 个物品');
  const rev=await revision(page);
  await page.locator('.selection-shortcuts').getByRole('button',{name:'批量删除预览',exact:true}).click();
  await expect(page.locator('.candidate-conclusion')).toContainText('批量删除对象');
  await expect(page.locator('[aria-label="对象操作预览"]')).toContainText('合计移除');
  await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
  await expect(objects(page)).toHaveCount(0);
  await expect.poll(()=>revision(page)).toBe(rev+1);
  await undo(page);
  await expect(objects(page)).toHaveCount(3);
});
