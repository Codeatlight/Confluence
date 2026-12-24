import { describe, expect, it } from 'vitest';

import { safeNext } from './safe-next';

describe('where signing in goes next', () => {
  it('keeps paths inside the app', () => {
    expect(safeNext('/')).toBe('/');
    expect(safeNext('/b/123e4567-e89b-42d3-a456-426614174000')).toBe('/b/123e4567-e89b-42d3-a456-426614174000');
    expect(safeNext('/invite/abc_DEF-123?from=mail#join')).toBe('/invite/abc_DEF-123?from=mail#join');
  });

  it('goes home when there is nowhere to go', () => {
    expect(safeNext(null)).toBe('/');
    expect(safeNext('')).toBe('/');
  });

  it('never leaves for another site, however the address is disguised', () => {
    for (const next of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      // Browsers drop tabs and newlines from addresses, leaving "//evil.example"
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r\n/evil.example',
      '\t//evil.example',
      'javascript:alert(1)',
    ]) {
      expect(safeNext(next), JSON.stringify(next)).toBe('/');
    }
  });
});
