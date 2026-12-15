// Vault — casca Electron multi-janela com pool pré-aquecido para abertura instantânea de guias.
const { app, BrowserWindow, Menu, dialog, shell, ipcMain, screen } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { start } = require('./server');

// Em Macs de 8 GB RAM, evita manter uma segunda janela oculta pré-aquecida em memória
const LOW_RAM_MACHINE = os.totalmem() <= 10 * 1024 * 1024 * 1024;

// Permite o mini som de abertura tocar imediatamente via Web Audio API no macOS.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const configFile = () => path.join(app.getPath('userData'), 'config.json');
const readConfig = () => { try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch { return {}; } };

const windows = new Set(); // Apenas janelas visíveis ao usuário
const pendingFiles = [];
let current = null; // { server, port, vault, switchVault, resolveFileToVault }
let winSeq = 1;
let warmWin = null;
let warmReady = false;
let isQuitting = false;

function defaultVault() {
  const dir = path.join(app.getPath('documents'), 'Vault');
  const starter = path.join(__dirname, 'vault');
  if (!fs.existsSync(dir)) {
    if (fs.existsSync(starter)) fs.cpSync(starter, dir, { recursive: true });
    else fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getTargetWindow() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && windows.has(focused)) return focused;
  return [...windows][0] || null;
}

function sendAction(action, payload, targetWin = getTargetWindow()) {
  if (targetWin && !targetWin.isDestroyed()) {
    targetWin.webContents.send('vault:action', action, payload);
  }
}

function broadcastAction(action, payload) {
  for (const w of windows) {
    if (!w.isDestroyed()) w.webContents.send('vault:action', action, payload);
  }
  if (warmWin && !warmWin.isDestroyed() && warmReady) {
    warmWin.webContents.send('vault:action', action, payload);
  }
}

