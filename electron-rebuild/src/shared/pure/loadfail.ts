// Classify main-frame did-fail-load codes (TRD 8.1). -3 ERR_ABORTED, -106 ERR_INTERNET_DISCONNECTED.
export type LoadFailClass = 'ignore' | 'offline' | 'failed';

export function classifyLoadFailure(code: number): LoadFailClass {
  if (code === -3) return 'ignore'; // navigation superseded/interrupted; another load follows
  if (code === -106) return 'offline'; // no network
  return 'failed';
}