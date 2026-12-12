import { expect, type Page, type TestInfo } from '@playwright/test';
import { pickOption } from './helpers';

/**
 * 对照两种后续版本。v3 缩减至 10 席且撤去来源规则，v4 恢复原组合。
 * 读取前用真实命令锁定主持人席，修改一条本场规则，验明预览不会采纳差异。
 */
export async function checkImpact(page:Page, info:TestInfo, target:string, headers:Record<string,string>, seatId:string) {
  const read = async (suffix = '') => {
    const reply = await page.request.get(target + suffix,{headers});
    expect(reply.ok()).toBeTruthy();
    return reply.json();
  };
  const key = crypto.randomUUID();
  const lock = await page.request.post(target + '/commands',{headers:{...headers,'Idempotency-Key':key},
    data:{commandId:key,type:'SetSeatLock',seatId,locked:true,baseRevision:2}});
  expect(lock.ok(),await lock.text()).toBeTruthy();
  await page.getByRole('button',{name:/2. 规则编排/}).click();
  await page.getByRole('textbox',{name:'规则名称'}).fill('本场调整的嘉宾区');
  await expect(page.getByText(/已自动保存 r2/)).toBeVisible();
  const original = await read();
  const rules = await read('/rules');
  await page.getByRole('button',{name:'直接打开我的活动模板'}).click();
  const open = page.getByRole('button',{name:'查看本场升级影响'});
  const impact = page.getByRole('region',{name:'本场升级影响'});
  await page.route('**/template-impact',route => route.abort('failed'),{times:1});
  await open.press('Enter');
  await expect(impact.getByRole('alert')).toBeFocused();
  await impact.getByRole('button',{name:'重试读取'}).click();
  await expect(impact.getByRole('heading')).toBeFocused();
  await expect(impact).toContainText('建场 v2');
  await expect(impact).toContainText('v4 · 300 席');
  await expect(impact).toContainText('本场调整 · 1 项');
  await pickOption(page,'对照组合版本','对照 v3');
  await expect(impact).toContainText('v3 · 10 席');
  await expect(impact).toContainText('锁定 1 席');
  await expect(impact.locator('tbody tr').first()).toContainText('锁定');
  await expect(impact.locator('tbody tr').first()).toContainText('新版移除桌台');
  await expect(impact.locator('tbody tr').first()).toContainText('嘉宾1 · 1');
  await expect(page.getByRole('button',{name:'关闭',exact:true}).last()).toBeInViewport({ratio:1});
  await page.screenshot({path:info.outputPath('impact-300.jpg'),animations:'disabled'});
  await impact.getByRole('button',{name:'下一页'}).click();
  await impact.getByRole('checkbox',{name:'只看锁定'}).check();
  await expect(impact.locator('tbody tr')).toHaveCount(1);
  await impact.getByLabel('查找受影响人员或桌席').fill('不存在');
  await expect(impact).toContainText('未找到相符座次');
  await impact.getByLabel('查找受影响人员或桌席').fill('');
  await expect(impact).toContainText('新版至少缺 290 席');
  await impact.getByRole('button',{name:/^待核对引用 ·/}).press('Enter');
  await expect(impact.getByText(/固定席.*失效，需重选/)).toBeVisible();
  await impact.getByRole('button',{name:/^本场调整 ·/}).press('Enter');
  await expect(impact.getByText('本场调整的嘉宾区',{exact:true})).toBeVisible();
  await expect(impact).toContainText('名称「嘉宾区限定」→「本场调整的嘉宾区」');
  await impact.getByRole('button',{name:/^待核对引用 ·/}).press('Enter');
  await page.setViewportSize({width:1440,height:900});
  await page.screenshot({path:info.outputPath('impact-details.jpg'),animations:'disabled'});
  await impact.getByRole('button',{name:/^来源变化 ·/}).press('Enter');
  await expect(impact.getByText('移除规则',{exact:false}).first()).toBeVisible();
  await impact.getByRole('button',{name:'刷新至最新版本'}).click();
  await expect(impact).toContainText('v4 · 300 席');
  await expect(impact).toContainText('需复核座次 · 0 席');
  await impact.getByRole('button',{name:'返回模板库'}).press('Enter');
  await expect(open).toBeFocused();
  await open.press('Enter');
  await expect(impact).toContainText('v4 · 300 席');
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await page.keyboard.press('Escape');
  expect(await read()).toEqual(original);
  expect(await read('/rules')).toEqual(rules);
}
