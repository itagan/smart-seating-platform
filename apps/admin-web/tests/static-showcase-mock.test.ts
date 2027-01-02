import { afterEach, describe, expect, it } from 'vitest';
import { getDataSourceMode, isMockDataSource, registerApiTransport, resetApiTransport } from '../../shared/api-transport';
import { createStaticShowcaseTransport, DEMO_DRAFT_ID, DEMO_EVENT_ID, type MockStorage } from '../../shared/static-showcase-mock';
import {
  buildMeetingProposals,
  buildShowcaseDocument,
  buildTableSlots,
  DEMO_SHOWCASE_CASES,
  runDemoSolver,
} from '../../shared/static-showcase-mock-helpers';
import { venueDraftApi } from '../src/venue/venue-draft-api';
import { seatingApi } from '../src/seating/seating-api';

function createMemoryStorage(): MockStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
}

describe('static-showcase-mock-helpers', () => {
  it('buildTableSlots 为圆桌、长桌和 VIP 沙发生成合理槽位与编号', () => {
    const round = buildTableSlots('ROUND_TABLE', { width: 2, seatsA: 10, numberPrefix: 'T1-' });
    expect(round.depth).toBe(2);
    expect(round.slots).toHaveLength(10);
    expect(round.slots[0]?.code).toBe('T1-01');

    const rect = buildTableSlots('LONG_TABLE', { width: 4, depth: 1.2, seatsA: 3, seatsB: 3, numberPrefix: 'L-' });
    expect(rect.slots).toHaveLength(6);
    expect(rect.slots.some((s) => s.slot === 'B-1')).toBe(true);

    const sofa = buildTableSlots('VIP_SOFA', { width: 2.4, depth: 0.95, seatsA: 3, numberPrefix: 'V-' });
    expect(sofa.slots).toHaveLength(3);
  });

  it('buildMeetingProposals 返回三档方案并支持分区混排复用既有主舞台', () => {
    const doc = {
      room: { width: 30, depth: 20, height: 6 },
      entities: [{ entityId: 'stage-1', kind: 'STAGE' }],
      features: [{ featureId: 'z-back', name: '后区圆桌区', x: 15, z: 14, width: 20, depth: 8 }],
    };
    const res = buildMeetingProposals(
      doc,
      { kind: 'BANQUET', targetAttendance: 30, includeStage: true, unitSeatCount: 10, targetFeatureId: 'z-back' },
      3,
    );
    expect(res.baseRevision).toBe(3);
    expect(res.proposals).toHaveLength(3);
    for (const p of res.proposals) {
      expect(p.canGenerate).toBe(true);
      expect(p.tableCount).toBe(3);
      expect(p.seatCount).toBe(30);
      expect(p.reusedEquipmentIds).toEqual(['stage-1']);
      expect(p.equipmentCount).toBe(0);
      expect(p.targetRegionLabel).toBe('后区圆桌区');
    }
  });

  it('DEMO_SHOWCASE_CASES 对应文档可正常构建且含合理席位', () => {
    expect(DEMO_SHOWCASE_CASES.length).toBeGreaterThanOrEqual(3);
    const gala = buildShowcaseDocument('banquet-gala');
    expect(gala?.entities.filter((e: any) => e.kind === 'ROUND_TABLE')).toHaveLength(6);
    const board = buildShowcaseDocument('board-vip');
    expect(board?.entities.filter((e: any) => e.kind === 'LONG_TABLE')).toHaveLength(2);
  });

  it('runDemoSolver 遵守固定席、锁定/禁用席、VIP 优先与数量上限', () => {
    const doc = {
      entities: [
        {
          entityId: 't1',
          x: 10,
          z: 5,
          anchors: [
            { seatId: 's1', x: -1, z: 0 },
            { seatId: 's2', x: 0, z: 0 },
            { seatId: 's3', x: 1, z: 0 },
          ],
        },
      ],
    };
    const people = [
      { personId: 'p1', name: '普通', vipLevel: 'STANDARD', status: 'CONFIRMED' },
      { personId: 'p2', name: 'VIP', vipLevel: 'VIP1', status: 'CONFIRMED' },
      { personId: 'p3', name: '缺席', vipLevel: 'STANDARD', status: 'ABSENT' },
    ];
    const result = runDemoSolver(
      doc,
      people,
      [],
      [{ seatId: 's1', locked: false, disabled: true }],
      {
        rules: [
          { id: 'r1', name: '固定席', enabled: true, type: 'FIXED_SEAT', params: { personId: 'p1', seatId: 's3' } },
        ],
      },
      { clearUnlocked: false, limit: 10, planRevision: 1, ruleRevision: 1, taskId: 'task-1' },
    );
    expect(result.status).toBe('PARTIAL');
    expect(result.pairs).toEqual([
      { personId: 'p1', seatId: 's3', reason: expect.stringContaining('固定席') },
      { personId: 'p2', seatId: 's2', reason: expect.stringContaining('VIP') },
    ]);
    expect(result.unseated).toHaveLength(1);
    expect(result.unseated[0]?.category).toBe('ELIGIBILITY');
  });
});

