import {test,expect} from '@playwright/test';
import {createRoom,addObject,selectObject,objects,revision} from './helpers';
test('eight supported models, candidate colors and retained low quality share original identities',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await createRoom(page,30,24);for(const [i,kind] of ['圆桌','长桌','U 型','课桌式','剧院式','舞台','大屏','讲台'].entries())await addObject(page,kind,5+i%3*9,5+Math.floor(i/3)*7);
 await selectObject(page,0);const ids=await objects(page).locator('[data-seat-id]').evaluateAll(ns=>ns.map(n=>n.getAttribute('data-seat-id'))),r=await revision(page);await expect(page.locator('.inventory-bar')).toContainText('44 业务席位');
 await page.getByRole('button',{name:'3D',exact:true}).click();const c=page.locator('.room-three canvas');await expect(c).toHaveAttribute('data-render-model','venue-lowpoly-v2');await expect(c).toHaveAttribute('data-material-profile','standard');await page.screenshot({path:'test-results/venue-experience-models.png'});
 await page.getByRole('button',{name:'所选对象',exact:true}).click();await page.screenshot({path:'test-results/venue-experience-round-detail.png'});const topology=await c.getAttribute('data-topology-builds');
 await page.getByRole('button',{name:'进入3D编辑',exact:true}).click();await page.getByRole('button',{name:'旋转+15°',exact:true}).click();await expect(c).toHaveAttribute('data-preview-count','1');await expect(c).toHaveAttribute('data-topology-builds',topology!);expect(await revision(page)).toBe(r);
 await page.getByRole('button',{name:'退出3D编辑',exact:true}).click();await page.getByRole('button',{name:'切换低配',exact:true}).click();await expect(c).toHaveAttribute('data-material-profile','flat');await expect(c).toHaveAttribute('data-label-count','0');
 await page.getByRole('button',{name:'2D',exact:true}).click();expect(await objects(page).locator('[data-seat-id]').evaluateAll(ns=>ns.map(n=>n.getAttribute('data-seat-id')))).toEqual(ids);await page.getByRole('button',{name:'3D',exact:true}).click();await expect(c).toHaveAttribute('data-material-profile','flat');await expect(c).toHaveAttribute('data-preview-count','1');await page.getByRole('button',{name:'切换标准画质',exact:true}).click();await expect(c).toHaveAttribute('data-material-profile','standard');
 await page.getByRole('button',{name:'取消对象预览',exact:true}).click();await expect(c).toHaveAttribute('data-preview-count','0');expect(await revision(page)).toBe(r);expect(errors).toEqual([]);
});
