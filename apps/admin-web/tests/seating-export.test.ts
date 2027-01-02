import { describe, expect, it } from 'vitest';
import { buildCheckInCsv, buildReleaseDiffCsv, buildSeatingCsv } from '../src/seating/seating-export';
import { buildAnnotatedSeatMapSvg } from '../src/seating/seating-map-export';
import { projectSeatingState } from '../src/seating/seating-projection';
import type { PlanState } from '../src/seating/seating-types';

const samplePlan: PlanState = {
  planId: 'p-1',
  name: '峰会方案',
  draftId: 'd-1',
  draftRevision: 1,
  planRevision: 3,
  updatedAt: '2027-01-02T00:00:00Z',
  activeReleaseId: null,
  document: {
    schemaVersion: 2,
    sceneId: 's-1',
    coordinateSystem: 'Y_UP_METERS',
    origin: 'NORTHWEST_FLOOR',
    room: { roomId: 'r-1', name: '主大厅', width: 24, depth: 16, height: 6, source: { kind: 'SYNTHETIC', detail: '测试' } },
    features: [
      {
        featureId: 'z-vip', kind: 'ZONE', name: '贵宾区', x: 8, z: 6, width: 10, depth: 6,
        source: { kind: 'SYNTHETIC', detail: '测试' }, channelThreshold: null,
      },
    ],
    entities: [
      {
        entityId: 't-1', templateVersionId: 'round-v1', kind: 'ROUND_TABLE', name: '贵宾1桌',
        x: 8, z: 6, rotationY: 0, width: 1.8, depth: 1.8, height: 0.75, assetVersionId: null, locked: false,
        anchors: [
          { seatId: 's1', anchorId: 'a1', slot: '1', code: 'A1', x: 0, z: 1.2, locked: false },
          { seatId: 's2', anchorId: 'a2', slot: '2', code: 'A2', x: 1.2, z: 0, locked: false },
        ],
      },
    ],
  },
  people: [
    { personId: 'p1', externalId: 'EX-1', name: '张总', department: '研发', title: 'CTO', vipLevel: 'VVIP', status: 'CONFIRMED', customFields: { 饮食: '素食' } },
    { personId: 'p2', externalId: 'EX-2', name: '李经理', department: '市场', title: '经理', vipLevel: 'STANDARD', status: 'CANCELLED', customFields: {} },
  ],
  assignments: [{ seatId: 's1', personId: 'p1', locked: false }],
  seatStates: [],
};

describe('seating-export & annotated seat map', () => {
  it('名单 CSV 包含所属分区及自定义字段，签到表过滤已取消人员', () => {
    const proj = projectSeatingState(samplePlan);
    const csv = buildSeatingCsv(samplePlan, proj);
    expect(csv).toContain('所属分区');
    expect(csv).toContain('饮食');
    expect(csv).toContain('贵宾区');
    expect(csv).toContain('素食');

    const checkIn = buildCheckInCsv(samplePlan, proj);
    expect(checkIn).toContain('签到状态');
    expect(checkIn).toContain('张总');
    expect(checkIn).not.toContain('李经理');
  });

  it('差异清单 CSV 输出新增、换座与退回明细', () => {
    const diffCsv = buildReleaseDiffCsv('v1', 'v2', {
      baseVersion: 1,
      targetVersion: 2,
      added: [{ personId: 'p1', externalId: 'EX-1', personName: '张总', toSeatLabel: '贵宾1桌 · A1' }],
      moved: [{ personId: 'p2', externalId: 'EX-2', personName: '李经理', fromSeatLabel: 'A2', toSeatLabel: 'B1' }],
      removed: [],
      unchangedCount: 0,
    });
    expect(diffCsv).toContain('新增入座');
    expect(diffCsv).toContain('换座调整');
    expect(diffCsv).toContain('贵宾1桌 · A1');
  });

  it('生成带标题、桌组占用率与嘉宾姓名的矢量排座总图 SVG', () => {
    const proj = projectSeatingState(samplePlan);
    const svg = buildAnnotatedSeatMapSvg(samplePlan, proj, { eventTitle: '2027 峰会', colorLens: 'department' });
    expect(svg).toContain('<svg');
    expect(svg).toContain('2027 峰会 · 峰会方案（r3）');
    expect(svg).toContain('贵宾1桌');
    expect(svg).toContain('1/2');
    expect(svg).toContain('张总');
    expect(svg).toContain('贵宾区');
  });
});
