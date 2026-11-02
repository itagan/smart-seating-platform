import {test,expect} from '@playwright/test';
import {createRoom,addObject,array,objects,surface,revision,undo,library} from './helpers';
test('batch controls stay fixed while input changes and structured errors navigate without discarding input',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(String(e)));
 await createRoom(page);await addObject(page);await addObject(page,'讲台',15,5);await library(page);await page.getByRole('button',{name:'场景对象',exact:true}).click();await page.locator('.selection-list input[type=checkbox]').first().check();
 const preview=page.getByRole('button',{name:'预览整体移动',exact:true});await preview.scrollIntoViewIfNeeded();
 const box=await surface(page).boundingBox(),position=await preview.boundingBox(),before=await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform'))),r=await revision(page);
 await page.getByLabel('批量X位移',{exact:true}).fill('10');expect(await preview.boundingBox()).toEqual(position);await preview.click();
 await expect(page.locator('.editor-error')).toContainText('讲台');await page.getByRole('button',{name:'修改相关字段',exact:true}).click();await expect(page.getByLabel('批量X位移',{exact:true})).toBeFocused();await expect(page.getByLabel('批量X位移',{exact:true})).toHaveValue('10');
 await page.getByRole('button',{name:'定位问题物品（1）',exact:true}).click();await expect(page.locator('.selection-shortcuts')).toContainText('已选 2 个物品');await expect(page.getByLabel('批量X位移',{exact:true})).toHaveValue('10');
 expect(await revision(page)).toBe(r);expect(await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform')))).toEqual(before);expect(await surface(page).boundingBox()).toEqual(box);
 await page.screenshot({path:'test-results/venue-next-r3-error.png'});
 await page.getByLabel('批量X位移',{exact:true}).fill('.5');await preview.click();await page.getByText('受影响物品与身份',{exact:true}).click();await expect(page.locator('.candidate-details').first()).toContainText('讲台');await page.screenshot({path:'test-results/venue-next-r3-review.png'});await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
 await preview.click();await page.getByRole('button',{name:'确认对象操作',exact:true}).click();expect(await revision(page)).toBe(r+1);await undo(page);expect(await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('transform')))).toEqual(before);expect(errors).toEqual([]);
});
test('array explains coordinate directions, rejects overflow, and corrects the relevant spacing field',async({page})=>{
 await createRoom(page);await addObject(page,'讲台',5,5);await page.getByText('批量布场与编辑 · 已选 1',{exact:true}).click();await expect(page.locator('.batch-tools')).toContainText('行 · 沿 +Z');await expect(page.locator('.batch-tools')).toContainText('不代表占地净间距');
 await page.getByLabel('阵列X间距',{exact:true}).fill('12');await page.getByRole('button',{name:'预览生成阵列',exact:true}).click();await expect(page.locator('.editor-error')).toContainText('超出范围');await page.getByRole('button',{name:'修改相关字段',exact:true}).click();await expect(page.getByLabel('阵列X间距',{exact:true})).toBeFocused();await expect(objects(page)).toHaveCount(1);
 await array(page,2,3,3,3);await expect(objects(page)).toHaveCount(6);await expect(page.locator('.inventory-bar')).toContainText('0 业务席位');
});
