#!/usr/bin/env node
// Vault — servidor local sem dependências.
// Uso: node server.js [pasta-do-vault]   (padrão: ./vault)
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, fork } = require('child_process');
const { buildSemanticGraph } = require('./semantic');
const { createVectorStore } = require('./vectordb');

const GENERIC_SYSTEM_FOLDERS = new Set([
  path.resolve(os.homedir()),
  path.resolve(os.homedir(), 'Downloads'),
  path.resolve(os.homedir(), 'Desktop'),
  path.resolve(os.homedir(), 'Documents'),
  '/tmp',
  '/private/tmp',
]);

function isGenericSystemFolder(dir) {
  if (!dir) return false;
  return GENERIC_SYSTEM_FOLDERS.has(path.resolve(dir));
}

let VAULT = '';
let CONFIG_FILE = path.join(os.homedir(), '.vault-app-config.json');
let ON_VAULT_CHANGE = null;
let PICK_FOLDER = null;
const PUBLIC = path.join(__dirname, 'public');

const IGNORED_DIRS = new Set([
  'node_modules', 'dist', 'build', '.git', '.obsidian', '.trash',
  'venv', '.venv', '__pycache__', 'target', 'vendor', 'Pods', 'DerivedData',
]);
const IGNORED_DIR_EXTS = ['.app', '.framework', '.bundle', '.xcodeproj', '.xcworkspace', '.pkg', '.dmg'];

function isIgnoredDirName(name) {
  if (!name || name.startsWith('.') || IGNORED_DIRS.has(name)) return true;
  const lower = name.toLowerCase();
  return IGNORED_DIR_EXTS.some((ext) => lower.endsWith(ext));
}

// Monitoramento em tempo real (fs.watch recursivo + Server-Sent Events)
const sseClients = new Set();
let vaultWatcher = null;
let watchDebounce = null;
const pendingChanges = new Set();

function shouldIgnoreWatchPath(rel) {
  if (!rel) return false;
  const norm = String(rel).replace(/\\/g, '/');
  const parts = norm.split('/').filter(Boolean);
  for (const seg of parts) {
    if (seg.startsWith('.') || IGNORED_DIRS.has(seg)) return true;
  }
  const base = parts[parts.length - 1] || '';
  if (/(?:~|\.tmp|\.swp|\.swx|\.part)$/i.test(base)) return true;
  return false;
}

