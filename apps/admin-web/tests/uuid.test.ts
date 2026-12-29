import { describe, expect, it, vi } from 'vitest';
import { createUuid } from '../../shared/uuid';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('createUuid (SS-042-APP-001)', () => {
  it('prefers native crypto.randomUUID when available', () => {
    const fixed = '11111111-2222-4333-8444-555555555555';
    const randomUUID = vi.fn(() => fixed);
    const getRandomValues = vi.fn();
    expect(createUuid({ randomUUID, getRandomValues })).toBe(fixed);
    expect(randomUUID).toHaveBeenCalledTimes(1);
    expect(getRandomValues).not.toHaveBeenCalled();
  });

  it('falls back to crypto.getRandomValues and produces valid RFC 4122 v4 UUIDs', () => {
    const ids = new Set<string>();
    const getRandomValues = (arr: Uint8Array) => globalThis.crypto.getRandomValues(arr);
    for (let i = 0; i < 1000; i++) {
      const id = createUuid({ randomUUID: undefined, getRandomValues });
      expect(id).toMatch(UUID_V4_RE);
      ids.add(id);
    }
    expect(ids.size).toBe(1000);
  });

  it('sets version 4 and variant 10xx bits accurately', () => {
    const id = createUuid({
      randomUUID: undefined,
      getRandomValues: (arr: Uint8Array) => {
        arr.fill(0xff);
        return arr;
      },
    });
    expect(id).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
  });

  it('throws explicitly when neither secure random source is available', () => {
    expect(() => createUuid({ randomUUID: undefined, getRandomValues: undefined })).toThrow(
      /Secure random source unavailable/,
    );
  });

  it('does not mutate globalThis.crypto', () => {
    const beforeRandomUUID = globalThis.crypto.randomUUID;
    const beforeGetRandomValues = globalThis.crypto.getRandomValues;
    const id = createUuid();
    expect(id).toMatch(UUID_V4_RE);
    expect(globalThis.crypto.randomUUID).toBe(beforeRandomUUID);
    expect(globalThis.crypto.getRandomValues).toBe(beforeGetRandomValues);
  });
});
