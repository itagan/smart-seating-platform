import { describe, expect, it } from 'vitest';
import type { VenueDocument } from '@itagan/venue-engine';
import {
  createMeetingThreeEditor,
  createMeetingThreeVenue,
  createTransformHandles,
} from '../sdk-validation/src/meeting-sdk-three';

function makeDoc(): VenueDocument {
  return {
    id: 'three-doc',
    name: '3D 测试厅',
    schemaVersion: 1,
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
  it('挂载只读 3D 场景并支持聚焦、状态增量更新与释放', () => {
    const venue = createMeetingThreeVenue(makeDoc(), { occlusion: true });
    expect(venue.group.children.length).toBeGreaterThan(0);
    const center = venue.focus('t-1');
    expect(center.x).toBeCloseTo(6);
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
