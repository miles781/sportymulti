# Sporty Multiview (Electron rebuild) — Windows quick-start

Electron 35.6.0 (pinned, BLD-3) rebuild of the Go+Wails shell, per `TRD.md`.
Everything in this repo was built and verified on Linux: **TypeScript strict
clean, ESLint 0 errors / 0 warnings, 163/163 unit tests, 12/12 integration
scenarios** (real app booted against a mock betting site, driven with real
input events; cash-out ran in dry-run). What still needs **your Windows
machine** is listed in "What you must verify on Windows" below.

## What this app is

A native window that shows several SportyBet (and Betano) panes at once and
keeps them in sync: a click or stake typed in one pane is replayed in the
others; credentials and withdrawal amounts are never mirrored. It can fill
logins (without submitting), list open bets, and cash out (optionally
automatic at a configured profit), with a dry-run mode for everything.

## Requirements (Windows 10/11, x64)

| Tool | Version | Check |
| --- | --- | --- |
| Node.js | 20 or newer (22 LTS recommended) | `node -v` |
| npm | 10+ (bundled with Node) | `npm -v` |
| Git | any recent | `git --version` |

No compiler toolchain is needed: the app is pure JavaScript/TypeScript, and
`electron-builder` downloads the prebuilt Electron runtime.

## First run (5 minutes)

Open **PowerShell** in the extracted folder:

```powershell
npm ci            # installs dependencies (a few minutes; downloads Electron)
npm run build     # compiles TS -> dist/, bundles preloads, copies assets
npm start         # runs the app  (same as: npx electron .)
```

The app opens with 5 SportyBet panes (P1..P5) plus the Betano pane strip
(B). The first pane opens on `https://www.sportybet.com/` — on your PC the
live site loads directly; no mock server is involved unless you set
`SM_TEST=1`.

Prefer a one-liner? `npm run dev` = build + start.

## Daily use

- Panes are labeled P1..Pn (SportyBet) and B (Betano). The **Panels**
  dropdown in the toolbar sets how many SportyBet panes you want (1-5;
  raise the cap with `SM_PANES`); **Apply URL** navigates every SportyBet
  pane to the URL bar's address.
- Type/click in any pane: actions replay in the other SportyBet panes
  (odds toggles, stake fields, betslip). Credentials, OTP and withdrawal
  amounts never mirror.
- **Fill** (per-pane button or **F8**): types the stored login into that
  pane's form and stops — it never presses Sign in.
- **Cash Out All** (red toolbar button): cashes out every cashable bet on
  all panes. With `SM_DRY_RUN=1` the app presses each bet but never the
  confirm.
- **Automation row** (Automation ▾): auto odds, auto confirm, cash-out
  floor ₦, auto cash-out at a target (% profit / ratio / ₦ cash-out),
  rebet, and the Betano **Goal trigger** (on a Betano goal, click the
  staged option in all panes). Auto cash-out starts **OFF** after restart
  and pauses after 5 consecutive failures; an armed banner shows in the
  title bar while any worker runs.
- Credentials are stored encrypted with Windows DPAPI (Electron
  `safeStorage`) — never in plaintext config, never in the renderer.
- Logs and config live under
  `%APPDATA%\Sporty Multiview\` (note the space) — `logs\multiview.log`,
  `config.json`, per-pane session `Partitions\`; set `SM_USER_DATA` to
  relocate. Logs rotate (3 kept) and are redacted.

## Commands

```powershell
npm run typecheck   # TS strict check, no emit
npm run lint        # ESLint, 0 warnings tolerated
npm test            # 163 unit tests (Vitest)
npm run build       # tsc + bundle preloads (esbuild) + copy assets
npm start           # run the app from dist/
npm run dev         # build + start
npm run test:int    # integration suite: boots the REAL app against a mock
                    # site (SM_TEST=1, SM_DRY_RUN=1) - 12 scenarios
