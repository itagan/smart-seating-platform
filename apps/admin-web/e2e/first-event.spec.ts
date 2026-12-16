import { expect, test } from '@playwright/test';

/** 专用空账号，授权旅程会消费一次首场资格。只在独立的空活动测试库中启用。 */
const mode = process.env.SEATING_FIRST_EVENT_E2E;
test.skip(mode !== 'denied' && mode !== 'granted','需指定隔离账号授权状态');

test('无活动账号核对授权并筹备首场', async ({page,request},info) => {
  const headers = {Authorization:'Basic ' + Buffer.from('outsider:outsider-local').toString('base64')};
  const events = async () => (await request.get('/api/v2/events',{headers})).json();
  expect(await events()).toEqual([]);
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  const field = (label:string) => page.getByLabel(label,{exact:true});
  await page.setViewportSize({width:1280,height:720});
  await page.goto('/');
  await field('服务账户').fill('outsider');
  await field('服务密码').fill('outsider-local');
  await page.route('**/api/v2/first-event', route => route.abort('failed'), {times:1});
  await button('连接会场服务').click();
  await expect(page.getByRole('alert')).toContainText('无法读取活动或首场权限');
  await button('重新检查权限').press('Enter');
  await expect(field('当前活动')).toHaveCount(0);
  if (mode === 'denied') {
    await expect(page.getByText(/请联系管理员/)).toBeVisible();
    await expect(button('选择内置场景')).toHaveCount(0);
    await page.screenshot({path:info.outputPath('first-denied.jpg'),animations:'disabled'});
    await button('退出').click();
    await expect(field('服务密码')).toBeVisible();
    return;
  }
  await expect(page.getByRole('heading',{name:'筹备第一场活动'})).toBeVisible();
  await page.screenshot({path:info.outputPath('first-start.jpg'),animations:'disabled'});
  await button('选择内置场景').press('Enter');
  await expect(field('创建权限所在活动')).toHaveCount(0);
  await button('返回首场引导').click();
  await expect(button('选择内置场景')).toBeFocused();
  await button('选择内置场景').press('Enter');
  await page.getByRole('button',{name:/分组研讨/}).click();
  await field('目标人数').fill('8');
  await page.screenshot({path:info.outputPath('first-settings.jpg'),animations:'disabled'});
  await button('预览布局并填写名单').click();
  expect(await events()).toEqual([]);
  await field('新活动名称').fill('首场研讨会');
  await field('本场名单').fill(Array.from({length:8},(_,i) => [i+1,'参会人'+(i+1),'研发部'].join('\t')).join('\n'));
  await button('检查本场配置').click();
  const keys:string[] = [];
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/first-event/create',async route => {
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length === 1) {
      await hold;
      const reply = await route.fetch();
      expect(reply.ok()).toBe(true);
      return route.abort('failed');
    }
    await route.continue();
  });
  await button('创建活动并应用').click();
  await expect(button('正在创建活动')).toBeDisabled();
  await expect(button('重试原请求')).toHaveCount(0);
  release();
  await expect(button('重试原请求')).toBeVisible();
  expect(await events()).toHaveLength(1);
  await page.route('**/events/*/scene-drafts',route => route.abort('failed'),{times:1});
  await button('重试原请求').click();
  await expect(button('进入已创建活动')).toBeVisible();
  await button('进入已创建活动').click();
  await expect(button('试排预览')).toBeEnabled();
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect(await events()).toHaveLength(1);
  const captions = page.locator('text[data-caption-seat-id][data-label-visible="true"]');
  await expect(captions).toHaveCount(8);
  await page.screenshot({path:info.outputPath('first-codes.jpg'),animations:'disabled'});
  await button('试排预览').click();
  await button('确认应用').click();
  await page.getByRole('button',{name:/3. 排座与发布 8\/8/}).click();
  await button('发布不可变排座版本').click();
  if (await button('确认仍然发布').isVisible()) await button('确认仍然发布').click();
  await expect(page.getByText(/查座使用 v1/)).toBeVisible();
  // 同一桌的空席号随采纳切换为姓名。适应全场及窗口往返后，姓名仍须对应实际命中对象。
  for (const [width,height] of [[1280,720],[1440,900],[1280,720]]) {
    await page.setViewportSize({width,height});
    await expect(page.locator('.zoom-value')).toHaveText('100%');
    await expect(captions).toHaveCount(8);
    await expect.poll(() => captions.evaluateAll(nodes => {
      const seats = Array.from(nodes[0]?.closest('svg')?.querySelectorAll('.seat-node') ?? []);
      const dots = seats.map(seat => seat.querySelector('.seat-dot')!.getBoundingClientRect());
      const texts = nodes.map(node => node.querySelector('tspan')!.getBoundingClientRect());
      return nodes.filter((node,i) => {
        const seat = seats.find(item => item.getAttribute('data-seat-id') === node.getAttribute('data-caption-seat-id'));
        const name = node.querySelector('tspan')!.textContent!;
        const box = texts[i];
        return !name.startsWith('参会人') || !seat?.getAttribute('aria-label')?.endsWith(' · ' + name)
          || dots.concat(texts.slice(i+1)).some(other => box.left < other.right + 2 && box.right > other.left - 2
            && box.top < other.bottom + 2 && box.bottom > other.top - 2);
      }).length;
    })).toBe(0);
  }
  await page.screenshot({path:info.outputPath('first-release.jpg'),animations:'disabled'});
});
