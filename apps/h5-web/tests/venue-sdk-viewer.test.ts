import { describe, expect, it } from 'vitest';
import { buildH5VenueDocument } from '../src/lib/venue-sdk-viewer';
import { scene, seats } from './sdk-scene';

describe('venue-sdk-viewer', () => {
  it('转换 v2 VenueDocument、英文 tableShape、pickable: false 边界与四态映射', () => {
    const { document, seatStates } = buildH5VenueDocument(scene, seats);
    expect(document.schemaVersion).toBe(2);

    const boundaries = document.entities.filter((e) => e.kind === 'boundary');
    expect(boundaries).toHaveLength(2);
    expect(boundaries.every((b) => b.spatial?.pickable === false)).toBe(true);

    const round = document.entities.find((e) => e.id === 'rt-1');
    const rect = document.entities.find((e) => e.id === 'lt-1');
    expect(round?.appearance?.tableShape).toBe('circle');
    expect(rect?.appearance?.tableShape).toBe('rect');

    expect(seatStates.get('s-1')).toEqual({ colorKey: 'assigned' });
    expect(seatStates.get('s-2')).toEqual({ colorKey: 'locked' });
  });
});
