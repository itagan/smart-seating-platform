import {test,expect} from '@playwright/test';
import {createRoom,addObject,library,selectObject,objects} from './helpers';
test('3D selection and pose previews reuse GPU batches and cancel without business revision',async({page})=>{
 await createRoom(page);await addObject(page,'圆桌',5,5);await addObject(page,'长桌',12,5);
 const first=await objects(page).first().getAttribute('data-entity-id');await selectObject(page,0);
 await page.getByRole('button',{name:'3D',exact:true}).click();
 const canvas=page.locator('.room-three canvas');await expect(canvas).toHaveAttribute('data-topology-builds',/\d+/);
 const before=await canvas.evaluate(c=>({... (c as HTMLCanvasElement).dataset}));await expect(canvas).toHaveAttribute('data-render-token',/^confirmed:/);
 await library(page);await page.getByRole('button',{name:'场景对象',exact:true}).click();await page.locator('.object-name').nth(1).click();
 await expect(canvas).toHaveAttribute('data-topology-builds',before.topologyBuilds!);await expect(canvas).toHaveAttribute('data-geometries',before.geometries!);
 await page.locator('.object-name').first().click();await page.getByRole('button',{name:'进入3D编辑',exact:true}).click();
 const confirmedToken=await canvas.getAttribute('data-render-token');
 await page.getByRole('button',{name:'旋转+15°',exact:true}).click();await expect(canvas).toHaveAttribute('data-render-token',/^candidate:/);const candidateToken=await canvas.getAttribute('data-render-token');expect(candidateToken).not.toBe(confirmedToken);await expect(page.getByRole('button',{name:'取消对象预览',exact:true})).toBeVisible();
 await expect(canvas).toHaveAttribute('data-topology-builds',before.topologyBuilds!);
 await expect.poll(async()=>Number(await canvas.getAttribute('data-matrix-updates'))).toBeGreaterThan(Number(before.matrixUpdates));
 await page.getByRole('button',{name:'取消对象预览',exact:true}).click();await expect(canvas).toHaveAttribute('data-render-token',confirmedToken!);
 await page.getByRole('button',{name:'旋转+15°',exact:true}).click();await expect(canvas).toHaveAttribute('data-render-token',/^candidate:/);expect(await canvas.getAttribute('data-render-token')).not.toBe(candidateToken);await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
 await page.getByRole('button',{name:'2D',exact:true}).click();await expect(objects(page).first()).toHaveAttribute('data-entity-id',first!);await expect(objects(page).first()).toHaveAttribute('transform','translate(5,5) rotate(0)');
 await expect(page.locator('.revision-state')).toContainText('修订 3');
});

test('3D observation highlights all selected objects and leaves multi-object editing in 2D',async({page})=>{
 await createRoom(page);await addObject(page,'圆桌',5,5);await addObject(page,'长桌',12,5);await library(page);await page.getByRole('button',{name:'场景对象',exact:true}).click();await page.getByRole('button',{name:'全选搜索结果',exact:true}).click();
 await page.getByRole('button',{name:'3D',exact:true}).click();await expect(page.locator('.room-three canvas')).toHaveAttribute('data-selected-count','2');await expect(page.getByRole('button',{name:'进入3D编辑',exact:true})).toHaveCount(0);await page.screenshot({path:'test-results/venue-multiple-3d.png'});
});
test('WebGL context loss returns to 2D with exact candidate identities and a fresh 3D retry',async({page})=>{
 await createRoom(page);await addObject(page,'圆桌',5,5);await selectObject(page);
 const ids=await objects(page).first().locator('[data-seat-id]').evaluateAll(ns=>ns.map(n=>[n.getAttribute('data-seat-id'),n.getAttribute('data-anchor-id')]));
 await page.getByLabel('对象 X',{exact:true}).fill('6');await page.getByRole('button',{name:'预览对象修改',exact:true}).click();await page.getByRole('button',{name:'3D',exact:true}).click();const canvas=page.locator('.room-three canvas');await expect(canvas).toHaveAttribute('data-render-token',/^candidate:/);
 const originalToken=await canvas.getAttribute('data-render-token');
 const supported=await canvas.evaluate(c=>{const gl=(c as HTMLCanvasElement).getContext('webgl2'),ext=gl?.getExtension('WEBGL_lose_context');if(!ext)return false;ext.loseContext();return true;});expect(supported).toBe(true);
 await expect(canvas).toHaveCount(0);await expect(page.locator('.status-message')).toContainText('上下文丢失');await expect(page.getByRole('button',{name:'确认对象操作',exact:true})).toBeEnabled();await expect(objects(page).first()).toHaveAttribute('transform','translate(6,5) rotate(0)');
 expect(await objects(page).first().locator('[data-seat-id]').evaluateAll(ns=>ns.map(n=>[n.getAttribute('data-seat-id'),n.getAttribute('data-anchor-id')]))).toEqual(ids);await expect(page.locator('.revision-state')).toContainText('修订 2');
 await page.screenshot({path:'test-results/venue-context-loss-candidate.png'});await page.getByRole('button',{name:'3D',exact:true}).click();await expect(canvas).toHaveAttribute('data-render-token',originalToken!);await page.getByRole('button',{name:'2D',exact:true}).click();await page.getByRole('button',{name:'确认对象操作',exact:true}).click();await page.getByRole('button',{name:'3D',exact:true}).click();await expect(canvas).toHaveAttribute('data-render-token',/^confirmed:/);await page.getByRole('button',{name:'2D',exact:true}).click();await expect(page.locator('.revision-state')).toContainText('修订 3');
});
