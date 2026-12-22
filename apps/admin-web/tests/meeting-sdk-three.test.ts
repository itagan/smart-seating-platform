import { describe, expect, it } from 'vitest';
import type { VenueDocument } from '@itagan/venue-engine';
import {
  createMeetingThreeEditor,
  createMeetingThreeVenue,
  createTransformHandles,
} from '../src/venue/meeting-sdk-three';

function makeDoc(): VenueDocument {
  return {
    id: 'three-doc',
    name: '3D 测试厅',
    schemaVersion: 2,
    coordinates: {
      unit: 'm',
      up: 'Y',
      plane: 'XZ',
      rotation: 'clockwise-degrees',
    },
    room: { width: 20, depth: 12, height: 4, origin: 'northwest-floor' },
    floors: [{ id: 'f-1', name: '主厅', elevation: 0 }],
    entities: [
      {
        id: 'stage-1',
        floorId: 'f-1',
        name: '主舞台',
        kind: 'stage',
        position: { x: 10, y: 0, z: 2 },
        width: 8,
        depth: 3,
        height: 0.6,
        rotation: 0,
      },
      {
        id: 'screen-1',
        floorId: 'f-1',
        name: '主大屏',
        kind: 'x-screen',
        position: { x: 10, y: 0, z: 0.8 },
        width: 6,
        depth: 0.3,
        height: 3,
        rotation: 0,
        extension: {
          type: 'meeting-equipment',
          version: 1,
          fields: { objectType: '大屏', locked: false },
        },
      },
      {
        id: 'podium-1',
        floorId: 'f-1',
        name: '讲台',
        kind: 'x-podium',
        position: { x: 13, y: 0, z: 2.5 },
        width: 0.8,
        depth: 0.6,
        height: 1.1,
        rotation: 0,
        extension: {
          type: 'meeting-equipment',
          version: 1,
          fields: { objectType: '讲台', locked: false },
        },
      },
      {
        id: 't-1',
        floorId: 'f-1',
        name: '1号圆桌',
        kind: 'table',
        position: { x: 6, y: 0, z: 7 },
        width: 1.8,
        depth: 1.8,
        height: 0.75,
        rotation: 0,
        appearance: { color: '#314d69', tableShape: 'circle' },
      },
    ],
    seats: [
      {
        id: 's-1',
        entityId: 't-1',
        floorId: 'f-1',
        position: { x: 6.9, y: 0, z: 7 },
        rotation: 0,
        rowLabel: '',
        seatLabel: '01',
        accessible: false,
        companion: false,
        aisleBefore: false,
      },
    ],
  };
}

describe('meeting-sdk-three', () => {
  it('挂载只读 3D 场景（含 x-* 自定义设备）并支持聚焦、状态增量更新与释放', () => {
    const venue = createMeetingThreeVenue(makeDoc(), { occlusion: true });
    expect(venue.group.children.length).toBeGreaterThan(0);
    const center = venue.focus('t-1');
    expect(center.x).toBeCloseTo(6);
    const screenCenter = venue.focus('screen-1');
    expect(screenCenter.x).toBeCloseTo(10);
    venue.patch([['s-1', { colorKey: 'assigned' }]]);
    venue.dispose();
  });

  it('支持 3D 编辑器与多目标变换手柄初始化', () => {
    const editor = createMeetingThreeEditor(makeDoc());
    const handles = createTransformHandles(editor);
    handles.select({ entities: ['t-1'] });
    expect(handles.group).toBeDefined();
    handles.dispose();
    editor.dispose();
  });
});