function broadcastVaultEvent(eventName, payload) {
  if (!sseClients.size) return;
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of [...sseClients]) {
    try {
      client.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

function stopVaultWatcher() {
  clearTimeout(watchDebounce);
  watchDebounce = null;
  pendingChanges.clear();
  if (vaultWatcher) {
    try { vaultWatcher.close(); } catch {}
    vaultWatcher = null;
  }
}

function startVaultWatcher() {
  stopVaultWatcher();
  if (!VAULT || !fs.existsSync(VAULT)) return;
  const genericRoot = isGenericSystemFolder(VAULT);
  try {
    vaultWatcher = fs.watch(VAULT, { recursive: !genericRoot }, (_eventType, filename) => {
      const rel = filename ? String(filename).replace(/\\/g, '/') : '';
      if (rel && shouldIgnoreWatchPath(rel)) return;
      if (genericRoot && rel && !rel.toLowerCase().endsWith('.md')) return;
      if (rel) pendingChanges.add(rel);
      clearTimeout(watchDebounce);
      watchDebounce = setTimeout(() => {
        invalidateWalkCache(VAULT);
        const paths = [...pendingChanges];
        pendingChanges.clear();
        broadcastVaultEvent('vault-change', { vault: VAULT, reason: 'fs', paths, ts: Date.now() });
        scheduleVectorSync({ delay: 450 });
      }, 200);
    });
    vaultWatcher.on('error', () => {
      // Evita queda do servidor caso a pasta seja movida temporariamente
    });
  } catch {
    // Fallback silencioso se o SO não suportar watch recursivo
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

function expandHome(p) {
  if (!p) return '';
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function shortenHome(p) {
  const home = os.homedir();
  return p === home ? '~' : p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p;
}

function readConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    const list = Array.isArray(raw.vaults) ? raw.vaults : [];
    const seen = new Set();
    const vaults = [];
    for (const item of list) {
      const p = typeof item === 'string' ? item : item?.path;
      if (!p) continue;
      const abs = path.resolve(expandHome(p));
      if (seen.has(abs)) continue;
      seen.add(abs);
      vaults.push({ path: abs, addedAt: item?.addedAt || Date.now() });
    }
    if (raw.vault) {
      const abs = path.resolve(expandHome(raw.vault));
      if (!seen.has(abs)) vaults.unshift({ path: abs, addedAt: Date.now() });
    }
    return { vault: raw.vault ? path.resolve(expandHome(raw.vault)) : '', vaults };
  } catch {
    return { vault: '', vaults: [] };
  }
}

function writeConfig(cfg) {
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
  } catch {
    // Ignora falha de escrita fora de permissões (ex.: testes read-only)
  }
}

function registerVault(absPath) {
  const cfg = readConfig();
  if (!cfg.vaults.some((v) => v.path === absPath)) {
    cfg.vaults.push({ path: absPath, addedAt: Date.now() });
  }
  cfg.vault = absPath;
  writeConfig(cfg);
  return cfg;
}

// Garante que o caminho fica dentro do vault (evita ../../etc).
function safe(rel) {
  const abs = path.resolve(VAULT, rel || '');
  if (abs !== VAULT && !abs.startsWith(VAULT + path.sep)) throw httpError(400, 'Caminho inválido');
  return abs;
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// Cache leve em memória para evitar varreduras síncronas repetidas de disco (Home, seletor de cofres, foco)
const walkCache = new Map(); // dir -> { ts, files, folders }
const noteMetaCache = new Map(); // absPath -> { mtimeMs, size, note }

function invalidateWalkCache(dir) {
  if (dir) walkCache.delete(path.resolve(dir));
  else walkCache.clear();
}

function walkRaw(dir, base = '', depth = 0, maxDepth = 8, limit = { count: 0, max: 2000 }) {
  const out = [];
  if (depth > maxDepth || limit.count >= limit.max) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (limit.count >= limit.max) break;
    if (entry.name.startsWith('.')) continue; // .trash, .obsidian, .git…
    if (entry.isDirectory()) {
      if (depth >= maxDepth || isIgnoredDirName(entry.name)) continue;
      const rel = base ? `${base}/${entry.name}` : entry.name;
      out.push(...walkRaw(path.join(dir, entry.name), rel, depth + 1, maxDepth, limit));
    } else if (entry.name.toLowerCase().endsWith('.md')) {
      limit.count++;
      out.push(base ? `${base}/${entry.name}` : entry.name);
    }
  }
  return out;
}

function walk(dir, { fresh = false } = {}) {
  const abs = path.resolve(dir);
  const hit = !fresh && walkCache.get(abs);
  if (hit && Date.now() - hit.ts < 3000) return hit.files;
  // Pastas genéricas do sistema (Downloads, Desktop, ~) só leem .md da raiz para nunca travar em subpastas pesadas
  const maxDepth = isGenericSystemFolder(abs) ? 0 : 8;
  const files = walkRaw(abs, '', 0, maxDepth);
  walkCache.set(abs, { ts: Date.now(), files, folders: hit?.folders || null });
  return files;
}

function walkFoldersRaw(dir, base = '', depth = 0, maxDepth = 8) {
  const out = [];
  if (depth >= maxDepth) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (!entry.isDirectory() || isIgnoredDirName(entry.name)) continue;
    const rel = base ? `${base}/${entry.name}` : entry.name;
    out.push(rel);
    out.push(...walkFoldersRaw(path.join(dir, entry.name), rel, depth + 1, maxDepth));
  }
  return out;
}

function walkFolders(dir, { fresh = false } = {}) {
  const abs = path.resolve(dir);
  const hit = !fresh && walkCache.get(abs);
  if (hit && hit.folders && Date.now() - hit.ts < 3000) return hit.folders;
  const maxDepth = isGenericSystemFolder(abs) ? 0 : 8;
  const folders = walkFoldersRaw(abs, '', 0, maxDepth);
  walkCache.set(abs, { ts: Date.now(), files: hit?.files || walkRaw(abs, '', 0, maxDepth), folders });
  return folders;
}

function resolveFileToVault(rawFilePath) {
  const absFile = path.resolve(expandHome(String(rawFilePath || '').trim()));
  if (!absFile || !fs.existsSync(absFile)) throw httpError(404, 'Arquivo não encontrado');
  const st = fs.statSync(absFile);
  if (st.isDirectory()) {
    switchVault(absFile);
    return { switched: true, vaultPath: VAULT, notePath: null };
  }
  if (!absFile.toLowerCase().endsWith('.md') && !absFile.toLowerCase().endsWith('.markdown')) {
    throw httpError(400, 'Apenas arquivos Markdown (.md) são suportados');
  }

  // 1. Já pertence ao cofre ativo?
  if (VAULT && absFile.startsWith(VAULT + path.sep)) {
    return { switched: false, vaultPath: VAULT, notePath: path.relative(VAULT, absFile).split(path.sep).join('/') };
  }

  // 2. Pertence a algum cofre já registrado? (prefere o caminho mais específico)
  const cfg = readConfig();
  const matching = cfg.vaults
    .filter((v) => absFile.startsWith(v.path + path.sep) && isDirectory(v.path))
    .sort((a, b) => b.path.length - a.path.length);
  if (matching.length) {
    switchVault(matching[0].path);
    return { switched: true, vaultPath: VAULT, notePath: path.relative(VAULT, absFile).split(path.sep).join('/') };
  }

  // 3. Detecta raiz de cofre (.obsidian / .git) até 3 níveis acima, senão usa pasta do arquivo
  let candidate = path.dirname(absFile);
  let probe = candidate;
  for (let depth = 0; depth < 3; depth++) {
    if (fs.existsSync(path.join(probe, '.obsidian'))) {
      candidate = probe;
      break;
    }
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  switchVault(candidate);
  return { switched: true, vaultPath: VAULT, notePath: path.relative(VAULT, absFile).split(path.sep).join('/') };
}

function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function listVaultsPayload() {
  const cfg = readConfig();
  const list = cfg.vaults.some((v) => v.path === VAULT)
    ? cfg.vaults
    : [{ path: VAULT, addedAt: Date.now() }, ...cfg.vaults];

  const vaults = list.map((v) => {
    const exists = isDirectory(v.path);
    const noteCount = exists ? walk(v.path).length : 0;
    return {
      name: path.basename(v.path) || v.path,
      path: v.path,
      displayPath: shortenHome(v.path),
      exists,
      noteCount,
      active: v.path === VAULT,
      addedAt: v.addedAt || 0,
    };
  });
  return { active: VAULT, vaults };
}

let semanticCache = { key: '', index: null };
let vectorSyncTimer = null;

// Proxy IPC para rodar SQLite + ONNX 384d em processo filho de baixa prioridade (0ms de bloqueio na UI do Electron)
function createVectorWorkerProxy({ onStatusChange } = {}) {
  let child = null;
  let fallbackStore = null;
  let reqId = 1;
  const pending = new Map();
  let lastStatus = {
    state: 'idle',
    engine: 'onnx-local',
    model: 'Xenova/multilingual-e5-small',
    dimensions: 384,
    documents: 0,
    chunks: 0,
    totalTokens: 0,
    dbSizeBytes: 0,
    dbPath: '',
    progress: { done: 0, total: 0 },
    lastIndexedAt: 0,
    error: null,
  };
  let docVectorsBundle = {
    vectors: new Map(),
    baseline: 0.80,
    ready: false,
    engine: 'onnx-local',
    model: 'Xenova/multilingual-e5-small',
    dimensions: 384,
  };

  function ensureWorker() {
    if (fallbackStore) return null;
    if (child && child.connected) return child;
    try {
      const workerPath = path.join(__dirname, 'vector-worker.js');
      child = fork(workerPath, [], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      });
      child.on('message', (msg) => {
        if (!msg) return;
        if (msg.type === 'status' && msg.status) {
          lastStatus = msg.status;
          if (typeof onStatusChange === 'function') onStatusChange(lastStatus);
          return;
        }
        if (msg.type === 'doc-vectors' && msg.bundle) {
          const map = new Map();
          for (const [docPath, arr] of msg.bundle.vectors || []) {
            map.set(docPath, new Float32Array(arr));
          }
          docVectorsBundle = { ...msg.bundle, vectors: map };
          semanticCache = { key: '', index: null };
          return;
        }
        if (msg.id && pending.has(msg.id)) {
          const { resolve, reject } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.ok) resolve(msg.result);
          else reject(new Error(msg.error || 'Worker vector error'));
        }
      });
      child.on('exit', () => {
        child = null;
        for (const [, p] of pending) p.reject(new Error('Vector worker exited'));
        pending.clear();
      });
      return child;
    } catch {
      fallbackStore = createVectorStore({ onStatusChange });
      return null;
    }
  }

  function callWorker(action, payload) {
    const w = ensureWorker();
    if (!w) {
      if (action === 'syncVault') return fallbackStore.syncVault(payload.vaultPath, payload.notes, payload.opts);
      if (action === 'searchChunks') return fallbackStore.searchChunks(payload.query, payload.opts);
      if (action === 'searchDocuments') return fallbackStore.searchDocuments(payload.query);
      if (action === 'buildRagContext') return fallbackStore.buildRagContext(payload.query, payload.opts);
      return Promise.resolve(fallbackStore.getStatus());
    }
    return new Promise((resolve, reject) => {
      const id = reqId++;
      pending.set(id, { resolve, reject });
      w.send({ id, action, payload });
    });
  }

  return {
    syncVault: (vaultPath, notes, opts = {}) => callWorker('syncVault', { vaultPath, notes, opts }),
    searchChunks: (query, opts = {}) => callWorker('searchChunks', { vaultPath: VAULT, query, opts }),
    searchDocuments: (query) => callWorker('searchDocuments', { vaultPath: VAULT, query }),
    buildRagContext: (query, opts = {}) => callWorker('buildRagContext', { vaultPath: VAULT, query, opts }),
    getStatus: () => (fallbackStore ? fallbackStore.getStatus() : { ...lastStatus, progress: { ...lastStatus.progress } }),
    getDocumentVectors: () => (fallbackStore ? fallbackStore.getDocumentVectors() : docVectorsBundle),
    close: () => {
      if (fallbackStore) { try { fallbackStore.close(); } catch {} return; }
      if (child) {
        try { child.kill(); } catch {}
        child = null;
      }
      pending.clear();
    },
  };
}