npm run package     # build + electron-builder NSIS x64 installer (Windows)
```

On Linux/macOS the integration suite needs a virtual display
(`Xvfb :99 & DISPLAY=:99 npm run test:int`); on Windows it runs as-is.

## Environment variables

| Var | Effect |
| --- | --- |
| `SM_USER_DATA` | Data directory (config, logs, partitions, credentials) |
| `SM_PANES` | Raise the pane cap above 5 (configStore caps at 5 by default) |
| `SM_DEVTOOLS=1` | Open DevTools on shell + panes (debug builds only) |
| `SM_TEST=1` | Test mode: mock site at `http://127.0.0.1:<SM_MOCK_PORT>`, in-process scenario driver; ignored when packaged |
| `SM_DRY_RUN=1` | Cash-out dry-run: presses the bet, never the confirm |
| `SM_MOCK_PORT` | Port for the test-mode mock site |
| `SM_NO_QUIC=1` | Disable HTTP/3 QUIC (helps on flaky networks; log noise: "quic_connection.cc ... Fails to find on path connection IDs") |
| `SM_BLOCKLOG=1` | Log each blocked hostname once (debug bisect aid) |
| `SM_BLOCK_ALLOW=a.com,b.net` | Exempt these hosts (and subdomains) from the block list (debug bisect aid) |
| `SM_UA=desktop` | Use desktop UA instead of mobile UA for SportyBet panes |
| `SM_FRESH_NET=1` | Reset transient network state (close connections, clear DNS + HTTP cache) at startup |
| `SM_CLEAR_SW=1` | Clear service workers + cache storage at startup |

## Building the Windows installer

```powershell
npm run package
```

This produces, in `out\`:

- `win-unpacked\Sporty Multiview.exe` — the raw app
- `Sporty Multiview Setup <version>.exe` — NSIS per-user installer
  (x64, `asInvoker`, user-selectable install dir, desktop shortcut)

**Fuses are baked in automatically**: `electron-builder.yml` wires the
`afterPack` hook (`scripts/builder-after-pack.mjs`) to
`scripts/set-fuses.mjs`, which flips them in the exe *before* NSIS packs it.
Then verify them yourself:

```powershell
node scripts\check-fuses.mjs "out\win-unpacked\Sporty Multiview.exe"
# or: npx @electron/fuses read --app "out\win-unpacked\Sporty Multiview.exe"
```

Required states (from `scripts/fuses.config.json`):

| Fuse | State |
| --- | --- |
| `RunAsNode` | disable (`ELECTRON_RUN_AS_NODE` off) |
| `EnableNodeOptionsEnvironmentVariable` | disable (`NODE_OPTIONS` off) |
| `EnableNodeCliInspectArguments` | disable (`--inspect` off) |
| `OnlyLoadAppFromAsar` | enable |
| `EnableEmbeddedAsarIntegrityValidation` | enable |

## Project layout

```
src\main          main process (paneManager, ipcRouter, cashoutService,
                  autoCashoutWorker, betanoTrigger, logger, stores...)
src\preload       pane + shell preloads (esbuild-bundled, sandboxed,
                  contextIsolation: expose nothing to pages)
src\shell         chrome-top / status-bottom / drawer views (plain JS)
src\shared        IPC schemas + pure logic (shim-core, shim-cash, decide,
                  layout, mirror, urlpolicy, blocklist, money, redact)
test\unit         163 Vitest unit tests
test\integration  run-all.mjs (12 scenarios, real app under SM_TEST=1)
scripts           build/packaging helpers (bundle-preloads, copy-assets,
                  set-fuses, check-fuses, builder-after-pack)
spikes            phase-0 feasibility reports + the mock site
docs              phase reports + progress log
TRD.md            the full technical requirements document
```

## Security model (TRD section 7)

- `contextIsolation` + `sandbox` everywhere; preloads expose **nothing** to
  pages (no remote module, no nodeIntegration).
- No remote debugging port. Fuses (above) disable `ELECTRON_RUN_AS_NODE`,
  `NODE_OPTIONS`, `--inspect`, and enforce ASAR-only loading.
- Every IPC channel validates sender, frame origin, and payload schema
  (`ipcRouter.ts`); `app://` serves the shell UI.
- Credentials: DPAPI via `safeStorage` only; never sent to renderers.
- URL policy: panes only navigate to http/https with a host; the block list
  (`src\shared\pure\blocklist.ts`) blocks withdrawal/deposit-sensitive paths.
- `innerHTML` and `alert()` are banned (unit-tested ban).
- Log redaction + rotation; crash handlers dump stack to log, not to disk.

## What you must verify on Windows

This repo was verified on Linux to the maximum extent possible. The
following genuinely cannot run anywhere but your PC (details:
`docs\FINAL-REPORT.md`, `OPEN_QUESTIONS.md`):

1. **Boot smoke test**: `npm ci && npm run build && npm start` — the window
   opens, 5 panes come up, the live site loads in each pane.
