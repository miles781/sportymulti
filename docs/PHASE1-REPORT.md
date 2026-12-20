# Phase 1 report — Skeleton (TRD 14 phase 1)

## Requirement IDs done
EL-1 (BaseWindow 1360x860 min 980x600, dark), EL-2 (app:// protocol, origin
app://shell, no file://, CSP header per SEC-2), EL-3 (ipcMain.handle +
contextBridge window.smb, one typed function per channel), EL-4
(webContents.send events per 4.3), EL-29 (single-instance lock, second
launch focuses first), EL-30 (uncaughtException/unhandledRejection/
render-process-gone/child-process-gone logged), EL-31 (120ms debounced
relayout on resize/maximize/unmaximize/fullscreen), EL-35 (ResizeObserver
reports top-bar height, clamped 40-240), PM-6 (topbar clamp + idempotent),
PM-12 (startup restore driven by MAIN, not the renderer), PM-14 (window
defaults), CFG-1/2/3 (missing/corrupt config: defaults, .corrupt-<t> rename,
notice), CFG-6/CFG-7/ST-2/ST-6 (serialized atomic saves, unique temp, .bak,
0600), CFG-3 (layout never persisted), ST-1/ST-5/ST-11 (typed settings
get/set with allow-list, defaults), ST-7/B13 (null maps recreated), AU-8
(threshold refusal), AU-6 (interval 0 = keep), AU-11 (enabled forced false on
load), AU-13/F-10 (label/mode/number/interval validation), S6 (unknown keys
rejected, create nothing), LG-1/LG-2 (512 ring, tail defaults), LG-4
(rotation >5MB, keep 3, tested), LG-5 (redaction helpers + tests), LG-6
(process handlers), IPC-1 (sender + frame origin + schema per channel,
Result<T> envelope), IPC-3 (all 4.2 channels wired main+preload, contract
test), B12 analog (no arg slicing: schemas), PM-19 (empty close-pane label
rejected at schema), UI-3 (guarded wrapper in shell UI), UI-6 (toast
component, no alert(), errors persist), UI-9 (startup failure panel +
window handlers), UI-8 (buttons disable while running), DK-2 (two-row
toolbar: row 1 core, row 2 collapsible Automation; rows band), DK-3 (menu:
Ctrl+R, Ctrl+Shift+R, Ctrl+L, Ctrl+1..5, F8, Ctrl+Shift+D, Ctrl+Shift+L,
Ctrl+,, Esc; no accelerator on Cash Out All / arming; shortcut list in
Settings), DK-6 (chrome text unselectable, no mobile CSS), DK-7 (labels,
aria-labels, focus-visible rings; full pass in phase 7), SEC-1 (pane options
factory, enforced in paneManager), SEC-2 (shell webPrefs + CSP), SEC-6 (all
permission requests denied), SEC-8 (shell preload: frozen typed functions,
no ipcRenderer leak), SEC-11 (web-contents-created: webview denied, shell
navigation locked to app://shell, window.open policy), SEC-12/BLD-6 (CI:
typecheck+lint+test+audit; pinned lockfile), SEC-16 (config validation on
load + set), EL-22 (refuse remote-debugging-port/inspect args), EL-25
(devTools only with SM_DEVTOOLS), EL-37 (UA token stripped; Chrome-style UA),
SS-5 (shell views use non-persistent partition, app:// only), ST-9 (Electron/
Chromium/Node versions, data path, log path, Reset to defaults), ST-10 (no
device id), ST-8/D-6 (SM_URL not documented), BLD-1 (repo layout, scripts,
strict TS), BLD-3 (electron pinned exact 35.6.0), BLD-4 (ESLint+Prettier+
tsc; CI fails on warnings), BLD-7 (no binaries in git, .gitignore), BLD-9
(4.0.0-alpha.1).

## IDs not done (and why)
- TP-2 full contract tests over a real IpcMainEvent sender: unit tests cover
  schemas + channel wiring statically; live invoke tests need the running app
  (planned in test/integration with Playwright _electron — phase 2).
- Fuses (SEC-10) are declared for the package step (@electron/fuses script
  stub present); the binary is not packaged in this sandbox (Windows-only
  electron-builder target; BLD-2 package script present but unrun).
- S15 (second instance) not yet tested live; lock code implemented.
- Shell view a11y audit (axe) deferred to phase 7 (DK-7 partially done).

## Tests run (all green)
- `npx tsc -p tsconfig.json --noEmit` — clean.
- `npx eslint src test scripts --max-warnings 0` — clean.
- `npx vitest run` — 132 passed, 0 failed, 11 files:
  pure-urlpolicy (NV-1 verbatim table), pure-layout (PM-4 AC numbers),
  pure-mirror (MR-2/3/4 legacy table), pure-blocklist (BL-1/2),
  pure-decide (TP-1 decision table 12.3 row by row), pure-money (CO-14),
  configStore (CFG-1..8, ST-5/6/7, AU-6/8/11/13, 50-save concurrency),
  logger (LG-1/2/4), redact (LG-5), ipc-schema (IPC-1), testmap
  (IPC-3 wiring, dead-channel ban F-7, SEC-4 innerHTML ban, UI-6 alert ban,
  SEC-7 executeJavaScript ban).
- Boot verification under Xvfb: window + 3 shell views + 5 panes created,
  block list cancels s.sporty.net subresources, config saved with paneCount.

## Could not verify here
- Windows packaging (BLD-2/BLD-6 Windows runner): needs a Windows host.
- safeStorage native DPAPI path (sandbox has no secret service) — refusal
  path + API shape verified; target-PC check remains (A-2).
- NF-1..NF-3 numbers need the reference PC + the original .exe baseline.

## New open questions
See OPEN_QUESTIONS.md items 1-10 (executeInMainWorld shorthand-function bug,
Electron 35.6.0 pin requirement, Ctrl+Q reservation, and the carried-over
TRD O-3/O-5/O-9/O-12/O-13/O-16).
