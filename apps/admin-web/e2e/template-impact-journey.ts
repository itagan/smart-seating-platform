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
  await expect(impact).toContainText('固定来源 v2');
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
  await impact.getByRole('checkbox',{name:'只看锁定'}).press('Space');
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
  const start = impact.getByRole('button',{name:'编排迁移候选'});
  const candidate = page.getByRole('region',{name:/迁移候选 ·/});
  const action = (name:string) => candidate.getByRole('button',{name,exact:true});
  const statuses:number[] = [];
  page.on('response',reply => {
    if (/template-impact\/(preview|review|apply)$/.test(reply.url())) statuses.push(reply.status());
  });
  await page.setViewportSize({width:1280,height:720});
  await start.press('Enter');
  await expect(candidate.getByRole('heading')).toBeFocused();
  await action('会场全部跟随新版').click();
  await action('检查候选会场').click();
  await expect(candidate.getByRole('alert')).toContainText('已锁定');
  await expect(candidate.getByRole('alert')).toBeFocused();
  expect(statuses).toEqual([422]);
  await expect(action('退出候选')).toBeInViewport({ratio:1});
  await page.screenshot({path:info.outputPath('migration-lock.jpg'),animations:'disabled'});
  await candidate.locator('tbody tr').first().getByRole('checkbox').press('Space');
  await action('检查候选会场').click();
  await expect(candidate.getByRole('alert')).toContainText('名单 300 人');
  await action('全部保留本场').click();
  await action('检查候选会场').click();
  await expect(candidate).toContainText('保持原席 300 人');
  await candidate.getByRole('checkbox',{name:/本场调整的嘉宾区/}).press('Space');
  await action('检查迁移候选').click();
  await expect(candidate).toContainText('规则 1 条');
  await action('返回修改').click();
  await expect(candidate.getByRole('checkbox',{name:/本场调整的嘉宾区/})).toBeChecked();
  await action('退出候选').press('Enter');
  await expect(start).toBeFocused();
  await impact.getByRole('button',{name:'刷新至最新版本'}).click();
  await expect(impact).toContainText('v4 · 300 席');
  await expect(impact).toContainText('需复核座次 · 0 席');
  await start.click();
  await action('会场全部跟随新版').click();
  await action('检查候选会场').click();
  await expect(candidate).toContainText('保持原席 300 人');
  await candidate.getByRole('checkbox',{name:/主持人席/}).press('Space');
  await action('检查迁移候选').click();
  await expect(candidate.getByRole('alert')).toContainText('请补齐 2 项映射');
  await action('定位下一项').press('Enter');
  await expect(candidate.getByRole('combobox',{name:'主持人席 · 指定人员'})).toBeFocused();
  await pickOption(page,'主持人席 · 指定人员','嘉宾1 · 1');
  await expect(candidate.getByRole('status')).toContainText('待指定 1 项');
  await action('定位下一项').press('Enter');
  const fixed = candidate.getByRole('combobox',{name:'主持人席 · 固定席'});
  await expect(fixed).toBeFocused();
  await expect(action('检查迁移候选')).toBeInViewport({ratio:1});
  await page.screenshot({path:info.outputPath('migration-locate.jpg'),animations:'disabled'});
  await pickOption(page,'主持人席 · 固定席','T02 · T02-02');
  await action('检查迁移候选').click();
  await expect(candidate).toContainText('存在阻断');
  await expect(candidate).toContainText('指定人员已锁定');
  await expect(action('应用为新方案')).toBeDisabled();
  await expect(action('修改主持人席 · 固定席')).toBeInViewport();
  await page.screenshot({path:info.outputPath('migration-repair.jpg'),animations:'disabled'});
  await action('修改主持人席 · 固定席').press('Enter');
  await expect(fixed).toBeFocused();
  await expect(action('应用为新方案')).toHaveCount(0);
  await expect(candidate).toContainText('嘉宾1 · 1');
  await pickOption(page,'主持人席 · 固定席','T02 · T02-01');
  await page.setViewportSize({width:1440,height:900});
  await page.screenshot({path:info.outputPath('migration-map.jpg'),animations:'disabled'});
  await action('检查迁移候选').click();
  await expect(candidate).toContainText('服务端检查未发现阻断');
  await expect(candidate).toContainText('保持原席 300 人 · 换座 0 人');
  await expect(candidate).toContainText('嘉宾1 · 1 → 固定 T02·T02-01');
  await expect(candidate).toContainText('嘉宾1 · 1 → 仅限 本场嘉宾区');
  await page.screenshot({path:info.outputPath('migration-review.jpg'),animations:'disabled'});
  await action('应用为新方案').click();
  const confirmation = page.getByRole('region',{name:'确认应用到新方案'});
  await expect(confirmation.getByRole('heading')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(action('应用为新方案')).toBeFocused();
  await action('应用为新方案').press('Enter');
  await page.route('**/template-impact/apply',route => {
    const data = route.request().postDataJSON();
    return route.continue({postData:JSON.stringify({...data,fingerprint:'0'.repeat(64)})});
  },{times:1});
  await confirmation.getByRole('button',{name:'确认创建并打开'}).click();
  await expect(confirmation.getByRole('alert')).toBeFocused();
  await expect(confirmation.getByRole('alert')).toContainText('已变化');
  await confirmation.getByRole('button',{name:'重新读取升级影响'}).press('Enter');
  await expect(impact).toContainText('v4 · 300 席');
  // 模拟旧标签页携带的上一次修订，由真实接口判定过期。重读应留在选定的 v3。
  await pickOption(page,'对照组合版本','对照 v3');
  await expect(impact).toContainText('v3 · 10 席');
  await start.click();
  await page.route('**/template-impact/preview',route => {
    const data = route.request().postDataJSON();
    return route.continue({postData:JSON.stringify({...data,planRevision:data.planRevision-1})});
  },{times:1});
  await action('检查候选会场').click();
  await expect(candidate.getByRole('alert')).toBeFocused();
  await expect(candidate.getByRole('alert')).toContainText('已变化');
  await action('重新读取升级影响').press('Enter');
  await expect(impact).toContainText('v3 · 10 席');
  await expect(impact.getByRole('heading')).toBeFocused();
  expect(statuses).toEqual([422,200,200,200,200,200,200,409,409]);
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

/** 新场馆替换一张同号桌，满座时释放一个去向再交换两人，预览前后保持原方案。 */
export async function checkRelocation(page:Page, info:TestInfo, target:string, headers:Record<string,string>) {
  const read = async () => (await page.request.get(target,{headers})).json();
  const before = await read();
  await page.getByRole('button',{name:'直接打开我的活动模板'}).click();
  await page.getByRole('button',{name:'查看本场升级影响'}).click();
  await page.getByRole('button',{name:'编排迁移候选'}).click();
  const panel = page.getByRole('region',{name:/迁移候选 ·/});
  const button = (name:string) => panel.getByRole('button',{name,exact:true});
  await expect(panel).toContainText('v2 → v5');
  for (const name of ['T01 · 10 席 → 移除','不新增 → T01 · 10 席']) {
    await panel.getByRole('checkbox',{name,exact:true}).press('Space');
  }
  await button('检查候选会场').click();
  await expect(panel).toContainText('保持原席 290 人 · 待选新席 10 人');
  const rows = panel.getByRole('combobox',{name:/的新席位$/});
  async function assign(index:number, number:number) {
    const label = await rows.nth(index).getAttribute('aria-label');
    await pickOption(page,label!, 'T01 · T01-' + String(number).padStart(2,'0'));
  }
  for (let i=0;i<6;i++) await assign(i,i+1);
  await button('下一页').click();
  for (let i=0;i<4;i++) await assign(i,i+7);
  await expect(panel).toContainText('待选新席 0 人');
  await panel.getByRole('button',{name:/^清除.*的新席$/}).first().press('Enter');
  await expect(rows.first()).toBeFocused();
  await expect(panel).toContainText('待选新席 1 人');
  await page.screenshot({path:info.outputPath('migration-move.jpg'),animations:'disabled'});
  await assign(1,7);
  await assign(0,8);
  await panel.getByLabel('新会场与方案名称').fill('分区会议 · 复核方案');
  const checked = page.waitForResponse(r => r.url().endsWith('/template-impact/review'));
  await button('检查迁移候选').click();
  await expect(panel).toContainText('服务端检查未发现阻断');
  await expect(panel).toContainText('保持原席 290 人 · 换座 10 人');
  await expect(panel.getByText('换座明细')).toBeVisible();
  const preview = (await (await checked).json()).preview;
  await page.setViewportSize({width:1280,height:720});
  await button('应用为新方案').click();
  const confirmation = page.getByRole('region',{name:'确认应用到新方案'});
  const submit = confirmation.getByRole('button',{name:'确认创建并打开'});
  await expect(submit).toBeInViewport({ratio:1});
  await expect(confirmation).toContainText('保持原席 290 人 · 换座 10 人');
  await page.screenshot({path:info.outputPath('migration-confirm.jpg'),animations:'disabled'});
  const attempts:string[] = [];
  page.on('request',req => {
    if (req.url().endsWith('/template-impact/apply')) attempts.push(req.postData()!);
  });
  // 首次实际落库后丢掉响应。随后模拟重新打开方案失败，第二次恢复只能读取。
  await page.route('**/template-impact/apply',async route => {
    const response = await route.fetch();
    expect(response.status(),await response.text()).toBe(200);
    await route.abort('failed');
  },{times:1});
  await submit.press('Enter');
  await expect(confirmation.getByRole('alert')).toContainText('尚未收到创建回执');
  await expect(confirmation.getByRole('alert')).toBeFocused();
  await page.screenshot({path:info.outputPath('migration-retry.jpg'),animations:'disabled'});
  await page.route('**/plans',route => route.abort('failed'),{times:1});
  const returned = page.waitForResponse(r => r.url().endsWith('/template-impact/apply'));
  await confirmation.getByRole('button',{name:'重试原命令'}).press('Enter');
  const receipt = await (await returned).json();
  await expect(confirmation.getByRole('alert')).toContainText('方案已创建，打开失败');
  await confirmation.getByRole('button',{name:'打开已创建方案'}).click();
  await expect(confirmation).toBeHidden();
  await expect(page.getByText(/已创建并打开「分区会议 · 复核方案」/)).toBeVisible();
  await expect(page.getByText('已自动保存 r1',{exact:true})).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toBe(attempts[0]);
  const plans = target.split('/plans/')[0] + '/plans';
  const list = await (await page.request.get(plans,{headers})).json();
  expect(list).toHaveLength(2);
  const migrated = await (await page.request.get(plans + '/' + receipt.planId,{headers})).json();
  expect(migrated.document.entities).toEqual(preview.document.entities);
  expect(migrated.seatStates).toEqual(before.seatStates);
  const pairs = (items:{seatId:string}[]) => [...items].sort((a,b) => a.seatId.localeCompare(b.seatId));
  expect(pairs(migrated.assignments)).toEqual(pairs(preview.assignments));
  expect(await read()).toEqual(before);
  return plans + '/' + receipt.planId;
}
