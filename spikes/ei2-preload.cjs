const { contextBridge, ipcRenderer } = require('electron');
const cases = {
  arrow: () => 1,
  methodObj: { press() { return 2; } },
  whileLoop: function () { let x = 0; while (x < 1) { x++; } return 3; },
  ternary: function () { return true ? 'a' : 'b'; },
  chainedAnd: function () { const c = null; const ctx = c && c.ctx; return ctx ? 4 : 0; },
};
setTimeout(() => {
  const out = {};
  for (const [name, fn] of Object.entries(cases)) {
    const target = name === 'methodObj' ? cases.methodObj.press : fn;
    try { out[name] = String(contextBridge.executeInMainWorld({ func: target })); }
    catch (e) { out[name] = 'ERR:' + e.message.slice(0, 60); }
  }
  ipcRenderer.send('ei-reply', { ok: true, r: out });
}, 800);
