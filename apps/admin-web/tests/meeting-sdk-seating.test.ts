import { describe, expect, it } from 'vitest';
import {
  adjacentRun,
  createLookup,
  createRectTableEntity,
  createRoundTableEntity,
  createStageEntity,
  createStandingZoneEntity,
  solveWithDiagnostics,
  validatePreview,
} from '../sdk-validation/src/meeting-sdk-seating';

describe('meeting-sdk-seating', () => {
  it('通过 @itagan/venue-seating 预设工厂构建米制实体', () => {
    const stage = createStageEntity({
      id: 'stage-1',
      floorId: 'f-1',
      name: '主舞台',
      position: { x: 10, y: 0, z: 2 },
      width: 8,
      depth: 3,
    });
    const round = createRoundTableEntity({
      id: 'rt-1',
      floorId: 'f-1',
      name: '1号圆桌',
      position: { x: 6, y: 0, z: 7 },
      diameter: 1.8,
    });
    const rect = createRectTableEntity({
      id: 'lt-1',
      floorId: 'f-1',
      name: '2号长桌',
      position: { x: 14, y: 0, z: 7 },
      width: 2.4,
      depth: 0.8,
    });
    const standing = createStandingZoneEntity({
      id: 'st-1',
      floorId: 'f-1',
      name: '站立区',
      position: { x: 10, y: 0, z: 11 },
      width: 6,
      depth: 2,
      capacity: 40,
    });

    expect(stage.kind).toBe('stage');
    expect(round.appearance?.tableShape).toBe('circle');
    expect(rect.appearance?.tableShape).toBe('rect');
    expect(standing.kind).toBe('standing');
  });

  it('通过 solveWithDiagnostics 求解连座并校验结果', async () => {
    const request = {
      revision: 'rev-1',
      people: ['p1', 'p2'],
      seats: ['s1', 's2', 's3'],
      candidates: [
        { personId: 'p1', seatId: 's1', cost: 1 },
        { personId: 'p1', seatId: 's2', cost: 2 },
        { personId: 'p2', seatId: 's2', cost: 1 },
        { personId: 'p2', seatId: 's3', cost: 3 },
      ],
      rules: {
        tableBySeat: { s1: 't1', s2: 't1', s3: 't1' },
        pairs: adjacentRun(['p1', 'p2']),
        neighbors: [['s1', 's2'], ['s2', 's3']] as const,
      },
    };
    const { complete, preview } = await solveWithDiagnostics(request);
    expect(complete).toBe(true);
    expect(preview.assignments).toHaveLength(2);
    expect(() => validatePreview(request, preview)).not.toThrow();

    const lookup = createLookup(
      [{ id: 's1', code: 'A-01' }, { id: 's2', code: 'A-02' }],
      (s) => [s.code],
    );
    expect(lookup.exact('A-01')).toHaveLength(1);
  });
});
