import { describe, expect, it } from 'vitest';
import {
  buildMeetingProposals,
  buildShowcaseDocument,
  buildTableSlots,
  DEMO_SHOWCASE_CASES,
  runDemoSolver,
} from '../../shared/static-showcase-mock-helpers';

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
