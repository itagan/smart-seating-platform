import {test,expect} from '@playwright/test';
import {createRoom,addObject,objects,world,revision,undo,selectObject,drag} from './helpers';
test('thin rotated screen can be picked and moved by its expanded contour without extra click commits',async({page})=>{
 await createRoom(page,100,80);await addObject(page,'大屏',50,30);await page.getByLabel('对象角度',{exact:true}).fill('45');await page.getByRole('button',{name:'预览对象修改',exact:true}).click();await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
 const id=await objects(page).first().getAttribute('data-entity-id'),r=await revision(page),a=await world(page,50+Math.SQRT1_2*.45,30+Math.SQRT1_2*.45);await page.mouse.click(a.x,a.y);await expect(objects(page).first()).toHaveClass(/venue-object-selected/);expect(await revision(page)).toBe(r);
 await drag(page,[50+Math.SQRT1_2*.45,30+Math.SQRT1_2*.45],[51+Math.SQRT1_2*.45,30+Math.SQRT1_2*.45]);expect(await revision(page)).toBe(r+1);await undo(page);expect(await revision(page)).toBe(r+2);await expect(objects(page).first()).toHaveAttribute('data-entity-id',id!);
 await expect(page.getByRole('button',{name:'预览对象修改',exact:true})).toBeEnabled();await page.screenshot({path:'test-results/venue-experience-thin-hit.png'});
});
test('U-shaped void stays empty while actual bars remain selectable',async({page})=>{
 await createRoom(page,100,80);await addObject(page,'U 型',10,10);const r=await revision(page),center=await world(page,10,10);await page.mouse.click(center.x,center.y);await expect(page.locator('.venue-object-selected')).toHaveCount(0);expect(await revision(page)).toBe(r);
 const bar=await world(page,8.8,10);await page.mouse.click(bar.x,bar.y);await expect(page.locator('.venue-object-selected')).toHaveCount(1);expect(await revision(page)).toBe(r);
});
test('empty angle is an explicit local error, never coerced into zero or submitted on blur',async({page})=>{
 await createRoom(page);await addObject(page);await selectObject(page);const r=await revision(page);await page.getByLabel('对象角度',{exact:true}).fill('');await page.getByLabel('对象 X',{exact:true}).focus();expect(await revision(page)).toBe(r);
 await page.getByRole('button',{name:'预览对象修改',exact:true}).click();await expect(page.locator('.objects-panel > p[role="alert"]')).toContainText('朝向：请输入有限数值');await expect(page.getByLabel('对象角度',{exact:true})).toBeFocused();await page.screenshot({path:'test-results/venue-experience-input-error.png'});await expect(page.getByRole('button',{name:'确认对象操作',exact:true})).toHaveCount(0);expect(await revision(page)).toBe(r);
 await page.getByRole('button',{name:'还原已确认属性',exact:true}).click();await page.locator('.quick-more summary').click();await page.screenshot({path:'test-results/venue-experience-more.png'});await page.keyboard.press('Escape');await expect(page.locator('.quick-more summary')).toBeFocused();await expect(page.getByRole('button',{name:'删除预览',exact:true})).toHaveCount(0);
});
