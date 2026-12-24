import { it, expect } from 'vitest';
import { rebuildEntityFromParametric } from '@itagan/venue-engine';
import { sample } from '../sdk-validation/src/sample';
import { meetingDocument } from '../src/venue/meeting-sdk-document';

/** 用实际适配器的圆桌反序生成座位，验证稳定身份不受顺序和新编号影响。 */
it('x-meeting 生成器按锚点重建，仍能找到原有分配', () => {
  const doc = meetingDocument(sample.document);
  const table = doc.entities.find(e => e.id === 'ROUND_TABLE')!;
  const seats = doc.seats.filter(s => s.entityId === table.id);
  expect(seats.length).toBeGreaterThan(1);
  expect(seats.every(s => !!s.anchorId)).toBe(true);
  const reversed = [...seats].reverse();
  const result = rebuildEntityFromParametric({
    ...table, parametric: { generator: 'x-meeting', version: 1, params: {} },
  }, seats, { generators: { 'x-meeting': () => reversed.map((s, i) => ({
    anchorId: s.anchorId, position: s.position, rotation: s.rotation,
    rowLabel: '', seatLabel: String(i+1), accessible: false, companion: false, aisleBefore: false,
  })) } });
  expect(result.seats.map(s => s.id)).toEqual(reversed.map(s => s.id));
  expect(result.seats.map(s => s.id)).toContain(sample.assignments[0].seatId);
  expect(result.removed).toEqual([]);
  expect(result.added).toEqual([]);
});
