import { test, expect } from '@playwright/test';
import { createRoom, addObject, objects, surface, revision, selectObject, drag, undo, world } from './helpers';

for (const [width,height] of [[1280,720],[1366,768],[1440,900],[1920,1080]]) {
  test(`stable canvas, drafts and candidate at ${width}x${height}`, async ({page}) => {
    await page.setViewportSize({width,height});
    await createRoom(page); await addObject(page, '讲台', 3, 2);
    await surface(page).press('Escape'); const before = await surface(page).boundingBox();
    await selectObject(page);
    expect(await surface(page).boundingBox()).toEqual(before);
    const id = await objects(page).first().getAttribute('data-entity-id'), rev = await revision(page);
    await page.getByLabel('对象名称', {exact:true}).fill('舞台左侧演讲讲台 · 长名称与草稿保留回归');
    await page.getByRole('button',{name:'收起属性',exact:true}).click();
    await page.getByRole('button',{name:'展开属性',exact:true}).click();
    await expect(page.getByLabel('对象名称',{exact:true})).toHaveValue(/长名称/);
    await page.getByRole('button',{name:'预览对象修改',exact:true}).click();
    expect(await surface(page).boundingBox()).toEqual(before);
    expect(await revision(page)).toBe(rev);
    await expect(page.locator('.selection-shortcuts')).toHaveCount(0);
    await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
    await expect(objects(page).first()).toHaveAttribute('data-entity-id', id!);
    expect(await surface(page).boundingBox()).toEqual(before);
    await page.getByLabel('对象 X',{exact:true}).fill('100');
    await page.getByRole('button',{name:'预览对象修改',exact:true}).click();
    await expect(page.locator('.editor-error')).toBeVisible();
    expect(await surface(page).boundingBox()).toEqual(before);
    expect(await revision(page)).toBe(rev);
    await page.getByRole('button',{name:'还原已确认属性',exact:true}).click();
    await page.getByLabel('对象名称',{exact:true}).press('Control+z');
    expect(await revision(page)).toBe(rev);
  });
}

test('room dialog keyboard, cancel and confirm are distinct', async ({page}) => {
  await createRoom(page); await page.getByRole('button',{name:'房间尺寸',exact:true}).click();
  await page.getByLabel('房间名称',{exact:true}).fill('键盘确认样例');
  await page.getByRole('button',{name:'预览房间修改',exact:true}).click();
  await page.getByRole('dialog').evaluate(async el => {
    await Promise.all(el.closest('.el-overlay')!.getAnimations({subtree:true}).map(a => a.finished.catch(()=>{})));
  });
  await page.getByRole('button',{name:'确认房间修改',exact:true}).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button',{name:'关闭此对话框',exact:true})).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button',{name:'确认房间修改',exact:true})).toBeFocused();
  await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({state:'hidden'});
  await expect(page.getByRole('button',{name:'预览房间修改',exact:true})).toBeFocused();
  expect(await revision(page)).toBe(1);
  await page.getByLabel('房间名称',{exact:true}).fill('键盘确认样例');
  await page.getByRole('button',{name:'预览房间修改',exact:true}).click();
  await page.getByRole('button',{name:'确认房间修改',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  expect(await revision(page)).toBe(2);
  await expect(page.locator('.status-message')).toContainText('房间已确认');
  await expect(page.getByRole('button',{name:'2D',exact:true})).toBeFocused();
});

test('continuous placement, move, rotate, copy and undo use one history', async ({page}) => {
  await createRoom(page);
  // ElCheckbox 原生 input 隐藏：点击可见标签切换。
  await page.getByText('连续放置同类对象',{exact:true}).click();
  await expect(page.getByRole('checkbox',{name:'连续放置同类对象'})).toBeChecked();
  await page.getByRole('button',{name:'在画布放置',exact:true}).click();
  for (const [x,z] of [[5,5],[11,5]]) { const p=await world(page,x,z); await page.mouse.click(p.x,p.y); }
  await surface(page).press('Escape');
  await expect(objects(page)).toHaveCount(2); expect(await revision(page)).toBe(3);
  await selectObject(page); const original = await objects(page).first().getAttribute('transform');
  await drag(page,[5,5],[7,5]);
  await expect.poll(()=>revision(page)).toBe(4);
  expect(await objects(page).first().getAttribute('transform')).not.toBe(original);
  await undo(page); await expect(objects(page).first()).toHaveAttribute('transform', original!);
  const beforeRotate = await revision(page);
  await page.getByRole('button',{name:'旋转 +15°',exact:true}).click();
  await expect.poll(()=>revision(page)).toBe(beforeRotate+1); await undo(page);
  const firstId=await objects(page).first().getAttribute('data-entity-id');
  await page.getByRole('button',{name:'复制',exact:true}).click(); const p=await world(page,7,9); await page.mouse.click(p.x,p.y);
  await expect(objects(page)).toHaveCount(3);
  const ids=await objects(page).evaluateAll(es=>es.map(e=>e.getAttribute('data-entity-id')));
  expect(new Set(ids).size).toBe(3); expect(ids).toContain(firstId);
  await undo(page); await expect(objects(page)).toHaveCount(2);
});

for (const interruption of ['pointercancel','blur','hidden','resize'] as const) {
  test(`interruption ${interruption} restores the gesture without history`, async ({page}) => {
    await createRoom(page); await addObject(page); await selectObject(page);
    const before=await objects(page).first().getAttribute('transform'), rev=await revision(page);
    await drag(page,[5,5],[7,5],false);
    expect(await objects(page).first().getAttribute('transform')).not.toBe(before);
    // Explicitly simulated events test handlers; they are not physical-device evidence.
    if (interruption==='pointercancel') await surface(page).dispatchEvent('pointercancel',{pointerId:1});
    if (interruption==='blur') await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
    if (interruption==='hidden') await page.evaluate(()=>{
      Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    if (interruption==='resize') await page.setViewportSize({width:1366,height:768});
    await expect(objects(page).first()).toHaveAttribute('transform',before!);
    await page.mouse.up(); expect(await revision(page)).toBe(rev);
    await undo(page); await expect(objects(page)).toHaveCount(0);
  });
}

test('numeric candidate and zoom survive 3D review and fallback', async ({page})=>{
  await createRoom(page); await addObject(page); await selectObject(page);
  await page.getByRole('button',{name:'放大画布',exact:true}).click();
  const box=await surface(page).getAttribute('viewBox'),rev=await revision(page);
  await page.getByLabel('对象 X',{exact:true}).fill('6');
  await page.getByRole('button',{name:'预览对象修改',exact:true}).click();
  await page.getByRole('button',{name:'3D',exact:true}).click();
  await expect(page.locator('.room-three canvas')).toBeVisible();
  await page.getByRole('button',{name:'场景说明',exact:true}).click();
  await page.getByText('异常状态演示（本地）',{exact:true}).click();
  await page.getByRole('button',{name:'演示房间 3D 失败',exact:true}).click();
  await page.getByRole('button',{name:'关闭场景说明',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await expect(page.getByRole('button',{name:'确认对象操作',exact:true})).toBeEnabled();
  await expect(surface(page)).toHaveAttribute('viewBox',box!);
  expect(await revision(page)).toBe(rev);
  await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
});
