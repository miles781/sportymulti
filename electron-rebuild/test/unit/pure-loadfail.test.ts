import { describe, expect, it } from 'vitest';
import { classifyLoadFailure } from '../../src/shared/pure/loadfail';

describe('classifyLoadFailure', () => {
  it('ERR_ABORTED is ignored, not offline', () => expect(classifyLoadFailure(-3)).toBe('ignore'));
  it('ERR_INTERNET_DISCONNECTED is offline', () => expect(classifyLoadFailure(-106)).toBe('offline'));
  it.each([-7, -102, -105, -118, -202, -324])('%i is failed', (c) => expect(classifyLoadFailure(c)).toBe('failed'));
});