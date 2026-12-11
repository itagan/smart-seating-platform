import {test,expect} from '@playwright/test';
import {budgetFixture} from './fixtures';
import { pickOption,createRoom,addObject,selectObject,confirmObject,objects} from './helpers';
test('adaptive/full/low label modes preserve all seats and canvas dimensions',async({page})=>{
 await budgetFixture(page,200);await selectObject(page,0);await page.getByRole('button',{name:'3D',exact:true}).click();
 const canvas=page.locator('.room-three canvas');await expect(canvas).toHaveAttribute('data-label-mode','adaptive');
 expect(Number(await canvas.getAttribute('data-label-count'))).toBeLessThanOrEqual(512);const box=(await canvas.boundingBox())!;
 await page.locator('.three-view-details summary').click();await pickOption(page, '3D标签显示', '全席号压力对照');
 await expect(canvas).toHaveAttribute('data-label-count','1724');expect((await canvas.boundingBox())!.height).toBe(box.height);
 await page.locator('.three-view-details summary').click();await page.getByRole('button',{name:'切换低配',exact:true}).click();
 // 该样例的标准材质会初始化 Three.js 共享的 DFG 查找纹理；单独核对席号资源与渲染器总量。
 await expect(canvas).toHaveAttribute('data-label-count','0');
 await expect(canvas).toHaveAttribute('data-atlas-codes','0');
 await expect(canvas).toHaveAttribute('data-atlas-bytes','0');
 await expect(canvas).toHaveAttribute('data-textures','1');
 await expect(page.locator('.inventory-bar')).toContainText('1724');expect((await canvas.boundingBox())!.height).toBe(box.height);
 await page.getByRole('button',{name:'2D',exact:true}).click();await expect(objects(page)).toHaveCount(200);await expect(page.locator('[data-seat-id]')).toHaveCount(1724);
});
test('maximum round-table configuration renders distinct Chinese codes without changing retained seats',async({page})=>{
 await createRoom(page);await addObject(page,'圆桌',5,5);const original=await page.locator('[data-seat-id]').evaluateAll(ns=>ns.map(n=>n.getAttribute('data-seat-id')));
 await page.getByLabel('桌型长度或直径',{exact:true}).fill('4');await page.getByLabel('圆桌或A边席数',{exact:true}).fill('24');await page.getByLabel('席号前缀',{exact:true}).fill('超大会场礼宾中文');await page.getByLabel('起始编号',{exact:true}).fill('100');
 await page.getByRole('button',{name:'预览桌型与席位配置',exact:true}).click();await confirmObject(page);
 const current=await page.locator('[data-seat-id]').evaluateAll(ns=>ns.map(n=>n.getAttribute('data-seat-id')));expect(current).toHaveLength(24);expect(current).toEqual(expect.arrayContaining(original));await expect(objects(page).first().locator('ellipse')).toHaveAttribute('rx','2');await expect(objects(page).first().locator('text:not(.venue-object-label)').first()).toHaveText('超大会场礼宾中文100');
 await page.getByRole('button',{name:'3D',exact:true}).click();const canvas=page.locator('.room-three canvas');await expect.poll(async()=>Number(await canvas.getAttribute('data-label-count'))).toBeGreaterThan(0);await page.locator('.three-view-details summary').click();await pickOption(page, '3D标签显示', '全席号压力对照');await page.locator('.three-view-details summary').click();await expect(canvas).toHaveAttribute('data-label-count','24');await expect(canvas).toHaveAttribute('data-atlas-codes','24');
 await page.getByRole('button',{name:'所选对象',exact:true}).click();await page.screenshot({path:'test-results/venue-chinese-labels.png'});
 await page.getByRole('button',{name:'2D',exact:true}).click();await expect(page.locator('[data-seat-id]')).toHaveCount(24);await expect(page.locator('.revision-state')).toContainText('修订 3');
});
