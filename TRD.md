# TRD — Sporty Multiview on Electron

| Field | Value |
|---|---|
| Document | Technical Requirements Document, v1.0 (draft for owner review) |
| Date | 2026-12-19 |
| Source analysed | `sportymultiview-repaired.zip` → `sportymultiview-replica/`, app version 3.0.0 (`main.go:23`), Wails v3.0.0-beta.34 (`main.go:25`, `go.mod:8`) |
| Target | Electron rebuild, Windows 10+ first |
| Status | Read-only analysis. The only file added to the project is this `TRD.md`. |

**Contents.** 0 How to read · 1 Purpose and goals · 2 System overview · 3 Functional requirements (3.0–3.14) · 4 Interface contracts · 5 Data · 6 Electron mapping · 7 Security · 8 Error handling and UI states · 9 Desktop UI · 10 Non-functional · 11 Defects not to port · 12 Test plan · 13 Build and CI · 14 Migration plan · 15 Open questions and assumptions · Appendix A Quality check

---

## 0. How to read this document

**Tags.** Every requirement carries one tag.

| Tag | Meaning |
|---|---|
| `[Existing]` | The code does this today. A `file:line` citation is mandatory. |
| `[Fix]` | The code does this wrongly today. Cites the code and the AUDIT.md finding ID. The Electron build shall do the corrected thing. |
| `[New]` | Needed for Electron or for desktop quality. Not in the code today. |

**Wording.** "Shall" = mandatory. "Should" = recommended. Every requirement carries a testable acceptance criterion (the AC column).

**Citations.** `file:line` or `file:a-b`. Paths are relative to `sportymultiview-replica/`. Line numbers were taken from the zip as supplied.

**ID prefixes.** `PM` pane management · `SS` sessions · `MR` mirroring · `LF` login fill · `TG` target · `CO` cash-out · `AU` auto cash-out · `BT` Betano / goal trigger · `PF` bet prefs · `NV` navigation · `BL` block list · `LT` latency · `ST` settings · `LG` logs · `IPC` contracts · `CFG` config · `EL` Electron mapping · `SEC` security · `UI` states · `DK` desktop UI · `NF` non-functional · `TP` tests · `BLD` build.

**Evidence base.**

| Source | Read |
|---|---|
| `README.md`, `docs/ARCHITECTURE.md`, `docs/HANDOFF.md` | Fully |
| `AUDIT.md` | It was supplied with the request, **not inside the zip**. Finding IDs and its line references are used as given. Where this TRD relies on a finding, the cited code was re-read. |
| Root `*.go` (15 files) | Fully |
| `internal/smb/*` (non-test) | `mirror.go`, `urlpolicy.go`, `blocklist.go`, `layout.go` fully; `vercmp.go` header only (unused by the UI path, see Q1 in AUDIT.md) |
| `internal/cdp/*` | `manager.go`, `discovery.go` fully; `cdp.go` the dial, read loop and call path; test files by name and header only |
| `assets/frontend/dist/index.html` | Fully (589 lines) |
| `scripts/shim_test.js` | Harness and ~15 of 24 test bodies; all 24 names. **Re-run here: 24 passed, 0 failed.** |
| `scripts/ui_wiring_test.js` | Assertion list only (needs an `agent-browser` CLI that is not in the project) |
| `docs/evidence/*`, `scripts/dom.js`, `scripts/ui_test_server.js`, `scripts/gen_audit_report.js`, `scripts/patch_footers.py` | Not read. They are vendor extractions and tooling, not behavior. |

**What was not run.** No Go toolchain was available, so nothing was compiled and no Go test was run. Nothing was run on Windows. Every statement about WebView2, Wails or live SportyBet/Betano behavior is from reading code and docs. Section 15 lists the open questions.

---

## 1. Purpose, users, goals, non-goals

**Context (5 lines).**

1. Sporty Multiview is a Windows desktop shell. It shows up to five SportyBet mobile-site panes side by side, plus one optional Betano pane (`README.md:20-41`).
2. Actions in one SportyBet pane (clicks, scroll, stake typing) replay in the others. Credential typing never does (`docs/HANDOFF.md:22-26`).
3. It reads open bets, cashes them out (single, all, or automatically on a threshold) and can place the staged bet in all SportyBet panes when Betano's score changes (`README.md:26-39`).
4. Today it is Go + Wails v3 beta + WebView2, and it reaches into WebView2 through an unauthenticated local debug port (`cdpmgr.go:60-80`).
5. This rebuild keeps the behavior, drops the debug-port workaround, and fixes the defects in AUDIT.md.

### 1.1 Users

One owner-operator on a Windows 10+ PC (`README.md:82`). They run several SportyBet accounts at once, one per pane. They are comfortable editing selectors in `config.json` (`docs/HANDOFF.md:236-243`). No multi-user, no remote users, no admin role.

### 1.2 Goals

| ID | Goal |
|---|---|
| G1 | Behavior parity with the current core for every feature in section 3. |
| G2 | One isolated browser session per pane, enforced by the platform, not assumed. |
| G3 | No local debug port. No plaintext passwords on disk. |
| G4 | The UI always tells the truth about what automation is armed and what failed. |
| G5 | Real-money actions are guarded (confirm, armed banner, quit guard). |
| G6 | Every defect in AUDIT.md has a stated required behavior (section 11). |
| G7 | Fully standalone. No control server, no telemetry, no auto-update (`docs/HANDOFF.md:34-40, 282-293`). |

### 1.3 Non-goals

| ID | Non-goal |
|---|---|
| NG1 | The vendor login gate, signed remote UI bundle, live-bundle polling and self-update. The replica removed them on purpose (`README.md:74-78, 166-169`). |
| NG2 | macOS or Linux builds in v1. (`README.md:199-201` already limits the Go build to Windows.) |
| NG3 | New betting features or strategies. Parity plus fixes only. |
| NG4 | Evading the betting sites' bot detection, rate limits or terms. |
| NG5 | Copying anything from `docs/evidence/` into the new repo. It holds strings and a script extracted from the vendor's binary (AUDIT.md R6). |
| NG6 | A legal opinion. `README.md:236-240` already warns that automating a betting site may breach its terms. That risk stays with the owner. |

---

## 2. System overview

### 2.1 Current architecture (from the code)

```
                         ┌──────────────────────────── SportyMultiview.exe (Go, one process) ─────────────────────────────┐
 config.json  ◄────────► │ cfg.go  (cfgMu, atomic tmp+rename save)                                                        │
 multiview.log ◄──────── │ xlog.go (512-line ring + append file)                                                          │
                         │                                                                                                │
 Shell window            │ shell.go  Bridge.ShellCall / ShellSend  ◄── Wails runtime ◄── index.html (window.api)          │
 (Wails, dark,           │    └ smCall: 18 verbs                                                                          │
  1360x860, min 980x600) │ native.go shell window, paneBroadcast*, targetCookie                                           │
   toolbar + rows (top)  │ layout.go + internal/smb/layout.go   one row of n full-height columns, 8px gap                 │
   drawer (right, HTML)  │ pane.go   winPane list, onPanelMsg router, paneBroadcastMirror, goal trigger                   │
   cash status (HTML)    │ cashout.go  fetchOpenBets (net/http + target cookies), cashOutOne/All, autoTick workers        │
        ▲                │ cdpmgr.go + internal/cdp   debug port 9223 ──► per target: addScript, Fetch filter, getCookies │
        │ Wails events   │                                                                                                │
        │ (8 emitted)    │ pane_windows.go  SetParent(WS_CHILD) + SetWindowPos per pane                                   │
        │                └───────────────┬──────────────────────────────────────────────────────────────▲────────────────┘
        │                                │ ExecJS(string)                                                │ chrome.webview.postMessage({ch,args})
        │                                ▼                                                               │ → RawMessageHandler (rawmessage.go)
        │                  Pane webviews (WebView2 child windows, ONE shared browser process, no per-pane profile set)
        │                  each runs: coreShimJS + smCashJS (panelscript.go) — in the PAGE's own JS world
        └──────────────────────────────  sportybet.com / betano.com pages
```

Facts behind the diagram:

- Boot order is fixed: `loadCfg` → `cdpBoot` → `application.New` → `newNative` → `go cdpServe` → `app.Run` (`main.go:38-72`).
- `cdpBoot` must run before the first WebView2 environment exists, because it sets `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` (`cdpmgr.go:60-80`, `main.go:40-44`).
- Pane messages come in through `RawMessageHandler` (`main.go:62`, `rawmessage.go:19`). UI calls come in through the bound `Bridge` service (`main.go:53-55`, `shell.go:39`).
- Panes are real child windows of the shell, placed with `SetWindowPos` (`pane_windows.go:48-64, 78-97`).

### 2.2 Target Electron architecture

```
┌──────────────────────────────── MAIN PROCESS (Node, TypeScript) — all business logic ────────────────────────────────┐
│ app lifecycle · single-instance lock · Menu/shortcuts · BaseWindow                                                    │
│ ConfigStore · CredentialStore(safeStorage) · Logger(rotating) · IpcRouter(validates sender+schema)                    │
│ PaneManager · LayoutService · NavPolicy · BlockList(webRequest) · MirrorRouter · PaneRpc                              │
│ CashoutService · AutoCashoutWorker(s) · BetanoTrigger · PrefsService · OpenBetsClient(session.fetch) · Notifier        │
└──────┬─────────────────────────────────────────┬───────────────────────────────────────────────┬──────────────────┘
       │ ipcMain.handle / webContents.send        │ webContents.send / ipcMain.on                   │ session per pane
       ▼                                          ▼                                                 ▼
┌─────────────────────────┐   ┌────────────────────────────────────────────┐   ┌──────────────────────────────────────┐
│ SHELL VIEWS (renderer)  │   │ PANE VIEWS: WebContentsView × (≤5 + 1)     │   │ session.fromPartition('persist:smb-P1')│
│ chrome-top  (toolbar +  │   │ sandbox:true, contextIsolation:true,        │   │  … one partition per pane label        │
│   account rows)         │   │ nodeIntegration:false, remote page          │   │ webRequest block list, cookies API,    │
│ status-bottom (cash     │   │  ┌ pane-preload (isolated world):           │   └──────────────────────────────────────┘
│   status, armed banner) │   │  │ capture + replay, login fill, Betano     │
│ drawer (right, on demand)│  │  │ watcher, goal click → ipcRenderer only   │
│ preload: window.smb API │   │  └ main-world helpers via                   │
│ origin: app://shell     │   │    contextBridge.executeInMainWorld (fixed  │
└─────────────────────────┘   │    function set: Vue cash-out, history hook)│
                              └────────────────────────────────────────────┘
```

**Process and ownership.**

| Component | Runs in | Owns | Replaces (current) |
|---|---|---|---|
| IpcRouter | main | Every channel in section 4. Checks sender, frame origin, payload schema. | `Bridge.ShellCall`, `ShellSend`, `rawMessageHandler` (`shell.go:39,92`, `rawmessage.go:19`) |
| PaneManager | main | Pane list, labels, groups, create/close, status. | `pane.go:35-243` |
| LayoutService | main | Cell math, `setBounds` on views, debounced relayout. | `layout.go`, `internal/smb/layout.go`, `pane_windows.go` |
| MirrorRouter | main | Gate by setting, scope by group, no self-echo. | `paneBroadcastMirror`, `smb.MirrorGate/MirrorTarget` (`pane.go:542-557`, `internal/smb/mirror.go:34-62`) |
| PaneRpc | main ↔ pane-preload | Typed request/response to one pane. | `paneEvalString` + `__r` channel (`panelscript.go:47-64, 100-112`) |
| pane-preload | pane, isolated world | DOM capture, replay, Fill, Betano watch, goal click. | `coreShimJS` (`panelscript.go:143-411`) |
| main-world helpers | pane, main world | Only what needs page JS objects: Vue cash-out, `history` hook. | `smCashJS` (`panelscript.go:414-469`) |
| CashoutService / AutoCashoutWorker | main | Open-bets fetch, cash-out steps, thresholds. | `cashout.go` |
| BlockList | main | `session.webRequest` per partition. | CDP `Fetch` filter (`internal/cdp/manager.go:255-302`) |
| ConfigStore / CredentialStore | main | `config.json`, encrypted credentials. | `cfg.go` |
| Shell views | renderer | Rendering only. No business logic, no direct network. | `index.html` |

### 2.3 Architecture decisions

| ID | Decision | Why |
|---|---|---|
| AD-1 | Business logic lives only in the main process. The shell renderer holds no secrets and makes no decisions. | The current UI boots and orchestrates pane creation itself (`index.html:570-586`). A renderer failure there leaves the app blank (AUDIT.md U5). |
| AD-2 | Panes are `WebContentsView` children of a `BaseWindow`. Shell UI is three more views (top, bottom, drawer). | Fixes the "native panes may cover the drawer and status bar" risk (AUDIT.md "Not verified", `pane_windows.go:57-63`, `layout.go:72`). View order is explicit in Electron. |
| AD-3 | Pane preload runs sandboxed in the isolated world. It talks to main through `ipcRenderer` only. It exposes no function to the page. | Today any page script can call `window.__smPost` or overwrite `window.__smLogin` (`panelscript.go:151, 344`; AUDIT.md S2). |
| AD-4 | Page-JS access (Vue internals, `history` patch) runs in the main world through `contextBridge.executeInMainWorld` with a fixed function set. | `__vueParentComponent` is a JS property on a DOM node. An isolated world cannot see it (`panelscript.go:420, 438`). Assumption A-1. |
| AD-5 | No string-built JavaScript. Main↔pane calls are typed RPC with JSON payloads. | Today every call is `fmt.Sprintf` into `ExecJS` (`shell.go:312-313`, `pane.go:328, 481`, `cashout.go:167, 189`). |
| AD-6 | One persistent partition per pane label. | Per-account isolation is the core promise (`docs/HANDOFF.md:168-174`) and is unverified today (AUDIT.md "Shared sessions"). |
| AD-7 | No remote-debugging port, ever. | `SM_CDP` default-on port 9223 exposes cookies and JS execution to any local process (AUDIT.md S4; `cdpmgr.go:48, 69-79`). |
| AD-8 | Mirror traffic stays routed through main. | Keeps gating and group scope in one place, as today (`pane.go:542-557`). |

**Assumptions.** A-1: the pinned Electron major has `WebContentsView`, `BaseWindow` and `contextBridge.executeInMainWorld`. A-2: `safeStorage` is available on the target Windows install. Both are checked in the phase-0 spikes (section 14).


---

## 3. Functional requirements

Each feature block has: trigger, behavior, inputs/outputs, edge cases, then a requirements table. "Today" means the Go code as supplied.

### 3.0 Which pane group each operation touches (today)

| Operation | Touches | Source |
|---|---|---|
| Apply URL (`navigate-all`) | SportyBet panes only | `shell.go:144-152` |
| Reload all (`reload-all`) | All panes, Betano included | `shell.go:158-162` |
| Fresh webview (`fresh-all`) | All panes, Betano included | `shell.go:163-167` |
| Bet prefs (`sm-prefs`) | SportyBet group only | `shell.go:280`, `pane.go:476` |
| Mirror replay | Same group as the source, never the source itself | `internal/smb/mirror.go:51-62` |
| Goal trigger click | SportyBet panes only | `pane.go:327` |
| Cash Out All (no label) | All panes in the loop, but a pane is skipped unless its URL host is `sportybet.com` | `cashout.go:224, 236-238` |

### 3.1 Pane management (1–5 panes, labels, layout)

**Trigger.** Panels dropdown change (`index.html:414`). App boot (`index.html:575-579`). Betano button (`index.html:431-435`). Row/grid ✕ (`index.html:320, 398-400`). `maxPanes` lowered (`cfg.go:278-282`).

**Behavior today.**

- The Panels control counts SportyBet panes only. Betano is separate (`layout.go:136-138`, `shell.go:348-349`).
- `setCount(n)` clamps to 1..`SM_PANES` (or `maxPanes`), opens missing panes one by one (stops at the first error), or closes the extra panes from the end of the list, then saves `paneCount` (`layout.go:139-156`).
- Labels are the lowest free `P1..Pn` (`pane.go:133-148`). The UI shows `#1..#n` (`index.html:246`). Betano is `B` (`pane.go:266`).
- A new pane opens `https://www.sportybet.com/` unless a URL is given (`cashout.go:36`, `pane.go:74-76`). It is created frameless at 480×640 with the default context menu off (`pane.go:92-102`).
- The pane is registered before its window exists and rolled back if creation fails (`pane.go:80-108`).
- Layout is one row of `n` full-height columns, 8 px gap, widths floored (`internal/smb/layout.go:7-8, 22-40`). Betano is first (`pane.go:231-241`).
- Content height is window height minus the top bar, minimum 120 (`layout.go:52-58`). The UI reports its top-bar height with `shell-ready`. The core clamps it to 40–240; default 72 (`shell.go:76-82, 510-522`).
- Relayout is debounced 120 ms (`layout.go:121-134`). It runs on window resize and maximise (`native.go:43-48`).
- Defaults: window 1360×860, minimum 980×600, dark theme (`native.go:33-36, 40`).

**Inputs / outputs.** In: `count(n)`, `open-pane(label?, url?)`, `close-pane(label)`. Out: `layout` event `{count,total,cols,rows,cells,max,panes,groups,betano}` (`layout.go:90-104`).

