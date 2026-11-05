import {describe, expect, it} from 'vitest';
import {deriveVenueIntent, type VenueIntentInput} from '../src/venue-intent';

const base: VenueIntentInput = {
  hasError: false,
  candidateStale: false,
  hasCandidate: false,
  placing: false,
  interactive: false,
  inputDirty: false,
  hiddenSelectionCount: 0,
  selectedCount: 0,
  lockedSelectionCount: 0,
  canEdit: true,
  view: '2d',
  threeEditing: false,
  hasRoom: true,
};

describe('venue editing intent derivation', () => {
  it('prioritizes recovery states over ordinary selection facts', () => {
    expect(deriveVenueIntent({...base, hasError: true, selectedCount: 2, inputDirty: true}).label).toBe('错误待处理');
    expect(deriveVenueIntent({...base, candidateStale: true, hasCandidate: true}).label).toBe('候选已过期');
    expect(deriveVenueIntent({...base, hasCandidate: true, selectedCount: 2}).label).toBe('候选待确认');
    expect(deriveVenueIntent({...base, inputDirty: true, selectedCount: 1}).label).toBe('输入未预览');
    expect(deriveVenueIntent({...base, hiddenSelectionCount: 1, selectedCount: 1}).label).toBe('选择含隐藏物品 1');
  });

  it('explains protected and observation modes without inventing edit permission', () => {
    expect(deriveVenueIntent({...base, canEdit: false, selectedCount: 1}).tone).toBe('blocked');
    expect(deriveVenueIntent({...base, selectedCount: 1, lockedSelectionCount: 1}).label).toBe('选择含布局锁定');
    expect(deriveVenueIntent({...base, view: '3d', selectedCount: 1}).detail).toContain('相机');
    expect(deriveVenueIntent({...base, selectedCount: 2}).label).toBe('已选 2 个物品');
    expect(deriveVenueIntent(base).label).toBe('未选择物品');
    expect(deriveVenueIntent({...base, hasRoom: false}).label).toBe('空场待编辑');
  });
});
