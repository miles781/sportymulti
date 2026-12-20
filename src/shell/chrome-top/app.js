// chrome-top view logic. UI-3: one guarded wrapper for every call; UI-6:
// toasts; UI-8: disable while running; SEC-4: textContent only.
/* global window, document */
(() => {
  const $ = (s) => document.querySelector(s);
  const state = {
    panes: [], groups: {}, target: '', accounts: {}, slips: {}, goalLast: '',
    lastRow: '', acctOpen: false, betano: null, count: 0, max: 5, pendingButtons: new Set(),
  };
  window.__topState = state; // test hook

  /** UI-3 wrapper: catch, toast, re-enable. */
  async function guarded(btn, fn) {
    if (btn) { btn.disabled = true; state.pendingButtons.add(btn.id); }
    try {
      return await fn();
    } catch (e) {
      toast('error', String(e && e.message ? e.message : e));
      return null;
    } finally {
      if (btn) { btn.disabled = false; state.pendingButtons.delete(btn.id); }
    }
  }

  const toastHost = $('#toasts');
  function toast(level, text) {
    const t = document.createElement('div');
    t.className = 'toast ' + (level || 'info');
    t.setAttribute('role', level === 'error' ? 'alert' : 'status');
    const s = document.createElement('span');
    s.textContent = text; // SEC-4
    const x = document.createElement('button');
    x.className = 'dismiss'; x.textContent = '✕'; x.setAttribute('aria-label', 'Dismiss');
    x.onclick = () => t.remove();
    t.appendChild(x); t.appendChild(s);
    toastHost.appendChild(t);
    if (level !== 'error') setTimeout(() => t.remove(), 5000); // errors stay
  }
  window.__toast = toast;

  const dispLabel = (l) => (l ? l.replace(/^P/, '#') : l);
  const sporty = (l) => l && state.groups[l] !== 'betano';

  // ---- events from main ------------------------------------------------------
  window.smb.onLayout((st) => {
    state.panes = st.panes || []; state.groups = st.groups || {};
    state.count = st.count || 0; state.max = st.max || state.max;
    state.betano = st.betano || null;
    syncPanels(); renderRows();
  });
  window.smb.onTarget((st) => {
    if (st && st.pane) { state.target = st.pane; markTarget(); }
  });
  window.smb.onPaneStatus((e) => {
    if (e && e.pane && e.ch === 'pane-betslip') {
      state.slips[e.pane] = e.value | 0; refreshSlips();
    }
  });
  window.smb.onPaneState((p) => {
    const row = document.querySelector(`.prow[data-pane="${p.label}"] .state`);
    if (row) {
      row.dataset.load = p.load; row.dataset.proc = p.proc;
      row.dataset.script = p.script;
      const txt = row.querySelector('.stxt');
      if (txt) txt.textContent = p.proc === 'crashed' ? 'crashed'
        : p.load === 'ready' ? 'ready' : p.load;
      if (p.error) txt.textContent += ` (${p.error})`;
    }
  });
  window.smb.onBetanoArm((e) => {
    state.betano = Object.assign({}, state.betano, { armed: !!(e && e.armed) });
    $('#betanoBtn').classList.toggle('armed', !!(e && e.armed));
    $('#armgoal').checked = !!(e && e.armed);
  });
  window.smb.onBetanoGoal((e) => {
    state.goalLast = 'goal #' + ((e && e.total) || '?')
      + ((e && e.armed) ? ' · fired' : ' · unarmed');
    if (e && typeof e.fired === 'number') {
      state.goalLast += ` (${e.fired}/${e.of})`;
    }
    renderRows();
    const row = document.querySelector('.betano-row');
    if (row) { row.classList.remove('goalflash'); void row.offsetWidth; row.classList.add('goalflash'); }
    const pill = $('#goalstat');
    if (pill) { pill.hidden = false; pill.textContent = state.goalLast; }
  });
  window.smb.onArmed((a) => {
    // The armed banner lives in the status-bottom view; here we tint buttons.
    $('#armgoal').checked = !!(a && a.goal);
    if (a && a.autocash) $('#acon').checked = a.autocash.length > 0;
  });
  window.smb.onAppError((e) => {
    toast('error', (e && e.message) || 'application error');
  });
  window.smb.onFocusUrl(() => { const u = $('#url'); u.focus(); u.select(); }); // Ctrl+L (DK-3)

  // ---- top band ---------------------------------------------------------------
  function syncPanels() {
    const sel = $('#pn');
    const opts = Math.min(state.max > 5 ? state.max : 5, 16);
    while (sel.options.length < opts) {
      const o = document.createElement('option');
      o.textContent = String(sel.options.length + 1);
      sel.appendChild(o);
    }
    if (state.count) sel.value = String(state.count);
  }

  let rowsSig = '';
  function renderRows() {
    const host = $('#rows');
    host.hidden = !state.acctOpen || state.panes.length === 0; // DK-2: collapsible band
    const sig = state.panes.join(',');
    if (sig !== rowsSig) {
      rowsSig = sig;
      host.textContent = '';
      for (const label of state.panes) {
        host.appendChild(state.groups[label] === 'betano'
          ? betanoRow(label) : paneRow(label));
      }
      markTarget();
    } else {
      refreshSlips();
    }
    reportTopbar();
  }

  function paneRow(label) {
    const a = state.accounts[label] || { phone: '', hasPass: false };
    const row = document.createElement('div');
    row.className = 'prow';
    row.dataset.pane = label;
    const mk = (tag, cls, txt) => {
      const el = document.createElement(tag);
      if (cls) el.className = cls;
      if (txt !== undefined) el.textContent = txt;
      return el;
    };
    row.appendChild(mk('b', 'pn', dispLabel(label)));
    const lbl = mk('span', 'lbl', 'Account');
    row.appendChild(lbl);

    const st = mk('span', 'state');
    st.dataset.load = 'creating'; st.dataset.proc = 'ok'; st.dataset.script = 'inactive';
    const dot = mk('span', 'dot'); dot.setAttribute('aria-hidden', 'true');
    const stx = mk('span', 'stxt', 'creating');
    st.appendChild(dot); st.appendChild(stx);
    row.appendChild(st);

    const phone = document.createElement('input');
    phone.className = 'phone'; phone.placeholder = 'phone';
    phone.autocomplete = 'off'; phone.inputMode = 'numeric';
    phone.setAttribute('aria-label', `Phone, pane ${dispLabel(label)}`);
    phone.value = a.phone || ''; // LF-10: DOM set, never HTML interpolation
    phone.onchange = () => saveAccount(row, label);
    row.appendChild(phone);

    const pass = document.createElement('input');
    pass.className = 'pass'; pass.type = 'password'; pass.placeholder = 'password';
    pass.autocomplete = 'new-password';
    pass.setAttribute('aria-label', `Password, pane ${dispLabel(label)}`); // DK-7/W6
    pass.value = '';
    pass.onchange = () => saveAccount(row, label);
    row.appendChild(pass);

    // W6/LF-11: show/hide toggle.
    const eye = mk('button', 'pb', '👁');
    eye.type = 'button';
    eye.setAttribute('aria-label', `Show password, pane ${dispLabel(label)}`);
    eye.setAttribute('aria-pressed', 'false');
    eye.onclick = () => {
      const show = pass.type === 'password';
      pass.type = show ? 'text' : 'password';
      eye.textContent = show ? '🙈' : '👁';
      eye.setAttribute('aria-pressed', String(show));
    };
    row.appendChild(eye);

    const fill = mk('button', 'f8', 'Fill');
    fill.type = 'button';
    fill.title = `fill the login form of pane ${dispLabel(label)} (F8)`;
    fill.onclick = () => doFill(label, fill);
    row.appendChild(fill);

    const slip = mk('a', 'slip');
    slip.dataset.slip = label;
    slip.textContent = slipText(label);
    row.appendChild(slip);

    const tgt = mk('button', 'pb tgt', '◎');
    tgt.type = 'button'; tgt.dataset.t = label;
    tgt.title = 'make automation target';
    tgt.setAttribute('aria-label', `Make pane ${dispLabel(label)} the target`);
    tgt.onclick = () => guarded(tgt, async () => {
      await window.smb.targetSet(label);
      state.target = label; markTarget();
    });
    row.appendChild(tgt);

    for (const [name, title] of [['Home', 'Home'], ['Live', 'Live'], ['Bets', 'Open bets'], ['Account', 'Account']]) {
      const b = mk('button', 'pb', name);
      b.type = 'button'; b.dataset.nav = label; b.dataset.r = name === 'Bets' ? 'bets' : name.toLowerCase();
      b.title = title;
      b.onclick = () => guarded(b, () => window.smb.paneNavigate(label, routeUrl(b.dataset.r)));
      row.appendChild(b);
    }

    const clr = mk('button', 'pb', 'Clear session');
    clr.type = 'button'; clr.title = 'clear this pane\'s saved login session';
    clr.onclick = () => guarded(clr, () => window.smb.paneClearSession(label));
    row.appendChild(clr);

    const x = mk('button', 'pb x', '✕');
    x.type = 'button'; x.dataset.x = label; x.title = 'close pane';
    x.setAttribute('aria-label', `Close pane ${dispLabel(label)}`);
    x.onclick = () => guarded(x, () => window.smb.paneClose(label));
    row.appendChild(x);

    row.addEventListener('focusin', () => { state.lastRow = label; });
    return row;
  }

  function betanoRow(label) {
    const row = document.createElement('div');
    row.className = 'prow betano-row' + ((state.betano && state.betano.armed) ? ' armed' : '');
    row.dataset.pane = label;
    const mk = (tag, cls, txt) => {
      const el = document.createElement(tag);
      if (cls) el.className = cls;
      if (txt !== undefined) el.textContent = txt;
      return el;
    };
    row.appendChild(mk('b', 'pn', 'B'));
    row.appendChild(mk('span', 'lbl', 'Betano'));
    const info = mk('span', 'goalinfo',
      ((state.betano && state.betano.open) ? 'open' : 'not open') + ' · '
      + (state.goalLast || 'no goal yet'));
    row.appendChild(info);
    const x = mk('button', 'pb x', '✕');
    x.type = 'button'; x.title = 'close the Betano pane';
    x.setAttribute('aria-label', 'Close the Betano pane');
    x.onclick = () => guarded(x, () => window.smb.paneClose('B'));
    row.appendChild(x);
    return row;
  }

  function slipText(label) {
    const n = state.slips[label] | 0;
    return n > 0 ? `${n} selection${n > 1 ? 's' : ''} in betslip` : 'no selection in betslip';
  }
  function refreshSlips() {
    for (const label of state.panes) {
      const el = document.querySelector(`.prow[data-pane="${label}"] .slip`);
      if (el) el.textContent = slipText(label);
    }
  }
  function markTarget() {
    document.querySelectorAll('#rows .pb.tgt').forEach((b) => {
      b.classList.toggle('on', b.dataset.t === state.target);
    });
  }

  function saveAccount(row, label) {
    const phone = row.querySelector('.phone').value;
    const pass = row.querySelector('.pass').value;
    return guarded(null, async () => {
      // pass === '' = unchanged when the user never typed one (LF-8 shape).
      await window.smb.accountSave(label, phone, pass === '' ? undefined : pass);
    });
  }

  async function doFill(label, btn) {
    await guarded(btn, async () => {
      const r = await window.smb.accountFill(label);
      toast(r && r.result === 'ok' ? 'success' : 'info',
        r && r.result === 'ok' ? `Pane ${dispLabel(label)}: login filled`
          : 'no login form found');
    });
  }

  function routeUrl(r) {
    if (r === 'account') return 'https://www.sportybet.com/ng/m/me';
    if (r === 'bets') return 'https://www.sportybet.com/ng/m/my_accounts/open_bets?from=nav_bar';
    if (r === 'live') return 'https://www.sportybet.com/ng/m/sports/live';
    return 'https://www.sportybet.com/';
  }

  // ---- topbar height reporting (PM-6, EL-35) -----------------------------------
  let lastH = 0;
  /** Height of the visible content. html/body are 100% of the view, so their
   *  own height only echoes the current view size and can never grow. */
  function contentHeight() {
    let h = 0;
    for (const el of document.body.children) {
      if (el.hidden || el.id === 'toasts' || el.tagName === 'SCRIPT') continue;
      h = Math.max(h, Math.ceil(el.getBoundingClientRect().bottom));
    }
    return h;
  }
  function reportTopbar() {
    const h = contentHeight();
    if (h && h !== lastH) {
      lastH = h;
      window.smb.shellTopbar(h).catch(() => {});
    }
  }
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(reportTopbar).observe(document.body);
  }

  // ---- toolbar wiring -----------------------------------------------------------
  $('#pn').onchange = () => guarded($('#pn'), async () => {
    const n = parseInt($('#pn').value, 10);
    if (!Number.isInteger(n) || n < 1) { toast('error', 'Panels: pick 1..5'); syncPanels(); return; }
    await window.smb.paneCount(n);
  });

  $('#apply').onclick = () => guarded($('#apply'), async () => {
    await window.smb.paneNavigateAll($('#url').value.trim());
    toast('info', 'URL applied');
  });

  $('#reloadall').onclick = () => guarded($('#reloadall'), () => window.smb.paneReloadAll());
  $('#fresh').onclick = () => guarded($('#fresh'), () => window.smb.paneFreshAll());

  // DK-2: both bands are collapsible; the view height follows the content.
  $('#autoToggle').onclick = () => {
    const row = $('#auto-row');
    const open = row.hidden;
    row.hidden = !open;
    $('#autoToggle').setAttribute('aria-expanded', String(open));
    reportTopbar();
  };
  $('#acctToggle').onclick = () => {
    state.acctOpen = !state.acctOpen;
    $('#acctToggle').setAttribute('aria-expanded', String(state.acctOpen));
    renderRows();
  };

  $('#sync').onchange = () => guarded(null, () => window.smb.settingsSet('syncScroll', $('#sync').checked));
  $('#betstyle').onchange = async () => {
    const v = $('#betstyle').value;
    await guarded(null, async () => {
      await window.smb.settingsSet('mirrorClicks', v !== 'off');
      await window.smb.settingsSet('mirrorStake', v === 'stake');
    });
  };

  const sendPrefs = () => guarded(null, async () => {
    const st = parseFloat($('#rstake').value || '0');
    if ($('#rebet').checked && (!Number.isFinite(st) || st <= 0)) {
      $('#rstake').setAttribute('aria-invalid', 'true');
      toast('error', 'Rebet stake must be > 0');
      return;
    }
    $('#rstake').removeAttribute('aria-invalid');
    await window.smb.prefsSet({
      autoAcceptOdds: $('#aaodds').checked,
      autoConfirm: $('#aconf').checked,
      rebet: $('#rebet').checked,
      rebetStake: st,
    });
  });
  $('#aaodds').onchange = sendPrefs;
  $('#aconf').onchange = sendPrefs;
  $('#rebet').onchange = sendPrefs;
  $('#rstake').onchange = sendPrefs;

  const autocashPane = () => (sporty(state.target) ? state.target : state.panes.find(sporty)) || 'P1';

  async function applyAutocash() {
    const tgt = $('#tpr').checked ? numOr('#tprv', 0, 'Cash-out floor') : 0;
    if (tgt === null) return;
    const at = numOr('#acat', 0, 'Auto cash-out at');
    if (at === null) return;
    await guarded(null, async () => {
      await window.smb.autocashSet({
        label: autocashPane(), enabled: $('#acon').checked,
        targetProfit: tgt, intervalSecs: 0, mode: $('#acmode').value, at,
      });
      toast('info', 'Auto cash-out → ' + autocashPane());
    });
  }
  /** UI-4: numeric validation before send, inline errors. Returns number or null. */
  function numOr(sel, def, label) {
    const raw = $(sel).value;
    if (raw === '') { $(sel).setAttribute('aria-invalid', 'true'); toast('error', label + ': enter a number'); return null; }
    const v = parseFloat(raw);
    if (!Number.isFinite(v) || v < 0) {
      $(sel).setAttribute('aria-invalid', 'true');
      toast('error', label + ': must be a number ≥ 0');
      return null;
    }
    $(sel).removeAttribute('aria-invalid');
    return v;
  }
  $('#tpr').onchange = applyAutocash;
  $('#tprv').onchange = applyAutocash;
  $('#acon').onchange = applyAutocash;
  $('#acat').onchange = applyAutocash;
  $('#acmode').onchange = applyAutocash;

  $('#cashall').onclick = () => guarded($('#cashall'), async () => {
    const r = await window.smb.cashOutAll();
    if (r && r.err) toast('error', r.msg ? `${r.msg} — ${r.err}` : r.err);
    else if (r) toast('success', r.msg || 'cashed out');
  });

  $('#betanoBtn').onclick = () => guarded($('#betanoBtn'), async () => {
    if (state.betano && state.betano.open) await window.smb.paneClose('B');
    else await window.smb.betanoOpen();
  });

  $('#armgoal').onchange = () => guarded($('#armgoal'), async () => {
    // BT-9: main shows the native confirm; on cancel the state restores via
    // the betano-arm event, so we do not assume success here.
    const want = $('#armgoal').checked;
    $('#armgoal').checked = !want; // main re-emits on success
    await window.smb.betanoArm(want);
  });

  $('#logsbtn').onclick = () => guarded($('#logsbtn'), () => window.smb.drawerOpen('logs'));
  $('#setbtn').onclick = () => guarded($('#setbtn'), () => window.smb.drawerOpen('set'));
  $('#url').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#apply').click(); });

  // F8 in the shell (LF-6): last-touched row, else target, else first pane.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'F8') return;
    e.preventDefault();
    const pick = sporty(state.lastRow) ? state.lastRow
      : (sporty(state.target) ? state.target : state.panes.find(sporty));
    if (pick) doFill(pick, null);
  });

  // ---- boot ------------------------------------------------------------------
  (async () => {
    try {
      const info = await window.smb.coreInfo();
      $('#core').textContent = 'v' + info.appVersion; // full stack versions: Settings -> Core (ST-9)
      $('#core').title = `core ${info.appVersion} · electron ${info.electron} · chrome ${info.chrome}`;
      const [mir, mst, ssync, accounts] = await Promise.all([
        window.smb.settingsGet('mirrorClicks'), window.smb.settingsGet('mirrorStake'),
        window.smb.settingsGet('syncScroll'), window.smb.settingsGet('accounts'),
      ]);
      // AU-12/PF-8: load saved toggles into the controls at boot.
      $('#sync').checked = ssync !== false;
      $('#betstyle').value = mir === false ? 'off' : (mst === false ? 'clicks' : 'stake');
      state.accounts = accounts || {};
      const st = await window.smb.state();
      state.panes = st.panes || []; state.groups = st.groups || {};
      state.count = st.count || 0; state.max = st.max || 5;
      state.betano = st.betano || null;
      if (st.target && st.target.pane) state.target = st.target.pane;
      syncPanels(); renderRows(); markTarget();
      // Load saved prefs + autocash values into controls (U3/AU-12).
      const [aa, ac, rb, rs, auto] = await Promise.all([
        window.smb.settingsGet('autoAcceptOdds'), window.smb.settingsGet('autoConfirm'),
        window.smb.settingsGet('rebet'), window.smb.settingsGet('rebetStake'),
        window.smb.autocashGet(),
      ]);
      $('#aaodds').checked = aa === true;
      $('#aconf').checked = ac === true;
      $('#rebet').checked = rb === true;
      if (typeof rs === 'number') $('#rstake').value = String(rs);
      const acting = autocashPane();
      const mine = auto && auto[acting];
      if (mine) {
        $('#acon').checked = false; // AU-11: workers start OFF at launch
        $('#tprv').value = String(mine.targetProfit || 0);
        $('#acat').value = String(mine.at || 0);
        $('#acmode').value = mine.mode || '%';
        if (mine.targetProfit > 0) $('#tpr').checked = false;
      }
      if (auto) {
        const anyEnabled = Object.values(auto).some((c) => c && c.enabled);
        if (anyEnabled) toast('info', 'Auto cash-out was switched off at restart');
      }
      reportTopbar();
    } catch (e) {
      // UI-9: startup failure panel.
      const panel = document.createElement('div');
      panel.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:var(--bg);z-index:100';
      const h = document.createElement('h2'); h.textContent = 'Startup problem';
      const p = document.createElement('p'); p.textContent = String(e && e.message ? e.message : e);
      const retry = document.createElement('button'); retry.className = 'btn'; retry.textContent = 'Retry';
      const logs = document.createElement('button'); logs.className = 'btn ghost'; logs.textContent = 'View logs';
      retry.onclick = () => location.reload();
      logs.onclick = () => window.smb.drawerOpen('logs').catch(() => {});
      panel.appendChild(h); panel.appendChild(p); panel.appendChild(retry); panel.appendChild(logs);
      document.body.appendChild(panel);
    }
  })();

  window.onerror = (msg) => { toast('error', String(msg)); };
  window.addEventListener('unhandledrejection', (e) => { toast('error', String(e.reason)); });
})();
