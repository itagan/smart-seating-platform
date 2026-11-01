import {test,expect} from '@playwright/test';
import {createRoom,addObject,library,selectObject,objects} from './helpers';
test('3D selection and pose previews reuse GPU batches and cancel without business revision',async({page})=>{
 await createRoom(page);await addObject(page,'圆桌',5,5);await addObject(page,'长桌',12,5);
 const first=await objects(page).first().getAttribute('data-entity-id');await selectObject(page,0);
 await page.getByRole('button',{name:'3D',exact:true}).click();
 const canvas=page.locator('.room-three canvas');await expect(canvas).toHaveAttribute('data-topology-builds',/\d+/);
 const before=await canvas.evaluate(c=>({... (c as HTMLCanvasElement).dataset}));
 await library(page);await page.getByRole('button',{name:'场景对象',exact:true}).click();await page.locator('.object-name').nth(1).click();
 await expect(canvas).toHaveAttribute('data-topology-builds',before.topologyBuilds!);await expect(canvas).toHaveAttribute('data-geometries',before.geometries!);
 await page.locator('.object-name').first().click();await page.getByRole('button',{name:'进入3D编辑',exact:true}).click();
 await page.getByRole('button',{name:'旋转+15°',exact:true}).click();await expect(page.getByRole('button',{name:'取消对象预览',exact:true})).toBeVisible();
 await expect(canvas).toHaveAttribute('data-topology-builds',before.topologyBuilds!);
 await expect.poll(async()=>Number(await canvas.getAttribute('data-matrix-updates'))).toBeGreaterThan(Number(before.matrixUpdates));
 await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
 await page.getByRole('button',{name:'2D',exact:true}).click();await expect(objects(page).first()).toHaveAttribute('data-entity-id',first!);await expect(objects(page).first()).toHaveAttribute('transform','translate(5,5) rotate(0)');
 await expect(page.locator('.revision-state')).toContainText('修订 3');
});
