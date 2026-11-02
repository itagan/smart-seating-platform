import {test,expect} from '@playwright/test';
import {createRoom,addObject,selectObject,surface,objects,revision,undo} from './helpers';
test('keyboard hold freezes step, commits once on release and undoes once',async({page})=>{
 await createRoom(page);await addObject(page);await selectObject(page);await surface(page).focus();const canvas=await surface(page).boundingBox(),r=await revision(page),before=await objects(page).first().getAttribute('transform');
 await page.keyboard.down('ArrowRight');await page.keyboard.down('ArrowRight');await page.keyboard.down('Shift');await page.keyboard.down('ArrowRight');await page.keyboard.up('Shift');await expect(page.locator('.venue-pointer-hint')).toHaveCount(0);await page.screenshot({path:'test-results/venue-next-r1-keyboard-hold.png'});expect(await revision(page)).toBe(r);expect(await surface(page).boundingBox()).toEqual(canvas);await page.keyboard.up('ArrowRight');
 await expect.poll(()=>revision(page)).toBe(r+1);await expect(page.getByLabel('对象 X',{exact:true})).toHaveValue('5.3');await undo(page);await expect(objects(page).first()).toHaveAttribute('transform',before!);
 await surface(page).focus();await page.keyboard.down('Shift');await page.keyboard.press('ArrowDown');await page.keyboard.up('Shift');await expect(page.getByLabel('对象 Z',{exact:true})).toHaveValue('6');
});
for(const interruption of ['escape','blur','focus','resize','view','hidden'] as const)test(`keyboard interruption ${interruption} cancels without history`,async({page})=>{
 await createRoom(page);await addObject(page);await selectObject(page);await surface(page).focus();const r=await revision(page),before=await objects(page).first().getAttribute('transform');await page.keyboard.down('ArrowRight');await expect(objects(page).first()).not.toHaveAttribute('transform',before!);
 if(interruption==='escape')await page.keyboard.press('Escape');
 if(interruption==='blur')await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
 if(interruption==='focus')await page.getByRole('button',{name:'3D',exact:true}).focus();
 if(interruption==='resize')await page.setViewportSize({width:1366,height:768});
 if(interruption==='view'){await page.getByRole('button',{name:'3D',exact:true}).click();await page.getByRole('button',{name:'2D',exact:true}).click();}
 if(interruption==='hidden')await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
 await page.keyboard.up('ArrowRight');expect(await revision(page)).toBe(r);await expect(objects(page).first()).toHaveAttribute('transform',before!);await undo(page);await expect(objects(page)).toHaveCount(0);
});
test('keyboard never moves from an input, while dirty, or when final position is out of bounds',async({page})=>{
 await createRoom(page);await addObject(page);await selectObject(page);const r=await revision(page);await page.getByLabel('对象名称',{exact:true}).press('ArrowRight');expect(await revision(page)).toBe(r);
 await page.getByLabel('对象名称',{exact:true}).fill('dirty');await surface(page).focus();await page.keyboard.press('ArrowRight');expect(await revision(page)).toBe(r);await expect(page.getByLabel('对象名称',{exact:true})).toHaveValue('dirty');await page.getByRole('button',{name:'还原已确认属性',exact:true}).click();await surface(page).focus();await page.keyboard.down('Shift');await page.keyboard.down('ArrowLeft');for(let i=0;i<6;i++)await page.keyboard.down('ArrowLeft');await page.keyboard.up('ArrowLeft');await page.keyboard.up('Shift');expect(await revision(page)).toBe(r);await expect(page.locator('.editor-error')).toContainText('超出范围');
});
test('mixed keyboard movement stays atomic, and readonly never starts it',async({page})=>{
 await createRoom(page);await addObject(page);await addObject(page,'讲台',12,5);await page.getByRole('button',{name:'场景对象',exact:true}).click();await page.locator('.selection-list input[type=checkbox]').first().check();
 const before=await objects(page).evaluateAll(ns=>ns.map(n=>n.getAttribute('transform'))),r=await revision(page);await surface(page).focus();await page.keyboard.press('ArrowRight');expect(await revision(page)).toBe(r+1);await undo(page);expect(await objects(page).evaluateAll(ns=>ns.map(n=>n.getAttribute('transform')))).toEqual(before);
 await page.getByRole('button',{name:'演示控制',exact:true}).click();await page.locator('.demo-bar').getByRole('combobox').first().selectOption({label:'审核人员'});await surface(page).focus();const rev=await revision(page);await page.keyboard.press('ArrowRight');expect(await revision(page)).toBe(rev);expect(await objects(page).evaluateAll(ns=>ns.map(n=>n.getAttribute('transform')))).toEqual(before);
});