2. **Packaging + fuses**: `npm run package`, then
   `node scripts\check-fuses.mjs "out\win-unpacked\Sporty Multiview.exe"`.
3. **DPAPI encryption**: save a credential, confirm it is unreadable in
   `%APPDATA%\Sporty Multiview\` files, survives app restart.
4. **Live-site behavior**: login fill (types but never submits), open-bets
   list, cash-out **dry-run first** (`SM_DRY_RUN=1`), mirroring on the real
   SportyBet UI. Live-site selectors are best-effort and config-overridable
   (O-5): if fill/cash-out controls moved, tune them and re-test.
5. **Open-bets API** (O-3/M-8): the client uses the pane's own session
   without `bizCode`; verify against the live endpoint.
6. **Real cash-out, minimum stake** (M-9 dry, M-10 live): do a dry run,
   then one minimal live cash-out before relying on automation.
7. **M-1..M-16 manual checklist** (TRD 12.5) — including the starred items
   that no automated test can cover.
8. **NF-1..NF-3 baselines**: cold-start time, memory with 6 panes, CPU idle.
9. **Legal** (O-1): confirm distribution rights and the logo asset origin
   before sharing the installer with anyone.

## Troubleshooting

- **`npm ci` fails on the Electron download** — set a mirror, e.g.
  `$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"`, re-run.
- **App window opens then closes immediately** — check
  `%APPDATA%\Sporty Multiview\logs\multiview.log` (redacted, rotated).
- **Panes don't load the site** — corporate proxy/VPN: Electron follows the
  system proxy; check the block list isn't matching your region's host.
- **Antivirus flags the unpacked exe** — expected for unsigned Electron
  binaries; the NSIS installer is the supported distribution form. The exe is
  not code-signed (owner-built; signing is a post-QA decision).
- **Integration suite hangs on Windows** — ensure no other instance is
  running (single-instance lock), then re-run `npm run test:int`.
- **Pane cap**: `$env:SM_PANES="8"` before `npm start` to raise it above 5.

## Troubleshooting: "the app doesn't run / nothing happens"

`npm start` now runs `scripts/launch.mjs`, which handles the usual causes:

| Symptom | Cause | Fix (automatic unless noted) |
| --- | --- | --- |
| No window, process exits silently | `ELECTRON_RUN_AS_NODE` is set (VS Code terminals set it) | Launcher clears it |
| `Cannot find module dist/main/main.js` | Never built / stale build | Launcher builds when `dist` is missing or older than `src` |
| "Electron failed to install correctly" | Electron download blocked | Re-run `npm ci`; allow GitHub release assets or set `ELECTRON_MIRROR` |
| App never opens a second time | Hidden zombie process holds the single-instance lock | End `Sporty Multiview` / `electron.exe` in Task Manager |
| Error box on launch | Startup exception | Dialog shows it; also saved to `%APPDATA%\Sporty Multiview\startup-error.txt` and `logs\multiview.log` |
| Panes load but login / captcha / odds are blank | Block list hides `gstatic.com`, `sporty.net`, reCAPTCHA | Test with `npm run start:noblock` (sets `SM_BLOCKLIST=off`); if that fixes it, trim `src/shared/pure/blocklist.ts` + `attachBlockList` |
| Site says unsupported browser / blank page | Old pane UA was malformed | Fixed: full Android-Chrome UA with the real Chromium version |
| `npm run test:int` hangs / fails on Windows | Path + `.bin/electron` shim bugs | Fixed: runner uses the real electron path |

## End-to-end tests with Playwright

`npm run test:pw` (Linux: `xvfb-run -a npm run test:pw`) starts the app in test mode with a debug port (`SM_TEST=1 SM_ALLOW_CDP=1`, never in packaged builds), attaches Playwright over CDP and drives the real top bar. It checks Panels 1-5 (pane count, selector, account rows, column widths), click mirroring from first/middle/last pane at every count, stake mirroring, login-field exclusion, sync scroll on/off, each Bet style, and mirroring after shrinking and regrowing the pane set.

## Where to read more

- `TRD.md` — full technical requirements (the contract this rebuild follows).
- `docs\FINAL-REPORT.md` — what is done and what is not, with evidence.
- `docs\PHASE0-REPORT.md` / `docs\PHASE1-REPORT.md` — feasibility + skeleton
  reports.
- `docs\PROGRESS.md` — per-phase progress log.
- `OPEN_QUESTIONS.md` — every decision or live check still owed.
