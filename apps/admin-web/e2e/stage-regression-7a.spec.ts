import { expect, test } from '@playwright/test';
import type { PlanState } from '../src/seating/seating-types';
import { pickOption } from './helpers';

test.skip(process.env.SEATING_RULE_LIVE_E2E !== '1', '仅在隔离 MySQL 合成活动上运行 7A 阶段回归');

/**
 * 7A 阶段可重复合成场景基线：
 * 用同一份 120 席活动名单（showcase-100），分别从「空白」「内置场景」「个人模板」起步，
 * 走完规则配置 -> 首次可用试排 -> 确认应用 -> 发布的完整闭环，并记录耗时、手工映射与回退次数。
 * 注：此数据为 Playwright 自动化合成场景基线，不代替真实运营人员试用结论。
 */
test('7A 同名单三种起点（空白/内置场景/个人模板）建场试排与发布基线', async ({ page, request }, info) => {
  test.setTimeout(90000);
  const eventId = 'showcase-100';
  const eventRoot = `/api/v2/events/${eventId}`;
  const auth = 'Basic ' + Buffer.from('editor:editor-local').toString('base64');
  const headers = { Authorization: auth };

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/seating-rules');
  await page.getByLabel('服务账户', { exact: true }).fill('editor');
  await page.getByLabel('服务密码', { exact: true }).fill('editor-local');
  await page.getByRole('button', { name: '连接会场服务' }).click();
  await pickOption(page, '当前活动', '百人案例 · 圆桌宴会厅 (120席)');

  const btn = (name: string) => page.getByRole('button', { name, exact: true });
  const metrics: { origin: string; firstTrialMs: number; manualMappings: number; rollbacks: number; assigned: number }[] = [];

  // 1. 空白起点：新建无规则空方案 -> 手工添加规则并试排 -> 应用 -> 发布
  {
    const id = crypto.randomUUID();
    const name = '7A空白-' + id.slice(0, 6);
    const created = await request.post(`${eventRoot}/plans?carryOverAssignments=false`, {
      headers: { ...headers, 'Idempotency-Key': id },
      data: { commandId: id, planId: id, draftId: 'draft-case-100', name },
    });
    expect(created.status()).toBe(201);
    await page.getByRole('button', { name: /3. 排座与发布/ }).click();
    const refreshBtn = btn('刷新');
    await expect(refreshBtn).toBeEnabled();
    await refreshBtn.click();
    await expect(refreshBtn).toBeEnabled();
    await page.getByRole('button', { name: /2. 规则编排/ }).click();
    await page.getByRole('combobox', { name: '选择排座方案', exact: true })
      .locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();
    await page.locator('.el-select__popper[aria-hidden="false"]').getByRole('option', { name: new RegExp(name) }).click();

    await expect(btn('试排预览')).toBeEnabled();
    const start = Date.now();
    if (await btn('清空').isEnabled()) {
      await btn('清空').click();
      await btn('确认清空').click();
    }
    await page.getByRole('button', { name: /添加VIP 前排/ }).click();
    await page.getByRole('button', { name: /添加同组聚拢/ }).click();
    await expect(page.getByText(/已自动保存 r/)).toBeVisible();
    await btn('试排预览').click();
    const preview = page.getByRole('region', { name: '规则试排差异预览' });
    await expect(preview).toContainText('新排 116 人');
    const firstTrialMs = Date.now() - start;

    await btn('应用并去排座 →').click();
    await page.getByPlaceholder('发布版本名称（如：会前终版）').fill('7A空白终版-' + id.slice(0, 4));
    if (await btn('核对并切换发布方案').isVisible()) {
      await btn('核对并切换发布方案').click();
      await btn('确认切换并发布').click();
    } else {
      await btn('发布不可变排座版本').click();
      if (await btn('确认仍然发布').isVisible()) await btn('确认仍然发布').click();
    }
    await expect(page.getByText(/已发布不可变排座版本/)).toBeVisible();
    const planState: PlanState = await (await request.get(`${eventRoot}/plans/${id}`, { headers })).json();
    expect(planState.assignments).toHaveLength(116);
    metrics.push({ origin: '空白起点', firstTrialMs, manualMappings: 2, rollbacks: 0, assigned: planState.assignments.length });
  }

  // 2. 内置场景起点：应用内置「部门聚拢型」场景预设 -> 试排 -> 应用 -> 保存个人组合模板供第 3 步复用
  const presetName = '7A个人模板-' + crypto.randomUUID().slice(0, 6);
  {
    const id = crypto.randomUUID();
    const name = '7A内置-' + id.slice(0, 6);
    const created = await request.post(`${eventRoot}/plans?carryOverAssignments=false`, {
      headers: { ...headers, 'Idempotency-Key': id },
      data: { commandId: id, planId: id, draftId: 'draft-case-100', name },
    });
    expect(created.status()).toBe(201);
    await btn('刷新').click();
    await expect(btn('刷新')).toBeEnabled();
    await page.getByRole('button', { name: /2. 规则编排/ }).click();
    await page.getByRole('combobox', { name: '选择排座方案', exact: true })
      .locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();
    await page.locator('.el-select__popper[aria-hidden="false"]').getByRole('option', { name: new RegExp(name) }).click();

    await expect(btn('试排预览')).toBeEnabled();
    const start = Date.now();
    await btn('部门聚拢型').click();
    await btn('确认套用').click();
    await expect(page.getByText(/已自动保存 r/)).toBeVisible();
    await btn('试排预览').click();
    const preview = page.getByRole('region', { name: '规则试排差异预览' });
    await expect(preview).toContainText('新排 116 人');
    const firstTrialMs = Date.now() - start;

    await btn('确认应用').click();
    await expect(preview).toHaveCount(0);

    // 保存为个人组合模板
    await btn('我的规则预设').click();
    await btn('保存当前规则为预设').click();
    await page.getByLabel('预设名称').fill(presetName);
    await btn('保存为 v1').click();
    await expect(page.getByRole('dialog').locator('.version').filter({ hasText: presetName + ' · v1' })).toBeVisible();
    await btn('关闭').click();

    const planState: PlanState = await (await request.get(`${eventRoot}/plans/${id}`, { headers })).json();
    expect(planState.assignments).toHaveLength(116);
    metrics.push({ origin: '内置场景', firstTrialMs, manualMappings: 0, rollbacks: 0, assigned: planState.assignments.length });
  }

  // 3. 个人模板起点：新方案打开个人模板库并应用 -> 试排 -> 应用 -> 发布
  {
    const id = crypto.randomUUID();
    const name = '7A个人-' + id.slice(0, 6);
    const created = await request.post(`${eventRoot}/plans?carryOverAssignments=false`, {
      headers: { ...headers, 'Idempotency-Key': id },
      data: { commandId: id, planId: id, draftId: 'draft-case-100', name },
    });
    expect(created.status()).toBe(201);
    await page.getByRole('button', { name: /3. 排座与发布/ }).click();
    await btn('刷新').click();
    await expect(btn('刷新')).toBeEnabled();
    await page.getByRole('button', { name: /2. 规则编排/ }).click();
    await page.getByRole('combobox', { name: '选择排座方案', exact: true })
      .locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();
    await page.locator('.el-select__popper[aria-hidden="false"]').getByRole('option', { name: new RegExp(name) }).click();

    await expect(btn('试排预览')).toBeEnabled();
    const start = Date.now();
    await btn('我的规则预设').click();
    await page.getByRole('dialog').locator('.version').filter({ hasText: presetName + ' · v1' }).getByRole('button', { name: '查看差异' }).click();
    await btn('确认套用').click();
    await expect(page.getByText(/已自动保存 r/)).toBeVisible();
    await btn('试排预览').click();
    const preview = page.getByRole('region', { name: '规则试排差异预览' });
    await expect(preview).toContainText('新排 116 人');
    const firstTrialMs = Date.now() - start;

    await btn('应用并去排座 →').click();
    await page.getByPlaceholder('发布版本名称（如：会前终版）').fill('7A个人终版-' + id.slice(0, 4));
    if (await btn('核对并切换发布方案').isVisible()) {
      await btn('核对并切换发布方案').click();
      await btn('确认切换并发布').click();
    } else {
      await btn('发布不可变排座版本').click();
      if (await btn('确认仍然发布').isVisible()) await btn('确认仍然发布').click();
    }
    await expect(page.getByText(/已发布不可变排座版本/)).toBeVisible();
    await page.screenshot({ path: info.outputPath('stage-7a-complete.jpg'), animations: 'disabled' });

    const planState: PlanState = await (await request.get(`${eventRoot}/plans/${id}`, { headers })).json();
    expect(planState.assignments).toHaveLength(116);
    metrics.push({ origin: '个人模板', firstTrialMs, manualMappings: 0, rollbacks: 0, assigned: planState.assignments.length });
  }

  console.log('7A_BASELINE_METRICS=' + JSON.stringify(metrics));
  expect(metrics).toHaveLength(3);
});
