/**
 * Unified UUID v4 generator for browser, non-HTTPS LAN, and SSR environments.
 *
 * Security & compatibility rules:
 * 1. Uses native `crypto.randomUUID()` when available (secure contexts / Node.js).
 * 2. Falls back to `crypto.getRandomValues()` (available in non-HTTPS LAN browsers)
 *    to produce a spec-compliant RFC 4122 UUID v4 string.
 * 3. Throws explicitly if neither CSPRNG source exists; never uses `Math.random`
 *    or timestamps, and never mutates `globalThis.crypto`.
 */

type CryptoLike = {
  randomUUID?: () => string;
  getRandomValues?: (array: Uint8Array) => Uint8Array;
};

const HEX: readonly string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0'),
);

export function createUuid(cryptoSource?: CryptoLike): string {
  const cryptoObj: CryptoLike | undefined =
    cryptoSource !== undefined
      ? cryptoSource
      : typeof globalThis !== 'undefined'
        ? (globalThis.crypto as CryptoLike | undefined)
        : undefined;

  if (typeof cryptoObj?.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }

  if (typeof cryptoObj?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx
    return (
      HEX[bytes[0]] + HEX[bytes[1]] + HEX[bytes[2]] + HEX[bytes[3]] + '-' +
      HEX[bytes[4]] + HEX[bytes[5]] + '-' +
      HEX[bytes[6]] + HEX[bytes[7]] + '-' +
      HEX[bytes[8]] + HEX[bytes[9]] + '-' +
      HEX[bytes[10]] + HEX[bytes[11]] + HEX[bytes[12]] + HEX[bytes[13]] + HEX[bytes[14]] + HEX[bytes[15]]
    );
  }

  throw new Error(
    'Secure random source unavailable: neither crypto.randomUUID nor crypto.getRandomValues is available',
  );
}
