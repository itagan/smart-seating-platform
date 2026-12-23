import { describe, expect, it } from 'vitest';
import {
  buildEditorPreviewShapes,
  buildEditorSpatialMarkers,
  buildPlacementHoverPreview,
  EDITOR_MARKER_OPTIONS,
} from '../src/venue/pixi-overlays';
import type { VenueEntity } from '../src/venue/venue-draft-api';
import type { SpatialIssue } from '../src/venue/venue-spatial-review';

const roundTable: VenueEntity = {
  entityId: 'ent-round-1',
  templateVersionId: 'tpl-v1',
  kind: 'ROUND_TABLE',
  name: '1 号圆桌',
  x: 6,
  z: 4,
  width: 1.8,
  depth: 1.8,
  height: 0.75,
  rotationY: 0,
  assetVersionId: null,
  locked: false,
  anchors: [],
};

const longTable: VenueEntity = {
  entityId: 'ent-long-1',
  templateVersionId: 'tpl-v1',
  kind: 'LONG_TABLE',
  name: '主桌',
  x: 10,
  z: 3,
  width: 4,
  depth: 1.2,
  height: 0.75,
  rotationY: Math.PI / 2,
  assetVersionId: null,
  locked: false,
  anchors: [],
};

describe('buildEditorPreviewShapes', () => {
  it('空状态返回空数组（用于 setPreviewShapes([]) 清空）', () => {
    expect(
      buildEditorPreviewShapes({
        floorId: 'room-1',
        entities: [roundTable, longTable],
      }),
    ).toEqual([]);
  });

  it('圆桌生成 circle 幽灵轮廓，长桌与房间候选生成 rect 轮廓并转换顺时针角度', () => {
    const shapes = buildEditorPreviewShapes({
      floorId: 'room-1',
      entities: [roundTable, longTable],
      selectedEntity: longTable,
      roomCandidate: { width: 20, depth: 12 },
      placement: {
        preset: {
          templateVersionId: 'tpl-v1',
          kind: 'ROUND_TABLE',
          name: '新圆桌',
          width: 1.8,
          depth: 1.8,
          height: 0.75,
          slots: [],
        },
        x: 3,
        z: 5,
        rotationY: 0,
      },
      transform: {
        name: '主桌',
        x: 11,
        z: 3.5,
        rotationY: Math.PI / 2,
      },
      removingId: roundTable.entityId,
    });

    expect(shapes).toHaveLength(4);
    expect(shapes[0]).toMatchObject({
      kind: 'rect',
      floorId: 'room-1',
      x: 10,
      z: 6,
      width: 20,
      depth: 12,
      rotation: 0,
      dash: [8, 5],
    });
    expect(shapes[1]).toMatchObject({
      kind: 'circle',
      floorId: 'room-1',
      x: 3,
      z: 5,
      radius: 0.9,
      dash: [6, 4],
    });
    expect(shapes[2]).toMatchObject({
      kind: 'rect',
      floorId: 'room-1',
      x: 11,
      z: 3.5,
      width: 4,
      depth: 1.2,
      rotation: -90,
    });
    expect(shapes[3]).toMatchObject({
      kind: 'circle',
      floorId: 'room-1',
      x: 6,
      z: 4,
      stroke: '#b91c1c',
    });
  });

  it('批量移动/复制/删除与空间要素预览均保留 floorId 与样式区分', () => {
    const shapes = buildEditorPreviewShapes({
      floorId: 'room-2',
      entities: [roundTable, longTable],
      batch: {
        baseRevision: 3,
        modeLabel: '批量复制',
        affectedCount: 2,
        objectDelta: 1,
        seatDelta: 0,
        affectedNames: ['1 号圆桌'],
        ghosts: [
          { sourceId: roundTable.entityId, x: 8, z: 4, rotationY: 0, copy: true },
          { sourceId: longTable.entityId, x: 10, z: 5, rotationY: 0, copy: false },
        ],
        removedIds: [roundTable.entityId],
      },
      featurePreview: {
        baseRevision: 3,
        type: 'DeleteSpaceFeature',
        beforeCount: 2,
        afterCount: 1,
        objectCount: 2,
        seatCount: 0,
        featureId: 'feat-1',
        feature: {
          kind: 'ZONE',
          name: 'VIP 区',
          x: 5,
          z: 5,
          width: 4,
          depth: 3,
          channelThreshold: null,
          source: { kind: 'USER_UNVERIFIED', detail: '手绘' },
        },
      },
    });

    expect(shapes).toHaveLength(4);
    expect(shapes[0]).toMatchObject({ kind: 'circle', floorId: 'room-2', stroke: '#047857' });
    expect(shapes[1]).toMatchObject({ kind: 'rect', floorId: 'room-2', stroke: '#1d4ed8' });
    expect(shapes[2]).toMatchObject({ kind: 'circle', floorId: 'room-2', stroke: '#b91c1c' });
    expect(shapes[3]).toMatchObject({ kind: 'rect', floorId: 'room-2', stroke: '#b91c1c' });
  });
});

