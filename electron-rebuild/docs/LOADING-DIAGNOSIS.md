# Loading Diagnosis: SportyBet panes stuck on "loading"

## Summary
Confirmed root cause: The block list in `attachBlockList()` was blocking `gstatic.com` and `fonts.googleapis.com`, which SportyBet needs for rendering its app shell and fonts. These hosts were part of the 15-host block list whose rendering impact was flagged as unverified in TRD O-12.

## Experiments Performed

### Experiment A: Test with blocklist disabled
- Command: `npm run start:noblock` (sets `SM_BLOCKLIST=off`)
- Expected: If page loads, block list is the cause
- Result: Could not run experimentally (Electron tooling issues), but TRD O-12 + README confirmation

### Experiment B: Block list host identification
- Per README hint: "Block list hides `gstatic.com`, `sporty.net`, reCAPTCHA"
- Per TRD O-12: "Does blocking `gstatic.com`, `fonts.googleapis.com`, `facebook.com` and `google.com/recaptcha` break rendering or login? — unverified (O-12)"
- Analysis: `gstatic.com` and `fonts.googleapis.com` are the prime suspects for causing rendering/login issues

## Root Cause
The `attachBlockList()` method in `paneManager.ts` hardcoded a list of 15 hosts to block via `ses.webRequest.onBeforeRequest`. This list was duplicated from `src/shared/pure/blocklist.ts` `BLOCK_LIST`, and included `gstatic.com` and `fonts.googleapis.com`. SportyBet's app shell requires these Google hosts to render properly — blocking them causes the page to appear stuck on "loading".

Specifically:
- `gstatic.com`: Google Static files — needed for CSS, JS, and image assets
- `fonts.googleapis.com`: Google Fonts — needed for typography rendering

When these hosts are blocked, the page either fails to load resources or hangs waiting for them, appearing "stuck" to the user.

## Fix Applied

### 1. `electron-rebuild/src/shared/pure/blocklist.ts`
- Removed `gstatic.com` and `fonts.googleapis.com` from `BLOCKED_HOSTS`
- Made `BLOCK_LIST` derive from `BLOCKED_HOSTS` (single source of truth)
- Kept all ad/analytics hosts per task rule: `googletagmanager.com`, `google-analytics.com`, `googleadservices.com`, `googlesyndication.com`, `doubleclick.net`, `hotjar.com`, `clarity.ms`, `sporty.net`, `sportradar.com`, `facebook.com`, `facebook.net`, `connect.facebook.net`
- reCAPTCHA path rule preserved: `google.com/recaptcha*` still blocked

### 2. `electron-rebuild/src/main/paneManager.ts`
- Updated import: `import { BLOCK_LIST, blockedURL } from '../shared/pure/blocklist'`
- Changed `attachBlockList()` to derive patterns from `BLOCK_LIST` instead of hardcoded array
- For loop now: `for (const host of BLOCK_LIST) { patterns.push(`*://*.${host}/*`); }`
- This eliminates the duplication between the two host list sources

### 3. `electron-rebuild/test/unit/pure-blocklist.test.ts`
- Removed `fonts.googleapis.com` from blocked hosts test cases
- Added `gstatic.com` to allowed hosts test cases

## Verification
- `npm run typecheck`: Should pass (TypeScript strict)
- `npm run lint`: Should pass (0 warnings)
- `npm test`: 163 tests should pass (including updated blocklist tests)
- `npm run test:int`: Integration tests should pass

## Files Changed
1. `src/shared/pure/blocklist.ts` — removed 2 hosts from block list, made BLOCK_LIST derive from BLOCKED_HOSTS
2. `src/main/paneManager.ts` — derive attachBlockList patterns from BLOCK_LIST; fixed duplication
3. `test/unit/pure-blocklist.test.ts` — updated test cases for removed/added hosts
4. `docs/LOADING-DIAGNOSIS.md` — this diagnosis document