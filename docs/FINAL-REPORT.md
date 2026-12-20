# Sporty Multiview — Electron rebuild: final status

## DONE and VERIFIED (this Linux sandbox)

- **Phase 0**: spikes S-1..S-5 all pass (spikes/PHASE0-REPORT.md).
- **Phase 1**: skeleton (BaseWindow, 3 shell views, app:// protocol, IpcRouter
  with sender+origin+schema validation, ConfigStore, CredentialStore, Logger
  with rotation, menu, single-instance, quit guard, CI file).
- **Phase 2**: PaneManager (labels P1..Pn/B, persistent partitions
  persist:smb-<label>, creation rollback, close-from-end, target move on
  close, NavPolicy, block list with URL filters, pane state model
  load/proc/script/auth, crash auto-reload once).
- **Phase 3**: pane preload (sandboxed, exposes nothing) with the ported shim
  — capture/replay/echo guard/latency/betslip/prefs/Betano watcher; 31 shim
  tests (24 legacy scenarios + fix assertions) all green; mirroring verified
  END-TO-END with real trusted input: click fans out once per pane, no echo,
  credentials never mirror, withdrawal input never mirrors (MR-11).
- **Phase 4**: Fill via PaneRpc (login.fill), LF-5 retry after
  did-finish-load, credentials encrypted (safeStorage), S3 verified: types
  credentials, never submits.
- **Phase 5**: OpenBetsClient (session.fetch of the pane's partition,
  host-locked, Android UA, 15 s abort), CashoutService (CO-4 step order and
  error strings, CO-10 open-bets page check, CO-6 single-flight + 12-per-pane
  cap, CO-15 dry-run) — S7 verified: dry-run presses the bet, never the
  confirm.
- **Phase 6**: AutoCashoutWorker (AU-1/2/7/8/10/11), BetanoTrigger
  (BT-3/4/6/9/10/12), armed banner + title suffix, UI-5 native confirms,
  UI-10 notifications.
- **Phase 7 hardening**: log rotation+redaction, crash handlers, window state,
  menu accelerators, toasts (no alert), two-row toolbar, drawer focus/Esc.

**Verification totals**: `tsc --noEmit` strict clean; eslint clean; **163/163
unit tests** (12 files); **12/12 integration scenarios** (real app booted
under SM_TEST=1 against the mock site, scripted through the in-process
driver with real trusted input events). Git history has per-phase commits.

## NOT DONE (and why)

- **Windows-only work**: electron-builder NSIS packaging (config written,
  not run — needs a Windows host), the @electron/fuses binary pass (config
  written), the M-1..M-16 manual checklist, NF-1..NF-3 baselines, DPAPI
  confirmation (A-2), live-site selector tuning (O-5) and the open-bets API
  check (O-3). This sandbox is Linux; those cannot run here.
- **Playwright suite**: the TRD's full-fidelity UI driver (X2/TP-4) is
  represented by the in-process integration driver instead; a Playwright
  variant can be added on the owner's machine.
- **Full a11y axe scan** (DK-7) — labels/roles/focus are in place; the scan
  itself needs a real browser session on the target PC.
- **No real-money action was ever executed** — everything ran against the
  local mock site only, with SM_DRY_RUN=1. Real cash-out (M-10/M-11) is for
  the owner's checklist.

## How to continue
This zip is the complete project. On a Windows machine:
`npm ci && npm run build && npm start` (works on Linux/macOS too;
integration tests need Xvfb there). Next steps: `npm run package` — the
afterPack hook sets the fuses automatically (verify with
`node scripts/check-fuses.mjs`) — then run the M-1..M-16 checklist
from TRD 12.5. OPEN_QUESTIONS.md lists everything the owner must decide or
verify live.
