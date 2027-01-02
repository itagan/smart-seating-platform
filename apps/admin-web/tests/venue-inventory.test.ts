import { expect, it } from 'vitest';
import { inventoryCounts } from '../src/venue/venue-inventory';
it('counts domain kinds independently from names and seat occupancy', () => {
  expect(inventoryCounts([{ kind: 'ROUND_TABLE', anchors: [] }, { kind: 'SCREEN', anchors: [] }], 3))
    .toEqual({ objects: 2, tables: 1, equipment: 1, seats: 0, features: 3 });
  expect(inventoryCounts([], 0)).toEqual({ objects: 0, tables: 0, equipment: 0, seats: 0, features: 0 });
  expect(inventoryCounts([{ kind: 'VIP_SOFA', anchors: [{}, {}, {}] as never }, { kind: 'PODIUM', anchors: [] }], 1))
    .toEqual({ objects: 2, tables: 1, equipment: 1, seats: 3, features: 1 });
});
