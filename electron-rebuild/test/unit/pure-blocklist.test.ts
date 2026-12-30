// test/unit/pure-blocklist.test.ts — BL-1/BL-2: port smb_test.go TestBlocked
// + TestBlockedURL cases.
import { describe, expect, it } from 'vitest';
import { blocked, blockedURL, BLOCK_PATTERNS, parseAllowList, hostAllowed } from '../../src/shared/pure/blocklist';

describe('BL-1/BL-2 blocked(host) (smb_test.go cases)', () => {
  it.each([
    'googletagmanager.com', 'www.google-analytics.com', 'ads.facebook.com',
    'connect.facebook.net', 'static.hotjar.com',
    'analytics.google.com',
  ])('blocks %s', (h) => expect(blocked(h)).toBe(true));

  it.each([
    'google.com', 'sportybet.com', 'www.sportybet.com', 'juicystreamer.com', '', 'gstatic.com',
  ])('allows %s', (h) => expect(blocked(h)).toBe(false));

  it('BL-2: label boundary — notdoubleclick.net does not match', () => {
    expect(blocked('notdoubleclick.net')).toBe(false);
    expect(blocked('doubleclick.net')).toBe(true);
    expect(blocked('x.y.doubleclick.net')).toBe(true);
  });
});

describe('BL-1 blockedURL (smb_test.go cases)', () => {
  it('recaptcha path is blocked', () => {
    expect(blockedURL('https://www.google.com/recaptcha/api.js')).toBe(true);
  });
  it('plain google.com is NOT blocked', () => {
    expect(blockedURL('https://www.google.com/search?q=x')).toBe(false);
  });
  it('gtm is blocked', () => {
    expect(blockedURL('https://www.googletagmanager.com/gtm.js')).toBe(true);
  });
  it('sportybet is NOT blocked', () => {
    expect(blockedURL('https://www.sportybet.com/ng/m/')).toBe(false);
  });
});

describe('BLOCK_PATTERNS / allow override', () => {
  it('has a pattern for every BLOCK_LIST host (single source of truth)', () => {
    for (const h of BLOCK_LIST) expect(BLOCK_PATTERNS).toContain(`*://*.${h}/*`);
    expect(BLOCK_PATTERNS).toContain('*://www.google.com/recaptcha*');
  });
  it('parseAllowList trims, lowercases, drops empties', () => {
    expect(parseAllowList(' Sporty.net, ,GSTATIC.com ')).toEqual(['sporty.net', 'gstatic.com']);
    expect(parseAllowList(undefined)).toEqual([]);
  });
  it('hostAllowed matches on a label boundary', () => {
    expect(hostAllowed('static.sporty.net', ['sporty.net'])).toBe(true);
    expect(hostAllowed('notsporty.net', ['sporty.net'])).toBe(false);
  });
});
