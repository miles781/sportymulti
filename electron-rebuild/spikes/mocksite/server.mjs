// Phase 0 spike harness: a tiny local mock site used by spikes S-1..S-5 and
// later by integration tests (TRD 12.2). It serves:
//   /login      login form (tel phone + password + Log In button)
//   /betslip    stake input, odds toggle, confirm dialog, slip badge
//   /openbets   cashout buttons with a Vue-like stub, confirm + outcome buttons
//   /betano     controllable score element
//   /withdraw   input[maxlength] + Confirm button (negative tests B8/B9)
//   /api/ng/realSportsGame/openbets   open-bets JSON
// Run standalone: node spikes/mocksite/server.mjs
import http from 'node:http';

export const state = {
  bets: [],
  scoreText: '0 - 0',
  requests: [], // { url, headers } for spike assertions
};

export function resetState() {
  state.bets = [];
  state.scoreText = '0 - 0';
  state.requests = [];
}

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8">
<title>${title}</title></head><body>${body}</body></html>`;

const pages = {
  '/login': page('Login', `
    <input type="tel" name="phone" placeholder="Phone number">
    <input type="password" placeholder="Password">
    <button type="submit" id="loginBtn">Log In</button>`),
  '/betslip': page('Betslip', `
    <div data-op="betslip_bar"><span class="betslip-badge">3</span></div>
    <input maxlength="5" placeholder="Enter stake" id="stake">
    <label><input type="checkbox" id="odds" data-op="odds_accept_check" class="check">Accept odds</label>
    <button data-cms-key="ok" style="display:none">OK</button>
    <button class="confirm-btn" style="display:none">Confirm</button>`),
  '/openbets': page('Open bets', `
    <div id="bets"></div>
    <button data-op="openbet-live-stream-track-feature-intro-close-button">x</button>
    <script>
      // Vue-like stub: __vueParentComponent.ctx.handleClick on the button's
      // ancestors is how the real SportyBet page handles cashout clicks.
      window.renderBets = (bets) => {
        const host = document.getElementById('bets');
        host.textContent = '';
        for (const b of bets) {
          const btn = document.createElement('button');
          btn.setAttribute('data-op', 'openbet__cashout_btn');
          btn.dataset.betId = b.orderId;
          btn.textContent = 'Cash out ' + b.cashOutAmount;
          if (b.cashAble === false) btn.disabled = true;
          // Vue-like component chain
          const comp = { props: { bet: b }, ctx: { handleClick() {
            window.__clickedBet = b.orderId;
            const c = document.createElement('button');
            c.setAttribute('data-op', 'open_bets__cashout_confirm');
            c.textContent = 'Confirm';
            document.body.appendChild(c);
          } }, parent: null };
          btn.__vueParentComponent = comp;
          host.appendChild(btn);
        }
      };
      window.confirmCashout = (outcome) => {
        document.querySelector('[data-op="open_bets__cashout_confirm"]')?.remove();
        const el = document.createElement('button');
        el.className = outcome === 'error' ? 'try-again' : 'cashout-successful-button';
        if (outcome === 'error') el.setAttribute('data-cms-key', 'try_again');
        el.textContent = outcome;
        document.body.appendChild(el);
        el.addEventListener('click', () => el.remove());
      };
    </script>`),
  '/betano': page('Betano', `
    <div id="score">${state.scoreText}</div>
    <button id="placeBtn">Place bet</button>
    <script>window.setScore = (t) => { document.getElementById('score').textContent = t; };</script>`),
  '/withdraw': page('Withdraw', `
    <input maxlength="20" placeholder="Amount">
    <button class="confirm-btn">Confirm</button>`),
};

export function startMockSite(port = 0) {
  const srv = http.createServer((req, res) => {
    state.requests.push({ url: req.url, headers: { ...req.headers } });
    if (req.url.startsWith('/api/ng/realSportsGame/openbets')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ orderList: state.bets }], stake: null,
        cashOutAmount: null, orderType: 'single' }));
      return;
    }
    const body = pages[req.url.split('?')[0]] ?? page('Home', '<h1>mock home</h1>');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  });
  return new Promise((resolve) => srv.listen(port, '127.0.0.1', () =>
    resolve({ server: srv, port: srv.address().port })));
}

if (process.argv[1] && process.argv[1].endsWith('mocksite/server.mjs')) {
  const { port } = await startMockSite(0);
  console.log('mock site on', port);
}
