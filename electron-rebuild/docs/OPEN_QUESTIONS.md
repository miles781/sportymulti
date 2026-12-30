# Open questions and decisions log (Electron rebuild)

Owner decisions (TRD 15.2) — defaults applied:
D-1 auto cash-out starts OFF after restart (AU-11). D-2 sessions persist with
"Clear session" (SS-2). D-3 cash-out fails visibly off the open-bets page
(CO-10). D-4 "profit" relabelled "₦ cash-out" (AU-14). D-5 legacy config:
import offered, delete offered, never automatic (CFG-5). D-6 SM_URL removed
(ST-8).

Carried-over TRD open questions (still live):
1. O-1 distribution rights / juicy-bolt.svg origin — legal advice first.
2. O-3 open-bets API without bizCode/session — unverified live (M-8).
3. O-5 live-site selectors — best-effort, config-overridable (PF-10), verify
   on the owner PC (M-7).
4. O-9 betslip-count reliability for the goal-trigger skip (BT-12).
5. O-12 blocking gstatic/fonts.googleapis/facebook may change rendering
   (M-16 checklist item).
6. O-13 several Betano matches — first score found is used.
7. O-14 do not run both builds on the same accounts at once (cutover).
8. O-16 stale-price betting risk — owner's call, out of scope.
9. A-2 DPAPI availability on the target Windows account (spike S-4 verified
   the refusal path here; the native store needs the owner PC).
10. NF-1..NF-3 baselines need the reference PC + the original .exe.
11. Windows packaging + fuses binary pass (configs written, host needed).
12. M-1..M-16 manual checklist (TRD 12.5) — not runnable in this sandbox.

Engineering findings for the owner (all resolved in code, kept as record):
- Sandboxed preloads cannot require relative modules → esbuild-bundled.
- Electron 35: ipcRenderer.send arrives on ipcMain.on, not webContents.on.
- executeInMainWorld serializes ONE function without module scope → the cash
  driver is a single self-contained cashDriver(method, id).
- Real DOMs need new Event(...) in setVal (emulated DOM accepts objects).
- Pane ipcMain handlers must be registered once, resolving the pane by label.
