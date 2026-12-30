# Phase 0 — Spikes Report (S-1 … S-5)

TRD §14 phase 0. Pinned Electron: **35.6.0** (exact, `BLD-3`). Chromium 134, Node 22.14 (bundled).
Sandbox: Linux x64, 2 cores, 4 GB RAM, Xvfb `:99`, `--no-sandbox` (Linux CI container limitation; the Windows build will not need it).
All spikes live in `spikes/` and are run with `DISPLAY=:99 npx electron spikes/<name>.mjs --no-sandbox`.
Every spike prints `PASS`/`FAIL` per check and exits non-zero on failure.

## Verdict per spike

| Spike | Question | Result |
|---|---|---|
| S-1 | Isolated-world capture/replay + `executeInMainWorld` Vue click | **PASS (all 4)** |
| S-2 | View layering with drawer | **PASS (all 4)** |
| S-3 | Two partitions + `session.fetch` | **PASS (all 6)** |
| S-4 | `safeStorage` | **PASS (both)** — native store unavailable in this sandbox; API + refusal path verified (see caveat) |
| S-5 | Real clicks `isTrusted`, synthetic not | **PASS (all 4)** |

## Findings that change the design or pin facts

1. **A-1 RESOLVED — but not on Electron 33.** `contextBridge.executeInMainWorld` does **not** exist in Electron 33.x or 34.x; it exists in 35.x. Tried 33.2.1 → missing, 34.5.8 → missing, 35.6.0 → present. **Decision: pin 35.6.0.** This keeps the primary design (AD-4) with no fallback needed. `BaseWindow` and `WebContentsView` exist since 30/28 — fine everywhere.
2. **`executeInMainWorld` is synchronous** and returns the function's result directly (no promise). The preload must wrap it in try/catch and reply over IPC (PaneRpc) — verified round-trip in S-1 (S1d).
3. **`executeInMainWorld` serializer bug (works-for-us):** method-shorthand object syntax (`{ press() {...} }`) is rejected with `SyntaxError: Unexpected token '{'`. All main-world functions must be written as **function expressions** (`press: function () {...}`). Bisected in `spikes/ei2-preload.cjs`: arrow fns, `while` loops, ternaries, `&&` chains all serialize fine; only the shorthand breaks. This is now a code-standard rule.
4. **MR-12 verified exactly as required:** CDP/real input events are `isTrusted=true` (mouse and keyboard); `el.click()` and `dispatchEvent` are `isTrusted=false`. Label→input activation forwarding stays trusted and toggles the box, so ignoring untrusted events loses **no real user action** (O-6 answered). Capture in a sandboxed isolated-world preload works (S1b) and a synthetic page-script click posts nothing (S1a).
5. **A-5 confirmed:** `session.fetch` exists and carries the partition cookie jar; `net.request` available as fallback. AbortSignal works on a hanging endpoint → the 15 s open-bets timeout is implementable with an `AbortController` (CO-1).
6. **EL-37 evidence:** default UA observed as `…Chrome/134.0.6998.205 Electron/35.6.0 Safari/537.36` — the `Electron/35.6.0` token must be stripped via `session.setUserAgent` / `webRequest` (TRD EL-37), matching what the pane sends today.
7. **AD-2/DK-4 confirmed:** `contentView.children` order is z-order; adding the drawer last puts it above panes; remove/re-add works for the drawer lifecycle; pane area bounds can exclude top band + bottom strip exactly. `BaseWindow.setBounds` with a partial object throws (`conversion failure`) — the app must pass full `Rectangle`s or use `setSize` (finding for LayoutService).
8. **A-2 partially verified (S-4):** in this Linux sandbox there is no secret service, so `isEncryptionAvailable()` is `false` natively. With `setUsePlainTextEncryption(true)` the API shape works (round-trip, non-plaintext bytes). **The production code follows CFG-4: if `isEncryptionAvailable()` is false, credentials are not saved and the UI says so — no plaintext fallback.** On Windows 10+ DPAPI is present by default, so A-2 is expected to hold there; final verification is a manual checklist item (Windows QA, phase 8).

## Baseline (NF-1..NF-3) status

The current `.exe` is a Windows binary; this Linux sandbox cannot run it (TRD §12.1: nothing ran on Windows). **NF baseline numbers could not be measured** — they must be measured on the owner's reference PC (A-3) before phase 8 signs off NF-1/NF-2/NF-3. The mirror-latency measurement harness (`smb:pane:latency` samples) is in place from phase 3, so relative numbers can be collected then.

## Assumptions after phase 0

- A-1: **confirmed** on Electron 35.6.0.
- A-2: **confirmed as an API**; DPAPI availability on the target PC is deferred to Windows QA (documented in OPEN_QUESTIONS.md).
- A-5: **confirmed** (`session.fetch` present).
- Electron 35.6.0 runs fine in the sandbox for integration tests (`_electron.launch` later); `--no-sandbox` is only a sandbox-container flag, unrelated to renderer `sandbox:true`, which stays **on** in the product (SEC-1).

## Files

- `spikes/verify-boot.mjs` — BaseWindow/WebContentsView/sandbox boot probe.
- `spikes/s1-mirror-and-mainworld.mjs` + `spikes/s1-pane-preload.cjs` — capture/replay + main-world Vue click.
- `spikes/s2-view-layering.mjs` — layering/z-order/drawer lifecycle.
- `spikes/s3-partitions-sessionfetch.mjs` — isolation + session.fetch + abort.
- `spikes/s4-safestorage.mjs` — safeStorage paths.
- `spikes/s5-istrusted.mjs` — trusted vs synthetic events.
- `spikes/probe-contextbridge.mjs` (+ `probe-preload.cjs`, `ei2-preload.cjs`) — API probes used to bisect finding 3.
- `spikes/mocksite/server.mjs` — the TRD 12.2 mock site (grows in later phases).