describe('ApiTransport adapter integration', () => {
  afterEach(() => {
    resetApiTransport();
  });

  it('通过 registerApiTransport 注入本地适配器后，真实 venueDraftApi 与 seatingApi 可跑通完整闭环且不修改 window.fetch', async () => {
    const storage = createMemoryStorage();
    const transport = createStaticShowcaseTransport({
      storage,
      baseOrigin: 'https://demo.local',
      fallback: async () => new Response('fallback', { status: 404 }),
    });
    expect(getDataSourceMode()).toBe('http');
    expect(isMockDataSource()).toBe(false);
    registerApiTransport(transport, 'mock');
    expect(getDataSourceMode()).toBe('mock');
    expect(isMockDataSource()).toBe(true);

    const draftClient = venueDraftApi('Bearer demo');
    const seatingClient = seatingApi('Bearer demo');

    const defaultDraftBefore = await draftClient.load(DEMO_EVENT_ID, DEMO_DRAFT_ID);
    const defaultPeopleBefore = await seatingClient.people(DEMO_EVENT_ID);

    // 1. 创建空白活动（验证隔离）
    const created = await seatingClient.createBlankEvent({
      commandId: 'cmd-blank-1',
      eventName: '适配器验证峰会',
      width: 28,
      depth: 18,
      height: 5,
    });
    expect(created.eventId).toMatch(/^blank-/);

    // 2. 在空白活动中生成宴会布局并重配桌型
    const draft = await draftClient.load(created.eventId, created.draftId);
    const meetingOpts = await draftClient.previewMeeting({
      eventId: created.eventId,
      draftId: created.draftId,
      commandId: 'cmd-mo-1',
      baseRevision: draft.revision,
      meeting: {
        version: 'standard-meeting-v1',
        kind: 'BANQUET',
        targetAttendance: 20,
        includeStage: true,
        unitSeatCount: 10,
        workshopTableKind: null,
        direction: 'AUTO',
        targetFeatureId: null,
      },
      density: 'BALANCED',
    });
    expect(meetingOpts.proposals).toHaveLength(3);

    const gen = await draftClient.commit({
      eventId: created.eventId,
      draftId: created.draftId,
      commandId: 'cmd-gen-1',
      baseRevision: draft.revision,
      meeting: {
        version: 'standard-meeting-v1',
        kind: 'BANQUET',
        targetAttendance: 20,
        includeStage: true,
        unitSeatCount: 10,
        workshopTableKind: null,
        direction: 'AUTO',
        targetFeatureId: null,
      },
      density: 'BALANCED',
    });
    const tableEntity = gen.state.document.entities.find((e) => e.kind === 'ROUND_TABLE')!;
    expect(tableEntity).toBeDefined();

    const tablePreview = await draftClient.previewTable({
      eventId: created.eventId,
      draftId: created.draftId,
      commandId: 'cmd-tp-1',
      baseRevision: gen.state.revision,
      entityId: tableEntity.entityId,
      table: { width: 2.2, depth: 2.2, seatsA: 12, seatsB: 0, numberPrefix: 'VIP-', numberStart: 1 },
    });
    expect(tablePreview.retained).toBe(10);
    expect(tablePreview.added).toBe(2);

    // 3. 批量导入名单、本地求解、批量落座与发布
    const imported = await seatingClient.batchImportPeople(created.eventId, {
      commandId: 'cmd-imp-1',
      mode: 'upsert',
      items: [
        { externalId: 'E1', name: '张总', department: '高管', title: 'CEO', vipLevel: 'VIP1', status: 'CONFIRMED' },
        { externalId: 'E2', name: '陈总监', department: '产品', title: 'VP', vipLevel: 'STANDARD', status: 'CONFIRMED' },
      ],
    });
    expect(imported.createdCount).toBe(2);

    const plans = await seatingClient.plans(created.eventId);
    const planId = plans[0]!.planId;
    const solver = await seatingClient.createSolverTask(created.eventId, planId, { clearUnlocked: false, limit: 50 });
    expect(solver.status).toBe('FEASIBLE');
    expect(solver.pairs).toHaveLength(2);

    const assigned = await seatingClient.executeCommand(created.eventId, planId, {
      type: 'BatchAssignSeats',
      commandId: 'cmd-assign-1',
      baseRevision: plans[0]!.planRevision,
      clearUnlocked: false,
      assignments: solver.pairs.map(({ seatId, personId }) => ({ seatId, personId })),
    });
    expect(assigned.state.assignments).toHaveLength(2);

    const published = await seatingClient.publishRelease(created.eventId, {
      releaseId: 'rel-adapter-1',
      commandId: 'cmd-pub-1',
      planId,
      baseRevision: assigned.state.planRevision,
      name: '适配器发布版',
    });
    expect(published.summary.assignedCount).toBe(2);

    // 4. 确认默认演示峰会未被污染
    const defaultDraftAfter = await draftClient.load(DEMO_EVENT_ID, DEMO_DRAFT_ID);
    const defaultPeopleAfter = await seatingClient.people(DEMO_EVENT_ID);
    expect(defaultDraftAfter.revision).toBe(defaultDraftBefore.revision);
    expect(defaultPeopleAfter.totalCount).toBe(defaultPeopleBefore.totalCount);
  });
});
