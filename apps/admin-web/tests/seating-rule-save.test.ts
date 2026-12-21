import { nextTick, ref } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import { useSeatingWorkspace } from '../src/seating/useSeatingWorkspace';
import { createDefaultRuleSetV1 } from '../src/seating/seating-rules';
import type { PlanState } from '../src/seating/seating-types';
import { scopedComposable } from './scoped-composable';

const createSession = scopedComposable(useSeatingWorkspace);

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status});
const initial = createDefaultRuleSetV1();
const revision = (n: number) => ({ruleSet: initial, ruleRevision: n});
const plan = (id: string) => ({ planId: id, planRevision: 1, people: [],
  document: {entities:[], features:[]}, assignments:[], seatStates:[] } as unknown as PlanState);

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('同一草稿串行保存；迟到回包不覆盖新输入或另一方案', async () => {
  vi.useFakeTimers();
  let finish!: (r: Response) => void;
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(revision(2)))
    .mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}))
    .mockResolvedValueOnce(reply(revision(7)));
  vi.stubGlobal('fetch', transport);
  const workspace = createSession({getAuth:()=>'local-fixture', eventId:ref('event'),
    canEdit:ref(true), active:ref(false)});
  workspace.activePlan.value = plan('A');
  await nextTick();
  workspace.updateRuleSetV1(initial);
  const pending = workspace.saveRuleSetToServer();
  await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
  workspace.updateRuleSetV1({schemaVersion:1, rules:[]});
  workspace.activePlan.value = plan('B');
  await nextTick();
  await vi.waitFor(() => expect(workspace.ruleSetRevision.value).toBe(7));
  finish(reply(revision(3)));
  await pending;
  expect(workspace.ruleSetRevision.value).toBe(7);
  workspace.activePlan.value = plan('A');
  await nextTick();
  expect(workspace.ruleSetRevision.value).toBe(3);
  expect(workspace.ruleSetV1.value.rules).toEqual([]);
  transport.mockResolvedValueOnce(reply({ruleSet:{schemaVersion:1,rules:[]},ruleRevision:4}));
  await workspace.saveRuleSetToServer();
  expect(JSON.parse(String(transport.mock.calls.at(-1)?.[1]?.body))).toMatchObject({baseRevision:3,ruleSet:{rules:[]}});
});

it('丢响应后以相同键和载荷重放，再保存更新后的内容', async () => {
  vi.useFakeTimers();
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(revision(0)))
    .mockRejectedValueOnce(new Error('响应丢失')).mockResolvedValueOnce(reply(revision(1)))
    .mockResolvedValueOnce(reply(revision(2)));
  vi.stubGlobal('fetch',transport);
  const workspace = createSession({getAuth:()=>'local-fixture', eventId:ref('event'),
    canEdit:ref(true), active:ref(false)});
  workspace.activePlan.value = plan('A');
  await nextTick();
  workspace.updateRuleSetV1(initial);
  expect(await workspace.saveRuleSetToServer()).toBe(false);
  workspace.updateRuleSetV1({schemaVersion:1,rules:[]});
  expect(await workspace.saveRuleSetToServer()).toBe(true);
  expect(transport.mock.calls[2][1]?.body).toBe(transport.mock.calls[1][1]?.body);
  expect(workspace.ruleSetRevision.value).toBe(2);
});

it('服务端空诊断与尚未校验分开，同方案换座后丢弃旧回包', async () => {
  let finish!: (r: Response) => void;
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(revision(1)))
    .mockResolvedValueOnce(reply({issues:[]}))
    .mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
  vi.stubGlobal('fetch',transport);
  const workspace = createSession({getAuth:()=>'local-fixture', eventId:ref('event'),
    canEdit:ref(true), active:ref(false)});
  workspace.activePlan.value = plan('A');
  await vi.waitFor(() => expect(workspace.ruleBaselineReady.value).toBe(true));
  expect(workspace.serverValidationIssues.value).toBeUndefined();
  await workspace.validateRuleSetOnServer();
  expect(workspace.serverValidationIssues.value).toEqual([]);
  const pending = workspace.validateRuleSetOnServer();
  workspace.activePlan.value = {...plan('A'),planRevision:2};
  finish(reply({issues:[{message:'旧冲突'}]}));
  expect(await pending).toBeUndefined();
  expect(workspace.serverValidationIssues.value).toBeUndefined();
});

