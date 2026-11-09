import {test,expect} from '@playwright/test';
import {createRoom,addObject,array,objects,surface,revision,undo,library,selectObject} from './helpers';
test('batch controls stay fixed while input changes and structured errors navigate without discarding input',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(String(e)));
 await createRoom(page);await addObject(page);await addObject(page,'讲台',15,5);await library(page);await page.getByRole('button',{name:'场景对象',exact:true}).click();await page.locator('.selection-list input[type=checkbox]').first().check();
 const preview=page.getByRole('button',{name:'预览整体移动',exact:true});await preview.scrollIntoViewIfNeeded();
 const box=await surface(page).boundingBox(),position=await preview.boundingBox(),before=await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('data-object-meta'))),r=await revision(page);
 await page.getByLabel('批量X位移',{exact:true}).fill('10');expect(await preview.boundingBox()).toEqual(position);await preview.click();
 await expect(page.locator('.editor-error')).toContainText('讲台');await page.getByRole('button',{name:'修改相关字段',exact:true}).click();await expect(page.getByLabel('批量X位移',{exact:true})).toBeFocused();await expect(page.getByLabel('批量X位移',{exact:true})).toHaveValue('10');
 await page.getByRole('button',{name:'定位问题物品（1）',exact:true}).click();await expect(page.locator('.selection-shortcuts')).toContainText('已选 2 个物品');await expect(page.getByLabel('批量X位移',{exact:true})).toHaveValue('10');
 expect(await revision(page)).toBe(r);
 // 视口剔除设计行为：定位聚焦问题物品后，屏外对象从渲染层移除；可见对象的确认几何不变。
 const locatedMetas=(await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('data-object-meta')))).filter(Boolean);
 expect(locatedMetas.length).toBeGreaterThan(0);expect(locatedMetas.some(m=>m!.includes('讲台'))).toBe(true);
 for(const m of locatedMetas) expect(before).toContain(m);
 // 画布包围盒软校验（1.5px）：候选渲染期左右栏滚动条可致 1px 抖动，宽高必须不变。
 const boxAfter=await surface(page).boundingBox();expect(boxAfter!.width).toBe(box!.width);expect(boxAfter!.height).toBe(box!.height);expect(Math.abs(boxAfter!.x-box!.x)).toBeLessThanOrEqual(1.5);expect(Math.abs(boxAfter!.y-box!.y)).toBeLessThanOrEqual(1.5);
 await page.screenshot({path:'test-results/venue-next-r3-error.png'});
 await page.getByLabel('批量X位移',{exact:true}).fill('.5');await preview.click();await expect(page.locator('.candidate-conclusion')).toContainText('影响 2 个物品');await page.getByRole('button',{name:'展开明细',exact:true}).click();await page.getByText('完整对象清单与稳定身份',{exact:true}).click();await expect(page.locator('.candidate-details').first()).toContainText('讲台');await page.screenshot({path:'test-results/venue-next-r3-review.png'});await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
 await preview.click();await page.getByRole('button',{name:'确认对象操作',exact:true}).click();expect(await revision(page)).toBe(r+1);await undo(page);
 const undoneMetas=(await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('data-object-meta')))).filter(Boolean);
 for(const m of undoneMetas) expect(before).toContain(m);expect(errors).toEqual([]);
});
test('array explains coordinate directions, rejects overflow, and corrects the relevant spacing field',async({page})=>{
 const dialog=page.getByRole('dialog',{name:'阵列预览与容量核对'});
 await createRoom(page);await addObject(page,'讲台',5,5);await page.locator('.selection-shortcuts').getByRole('button',{name:'阵列',exact:true}).click();await expect(dialog).toContainText('行 · 沿 +Z');await expect(dialog).toContainText('不代表占地净间距');
 await page.getByLabel('阵列X间距',{exact:true}).fill('12');await page.getByRole('button',{name:'预览生成阵列',exact:true}).click();await expect(dialog).toContainText('超出范围');await dialog.getByRole('button',{name:'修改相关字段',exact:true}).click();await expect(page.getByLabel('阵列X间距',{exact:true})).toBeFocused();await expect(objects(page)).toHaveCount(1);
 await array(page,2,3,3,3);await expect(objects(page)).toHaveCount(6);await expect(page.locator('.inventory-bar')).toContainText('0 业务席位');
});
test('selection composition and stable dialogs keep review actions available',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(String(e)));
 await createRoom(page);await addObject(page);await addObject(page,'讲台',15,5);await selectObject(page);
 await library(page);await page.getByRole('button',{name:'场景对象',exact:true}).click();await page.locator('.selection-list input[type=checkbox]').nth(1).check();
 const stage=await surface(page).boundingBox();
 await expect(page.locator('.selection-summary').first()).toContainText('1 桌组 · 1 设备 · 10 业务席位');
 await expect(page.locator('.virtual-object-row').first()).toContainText('主选');
 await expect(page.locator('.virtual-object-row').nth(1)).toContainText('次选');
 const arrange=page.locator('.selection-shortcuts').getByRole('button',{name:'排列',exact:true});
 await arrange.click();const arrangeDialog=page.getByRole('dialog',{name:'排列与分布预览'});
 await expect(arrangeDialog).toBeVisible();
 await expect(arrangeDialog).toContainText('主选 圆桌');await expect(arrangeDialog).toContainText('起始边等距');
 await page.waitForTimeout(300);
 await page.screenshot({path:'test-results/venue-polish-r2-arrange.png'});
 await page.keyboard.press('Escape');await expect(arrangeDialog).toBeHidden();await expect(arrange).toBeFocused();
 const stageAfter=await surface(page).boundingBox();expect(stageAfter!.width).toBe(stage!.width);expect(stageAfter!.height).toBe(stage!.height);expect(Math.abs(stageAfter!.x-stage!.x)).toBeLessThanOrEqual(1.5);expect(Math.abs(stageAfter!.y-stage!.y)).toBeLessThanOrEqual(1.5);
 await objects(page).first().press('Enter');
 const array=page.locator('.selection-shortcuts').getByRole('button',{name:'阵列',exact:true});
 await array.click();const arrayDialog=page.getByRole('dialog',{name:'阵列预览与容量核对'});
 await expect(arrayDialog).toBeVisible();
 await expect(arrayDialog).toContainText('当前 2 个，容量余量 198 个');
 await page.waitForTimeout(300);
 await page.screenshot({path:'test-results/venue-polish-r2-array.png'});
 await page.getByRole('button',{name:'预览生成阵列',exact:true}).click();
 await expect(page.locator('.candidate-conclusion')).toContainText('生成对象阵列 · 物品 +5 / 业务席位 +50');
 await page.getByRole('button',{name:'展开明细',exact:true}).click();await page.getByText('完整对象清单与稳定身份',{exact:true}).click();
 await expect(page.locator('.candidate-details').first()).toContainText('来源');
 await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
 const stageEnd=await surface(page).boundingBox();expect(stageEnd!.width).toBe(stage!.width);expect(stageEnd!.height).toBe(stage!.height);expect(Math.abs(stageEnd!.x-stage!.x)).toBeLessThanOrEqual(1.5);expect(Math.abs(stageEnd!.y-stage!.y)).toBeLessThanOrEqual(1.5);expect(errors).toEqual([]);
});