const vectorStore = createVectorWorkerProxy({
  onStatusChange: (st) => {
    // Quando a indexação vetorial termina, invalida cache do grafo para refletir os novos embeddings 384d
    if (st.state === 'ready') semanticCache = { key: '', index: null };
    broadcastVaultEvent('vector-status', st);
  },
});

function scheduleVectorSync({ force = false, delay = 350 } = {}) {
  clearTimeout(vectorSyncTimer);
  vectorSyncTimer = setTimeout(() => {
    if (!VAULT || !fs.existsSync(VAULT)) return;
    const notes = walk(VAULT).map(indexNote);
    vectorStore.syncVault(VAULT, notes, { force }).catch(() => {});
  }, delay);
}

function getSemanticIndex(force = false) {
  const files = walk(VAULT);
  const neuralBundle = vectorStore.getDocumentVectors();
  const vecSig = neuralBundle.ready ? `v:${neuralBundle.vectors.size}:${vectorStore.getStatus().lastIndexedAt}` : 'v:0';
  const sig = `${VAULT}\0${vecSig}\0` + files.map((rel) => {
    try {
      const st = fs.statSync(path.join(VAULT, rel));
      return `${rel}:${Math.round(st.mtimeMs)}:${st.size}`;
    } catch {
      return rel;
    }
  }).sort().join('|');

  if (!force && semanticCache.index && semanticCache.key === sig) {
    return semanticCache.index;
  }
  const notes = files.map(indexNote);
  const index = buildSemanticGraph(notes, path.basename(VAULT), VAULT, neuralBundle);
  semanticCache = { key: sig, index };
  return index;
}

