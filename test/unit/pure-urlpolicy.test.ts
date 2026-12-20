// test/unit/pure-urlpolicy.test.ts — NV-1: "Port the table verbatim as a
// unit test" (legacy internal/smb/urlpolicy_test.go:9-43).
import { describe, expect, it } from 'vitest';
import { normalizeURL } from '../../src/shared/pure/urlpolicy';

describe('NV-1 NormalizeURL (urlpolicy_test.go table, verbatim)', () => {
  it.each([
    ['https://www.sportybet.com/', 'https://www.sportybet.com/'],
    ['https://www.sportybet.com/ng/m/sports/live', 'https://www.sportybet.com/ng/m/sports/live'],
    ['http://example.com/x?y=1', 'http://example.com/x?y=1'],
    // bare hostname -> https://
    ['www.sportybet.com', 'https://www.sportybet.com/'],
    ['www.sportybet.com/ng/m/', 'https://www.sportybet.com/ng/m/'],
    ['sportybet.com', 'https://sportybet.com/'],
    // whitespace trimmed
    ['  https://www.sportybet.com/  ', 'https://www.sportybet.com/'],
  ])('accepts %s -> %s', (input, want) => {
    expect(normalizeURL(input)).toBe(want);
  });

  it.each([
    [''],
    ['   '],
    ['javascript:alert(1)'],
    ['data:text/html,<script>alert(1)</script>'],
    ['file:///C:/Windows/System32/calc.exe'],
    ['chrome://settings'],
    ['vbscript:msgbox'],
    ['about:blank'],
    ['javascript:alert(1)  '], // trailing space doesn't rescue it
    ['JavaScript:alert(1)'], // case-insensitive scheme still rejected
    ['javascript%3Aalert(1)'], // no ://, https:// prefixed, invalid host -> rejected
  ])('rejects %j', (input) => {
    expect(normalizeURL(input)).toBe('');
  });
});
