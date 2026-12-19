import { meetingLayout, type FurnitureKind } from './meeting-sdk-document';
import type { PlanState } from '../../src/seating/seating-types';
import type { VenueEntity } from '../../src/venue/venue-draft-api';

/**
 * 仅为合成场景分配可重复的测试 ID。实际方案由后端分配身份，
 * 适配时不依赖模板顺序，也不重新生成已有席位。
 */
function place(
  kind: FurnitureKind,
  name: string,
  x: number,
  z: number,
  rotationY = 0,
): VenueEntity {
  const { slots, ...size } = meetingLayout(kind);
  return {
    ...size,
    entityId: kind,
    name,
    x,
    z,
    rotationY,
    templateVersionId: kind,
    assetVersionId: null,
    locked: false,
    anchors: slots.map((s) => ({
      ...s,
      seatId: kind + '-' + s.slot,
      anchorId: 'anchor-' + kind + '-' + s.slot,
      locked: false,
    })),
  };
}
const source = { kind: 'SYNTHETIC', detail: '桌椅验证' } as const;
export const sample: PlanState = {
  planId: 'demo',
  name: '会务座位核对',
  draftId: 'draft',
  draftRevision: 1,
  planRevision: 1,
  updatedAt: '2026-12-18T00:00:00Z',
  activeReleaseId: null,
  document: {
    schemaVersion: 2,
    sceneId: 'meeting',
    coordinateSystem: 'Y_UP_METERS',
    origin: 'NORTHWEST_FLOOR',
    room: {
      roomId: 'hall',
      name: '多功能厅',
      width: 18,
      depth: 12,
      height: 5,
      source,
    },
    features: [
      {
        featureId: 'front',
        kind: 'ZONE',
        name: '前区',
        x: 9,
        z: 4.9,
        width: 17,
        depth: 4.6,
        source,
        channelThreshold: null,
      },
    ],
    entities: [
      {
        kind: 'STAGE',
        entityId: 'stage',
        templateVersionId: 'stage',
        assetVersionId: null,
        locked: false,
        name: '主舞台',
        width: 7,
        depth: 1.3,
        height: 0.5,
        x: 9,
        z: 1.2,
        rotationY: 0,
        anchors: [],
      },
      place('ROUND_TABLE', '圆桌', 3, 5),
      place('U_SHAPE', 'U 形桌', 9, 5),
      place('LONG_TABLE', '长桌', 15, 5, Math.PI / 2),
      place('CLASSROOM', '课桌', 3, 9.5),
      place('THEATER', '剧院席', 8.7, 9.5),
      place('VIP_SOFA', '贵宾席', 15, 9.5, Math.PI / 6),
    ],
  },
  people: [
    {
      personId: 'example',
      externalId: 'test',
      name: '示例嘉宾',
      department: '示例',
      title: '嘉宾',
      vipLevel: 'NONE',
      status: 'CONFIRMED',
    },
  ],
  assignments: [
    { seatId: 'ROUND_TABLE-ring-1', personId: 'example', locked: false },
  ],
  seatStates: [
    { seatId: 'LONG_TABLE-A-1', locked: true, disabled: false },
    { seatId: 'THEATER-anchor-6', locked: false, disabled: true },
  ],
};