function buildVaultGraph(force = false) {
  return getSemanticIndex(force).payload;
}

function listGlobalRecents(limit = 8) {
  const { vaults } = listVaultsPayload();
  const items = [];
  for (const v of vaults) {
    if (!v.exists) continue;
    const files = walk(v.path);
    for (const rel of files) {
      try {
        const st = fs.statSync(path.join(v.path, rel));
        items.push({
          title: path.basename(rel, '.md'),
          path: rel,
          vaultPath: v.path,
          vaultName: v.name,
          mtime: st.mtimeMs,
        });
      } catch {}
    }
  }
  items.sort((a, b) => b.mtime - a.mtime);
  return { recents: items.slice(0, limit) };
}

function switchVault(targetPath, { create = false } = {}) {
  const expanded = expandHome(String(targetPath || '').trim());
  if (!expanded) throw httpError(400, 'Informe o caminho da pasta do cofre');
  const abs = path.resolve(expanded);

  if (fs.existsSync(abs)) {
    if (!fs.statSync(abs).isDirectory()) throw httpError(400, 'O caminho informado não é uma pasta');
  } else if (create) {
    fs.mkdirSync(abs, { recursive: true });
  } else {
    throw httpError(404, 'Pasta não encontrada');
  }

  VAULT = abs;
  invalidateWalkCache(abs);
  registerVault(abs);
  startVaultWatcher();
  scheduleVectorSync({ delay: 180 });
  broadcastVaultEvent('vault-change', { vault: VAULT, reason: 'vault-switch', paths: [], ts: Date.now() });
  if (typeof ON_VAULT_CHANGE === 'function') ON_VAULT_CHANGE(VAULT);
  return listVaultsPayload();
}

