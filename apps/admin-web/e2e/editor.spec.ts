import { test, expect } from '@playwright/test';
import { createRoom, addObject, objects, surface, revision, selectObject, drag, undo, world, confirmObject } from './helpers';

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
    // 幽灵预览（15.16 数值输入联动）：面板位姿草稿在画布显示半透明投影（纯视觉，越界由预览校验拦截）。
    await expect(page.locator('[data-venue-ghost]')).toHaveCount(1);
    await page.getByRole('button',{name:'预览对象修改',exact:true}).click();
    await expect(page.locator('.editor-error')).toBeVisible();
    // 预览被拒（越界）：草稿与幽灵保留，还原后清除。
    await expect(page.locator('[data-venue-ghost]')).toHaveCount(1);
    expect(await surface(page).boundingBox()).toEqual(before);
    expect(await revision(page)).toBe(rev);
    await page.getByRole('button',{name:'还原已确认属性',exact:true}).click();
    await expect(page.locator('[data-venue-ghost]')).toHaveCount(0);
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
  await page.getByRole('button',{name:/^圆桌 /}).click();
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

test('small marquee fully covering an object selects it instead of clearing the selection', async ({page}) => {
  await createRoom(page); await addObject(page, '圆桌', 5, 5); await addObject(page, '讲台', 15, 10);
  // 先单击圆桌建立选择；围绕讲台的小框选应切换选择，而不是被当成点击清空（回归：最小位移曾写成 4 米）。
  const c = await world(page, 5, 5);
  await page.mouse.click(c.x, c.y);
  await expect(page.locator('.selection-shortcuts')).toBeVisible();
  const a = await world(page, 14.4, 9.5), b = await world(page, 15.6, 10.5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  await expect(objects(page).nth(1)).toHaveClass(/venue-object-selected/);
  await expect(objects(page).nth(0)).not.toHaveClass(/venue-object-selected/);
  await expect(page.locator('.selection-shortcuts')).toBeVisible();
});

test('shift-constrained drag locks the dominant axis', async ({page}) => {
  await createRoom(page); await addObject(page, '圆桌', 5, 5);
  const a = await world(page, 5, 5), b = await world(page, 6.2, 8);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  // 主位移为 Z（3 米）大于 X（1.2 米）：X 锁定在 5，Z 自由（吸附在 6px 内不触发）。
  await expect(objects(page).first()).toHaveAttribute('transform', /^translate\(5(?:\.0+)?,[6-8][\d.]*\) rotate\(0\)$/);
});

test('shift-dragging the rotation handle steps rotation in 15 degrees', async ({page}) => {
  await createRoom(page); await addObject(page, '圆桌', 8, 6);
  await selectObject(page);
  const knob = page.locator('.venue-rotation-knob');
  await knob.waitFor({ state: 'visible' });
  const box = await knob.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(box!.x + box!.width / 2 + 40, box!.y + box!.height / 2 + 26, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const rotate = await objects(page).first().getAttribute('transform');
  const deg = Number(rotate!.match(/rotate\((-?[\d.]+)\)/)![1]);
  // SVG rotate 与世界朝向取反；步进后必为 15 的倍数（±180° 归一）。
  const norm = ((Math.round(-deg) % 15) + 15) % 15;
  expect(norm === 0 || Math.abs(norm - 15) < 1e-6 || Math.abs(norm) < 1e-6 || 15 - norm < 1e-6).toBe(true);
  expect(Number.isFinite(deg)).toBe(true);
});

test('ctrl-drag marquee selects crossing objects, plain drag stays containment', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5); await addObject(page, '圆桌', 12, 5); await addObject(page, '圆桌', 16, 5);
  // 框右缘只穿过第三张桌（AABB 14.55–17.45）：包含式选不中，相交式选中。
  const a = await world(page, 14, 4), b = await world(page, 16.2, 6);
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up();
  await expect(objects(page).nth(2)).not.toHaveClass(/venue-object-selected/);
  await page.keyboard.press('Escape');
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  await page.keyboard.down('Control');
  await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up();
  await page.keyboard.up('Control');
  await expect(objects(page).nth(2)).toHaveClass(/venue-object-selected/);
  await expect(objects(page).nth(0)).not.toHaveClass(/venue-object-selected/);
  await expect(objects(page).nth(1)).not.toHaveClass(/venue-object-selected/);
});

