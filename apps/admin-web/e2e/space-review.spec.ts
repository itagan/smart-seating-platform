import {test,expect,type Page} from '@playwright/test';
import { pickOption,createRoom,addObject,revision,library} from './helpers';
async function problem(page:Page){
  await createRoom(page);await addObject(page,'舞台',9,2);
  await page.getByRole('button',{name:'空间要素',exact:true}).click();
  await pickOption(page, '空间要素类型', '主通道');
  await page.getByLabel('空间要素名称',{exact:true}).fill('测试主通道');
  for(const [name,value] of [['要素中心X','9'],['要素中心Z','2'],['要素宽X','14'],['要素深Z','1'],['通道最小净宽','0.8'],['通道阈值来源','场务录入测试阈值 · 非认证']] as const)
    await page.getByLabel(name,{exact:true}).fill(value);
  await page.getByRole('button',{name:'预览新增要素',exact:true}).click();
  await page.getByRole('button',{name:'确认空间要素操作',exact:true}).click();
  await page.getByRole('button',{name:'执行 / 重新检查',exact:true}).click();
  await expect(page.locator('.check-result[data-check-id="SP03"]')).toHaveAttribute('data-check-status','FAIL');
}
test('space report locates names, protects draft, repairs and explicitly rechecks',async({page})=>{
  await problem(page);const issue=page.locator('.check-result[data-check-id="SP03"]');
  const marker=page.locator('.venue-space-markers [data-check-id="SP03"]');
  await expect(page.getByLabel('检查摘要',{exact:true})).toContainText('当前有问题待处理');
  await expect(page.getByLabel('检查摘要',{exact:true})).toHaveAttribute('data-report-state','current-fail');
  await expect(marker).toHaveAttribute('data-marker-state','current-FAIL');
  await expect(issue.locator('.issue-targets')).toContainText('舞台');
  await issue.getByText('输入来源与完整身份',{exact:true}).click();
  await expect(issue).toContainText('场务录入测试阈值');
  await page.getByRole('button',{name:'定位首个问题',exact:true}).click();
  await expect(page.locator('.objects-panel .context-title')).toBeFocused();
  await expect(marker).toHaveAttribute('data-marker-state','current-FAIL-located');
  await expect(issue).toHaveAttribute('data-located','true');
  await page.screenshot({path:'test-results/venue-polish-r3-located.png'});
  await page.getByLabel('对象名称',{exact:true}).fill('未预览舞台名称');
  await page.getByRole('button',{name:/查看相关问题/}).click();
  await expect(page.getByRole('heading',{name:'基础空间检查',exact:true})).toBeFocused();
  await issue.getByRole('button',{name:'定位并查看属性',exact:true}).click();
  await expect(page.locator('.editor-error')).toContainText('先处理输入');
  await page.getByRole('button',{name:'对象编排',exact:true}).click();
  await expect(page.getByLabel('对象名称',{exact:true})).toHaveValue('未预览舞台名称');
  await page.getByRole('button',{name:'还原已确认属性',exact:true}).click();
  await page.getByLabel('对象 Z',{exact:true}).fill('5');
  await page.getByRole('button',{name:'预览对象修改',exact:true}).click();
  await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
  await page.getByRole('button',{name:'空间要素',exact:true}).click();
  await expect(page.getByLabel('检查摘要',{exact:true})).toContainText('上次检查已过期');
  await expect(page.getByLabel('检查摘要',{exact:true})).toHaveAttribute('data-report-state','stale');
  await expect(marker).toHaveAttribute('data-marker-state','stale-FAIL-located');
  await expect(issue).toContainText('上次结果 · 已过期');
  await page.screenshot({path:'test-results/venue-polish-r3-stale.png'});
  await page.getByRole('button',{name:'执行 / 重新检查',exact:true}).click();
  await expect(issue).toHaveAttribute('data-check-status','PASS');
  await expect(page.getByLabel('检查摘要',{exact:true})).toHaveAttribute('data-report-state','current-unknown');
  await expect(marker).toHaveCount(0);
  await expect(page.locator('[data-check-id="SP05"]')).toHaveAttribute('data-check-status','UNKNOWN');
});

test('3D review keeps revision, selection and offers 2D feature property fallback',async({page})=>{
  await problem(page);
  await page.locator('.check-result[data-check-id="SP03"]').getByRole('button',{name:'定位并查看属性',exact:true}).click();
  const rev=await revision(page),id=await page.locator('.venue-object-selected').getAttribute('data-entity-id');
  await page.getByRole('button',{name:'3D',exact:true}).click();
  await expect(page.locator('.room-three canvas')).toBeVisible();
  await expect(page.locator('.room-three')).toHaveAttribute('data-selected-entity-id',id!);
  await expect(page.locator('.three-mode-summary')).toContainText('观察只读');
  await page.screenshot({path:'test-results/venue-polish-r3-review.png'});
  await expect(page.getByLabel('对象 X',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'返回 2D 编辑',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'隐藏近侧墙',exact:true}).click();
  await page.getByRole('button',{name:'切换低配',exact:true}).click();expect(await revision(page)).toBe(rev);
  // Fix the stage, leaving SP03 with a feature-only target.
  await page.getByRole('button',{name:'2D',exact:true}).click();
  await page.getByLabel('对象 Z',{exact:true}).fill('5');await page.getByRole('button',{name:'预览对象修改',exact:true}).click();
  await page.getByRole('button',{name:'确认对象操作',exact:true}).click();
  await page.getByRole('button',{name:'空间要素',exact:true}).click();await page.getByRole('button',{name:'执行 / 重新检查',exact:true}).click();
  await page.getByRole('button',{name:'3D',exact:true}).click();
  await page.locator('.check-result[data-check-id="SP03"]').getByRole('button',{name:'定位并查看属性',exact:true}).click();
  await expect(page.getByRole('button',{name:'2D',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.space-panel > h3').first()).toBeFocused();
  await expect(page.locator('.status-message')).toContainText('已返回2D定位');
});


for(const width of [1280,1024]) {
  test(`space form controls stay inside property column at ${width}`,async({page})=>{
    await page.setViewportSize({width,height:720});await createRoom(page);await library(page);
    await page.getByRole('button',{name:'空间要素',exact:true}).click();
    await page.getByLabel('空间要素名称',{exact:true}).fill('北侧主入口与较长名称');
    const panel=(await page.locator('.space-panel').boundingBox())!;
    for(const label of ['空间要素类型','空间要素名称','要素中心X','要素中心Z','要素宽X','要素深Z']){
      // EP select 的 aria-label 同时出现在 combobox input 与 teleport 的 listbox 上；取控件本体。
      const control=(label==='空间要素类型'?page.getByRole('combobox',{name:label,exact:true}):page.getByLabel(label,{exact:true})),rect=(await control.boundingBox())!;
      await expect(control).toBeInViewport({ratio:1});
      expect(rect.x).toBeGreaterThanOrEqual(panel.x);
      expect(rect.x+rect.width).toBeLessThanOrEqual(panel.x+panel.width-8);
    }
  });
}