function removeVault(targetPath) {
  const abs = path.resolve(expandHome(String(targetPath || '').trim()));
  const cfg = readConfig();
  const remaining = cfg.vaults.filter((v) => v.path !== abs);
  if (remaining.length === 0) {
    throw httpError(400, 'Mantenha pelo menos um cofre na lista');
  }
  cfg.vaults = remaining;
  if (VAULT === abs) {
    const next = remaining.find((v) => isDirectory(v.path)) || remaining[0];
    VAULT = next.path;
    cfg.vault = VAULT;
    startVaultWatcher();
    scheduleVectorSync({ delay: 80 });
    broadcastVaultEvent('vault-change', { vault: VAULT, reason: 'vault-switch', paths: [], ts: Date.now() });
    if (typeof ON_VAULT_CHANGE === 'function') ON_VAULT_CHANGE(VAULT);
  }
  writeConfig(cfg);
  return listVaultsPayload();
}

function splitFrontmatter(src) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  return m ? { frontmatter: m[0], body: src.slice(m[0].length) } : { frontmatter: '', body: src };
}

function indexNote(rel) {
  const abs = path.join(VAULT, rel);
  const stat = fs.statSync(abs);
  const cached = noteMetaCache.get(abs);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.note;
  }
  const raw = fs.readFileSync(abs, 'utf8');
  const { frontmatter, body } = splitFrontmatter(raw);
  const h1 = body.match(/^#\s+(.+)$/m);
  const title = path.basename(rel, '.md');
  const noCode = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '');
  const links = [...noCode.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)].map((m) => m[1].trim());
  const tags = [...new Set([...noCode.matchAll(/(?:^|\s)#([\p{L}][\p{L}\p{N}_/-]*)/gu)].map((m) => m[1]))];
  const note = {
    path: rel,
    title,
    heading: h1 ? h1[1].trim() : null,
    mtime: stat.mtimeMs,
    links: [...new Set(links)],
    tags,
    frontmatter,
    body,
  };
  noteMetaCache.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size, note });
  return note;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 5e6) reject(httpError(413, 'Muito grande'));
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(httpError(400, 'JSON inválido')); }
    });
  });
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function pickFolderNative() {
  if (typeof PICK_FOLDER === 'function') return PICK_FOLDER();
  if (process.platform !== 'darwin') {
    throw httpError(501, 'Seletor nativo disponível apenas no macOS');
  }
  return new Promise((resolve, reject) => {
    execFile(
      'osascript',
      ['-e', 'POSIX path of (choose folder with prompt "Importar pasta como cofre")'],
      (err, stdout, stderr) => {
        if (err) {
          if (err.code === 1 || /User canceled|-128/i.test(String(stderr || err.message))) {
            return resolve({ canceled: true, path: null });
          }
          return reject(httpError(500, 'Não foi possível abrir o seletor de pastas'));
        }
        const chosen = String(stdout || '').trim().replace(/\/+$/, '');
        resolve({ canceled: !chosen, path: chosen || null });
      }
    );
  });
}

