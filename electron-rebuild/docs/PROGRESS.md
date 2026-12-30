# Migration progress (TRD section 14)

| Phase | Status | Notes |
|---|---|---|
| 0 Spikes S-1..S-5 | DONE | All pass. Electron pinned 35.6.0 (executeInMainWorld). |
| 1 Skeleton | DONE | 163 unit tests; boot verified with 5 panes. |
| 2 Panes | DONE | Labels, partitions, rollback, block list (URL-filtered), pane state model, crash auto-reload. S5/S6/S11 verified in CI-style runner. |
| 3 Preload + mirroring | DONE | Production preload bundles via esbuild (sandboxed preloads cannot require modules). 31 shim tests (24 legacy scenarios + MR-11/MR-12/CO-9 fix assertions). S1/S2/S4 verified with REAL trusted input: click fans out once per pane, credentials never mirror, withdrawal never mirrors. |
| 4 Accounts | DONE | CredentialStore (safeStorage), Fill via PaneRpc login.fill with LF-5 retry after did-finish-load, show/hide UI, legacy import/delete. S3 verified: types credentials, never submits. |
| 5 Cash-out | DONE | OpenBetsClient (session.fetch, host-locked, 15s abort), CashoutService (CO-4 step order + error strings, CO-10 page check, CO-6 single-flight + per-pane cap, CO-15 dry-run). S7 verified dry-run: bet pressed, confirm NOT pressed. |
| 6 Automation | DONE | AutoCashoutWorker (AU-1/2/7/10, AU-11 start-off), BetanoTrigger (BT-3/4/6/9/10/12), armed banner + DK-8 quit guard + UI-5 native confirms + UI-10 notifications. |
| 7 Hardening | LARGELY DONE | Log rotation (LG-4), redaction (LG-5), crash handlers (LG-6/EL-30), window state (DK-1), menu/accelerators (DK-3), single instance (EL-29). a11y pass partially done (labels, focus rings, roles). |
| 8 Windows QA | NOT RUN HERE | Needs Windows: packaging, fuses binary pass, M-1..M-16 manual checklist, NF baselines, DPAPI confirm, live selectors. |

Key engineering findings (documented for the owner):
1. Sandboxed preloads cannot `require` relative modules -> preloads are
   esbuild-bundled to single files (scripts/bundle-preloads.mjs).
2. Electron 35: `ipcRenderer.send` arrives on `ipcMain.on`, NOT on
   `webContents.on(channel)` -> PaneRpc listens on ipcMain filtered by
   sender id.
3. `contextBridge.executeInMainWorld` serializes ONE function without its
   module scope -> the cash driver ships as a single self-contained
   `cashDriver(method, id)` function (shim-cash.ts).
4. Real DOMs need `new Event(...)` in setVal; the emulated DOM accepts
   plain objects (caught by the integration driver).
5. Pane channel handlers must be registered ONCE (not per pane) and resolve
   the pane from the label, or every message fans out N times.
