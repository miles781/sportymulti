// src/main/openBetsClient.ts — CO-1, CO-2, CO-3, SS-4, SEC-15.
// The ONLY code allowed to read a pane session, through session.fetch of
// that pane's partition (SS-4). Host-locked to www.sportybet.com (SEC-15).
// UA = Android mobile (matches the legacy request), Referer = open-bets page,
// 15 s timeout via AbortSignal (verified in spike S-3).

import type { Session } from 'electron';

export const OPEN_BETS_API = 'https://www.sportybet.com/api/ng/realSportsGame/openbets';
export const OPEN_BETS_PAGE = 'https://www.sportybet.com/ng/m/my_accounts/open_bets?from=nav_bar';
const UA = 'Mozilla/5.0 (Linux; Android 10) Mobile Safari/537.36';
const TIMEOUT_MS = 15000;

export interface Bet {
  id: string;
  orderId: string;
  stake: number;
  cashOutAmount: number;
  isCashable: boolean;
  home: string;
  away: string;
  orderType: string;
}

/** CO-2: the exact legacy mapping of the openbets payload. */
export function mapOpenBets(body: unknown): Bet[] {
  const root = body as { data?: { orderList?: unknown[] }[] };
  const out: Bet[] = [];
  for (const d of root?.data ?? []) {
    for (const o of d?.orderList ?? []) {
      const ord = o as Record<string, unknown>;
      const betList = Array.isArray(ord.betList) ? ord.betList as Record<string, unknown>[] : [];
      const match = (betList[0]?.matchInfo ?? {}) as Record<string, unknown>;
      out.push({
        id: String(ord.orderId ?? ''),
        orderId: String(ord.orderId ?? ''),
        stake: num(ord.stakeAmount),
        cashOutAmount: num(ord.cashOutAmount),
        isCashable: ord.cashAble === true,
        home: String(match.homeTeamName ?? ''),
        away: String(match.awayTeamName ?? ''),
        orderType: String(ord.orderType ?? 'single'),
      });
    }
  }
  return out;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

export class OpenBetsClient {
  constructor(private ses: Session, private mockBase?: string) {}

  /** Throws with the legacy error strings (CO-2). */
  async fetchOpenBets(mockBase?: string): Promise<Bet[]> {
    const url = mockBase
      ? mockBase + '/api/ng/realSportsGame/openbets'
      : OPEN_BETS_API;
    if (!mockBase) {
      // SEC-15: host lock.
      const u = new URL(url);
      if (u.hostname !== 'www.sportybet.com') {
        throw new Error('open bets host not allowed');
      }
    }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    let resp: Response;
    try {
      resp = await this.ses.fetch(url, {
        headers: {
          'User-Agent': UA,
          Referer: mockBase ? mockBase + '/ng/m/my_accounts/open_bets' : OPEN_BETS_PAGE,
        },
        signal: ac.signal,
      });
    } catch (e) {
      throw new Error(String(e?.constructor?.name === 'AbortError' ? 'open bets timeout' : e));
    } finally {
      clearTimeout(timer);
    }
    if (resp.status !== 200) {
      throw new Error(`open bets HTTP ${resp.status}`);
    }
    let parsed: unknown;
    try {
      parsed = await resp.json();
    } catch (e) {
      throw new Error(`bad open bets response: ${String(e)}`);
    }
    return mapOpenBets(parsed);
  }
}
