// drawer view: Settings / Bets / Logs tabs (ST-3, ST-9, LG-3, LG-7, DK-5,
// CO-3, AU-14 label). SEC-4: textContent/DOM only; refresh while open.
/* global window, document */
(() => {
  const $ = (s) => document.querySelector(s);
  let openTab = 'set';
  let opener = null;
  let logsTimer = null;

  async function guarded(fn) {
    try { return await fn(); } catch (e) {
      const d = document.createElement('div');
      d.className = 'err';
      d.setAttribute('role', 'alert');
      d.textContent = String(e && e.message ? e.message : e);
      $('#dset').prepend(d);
      setTimeout(() => d.remove(), 4000);
      return null;
    }
  }

  const money = (n) => '₦' + Number(n || 0).toLocaleString(undefined,
    { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // ---- tabs + focus management (DK-5) ---------------------------------------
  const tabs = { set: $('#dset'), bets: $('#dbets'), logs: $('#dlogs') };
  document.querySelectorAll('.tabs button').forEach((b) => {
    b.onclick = () => switchTab(b.dataset.tab);
  });
  function switchTab(name) {
    openTab = name;
    document.querySelectorAll('.tabs button').forEach((x) => {
      const on = x.dataset.tab === name;
      x.classList.toggle('on', on);
      x.setAttribute('aria-selected', String(on));
    });
    Object.entries(tabs).forEach(([k, el]) => { el.hidden = k !== name; });
    if (name === 'logs') startLogs();
    else stopLogs();
    if (name === 'bets') loadBets();
    $('#dtitle').textContent = name === 'set' ? 'Settings' : name === 'bets' ? 'Bets' : 'Logs';
    $('#dtitle').focus();
  }

  /** DK-5: focus moves in on open, returns to the opener on close, stays inside. */
  let openedAt = 0;
  window.__openDrawer = (target) => {
    opener = document.activeElement;
    window.__drawerOpen = true;
    openedAt = Date.now();
    const t = target === 'settings' ? 'set' : target;
    switchTab(t === 'bets' || t === 'logs' ? t : 'set');
  };
  // Main sends the open command (the drawer is its own view): menu, top bar.
  window.smb.onUiCommand((tab) => window.__openDrawer(tab));
  window.__closeDrawer = () => {
    if (!window.__drawerOpen) return;
    window.__drawerOpen = false;
    stopLogs();
    // Main hides the view and returns focus to the shell (DK-5).
    window.smb.drawerClose().catch(() => {});
  };
  // DK-5: click outside = focus leaves this view -> close.
  window.addEventListener('blur', () => {
    if (window.__drawerOpen && Date.now() - openedAt > 400) window.__closeDrawer();
  });
  window.__drawerIsOpen = () => !!window.__drawerOpen;

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    window.__closeDrawer();
  });
  // Trap Tab while open (DK-5): wrap inside the drawer.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !window.__drawerOpen) return;
    const f = [...document.querySelectorAll('button, input, select, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0]; const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  $('#dclose').onclick = () => window.__closeDrawer();

  // ---- settings ---------------------------------------------------------------
  async function loadSettings() {
    const core = await window.smb.coreInfo();
    $('#k-ver').textContent = core.appVersion;
    $('#k-stack').textContent = `${core.electron} / ${core.chrome} / ${core.node}`;
    $('#k-mode').textContent = core.mode || 'local';
    $('#k-data').textContent = core.dataDir || '';
    $('#k-log').textContent = core.logDir || '';
    const [max, mir, mstake, ssync, cab] = await Promise.all([
      window.smb.settingsGet('maxPanes'), window.smb.settingsGet('mirrorClicks'),
      window.smb.settingsGet('mirrorStake'), window.smb.settingsGet('syncScroll'),
      window.smb.settingsGet('cashAbleBets'),
    ]);
    $('#maxp').value = String(max || 5);
    $('#mir').checked = mir !== false;
    $('#mstake').checked = mstake !== false;
    $('#ssync').checked = ssync !== false;
    $('#cab').checked = cab !== false;
    for (const [id, key] of [['stakeSel', 'stakeSel'], ['confirmSel', 'confirmSel'],
      ['oddsSel', 'oddsSel'], ['slipSel', 'slipSel'], ['betanoScoreSel', 'betanoScoreSel'],
      ['placeSel', 'placeSel'], ['betanoURL', 'betanoURL']]) {
      const v = await window.smb.settingsGet(key);
      $('#' + id).value = typeof v === 'string' ? v : '';
    }
  }
  const setk = (key, cast) => (e) => guarded(async () => {
    const v = cast(e.target);
    await window.smb.settingsSet(key, v);
  });
  $('#maxp').onchange = setk('maxPanes', (t) => parseInt(t.value || '5', 10));
  $('#mir').onchange = setk('mirrorClicks', (t) => t.checked);
  $('#mstake').onchange = setk('mirrorStake', (t) => t.checked);
  $('#ssync').onchange = setk('syncScroll', (t) => t.checked);
  $('#cab').onchange = setk('cashAbleBets', (t) => t.checked);
  $('#notif').onchange = setk('notifications', (t) => t.checked);
  $('#stakeSel').onchange = setk('stakeSel', (t) => t.value);
  $('#confirmSel').onchange = setk('confirmSel', (t) => t.value);
  $('#oddsSel').onchange = setk('oddsSel', (t) => t.value);
  $('#slipSel').onchange = setk('slipSel', (t) => t.value);
  $('#betanoScoreSel').onchange = setk('betanoScoreSel', (t) => t.value);
  $('#placeSel').onchange = setk('placeSel', (t) => t.value);
  $('#betanoURL').onchange = setk('betanoURL', (t) => t.value);

  let resetArmed = false;
  $('#resetDefaults').onclick = () => guarded(async () => {
    const btn = $('#resetDefaults');
    if (!resetArmed) { // two-step confirm, no window.confirm (it steals focus)
      resetArmed = true;
      btn.textContent = 'Click again to confirm reset (sessions are kept)';
      setTimeout(() => { resetArmed = false; btn.textContent = 'Reset to defaults'; }, 5000);
      return;
    }
    resetArmed = false; btn.textContent = 'Reset to defaults';
    // ST-9: reset clears settings, keeps sessions.
    await window.smb.settingsSet('maxPanes', 5);
    for (const k of ['mirrorClicks', 'mirrorStake', 'syncScroll', 'cashAbleBets']) {
      await window.smb.settingsSet(k, true);
    }
    for (const k of ['autoAcceptOdds', 'autoConfirm', 'rebet']) {
      await window.smb.settingsSet(k, false);
    }
    await window.smb.settingsSet('rebetStake', 10);
    for (const k of ['stakeSel', 'confirmSel', 'oddsSel', 'slipSel', 'betanoScoreSel', 'placeSel', 'betanoURL']) {
      await window.smb.settingsSet(k, '');
    }
    await loadSettings();
  });

  // ---- bets tab (CO-3, TG-7) -----------------------------------------------------
  async function loadBets() {
    const st = await window.smb.state();
    const sel = $('#acpane');
    const cur = sel.value;
    sel.textContent = '';
    const sporty = (st.panes || []).filter((p) => (st.groups || {})[p] !== 'betano');
    for (const p of sporty) {
      const o = document.createElement('option');
      o.textContent = p; o.value = p;
      sel.appendChild(o);
    }
    if (!sporty.length) {
      const o = document.createElement('option'); o.textContent = 'P1'; o.value = 'P1';
      sel.appendChild(o);
    }
    if (cur && sporty.includes(cur)) sel.value = cur;
    await loadAutocashEditor();
    await refreshBetList();
  }

  async function loadAutocashEditor() {
    const label = $('#acpane').value;
    const st = await window.smb.autocashGet();
    const c = (st && st[label]) || {};
    $('#acen').checked = false; // AU-11: starts off after restart
    $('#actgt').value = String(c.targetProfit || 0);
    $('#acint').value = String(c.intervalSecs || 5);
    $('#acat2').value = String(c.at || 0);
    $('#acmode2').value = c.mode || '%';
  }
  $('#acpane').onchange = () => guarded(loadAutocashEditor);

  $('#acsave').onclick = () => guarded(async () => {
    const label = $('#acpane').value;
    const enabled = $('#acen').checked;
    const targetProfit = parseFloat($('#actgt').value || '0');
    const intervalSecs = parseInt($('#acint').value || '5', 10);
    const at = parseFloat($('#acat2').value || '0');
    if (!Number.isFinite(targetProfit) || targetProfit < 0) throw new Error('Cash-out floor must be ≥ 0');
    if (!Number.isFinite(at) || at < 0) throw new Error('Trigger must be ≥ 0');
    if (!Number.isInteger(intervalSecs) || intervalSecs < 2 || intervalSecs > 3600) {
      throw new Error('Interval must be 2..3600 seconds');
    }
    if (enabled && targetProfit <= 0 && at <= 0) throw new Error('Set a threshold'); // AU-8
    await window.smb.autocashSet({
      label, enabled, targetProfit, intervalSecs, mode: $('#acmode2').value, at,
    });
  });

  async function refreshBetList() {
    const label = $('#acpane').value; // TG-7: this pane's own session
    $('#betsfor').textContent = `(pane ${label.replace(/^P/, '#')})`;
    const box = $('#betlist');
    box.textContent = '';
    const muted = (t) => {
      const s = document.createElement('span');
      s.className = 'muted'; s.textContent = t;
      return s;
    };
    let r = null;
    try { r = await window.smb.cashBets(label); } catch (e) { box.appendChild(muted(String(e))); return; }
    if (r && r.disabled) { box.appendChild(muted('Cashable bets dashboard is off (Settings → Multiview).')); return; }
    if (r && r.err) {
      const d = document.createElement('span');
      d.className = 'err'; d.textContent = r.err;
      box.appendChild(d);
      box.appendChild(muted(' — set a target pane (◎) that is signed in to SportyBet.'));
      return;
    }
    const bets = (r && r.bets) || [];
    if (!bets.length) { box.appendChild(muted('No open bets.')); return; }
    for (const b of bets) {
      const row = document.createElement('div');
      row.className = 'betrow';
      const left = document.createElement('span');
      const name = document.createElement('span');
      name.textContent = `${b.home || ''} v ${b.away || ''}`;
      const small = document.createElement('small');
      small.textContent = `stake ${money(b.stake)}${b.isCashable ? '' : ' · not cashable'}`;
      left.appendChild(name); left.appendChild(small);
      const right = document.createElement('span');
      right.textContent = money(b.cashOutAmount);
      row.appendChild(left); row.appendChild(right);
      box.appendChild(row);
    }
  }

  // ---- logs tab (LG-3, LG-7) ------------------------------------------------------
  function startLogs() {
    refreshLogs();
    logsTimer = setInterval(refreshLogs, 1500); // U10: refresh while open
  }
  function stopLogs() {
    if (logsTimer) { clearInterval(logsTimer); logsTimer = null; }
  }
  async function refreshLogs() {
    try {
      const ls = await window.smb.logsTail(200);
      $('#logpre').textContent = (ls || []).join('\n') || '(empty)';
    } catch { /* drawer stays */ }
  }
  $('#copylogs').onclick = async () => {
    const text = $('#logpre').textContent;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      $('#logpre').select && $('#logpre').select();
    }
  };
  $('#openfolder').onclick = () => guarded(() => window.smb.logsOpenFolder());

  loadSettings().catch(() => { /* settings load failure is non-fatal here */ });
})();
