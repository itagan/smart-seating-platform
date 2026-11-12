import { expect, it } from 'vitest';
import { DEFAULT_VENUE_LAYERS } from '../src/venue-layers';
import { displayVenueView, entityDisplayed, entityDisplayLayer } from '../src/venue/venue-display-state';
import { projectVenueView } from '../src/venue/venue-view-projection';
import type { VenueEntity } from '../src/venue/venue-draft-api';

const equipment: VenueEntity = { entityId: 'screen', kind: 'SCREEN', name: '设备', x: 6, z: 3,
  width: 4, depth: .3, height: 2, rotationY: 0, locked: true, anchors: [],
  templateVersionId: 'screen-v1', assetVersionId: null };
const table: VenueEntity = { ...equipment, entityId: 'table', kind: 'ROUND_TABLE', name: '圆桌',
  anchors: [{ slot: 'a', code: 'VIP01', x: 1, z: 0, seatId: 'seat-a', anchorId: 'anchor-a', locked: false }] };

it('七类显示只过滤渲染投影，隐藏保留完整计数、稳定身份与锁定事实', () => {
  const view = projectVenueView({ room: { name: '合成', width: 18, depth: 12, height: 4 },
    entities: [table, equipment], features: [] });
  const snapshot = structuredClone(view);
  const filtered = displayVenueView(view, { ...DEFAULT_VENUE_LAYERS, tables: false })!;
  expect(filtered.objects.map(item => item.businessId)).toEqual(['screen']);
  expect(filtered.objectCount).toBe(2); expect(filtered.seatCount).toBe(1);
  expect(filtered.objects[0]!.entity?.locked).toBe(true);
  expect(view).toEqual(snapshot);
  expect(displayVenueView(view, DEFAULT_VENUE_LAYERS)!.objects[0]).toBe(view.objects[0]);
  expect(displayVenueView(undefined, DEFAULT_VENUE_LAYERS)).toBeUndefined();
});

it('分类按确认席位事实而非名称，2D/3D使用同一分类', () => {
  expect(entityDisplayLayer(table)).toBe('tables'); expect(entityDisplayLayer(equipment)).toBe('equipment');
  expect(entityDisplayed(table, { ...DEFAULT_VENUE_LAYERS, tables: false })).toBe(false);
  expect(entityDisplayed(equipment, { ...DEFAULT_VENUE_LAYERS, tables: false })).toBe(true);
});
