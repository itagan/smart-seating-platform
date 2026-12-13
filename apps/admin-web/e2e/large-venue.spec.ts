import {test,expect} from '@playwright/test';
import {largeFixture} from './fixtures';
test.use({actionTimeout:15000});
import { pickOption,objects,selectObject,confirmObject,revision,undo} from './helpers';
test('experimental entry is independent, unknown profiles block and exit protects input',async({page,context})=>{
 await page.goto('/prototype');await page.getByRole('button',{name:'场景说明',exact:true}).click();await page.getByRole('button',{name:'打开大场实验入口',exact:true}).click();
 const popupPromise=context.waitForEvent('page');await page.getByRole('link',{name:'500物品混排 · PERF-GMIX-VENUE-500',exact:true}).click();const lab=await popupPromise;
 await expect(lab.getByLabel('房间宽度',{exact:true})).toHaveValue('160');await expect(page.getByLabel('房间宽度',{exact:true})).toHaveValue('18');
 await expect(lab.getByLabel('当前活动')).toBeDisabled();await expect(lab.getByRole('button',{name:'已有运营演示',exact:true})).toBeDisabled();
 await lab.getByLabel('房间宽度',{exact:true}).fill('159');await lab.getByRole('button',{name:'场景说明',exact:true}).click();await lab.getByRole('button',{name:'退出大场实验',exact:true}).click();
 await expect(lab.getByRole('dialog',{name:'退出大场实验并清空会话'})).toHaveCount(0);await lab.getByRole('button',{name:'关闭场景说明',exact:true}).click();
 await expect(lab.locator('.editor-error')).toBeVisible();await lab.getByRole('button',{name:'还原房间输入',exact:true}).click();
 await lab.getByRole('button',{name:'场景说明',exact:true}).click();await lab.getByRole('button',{name:'退出大场实验',exact:true}).click();
 await lab.getByRole('button',{name:'取消退出实验',exact:true}).click();await expect(lab.getByRole('button',{name:'场景说明',exact:true})).toBeFocused();await expect(lab).toHaveURL(/venueLab/);
 await lab.getByRole('button',{name:'场景说明',exact:true}).click();await lab.getByRole('button',{name:'退出大场实验',exact:true}).click();await lab.getByRole('button',{name:'确认清空并退出实验',exact:true}).click();await expect(lab).toHaveURL(page.url());
 await lab.close();
 // 旧实验书签仍能恢复到原型空场，不能返回正式首页。
 await page.goto('/?venueLab=PERF-G10T');
 await expect(page.getByRole('alert')).toContainText('未支持');
 await expect(page.locator('.room-editor')).toHaveCount(0);
 await page.getByRole('link',{name:'返回普通模式空场'}).click();
 await expect(page).toHaveURL(/\/prototype$/);
 await expect(page.getByLabel('房间宽度',{exact:true})).toHaveValue('18');
});
for(const [profile,count,seats] of [['PERF-GMIX-VENUE-500',500,4364],['PERF-G10R',1000,10000],['PERF-GMIX',1003,8800],['PERF-GEQUIP-VENUE-200',200,0]] as const){
 test(`${profile} shared UI full capacity refuses N+1 and preserves candidate/identity`,async({page})=>{
  test.setTimeout(360000);await largeFixture(page,profile);if(seats===0){for(const index of [0,10,20]){await objects(page).nth(index).locator('rect,ellipse').first().click();await expect(objects(page).nth(index)).toHaveClass(/venue-object-selected/);}await selectObject(page);await expect(page.getByLabel('桌型长度或直径',{exact:true})).toHaveCount(0);await expect(objects(page).locator('circle')).toHaveCount(0);await expect(page.locator('.inventory-bar')).toContainText('0 桌组 · 200 设备');}await expect(page.locator('.inventory-bar')).toContainText(`${seats} 业务席位`);
  const ids=await objects(page).evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-entity-id')));const rev=await revision(page);const canvasHeight=await page.locator('.room-stage').evaluate(el=>el.clientHeight);
  await selectObject(page);await page.getByRole('button',{name:'复制',exact:true}).click();await page.keyboard.press('Escape');expect(await revision(page)).toBe(rev);
  await page.getByRole('button',{name:'物品库',exact:true}).click();await pickOption(page, '添加对象类型', '讲台');if(!await page.getByLabel('添加 X',{exact:true}).isVisible())await page.getByText('按坐标添加 讲台',{exact:true}).click();
  await page.getByLabel('添加 X',{exact:true}).fill('100');await page.getByLabel('添加 Z',{exact:true}).fill('8');await page.getByRole('button',{name:'按坐标预览添加',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:`最多${count}`})).toBeVisible();expect(await revision(page)).toBe(rev);await expect(objects(page)).toHaveCount(count);
  await selectObject(page);await page.getByLabel('对象 X',{exact:true}).fill('7');await page.getByRole('button',{name:'预览对象修改',exact:true}).click();
  await page.getByRole('button',{name:'3D',exact:true}).click();await expect(page.locator('.room-three canvas')).toBeVisible({timeout:30000});await expect(page.getByRole('button',{name:'确认对象操作',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'2D',exact:true}).click();await page.getByRole('button',{name:'取消对象预览',exact:true}).click();expect(await revision(page)).toBe(rev);
  await page.getByLabel('对象 X',{exact:true}).fill('7');await page.getByRole('button',{name:'预览对象修改',exact:true}).click();await confirmObject(page);await undo(page);
  expect(await objects(page).evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-entity-id')))).toEqual(ids);expect(await page.locator('.room-stage').evaluate(el=>el.clientHeight)).toBe(canvasHeight);
  await page.screenshot({path:`test-results/${profile}.png`});
 });
}
test('maximum supported round tables retain 4800 unique Chinese codes across adaptive/full/low',async({page})=>{
 test.setTimeout(600000);await largeFixture(page,'PERF-GMAX-VENUE-200');
 await expect(page.locator('.inventory-bar')).toContainText('4800 业务席位');
 const codes=await objects(page).locator('text:not(.venue-object-label)').allTextContents();expect(codes).toHaveLength(4800);expect(new Set(codes).size).toBe(4800);expect(codes.every(s=>s.startsWith('会场礼宾中文席'))).toBe(true);
 const r=await revision(page);await selectObject(page);await page.getByRole('button',{name:'3D',exact:true}).click();await expect(page.locator('.room-three canvas')).toBeVisible({timeout:30000});
 await expect.poll(()=>page.locator('.room-three canvas').getAttribute('data-label-count')).not.toBe('0');
 await page.locator('.three-view-details summary').click();await pickOption(page, '3D标签显示', '全席号压力对照');
 await expect(page.locator('.room-three canvas')).toHaveAttribute('data-label-count','4800',{timeout:30000});await expect(page.locator('.room-three canvas')).toHaveAttribute('data-atlas-codes','4800');
 await page.locator('.three-view-details summary').click();await page.screenshot({path:'test-results/venue-maximum-unique-full.png'});
 await page.locator('.three-view-details summary').click();await page.getByRole('button',{name:'切换低配',exact:true}).click();await expect(page.locator('.room-three canvas')).toHaveAttribute('data-label-count','0');
 await page.getByRole('button',{name:'2D',exact:true}).click();expect(await revision(page)).toBe(r);await expect(objects(page).locator('circle')).toHaveCount(4800);
});