it('模板切换活动期间不组合新活动与旧方案请求规则', async () => {
  const transport = vi.fn<typeof fetch>().mockImplementation(async () => reply(revision(1)));
  vi.stubGlobal('fetch',transport);
  const eventId = ref('source');
  const workspace = createSession({getAuth:()=>'local-fixture',eventId,canEdit:ref(true),active:ref(false)});
  workspace.activePlan.value = plan('A');
  await nextTick();
  eventId.value = 'target';
  await nextTick();
  expect(workspace.activePlan.value).toBeNull();
  workspace.activePlan.value = plan('B');
  await nextTick();
  expect(transport.mock.calls.map(([url]) => String(url))).toEqual([
    expect.stringContaining('/events/source/plans/A/rules'),
    expect.stringContaining('/events/target/plans/B/rules'),
  ]);
});

it('组合升级加载期间切换方案，迟到的草稿和座次不能接管当前工作台',async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(revision(1)));
  vi.stubGlobal('fetch',transport);
  const accept = vi.fn();
  const workspace = createSession({getAuth:()=>'fixture',eventId:ref('event'),canEdit:ref(true),active:ref(false),
    canEnterMigration:()=>true,enterMigratedDraft:accept});
  workspace.activePlan.value = plan('A');
  await vi.waitFor(() => expect(workspace.ruleBaselineReady.value).toBe(true));
  const session = workspace.presetLibrary().migration;
  let resolve!: (response:Response) => void;
  transport.mockResolvedValueOnce(reply([])).mockResolvedValueOnce(reply({...plan('B'),draftId:'new'}))
    .mockImplementationOnce(() => new Promise(done => { resolve = done; }))
    .mockResolvedValueOnce(reply(revision(2)));
  const opening = session.enter({commandId:'upgrade',planId:'B',name:'升级方案',version:2,draftId:'new'});
  workspace.activePlan.value = plan('C');
  resolve(reply({draftId:'new'}));
  await expect(opening).rejects.toThrow('已变化');
  expect(accept).not.toHaveBeenCalled();
  expect(workspace.activePlan.value.planId).toBe('C');
});

it('组合升级遇到未结束的会场编辑、规则未保存或权限变化时禁止提交',async () => {
  vi.useFakeTimers();
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(revision(1)));
  vi.stubGlobal('fetch',transport);
  const canEdit = ref(true);
  const available = ref(false);
  const workspace = createSession({getAuth:()=>'fixture',eventId:ref('event'),canEdit,active:ref(false),
    canEnterMigration:()=>available.value});
  workspace.activePlan.value = plan('A');
  await vi.waitFor(() => expect(workspace.ruleBaselineReady.value).toBe(true));
  const session = workspace.presetLibrary().migration;
  const input = {commandId:'upgrade',fingerprint:'checked',selection:{name:'新场',baseline:'baseline',
    followRules:[],candidate:{version:2,planRevision:1,ruleRevision:1,followRoom:false,removeIds:[],
      adoptKeys:[],moves:[],ruleSet:initial}}};
  expect(() => session.apply(input)).toThrow('结束会场编辑');
  available.value = true;
  workspace.updateRuleSetV1(initial);
  expect(() => session.apply(input)).toThrow('完成本场规则保存');
  canEdit.value = false;
  expect(() => session.apply(input)).toThrow('权限已变化');
  expect(transport).toHaveBeenCalledTimes(1);
});

it.each([true, false])('发布后读取版本失败，按活动隔离成功回执（切换活动 %s）', async switched => {
  let finish!: (r: Response) => void;
  const summary = {releaseId:'rel-A', planId:'A', versionNumber:2};
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(revision(1)))
    .mockResolvedValueOnce(reply({summary}))
    .mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
  vi.stubGlobal('fetch', transport);
  const eventId = ref('source');
  const workspace = createSession({getAuth:()=>'fixture',eventId,canEdit:ref(true),active:ref(false)});
  workspace.activePlan.value = plan('A');
  await vi.waitFor(() => expect(workspace.ruleBaselineReady.value).toBe(true));
  const pending = workspace.publishCurrentPlan('第一次发布');
  await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(3));
  if (switched) {
    eventId.value = 'target';
    await nextTick();
    workspace.busy.value = true;
  }
  finish(reply({},503));
  expect(await pending).toEqual(switched ? null : summary);
  expect(workspace.releases.value).toEqual(switched ? [] : [summary]);
  expect(workspace.activeReleaseId.value).toBe(switched ? null : 'rel-A');
  expect(workspace.busy.value).toBe(switched);
  expect(workspace.message.value).toEqual(switched ? '' : expect.stringContaining('无需重复发布'));
});