async function pickFolder(opts = {}, senderWin = getTargetWindow()) {
  const r = await dialog.showOpenDialog(senderWin || undefined, {
    title: opts.title || 'Importar pasta como cofre',
    buttonLabel: opts.buttonLabel || 'Abrir como cofre',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return { canceled: true, path: null };
  return { canceled: false, path: r.filePaths[0] };
}

async function ensureServer() {
  if (current) return current;
  const cfg = readConfig();
  const dir = cfg.vault && fs.existsSync(cfg.vault) ? cfg.vault : defaultVault();
  current = await start(dir, 0, {
    configFile: configFile(),
    pickFolder,
    onVaultChange: () => {
      if (warmWin && !warmWin.isDestroyed() && warmReady) {
        warmWin.webContents.send('vault:action', 'sync-warm-vault');
      }
    },
  });
  return current;
}

function computeWindowBounds(opts = {}) {
  const width = opts.width || 1120;
  const height = opts.height || 760;
  if (typeof opts.screenX === 'number' && typeof opts.screenY === 'number') {
    const display = screen.getDisplayNearestPoint({ x: Math.round(opts.screenX), y: Math.round(opts.screenY) });
    const wa = display.workArea;
    const x = Math.min(Math.max(wa.x, Math.round(opts.screenX - Math.min(width / 2, 260))), wa.x + wa.width - Math.min(width, wa.width));
    const y = Math.min(Math.max(wa.y, Math.round(opts.screenY - 24)), wa.y + wa.height - Math.min(height, wa.height));
    return { x, y, width, height };
  }
  const ref = getTargetWindow();
  if (ref) {
    const b = ref.getBounds();
    return { x: b.x + 28, y: b.y + 28, width, height };
  }
  return { width, height };
}

function makeBrowserWindow(boundsOpts) {
  const w = new BrowserWindow({
    ...boundsOpts,
    minWidth: 680,
    minHeight: 460,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 15 },
    backgroundColor: '#111111',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  w.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  return w;
}

async function prepareWarmWindow() {
  if (LOW_RAM_MACHINE || isQuitting || (warmWin && !warmWin.isDestroyed())) return;
  await ensureServer();
  const winId = `warm-${Date.now().toString(36)}-${winSeq++}`;
  const w = makeBrowserWindow({ width: 1080, height: 740 });
  warmWin = w;
  warmReady = false;
  w.webContents.once('did-finish-load', () => {
    if (warmWin === w) warmReady = true;
  });
  w.on('closed', () => {
    if (warmWin === w) {
      warmWin = null;
      warmReady = false;
    }
    windows.delete(w);
  });
  w.loadURL(`http://127.0.0.1:${current.port}/?winId=${winId}&detached=1&standby=1`);
}

async function createWindow(opts = {}) {
  await ensureServer();
  const isPrimary = windows.size === 0 && !opts.detached;
  const boundsOpts = computeWindowBounds(opts);

  // Caminho instantâneo: reaproveita a janela pré-aquecida em RAM (~30ms)
  if (opts.detached && warmWin && !warmWin.isDestroyed() && warmReady) {
    const w = warmWin;
    warmWin = null;
    warmReady = false;
    windows.add(w);
    if (typeof boundsOpts.x === 'number' && typeof boundsOpts.y === 'number') {
      w.setBounds(boundsOpts, false);
    }
    w.webContents.send('vault:action', 'hydrate-detached', { notePath: opts.notePath || null });
    w.show();
    w.focus();
    setTimeout(() => prepareWarmWindow().catch(() => {}), 350);
    return w;
  }

  const winId = isPrimary ? 'main' : `w${Date.now().toString(36)}-${winSeq++}`;
  const w = makeBrowserWindow(boundsOpts);
  windows.add(w);
  w.once('ready-to-show', () => {
    w.show();
    if (isPrimary) {
      w.webContents.send('vault:window-shown');
      setTimeout(() => prepareWarmWindow().catch(() => {}), 2500);
    }
  });

  const params = new URLSearchParams({ winId });
  if (isPrimary) params.set('cold', '1');
  if (opts.notePath) params.set('note', opts.notePath);
  if (opts.detached) params.set('detached', '1');
  w.loadURL(`http://127.0.0.1:${current.port}/?${params.toString()}`);
  w.on('closed', () => { windows.delete(w); });
  return w;
}

async function openExternalMarkdown(filePath) {
  if (!filePath) return;
  try {
    await ensureServer();
    const res = current.resolveFileToVault(filePath);
    if (windows.size === 0) {
      await createWindow({ notePath: res.notePath || undefined });
      return;
    }
    const target = getTargetWindow();
    if (target) {
      if (target.isMinimized()) target.restore();
      target.show();
      target.focus();
    }
    if (res.switched) {
      broadcastAction('vault-reloaded', { notePath: res.notePath });
    } else if (res.notePath) {
      sendAction('open-note', { path: res.notePath }, target);
    }
  } catch (err) {
    console.error('Erro ao abrir arquivo:', err);
  }
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    {
      label: 'Arquivo',
      submenu: [
        { label: 'Nova nota', accelerator: 'CmdOrCtrl+N', click: () => sendAction('new-note') },
        { label: 'Nova guia', accelerator: 'CmdOrCtrl+T', click: () => sendAction('new-tab') },
        { label: 'Nova janela', accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow({ detached: true }) },
        { label: 'Fechar guia', accelerator: 'CmdOrCtrl+W', click: () => sendAction('close-tab') },
        { type: 'separator' },
        { label: 'Gerenciar cofres…', accelerator: 'CmdOrCtrl+Shift+O', click: () => sendAction('open-vaults') },
        {
          label: 'Importar pasta como cofre…',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const target = getTargetWindow();
            const res = await pickFolder({}, target);
            if (!res.canceled && res.path) sendAction('switch-vault', { path: res.path }, target);
          },
        },
        { label: 'Mostrar cofre no Finder', click: () => current && shell.openPath(current.vault) },
        { type: 'separator' },
        { label: 'Fechar janela', accelerator: 'CmdOrCtrl+Shift+W', role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Visualizar',
      submenu: [
        { label: 'Início', accelerator: 'CmdOrCtrl+0', click: () => sendAction('open-home') },
        { label: 'Mapa de grafo', accelerator: 'CmdOrCtrl+G', click: () => sendAction('open-graph') },
        { type: 'separator' },
        { label: 'Modo leitura ultra-wide', accelerator: 'CmdOrCtrl+Shift+L', click: () => sendAction('toggle-wide') },
        { label: 'Cores nas tags', click: () => sendAction('toggle-tag-colors') },
        { label: 'Som na abertura', click: () => sendAction('toggle-intro-sound') },
        { label: 'Rever animação de abertura', click: () => sendAction('replay-intro') },
        { label: 'Fixar / desafixar barra lateral', accelerator: 'CmdOrCtrl+\\', click: () => sendAction('toggle-sidebar') },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ]));
}

ipcMain.handle('vault:pick-folder', (e, opts) => pickFolder(opts, BrowserWindow.fromWebContents(e.sender)));
ipcMain.handle('vault:reveal', (_e, targetPath) => shell.openPath(targetPath || current?.vault || ''));
ipcMain.handle('vault:open-file', (_e, filePath) => openExternalMarkdown(filePath));
ipcMain.handle('vault:close-window', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w && !w.isDestroyed()) w.close();
});

ipcMain.handle('vault:new-window', async (_e, payload = {}) => {
  await createWindow({
    detached: true,
    notePath: payload.notePath || undefined,
    screenX: payload.screenX,
    screenY: payload.screenY,
  });
  return { ok: true };
});

ipcMain.handle('vault:detach-tab', async (e, payload = {}) => {
  const sourceWin = BrowserWindow.fromWebContents(e.sender);
  const { notePath = null, screenX, screenY } = payload;

  // Se soltou sobre outra janela visível do Vault, acopla a guia nela na hora
  if (typeof screenX === 'number' && typeof screenY === 'number') {
    for (const candidate of windows) {
      if (candidate === sourceWin || candidate.isDestroyed()) continue;
      const b = candidate.getBounds();
      if (screenX >= b.x && screenX <= b.x + b.width && screenY >= b.y && screenY <= b.y + b.height) {
        if (candidate.isMinimized()) candidate.restore();
        candidate.show();
        candidate.focus();
        sendAction(notePath ? 'open-note' : 'new-tab', notePath ? { path: notePath } : undefined, candidate);
        return { merged: true };
      }
    }
  }

  await createWindow({
    detached: true,
    notePath: notePath || undefined,
    screenX,
    screenY,
  });
  return { detached: true };
});

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (app.isReady()) openExternalMarkdown(filePath);
  else pendingFiles.push(filePath);
});

for (const arg of process.argv.slice(1)) {
  if (!arg.startsWith('-') && /\.(md|markdown)$/i.test(arg) && fs.existsSync(arg)) {
    pendingFiles.push(path.resolve(arg));
  }
}

app.on('before-quit', () => {
  isQuitting = true;
  if (warmWin && !warmWin.isDestroyed()) {
    warmWin.destroy();
    warmWin = null;
  }
});

app.setName('Vault');
app.whenReady().then(async () => {
  buildMenu();
  if (pendingFiles.length) {
    const first = pendingFiles.shift();
    await openExternalMarkdown(first);
    while (pendingFiles.length) await openExternalMarkdown(pendingFiles.shift());
  } else {
    await createWindow();
  }
  app.on('activate', () => {
    if (windows.size === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
