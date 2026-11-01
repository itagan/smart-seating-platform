import {test,expect,type Page} from '@playwright/test';
import {createRoom,addObject,array,library,objects,revision} from './helpers';
async function regionalScene(page:Page){
 await createRoom(page,100,80);await addObject(page,'圆桌',5,5);await array(page,10,10,4,4);await addObject(page,'长桌',55,5);await array(page,10,10,4,4);
 await page.getByRole('button',{name:'空间要素',exact:true}).click();
 for(const [name,x] of [['左会场',25],['右会场',75]] as const){
  await page.getByLabel('空间要素类型',{exact:true}).selectOption('ZONE');await page.getByLabel('空间要素名称',{exact:true}).fill(name);
  for(const [label,value] of [['要素中心X',x],['要素中心Z',25],['要素宽X',48],['要素深Z',48]] as const)await page.getByLabel(label,{exact:true}).fill(String(value));
  await page.getByRole('button',{name:'预览新增要素',exact:true}).click();await page.getByRole('button',{name:'确认空间要素操作',exact:true}).click();
 }
 await library(page);await page.getByRole('button',{name:'场景对象',exact:true}).click();await page.getByRole('button',{name:'清空选择',exact:true}).click();
}
test('virtual rows keep keyboard reachability and cross-zone selection without losing dirty input',async({page})=>{
 await regionalScene(page);const list=page.getByRole('list',{name:'场景对象滚动列表',exact:true});
 expect(await list.locator('[data-object-row]').count()).toBeLessThan(30);await expect(objects(page)).toHaveCount(200);
 await list.focus();await list.press('End');await expect(list.locator('[data-object-row="199"] .object-name')).toBeFocused();await expect(list.locator('[data-object-row="199"] .object-name')).toBeInViewport();
 await list.press('Home');await expect(list.locator('[data-object-row="0"] .object-name')).toBeFocused();
 await page.getByLabel('对象分区筛选',{exact:true}).selectOption({label:'左会场'});await list.getByRole('checkbox').first().check();
 await page.getByLabel('对象分区筛选',{exact:true}).selectOption({label:'右会场'});await expect(page.locator('.filter-note')).toContainText('1 个已选物品在当前筛选外');
 await list.focus();await list.press('End');await list.getByRole('checkbox').last().check();await expect(page.locator('.selection-shortcuts')).toContainText('已选 2 个物品');
 await page.locator('.selection-shortcuts').getByRole('button',{name:'整体移动',exact:true}).click();await page.getByLabel('批量X位移',{exact:true}).fill('0.1');
 const unchecked=list.locator('input:not(:checked)').first();await unchecked.click();await expect(unchecked).not.toBeChecked();await expect(page.locator('.editor-error')).toContainText('未预览');
 await page.getByRole('button',{name:'定位所选分区',exact:true}).click();await expect(page.locator('.editor-error')).toContainText('先处理输入');
 await page.getByRole('button',{name:'还原已确认属性',exact:true}).click();const rev=await revision(page),before=await page.locator('.venue-interactive-svg').getAttribute('viewBox');
 await page.getByRole('button',{name:'定位所选分区',exact:true}).click();await expect(page.locator('.venue-interactive-svg')).not.toHaveAttribute('viewBox',before!);expect(await revision(page)).toBe(rev);await expect(page.locator('.editor-error')).not.toBeVisible();
 await page.screenshot({path:'test-results/venue-regional-virtual-list.png'});
});