**Edge cases.** Max reached → `max panes (N) reached` (`pane.go:64-67`). `count` returns `len(paneList())`, which includes Betano (`shell.go:133`). `SM_PANES` overrides config in `makePane` and `setCount` (`pane.go:64`, `layout.go:140`). `maxPanes` accepts 1..cap, where the cap is 5 unless `SM_PANES` is larger (`cfg.go:200-202, 333-339`).

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| PM-1 | Existing | The Panels selector (1–5) shall set the number of SportyBet panes only. | `layout.go:136-138`; `shell.go:348` | With Betano open and Panels = 3: 3 SportyBet views + 1 Betano view. |
| PM-2 | Existing | Labels shall be `P1..P5`, the lowest free one. Betano shall be `B`. The UI shall show `#n`. | `pane.go:133-148, 266`; `index.html:246` | Close #2 of 3, reopen: new pane is `P2`. |
| PM-3 | Existing | Pane count shall be capped by `maxPanes` (1–5). `SM_PANES` may raise the cap. | `cfg.go:200-202, 333-339`; `pane.go:64`; `index.html:268` | Open a 6th pane with defaults: error `max panes (5) reached`. |
| PM-4 | Existing | Layout shall be one row, equal full-height columns, 8 px gap, widths floored, Betano first. | `internal/smb/layout.go:22-40`; `pane.go:234-241` | W=1360, n=5: width 265, x = 0, 273, 546, 819, 1092. n=1: width 1360. |
| PM-5 | Existing | Pane area height shall be window content height minus the top-bar height, never below 120. | `layout.go:52-58` | Resize window to 600 high with a 72 bar: pane height 528. |
| PM-6 | Existing | The top-bar height shall be reported by the shell UI and clamped to 40–240 (default 72). | `shell.go:76-82, 510-522` | Report 10 → 40. Report 500 → 240. Same value twice → no relayout. |
| PM-7 | Existing | Relayout shall be debounced 120 ms and shall also run on resize and maximise. | `layout.go:121-134`; `native.go:43-48` | 10 resize events in 50 ms → one layout pass. |
| PM-8 | Existing | Pane creation shall roll back on failure. No ghost row shall remain. | `pane.go:80-108` | Force a create error: pane list unchanged, error returned. |
| PM-9 | Existing | `count(n)` shall grow by opening panes and shrink by closing panes from the end of the list, then save `paneCount`. | `layout.go:139-156` | 5 → 3 closes the last two in list order. |
| PM-10 | Existing | Lowering `maxPanes` below the open count shall close the extras. Raising it shall not open panes. | `cfg.go:275-282` | `maxPanes` 5 → 2 with 4 open: 2 remain. |
| PM-11 | Existing | At launch the saved `paneCount` (default 5) shall be restored. | `index.html:575-579`; `cfg.go:70-73` | Quit with 3 panes, relaunch: 3 panes. First launch: 5. |
| PM-12 | New | Startup restore (pane count, default target) shall be driven by the main process, not the shell renderer. | AD-1 | Kill the shell renderer during boot: panes still restore; error screen shown (UI-9). |
| PM-13 | Existing | Panes shall have no native context menu. | `pane.go:101` | Right-click in a pane shows no Chromium menu. |
| PM-14 | Existing | Default window 1360×860, minimum 980×600, dark theme. | `native.go:33-36, 40` | Fresh profile launch matches. Cannot resize below 980×600. |
| PM-15 | Fix | `count` shall be serialized. Overlapping calls shall queue. (N1) | `layout.go:139-156` | Change the dropdown 5→1→4 in 100 ms: final count is 4. |
| PM-16 | Fix | The saved `paneCount` shall be the number of panes actually open. Failures shall reach the UI. (N2) | `layout.go:144-147, 155` | Force pane 4 to fail: saved count 3, error toast shown. |
| PM-17 | Fix | Closing the target pane shall move the target to the first remaining pane (or clear it) and tell the user. (N3) | `layout.go:150-152`; `shell.go:454-466` | Close the target: new target marked, toast shown. |
| PM-18 | Fix | Panes shall be ordered by label on screen. (N4) | `pane.go:134-148` | Close #2 of 3, reopen: order is #1 #2 #3. |
| PM-19 | Fix | `close-pane` with an empty label shall be rejected. (B16) | `shell.go:124-126`; `pane.go:169` | `close-pane('')` returns an error. No pane closes. |

### 3.2 Per-pane sessions

**Trigger.** Pane creation. Sign-in on the site. Any use of a session for the open-bets request.

**Behavior today.** Every pane is created through the same Wails app with no per-pane profile or data path (`pane.go:92-102`). All panes share one browser process (`docs/ARCHITECTURE.md:259-261`). Whether they share one cookie jar is **not verified** (AUDIT.md "Shared sessions"). The docs promise "five different accounts" (`docs/HANDOFF.md:172-174`). The open-bets request borrows cookies from the target pane through CDP `Storage.getCookies`, with `document.cookie` as fallback (`native.go:78-88`, `internal/cdp/manager.go:334-365`).

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| SS-1 | New | Each pane label shall use its own partition `persist:smb-<label>`. Betano shall use `persist:smb-B`. | AD-6 | Sign in as account A in P1 and B in P2. Reload both. Each shows its own account. The two partitions hold different SportyBet session cookies. |
| SS-2 | New | Sessions shall survive restarts. Each pane row shall have "Clear session". (Decision D-2) | — | Restart: still signed in. Clear P1: P1 signed out, P2 unchanged. |
| SS-3 | New | Closing a pane shall keep its partition data. Reopening the same label shall reuse it. | PM-2 | Close and reopen P2: still signed in. |
| SS-4 | New | Only `OpenBetsClient` shall read a pane session, and only through `session.fetch` of that pane's partition. No code shall build a `Cookie` header string. | CO-1 | Code search finds no `Cookie` header assembly. |
| SS-5 | New | Shell views shall use a separate non-persistent partition that can load only `app://shell`. | SEC-6 | Shell view cannot fetch `https://example.com`. |

### 3.3 Mirroring (click, scroll, stake; groups; echo guard; login/OTP exclusion)

**Trigger.** A trusted user click, scroll or stake keystroke in a SportyBet pane's top frame.

**Behavior today.**

- *Capture* (all in the page, top frame only, `panelscript.go:144`):
  - Click, capture phase. Posts `{sel, txt (≤40 chars), tag, __ts}` unless a replay is running (`229-234`).
  - Scroll, capture phase, throttled 80 ms. Posts `{sel, top}` (`235-244`).
  - Stake: `input` event on an element that passes `stakeable`. Posts `{sel, value, __ts}` (`245-252`).
  - Selector = `tag` chain with `:nth-of-type`, from `<body>` or the nearest unique `#id` (`198-210`).
- *Route.* `pane-click` → `mirror-click`, `pane-scroll` → `sm-scroll`, `pane-stake` → `mirror-stake` (`pane.go:509-527`). Betano panes never act as a source (`pane.go:460-462`).
- *Gate.* Click needs `mirrorClicks`, scroll needs `syncScroll`, stake needs `mirrorStake`. Unknown channels never mirror (`internal/smb/mirror.go:34-45`; `pane.go:543-547`).
- *Targets.* Every pane in the same group except the source (`internal/smb/mirror.go:51-62`). Each target gets `__smRecv(ch,[msg])` (`pane.go:554`; `panelscript.go:129-138`). A `mirror-flash` event goes to the UI per target (`pane.go:555`).
- *Replay.*
  - Click: `querySelector(sel)`; if missing, same tag + same first-40-char text + fewer than 3 children; then `el.click()` (`panelscript.go:256-265`).
  - Scroll: set `scrollTop` or `scrollTo`; skip if within 2 px; open a 250 ms replay window (`266-273`).
  - Stake: native value setter, then `input` and `change`; skip if equal or not `stakeable` (`274-280`).
- *Echo guard.* `__smReplaying` and `__smReplayUntil` (`211-213`).
- *Login/OTP exclusion.* `CRED_SEL` excludes `type=password`, `type=tel`, autocomplete `one-time-code`/`otp`, any name/id/placeholder containing `otp` or `code`, `maxlength=11`, and any name/id/placeholder containing `phone` (`226`). `stakeable` = `input[maxlength]`, or placeholder/id containing `stake`, and not `CRED_SEL` (`227`).
- *Bet style pill.* Off → clicks off, stake off. Mirror clicks → clicks on, stake off. Clicks + stake → both on (`index.html:419-423`). The Sync scroll checkbox sets `syncScroll` (`418`). The drawer has the same three switches (`164-167, 557-559`).

**Inputs / outputs.** Pane → core: `pane-click`, `pane-scroll`, `pane-stake`. Core → pane: `mirror-click`, `sm-scroll`, `mirror-stake`. Core → UI: `mirror-flash {from,to}`. Log line: `[mirror] click on P1: <sel> <txt>` (`pane.go:518`).

**Edge cases.** Click replay can miss when panes show different screens. Text fallback can hit a different element with the same text. Clicks in iframes are not mirrored (shim is top-frame only). The login-button click mirrors on purpose (`docs/HANDOFF.md:172-174`).

**Existing tests that define expected behavior.** `scripts/shim_test.js`: login isolation `100-143`, stake capture `144-157`, click capture `158-169`, echo guard `170-181`, text fallback `182-191`, stake replay `192-205`, credential refusal `206-214`, scroll replay `215-225`, 5-pane fan-out `320-345`, stake once each `346-368`, login typing not mirrored `369-394`. Go: `internal/smb/mirror_test.go:11, 58, 83`.

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| MR-1 | Existing | Click, scroll and stake shall be captured in each SportyBet pane's top frame only. | `panelscript.go:144, 229-252` | Click inside an iframe: nothing posted. |
| MR-2 | Existing | A mirror message shall go only to panes in the source's group. Betano shall be neither source nor target. | `internal/smb/mirror.go:51-62`; `pane.go:460-462` | Click in Betano: no replay anywhere. Click in P1: P2–P5 get it, B does not. |
| MR-3 | Existing | Click, scroll and stake shall each be gated by its own setting. Unknown channels shall never mirror. | `internal/smb/mirror.go:34-45`; `pane.go:543-547` | Table test of `MirrorGate` matches `mirror_test.go:11`. |
| MR-4 | Existing | The source shall never receive its own event. A replayed event shall never be re-broadcast (click, stake, scroll). | `internal/smb/mirror.go:52-54`; `panelscript.go:211-213, 263-279`; `shim_test.js:170-181, 192-225` | 5 panes, one click: each of the other 4 replays once, none re-posts. |
| MR-5 | Existing | Selectors shall be anchored `tag[:nth-of-type]` chains from `<body>` or the nearest unique `#id`. Replay shall fall back to same-tag, same-text (≤40 chars, <3 children). | `panelscript.go:198-210, 258-261` | Selector missing, text matches: element clicked (`shim_test.js:182-191`). |
| MR-6 | Existing | Scroll capture shall be throttled to 80 ms. Scroll replay shall ignore differences under 2 px and hold a 250 ms replay window. | `panelscript.go:237-240, 270-271` | 10 scrolls in 100 ms → at most 2 posts. Replay of the same position is a no-op. |
| MR-7 | Existing | Stake replay shall use the native value setter and fire `input` then `change`. | `panelscript.go:215-220, 274-280` | A framework-bound input updates its model (`shim_test.js:192-205`). |
| MR-8 | Existing | Credential and OTP fields shall never be captured, and replay shall refuse to write into them. | `panelscript.go:226-227, 277`; `shim_test.js:100-143, 206-214` | Typing in `tel`, `password`, OTP, `code`, `phone`, `maxlength=11` fields: nothing posted. Replay into a password field: value unchanged. |
| MR-9 | Existing | The site's own Log In click shall mirror like any click. | `docs/HANDOFF.md:172-174` | Fill P1 and P2, click Log In in P1: P2 submits. |
| MR-10 | Existing | The core shall log each mirrored click and emit `mirror-flash` per target. | `pane.go:518, 555` | Log shows the line. Event count equals target count. |
| MR-11 | Fix | Stake mirroring shall apply only to the betslip stake input, not any `input[maxlength]`. Add config `stakeSel` (default: current `STAKE_SEL`). (B8) | `panelscript.go:227-228` | Typing in a withdrawal-amount field posts nothing. |
| MR-12 | New | Capture shall ignore events with `isTrusted === false`. Messages shall come from pane-preload via `ipcRenderer`, never from a page-callable function. (S2) | `panelscript.go:151` | A page script that fires a synthetic click or calls `window.__smPost` produces no mirror message. Spike S-1 confirms real user clicks are trusted. |
| MR-13 | New | The echo-guard flag shall live in preload scope, not on `window`. | `panelscript.go:211-212` | `window.__smReplaying` is undefined in the page. |
| MR-14 | New | The mirror hop (capture → main → replay done) shall meet NF-1. | — | See section 10. |

### 3.4 Login fill

**Trigger.** Fill button on a pane row (`index.html:318, 335-339`). F8 in the shell: last-touched row, else target, else first SportyBet pane (`342-348`). F8 inside a pane posts `sm-hotkey` (`panelscript.go:255`; `pane.go:496-499`).

**Behavior today.**

- The UI first saves the row's phone and password with `account`, then calls `login` (`index.html:337-338`).
- The core needs: pane exists, URL host is `sportybet.com`, phone and password both saved (`shell.go:298-311`).
- It calls `window.__smLogin(phone, pass)` (`shell.go:312-313`).
- `__smLogin` finds a phone input (`type=tel`, or name/placeholder/id contains `phone`, or `maxlength=11` that is not a stake field) and a password input. If either is missing it returns `no-form`. Otherwise it focuses each, sets the value with the native setter, fires `input`/`change`, and returns `ok`. It never submits and never posts a message (`panelscript.go:344-352`).
- On anything but `ok`, the core navigates the pane to `https://www.sportybet.com/ng/m/me`, sleeps a fixed 2.5 s and retries once (`shell.go:317-326`). It logs `[login] panel Px: <result>` and returns `result == "ok"` (`327-328`).
- Credentials are saved on the `change` event of the row inputs (`index.html:325-327`) into `config.json` in plaintext (`cfg.go:40-46`; `README.md:197-198`). `settings-get accounts` returns them in full (`cfg.go:175-176`).
- Betano has no account row and no Fill (`index.html:293-302`; `pane.go:497`).

**Edge cases.** Wrong page → `no-form` → one retry. No saved account → `no account saved for pane Px`. Pane off-site → `panel is not on sportybet.com`. UI shows errors with `alert()` (`index.html:338`).

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| LF-1 | Existing | Fill shall type credentials and shall never submit. | `panelscript.go:348-351`; `shim_test.js:226-239` | After Fill, the submit button's click count is 0. |
| LF-2 | Existing | Fill shall never post a mirror message and shall never be mirrored. | `panelscript.go:348-350`; `shim_test.js:226-239` | After Fill in P1, P2's fields are untouched. |
| LF-3 | Existing | Fill shall return `ok` or `no-form`. | `panelscript.go:347, 351`; `shim_test.js:240-246` | Page without login inputs returns `no-form`. |
| LF-4 | Existing | Fill shall require: pane exists, on `sportybet.com`, phone and password saved. Errors: `no pane X`, `panel is not on sportybet.com`, `no account saved for pane X`. | `shell.go:298-311` | Each precondition missing yields its message. |
| LF-5 | Existing | On `no-form` the core shall go to `…/ng/m/me` and retry once. | `shell.go:317-326` | Mock page: first call `no-form`, second `ok` → returns true. |
| LF-6 | Existing | F8 shall fill the last-touched row's pane, else the target, else the first SportyBet pane. F8 inside a pane shall fill that pane. | `index.html:342-348`; `pane.go:496-499` | F8 with focus in pane P3 fills P3. |
| LF-7 | Existing | Betano shall have no account row and no Fill. | `index.html:293-302` | Betano open: 5 account rows, no Betano row with Fill. |
| LF-8 | Fix | Phone and password shall be stored encrypted with `safeStorage`. The renderer shall never receive the password. Fill shall be done by main: it decrypts and sends the values only to that pane's preload. (S1, S2) | `cfg.go:43-46, 175-176`; `shell.go:312-313` | `config.json` contains no plaintext password. `settings-get` returns `{phone, hasPass}` only. A page cannot read the values before they are typed into the form. |
| LF-9 | Fix | The retry shall wait for `did-finish-load` (10 s timeout), not a fixed sleep. (B18) | `shell.go:320` | Slow page (4 s): retry runs after load. |
| LF-10 | Fix | Row inputs shall be set programmatically, never through HTML string interpolation. A password containing `"` shall round-trip unchanged. (B10) | `index.html:306-307` | Save `a"b'c`, reload: field and stored value equal `a"b'c`. |
| LF-11 | New | Fill shall show a result toast (`ok` / `no login form found`). The password input shall have a show/hide toggle and labels. (W6, U6) | `index.html:338` | Toast appears. Screen reader reads "Password, pane 2". |

### 3.5 Target pane

**Trigger.** ◎ on a row or grid cell (`index.html:310, 321, 401-403`). Boot default (`580-583`). `shell-ready` re-emits status (`shell.go:83`).

**Behavior today.** `target(label)` stores the label, sets `p.target = true` (never cleared, never read), records the pane's URL, logs `target: <label>`, and emits `target-status {pane,url,hits}` (`shell.go:454-466`). `hits` is always 0 (`shell.go:474, 478`). Not saved. An unknown label is accepted (`shell.go:454-457`). The target pane is the cookie source for the open-bets request (`native.go:78-88`; `shell.go:488-492`). The UI uses it to mark ◎ (`index.html:332-334`) and as the pane the toolbar auto-cashout controls act on: target, else first SportyBet pane, else `P1` (`452-455`).

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| TG-1 | Existing | Exactly one SportyBet pane shall be the target at a time, shown with ◎. | `shell.go:454-466`; `index.html:332-334` | Click ◎ on #2: only #2 is marked. |
| TG-2 | Existing | If no target is set at boot and panes exist, the first pane shall become the target. | `index.html:580-583` | Fresh launch: `#1` marked. |
| TG-3 | Existing | Toolbar auto-cashout controls shall act on target, else first SportyBet pane. | `index.html:452-455` | Target #3 → Apply writes `autoCashout.P3`. |
| TG-4 | Existing | `target-status` shall be emitted on change and on `shell-ready`. | `shell.go:83, 464` | Event seen after each change. |
| TG-5 | Fix | `target(label)` shall reject a label that is not an open SportyBet pane. | `shell.go:454-457` | `target('P9')` errors; target unchanged. |
| TG-6 | Fix | Moving or clearing the target on pane close: see PM-17. (N3) | `layout.go:150-152` | See PM-17. |
| TG-7 | Fix | The Bets drawer list shall use the target pane's session. Auto cash-out and Cash Out All shall use the acting pane's own session. (B5) | `cashout.go:338, 371`; `shell.go:486-492` | Two panes, two accounts: each worker sees only its own bets. |

### 3.6 Open bets and cash out (single, all)

**Trigger.** Cash Out All (`index.html:467-470`). Bets drawer tab (`479, 490-507`). Row **Bets** button, which navigates the pane to the open-bets URL (`313`). The core also has `open-bets` and `return` calls the UI never makes (`shell.go:168-177`).

**Behavior today — list.** `bets`: if `cashAbleBets` is false, return `{bets:[], disabled:true}` (`shell.go:199-202`). Else `fetchOpenBets`:

- GET `https://www.sportybet.com/api/ng/realSportsGame/openbets`, Android UA, Referer = open-bets page, cookies from the target pane, 15 s timeout (`cashout.go:36-38, 84-97`).
- HTTP ≠ 200 → `open bets HTTP N`. Bad JSON → `bad open bets response` (`98-104`).
- Maps `data[].orderList[]` → `{id=orderId, orderId, stake=stakeAmount, cashOutAmount, isCashable=cashAble, home, away}` from `betList[0].matchInfo` (`54-69, 105-121`). Caches in `lastBets` (`122-124`).
- No `bizCode` / `session` query parameters are sent (`docs/ARCHITECTURE.md:457-458`). Never exercised live.
- Errors return `{bets:[], err}`. The UI appends "set a target pane (◎) that is signed in" (`shell.go:203-206`; `index.html:504`).

**Behavior today — one bet.** `cashOutOne(p, id)` (`cashout.go:153-213`):

