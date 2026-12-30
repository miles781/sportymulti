// status-bottom view: cash status (UI-11, UI-12), armed banner (AU-15, UI-7),
// latency pill (LT-3..LT-5). SEC-4: textContent only.
/* global window, document */
(() => {
  const $ = (s) => document.querySelector(s);
  let armed = { autocash: [], goal: false };

  window.smb.onCashStatus((st) => {
    const el = $('#cashline');
    el.classList.toggle('error', !!(st && st.error));
    el.textContent = '';
    if (!st || (!st.line && !st.error)) return;
    const b = document.createElement('b');
    b.textContent = st.error ? st.error : st.line;
    el.appendChild(b);
    if (st.sub) {
      const s = document.createElement('span');
      s.id = 'cashsub'; s.textContent = st.sub;
      el.appendChild(s);
    }
  });

  window.smb.onArmed((a) => {
    armed = a || { autocash: [], goal: false };
    const banner = $('#banner');
    const txt = $('#banner-text');
    const parts = [];
    if (armed.goal) parts.push('Goal trigger');
    for (const c of armed.autocash) {
      parts.push(`${c.label}: ${c.mode} @ ${c.at}${c.targetProfit > 0 ? ` (floor ₦${c.targetProfit})` : ''}`);
    }
    if (parts.length) {
      txt.textContent = 'ARMED — ' + parts.join(' · ');
      banner.classList.add('show');
    } else {
      banner.classList.remove('show');
    }
  });

  $('#disarm').onclick = async () => {
    try { await window.smb.disarmAll(); } catch { /* toast via main */ }
  };

  // LT-3: corner pill; LT-5: lives in this bottom view so panes never cover it.
  window.smb.onLatency((p) => {
    const el = $('#lat');
    if (!p || typeof p.p50 !== 'number') return;
    el.hidden = false;
    el.style.display = 'inline-block';
    el.textContent = `${Math.round(p.p50)} ms · p50`;
  });
  $('#lat').onclick = () => $('#lat').classList.toggle('faded'); // LT-3: fade on click
})();
