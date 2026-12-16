import { expect, test } from '@playwright/test';
import { estimateBuiltinLayout, suggestBuiltinRoom } from '../src/seating/builtin-room';
import { pickOption } from './helpers';

test.skip(process.env.SEATING_RULE_LIVE_E2E !== '1', '仅在隔离 MySQL 合成活动上运行');

test('首次登录从内置场景调参、保留名单、创建和发布', async ({page,request},info) => {
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  const field = (label:string) => page.getByLabel(label,{exact:true});
  const api = async (path:string) => {
    const response = await request.get('/api/v2/events' + path,{headers});
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const before = await api('');
  const errors:string[] = [];
  page.on('pageerror',error => errors.push(error.message));
  await page.setViewportSize({width:1200,height:650});
  await page.goto('/venue');
  await field('服务账户').fill('editor');
  await field('服务密码').fill('editor-local');
  await button('连接会场服务').click();
  await button('活动模板').press('Enter');
  await field('预计人数').fill('24');
  await button('选择内置场景').click();
  await expect(page.getByRole('button',{name:/圆桌宴会/})).toBeFocused();
  await expect(field('目标人数')).toHaveValue('24');
  const banquet = page.getByRole('button',{name:/圆桌宴会/});
  const workshop = page.getByRole('button',{name:/分组研讨/});
  await expect(banquet).toContainText('余 6 席');
  await expect(workshop).toContainText('席数匹配');
  await expect(page.getByRole('button',{name:/课桌培训/})).toContainText('4 组 · 24 席');
  await field('目标人数').fill('');
  await expect(page.getByText('暂无法估算')).toHaveCount(3);
  await field('目标人数').fill('24');
  await expect(button('预览布局并填写名单')).toBeDisabled();
  await pickOption(page,'创建权限所在活动','百人案例 · 圆桌宴会厅 (120席)');
  await page.getByRole('button',{name:/分组研讨/}).click();
  const preview = button('预览布局并填写名单');
  await expect(preview).toBeInViewport({ratio:1});
  await page.screenshot({path:info.outputPath('builtin-settings.jpg'),animations:'disabled'});
  await expect(field('房间宽度（米）')).toHaveValue('19');
  await expect(field('房间进深（米）')).toHaveValue('8');
  await pickOption(page,'每组席数','6 席');
  await field('VIP 前排桌组数').fill('3');
  await page.getByText('同部门尽量聚拢',{exact:true}).click();
  await banquet.press('Enter');
  await expect(field('VIP 前排桌组数')).toHaveValue('2');
  await workshop.press('Enter');
  await expect(workshop).toContainText('4 组 · 24 席');
  await expect(workshop).toContainText('VIP 前排 3 组');
  await expect(workshop).not.toContainText('同部门聚拢');
  await expect(field('VIP 前排桌组数')).toHaveValue('3');
  await pickOption(page,'每组席数','8 席');
  await field('VIP 前排桌组数').fill('0');
  await page.getByText('同部门尽量聚拢',{exact:true}).click();
  await field('房间宽度（米）').fill('19.5');
  await expect(banquet).toContainText('余 6 席');
  await expect(page.getByRole('button',{name:/课桌培训/})).toContainText('缺 24 席');
  await page.screenshot({path:info.outputPath('compare-manual.jpg'),animations:'disabled'});
  await field('房间宽度（米）').fill('26.5');
  await field('目标人数').fill('48');
  await pickOption(page,'布局密度','宽松');
  await expect(field('房间宽度（米）')).toHaveValue('26.5');
  await expect(field('房间进深（米）')).toHaveValue('8');
  await page.getByRole('button',{name:/课桌培训/}).click();
  await expect(field('房间宽度（米）')).toHaveValue('26.5');
  await expect(page.getByText(/手动尺寸的容量请预览核对/)).toBeVisible();
  await page.getByRole('button',{name:/分组研讨/}).click();
  await button('恢复推荐尺寸').press('Enter');
  await expect(field('房间宽度（米）')).toBeFocused();
  await expect(field('房间进深（米）')).not.toHaveValue('8');
  await field('目标人数').fill('24');
  await pickOption(page,'布局密度','均衡');
  await preview.click();
  await expect(page.getByRole('heading',{name:'分组研讨 · v2'})).toBeFocused();
  await expect(page.getByText(/3 个桌组 · 24 席/)).toBeVisible();
  await field('新活动名称').fill('本场宴会');
  const people = Array.from({length:24},(_,i) => [i+1,'嘉宾'+(i+1),'部门'+(i%3)].join('\t')).join('\n');
  await field('本场名单').fill(people);
  await button('返回调整参数').press('Enter');
  await expect(preview).toBeFocused();
  await page.getByRole('button',{name:/课桌培训/}).click();
  await expect(field('每组席数')).toHaveCount(0);
  await preview.click();
  await expect(page.getByRole('heading',{name:'课桌培训 · v2'})).toBeFocused();
  await expect(field('本场名单')).toHaveValue(people);
  await button('返回调整参数').click();
  await page.getByRole('button',{name:/圆桌宴会/}).click();
  await field('目标人数').fill('8');
  await expect(field('VIP 前排桌组数')).toHaveValue('1');
  await field('目标人数').fill('24');
  await expect(field('VIP 前排桌组数')).toHaveValue('2');
  await field('房间宽度（米）').fill('2');
  await preview.click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeFocused();
  await field('房间宽度（米）').fill('24');
  await field('房间进深（米）').fill('18');
  await pickOption(page,'每组席数','8 席');
  await field('VIP 前排桌组数').fill('1');
  await page.setViewportSize({width:1280,height:720});
  const reply = page.waitForResponse('**/builtin/preview');
  await preview.click();
  const candidate = await (await reply).json();
  await expect(page.getByRole('heading',{name:'圆桌宴会 · v2'})).toBeFocused();
  await expect(field('新活动名称')).toHaveValue('本场宴会');
  await expect(field('本场名单')).toHaveValue(people);
  await expect(button('检查本场配置')).toBeInViewport({ratio:1});
  await page.screenshot({path:info.outputPath('builtin-preview.jpg'),animations:'disabled'});
  await page.getByText('划定本场分区',{exact:true}).click();
  await field('分区名').fill('主宾区');
  const tables = candidate.document.entities.filter((item:{anchors:unknown[]}) => item.anchors.length);
  await pickOption(page,'起点桌台',tables[0].name);
  await pickOption(page,'终点桌台',tables[1].name);
  await button('加入候选分区').click();
  await button('检查本场配置').click();
  await expect(page.getByText('本地预检 · 0 项阻断')).toBeVisible();
  expect(await api('')).toEqual(before);
  const attempts:string[] = [];
  let event = '';
  await page.route('**/builtin/create',async route => {
    attempts.push(route.request().postData()!);
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({response});
    event = '/' + (await response.json()).eventId;
    if (attempts.length === 1) return route.abort('failed');
    await route.fulfill({response});
  });
  await button('创建活动并应用').click();
  await button('重试原请求').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  const plans = await api(event+'/plans');
  expect(plans).toHaveLength(1);
  const plan = await api(event+'/plans/'+plans[0].planId);
  expect(plan.document).toEqual({...candidate.document,features:JSON.parse(attempts[0]).candidate.zones});
  expect(plan.document.features[0].name).toBe('主宾区');
  expect(plan.assignments).toEqual([]);
  await button('试排预览').click();
  await button('确认应用').click();
  await page.getByRole('button',{name:/3. 排座与发布 24\/24/}).click();
  await button('发布不可变排座版本').click();
  if (await button('确认仍然发布').isVisible()) await button('确认仍然发布').click();
  await expect(page.getByText(/查座使用 v1/)).toBeVisible();
  const release = await api(event+'/releases/active');
  expect(release.ruleBasis.ruleSet).toEqual(candidate.rules);
  expect(release.assignments).toHaveLength(24);
  expect(new Set(release.assignments.map((row:{seatId:string})=>row.seatId)).size).toBe(24);
  expect(errors).toEqual([]);
  await page.screenshot({path:info.outputPath('builtin-release.jpg'),animations:'disabled'});
});

test('300 人内置布局预览、取消和返回个人模板不写活动', async ({page,request},info) => {
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  const read = async () => (await request.get('/api/v2/events',{headers})).json();
  const before = await read();
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  await page.setViewportSize({width:1280,height:720});
  await page.goto('/venue');
  await page.getByLabel('服务账户',{exact:true}).fill('editor');
  await page.getByLabel('服务密码',{exact:true}).fill('editor-local');
  await button('连接会场服务').click();
  await pickOption(page,'当前活动','百人案例 · 圆桌宴会厅 (120席)');
  await button('活动模板').click();
  await page.getByLabel('预计人数',{exact:true}).fill('300');
  await button('选择内置场景').click();
  await page.getByLabel('房间宽度（米）',{exact:true}).fill('48');
  await page.getByLabel('房间进深（米）',{exact:true}).fill('42');
  await page.getByLabel('VIP 前排桌组数').fill('0');
  await page.getByText('同部门尽量聚拢',{exact:true}).click();
  await button('预览布局并填写名单').click();
  await expect(page.getByText(/30 个桌组 · 300 席/)).toBeVisible();
  await expect(page.getByText(/不预设排座偏好/)).toBeVisible();
  await page.screenshot({path:info.outputPath('builtin-300.jpg'),animations:'disabled'});
  await button('返回调整参数').press('Enter');
  await button('返回我的模板').press('Enter');
  await expect(button('选择内置场景')).toBeFocused();
  await expect(page.getByLabel('预计人数',{exact:true})).toHaveValue('300');
  await page.keyboard.press('Escape');
  await expect(button('活动模板')).toBeFocused();
  expect(await read()).toEqual(before);
});

for (const [scenario,count,kind,manual] of [
  ['分组研讨',24,'LONG_TABLE',false],['课桌培训',24,'CLASSROOM',false],['圆桌宴会',300,'ROUND_TABLE',false],
  ['分组研讨',24,'LONG_TABLE',true],['课桌培训',54,'CLASSROOM',true],['圆桌宴会',30,'ROUND_TABLE',true],
] as const) {
  test('内置场景发布核对 ' + scenario + ' · ' + count + (manual ? ' 手动大场地' : ''), async ({page,request},info) => {
    const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
    const button = (name:string) => page.getByRole('button',{name,exact:true});
    const field = (label:string) => page.getByLabel(label,{exact:true});
    const read = async (path:string) => {
      const response = await request.get(path,{headers});
      expect(response.ok()).toBe(true);
      return response.json();
    };
    await page.setViewportSize({width:1280,height:720});
    await page.goto('/venue');
    await field('服务账户').fill('editor');
    await field('服务密码').fill('editor-local');
    await button('连接会场服务').click();
    await button('活动模板').click();
    await button('选择内置场景').click();
    await pickOption(page,'创建权限所在活动','百人案例 · 圆桌宴会厅 (120席)');
    await page.getByRole('button',{name:new RegExp(scenario)}).click();
    await field('目标人数').fill(String(count));
    await expect(page.getByText('自动推荐',{exact:true})).toBeVisible();
    if (manual) {
      await field('房间宽度（米）').fill('48');
      await field('房间进深（米）').fill('42');
    }
    const preview = page.waitForResponse('**/builtin/preview');
    await button('预览布局并填写名单').click();
    const scene = await (await preview).json();
    const groups = scene.document.entities.filter((item:{anchors:unknown[]})=>item.anchors.length);
    expect(groups.every((table:{kind:string})=>table.kind===kind)).toBe(true);
    expect(scene.template.version).toBe(2);
    if (manual) expect(scene.document.room).toMatchObject({width:48,depth:42});
    if (kind !== 'ROUND_TABLE') {
      await expect(page.getByText(/按排居中/)).toBeVisible();
      const rows = new Map<number,number[]>();
      for (const {x,z} of groups) rows.set(z,[...(rows.get(z) ?? []),x]);
      for (const xs of rows.values()) {
        expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(scene.document.room.width);
      }
    } else if (manual) {
      await expect(page.getByText(/中央留过道/)).toBeVisible();
      expect(groups.map((table:{x:number}) => table.x)).toEqual([17.8,21.8,26.2]);
    }
    const seats = groups.flatMap((table:{anchors:{seatId:string}[]})=>table.anchors.map(a=>a.seatId));
    expect(seats).toHaveLength(count);
    await field('新活动名称').fill(scenario + ' · 核对');
    await field('本场名单').fill(Array.from({length:count},(_,i) =>
      [i+1,'参会人'+(i+1),'部门'+(i%3),'',i<3?'VIP':''].join('\t')).join('\n'));
    await button('检查本场配置').click();
    // 故意延迟规则读取，覆盖进入新活动时初始建议抢跑、候选被迟到响应撤销的窗口。
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    await page.route('**/plans/*/rules',async route => {
      await pending;
      if (kind === 'LONG_TABLE') return route.abort('failed');
      await route.continue();
    }, {times:1});
    const created = page.waitForResponse('**/builtin/create');
    await button('创建活动并应用').click();
    const result = await (await created).json();
    const root = '/api/v2/events/' + result.eventId;
    const planPath = root + '/plans/' + result.planId;
    const initial = await read(planPath);
    expect(initial.document).toEqual(scene.document);
    expect(initial.assignments).toEqual([]);
    await expect(page.getByText(/正在读取「初始排座」的规则/)).toBeVisible();
    await expect(button('试排预览')).toBeDisabled();
    await expect(page.locator('.rule-card')).toHaveCount(0);
    finish();
    if (kind === 'LONG_TABLE') {
      await expect(button('重新读取规则版本')).toBeVisible();
      await expect(button('试排预览')).toBeDisabled();
      await button('重新读取规则版本').click();
    }
    await expect(page.locator('.rule-card')).toHaveCount(scene.rules.rules.length);
    const focus = button('聚焦桌席');
    const canvas = page.locator('.seating-canvas-host:visible .room-canvas');
    const dots = canvas.locator('.seat-node .seat-dot');
    if (manual && kind === 'LONG_TABLE') {
      await focus.press('Enter');
      await expect(canvas).toBeFocused();
      await expect(dots).toHaveCount(count);
      await page.screenshot({path:info.outputPath('focus-rules.jpg'),animations:'disabled'});
      await button('适应全场').click();
      await expect(canvas.locator('.zoom-value')).toHaveText('100%');
    }
    await button('试排预览').click();
    await button('确认应用').click();
    await page.getByRole('button',{name:new RegExp('3. 排座与发布 ' + count + '/' + count)}).click();
    await button('发布不可变排座版本').click();
    if (await button('确认仍然发布').isVisible()) await button('确认仍然发布').click();
    await expect(page.getByText(/查座使用 v1/)).toBeVisible();
    const published = await read(root+'/releases/active');
    const plan = await read(planPath);
    expect(published.ruleBasis.ruleSet).toEqual(scene.rules);
    expect(published.assignments).toHaveLength(count);
    expect(published.assignments).toEqual(expect.arrayContaining(plan.assignments));
    expect(published.assignments.map((a:{seatId:string})=>a.seatId).sort()).toEqual(seats.sort());
    expect(published.assignments.map((a:{personId:string})=>a.personId).sort())
      .toEqual(initial.people.map((person:{personId:string})=>person.personId).sort());
    await page.screenshot({path:info.outputPath('release-'+kind+'.jpg'),animations:'disabled'});
    if (manual) {
      const before = await dots.first().boundingBox();
      await focus.click();
      await expect(dots).toHaveCount(count);
      await expect.poll(async () => (await dots.first().boundingBox())!.width).toBeGreaterThan(before!.width);
      expect(await dots.evaluateAll(nodes => nodes.every(node => {
        const b = node.getBoundingClientRect();
        return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.closest('.seat-node') === node.closest('.seat-node');
      }))).toBe(true);
      await page.screenshot({path:info.outputPath('focus-'+kind+'.jpg'),animations:'disabled'});
      await button('适应全场').press('Enter');
      await expect(canvas.locator('.zoom-value')).toHaveText('100%');
      expect(await read(planPath)).toEqual(plan);
    }
  });
}

test('三种密度下推荐尺寸与真实服务的排数、组数、席数一致', async ({request}) => {
  const headers = {Authorization:'Basic ' + Buffer.from('editor:editor-local').toString('base64')};
  for (const scenario of ['WORKSHOP','CLASSROOM','BANQUET'] as const) {
    for (const density of ['COMPACT','BALANCED','SPACIOUS'] as const) {
      for (const groupSize of scenario === 'CLASSROOM' ? [0] : [6,8,10,12]) {
        for (const attendance of [2,25,120]) {
          const suggestion = suggestBuiltinRoom(scenario,attendance,groupSize,density)!;
          const data = {version:2,scenario,density,groupSize,attendance,width:suggestion.width,
            depth:suggestion.depth,frontGroups:1,cluster:true};
          const response = await request.post('/api/v2/events/showcase-100/event-templates/builtin/preview',{headers,data});
          const label = JSON.stringify(data);
          const card = estimateBuiltinLayout(scenario,attendance,groupSize,density);
          expect(card,label).toMatchObject({seats:suggestion.seats,groups:suggestion.groups,rows:suggestion.rows});
          expect(response.ok(),label).toBe(true);
          const scene = await response.json();
          const tables = scene.document.entities.filter((e:{anchors:unknown[]}) => e.anchors.length);
          expect(tables,label).toHaveLength(suggestion.groups);
          expect(new Set(tables.map((e:{z:number}) => e.z)).size,label).toBe(suggestion.rows);
          expect(tables.flatMap((e:{anchors:unknown[]}) => e.anchors),label).toHaveLength(suggestion.seats);
        }
      }
    }
  }
});
