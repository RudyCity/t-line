import { describe, it, expect } from 'vitest';
import { resolveBrowserTimeZoneQuery } from '../src/superAgentBrowserTimeZone';

describe('renderer time zone on the socket handshake', () => {
  it('accepts a real IANA zone and trims it', () => {
    expect(resolveBrowserTimeZoneQuery(' Asia/Jakarta ')).toBe('Asia/Jakarta');
    expect(resolveBrowserTimeZoneQuery('America/New_York')).toBe('America/New_York');
    expect(resolveBrowserTimeZoneQuery('UTC')).toBe('UTC');
  });

  it('drops absent, malformed or oversized values instead of guessing', () => {
    expect(resolveBrowserTimeZoneQuery(null)).toBeUndefined();
    expect(resolveBrowserTimeZoneQuery(undefined)).toBeUndefined();
    expect(resolveBrowserTimeZoneQuery('')).toBeUndefined();
    expect(resolveBrowserTimeZoneQuery('   ')).toBeUndefined();
    expect(resolveBrowserTimeZoneQuery('Not/AZone')).toBeUndefined();
    expect(resolveBrowserTimeZoneQuery('A'.repeat(65))).toBeUndefined();
    expect(resolveBrowserTimeZoneQuery(42)).toBeUndefined();
  });
});
