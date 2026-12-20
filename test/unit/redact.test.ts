// test/unit/redact.test.ts — LG-5/SEC-17: no credentials, no query strings.
import { describe, expect, it } from 'vitest';
import { safeUrl, trunc, redactDigits } from '../../src/shared/pure/redact';

describe('LG-5 URL redaction: origin + path only', () => {
  it('strips query and fragment', () => {
    expect(safeUrl('https://www.sportybet.com/ng/m/me?session=SECRET&bizCode=1'))
      .toBe('https://www.sportybet.com/ng/m/me');
    expect(safeUrl('https://x.com/a#frag')).toBe('https://x.com/a');
  });
  it('unparsable -> [url]', () => {
    expect(safeUrl('not a url at all')).toBe('[url]');
  });
  it('trunc shortens', () => {
    expect(trunc('abcdefghij', 5)).toBe('abcd...');
    expect(trunc('abc', 5)).toBe('abc');
  });
  it('redactDigits hides phone-shaped numbers', () => {
    expect(redactDigits('phone 08012345678 here')).toBe('phone *** here');
  });
});