1. Pane must be on `sportybet.com`; login wall text → `Please sign in.` (`157-163`).
2. Dismiss the live-stream intro (`164`; `panelscript.go:448`).
3. `pick(id)`: the cash-out button of that bet (match by `id`/`orderId`/`betId` in component props), or the first enabled button if `id` is empty. Errors `no open bets`, `no cashable bets`, `button disabled` (`cashout.go:167-180`; `panelscript.go:427-457`).
4. `press`: Vue `handleClick` on the nearest component, else `.click()` (`panelscript.go:417-426, 458`).
5. Wait up to 5 s (20 × 250 ms) for `[data-op="open_bets__cashout_confirm"]`, else `confirm button did not appear` (`cashout.go:186-196`).
6. `confirm`, then wait up to 6 s (24 × 250 ms) for an outcome (`197-207`). `success` = `button.cashout-successful-button` or `[data-cms-key="ok"]`. `error` = `[data-cms-key="try_again"]` (`panelscript.go:460-465`).
7. Dismiss. Anything but success → `cashout <outcome|unknown>` (`cashout.go:208-212`).

**Behavior today — all.** `cashOutAllPane(label)` (`cashout.go:217-261`): single-flight (`cash out already running`); unknown label → `no pane X`; for each pane on `sportybet.com`, up to 12 times: dismiss intro, count cash-out buttons on the page, stop if 0, else `cashOutOne(p,"")`; stop that pane on first error. Zero found → `no cashable bets`. Partial → msg `cashed out ok/total` with err `N not cashed out`. The UI shows an `alert` only on error and asks no confirmation (`index.html:467-470`).

**Edge cases.** *The pane must already be showing the open-bets page.* Nothing in Cash Out All or auto cash-out navigates there. `openBetsPage` is reachable only through `open-bets`, which the UI never calls (`cashout.go:143-149`; `shell.go:168-172`; `index.html:313` uses `navigate`). On any other page `pick` finds no buttons and returns `no open bets`. This is not in AUDIT.md; it is finding **F-1** (section 11.11).

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| CO-1 | Existing | The open-bets list shall come from the API URL above, with the same UA, Referer and 15 s timeout, using the acting pane's session. | `cashout.go:36-38, 84-97` | Mock server sees UA, Referer; request carries that pane's cookie jar; times out at 15 s. |
| CO-2 | Existing | Response mapping shall be as above. HTTP and parse errors shall use the same messages. | `cashout.go:54-69, 98-121` | Fixture JSON maps to the expected `Bet[]`. 500 → `open bets HTTP 500`. |
| CO-3 | Existing | `cashAbleBets=false` shall disable the Bets list only. | `shell.go:199-202` | Off: list says disabled. Auto cash-out still runs if armed. |
| CO-4 | Existing | The cash-out step order, waits (5 s, 6 s, 250 ms poll) and error strings shall be kept. | `cashout.go:153-213` | Mock page per branch yields exactly the listed string. |
| CO-5 | Existing | Vue-aware press and bet-id matching shall be kept (depth ≤2 over props, ≤6 component ancestors, ≤25 element ancestors). | `panelscript.go:417-442` | Mock Vue stub with two bets: `pick('B2')` selects the second button. |
| CO-6 | Existing | Cash Out All shall be single-flight, cap 12 bets per pane, stop a pane at its first failure, and return the same messages. | `cashout.go:217-261` | Second concurrent call → `cash out already running`. |
| CO-7 | Existing | Cash Out All with an unknown label shall error, not run on all panes. | `cashout.go:225-231` | `no pane P9`. |
| CO-8 | Existing | Dry-state helpers `loginWall` and `dismissIntro` shall be kept. | `panelscript.go:447-448` | Login wall text → `Please sign in.` |
| CO-9 | Fix | The page button count shall include enabled buttons only. (B15) | `panelscript.go:446`; `cashout.go:241` | 2 enabled + 1 disabled: count 2, no false "1 not cashed out". |
| CO-10 | Fix | Before acting, the engine shall check the pane URL contains `my_accounts/open_bets`. If not, it shall fail visibly with "Pane #n is not on the Open bets page" and offer a one-click "Open bets page". (F-1) Auto-navigate-and-return is optional (decision D-3). | `cashout.go:153-177` | Pane on home page: error text shown, no click performed. |
| CO-11 | Fix | Cash Out All shall ask for confirmation and disable its button while running. It shall show success and failure. (U7) | `index.html:467-470` | Confirm dialog names the panes. Double-click starts one run. Success toast shown. |
| CO-12 | Fix | Failures shall be emitted to the UI as events, not only logged. (U1) | `cashout.go:340, 357, 375-377` | Forced fetch error shows red text in the status bar. |
| CO-13 | Fix | Bet text (team names, error text) shall be rendered with `textContent`. (S3) | `index.html:504, 506` | A team name `<img onerror=…>` renders as text. |
| CO-14 | Fix | One money formatter shall be used: `₦1,234.56`, negative `-₦1.50`, rounded. (B11, U11) | `util.go:70-74`; `cashout.go:357` | `1.15` → `₦1.15`. `-0.5` → `-₦0.50`. |
| CO-15 | New | A dry-run mode (`SM_DRY_RUN=1`) shall stop before pressing the final confirm and log what it would have done. | — | With dry-run, mock confirm button click count is 0 and the log names bet and amount. |
| CO-16 | Existing | `return(label)` shall navigate a pane back to the URL saved before cash-out. Keep as an internal action. | `cashout.go:436-448` | After `open-bets` then `return`, URL equals the saved one. |

### 3.7 Auto cash-out (modes %, ratio, abs, target profit, interval)

**Trigger.** Toolbar controls: *Target profit* checkbox + value, *Auto cashout at* checkbox + number + mode. Each `change` calls `applyAutocash` → `autocash [pane, enabled, targetProfit (0 if box unchecked), 0, mode, at]` (`index.html:456-466`). Drawer *Apply*: `[pane, enabled, targetProfit, interval, mode, at]` (`519-524`).

**Behavior today.**

- `autocash` builds the config, calls `setAutoCash`, which saves it with `settingsSet` and starts a worker if enabled (`shell.go:208-232`; `cashout.go:275-286`; `cfg.go:250-269`). One worker per label (`cashout.go:289-310`).
- Worker loop (`cashout.go:317-380`): stop if the label's config is missing or disabled (`319-324`). Interval = `intervalSecs`; ≤0 → 5 s; never below 2 s (`325-331`). Sleep. Skip if the pane is missing or off-site (`334-337`). Fetch open bets; on error log and continue (`338-342`). Find the cashable bet with the highest cash-out amount (`343-356`). Emit `cash-status` "watching N bet(s) . best NGN…" (`357`). Skip if none. Skip if `targetProfit > 0` and best amount is below it (`362-365`). Skip if `at > 0` and the metric is below `at` (`366-369`). Otherwise `cashOutOne(pane, bet.id)` (`371`), log, emit `auto cashed out NGN…` on success (`372-378`). The worker keeps running after a cash-out.
- Metric by mode: `%` = (cashOut − stake) / stake × 100; `ratio` = cashOut / stake; anything else (`abs`) = the raw cash-out amount (`385-400`). A stake ≤ 0 gives 0 for `%` and `ratio`. Hit = metric ≥ `at` (`403-405`).
- Sub-line: `profit @20.00%`, `profit @1.50x`, `profit @NGN…` (`409-423`).
- The toolbar controls for target profit, auto cash-out and bet prefs are not loaded from config at boot (`index.html:533-555`).

**Worked examples (stake 100, cash-out 120).** `%` → 20. `ratio` → 1.2. `abs` → 120. With `at=20, mode=%` → hit. With `at=1.5, mode=ratio` → no hit. With `targetProfit=130` → no hit whatever `at` is.

**Edge cases.** `enabled` is saved but no worker is started at launch (`cashout.go:283-285` is the only start). `abs` mode is labelled "₦ profit" in the UI (`index.html:127, 182`) but compares the cash-out *amount*, not profit (`cashout.go:397-398`). This is finding **F-2**.

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| AU-1 | Existing | At most one worker per pane label. Enabling twice shall not start a second worker. | `cashout.go:289-310` | Enable twice: one timer. |
| AU-2 | Existing | Interval: configured seconds; ≤0 → 5; floor 2. | `cashout.go:325-331`; `index.html:181` | 0 → 5 s. 1 → 2 s. 30 → 30 s. |
| AU-3 | Existing | The decision shall use the best cashable bet by cash-out amount, the `targetProfit` floor, and the `at` threshold in the mode's metric. Both conditions apply when both are set. | `cashout.go:343-369, 385-405` | Table of the worked examples above. |
| AU-4 | Existing | The worker shall cash out the bet that met the trigger, by id. | `cashout.go:371` | Two cashable bets: the higher one is pressed. |
| AU-5 | Existing | Status text and sub-line shall follow the formats above and be emitted as `cash-status {pane,line,sub,count,ts}`. | `cashout.go:357, 409-434` | Event payload matches. |
| AU-6 | Existing | Settings shall persist per label: `enabled`, `targetProfit`, `intervalSecs` (only ≥1 accepted), `mode`, `at`. | `cfg.go:250-269` | Set interval 0: stored interval unchanged. |
| AU-7 | Fix | After the sleep, the worker shall re-read its config and re-check `enabled` before acting. (B1) | `cashout.go:319-332, 371` | Disable during the sleep: no cash-out occurs. |
| AU-8 | Fix | Enabling with `targetProfit = 0` and `at = 0` shall be refused with "Set a threshold". (B2) | `cashout.go:362-371`; `index.html:519-523` | Drawer Apply with both 0: error, nothing armed. |
| AU-9 | Fix | A worker shall use its own pane's session for bet data and for the DOM action. (B5) | `cashout.go:338, 371` | Two accounts: pane 2's worker never sees pane 1's bets. |
| AU-10 | Fix | Tick errors shall reach the UI (`cash-status.error`, red). After 5 consecutive failures the worker shall pause and notify. (U1) | `cashout.go:340, 357, 375-377` | Forced 5 failures: worker paused, notification shown. |
| AU-11 | Fix | At launch every worker shall start **off**, with a visible note, regardless of saved `enabled`. Restoring armed state needs explicit confirmation. (U2, decision D-1) | `cashout.go:283-285`; `cfg.go:55` | Saved `enabled:true`, relaunch: toggles off, banner "Auto cash-out was switched off at restart". |
| AU-12 | Fix | Toolbar toggles and numbers shall be loaded from config at boot. (U2, U3) | `index.html:533-555` | Saved values appear in the controls after relaunch. |
| AU-13 | Fix | The `label`, `mode` (`%`,`ratio`,`abs`), numbers (finite, ≥0) and interval (2–3600) shall be validated. Unknown keys shall be rejected. (S6) | `cfg.go:250-269`; `shell.go:231` | `autocash('Pzzz', …)` and mode `foo` are rejected. |
| AU-14 | Fix | The `abs` label shall read "₦ cash-out" unless decision D-4 chooses true profit. (F-2) | `index.html:127, 182`; `cashout.go:397-398` | UI text matches the metric. |
| AU-15 | New | While any worker is enabled, an always-visible armed banner shall name the panes, mode and threshold. | — | Enable: banner appears. Disable all: banner gone. |
| AU-16 | Existing | Cash-out actions require the pane to be on the open-bets page. See CO-10. | `cashout.go:153-177` | See CO-10. |


### 3.8 Betano pane and goal trigger (arming)

**Trigger.** Betano button (`index.html:431-435`). Goal trigger checkbox (`436`). A Betano page load starts the watcher. A score change fires the trigger.

**Behavior today.**

- *Pane.* If Betano is open, the button closes it (`index.html:432`). Otherwise `betano` calls `makeBetanoPane`. If a Betano pane exists it is navigated to the Betano URL. Else a pane is created: label `B`, group `betano`, URL `betanoURL()` (default `https://www.betano.com/`), same window options as SportyBet panes (`pane.go:246-251, 258-301`). The Betano URL is **not** passed through the URL policy (`pane.go:260, 266`).
- *Watcher.* On Betano `sm-loaded` the core calls `__smBetanoWatch(betanoScoreSel)` (`pane.go:480-482`). It polls every 600 ms (`panelscript.go:385-392`). The score element is `querySelector(sel)` if set, else the first of the first 4000 elements whose text is `N - N` or `N:N` and that has ≤2 children, cached (`359-377`). The value is the **sum of all numbers** in that element (`378-383`). A post happens only when the sum rises: `betano-goal {total, from, ts}` (`388-390`). If the element is gone, the poll skips and keeps the last value (`387`).
- *Core on goal.* Reads `total`, logs `[betano] goal registered (total N, armed|unarmed)`, calls `triggerGoal` only if armed, and always emits `betano-goal {total, armed}` to the UI (`pane.go:483-495`).
- *Trigger.* For each SportyBet pane the core calls `__smTriggerGoal(placeSel)` and logs `[betano] goal #N — trigger Px` (`pane.go:325-331`). The call is fire-and-forget; its return value is ignored (`328`). In the pane it clicks the first match of `placeSel`, or else the first `button`/`[role=button]` whose text matches `place bet|bet now|confirm|stake now|place\b`. It returns `clicked` or `no-btn`. The click runs under the echo guard (`panelscript.go:399-410`).
- *Arming.* The checkbox calls `arm-goal`. State is a memory-only boolean. It logs and emits `betano-arm` (`pane.go:306-320`; `shell.go:187-189`). The UI turns the Betano button orange and updates the row (`index.html:437-449`). The state is never saved, so it is off at every launch.

**Inputs / outputs.** In: `betano`, `arm-goal(bool)`, settings `betanoURL`, `betanoScoreSel`, `placeSel`. Out: events `betano-arm`, `betano-goal`, `layout`.

**Edge cases.** The text-scan fallback can pick the wrong element (`docs/HANDOFF.md:253-256`). Several open matches are not distinguished (`HANDOFF.md:315-318`). There is no check that the staged selection exists (`HANDOFF.md:321-323`). Selectors are best-effort and unverified on the live sites (`HANDOFF.md:236-243`).

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| BT-1 | Existing | At most one Betano pane, label `B`, default URL `https://www.betano.com/`. The button shall toggle it. Opening while open shall navigate it to the Betano URL. | `pane.go:246-266`; `index.html:431-435` | Click twice: opens, then closes. |
| BT-2 | Existing | Betano shall be laid out first. It shall be excluded from mirroring, bet prefs and Apply URL. It shall be included in Reload all and Fresh webview. | `pane.go:231-241`; `shell.go:149, 159, 164, 280` | Apply URL leaves Betano's URL unchanged. Reload all reloads it. |
| BT-3 | Existing | The watcher shall poll every 600 ms, use `betanoScoreSel` or the text-scan fallback, sum all numbers, and post only when the sum rises. | `panelscript.go:359-392` | Sequence 0, 0, 1, 1, 2 posts twice. Score `1 - 0` → `1 - 1` posts once (total 1 → 2). |
| BT-4 | Existing | On a goal the core shall log, trigger only if armed, and always emit the UI event. | `pane.go:483-495` | Unarmed goal: log + UI event, no clicks. |
| BT-5 | Existing | The trigger shall click one place button per SportyBet pane, under the echo guard, and never in Betano. | `pane.go:325-331`; `panelscript.go:399-410`; `shim_test.js:247-264` | 5 panes: each button clicked once, no `pane-click` posted. |
| BT-6 | Existing | The armed state shall be memory-only. Every launch shall start disarmed. | `pane.go:306-307` | Arm, quit, relaunch: unchecked. |
| BT-7 | Existing | `betanoURL`, `betanoScoreSel` and `placeSel` shall be configurable. | `cfg.go:64-69` | Set `placeSel`: it is used instead of the text match. |
| BT-8 | Fix | The goal signal shall come from pane-preload over `ipcRenderer`. No page-callable function shall be able to post it. (S2) | `panelscript.go:151, 389` | A page script cannot trigger a goal. |
| BT-9 | Fix | Arming shall ask for confirmation ("This will place bets in N panes when Betano's score rises"). An armed banner shall stay visible while armed. Quit shall warn (DK-8). (U7, W9) | `index.html:436` | Check the box: dialog. Cancel: stays off. OK: banner shown. |
| BT-10 | New | The trigger result per pane shall be collected. The UI pill shall show "fired in 4/5 panes" and warn on `no-btn`. | `pane.go:328` | One pane without a button: pill says 4/5 and names it. |
| BT-11 | Fix | `betanoURL` shall pass the URL policy when set and when the pane is created. (F-3) | `pane.go:260, 266, 281`; `cfg.go:239-249` | `settings-set betanoURL javascript:…` is rejected. |
| BT-12 | New | The trigger should skip a pane whose betslip count is 0 (from HANDOFF next step 4). Open question O-9 covers selector reliability. | `docs/HANDOFF.md:321-323` | Pane with empty slip is skipped and listed in the pill. |

### 3.9 Auto odds, auto confirm, rebet (and betslip count)

**Trigger.** Checkboxes *Auto odds*, *Auto confirm*, *Rebet* and the rebet stake number (`index.html:114-115, 131-132, 424-428, 450`) → `prefs [autoAccept, autoConfirm, rebet, stake]`.

**Behavior today.**

- `applyPrefs` saves the three booleans, saves the stake only if > 0, then sends `sm-prefs` to the SportyBet group (`shell.go:273-281`). The shim keeps it in `__smPrefs` (`panelscript.go:283-284`). The core re-sends after every page load (`pane.go:476-478`).
- *Rebet.* Every 800 ms, if `rebet` and a stake are set, find the stake input (`STAKE_SEL`, must be `stakeable`). If its value differs and it is not focused, set it under the echo guard (`panelscript.go:288-304`). `pane-order-rewrite` sets the stake once (`289-292`).
- *Auto odds.* Every 1.2 s, if on, click the odds toggle `[data-op*="odds" i][class*="check" i]`, `input[type=checkbox][id*="odds" i]` or `[class*="accept"][class*="odds"]` when it is visible and unchecked (`311-317`).
- *Auto confirm.* Every 1.2 s, if on, click the first of `[data-cms-key="ok"]`, `button[data-op*="confirm" i]` (excluding the cash-out confirm) or `button[class*="confirm"]` if visible and not already marked done (`318-321`).
- All synthetic clicks run under the echo guard (`308-310`).
- *Betslip count.* Every 2.5 s and on load the shim posts `pane-betslip <n>` (`326-336`). The core forwards it as `sm-event {pane,ch,args}` (`pane.go:530-531`). The row shows "no selection in betslip" or "N selection(s) in betslip" (`index.html:251-256, 279-282`).
- Betano never receives prefs (`pane.go:476`).

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| PF-1 | Existing | `prefs` shall persist the four values and broadcast them to SportyBet panes. A stake ≤ 0 shall not be saved. | `shell.go:273-281` | `prefs(true,false,true,0)` keeps the old stake. |
| PF-2 | Existing | Prefs shall be re-applied after every page load in a SportyBet pane. | `pane.go:476-478` | Navigate: prefs active on the new page. |
| PF-3 | Existing | Rebet shall act every 800 ms, only when the value differs and the field is not focused. | `panelscript.go:293-304` | Stake 5, rebet 10: becomes 10 within 1 s. Focused: unchanged. |
| PF-4 | Existing | Auto odds and auto confirm shall act every 1.2 s with the selectors above. The cash-out confirm button shall be excluded. | `panelscript.go:311-323` | Cash-out dialog is never auto-confirmed. |
| PF-5 | Existing | Synthetic clicks shall not mirror. | `panelscript.go:308-310` | One enabled pref click per pane, no `pane-click` posted. |
| PF-6 | Existing | Betslip count shall be reported and shown per row. | `panelscript.go:326-336`; `index.html:279-282` | Badge "3" → "3 selections in betslip". |
| PF-7 | Fix | Auto confirm shall click only inside the betslip container or exact configured selectors, never page-wide `button[class*="confirm"]`. (B9) | `panelscript.go:318-321` | A withdrawal "Confirm" dialog is not clicked. |
| PF-8 | Fix | The four toolbar controls shall be loaded from config at boot. (U3) | `index.html:533-555`; `pane.go:476-478` | After relaunch, checkboxes match what panes apply. |
| PF-9 | Fix | Timers shall exist only while their pref is on. Use `MutationObserver` where possible. Betslip count shall report on change plus a 5 s heartbeat. (P2) | `panelscript.go:293, 311, 335` | All prefs off: no recurring timers except the heartbeat. |
| PF-10 | New | The odds toggle, confirm, stake and betslip selectors shall be overridable in config (`oddsSel`, `confirmSel`, `stakeSel`, `slipSel`). | `docs/HANDOFF.md:236-243` | Setting `confirmSel` replaces the default. |