test('measurement tool annotates size, measures two points and expires on revision change', async ({page}) => {
  await createRoom(page); await addObject(page, '圆桌', 5, 5);
  await selectObject(page);
  // 选中尺寸标注：实体几何值（1.8 × 1.8 米）
  await expect(page.locator('[data-venue-size-label]')).toContainText('宽 1.8 × 深 1.8 米');
  // 两点测量：(3,3)→(6,7) 恰为 5 米
  await page.getByRole('button', { name: '测量', exact: true }).click();
  const a = await world(page, 3, 3), b = await world(page, 6, 7);
  await page.mouse.click(a.x, a.y);
  await expect(page.locator('[data-venue-measure]')).toBeVisible();
  await page.mouse.click(b.x, b.y);
  await expect(page.locator('[data-venue-measure]')).toContainText('距离 5.000 米');
  await expect(page.locator('.status-message')).toContainText('几何修订后清除');
  // 几何修订（切回选择后拖动对象）后测量清除且不回活
  await page.getByRole('button', { name: '选择', exact: true }).click();
  await drag(page, [5, 5], [7, 5]);
  await expect(page.locator('[data-venue-measure]')).toHaveCount(0);
  await expect(page.locator('.status-message')).toContainText('测量已清除');
  // 原生 Playwright 键盘输入，验证模式切换而非只断言一条状态文案。
  const tool = page.getByRole('button', { name: '测量', exact: true });
  const select = page.getByRole('button', { name: '选择', exact: true });
  const rev = await revision(page);
  await tool.click();
  await tool.press('Escape');
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await tool.click();
  const c = await world(page, 4, 4); await page.mouse.click(c.x, c.y);
  await surface(page).press('Escape');
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.status-message')).toContainText('测量已退出');
  await expect(page.locator('[data-venue-measure]')).toHaveCount(0);
  await expect(objects(page).first()).toHaveClass(/venue-object-selected/);
  await tool.click();
  await page.mouse.click(a.x, a.y);
  await page.mouse.click(b.x, b.y);
  await expect(page.locator('[data-venue-measure]')).toContainText('距离');
  await surface(page).press('Escape');
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-venue-measure]')).toHaveCount(0);
  expect(await revision(page)).toBe(rev);
});

test('history menu lists checkpoints and rolls back multiple steps', async ({page}) => {
  await createRoom(page);
  await addObject(page, '圆桌', 5, 5);
  await addObject(page, '讲台', 12, 3);
  const rev3 = await revision(page);
  // 打开历史面板：检查点带操作标签，最新在前
  await page.locator('.history-menu summary').click();
  await expect(page.locator('.history-list button', { hasText: '撤销 1 步 · 回到修订 2 状态' })).toContainText('添加 讲台');
  await expect(page.locator('.history-list button', { hasText: '撤销 2 步 · 回到修订 1 状态' })).toContainText('添加 圆桌');
  await page.screenshot({ path: 'test-results/venue-history-panel.png' });
  // 多级回退：撤销 2 步 → 两个对象都消失；每步撤销生成新修订（既有语义）
  await page.locator('.history-list button', { hasText: '撤销 2 步' }).click();
  await expect(objects(page)).toHaveCount(0);
  expect(await revision(page)).toBe(rev3 + 2);
  await expect(page.locator('.status-message')).toContainText('已回退 2 步');
  // 面板出现可重做条目，重做 2 步恢复
  await page.locator('.history-menu summary').click();
  await expect(page.locator('.history-list button', { hasText: '重做 1 步' })).toContainText('添加 圆桌');
  await page.locator('.history-list button', { hasText: '重做 2 步' }).click();
  await expect(objects(page)).toHaveCount(2);
  expect(await revision(page)).toBe(rev3 + 4);
  // 单步回退
  await page.locator('.history-menu summary').click();
  await page.locator('.history-list button', { hasText: '撤销 1 步' }).click();
  await expect(objects(page)).toHaveCount(1);
});

test('clipboard copy, paste and cut produce validated candidates', async ({page}) => {
  await createRoom(page); await addObject(page, '讲台', 3, 2);
  await selectObject(page);
  const rev = await revision(page);
  // Ctrl+C 复制所选 → 会话剪贴板；Ctrl+V 以指针为锚点生成粘贴候选，确认后一次修订落场。
  await surface(page).press('Control+c');
  await expect(page.locator('.status-message')).toContainText('已复制 1 个物品');
  const anchor = await world(page, 9, 5); await page.mouse.move(anchor.x, anchor.y);
  await surface(page).press('Control+v');
  await expect(page.getByRole('button', { name: '确认对象操作', exact: true })).toBeVisible();
  // 候选对象在 2D 画布与 3D 一致显示虚线预览样式（此前仅画布手势候选有）。
  await expect(page.locator('g[data-entity-id].venue-object-preview')).toHaveCount(1);
  await confirmObject(page);
  await expect(objects(page)).toHaveCount(2);
  expect(await revision(page)).toBe(rev + 1);
  const ids = await objects(page).evaluateAll(es => es.map(e => e.getAttribute('data-entity-id')));
  expect(new Set(ids).size).toBe(2);
  await undo(page); await expect(objects(page)).toHaveCount(1);
  expect(await revision(page)).toBe(rev + 2); // 撤销本身生成新修订（既有语义）
  // Ctrl+X 剪切 = 复制 + 删除候选；确认删除后剪贴板仍可粘贴（快照语义）。
  await selectObject(page);
  await surface(page).press('Control+x');
  await expect(page.getByRole('button', { name: '确认对象操作', exact: true })).toBeVisible();
  await confirmObject(page);
  await expect(objects(page)).toHaveCount(0);
  expect(await revision(page)).toBe(rev + 3);
  const after = await world(page, 8, 6); await page.mouse.move(after.x, after.y);
  await surface(page).press('Control+v');
  await expect(page.getByRole('button', { name: '确认对象操作', exact: true })).toBeVisible();
  await confirmObject(page);
  await expect(objects(page)).toHaveCount(1);
  expect(await revision(page)).toBe(rev + 4);
});
