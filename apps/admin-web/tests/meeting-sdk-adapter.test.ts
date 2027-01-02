import { it, expect } from 'vitest';
import { meetingInput } from '../src/seating/meeting-sdk-adapter';
import type { PlanState } from '../src/seating/seating-types';

function makePlan(): PlanState {
  return {
    planId: 'plan-1',
    name: '主会场排座',
    draftId: 'draft-1',
    draftRevision: 3,
    planRevision: 1,
    updatedAt: '2026-12-01T12:00:00Z',
    activeReleaseId: null,
    document: {
      schemaVersion: 2,
      sceneId: 'scene-1',
      coordinateSystem: 'Y_UP_METERS',
      origin: 'NORTHWEST_FLOOR',
      room: {
        roomId: 'room-1',
        name: '主厅',
        width: 20,
        depth: 12,
        height: 4,
        source: { kind: 'SYNTHETIC', detail: '测试' },
      },
      features: [],
      entities: [
        {
          entityId: 'tbl-1',
          templateVersionId: 'tv-1',
          kind: 'LONG_TABLE',
          name: '01号长桌',
          x: 10,
          z: 5,
          rotationY: Math.PI / 2,
          width: 2,
          depth: 0.8,
          height: 0.75,
          assetVersionId: null,
          locked: false,
          anchors: [
            {
              seatId: 's-1',
              anchorId: 'a-1',
              slot: 'A1',
              code: '01',
              x: 1,
              z: 0,
              locked: false,
            },
            {
              seatId: 's-2',
              anchorId: 'a-2',
              slot: 'A2',
              code: '02',
              x: -1,
              z: 0,
              locked: false,
            },
            {
              seatId: 's-3',
              anchorId: 'a-3',
              slot: 'A3',
              code: '03',
              x: 0,
              z: 1,
              locked: false,
            },
          ],
        },
      ],
    },
    people: [
      {
        personId: 'p-1',
        externalId: 'E01',
        name: '张伟',
        department: '研发',
        title: '总监',
        vipLevel: 'NONE',
        status: 'CONFIRMED',
      },
      {
        personId: 'p-2',
        externalId: 'E02',
        name: '李敏',
        department: '高管',
        title: 'VP',
        vipLevel: 'VIP1',
        status: 'CONFIRMED',
      },
      {
        personId: 'p-3',
        externalId: 'E03',
        name: '王强',
        department: '产品',
        title: '经理',
        vipLevel: 'NONE',
        status: 'CONFIRMED',
      },
    ],
    assignments: [{ seatId: 's-1', personId: 'p-1', locked: false }],
    seatStates: [{ seatId: 's-2', locked: false, disabled: true }],
  };
}

it('跨包只传几何和最终四态，原始名单及来源保留在宿主', () => {
  const plan = makePlan();
  const before = JSON.stringify(plan);
  const { scene, status } = meetingInput(plan);
  expect(JSON.stringify(scene)).not.toMatch(
    /张伟|研发|E01|测试|personId|planId/,
  );
  expect([...status.values()]).toEqual(['assigned', 'disabled', 'available']);
  expect(JSON.stringify(plan)).toBe(before);
  const e = plan.document.entities[0];
  const doc = {
    ...plan.document,
    entities: [
      { ...e, anchors: e.anchors.map((a) => ({ ...a, locked: true })) },
    ],
  };
  const override = meetingInput({
    ...plan,
    document: doc,
    assignments: [{ ...plan.assignments[0], locked: true }],
    seatStates: e.anchors.map((a) => ({
      seatId: a.seatId,
      locked: false,
      disabled: a.seatId === 's-2',
    })),
  });
  expect([...override.status.values()]).toEqual([
    'locked',
    'disabled',
    'available',
  ]);
});
it('拒绝引用缺失与重复的快照', () => {
  const plan = makePlan();
  expect(() => meetingInput({ ...plan, people: [] })).toThrow(/人员/);
  expect(() =>
    meetingInput({ ...plan, document: { ...plan.document, entities: [] } }),
  ).toThrow(/席位引用/);
  expect(() =>
    meetingInput({
      ...plan,
      document: {
        ...plan.document,
        entities: [...plan.document.entities, ...plan.document.entities],
      },
    }),
  ).toThrow(/重复/);
  expect(() =>
    meetingInput({
      ...plan,
      assignments: [...plan.assignments, ...plan.assignments],
    }),
  ).toThrow(/重复/);
});

it('无损透传空间要素的 outline / style / showLabel / locked 字段', () => {
  const plan = makePlan();
  const polyFeature = {
    featureId: 'zone-poly',
    kind: 'ZONE' as const,
    name: '多边形分区',
    x: 10,
    z: 6,
    width: 8,
    depth: 6,
    source: { kind: 'USER_UNVERIFIED' as const, detail: '测试' },
    channelThreshold: null,
    outline: [
      { x: 6, y: 0, z: 3 },
      { x: 14, y: 0, z: 3 },
      { x: 14, y: 0, z: 9 },
      { x: 6, y: 0, z: 9 },
    ],
    style: { fill: '#2563eb', fillAlpha: 0.1, stroke: '#2563eb', strokeWidth: 2, dashed: true },
    showLabel: false,
    locked: true,
  };
  const legacyFeature = {
    featureId: 'zone-rect',
    kind: 'ZONE' as const,
    name: '旧矩形分区',
    x: 4,
    z: 4,
    width: 4,
    depth: 4,
    source: { kind: 'SYNTHETIC' as const, detail: '测试' },
    channelThreshold: null,
  };
  const { scene } = meetingInput({
    ...plan,
    document: { ...plan.document, features: [legacyFeature, polyFeature] },
  });
  expect('outline' in scene.features[0]!).toBe(false);
  expect(scene.features[1]?.outline).toEqual(polyFeature.outline);
  expect(scene.features[1]?.style).toEqual(polyFeature.style);
  expect(scene.features[1]?.showLabel).toBe(false);
  expect(scene.features[1]?.locked).toBe(true);
});
