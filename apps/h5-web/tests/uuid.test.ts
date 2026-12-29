import { describe, expect, it } from 'vitest';
import { createUuid } from '../../shared/uuid';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('createUuid (h5-web SS-042-APP-001)', () => {
  it('works with default global crypto', () => {
    expect(createUuid()).toMatch(UUID_V4_RE);
  });

  it('falls back to getRandomValues when randomUUID is absent (non-HTTPS LAN)', () => {
    const id = createUuid({
      randomUUID: undefined,
      getRandomValues: (arr) => globalThis.crypto.getRandomValues(arr),
    });
    expect(id).toMatch(UUID_V4_RE);
  });

  it('throws when no secure random source exists', () => {
    expect(() => createUuid({})).toThrow(/Secure random source unavailable/);
  });
});