### 3.10 URL bar and navigation policy

**Trigger.** Apply URL (`index.html:415`). Row nav buttons Home / Live / Bets (`311-313, 392-394`). Pane creation. Page-initiated navigation.

**Behavior today.**

- `NormalizeURL`: trim; empty → rejected; no `://` → prefix `https://`; must parse with a host; only `http` and `https`; returns the parsed form (`internal/smb/urlpolicy.go:24-42`). Accepted and rejected cases: `internal/smb/urlpolicy_test.go:9-43`.
- `navigate-all` and `navigate` return `invalid or unsafe URL "<x>" (only http/https)` on rejection (`shell.go:134-148`). `navigate-all` skips Betano (`149`).
- `makePane` keeps the raw string when the policy rejects it, then opens it (`pane.go:74-79`).
- Route URLs: home, live (`…/ng/m/sports/live`), open bets (`…/ng/m/my_accounts/open_bets?from=nav_bar`), account (`…/ng/m/me`) (`index.html:406-411`; `pane.go:422-433`).
- Popups: in the page, `window.open(u)` sets `location.href`, and `a[target]` becomes `_self` (`panelscript.go:173-175`).
- `navigate` also calls `paneSend(label,"__nav")`, which no listener handles (`shell.go:139`).

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| NV-1 | Existing | `NormalizeURL` shall behave as the cases in the existing test. | `internal/smb/urlpolicy.go:24-42`; `urlpolicy_test.go:9-43` | Port the table verbatim as a unit test. |
| NV-2 | Existing | Apply URL shall navigate every SportyBet pane. A bad URL shall return the same error text. | `shell.go:144-152` | `javascript:alert(1)` rejected, no pane moves. |
| NV-3 | Existing | Home / Live / Bets / Account shall navigate to the four route URLs. | `index.html:406-411` | Button navigates that pane only. |
| NV-4 | Existing | Links and `window.open` shall open in the same pane. | `panelscript.go:173-175` | `target=_blank` link loads in place. |
| NV-5 | Existing | The URL input default shall be `https://www.sportybet.com/`. | `index.html:103` | Fresh UI shows it. |
| NV-6 | Fix | Pane creation with a rejected URL shall fail with an error. (S5) | `pane.go:74-79` | `open-pane('P1','file:///x')` errors. |
| NV-7 | New | `setWindowOpenHandler` shall deny new windows and load the URL in the same pane if it passes the policy. | `panelscript.go:173-175` | No extra BrowserWindow is ever created. |
| NV-8 | New | `will-navigate` and `will-redirect` in panes shall allow only `http:` and `https:`. Host is not restricted (login and 3-D Secure pages must work). | — | A page assigning `location='file:///c:/'` is blocked and logged. |
| NV-9 | Existing | The dead `__nav` call shall not be ported. | `shell.go:139` | No channel `__nav` exists. |

### 3.11 Ad / telemetry block list

**Behavior today.**

- Fifteen hosts, matched as an exact host or any subdomain. A URL is also blocked when the host is `google.com` or `www.google.com` and the path starts with `/recaptcha` (`internal/smb/blocklist.go:18-65`).
- Primary layer: CDP `Fetch.enable` with pattern `*` for every request of every bound pane (Betano included). Blocked → `failRequest BlockedByClient`; others → `continueRequest` (`internal/cdp/manager.go:255-302`). Log: `[cdp] pane P1: request filter attached` (`262`).
- Fallback layer in the page: `fetch` rejects blocked URLs, and failing elements with a blocked `src` are removed (`panelscript.go:176-185`).
- Tests: `internal/smb/smb_test.go:32, 81`.

The 15 hosts: `googletagmanager.com`, `google-analytics.com`, `analytics.google.com`, `googleadservices.com`, `googlesyndication.com`, `connect.facebook.net`, `facebook.net`, `facebook.com`, `doubleclick.net`, `hotjar.com`, `clarity.ms`, `gstatic.com`, `fonts.googleapis.com`, `sporty.net`, `sportradar.com`.

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| BL-1 | Existing | The 15-host list and the reCAPTCHA path rule shall be kept exactly. | `internal/smb/blocklist.go:18-65` | Port `smb_test.go:32, 81` cases. |
| BL-2 | Existing | Matching shall be exact host or subdomain (label boundary). `notdoubleclick.net` shall not match. | `internal/smb/blocklist.go:42` | Unit test. |
| BL-3 | Existing | Blocking shall apply to every pane, Betano included. | `cdpmgr.go:107-117` | Betano request to `doubleclick.net` is cancelled. |
| BL-4 | Existing | A log line shall be written when a pane's filter is attached. | `internal/cdp/manager.go:262` | Log has one line per pane. |
| BL-5 | Fix | Only listed hosts shall go through the handler. Use `onBeforeRequest` URL filters for those hosts, not a catch-all. (P1) | `internal/cdp/manager.go:255-257` | A request to an unlisted host never calls the handler (spy). |
| BL-6 | New | The page-JS fallback shall not be ported. The `webRequest` layer is complete. | `panelscript.go:176-185` | No `fetch` override in the preload. |
| BL-7 | New | The owner shall be told that blocking `gstatic.com`, `fonts.googleapis.com` and `facebook.com` may change how pages render. It is unverified. (O-12) | `internal/smb/blocklist.go:30-31` | Manual check in the Windows checklist. |

### 3.12 Latency readout

**Behavior today.** Click and stake messages carry `__ts = timeOrigin + now()` at capture (`panelscript.go:146, 156, 233, 250`). When a pane replays a `mirror-click` that has `__ts`, it posts `sm-latency {recv, exec}` where `recv` is arrival time minus `__ts` and `exec` is post-replay time minus `__ts` (`161-166`). The core stores `exec` and emits `"<n> ms · p50"` (`pane.go:500-506`). The UI shows it in a small fixed pill at bottom right. Clicking the pill fades it (`index.html:226-232`). Only click replays produce a reading. The label says p50 but the value is the latest sample (finding **F-4**).

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| LT-1 | Existing | Capture shall stamp click and stake messages with an epoch-based high-resolution time. | `panelscript.go:146, 156` | Stamp is a number near `Date.now()`. |
| LT-2 | Existing | A pane replaying a stamped click shall report `recv` and `exec` deltas. | `panelscript.go:161-166`; `shim_test.js:300-308` | Report posted after replay. |
| LT-3 | Existing | The UI shall show the readout in a corner pill that fades on click. | `index.html:226-232` | Click toggles opacity. |
| LT-4 | Fix | The shown value shall be a true rolling median of the last 50 `exec` samples, labelled `p50`. (F-4) | `pane.go:503-504` | Samples 10, 20, 30, 40, 1000 → 30. |
| LT-5 | New | The pill shall live in the bottom status view so no pane covers it. | `index.html:229` | Visible with 5 panes open. |

### 3.13 Settings

**Behavior today.**

- `settings-get(key)` returns a value for these keys: `maxPanes`, `paneCount`, `mirrorClicks`, `mirrorStake`, `syncScroll`, `cashAbleBets`, `autoAcceptOdds`, `autoConfirm`, `rebet`, `rebetStake`, `betanoURL`, `betanoScoreSel`, `placeSel`, `accounts`, `layout`. Any other key returns that label's auto-cashout entry or null (`cfg.go:145-185`).
- `settings-set(key, value)` always returns `true`. Wrong types and out-of-range values are silently ignored. Any other key creates an `autoCashout[key]` entry (`shell.go:50-54`; `cfg.go:196-283`). Every call saves the file (`273`).
- The Settings tab shows Max panes (1–5), Mirror clicks, Mirror stake, Sync scroll, Cashable bets dashboard, and a Core block: shell/core version, device id, mode, browser control (`index.html:160-174, 533-560`).
- `core-info` returns `appVersion, wails, core, deviceId, mode:"local", cdp, maxPanes` (`shell.go:362-372`).
- Env vars read by the code: `SM_USER_DATA`, `SM_PANES`, `SM_DEVTOOLS`, `SM_CDP`, `SM_CDP_PORT` (`util.go:27-31, 44`; `pane.go:64, 100`; `native.go:38`; `cdpmgr.go:39-48`). `README.md:120` documents `SM_URL` ("initial pane URL"), but no code reads it (finding **F-5**).
- The device id is a UUID file with no consumer (`util.go:53-65`).

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| ST-1 | Existing | The get/set key set above shall be kept (except `layout`, see CFG-3). | `cfg.go:145-185, 196-283` | Round-trip each key. |
| ST-2 | Existing | Each change shall be saved at once, atomically. | `cfg.go:112-142, 273` | Kill during save: old or new file, never partial. |
| ST-3 | Existing | The Settings tab shall expose the five controls and the Core block. | `index.html:160-174` | Controls present and wired. |
| ST-4 | Existing | `SM_USER_DATA`, `SM_PANES` and `SM_DEVTOOLS` shall keep their meaning. | `util.go:27-31`; `pane.go:64`; `native.go:38` | Set each, observe effect. |
| ST-5 | Fix | `settings-set` shall return `{ok:false,error}` for unknown keys and invalid values. Unknown keys shall create nothing. (S6) | `shell.go:50-54`; `cfg.go:250-270` | `settings-set('x',1)` → error, config unchanged. |
| ST-6 | Fix | Saves shall be serialized and use a unique temp file. (B7) | `cfg.go:119` | 50 parallel sets leave a valid file with the last value. |
| ST-7 | Fix | Nil maps after load shall be re-created. (B13) | `cfg.go:106, 269` | `"accounts": null` loads and accepts writes. |
| ST-8 | Fix | `SM_URL` shall be either implemented (initial pane URL, through NV-1) or removed from the docs. (F-5) | `README.md:120` | Decision D-6. |
| ST-9 | New | Settings shall show Electron, Chromium and Node versions, the data path and the log path. Add "Reset to defaults" with confirmation. (W4) | — | Reset clears settings, keeps sessions. |
| ST-10 | Existing | The device id file shall not be ported (no consumer). | `util.go:53-65` | No `device.id` is written. |
| ST-11 | Existing | `cashAbleBets` shall default on, the three mirror booleans on, `rebetStake` 10, `maxPanes` 5. | `cfg.go:82-94` | Fresh profile shows these. |

### 3.14 Logs

**Behavior today.** A 512-line ring is kept in memory (`main.go:29`). The same lines are appended to `multiview.log` in the data dir. Format `[HH:MM:SS] message` (`xlog.go:28-53`). `logs-tail(n)` returns the last `n` lines; `n ≤ 0` or above 512 means 200 (`56-68`). The Logs drawer loads 200 lines once when opened (`index.html:486-489`). `sm-msg`/`sm-event` from the UI are logged (`shell.go:94-98`). The file is never rotated (R3). Click text, pane URLs and message args are logged (`pane.go:342, 518`; `shell.go:97`). `dumpLog` is never called (R1).

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| LG-1 | Existing | Keep a 512-line ring and an append-only file with the `[HH:MM:SS]` format. | `main.go:29`; `xlog.go:28-53` | Log 600 lines: tail returns 512. |
| LG-2 | Existing | `logs-tail` shall default to 200 and cap at the ring size. | `xlog.go:56-68` | `logs-tail(0)` → 200. |
| LG-3 | Existing | The Logs drawer shall show the last 200 lines. | `index.html:486-489` | Open Logs: 200 lines. |
| LG-4 | Fix | The log shall rotate: at start and above 5 MB, keep 3 files. (R3) | `xlog.go:28-36` | Write 6 MB: `multiview.log` + `.1`. |
| LG-5 | Fix | The log shall never contain credentials, element text, message args or URL query strings. URLs are logged as origin + path. (R3) | `pane.go:342, 518`; `shell.go:97` | Search logs after a Fill and a click session: no phone, password or query. |
| LG-6 | Fix | Uncaught exceptions, unhandled rejections, `render-process-gone` and `child-process-gone` shall be logged with a stack. (R1) | `xlog.go:71` | Throw in a handler: stack in the log, app keeps running. |
| LG-7 | Fix | The viewer shall refresh while open, and offer Copy and Open log folder. (U10) | `index.html:486-489` | New lines appear within 2 s. |


---

## 4. Interface contracts

### 4.1 Conventions

- UI → main uses `ipcRenderer.invoke` / `ipcMain.handle`. Channel names are `smb:<domain>:<verb>`.
- Main → UI uses `webContents.send('smb:ev:<name>', payload)`.
- Pane-preload → main uses `ipcRenderer.send('smb:pane:<name>', payload)`. Main → pane-preload uses `webContents.send('smb:to-pane:<name>', payload)` or PaneRpc (4.5).
- Every handler returns `{ok:true, data}` or `{ok:false, error:{code, message}}`. It never throws across IPC.
- Every payload is validated against a schema (zod or equivalent). Unknown fields are rejected.
- Today the UI calls go through one string switch (`shell.go:39-88`, `shell.go:116-236`). The new names are one channel per verb.

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| IPC-1 | New | Every `ipcMain` handler shall check `event.sender` is the expected shell view, `event.senderFrame.url` starts with `app://shell/`, and the payload passes its schema. Failures return `{ok:false, error.code:'forbidden'|'invalid'}` and are logged. | `rawmessage.go:19-26` (origin ignored) | A pane page cannot call any `smb:*` invoke channel. A malformed payload is rejected. |
| IPC-2 | New | Pane messages shall be accepted only from a `webContents` registered as a pane, from its main frame. | `rawmessage.go:36-44` | A message from a subframe or an unknown sender is dropped. |
| IPC-3 | Existing | The set of verbs in 4.2 shall be kept, one for one. | `shell.go:39-88, 116-236` | Contract test calls every channel with a valid and an invalid payload. |

### 4.2 UI → main (replaces `ShellCall` and `sm-call`)

`ShellCall` names: `shell.go:41-76`. `sm-call` verbs: `shell.go:118-208`.

| Today | New channel | Payload | Returns (`data`) | Handler | Source |
|---|---|---|---|---|---|
| `__r` | — dropped | — | — | Replaced by PaneRpc (4.5) | `shell.go:41-43`; `rawmessage.go:46-47` |
| `get-state` | `smb:state:get` | none | `{cells, count, total, max, target, autocash, panes[], groups{}, betano{open,armed}}` | PaneManager | `shell.go:44-45, 343-357` |
| `core-info` | `smb:core:info` | none | `{appVersion, electron, chrome, node, mode:'local', maxPanes, dataDir, logDir}` | App | `shell.go:46-47, 362-372` |
| `settings-get` | `smb:settings:get` | `{key}` | value | ConfigStore | `shell.go:48-49`; `cfg.go:145-185` |
| `settings-set` | `smb:settings:set` | `{key, value}` | `{}` or error | ConfigStore | `shell.go:50-54`; `cfg.go:196-283` |
| `logs-tail` | `smb:logs:tail` | `{n?}` | `string[]` | Logger | `shell.go:55-62`; `xlog.go:56-68` |
| `cashout-all` | `smb:cash:all` | `{label?}` | `{msg, err}` | CashoutService | `shell.go:65-71`; `cashout.go:217-261` |
| `target-state` | `smb:target:get` | none | `{pane, url}` (`hits` dropped, always 0) | PaneManager | `shell.go:72-73, 468-476` |
| `autocash-state` | `smb:autocash:get` | none | `{[label]: AutoCashCfg}` | AutoCashoutWorker | `shell.go:74-75, 494-503` |
| `shell-ready` | `smb:shell:topbar` | `{height}` | `{}` | LayoutService | `shell.go:76-84, 513-522` |
| `sm-call open-pane` | `smb:pane:open` | `{label?, url?}` | label | PaneManager | `shell.go:118-123` |
| `sm-call close-pane` | `smb:pane:close` | `{label}` (non-empty) | `{}` | PaneManager | `shell.go:124-126` |
| `sm-call count` | `smb:pane:count` | `{n}` | pane count | PaneManager | `shell.go:127-133` |
| `sm-call navigate` | `smb:pane:navigate` | `{label, url}` | `{}` | NavPolicy + PaneManager | `shell.go:134-143` |
| `sm-call navigate-all` | `smb:pane:navigateAll` | `{url}` | `{}` | same | `shell.go:144-152` |
| `sm-call reload` | `smb:pane:reload` | `{label}` | `{}` | PaneManager | `shell.go:153-157` |
| `sm-call reload-all` | `smb:pane:reloadAll` | none | `{}` | PaneManager | `shell.go:158-162` |
| `sm-call fresh-all` | `smb:pane:freshAll` | none | `{}` (`reloadIgnoringCache`) | PaneManager | `shell.go:163-167, 333-338` |
| `sm-call open-bets` | `smb:pane:openBets` | `{label}` | `{}` | CashoutService | `shell.go:168-172`; `cashout.go:143-149` |
| `sm-call return` | `smb:pane:returnTo` | `{label}` | `{}` | CashoutService | `shell.go:173-177`; `cashout.go:444-448` |
| `sm-call target` | `smb:target:set` | `{label}` | `{pane, url}` | PaneManager | `shell.go:178-179` |
| `sm-call betano` | `smb:betano:open` | none | label `B` | PaneManager | `shell.go:180-186` |
| `sm-call arm-goal` | `smb:betano:arm` | `{armed:boolean}` | `{armed}` | BetanoTrigger | `shell.go:187-189` |
| `sm-call account` | `smb:account:save` | `{label, phone, pass?}` (`pass` omitted = unchanged) | `{hasPass}` | CredentialStore | `shell.go:190-192, 283-292` |
| `sm-call login` | `smb:account:fill` | `{label}` | `{result:'ok'\|'no-form'}` | PaneManager + PaneRpc | `shell.go:193-194, 298-329` |
| `sm-call prefs` | `smb:prefs:set` | `{autoAcceptOdds, autoConfirm, rebet, rebetStake}` | `{}` | PrefsService | `shell.go:195-198, 273-281` |
| `sm-call bets` | `smb:cash:bets` | `{label?}` | `{bets[], disabled?, err?}` | CashoutService | `shell.go:199-207` |
| `sm-call autocash` | `smb:autocash:set` | `{label, enabled, targetProfit, intervalSecs, mode:'%'\|'ratio'\|'abs', at}` | `autocash` map | AutoCashoutWorker | `shell.go:208-232` |
| `ShellSend sm-msg / sm-event` | — dropped | — | — | Log-only today, no UI caller | `shell.go:92-98`; `index.html:220` |
| `ShellSend` (other channels) | — dropped | — | — | Broadcast to all panes; no UI caller | `shell.go:99-101` |
| *(new)* | `smb:pane:clearSession` | `{label}` | `{}` | PaneManager | SS-2 |
| *(new)* | `smb:logs:openFolder` | none | `{}` | Logger | LG-7 |
| *(new)* | `smb:app:retryStart` | none | `{}` | App | UI-9 |
| *(new)* | `smb:automation:disarmAll` | none | `{}` | Automation | AU-15, DK-8 |

