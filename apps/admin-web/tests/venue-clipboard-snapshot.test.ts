import { describe, expect, it } from 'vitest';
import { captureClipboard, clipboardOffset } from '../src/venue/venue-clipboard-snapshot';
import type { VenueEntity } from '../src/venue/venue-draft-api';

/*
 * 模拟响应式实体被后续确认态原地更新，验证剪贴板保持复制时的显示事实。
 */
function entity(id: string, x: number): VenueEntity {
  return { entityId: id, templateVersionId: 'round-v1', kind: 'ROUND_TABLE', name: id,
    width: 2, depth: 2, height: .75, x, z: 4, rotationY: 0, locked: false, assetVersionId: null,
    anchors: [{ slot: 'a', code: '1', x: 1, z: 0, seatId: `${id}-seat`, anchorId: `${id}-anchor`, locked: false }] };
}

describe('confirmed clipboard snapshot', () => {
  it('retains source revision and independent geometry while skipping locked objects', () => {
    const source = entity('a', 4);
    const snapshot = captureClipboard('draft', 7, [source, { ...entity('locked', 8), locked: true }]);
    Object.assign(source, { x: 12, name: 'changed' });
    Object.assign(source.anchors[0]!, { code: 'changed' });
    expect(snapshot.revision).toBe(7);
    expect(snapshot.sources).toHaveLength(1);
    expect(snapshot.sources[0]?.x).toBe(4);
    expect(snapshot.sources[0]?.name).toBe('a');
    expect(snapshot.sources[0]?.anchors[0]?.code).toBe('1');
  });

  it('aligns the group center and preserves a half metre fallback', () => {
    const snapshot = captureClipboard('draft', 2, [entity('a', 4), entity('b', 8)]);
    expect(clipboardOffset(snapshot)).toEqual({ dx: .5, dz: .5 });
    expect(clipboardOffset(snapshot, { x: 10.1234, z: 9 })).toEqual({ dx: 4.123, dz: 5 });
    expect(captureClipboard('draft', 2, []).sources).toEqual([]);
  });

  /*
   * 编号快照隔离：来源实体在捕获后被原地改写 prefix/start（与上面席位同一污染模式），
   * 快照必须仍显示捕获时刻的编号；来源本就没有 numbering 时快照保持缺省，
   * 不构造空前缀编号，粘贴预览不会凭空生成席号规则。
   */
  it('keeps the captured numbering when the source numbering is rewritten in place', () => {
    const source: VenueEntity = { ...entity('a', 4), numbering: { prefix: 'A', start: 3 } };
    const snapshot = captureClipboard('draft', 7, [source]);
    Object.assign(source.numbering!, { prefix: 'B', start: 12 });
    expect(snapshot.sources[0]?.numbering).toEqual({ prefix: 'A', start: 3 });
  });

  it('does not invent numbering for a source without one', () => {
    const snapshot = captureClipboard('draft', 7, [entity('a', 4)]);
    expect(snapshot.sources[0]?.numbering).toBeUndefined();
  });
});