async function api(req, res, url) {
  const rel = url.searchParams.get('path');

  if (url.pathname === '/api/vault' && req.method === 'GET') {
    const notes = walk(VAULT).map(indexNote);
    const folders = walkFolders(VAULT);
    return send(res, 200, {
      name: path.basename(VAULT),
      path: VAULT,
      displayPath: shortenHome(VAULT),
      folders,
      notes,
    });
  }

  if (url.pathname === '/api/open-file' && req.method === 'POST') {
    const { path: filePath } = await readJson(req);
    return send(res, 200, resolveFileToVault(filePath));
  }

  if (url.pathname === '/api/folder') {
    if (req.method === 'POST') {
      const { path: p } = await readJson(req);
      const clean = String(p || '').replace(/^\/+|\/+$/g, '').trim();
      if (!clean) throw httpError(400, 'Informe o nome da pasta');
      const abs = safe(clean);
      if (fs.existsSync(abs)) throw httpError(409, 'Já existe uma pasta com esse nome');
      fs.mkdirSync(abs, { recursive: true });
      invalidateWalkCache(VAULT);
      return send(res, 200, { ok: true, path: clean });
    }
    if (req.method === 'DELETE') {
      const clean = String(rel || '').replace(/^\/+|\/+$/g, '').trim();
      if (!clean) throw httpError(400, 'Pasta inválida');
      const abs = safe(clean);
      if (abs === VAULT || !fs.existsSync(abs)) throw httpError(404, 'Pasta não encontrada');
      const trashName = `${Date.now()}-${path.basename(abs)}`;
      const trash = path.join(VAULT, '.trash', trashName);
      fs.mkdirSync(path.dirname(trash), { recursive: true });
      fs.renameSync(abs, trash);
      invalidateWalkCache(VAULT);
      return send(res, 200, { ok: true, trashName, originalPath: clean });
    }
  }

  if (url.pathname === '/api/trash/restore' && req.method === 'POST') {
    const { trashName, originalPath } = await readJson(req);
    const safeTrashName = path.basename(String(trashName || ''));
    if (!safeTrashName || !originalPath) throw httpError(400, 'Dados inválidos para restaurar');
    const srcAbs = safe(path.join('.trash', safeTrashName));
    const dstAbs = safe(originalPath);
    if (!fs.existsSync(srcAbs)) throw httpError(404, 'Item não encontrado na lixeira');
    if (fs.existsSync(dstAbs)) throw httpError(409, 'Já existe um item com esse nome');
    fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
    fs.renameSync(srcAbs, dstAbs);
    invalidateWalkCache(VAULT);
    return send(res, 200, { ok: true, path: originalPath });
  }

  if (url.pathname === '/api/folder/rename' && req.method === 'POST') {
    const { from, to } = await readJson(req);
    const fClean = String(from || '').replace(/^\/+|\/+$/g, '').trim();
    const tClean = String(to || '').replace(/^\/+|\/+$/g, '').trim();
    if (!fClean || !tClean) throw httpError(400, 'Informe os nomes das pastas');
    const srcAbs = safe(fClean);
    const dstAbs = safe(tClean);
    if (srcAbs === VAULT || !fs.existsSync(srcAbs)) throw httpError(404, 'Pasta não encontrada');
    if (srcAbs !== dstAbs && fs.existsSync(dstAbs)) throw httpError(409, 'Já existe uma pasta com esse nome');
    fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
    fs.renameSync(srcAbs, dstAbs);
    return send(res, 200, { ok: true, path: tClean });
  }

  if (url.pathname === '/api/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ vault: VAULT, ts: Date.now() })}\n\n`);
    res.write(`event: vector-status\ndata: ${JSON.stringify(vectorStore.getStatus())}\n\n`);
    sseClients.add(res);
    req.on('close', () => { sseClients.delete(res); });
    return;
  }

  if (url.pathname === '/api/vector/status' && req.method === 'GET') {
    return send(res, 200, vectorStore.getStatus());
  }

  if (url.pathname === '/api/vector/reindex' && req.method === 'POST') {
    const notes = walk(VAULT).map(indexNote);
    const st = await vectorStore.syncVault(VAULT, notes, { force: true });
    semanticCache = { key: '', index: null };
    return send(res, 200, st);
  }

  if (url.pathname === '/api/vector/search' && req.method === 'GET') {
    const q = url.searchParams.get('q') || '';
    const topK = Math.min(20, Math.max(1, Number(url.searchParams.get('topK')) || 6));
    const maxTokens = Math.min(16000, Math.max(200, Number(url.searchParams.get('maxTokens')) || 2400));
    const result = await vectorStore.searchChunks(q, { topK, maxTokens });
    return send(res, 200, result);
  }

  if (url.pathname === '/api/vector/context' && req.method === 'POST') {
    const { query = '', topK = 5, maxTokens = 2200 } = await readJson(req);
    const result = await vectorStore.buildRagContext(query, {
      topK: Math.min(15, Math.max(1, Number(topK) || 5)),
      maxTokens: Math.min(12000, Math.max(300, Number(maxTokens) || 2200)),
    });
    return send(res, 200, result);
  }

  if (url.pathname === '/api/graph' && req.method === 'GET') {
    const force = url.searchParams.get('fresh') === '1';
    return send(res, 200, buildVaultGraph(force));
  }

  if (url.pathname === '/api/graph/search' && req.method === 'GET') {
    const q = url.searchParams.get('q') || '';
    const neuralHits = vectorStore.getStatus().chunks > 0
      ? await vectorStore.searchDocuments(q).catch(() => [])
      : [];
    const results = neuralHits.length ? neuralHits : getSemanticIndex().search(q);
    return send(res, 200, { query: q, engine: neuralHits.length ? vectorStore.getStatus().engine : 'tfidf-local', results });
  }

  if (url.pathname === '/api/recents' && req.method === 'GET') {
    const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 8));
    return send(res, 200, listGlobalRecents(limit));
  }

  if (url.pathname === '/api/vaults') {
    if (req.method === 'GET') {
      return send(res, 200, listVaultsPayload());
    }
    if (req.method === 'DELETE') {
      return send(res, 200, removeVault(rel));
    }
  }

  if (url.pathname === '/api/vaults/open' && req.method === 'POST') {
    const { path: p, create = false } = await readJson(req);
    return send(res, 200, switchVault(p, { create }));
  }

  if (url.pathname === '/api/vaults/pick' && req.method === 'POST') {
    const resPick = await pickFolderNative();
    if (!resPick || resPick.canceled || !resPick.path) {
      return send(res, 200, { canceled: true });
    }
    return send(res, 200, { canceled: false, ...switchVault(resPick.path) });
  }

  if (url.pathname === '/api/note/rename' && req.method === 'POST') {
    const { from, to } = await readJson(req);
    if (!from || !to || !to.toLowerCase().endsWith('.md')) throw httpError(400, 'Use um caminho .md válido');
    const srcAbs = safe(from);
    const dstAbs = safe(to);
    if (!fs.existsSync(srcAbs)) throw httpError(404, 'Nota não encontrada');
    if (srcAbs !== dstAbs && fs.existsSync(dstAbs)) throw httpError(409, 'Já existe uma nota com esse nome');
    fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
    fs.renameSync(srcAbs, dstAbs);
    invalidateWalkCache(VAULT);
    return send(res, 200, { ok: true, path: to });
  }

  if (url.pathname === '/api/note') {
    if (req.method === 'GET') {
      const abs = safe(rel);
      if (!fs.existsSync(abs)) throw httpError(404, 'Não encontrada');
      return send(res, 200, { path: rel, content: fs.readFileSync(abs, 'utf8') });
    }
    if (req.method === 'PUT' || req.method === 'POST') {
      const { path: p, content = '' } = await readJson(req);
      if (!p || !p.toLowerCase().endsWith('.md')) throw httpError(400, 'Use um caminho .md');
      const abs = safe(p);
      if (req.method === 'POST' && fs.existsSync(abs)) throw httpError(409, 'Já existe uma nota com esse nome');
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
      noteMetaCache.delete(abs);
      if (req.method === 'POST') invalidateWalkCache(VAULT);
      return send(res, 200, { ok: true, path: p });
    }
    if (req.method === 'DELETE') {
      const abs = safe(rel);
      if (!fs.existsSync(abs)) throw httpError(404, 'Não encontrada');
      // Nunca apaga de verdade: move para .trash
      const trashName = `${Date.now()}-${path.basename(abs)}`;
      const trash = path.join(VAULT, '.trash', trashName);
      fs.mkdirSync(path.dirname(trash), { recursive: true });
      fs.renameSync(abs, trash);
      noteMetaCache.delete(abs);
      invalidateWalkCache(VAULT);
      return send(res, 200, { ok: true, trashName, originalPath: rel });
    }
  }
  throw httpError(404, 'Rota não encontrada');
}