### 4.3 Main → UI events (replaces Wails events)

Eight events are emitted today (`shellEmit` calls: `cashout.go:427`, `layout.go:84`, `pane.go:118, 182, 299, 314, 495, 504, 529, 531, 555`, `shell.go:83, 185, 464`). The UI subscribes to nine names (`index.html:237-241`). `sm-msg` is never emitted.

| Today | New event | Payload | Subscriber today | Source |
|---|---|---|---|---|
| `layout` | `smb:ev:layout` | `{count,total,cols,rows,cells[],max,panes[],groups{},betano{}}` | `api.onLayout` (`index.html:249`) | `layout.go:90-104` |
| `mirror-flash` | `smb:ev:mirror-flash` | `{from,to}` | **none** (`onFlash` is defined, never used, `index.html:214`) | `pane.go:555` |
| `target-status` | `smb:ev:target` | `{pane,url}` | `index.html:250` | `shell.go:464` |
| `cash-status` | `smb:ev:cash-status` | `{pane,line,sub,count,ts,error?}` (`error` is new) | `index.html:257-260` | `cashout.go:426-434` |
| `sm-latency` | `smb:ev:latency` | `{p50, last}` numbers (today a string `"<n> ms · p50"`) | `index.html:226-232` | `pane.go:504` |
| `sm-event` | `smb:ev:pane-status` | `{pane, kind:'betslip', value:number}` (typed; today `{pane,ch,args}`) | `index.html:251-256` | `pane.go:529-531` |
| `betano-arm` | `smb:ev:betano-arm` | `{armed}` | `index.html:437-441` | `pane.go:314` |
| `betano-goal` | `smb:ev:betano-goal` | `{total, armed, fired?:number, of?:number}` | `index.html:442-449` | `pane.go:495` |
| `sm-msg` | — dropped | — | subscribed, never emitted (`index.html:238`) | — |
| *(new)* | `smb:ev:pane-state` | `{label, load, script, auth, error?}` | UI-1 | — |
| *(new)* | `smb:ev:toast` | `{level:'info'\|'success'\|'error', text}` | UI-6 | — |
| *(new)* | `smb:ev:armed` | `{autocash:[{label,mode,at,targetProfit}], goal:boolean}` | AU-15 | — |
| *(new)* | `smb:ev:app-error` | `{fatal:boolean, message}` | UI-9 | — |

### 4.4 Pane → main (replaces `chrome.webview.postMessage({ch,args})`)

Today the shim posts these (`panelscript.go:157, 165, 168, 172, 233, 243, 250, 255, 334, 389`). All go through `onPanelMsg` (`pane.go:459-533`).

| Today `ch` | New channel | Payload | Main handler | Source |
|---|---|---|---|---|
| `pane-click` | `smb:pane:click` | `{sel, txt, tag, ts}` | MirrorRouter (→ `mirror-click`) | `panelscript.go:233`; `pane.go:515-521` |
| `pane-scroll` | `smb:pane:scroll` | `{sel, top}` | MirrorRouter (→ `sm-scroll`) | `panelscript.go:243`; `pane.go:509-514` |
| `pane-stake` | `smb:pane:stake` | `{sel, value, ts}` | MirrorRouter (→ `mirror-stake`) | `panelscript.go:250`; `pane.go:522-527` |
| `sm-latency` | `smb:pane:latency` | `{recv, exec}` | LatencyService | `panelscript.go:165`; `pane.go:500-506` |
| `pane-betslip` | `smb:pane:betslip` | `{count}` | PaneManager → `pane-state` | `panelscript.go:334`; default route `pane.go:530-531` |
| `betano-goal` | `smb:pane:betanoGoal` | `{total, from, ts}` | BetanoTrigger | `panelscript.go:389`; `pane.go:483-495` |
| `sm-hotkey` (F8) | — replaced by `before-input-event` in main | — | PaneManager → Fill | `panelscript.go:255`; `pane.go:496-499` |
| `sm-url` | — dropped; main reads `webContents.getURL()` and `did-navigate*` | — | PaneManager | `panelscript.go:168`; `pane.go:464-471` |
| `sm-loaded` | — dropped; main uses `did-finish-load` and a preload `hello` | — | PaneManager | `panelscript.go:172`; `pane.go:472-482` |
| `__r` | — dropped; PaneRpc reply `smb:rpc:reply` | `{id, result\|error}` | PaneRpc | `panelscript.go:50`; `rawmessage.go:46-47` |
| `pane-odds`, `mirror-result`, `pane-order-rewrite`, `sm-panel-event` | — dropped | — | Allowed by the shim's `SEND` set and relayed as `sm-event`, but nothing in the shim or UI produces them | `panelscript.go:152`; `pane.go:528-529` |
| `sm-panel-error` | — dropped | — | Handled by the core, never posted by the shim | `pane.go:507-508` |
| *(new)* | `smb:pane:hello` | `{version}` | PaneManager (sets `script: active`) | UI-1 |

### 4.5 Main → pane

*Fire-and-forget events (to pane-preload).* Today these arrive as `window.__smRecv(ch, [args])` (`panelscript.go:129-138, 161-166`).

| Today `ch` | New channel | Payload | Listener | Source |
|---|---|---|---|---|
| `mirror-click` | `smb:to-pane:mirror-click` | `{sel, txt, tag, ts}` | click replay | `panelscript.go:256-265` |
| `sm-scroll` | `smb:to-pane:mirror-scroll` | `{sel, top}` | scroll replay | `panelscript.go:266-273` |
| `mirror-stake` | `smb:to-pane:mirror-stake` | `{sel, value}` | stake replay | `panelscript.go:274-280` |
| `sm-prefs` | `smb:to-pane:prefs` | `{autoAcceptOdds, autoConfirm, rebet, rebetStake}` | prefs store | `panelscript.go:284`; `shell.go:260-269` |
| `pane-order-rewrite` | — dropped | — | one-shot stake set; only reachable through `ShellSend`, which the UI never calls | `panelscript.go:289-292` |
| `__nav` | — dropped | — | no listener exists | `shell.go:139` |

