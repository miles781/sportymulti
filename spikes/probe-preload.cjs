// Preload side of the probe: report the contextBridge API surface.
const { contextBridge, ipcRenderer } = require('electron');
const keys = Object.keys(contextBridge);
console.log('PROBE contextBridge keys: ' + keys.join(','));
console.log('PROBE executeInMainWorld: ' + typeof contextBridge.executeInMainWorld);
ipcRenderer.send('probe-done', { keys, hasExec: typeof contextBridge.executeInMainWorld });
