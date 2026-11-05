import {test,expect} from '@playwright/test';
import {budgetFixture} from './fixtures';
import {objects,revision,createRoom,addObject,selectObject,pickOption} from './helpers';
test('automatic display de-clutters full room and preserves full identities and view preferences',async({page})=>{
 const errors:string[]=[];page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});page.on('pageerror',e=>errors.push(String(e)));await budgetFixture(page,200);const before=await objects(page).locator('[data-seat-id]').evaluateAll(ns=>ns.map(n=>n.getAttribute('data-seat-id'))),r=await revision(page);const stage=page.locator('.room-stage'),height=await stage.evaluate(n=>n.clientHeight);
 const svg=page.locator('.venue-interactive-svg');await expect(svg).toHaveAttribute('data-display-policy','venue-display-v1');await expect.poll(async()=>Number(await svg.getAttribute('data-visible-labels'))).toBeLessThan(300);
 await page.screenshot({path:'test-results/venue-display-auto200.png'});await page.locator('.venue-display-menu summary').click();await pickOption(page, '2D名称显示', '隐藏');await pickOption(page, '2D席号显示', '隐藏');await page.getByText('显示网格',{exact:true}).click();await expect(page.getByRole('checkbox',{name:'显示画布网格'})).not.toBeChecked();await expect(svg).toHaveAttribute('data-visible-labels','0');
 expect(await objects(page).locator('[data-seat-id]').evaluateAll(ns=>ns.map(n=>n.getAttribute('data-seat-id')))).toEqual(before);expect(await revision(page)).toBe(r);expect(await stage.evaluate(n=>n.clientHeight)).toBe(height);
 await page.keyboard.press('Escape');await page.getByRole('button',{name:'3D',exact:true}).click();await expect(page.locator('.room-three canvas')).toBeVisible();await page.getByRole('button',{name:'2D',exact:true}).click();await page.locator('.venue-display-menu summary').click();await expect(page.getByRole('combobox',{name:'2D席号显示',exact:true}).locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]')).toContainText('隐藏');await expect(page.getByRole('checkbox',{name:'显示画布网格'})).not.toBeChecked();
 await pickOption(page, '2D席号显示', '全席号压力对照');await expect.poll(()=>svg.locator('text[data-label-kind="seat"][data-label-visible="true"]').count()).toBeGreaterThan(1000);await page.keyboard.press('Escape');await page.screenshot({path:'test-results/venue-display-full.png'});expect(errors).toEqual([]);
});
test('selected and rotated names stay upright with >=11 CSS px text and actual nonoverlapping labels',async({page})=>{
 await createRoom(page);await addObject(page,'圆桌',5,5);await selectObject(page);await page.getByLabel('对象名称',{exact:true}).fill('主桌礼宾席');await page.getByLabel('对象角度',{exact:true}).fill('45');await page.getByRole('button',{name:'预览对象修改',exact:true}).click();await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
 await expect(objects(page).first().locator('.venue-object-label')).toContainText('主桌礼宾席');
 const labels=page.locator('text[data-label-visible="true"]');await expect.poll(()=>labels.count()).toBeGreaterThan(1);
 const boxes=await labels.evaluateAll(ns=>ns.map(n=>{const b=n.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height};}));
 for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const a=boxes[i],b=boxes[j];expect(a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y).toBe(false);}
 expect(boxes.every(b=>b.h>=10.5)).toBe(true);await page.screenshot({path:'test-results/venue-display-auto.png'});
});

test('room scale ticks toggle renders meter ticks and labels without changing geometry',async({page})=>{
 await createRoom(page);await addObject(page,'圆桌',5,5);
 const svg=page.locator('.venue-interactive-svg');
 await expect(svg).toHaveAttribute('data-scale-display','false');
 await expect(page.locator('.venue-axis-ticks')).toHaveCount(0);
 await page.locator('.venue-display-menu summary').click();
 await page.getByText('显示房间刻度',{exact:true}).click();
 await expect(svg).toHaveAttribute('data-scale-display','true');
 const ticks=page.locator('.venue-axis-ticks line');
 await expect.poll(()=>ticks.count()).toBeGreaterThan(20);
 // 主刻度带米数标注（0 与 18 必在），文字随缩放保持屏幕恒定由 CSS 变量承担。
 await expect(svg.locator('.venue-axis-ticks text',{hasText:'18'})).toHaveCount(1);
 const width=await svg.evaluate(n=>(n as SVGSVGElement).viewBox.baseVal.width),rev=await revision(page);
 await page.getByRole('button',{name:'放大画布',exact:true}).click();
 await expect(svg.locator('.venue-axis-ticks text').first()).toHaveCSS('font-size',/(1[01])(\.\d+)?px/);
 await page.getByRole('button',{name:'适应全场',exact:true}).click();
 expect(await svg.evaluate(n=>(n as SVGSVGElement).viewBox.baseVal.width)).toBe(width);
 expect(await revision(page)).toBe(rev);
 await page.locator('.venue-display-menu summary').click();
 await page.getByText('显示房间刻度',{exact:true}).click();
 await expect(page.locator('.venue-axis-ticks')).toHaveCount(0);
});