describe('buildEditorSpatialMarkers', () => {
  const baseIssue: SpatialIssue = {
    issueId: 'iss-1',
    checkId: 'SP02',
    status: 'FAIL',
    title: '桌间距过窄',
    detail: '小于 0.9m',
    objectIds: ['ent-round-1'],
    featureIds: [],
    x: 6.5,
    z: 4.2,
    measured: '0.6m',
    expected: '>=0.9m',
    next: '拉大间距',
  };

  it('有坐标使用 point 锚点，缺坐标且有关联实体时回退 entity 锚点', () => {
    const markers = buildEditorSpatialMarkers(
      [
        baseIssue,
        { ...baseIssue, issueId: 'iss-2', checkId: 'SP03', status: 'UNKNOWN', x: null, z: null },
        { ...baseIssue, issueId: 'iss-3', x: null, z: null, objectIds: [] },
      ],
      'room-1',
      { locatedIssueId: 'iss-1' },
    );

    expect(EDITOR_MARKER_OPTIONS.labelMode).toBe('external');
    expect(EDITOR_MARKER_OPTIONS.font).toBe('600 11px system-ui, -apple-system, sans-serif');
    expect(markers).toHaveLength(2);
    expect(markers[0]).toEqual({
      id: 'issue:iss-1',
      anchor: { kind: 'point', floorId: 'room-1', x: 6.5, z: 4.2 },
      label: 'SP02',
      style: 'located',
      priority: 100,
      interactive: false,
    });
    expect(markers[1]).toEqual({
      id: 'issue:iss-2',
      anchor: { kind: 'entity', id: 'ent-round-1' },
      label: 'SP03',
      style: 'unknown',
      priority: 40,
      interactive: false,
    });
  });

  it('报告过期时统一切换为 stale 样式并附带提示文案', () => {
    const markers = buildEditorSpatialMarkers([baseIssue], 'room-1', { stale: true });
    expect(markers[0].style).toBe('stale');
    expect(markers[0].label).toBe('SP02 · 上次位置');
  });
});

describe('selectedSeat 与 buildPlacementHoverPreview', () => {
  it('选中席位圆环按实体旋转角正确投影到世界坐标', () => {
    const shapes = buildEditorPreviewShapes({
      floorId: 'room-1',
      entities: [longTable],
      selectedSeat: {
        entity: { x: 10, z: 3, rotationY: Math.PI / 2 },
        seat: { x: 1, z: 0 },
        radius: 0.24,
      },
    });
    expect(shapes).toHaveLength(1);
    expect(shapes[0]).toMatchObject({
      kind: 'circle',
      floorId: 'room-1',
      radius: 0.24,
      stroke: '#c35607',
      strokeWidth: 3,
    });
    if (shapes[0].kind === 'circle') {
      expect(shapes[0].x).toBeCloseTo(10, 5);
      expect(shapes[0].z).toBeCloseTo(2, 5);
    }
  });

  it('buildPlacementHoverPreview 对圆桌输出 circle、对长桌输出 rect', () => {
    const circle = buildPlacementHoverPreview(
      'room-1',
      {
        preset: {
          templateVersionId: 't1',
          kind: 'ROUND_TABLE',
          name: '圆桌',
          width: 1.8,
          depth: 1.8,
          height: 0.75,
          slots: [],
        },
        rotationY: 0,
      },
      { x: 4.5, z: 6.2 },
    );
    expect(circle).toMatchObject({
      kind: 'circle',
      floorId: 'room-1',
      x: 4.5,
      z: 6.2,
      radius: 0.9,
    });

    const rect = buildPlacementHoverPreview(
      'room-1',
      {
        preset: {
          templateVersionId: 't2',
          kind: 'LONG_TABLE',
          name: '长桌',
          width: 4,
          depth: 1.2,
          height: 0.75,
          slots: [],
        },
        rotationY: Math.PI / 2,
      },
      { x: 8, z: 5 },
    );
    expect(rect).toMatchObject({
      kind: 'rect',
      floorId: 'room-1',
      x: 8,
      z: 5,
      width: 4,
      depth: 1.2,
      rotation: -90,
    });
  });
});