function serveFile(res, abs) {
  fs.readFile(abs, (err, buf) => {
    if (err) return send(res, 404, 'Não encontrado', 'text/plain; charset=utf-8');
    send(res, 200, buf, MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream');
  });
}

// Inicia o servidor. Retorna uma Promise com { server, port, vault, switchVault }.
function start(vaultDir, port = 0, options = {}) {
  if (options.configFile) CONFIG_FILE = options.configFile;
  if (options.onVaultChange) ON_VAULT_CHANGE = options.onVaultChange;
  if (options.pickFolder) PICK_FOLDER = options.pickFolder;
  VAULT = path.resolve(expandHome(vaultDir));
  fs.mkdirSync(VAULT, { recursive: true });
  registerVault(VAULT);
  startVaultWatcher();
  scheduleVectorSync({ delay: 120 });
  const heartbeat = setInterval(() => {
    for (const client of [...sseClients]) {
      try { client.write(': ping\n\n'); } catch { sseClients.delete(client); }
    }
  }, 25000);
  if (heartbeat.unref) heartbeat.unref();
  return new Promise((resolve) => {
    const server = createServer();
    server.on('close', () => {
      clearInterval(heartbeat);
      clearTimeout(vectorSyncTimer);
      stopVaultWatcher();
      vectorStore.close();
      for (const client of [...sseClients]) {
        try { client.end(); } catch {}
      }
      sseClients.clear();
    });
    server.listen(port, '127.0.0.1', () => resolve({
      server,
      port: server.address().port,
      get vault() { return VAULT; },
      switchVault,
      resolveFileToVault,
    }));
  });
}

function createServer() {
  return http
    .createServer(async (req, res) => {
      try {
        const url = new URL(req.url, `http://${req.headers.host}`);
        if (url.pathname.startsWith('/api/')) return await api(req, res, url);

        // Arquivos do próprio vault (imagens, pdfs anexados às notas)
        if (url.pathname.startsWith('/files/')) {
          return serveFile(res, safe(decodeURIComponent(url.pathname.slice(7))));
        }

        const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        const abs = path.resolve(PUBLIC, name);
        if (!abs.startsWith(PUBLIC + path.sep)) return send(res, 400, 'Inválido', 'text/plain');
        return serveFile(res, abs);
      } catch (e) {
        send(res, e.status || 500, { error: e.message });
      }
    });
}

module.exports = { start };

// Execução direta: node server.js [pasta]
if (require.main === module) {
  const initial = process.argv[2] || process.env.VAULT || readConfig().vault || path.join(__dirname, 'vault');
  start(initial, Number(process.env.PORT) || 4321).then(({ port, vault }) => {
    console.log(`\n  Vault aberto em  http://localhost:${port}`);
    console.log(`  Pasta de notas   ${vault}\n`);
  });
}