*Request/response (PaneRpc).* Main sends `smb:rpc` `{id, method, args}` to the pane-preload and waits for `smb:rpc:reply` `{id, ok, result|error}`. Timeout default 4 s (today's eval timeout, `panelscript.go:61`). Ids are generated with a single atomic counter (fixes B6). `cash.*` methods run in the main world through `contextBridge.executeInMainWorld`; the rest run in the isolated world.

| Method | Args | Returns | Replaces | Source |
|---|---|---|---|---|
| `login.fill` | `{phone, pass}` | `'ok'\|'no-form'` | `__smLogin` | `panelscript.go:344-352` |
| `betano.watch` | `{sel}` | `{}` | `__smBetanoWatch` | `panelscript.go:359-393` |
| `goal.trigger` | `{sel}` | `'clicked'\|'no-btn'` | `__smTriggerGoal` | `panelscript.go:399-410` |
| `cash.loginWall` | none | boolean | `__smCash.loginWall` | `panelscript.go:447` |
| `cash.count` | none | number (enabled buttons, CO-9) | `__smCash.count` | `panelscript.go:446` |
| `cash.dismissIntro` | none | boolean | `__smCash.dismissIntro` | `panelscript.go:448` |
| `cash.pick` | `{id?}` | `{found, enabled?, amount?, total}` | `__smCash.pick` | `panelscript.go:450-457` |
| `cash.press` | none | `'vue'\|'click'\|null` | `__smCash.press` | `panelscript.go:458` |
| `cash.confirmPresent` | none | boolean | string eval of the confirm selector | `cashout.go:189` |
| `cash.confirm` | none | `'vue'\|'click'\|null` | `__smCash.confirm` | `panelscript.go:459` |
| `cash.outcome` | none | `'success'\|'error'\|''` | `__smCash.outcome` | `panelscript.go:460-465` |
| `cash.dismiss` | none | boolean | `__smCash.dismiss` | `panelscript.go:466` |

*Cookie read.* `document.cookie` over eval (`native.go:78-88`) is **not ported**. See SS-4 and CO-1.

### 4.6 Injected-script API today and its Electron fate

| Page global today | Meaning | Source | Electron |
|---|---|---|---|
| `window.__smPanel` | install-once guard | `panelscript.go:144` | Preload module state |
| `window.__smPost(ch,args)` | page → host transport, frozen | `panelscript.go:149-151` | Removed. `ipcRenderer` inside preload only. |
| `window.__smRecv(ch,args)` | host → page delivery | `panelscript.go:161-166` | Removed. `ipcRenderer.on`. |
| `window.sm = {ipc, apiVersion:1}` | stand-in for the vendor page library | `panelscript.go:153-160, 187` | Not ported. Nothing uses it. |
| `window.__smReplaying`, `__smReplayUntil` | echo guard | `panelscript.go:211-213` | Preload variables (MR-13) |
| `window.__smPrefs` | stored prefs | `panelscript.go:283` | Preload variable |
| `window.__smLogin` | Fill | `panelscript.go:344` | PaneRpc `login.fill` |
| `window.__smBetanoWatch`, `__smBetanoWatchOn` | goal watcher | `panelscript.go:359-393` | PaneRpc `betano.watch` |
| `window.__smTriggerGoal` | goal click | `panelscript.go:399` | PaneRpc `goal.trigger` |
| `window.__smCash {count, loginWall, dismissIntro, pick, press, confirm, outcome, dismiss}` | cash-out DOM driver | `panelscript.go:445-467` | PaneRpc `cash.*`, main world |
| `history.pushState/replaceState` patch, `popstate`, `hashchange` | URL reporting | `panelscript.go:168-172` | Dropped. Main world reads the URL from `webContents`. |
| `window.open` and `a[target]` override | in-pane popups | `panelscript.go:173-175` | `setWindowOpenHandler` (NV-7) |
| `window.fetch` override, `error` capture | block fallback | `panelscript.go:176-185` | Dropped (BL-6) |
| `F8` key listener | Fill hotkey | `panelscript.go:255` | `before-input-event` in main |

*Shell UI surface today (`window.api`, `index.html:212-224`) → new `window.smb`.* `state`, `onLayout`, `onFlash`, `onBetanoGoal`, `onBetanoArm`, `coreInfo`, `settingsGet`, `settingsSet`, `logs`, `call`, `onEvent`, `send`, `cashOutAll`, `targetState`, `onTargetStatus`, `autoCashState`, `onCashStatus` map to the channels above. `send` and `onFlash` have no callers and shall not be carried over. The preload shall expose one typed function per channel, not a generic `call(name, ...)`.


---

## 5. Data

### 5.1 Locations

| Item | Today | Electron | Source |
|---|---|---|---|
| Data dir | `$SM_USER_DATA`, else `$XDG_DATA_HOME/sportymultiview`, else `~/.sportymultiview` | `$SM_USER_DATA`, else `app.getPath('userData')` (`%APPDATA%\Sporty Multiview`) | `util.go:27-36` |
| Config | `<data>/config.json`, mode 0600, written to `config.json.tmp` then renamed | Same name. Unique temp file. Serialized writes. | `cfg.go:96, 112-142` |
| Log | `<data>/multiview.log` | `<data>/logs/multiview.log` (+ rotated files) | `xlog.go:30` |
| Device id | `<data>/device.id` | Not ported (ST-10) | `util.go:55-65` |
| Session data | Not separated per pane | `<data>/Partitions/smb-<label>` (managed by Electron) | AD-6 |

### 5.2 `config.json` schema

Today's schema is `cfgT` (`cfg.go:49-75`). Defaults come from `defaultCfg` (`cfg.go:82-94`). "Validation today" is what `settingsSet` checks (`cfg.go:196-283`).

| Key | Type | Default | Validation today | Required validation in Electron |
|---|---|---|---|---|
| `schemaVersion` | int | `1` | — (new) | Must be known. Migrate older. |
| `maxPanes` | int | `5` (env `SM_PANES`) | integer, 1..cap (`cap`=5, or `SM_PANES` if larger) (`cfg.go:200-202, 333-339`) | Same. |
| `paneCount` | int | `0` (= never set, open 5) | integer, 1..cap (`cfg.go:203-206`) | Same. `0` allowed only as "unset". |
| `mirrorClicks` | bool | `true` | bool type only | Same. |
| `mirrorStake` | bool | `true` | bool type only | Same. |
| `syncScroll` | bool | `true` | bool type only | Same. |
| `cashAbleBets` | bool | `true` | bool type only | Same. |
| `autoAcceptOdds` | bool | `false` | bool type only | Same. |
| `autoConfirm` | bool | `false` | bool type only | Same. |
| `rebet` | bool | `false` | bool type only | Same. |
| `rebetStake` | number | `10` | number type only (`cfg.go:235-238`) | Finite, > 0. |
| `betanoURL` | string | `""` (= `https://www.betano.com/`) | string type only | Empty or passes `NormalizeURL` (BT-11). |
| `betanoScoreSel` | string | `""` (= text-scan fallback) | string type only | Valid CSS selector (try `querySelector` on an empty document). |
| `placeSel` | string | `""` (= text match) | string type only | Valid CSS selector. |
| `stakeSel`, `confirmSel`, `oddsSel`, `slipSel` | string | built-in defaults | — (new, MR-11, PF-10) | Valid CSS selector. |
| `autoCashout` | map label → `{enabled, targetProfit, intervalSecs, mode, at}` | `{}` | `enabled` bool; `targetProfit` number; `intervalSecs` int ≥ 1; `mode` any string; `at` number; **any key accepted** (`cfg.go:250-269`) | Label must be an open SportyBet pane label. `mode` ∈ `%`,`ratio`,`abs`. Numbers finite ≥ 0. Interval 2–3600. `enabled` is always forced `false` on load (AU-11). |
| `accounts` | map label → `{phone, pass}` | `{}` | none | Stored as `{phoneEnc, passEnc}` (`safeStorage`). Plaintext never written. |
| `window` | `{x,y,width,height,maximized}` | absent | — (new, DK-1) | On-screen check at restore. |
| `layout` | map | `{}` | — | **Not persisted.** It is a computed copy of the cells (`layout.go:77-83`). |

Notes. The comment on `AutoCashCfg.Mode` says `%` is the default (`cfg.go:36`), but a missing mode is the empty string and then behaves as `abs` (`cashout.go:397-398`). The Electron build shall require `mode`.

Example (Electron):

```json
{
  "schemaVersion": 1,
  "maxPanes": 5, "paneCount": 5,
  "mirrorClicks": true, "mirrorStake": true, "syncScroll": true, "cashAbleBets": true,
  "autoAcceptOdds": false, "autoConfirm": false, "rebet": false, "rebetStake": 10,
  "betanoURL": "", "betanoScoreSel": "", "placeSel": "",
  "autoCashout": { "P1": { "enabled": false, "targetProfit": 0, "intervalSecs": 5, "mode": "%", "at": 20 } },
  "accounts": { "P1": { "phoneEnc": "<base64>", "passEnc": "<base64>" } },
  "window": { "x": 80, "y": 60, "width": 1360, "height": 860, "maximized": false }
}
```

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| CFG-1 | Existing | A missing config file shall load defaults. | `cfg.go:99-103` | Delete the file: app starts with defaults. |
| CFG-2 | Existing | A corrupt config file shall load defaults. | `cfg.go:106-108` | Truncated JSON: defaults used. |
| CFG-3 | Fix | The corrupt file shall be renamed `config.json.corrupt-<time>` and the user told. The computed `layout` shall not be written. | `cfg.go:106-108`; `layout.go:77-83` | Corrupt file is kept. A toast appears. `config.json` has no `layout`. |
| CFG-4 | Fix | Phone and password shall never be written in plaintext, to any file, log or event. If `safeStorage.isEncryptionAvailable()` is false, credentials shall not be saved and the UI shall say so. No plaintext fallback. (S1) | `cfg.go:40-46` | Grep `config.json` and logs for a test password: no hit. |
| CFG-5 | New | On first run, if the legacy `~/.sportymultiview/config.json` exists, the app shall offer to import the settings and the accounts (accounts re-encrypted). It shall not modify the legacy file. It shall then offer to delete it, because it still holds plaintext passwords. | `util.go:27-36` | Import: settings and accounts present. Legacy file byte-identical until the user agrees to delete. |
| CFG-6 | Fix | Saves shall be serialized and atomic (unique temp file, flush, rename). A `.bak` of the previous good file shall be kept. (B7) | `cfg.go:119-141` | 50 concurrent saves: valid JSON. |
| CFG-7 | Existing | The file shall be saved on every accepted change. | `cfg.go:273` | Change a value, kill the app: value present. |
| CFG-8 | Existing | Armed state of the goal trigger shall not be saved. Auto cash-out `enabled` shall be saved but forced off on load (AU-11). | `pane.go:306-307`; `cfg.go:55` | Relaunch: both off. |

### 5.3 What must not be stored in plaintext

Phone numbers and passwords (`accounts`). Cookies and tokens (kept by Electron's partitions only). Anything from the open-bets response beyond what is in memory.

---

## 6. Electron mapping table

| ID | Mechanism today | Source | Electron equivalent | AC |
|---|---|---|---|---|
| EL-1 | Shell window (Wails `WebviewWindow`) 1360×860, min 980×600, dark | `native.go:30-41` | `BaseWindow` with the same size, `nativeTheme.themeSource = 'dark'` | PM-14 |
| EL-2 | UI served from embedded FS by `http.FileServerFS` | `native.go:14-24` | `protocol.handle('app', …)` serving packaged files. Origin `app://shell`. No `file://`. | Shell loads with no network. |
| EL-3 | UI ↔ core: bound service `main.Bridge`, `wails.Call.ByName` | `shell.go:34-39`; `index.html:202` | `ipcMain.handle` + `contextBridge.exposeInMainWorld('smb', …)` | IPC-3 |
| EL-4 | Core → UI: `app.Event.Emit` | `shell.go:432-436` | `webContents.send` to the shell views | Section 4.3 |
| EL-5 | Pane = Wails window made a Win32 child (`SetParent`, `WS_CHILD`) | `pane.go:92-102`; `pane_windows.go:48-64` | `WebContentsView` added to `BaseWindow.contentView` | Panes resize with the window, no stray windows. |
| EL-6 | Pane placement `SetWindowPos`, physical pixels, manual `dpiScale` | `pane_windows.go:78-97, 108-117`; `layout.go:65-72` | `view.setBounds` in DIP. No manual scale. | NF-8 |
| EL-7 | One shared browser profile | `pane.go:92-102`; `docs/ARCHITECTURE.md:259-261` | `session.fromPartition('persist:smb-<label>')` per pane | SS-1 |
| EL-8 | Document-start injection: CDP `Page.addScriptToExecuteOnNewDocument`, plus re-injection every ~3 s in fallback | `internal/cdp/manager.go:244-252`; `pane.go:441-456` | Pane preload (`webPreferences.preload`). No re-injection. `smb:pane:hello` confirms it ran. | Script active before first page script. |
| EL-9 | Shim runs in the page's own JS world | `panelscript.go:37` | Isolated world; `contextBridge.executeInMainWorld` only for `cash.*` | AD-3, AD-4 |
| EL-10 | Pane → core: `chrome.webview.postMessage` → `RawMessageHandler` | `panelscript.go:148-150`; `rawmessage.go:19` | `ipcRenderer.send` → `ipcMain.on`, sender checked | IPC-2 |
| EL-11 | Core → pane: `ExecJS(string)` | `pane.go:354-359` | `webContents.send` and PaneRpc. No string-built JS. | Code search finds no `executeJavaScript` with interpolated data. |
| EL-12 | Eval reply channel `__r` with timeout 4 s | `panelscript.go:47-64` | PaneRpc `smb:rpc:reply`, same 4 s timeout, atomic ids | B6 test |
| EL-13 | Ad/telemetry block: CDP `Fetch.enable` `*` | `internal/cdp/manager.go:255-302` | `session.webRequest.onBeforeRequest(filter, cb)` on every pane partition | BL-5 |
| EL-14 | HttpOnly cookies: CDP `Storage.getCookies`, else `document.cookie` | `internal/cdp/manager.go:334-365`; `native.go:78-88` | Not needed. Open-bets uses `session.fetch` on the pane's partition. If cookies are ever needed: `ses.cookies.get` in main. | SS-4 |
| EL-15 | Open-bets HTTP via Go `net/http` | `cashout.go:84-97` | `session.fetch` (or `net.request` with `session`) | CO-1 |
| EL-16 | Fresh webview: CDP `Page.reload{ignoreCache}` | `internal/cdp/manager.go:385`; `shell.go:333-338` | `webContents.reloadIgnoringCache()` | Cache bypass visible in a request log. |
| EL-17 | Navigate / reload: `SetURL`, `Reload` | `pane.go:334-350` | `loadURL` after NavPolicy, `reload()` | NV-2 |
| EL-18 | URL tracking by page script `sm-url` | `panelscript.go:168-172`; `pane.go:464-471` | `did-navigate`, `did-navigate-in-page`, `getURL()` | S2: page cannot change what main believes the URL is. |
| EL-19 | Load signal `sm-loaded` | `panelscript.go:172`; `pane.go:472-482` | `did-finish-load` | Prefs and Betano watcher start after load. |
| EL-20 | Popups: page-JS override | `panelscript.go:173-175` | `setWindowOpenHandler` | NV-7 |
| EL-21 | F8 inside panes: page key listener | `panelscript.go:255` | `webContents.on('before-input-event')` per pane | F8 works even before the preload ran. |
| EL-22 | Debug port: `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223` | `cdpmgr.go:60-80` | None. App exits with a clear message if started with `--remote-debugging-port` or `--inspect`. | `netstat` shows no listener on 9223 or 9222. |
| EL-23 | CDP target ↔ pane binding by URL | `internal/cdp/manager.go:149-188` | `webContents.id` ↔ label map (no URL guessing) | Two panes on the same URL stay distinct. |
| EL-24 | Default context menu off | `pane.go:101` | No `context-menu` handler is added | PM-13 |
| EL-25 | DevTools only when `SM_DEVTOOLS` | `native.go:38`; `pane.go:100` | `webPreferences.devTools = false` unless `SM_DEVTOOLS=1` | Ctrl+Shift+I does nothing in a release build. |
| EL-26 | Config save: mutex + tmp/rename | `cfg.go:112-142` | Serialized atomic writer | CFG-6 |
| EL-27 | Plaintext accounts | `cfg.go:40-46` | `safeStorage` | CFG-4 |
| EL-28 | Logging ring + file | `xlog.go` | Logger with rotation | LG-4 |
| EL-29 | No single-instance guard | `main.go:31-75` (R2) | `app.requestSingleInstanceLock()`; second launch focuses the first | Second launch exits, first window focused. |
| EL-30 | No crash handling | (R1) | `uncaughtException`, `unhandledRejection`, `render-process-gone`, `child-process-gone` handlers | LG-6, UI-1 |
| EL-31 | Relayout debounce `time.AfterFunc(120ms)` | `layout.go:121-134` | 120 ms debounce on `resize`, `maximize`, `unmaximize`, `enter-full-screen`, `leave-full-screen`, top-bar height change | PM-7 |
| EL-32 | Locks: `cfgMu`, `panesMu`, `targetMu`, `cashMu`, `autoRunMu` | `cfg.go:78`; `pane.go:50`; `shell.go:446`; `cashout.go:74, 78` | Single-threaded main plus explicit queues: one config-write queue, one cash-out single-flight flag, one worker per label | No re-entrancy bugs like the two fixed deadlocks (`docs/HANDOFF.md:377-381`). |
| EL-33 | Goroutine workers | `cashout.go:297-309`; `pane.go:116` | `setTimeout` loops with `AbortController`, stopped on disable or close | AU-1 |
| EL-34 | Env vars `SM_CDP`, `SM_CDP_PORT` | `cdpmgr.go:39-48` | Removed | — |
| EL-35 | Top-bar height reported by the UI (`shell-ready`) | `index.html:270-273`; `shell.go:76-82` | `ResizeObserver` in the chrome-top view → `smb:shell:topbar` | PM-6 |
| EL-36 | Build: `go build` / `wails3 build` | `README.md:85-98` | electron-builder (section 13) | BLD-1 |
| EL-37 | User agent: `appUA` is defined but never applied; panes use the WebView2 default | `main.go:24` | Set the session user agent to a current Chrome-style string without the `Electron/` and app-name tokens, to match what the panes send today | RK-2, M-7 |


---

## 7. Security requirements

**Threat model.** (1) Pane pages are untrusted remote content. They can run any JavaScript. (2) Any local process can reach a debug port. (3) The app moves real money. (4) Credentials for several accounts are kept on disk.

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| SEC-1 | New | Pane views shall use `nodeIntegration:false`, `contextIsolation:true`, `sandbox:true`, `webSecurity:true`, `allowRunningInsecureContent:false`, `webviewTag:false`. | AD-3 | A unit test reads the options from the single pane factory. |
| SEC-2 | New | Shell views shall use the same options and a CSP of `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'`. No inline script. | `index.html:190` (inline module script today) | Response header present. Page has no `unsafe-inline`. |
| SEC-3 | New | Every IPC channel shall validate sender, frame origin and schema (IPC-1, IPC-2). | `rawmessage.go:19-26` | IPC-1 AC. |
| SEC-4 | Fix | All data shown in the shell UI shall be rendered with `textContent` or DOM construction, never `innerHTML`. Applies to bet names, error text, account values, pane labels, logs. (S3, B10) | `index.html:306-307, 504, 506` | Payload `"><img src=x onerror=alert(1)>` in a team name, an error string and a saved password renders as text and runs nothing. A lint rule bans `innerHTML` assignment with non-constant strings. |
| SEC-5 | Fix | Only `http:` and `https:` shall be loadable in a pane, from the URL bar, pane creation, settings, redirects and page navigation. (S5, F-3) | `pane.go:74-79` | NV-6, NV-8 ACs. |
| SEC-6 | New | All permission requests from panes (camera, microphone, geolocation, notifications, clipboard-read, USB and the rest) shall be denied. Shell views get none. | — | A page calling `navigator.geolocation` is refused. |
| SEC-7 | New | No `eval`, `new Function` or `executeJavaScript` with interpolated data. Main-world code shall be a fixed set of constant functions. Values returned from pages shall be type-checked before use. | `shell.go:312-313`; `pane.go:328, 481`; `cashout.go:167, 189` | Code search finds none. A page that returns an object where a string is expected causes a handled error. |
| SEC-8 | New | Least privilege in preloads. Pane preload exposes nothing to the page and imports only `ipcRenderer`, `contextBridge`. Shell preload exposes one typed function per channel and never `ipcRenderer`. | AD-3 | `Object.keys(window)` diff in a pane shows no new keys from the preload. |
| SEC-9 | Fix | Credentials shall flow main → that pane's preload only, at Fill time. They shall not be logged, sent to the renderer, or kept after use. (S1, S2) | `shell.go:312-313`; `panelscript.go:344` | Page script that defines `window.__smLogin` captures nothing. |
| SEC-10 | Fix | There shall be no debug port and no inspector. Electron fuses: `RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off, `EnableNodeCliInspectArguments` off, `OnlyLoadAppFromAsar` on, embedded ASAR integrity on. (S4) | `cdpmgr.go:65-80` | `ELECTRON_RUN_AS_NODE=1` has no effect. No listener on 9222/9223. |
| SEC-11 | New | `app.on('web-contents-created')` shall deny `will-attach-webview`, block shell navigation away from `app://shell`, and apply `setWindowOpenHandler`. | — | Shell link click does not navigate the shell. |
| SEC-12 | New | The shell shall load no remote script, font or image. Dependencies shall be pinned by lockfile and scanned in CI. (D5) | `docs/HANDOFF.md:292-293` | CI fails on a known-vulnerable dependency. |
| SEC-13 | New | The app shall send no telemetry, start no crash uploader, and use no auto-updater. Outbound traffic from the main process shall be limited to `www.sportybet.com` open-bets calls. | `docs/HANDOFF.md:34-40, 282-293` | A packet capture of an idle and a busy session shows no other main-process hosts. |
| SEC-14 | New | TLS errors shall fail. `ignore-certificate-errors` shall not be used. | — | A self-signed host does not load. |
| SEC-15 | New | `OpenBetsClient` shall accept only the `www.sportybet.com` host. | `cashout.go:36-38` | A call with another host is refused. |
| SEC-16 | Fix | Config shall be validated on load and on every set (section 5.2). (S6, B13) | `cfg.go:106, 250-270` | CFG and ST ACs. |
| SEC-17 | Fix | Logs shall hold no credentials, element text, message args or query strings. (R3) | LG-5 | LG-5 AC. |

---

## 8. Error handling and UI states

### 8.1 Pane state model

Each pane has four independent fields. The shell shows them as one dot plus text per account row.

| Field | Values | Set by |
|---|---|---|
| `load` | `creating`, `loading`, `ready`, `offline`, `failed` | `did-start-loading`, `did-finish-load`, `did-fail-load` (error codes for no network → `offline`; others → `failed` with code) |
| `proc` | `ok`, `unresponsive`, `crashed` | `unresponsive`, `render-process-gone` |
| `script` | `inactive`, `active` | `smb:pane:hello` received after load. `inactive` if none within 3 s of `did-finish-load`. |
| `auth` | `signed-in`, `signed-out`, `unknown` | `signed-out` when `cash.loginWall` is true or a login form is detected; `signed-in` when an account page marker is present; else `unknown`. Selectors are unverified (O-7). |

Today none of this exists. The UI only has the betslip count per row (`index.html:279-282`), and failures only go to the log (AUDIT.md U8).

### 8.2 Existing error strings that shall keep their meaning

| String today | Where | Required UI treatment |
|---|---|---|
| `max panes (N) reached` | `pane.go:66` | Toast, Panels selector snaps back to the real count. |
| `no app`, `panel N create failed` | `pane.go:90, 107` | Toast with "Could not open pane". Log with detail. |
| `invalid or unsafe URL "x" (only http/https)` | `shell.go:137, 147` | Inline error under the URL field. |
| `no pane X` | `shell.go:301`; `cashout.go:230` | Toast. Row refresh. |
| `panel is not on sportybet.com` | `shell.go:304`; `cashout.go:158` | Toast with the pane label and a "Go to SportyBet" action. |
| `no account saved for pane X` | `shell.go:310` | Focus the phone field of that row. |
| `Please sign in.` | `cashout.go:162` | Row auth state `signed-out`. Toast. |
| `no open bets`, `no cashable bets`, `button disabled` | `cashout.go:174-179, 255` | Info toast. For `no open bets` on a non-open-bets page, show CO-10 text instead. |
| `confirm button did not appear`, `cashout error`, `cashout unknown` | `cashout.go:195, 210` | Error toast naming pane and step. |
| `cash out already running` | `cashout.go:219` | Info toast. The button is already disabled (UI-8). |
| `N not cashed out` with `cashed out k/N` | `cashout.go:258` | Warning toast with both numbers. |
| `open bets HTTP N`, `bad open bets response` | `cashout.go:99, 103` | Red text in the Bets tab and status bar. |
| `panel X: eval timeout` | `panelscript.go:62` | Row `script` state `inactive`. Log. |

### 8.3 Requirements

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| UI-1 | Fix | Each account row shall show a status dot and text from the pane state model. The dot shall not rely on colour alone. (U8) | AUDIT.md U8 | Kill a pane's renderer: row shows `crashed` in text and icon within 1 s. |
| UI-2 | Fix | Pane open and close failures shall reach the UI. (U8, N2) | `pane.go:64-67, 90, 107` | Forced failure shows a toast. |
| UI-3 | Fix | Every IPC call from the shell shall go through one wrapper that catches errors, shows an error toast and re-enables controls. (U4) | `index.html:285-420` (no try/catch) | Make `smb:pane:reloadAll` fail: toast shown, button re-enabled. |
| UI-4 | Fix | Numeric inputs shall be validated before sending (empty, negative, NaN, out of range). Errors shall show inline. (U9) | `index.html:425, 457-459` | Empty "Auto cashout at" shows an inline message and sends nothing. |
| UI-5 | Fix | These actions shall need a native modal confirmation shown by the main process, default button Cancel: Cash Out All; arming Goal trigger; enabling auto cash-out; Clear session; quit while armed. The dialog text names the panes and the effect. (U7) | `index.html:436, 456-470` | Renderer cannot trigger these actions without a confirmed dialog (main refuses). |
| UI-6 | Fix | One toast component (`info`, `success`, `error`) shall replace `alert()` and `flash()`. It shall be separate from the cash-status bar. Errors stay until dismissed. (U6) | `index.html:338, 469, 525-530` | No `alert(` in the shell code. A toast does not overwrite a cash-status line. |
| UI-7 | Fix | While any automation is armed, an always-visible banner shall list it with a **Disarm all** button. (U7) | `index.html:436, 462-466` | Arm: banner shows. Disarm all: banner hides, workers stopped, goal trigger off. |
| UI-8 | Fix | Buttons that start an action shall disable while it runs. (U7) | `index.html:467-470`; `cashout.go:218-220` | Double-click Cash Out All: one run. |
| UI-9 | Fix | A startup failure shall show a full-window panel: message, **Retry**, **View logs**. `window.onerror` and `unhandledrejection` shall be handled. (U5) | `index.html:570-586` | Make `smb:state:get` throw: panel shown. Retry works after the fault is removed. |
| UI-10 | New | Desktop notifications shall fire for: cash-out done, cash-out failed, auto worker paused, goal trigger fired, automation disarmed by restart. A setting turns them off. (W3) | AUDIT.md W3 | With the window minimised, each event shows a Windows notification. |
| UI-11 | Fix | The cash-status area shall show errors in red with the error text. (U1) | `cashout.go:340, 377`; `index.html:257-260` | AU-10 AC. |
| UI-12 | Fix | Money shall be shown by one formatter. Status strings shall have no stray " . ". (U11) | `cashout.go:357` | `watching 1 bet(s) · best ₦12.00`. |

---

## 9. Desktop UI requirements

| ID | Tag | Requirement | Source | AC |
|---|---|---|---|---|
| DK-1 | Fix | The window's position, size and maximised state shall be saved (debounced 500 ms) and restored. A saved rect that is off every display shall be ignored. (W2) | `native.go:30-41` | Move, resize, quit, relaunch: same rect. Unplug the second monitor: window appears on the main one. |
| DK-2 | Fix | The toolbar shall be two fixed rows. Row 1: Panels, URL, Apply URL, Reload all, Fresh webview, Cash Out All, status. Row 2 ("Automation", collapsible): Sync scroll, Bet style, Auto odds, Auto confirm, Target profit, Auto cashout, Rebet, Betano, Goal trigger. Account rows sit in a collapsible band. (W1) | `index.html:100-146` | At 980 px wide with accounts collapsed, the top band is ≤ 120 DIP high and never wraps. |
| DK-3 | Fix | An application menu with accelerators shall exist: Reload all `Ctrl+R`, Fresh webview `Ctrl+Shift+R`, Focus URL `Ctrl+L`, Select target pane `Ctrl+1..5`, Fill login `F8` (kept), Disarm all `Ctrl+Shift+D`, Logs `Ctrl+Shift+L`, Settings `Ctrl+,`, Close drawer `Esc`, Quit `Ctrl+Q`. No accelerator for Cash Out All or arming. The list shall appear in Settings. (W5) | `index.html:342-348` (F8 only) | Each accelerator works with focus in the shell and in a pane. |
| DK-4 | Fix | Interactive shell UI (toolbar, account rows, status bar, drawer) shall never sit beneath a pane view. Layout reserves a bottom strip for status. The drawer shall either push the panes left or be a view above them. | `pane_windows.go:57-63`; `layout.go:72`; AUDIT.md "Not verified" | With 5 panes open, a UI test clicks every drawer and status control with real input events. |
| DK-5 | Fix | The drawer shall close on `Esc` and on a click outside it. Focus shall move into it on open and return to the opener on close. Focus shall stay inside while open. (W4) | `index.html:481-484` | Keyboard-only: open Settings, Tab cycles inside, Esc closes, focus returns. |
| DK-6 | Fix | Chrome text (toolbar, rows, status) shall not be selectable. The unreachable mobile CSS and viewport meta shall be removed. (W7) | `index.html:5, 91` | Triple-click on a label selects nothing. No `max-width:900px` rule. |
| DK-7 | New | Accessibility basics: every control has a visible label or `aria-label`; visible focus ring; full keyboard operation; text contrast ≥ 4.5:1; status never by colour alone; toasts in `role="status"`, errors in `role="alert"`; targets ≥ 24×24 DIP; `prefers-reduced-motion` stops the goal flash; Windows high-contrast mode (`forced-colors`) stays readable. (W6) | `index.html:306-307` (placeholders only) | An axe scan of each shell view has no serious or critical issue. Tab order matches visual order. |
| DK-8 | Fix | Closing the window or quitting while any automation is armed shall show a native modal: "Auto cash-out / Goal trigger will stop." Default button Cancel. (W9) | `main.go:31-75`; `pane.go:306-307` | Armed + Alt+F4: dialog. Cancel keeps running. OK quits. |
| DK-9 | New | While armed, the window title shall end with "— ARMED" and the taskbar shall show an overlay icon. | — | Title text and overlay appear and clear with the banner. |
| DK-10 | Existing | F8 shall fill the login of the last-touched row, else the target, else the first SportyBet pane. | `index.html:342-348` | LF-6 AC. |

---

## 10. Non-functional requirements

The current build has never been measured on Windows (`docs/ARCHITECTURE.md:289-300, 512-516`, AUDIT.md "Not verified"). Absolute numbers below are proposed targets. Where possible each is also stated relative to a baseline to be measured on the current `.exe` first (phase 0).

| ID | Tag | Requirement | AC |
|---|---|---|---|
| NF-1 | New | Mirror latency, capture in pane A to replay done in pane B, 5 panes, idle pages: p50 ≤ 100 ms, p95 ≤ 250 ms. | Measured with the `smb:pane:latency` samples over 200 clicks on the reference PC. No worse than the current build's p50 by more than 20%. |
| NF-2 | New | Memory: total app RSS with 5 SportyBet panes + Betano ≤ 110% of the current build, and ≤ 2.5 GB. | Measured after 10 minutes of normal use. |
| NF-3 | New | Startup: shell window visible ≤ 2 s after launch. All restored panes created ≤ 8 s. No main-process task over 100 ms. | Measured on the reference PC, cold and warm. |
| NF-4 | New | Reliability: a pane renderer crash shall auto-reload that pane once. A second crash within 60 s stops auto-reload and shows `crashed`. The app shall survive uncaught exceptions in handlers. | Kill a pane renderer twice. Throw in an IPC handler. App stays up. |
| NF-5 | Fix | Log rotation per LG-4. Config writes atomic per CFG-6. (R3, B7) | LG-4, CFG-6 ACs. |
| NF-6 | New | Idle CPU with 5 panes on a static page and all prefs off: main process ≤ 2% of one core. | 5-minute sample. |
| NF-7 | New | Supported OS: Windows 10 and 11, x64. | Installer runs on both. |
| NF-8 | New | DPI: correct at 100, 125, 150, 200% and when dragging the window between monitors of different scale. Pane edges align with no visible gap above 1 px. | Visual check plus bounds assertions at each scale. |
| NF-9 | New | Installer size ≤ 150 MB. | Build output. |
| NF-10 | New | Cash-out poll cost: one `session.fetch` per worker per interval. No other polling in main. | Network log. |


---

## 11. Defects not to port

Every finding in AUDIT.md appears below with the behavior the Electron build shall have instead. "Sev" is the audit's rating. File:line is the audit's, re-read against the source where this TRD relies on it.

### 11.1 Security

| ID | Sev | Finding | Required behavior | Ref |
|---|---|---|---|---|
| S1 | Med | Phone and password in plaintext in `config.json` and returned to the UI (`cfg.go:43-46`, `shell.go:283-292`, `cfg.go:175`). | Encrypted with `safeStorage`. Renderer gets `{phone, hasPass}` only. No plaintext fallback. | LF-8, CFG-4 |
| S2 | Med | Pane message origin ignored; pane URL taken from the page; page can overwrite `__smLogin` (`rawmessage.go:19`, `pane.go:464-471`, `shell.go:303, 312`). | Sender and frame validated. URL from `webContents`. No page-callable bridge. Fill runs in the isolated world. | IPC-2, MR-12, EL-18, SEC-9 |
| S3 | Med | Bet names and error text into `innerHTML` (`index.html:504, 506`). | `textContent` only. | SEC-4, CO-13 |
| S4 | Med | Unauthenticated debug port 9223 (`cdpmgr.go:65-80`). | No debug port. Fuses set. | SEC-10, EL-22 |
| S5 | Low | Rejected URL still opened by `makePane` (`pane.go:77-79`). | Creation fails with an error. | NV-6 |
| S6 | Low | `settings-set` accepts any key and creates `autoCashout` entries (`cfg.go:250-270`). | Allow-list and validation. | ST-5, AU-13 |

### 11.2 Bugs

| ID | Sev | Finding | Required behavior | Ref |
|---|---|---|---|---|
| B1 | High | `autoTick` acts on a stale config after sleeping (`cashout.go:317-371`). | Re-read and re-check `enabled` before acting. | AU-7 |
| B2 | High | No threshold set → cashes out at any value (`cashout.go:362-371`; `index.html:519-523`). | Refuse to enable without a threshold. | AU-8 |
| B3 | High | `cdpMode()` ignores whether CDP connected; no real fallback (`pane.go:441-444`, `cdpmgr.go:53-58`). | No CDP. Preload always runs. `script` state shows `inactive` if the handshake fails. README claim removed. | UI-1, EL-8 |
| B4 | High | Script only added for future navigations (`internal/cdp/manager.go:244-252`). | Preload is attached at view creation, so the first document is covered. | EL-8 |
| B5 | Med | Auto cash-out fetches with the target pane's cookies and acts in another pane (`cashout.go:338, 371`; `shell.go:486-492`). | Each worker uses its own pane's session for both. | AU-9, TG-7 |
| B6 | Med | Race in `newRecvID` (`panelscript.go:78-83`). | Atomic id in PaneRpc. | EL-12 |
| B7 | Med | Concurrent saves share one temp file (`cfg.go:119-141`). | Serialized, unique temp, `.bak`. | CFG-6, ST-6 |
| B8 | Med | Stake mirroring matches any `input[maxlength]` (`panelscript.go:227-228`). | Betslip stake input only. | MR-11 |
| B9 | Med | Auto confirm clicks any confirm button page-wide (`panelscript.go:318-321`). | Scoped to betslip or configured selector. | PF-7 |
| B10 | Med | Saved password in `value="…"` unescaped (`index.html:306-307, 325-327`). | Set via DOM. Round-trip test with quotes. | LF-10, SEC-4 |
| B11 | Low | `naira()` drops minus and truncates (`util.go:70-74`). | One formatter with rounding and sign. | CO-14 |
| B12 | Low | `args[1:]` panics on empty args (`shell.go:64`). | Schema validation returns `invalid`. | IPC-1 |
| B13 | Low | `null` maps in config cause later panics (`cfg.go:106, 269, shell.go:289`). | Maps re-created after load. | ST-7 |
| B14 | Low | Unsynchronised fields (`shell.go:459-460`; `pane.go:503, 335, 448`). | Single-threaded main; state owned by one service each. | EL-32 |
| B15 | Low | Button count includes disabled buttons (`cashout.go:241-251`). | Count enabled only. | CO-9 |
| B16 | Low | `close-pane ''` closes everything (`shell.go:124-126`, `pane.go:169`). | Rejected. | PM-19 |
| B17 | Low | Slicing `wsURL[:7]` can panic (`internal/cdp/cdp.go:75-80`). | Not applicable. CDP client removed. | EL-22 |
| B18 | Low | Fixed 2.5 s sleep in `paneLogin` (`shell.go:319-320`). | Wait for `did-finish-load`. | LF-9 |

### 11.3 Code quality and structure

| ID | Sev | Finding | Required behavior | Ref |
|---|---|---|---|---|
| Q1 | Low | Dead code: `numLoose`, `layoutOne`, `layoutOnce`, `panelRoute`, `sortF`, `verCmp`, `idxOf`, `jsString`, `hitsTarget`, `targetVer`, `targetHits`, `dumpLog`, `unsafe.Pointer`, `static` field. | None of it is ported. `dumpLog`'s purpose moves to LG-6. | LG-6 |
| Q2 | Low | Setting names repeated in four switches (`cfg.go:145-316`). | One typed schema drives get, set, validation and defaults. | ST-1, CFG |
| Q3 | Low | Re-implemented `filepath.Join`; shadowed `cfg` (`util.go:38`, `cashout.go:275`). | Standard path APIs. No shadowing (lint rule). | BLD-4 |
| Q4 | Low | Unrelated report scripts in `scripts/`. | Not copied. `scripts/` holds test tooling only. | TP-6 |
| T1 | Low | ~330 lines of JS in Go raw strings (`panelscript.go:143-470`). | Preload and main-world helpers are real source files, compiled, and imported directly by tests. | TP-3 |
| T2 | Low | `shell.go` mixes four concerns. | One module per concern (section 2.2). | AD list |

### 11.4 Dependencies

| ID | Sev | Finding | Required behavior | Ref |
|---|---|---|---|---|
| D1 | Med | Pre-release Wails. | Electron pinned to one exact stable version. A monthly upgrade check. Noted in README. | BLD-3 |
| D2 | Low | Needless `go.work`. | No equivalent. | — |
| D3 | Low | `google/uuid` for one id. | No device id at all. | ST-10 |
| D4 | Low | Node tools with no `package.json`. | `package.json` with scripts and a README dev section. | BLD-1 |
| D5 | — | No vulnerability scan. | `npm audit` or OSV scan in CI. | SEC-12, BLD-6 |

### 11.5 Performance

| ID | Sev | Finding | Required behavior | Ref |
|---|---|---|---|---|
| P1 | Med | `Fetch.enable *` pauses every request (`internal/cdp/manager.go:255-257`). | Filter limited to listed hosts. | BL-5 |
| P2 | Low | Three polling timers per pane (`panelscript.go:293, 311, 335`). | Timers only while the pref is on; observers. | PF-9 |
| P3 | Low | Script re-sent every ~3 s in fallback (`pane.go:451-452`). | No re-injection exists. | EL-8 |

### 11.6 Tests and build

| ID | Sev | Finding | Required behavior | Ref |
|---|---|---|---|---|
| X1 | Med | No tests for the money-moving logic in `package main`. | Unit tests for the decision function, metrics, formatter, settings validation. The decision is a pure function. | TP-1 |
| X2 | Low | UI test needs an undeclared `agent-browser` CLI. | UI tests use Playwright from `devDependencies`. | TP-4 |
| X3 | Low | No CI. | CI per section 13. | BLD-6 |
| X4 | — | Build, vet and tests never run. | CI runs typecheck, lint, tests and a package build on Windows for every push. | BLD-6 |

### 11.7 Deployment readiness

| ID | Sev | Finding | Required behavior | Ref |
|---|---|---|---|---|
| R1 | Med | No `recover()`; `dumpLog` unused. | Global handlers log with stack. | LG-6, EL-30 |
| R2 | Low | No single-instance guard. | `requestSingleInstanceLock`. | EL-29 |
| R3 | Low | Log never rotates; records element text, URLs, args. | Rotation and redaction. | LG-4, LG-5 |
| R4 | Low | README out of date (fallback claim, missing verbs, layout). | README rewritten with the release. The "automatic fallback" claim is gone. | BLD-8 |
| R5 | Low | Stale `.gitignore`; same `.exe` shipped twice. | No binaries in the repo. Releases come from CI. | BLD-7 |
| R6 | Med (legal) | Vendor gate removal; vendor extraction in `docs/evidence/`; site terms. | Nothing from `docs/evidence/` enters the repo. Legal advice before distribution. | NG5, NG6, O-1 |

### 11.8 UI and error handling

| ID | Sev | Finding | Required behavior | Ref |
|---|---|---|---|---|
| U1 | High | Auto cash-out errors only logged (`cashout.go:340, 357, 375-377`). | `cash-status.error` shown in red. Pause after 5 failures. | AU-10, UI-11, CO-12 |
| U2 | High | `enabled` saved but no worker at launch (`cashout.go:289-310`; `index.html:508-512`). | Workers start off; banner says so. | AU-11 |
| U3 | High | Toolbar never loads saved prefs (`index.html:495-505`; `pane.go:477`). | Load all four at boot. | PF-8, AU-12 |
| U4 | Med | Most `await api.call` have no `try/catch` (`index.html:285-420`). | One wrapper. | UI-3 |
| U5 | Med | Boot has no error handling (`index.html:570-586`). | Startup failure panel and global handlers. | UI-9 |
| U6 | Med | `alert()` and a shared `flash()` box (`index.html:338, 469`). | One toast component. | UI-6 |
| U7 | Med | No confirm, no disabled state, no armed banner (`index.html:463`, `acon`, `armgoal`). | Native confirm, disabled while pending, banner. | UI-5, UI-7, UI-8, CO-11, BT-9 |
| U8 | Med | Pane open failures only logged; no per-pane state (`index.html:357-380`; `pane.go:92-120`). | Pane state model and dots. | UI-1, UI-2 |
| U9 | Low | No input validation (`index.html:430-460`). | Validate before send. | UI-4 |
| U10 | Low | Logs fetched once (`index.html:512-520`). | Auto-refresh, Copy, Open folder. | LG-7 |
| U11 | Low | `NGN12.00` vs `₦`; stray " . " (`cashout.go:357`). | One format. | CO-14, UI-12 |
| W1 | Med | ~30 controls wrap to 2–4 lines (`index.html:100-165`). | Two fixed rows. | DK-2 |
| W2 | Med | Window geometry not saved (`native.go:30-42`). | Save and restore. | DK-1 |
| W3 | Med | No notifications. | Windows notifications. | UI-10 |
| W4 | Med | Drawer: no Esc, no focus handling, no reset (`index.html:475-492`). | Esc, outside click, focus, Reset to defaults. | DK-5, ST-9 |
| W5 | Low | No menu or shortcuts beyond F8. | Menu and accelerators. | DK-3 |
| W6 | Low | Credentials always visible; no labels (`index.html:306-307`). | Show/hide toggle and labels. | LF-11, DK-7 |
| W7 | Low | Dead mobile CSS; selectable chrome (`index.html:78, 100`). | Removed. | DK-6 |
| W8 | Low | Per-pane controls duplicated; grid copy may be hidden (`index.html:357-385`). | One set (the rows). The shell has no placeholder grid under the panes. | DK-4 |
| W9 | Low | No quit guard (`main.go`, `native.go`). | Native confirm on quit while armed. | DK-8 |

### 11.9 Panel count findings

| ID | Sev | Finding | Required behavior | Ref |
|---|---|---|---|---|
| N1 | Med | `setCount` not serialized (`layout.go:139-156`). | Serialized. | PM-15 |
| N2 | Med | Count saved even when opening failed (`layout.go:155`, `shell.go:127-133`). | Save the real count; show the error. | PM-16 |
| N3 | Med | Closing the target pane leaves a stale target (`layout.go:150-152`, `shell.go:454-466`). | Move or clear target; tell the user. | PM-17, TG-6 |
| N4 | Low | Reopened pane ordered last (`pane.go:134-148`). | Sort by label. | PM-18 |
| N5 | Low | Dropdown has no error handling. | Error toast; selector shows real count. | UI-3 |

### 11.10 "Not verified" items in AUDIT.md

| Item | Required behavior | Ref |
|---|---|---|
| Shared sessions across panes | Per-pane partitions, tested. | SS-1, TP-5 |
| CDP binding by URL can cross panes | Binding by `webContents.id`. | EL-23 |
| Native panes may cover the drawer and status bar | Layout and view order that cannot overlap. | DK-4 |
| Live SportyBet/Betano selectors are best-effort | Selectors overridable; manual checklist verifies them. | PF-10, O-5 |

### 11.11 Additional findings from this TRD (not in AUDIT.md)

| ID | Finding | Evidence | Required behavior | Ref |
|---|---|---|---|---|
| F-1 | Cash Out All and auto cash-out act on the pane's current page. Nothing navigates to the open-bets page, and the UI never calls `open-bets`. On other pages they fail with `no open bets`. | `cashout.go:153-177, 217-253`; `shell.go:168-172`; `index.html:313` | Check the page first. Fail visibly. | CO-10 |
| F-2 | The `abs` mode is labelled "₦ profit" but compares the cash-out amount. "Target profit" is the same. | `index.html:118, 127, 182`; `cashout.go:362, 397-398` | Label matches metric, or switch to profit by decision D-4. | AU-14 |
| F-3 | `betanoURL` is never validated, so `settings-set betanoURL javascript:…` opens that URL in a pane. | `cfg.go:239-249`; `pane.go:260, 266` | Same policy as NV-1. | BT-11 |
| F-4 | The readout says "p50" but shows the last sample. | `pane.go:503-504` | True median. | LT-4 |
| F-5 | README documents `SM_URL`; no code reads it. | `README.md:120` | Implement or remove. | ST-8 |
| F-6 | `target(label)` accepts any string. | `shell.go:454-457` | Reject unknown labels. | TG-5 |
| F-7 | Dead channels and calls: `__nav`, `sm-panel-error`, the `SEND` relays, inbound `pane-order-rewrite`, `ShellSend`, `onFlash`, `sm-msg`. | `shell.go:92-102, 139`; `pane.go:507, 528-529`; `index.html:214, 220, 238` | Not ported (section 4). | IPC-3 |
| F-8 | `settings-set` always returns `true` and silently ignores bad values. | `shell.go:50-54`; `cfg.go:196-283` | Return `ok:false` with a reason. | ST-5 |
| F-9 | The goal trigger ignores the pane's `clicked`/`no-btn` result. | `pane.go:328` | Collect and show it. | BT-10 |
| F-10 | `AutoCashCfg.Mode` comment says default `%`; an empty mode acts as `abs`. | `cfg.go:36`; `cashout.go:397-398` | `mode` required and validated. | Section 5.2 |


---

## 12. Test plan

### 12.1 What exists today

| Suite | What it proves | Limit | Source |
|---|---|---|---|
| `go test ./internal/...` (12 tests) | Mirror gate and target, URL policy, block list, grid math, CDP client against a fake endpoint | Not run here (no Go toolchain). Nothing in `package main` is tested (AUDIT.md X1). | `internal/smb/*_test.go`, `internal/cdp/cdp_test.go` |
| `node scripts/shim_test.js` (24 tests) | The injected shim: login isolation, capture, replay, echo guards, Fill, goal click, latency, popups, 5-pane fan-out | Runs on a hand-written DOM emulation, not a real browser. **Re-run here: 24 passed.** | `scripts/shim_test.js:1-3, 100-394`; `scripts/dom.js` |
| `node scripts/ui_wiring_test.js` (27 checks) | Toolbar wiring against a mock bridge | Needs an undeclared `agent-browser` CLI. Failed to start here (AUDIT.md X2). | `scripts/ui_wiring_test.js:51-168` |

### 12.2 Requirements for the new test suite

| ID | Tag | Requirement | AC |
|---|---|---|---|
| TP-1 | New | **Unit tests** (Vitest) for pure logic. The cash-out decision shall be a pure function `decide(bets, cfg) → {action, betId?, reason}`. | See table 12.3. Coverage on `src/main/**/pure` ≥ 90% lines. |
| TP-2 | New | **IPC contract tests**: every channel in section 4 is called with a valid payload, an invalid payload and a wrong sender. | Valid → `ok:true`. Invalid → `invalid`. Wrong sender → `forbidden`. |
| TP-3 | New | **Preload tests**: the 24 existing shim tests are ported and run against the real preload source in a real DOM (jsdom for logic, Playwright for event realism). | All 24 scenarios pass. Plus: synthetic events are ignored (MR-12). |
| TP-4 | New | **Integration tests** with Playwright `_electron.launch` against a local mock site (below). A non-packaged test mode (`SM_TEST=1`) maps `www.sportybet.com` and `www.betano.com` to the mock server. A packaged build shall ignore `SM_TEST`. | Scenarios S1–S15 pass in CI on Windows. |
| TP-5 | New | **Cookie isolation test**: two panes sign in to the mock site as different users. | Each pane's partition holds only its own session. |
| TP-6 | New | Tooling that is not test code (report generators, footer patchers) shall not be in the repo. | Repo scan. |

**Mock site.** A small local server. Pages: home with a login form (`type=tel` phone, password, Log In button); betslip page with a stake input, an odds toggle, a confirm dialog and a slip badge; open-bets page with `[data-op="openbet__cashout_btn"]` buttons backed by a Vue-like stub (`__vueParentComponent.ctx.handleClick`), a confirm button `[data-op="open_bets__cashout_confirm"]` and outcome elements (`button.cashout-successful-button`, `[data-cms-key="ok"]`, `[data-cms-key="try_again"]`); `/api/ng/realSportsGame/openbets` JSON with controllable bets; a Betano-like page with a controllable score; a "withdraw" page with an `input[maxlength]` and a "Confirm" button (negative tests for B8 and B9).

### 12.3 Decision table (TP-1)

| Stake | Cash-out | Mode | `at` | `targetProfit` | Result |
|---|---|---|---|---|---|
| 100 | 120 | `%` | 20 | 0 | cash out (metric 20 ≥ 20) |
| 100 | 119 | `%` | 20 | 0 | wait (19 < 20) |
| 100 | 120 | `ratio` | 1.2 | 0 | cash out |
| 100 | 120 | `ratio` | 1.5 | 0 | wait |
| 100 | 120 | `abs` | 120 | 0 | cash out (amount, see F-2) |
| 100 | 120 | `%` | 20 | 130 | wait (floor not met) |
| 100 | 140 | `%` | 20 | 130 | cash out |
| 0 | 50 | `%` | 20 | 0 | wait (stake ≤ 0 gives metric 0, `cashout.go:388-390`) |
| any | any | any | 0 | 0 | refuse to enable (AU-8) |
| two bets: 100→110, 100→150 | | `%` | 20 | 0 | cash out the second (best amount) |

### 12.4 Integration scenarios (TP-4)

| # | Scenario | Pass condition |
|---|---|---|
| S1 | Click in pane 1 of 5 | Panes 2–5 replay once each. No re-post. Betano unchanged. |
| S2 | Type in phone, password, OTP-named fields | Nothing mirrors. |
| S3 | Fill on a page with and without a form | `ok` / `no-form`. No submit. After `no-form`, one retry. |
| S4 | Stake typing, with "Clicks + stake" and with "Mirror clicks" | Mirrors only in the first. Withdrawal input never mirrors. |
| S5 | Panels 1→5→2→4, quit, relaunch | Count correct at each step and after relaunch. Labels reused. |
| S6 | Cookie isolation | TP-5. |
| S7 | Single cash-out: success, error outcome, no confirm button, disabled button, login wall | Exact error strings from CO-4. |
| S8 | Cash Out All with 3 panes, one failing | `cashed out k/N` and `N-k not cashed out`. Second call during a run is refused. |
| S9 | Auto cash-out with fake timers: thresholds, disable during sleep, two accounts, 5 failures | AU-3, AU-7, AU-9, AU-10. |
| S10 | Betano score 0→1 armed and unarmed; empty slip | Armed: clicks in 5 panes. Unarmed: none. Pill shows count. |
| S11 | Request to a blocked and an unlisted host | Only the blocked one is cancelled. Handler not called for the other. |
| S12 | Kill a pane renderer twice | Auto-reload once, then `crashed`. |
| S13 | Quit while armed | Dialog. Cancel keeps running. |
| S14 | Import a legacy `config.json` | Settings and accounts imported, passwords encrypted, legacy file untouched. |
| S15 | Start a second instance | It exits. First window focuses. |

### 12.5 Manual Windows checklist

Run on a real Windows 10/11 PC with real accounts. Items marked ★ are the ones AUDIT.md says nothing could verify.

| # | Step | Expected |
|---|---|---|
| M-1 | ★ Launch. Set Panels to 2. Reload all. Set Bet style "Mirror clicks". Click a market in #1. | #2 follows. Log shows `[mirror] click on P1: …`. |
| M-2 | ★ Bet style "Clicks + stake". Type a stake in #1. Type a phone number in #1. | Stake appears in #2. Phone does not. |
| M-3 | ★ Fill #1 and #2 with different accounts. Click Log In once in #1. | Both sign in to their own account. |
| M-4 | ★ Panels 1 → 5 → 3 → 5, with Betano open. Close #2, reopen. | Counts right. Order #1 #2 #3. Betano first and uncounted. |
| M-5 | ★ Cookie isolation: sign in as account A in #1 and account B in #2. Restart. | Each pane still shows its own account. |
| M-6 | ★ Open Settings drawer and trigger a cash status with 5 panes open. | Drawer and status bar fully visible and clickable. |
| M-7 | ★ Selector check on live pages: login form, odds toggle, confirm dialog, betslip badge, place button, Betano score element. | Each works, or the config selector is set and recorded. |
| M-8 | ★ Open-bets API without `bizCode`/`session`. | The Bets tab lists bets. If not, record the missing parameters (O-3). |
| M-9 | Cash-out **dry run** (`SM_DRY_RUN=1`) on a pane showing a real open bet. | Log names bet and amount. Nothing is confirmed. |
| M-10 | Cash-out **for real** on one minimum-stake bet chosen by the owner. | Bet cashed out. Toast and notification shown. |
| M-11 | Auto cash-out on the same kind of bet with `at` just below the live value. | One cash-out. Then idle. |
| M-12 | Goal trigger with a staged selection, armed, on a live match, minimum stake. | Place clicked in each pane. Pill shows N/N. |
| M-13 | Move the window between monitors at different scales. | Panes stay aligned. |
| M-14 | `netstat -ano` while running. | No listener on 9222 or 9223. |
| M-15 | Idle and busy packet capture. | Only SportyBet/Betano and their own dependencies. |
| M-16 | Check that pages still render with the block list on (fonts, images, login). | Recorded; adjust per O-12. |

---

## 13. Build, packaging, config paths, versioning, CI

| ID | Tag | Requirement | AC |
|---|---|---|---|
| BLD-1 | New | Repo layout: `src/main`, `src/preload/pane`, `src/preload/shell`, `src/shell` (UI), `src/shared` (schemas and types), `test/`. `package.json` scripts: `dev`, `build`, `typecheck`, `lint`, `test`, `test:int`, `package`. TypeScript strict. | `npm ci && npm run package` works on a clean Windows machine. |
| BLD-2 | New | Packaging with electron-builder: NSIS x64, per-user install, product name "Sporty Multiview". Own icon. `assets/frontend/dist/juicy-bolt.svg` is named after the vendor and shall not be reused until its origin is confirmed (O-1). | Installer installs and uninstalls cleanly. |
| BLD-3 | New | Electron pinned to one exact stable version. Version shown in Settings. A monthly upgrade check is a calendar item. (D1) | `package.json` has no `^` or `~` on `electron`. |
| BLD-4 | New | ESLint (including `no-unsanitized`, no `innerHTML` with variables, no shadowing), Prettier, `tsc --noEmit`. | CI fails on any warning. |
| BLD-5 | New | Config and log paths per section 5.1. Uninstall keeps user data unless the user ticks "remove data". | Reinstall keeps sessions. |
| BLD-6 | New | CI (GitHub Actions, `windows-latest`): checkout, Node LTS, `npm ci`, typecheck, lint, unit, integration, `npm audit --omit=dev` (or OSV), package, upload the installer. (X3, X4, D5) | A push with a failing test blocks the merge. |
| BLD-7 | Fix | No binaries in git. `.gitignore` covers `dist/`, `out/`, `*.exe`, `node_modules/`. (R5) | `git ls-files` has no `.exe`. |
| BLD-8 | Fix | README, architecture and handoff docs are rewritten for Electron with the release. They state what was and was not verified. (R4) | Doc review against section 4. |
| BLD-9 | New | Versioning: SemVer. First release `4.0.0` (the Go replica was `3.0.0`, `main.go:23`). Pre-releases `4.0.0-alpha.N`. | Version in installer, Settings and log header agree. |
| BLD-10 | New | No auto-updater. Updates are a manual download. | No `electron-updater` dependency. |
| BLD-11 | New | Code signing is optional for v1. Unsigned builds show a SmartScreen warning. (O-10) | Documented in README. |

---

## 14. Migration plan

Sizes are relative (S, M, L), not estimates.

| Phase | Deliverables | Exit criteria | Risks | Size |
|---|---|---|---|---|
| **0. Baseline and spikes** | Measure the current `.exe` on Windows: mirror latency, memory, startup. Five spikes: **S-1** isolated-world capture and replay plus `executeInMainWorld` Vue click on the mock page; **S-2** view layering with a drawer; **S-3** two partitions + `session.fetch`; **S-4** `safeStorage` on the target PC; **S-5** are real clicks `isTrusted`, and are derived synthetic clicks not (MR-12). Owner answers D-1…D-6. | Written results. Baseline numbers filled into NF-1…NF-3. Assumptions A-1, A-2 confirmed or the design changed. | S-1 fails: fall back to main-world constant functions via `webContents.executeJavaScript` for `cash.*` only. | M |
| **1. Skeleton** | `BaseWindow`, three shell views, `app://` protocol, IpcRouter with schemas, ConfigStore, Logger, menu, single-instance, fuses, CI green. | S15 passes. IPC contract tests pass. | — | M |
| **2. Panes** | PaneManager, labels, layout, partitions, NavPolicy, block list, pane state model, status dots. | S5, S6, S11, S12 pass. | Memory per pane (NF-2). | L |
| **3. Preload and mirroring** | Pane preload with capture, replay, echo guard, latency. 24 shim tests ported. | S1, S2, S4 pass. NF-1 met on mock. | Sites behave differently from the mock. | L |
| **4. Accounts** | CredentialStore, Fill, legacy import, show/hide UI. | S3, S14 pass. No plaintext on disk. | `safeStorage` unavailable on a PC. | M |
| **5. Cash-out** | OpenBetsClient, `cash.*` RPC, single and all, dry-run, page check (F-1), confirmations. | S7, S8 pass. M-8, M-9 done. | API needs unknown parameters (O-3). | L |
| **6. Automation** | AutoCashoutWorker, PrefsService, BetanoTrigger, armed banner, native confirms, quit guard, notifications. | S9, S10, S13 pass. | Wrong live selectors. | L |
| **7. Hardening and polish** | Accessibility pass, crash recovery, log rotation, window state, shortcuts. | Axe clean. NF-4, NF-5 met. | — | M |
| **8. Windows QA and release** | Manual checklist M-1…M-16. Live selector tuning. Security review (a hostile test page tries to forge messages, read credentials, open `file:`). Installer. | All M items pass or are recorded as known. No open High finding. | Live-site changes; legal (O-1). | M |

**Cutover.** Keep the Go `3.0.0` build as a fallback for one release. Do not run both builds with the same accounts at the same time: the site may end the other session (O-14). The new build imports the old config once (CFG-5).

**Risks.**

| ID | Risk | Mitigation |
|---|---|---|
| RK-1 | Isolated world cannot reach Vue internals. | AD-4, spike S-1, fallback in phase 0. |
| RK-2 | The default Electron user agent contains `Electron/<version>` and the app name. Sites may treat it differently from today's WebView2 (Edge-based) agent. | EL-37. Verify on the live sites (M-7). |
| RK-3 | `session.fetch` differs from the Go client in headers or cookies. | Spike S-3, M-8. Fallback `net.request({session})`. |
| RK-4 | Memory use of six Chromium views. | NF-2 baseline. Allow fewer panes by default if needed. |
| RK-5 | Selectors drift on live sites. | Overridable selectors (PF-10), manual checklist, owner-editable config. |
| RK-6 | The block list breaks page rendering or reCAPTCHA. | M-16, O-12. |
| RK-7 | Legal and terms-of-service exposure. | NG6, O-1. |

---

## 15. Open questions and assumptions

### 15.1 Assumptions

| ID | Assumption |
|---|---|
| A-1 | The pinned Electron has `BaseWindow`, `WebContentsView` and `contextBridge.executeInMainWorld`. Not checked here. Phase-0 spike S-1, S-2. |
| A-2 | `safeStorage` works on the owner's Windows account. Spike S-4. |
| A-3 | One reference PC (Windows 11, 16 GB RAM, 4+ cores) is used for NF numbers. |
| A-4 | The owner is the only user. No multi-user or remote access. |
| A-5 | `session.fetch` exists in the pinned Electron. Else `net.request` with `session`. |

### 15.2 Decisions needed from the owner

| ID | Question | Default used in this TRD |
|---|---|---|
| D-1 | After a restart, should auto cash-out stay armed? | No. Starts off, with a note (AU-11). |
| D-2 | Should pane sessions persist across restarts? | Yes, with "Clear session" (SS-2). |
| D-3 | Should cash-out actions navigate a pane to the open-bets page and back? | No. Fail visibly with a one-click "Open bets page" (CO-10). |
| D-4 | Should "₦ profit" mean cash-out amount (today) or amount minus stake? | Amount, relabelled "₦ cash-out" (AU-14). |
| D-5 | Delete the legacy plaintext `config.json` after import? | Offer, never automatic (CFG-5). |
| D-6 | Implement `SM_URL` or remove it from the docs? | Remove from docs (ST-8). |

### 15.3 Open questions (code or docs could not answer)

| ID | Question | Why it matters | Source |
|---|---|---|---|
| O-1 | Is the project allowed to be distributed? What is the origin of `juicy-bolt.svg`? | AUDIT.md R6. README warns about the sites' terms. | `README.md:236-240`; `assets/frontend/dist/juicy-bolt.svg` |
| O-2 | Do the current panes really have separate cookie jars? | The whole multi-account premise. Never verified. | `pane.go:92-102`; AUDIT.md "Shared sessions" |
| O-3 | Does the open-bets API work without `bizCode` / `session`? | CO-1. The code never sends them. Never run live. | `docs/ARCHITECTURE.md:457-458` |
| O-4 | How long do SportyBet sessions last, and does the site end one session when another starts elsewhere? | SS-2, cutover. | — |
| O-5 | Do the best-effort selectors work on the live sites (login, odds toggle, confirm, slip badge, place button, Betano score, open-bets Vue props)? | PF, BT, CO. All unverified. | `docs/HANDOFF.md:236-243` |
| O-6 | Are real user clicks `isTrusted` while derived synthetic clicks are not (e.g. label → input)? Does ignoring untrusted events lose any real action? | MR-12. | Spike S-5 |
| O-7 | Which page markers show "signed in"? | The `auth` pane state. Only the open-bets login-wall text exists today. | `panelscript.go:447` |
| O-8 | What are today's latency and memory numbers? | NF-1, NF-2 are relative to them. | — |
| O-9 | Is the betslip count selector reliable enough to skip empty panes in the goal trigger? | BT-12. | `panelscript.go:326-333` |
| O-10 | Will the build be signed? | SmartScreen. | BLD-11 |
| O-11 | Which Electron version is pinned? | A-1, A-5. | BLD-3 |
| O-12 | Does blocking `gstatic.com`, `fonts.googleapis.com`, `facebook.com` and `google.com/recaptcha` break rendering or login? | BL-7. | `internal/smb/blocklist.go:26-31, 61` |
| O-13 | With several matches open, how is the right Betano score chosen? | The watcher uses the first score found. | `docs/HANDOFF.md:315-318` |
| O-14 | What happens to the accounts if both builds run at once? | Cutover safety. | — |
| O-15 | The "p50" label (F-4): is a rolling window of 50 the intended meaning? | LT-4. | `pane.go:504` |
| O-16 | Operators may void or limit bets placed from stale prices, or restrict accounts. Is that risk accepted? | Out of scope of the build, relevant to the owner. | `docs/HANDOFF.md:30-32` |

---

## Appendix A. Output quality check

Run on the final text of this document with scripts against the source tree in the zip.

| Check | Result |
|---|---|
| Every `file:line` citation points inside its file | 910 citations checked, 0 out of range. Range checks cannot prove a line says what is claimed. About 40 documentation lines and the main anchors were also read by content; two wrong cites found this way were fixed. |
| Every `[Existing]` requirement has a `file:line` | 91 of 91 rows have one. |
| Requirement count by tag | `[Existing]` 91, `[Fix]` 73, `[New]` 62 (feature, interface, data, security, UI and non-functional tables). |
| Every IPC channel in the code appears in section 4 | Checked by script: 31 `ShellCall`/`sm-call`/`ShellSend` names, 8 emitted events, 13 `onPanelMsg` cases, 9 shim posts, 7 shim `SEND` names, 5 shim listeners, 9 UI subscriptions, `__nav`, and all 17 `window.api` members. None missing. Channels with no live producer or consumer are listed as "dropped" with the reason. |
| Every AUDIT.md finding appears in section 11 | All 73 IDs (S1–S6, B1–B18, Q1–Q4, T1–T2, D1–D5, P1–P3, X1–X4, R1–R6, U1–U11, W1–W9, N1–N5) have a row. The "Not verified" items have their own table. |
| Every referenced requirement ID is defined | No dangling references. |

### What I could not verify

- **Nothing was compiled or run in Go.** No Go toolchain here. `go build`, `go vet` and `go test` were not run. Go behavior in this TRD comes from reading the code.
- **Nothing was run on Windows.** WebView2, Wails, child-window layering, DPI and per-pane cookie sharing are unverified (O-2, DK-4).
- **Live sites.** No SportyBet or Betano page was loaded. All selectors, the open-bets API without `bizCode`/`session`, and the cash-out DOM flow are unverified (O-3, O-5).
- **Only `scripts/shim_test.js` was re-run (24 of 24 passed).** It uses a minimal DOM emulation, not a real browser. `scripts/ui_wiring_test.js` was not run (needs a missing CLI).
- **Electron behavior.** Every Electron API named here is from general knowledge, not tested. Assumptions A-1, A-2, A-5 and spikes S-1 to S-5 cover it. The main design risk is whether page-JS access works from an isolated-world preload (AD-4).
- **Not read in full:** `internal/cdp/cdp.go` beyond dial/read/call, CDP test bodies, `internal/smb/vercmp.go`, `scripts/dom.js`, `scripts/ui_test_server.js`, `docs/evidence/*`, the two unrelated tooling scripts. None of these define behavior that the Electron build keeps.
- **AUDIT.md** was supplied with the request, not inside the zip. Its line numbers matched the zip wherever I checked them.
- **Targets in section 10** (latency, memory, startup, idle CPU, installer size) are proposals. No baseline exists yet (O-8).
- **Legal.** This TRD gives no opinion on whether the app may be built, used or distributed (NG6, O-1).
