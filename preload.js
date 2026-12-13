const { contextBridge, ipcRenderer, webUtils } = require('electron');

let windowShown = false;
const windowShownWaiters = [];
ipcRenderer.on('vault:window-shown', () => {
  windowShown = true;
  while (windowShownWaiters.length) windowShownWaiters.shift()();
});

contextBridge.exposeInMainWorld('vaultApp', {
  isElectron: true,
  platform: process.platform,
  pickFolder: (opts = {}) => ipcRenderer.invoke('vault:pick-folder', opts),
  revealInFinder: (targetPath) => ipcRenderer.invoke('vault:reveal', targetPath),
  detachTab: (payload) => ipcRenderer.invoke('vault:detach-tab', payload),
  openNewWindow: (payload) => ipcRenderer.invoke('vault:new-window', payload),
  openExternalFile: (filePath) => ipcRenderer.invoke('vault:open-file', filePath),
  closeCurrentWindow: () => ipcRenderer.invoke('vault:close-window'),
  whenWindowShown: () => (windowShown ? Promise.resolve() : new Promise((r) => windowShownWaiters.push(r))),
  getPathForFile: (file) => {
    try { return webUtils?.getPathForFile?.(file) || file?.path || ''; } catch { return ''; }
  },
  onAction: (handler) => {
    const listener = (_event, action, payload) => handler(action, payload);
    ipcRenderer.on('vault:action', listener);
    return () => ipcRenderer.removeListener('vault:action', listener);
  },
});
