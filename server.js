#!/usr/bin/env node
// Vault — servidor local sem dependências.
// Uso: node server.js [pasta-do-vault]   (padrão: ./vault)
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

let VAULT = '';
let CONFIG_FILE = path.join(os.homedir(), '.vault-app-config.json');
let ON_VAULT_CHANGE = null;
let PICK_FOLDER = null;
const PUBLIC = path.join(__dirname, 'public');

const IGNORED_DIRS = new Set(['node_modules', 'dist', 'build', '.git', '.obsidian', '.trash']);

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
  try {
    vaultWatcher = fs.watch(VAULT, { recursive: true }, (_eventType, filename) => {
      const rel = filename ? String(filename).replace(/\\/g, '/') : '';
      if (rel && shouldIgnoreWatchPath(rel)) return;
      if (rel) pendingChanges.add(rel);
      clearTimeout(watchDebounce);
      watchDebounce = setTimeout(() => {
        const paths = [...pendingChanges];
        pendingChanges.clear();
        broadcastVaultEvent('vault-change', { vault: VAULT, reason: 'fs', paths, ts: Date.now() });
      }, 160);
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

function walk(dir, base = '') {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue; // .trash, .obsidian, .git…
    if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(path.join(dir, entry.name), rel));
    else if (entry.name.toLowerCase().endsWith('.md')) out.push(rel);
  }
  return out;
}

function walkFolders(dir, base = '') {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (!entry.isDirectory() || IGNORED_DIRS.has(entry.name)) continue;
    const rel = base ? `${base}/${entry.name}` : entry.name;
    out.push(rel);
    out.push(...walkFolders(path.join(dir, entry.name), rel));
  }
  return out;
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

const GRAPH_STOPWORDS = new Set([
  // Português
  'para', 'como', 'mais', 'muito', 'sobre', 'entre', 'quando', 'onde', 'porque', 'ainda', 'tambem', 'entao',
  'isso', 'essa', 'esse', 'este', 'esta', 'estes', 'estas', 'aqui', 'aqui', 'tudo', 'nada', 'cada', 'outro',
  'outra', 'outros', 'outras', 'pode', 'podem', 'fazer', 'feito', 'feita', 'sendo', 'foram', 'eram', 'pelo',
  'pela', 'pelos', 'pelas', 'numa', 'numas', 'neste', 'nesta', 'nesse', 'nessa', 'aquele', 'aquela', 'dele',
  'dela', 'deles', 'delas', 'voce', 'voces', 'nosso', 'nossa', 'seus', 'suas', 'apenas', 'mesmo', 'mesma',
  'depois', 'antes', 'agora', 'sempre', 'nunca', 'quase', 'dentro', 'fora', 'todo', 'toda', 'todos', 'todas',
  'nota', 'notas', 'vault', 'arquivo', 'arquivos', 'texto', 'pagina', 'item', 'itens',
  // Inglês
  'that', 'this', 'with', 'from', 'they', 'them', 'their', 'have', 'been', 'were', 'will', 'would', 'could',
  'should', 'about', 'into', 'over', 'after', 'before', 'between', 'under', 'also', 'just', 'only', 'more',
  'most', 'some', 'such', 'than', 'then', 'when', 'what', 'which', 'where', 'while', 'your', 'ours', 'each',
  'other', 'these', 'those', 'there', 'here', 'make', 'made', 'using', 'used', 'very', 'much', 'many',
]);

function tokenizeForGraph(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !/^\d+$/.test(w) && !GRAPH_STOPWORDS.has(w));
}

function buildVaultGraph() {
  const notes = walk(VAULT).map(indexNote);
  const byKey = new Map();
  for (const n of notes) {
    byKey.set(n.path.replace(/\.md$/i, '').toLowerCase(), n);
    if (!byKey.has(n.title.toLowerCase())) byKey.set(n.title.toLowerCase(), n);
  }

  const nodes = notes.map((n) => ({
    id: n.path,
    title: n.title,
    folder: n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : '',
    tags: n.tags,
    mtime: n.mtime,
    degree: 0,
  }));
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const edges = [];
  const seenWiki = new Set();

  // 1. Conexões explícitas via [[wikilinks]]
  for (const n of notes) {
    for (const link of n.links) {
      const target = byKey.get(link.toLowerCase().replace(/\.md$/i, ''));
      if (!target || target.path === n.path) continue;
      const key = n.path < target.path ? `${n.path}\0${target.path}` : `${target.path}\0${n.path}`;
      if (seenWiki.has(key)) continue;
      seenWiki.add(key);
      edges.push({ source: n.path, target: target.path, type: 'wikilink', weight: 1 });
      nodeMap.get(n.path).degree++;
      nodeMap.get(target.path).degree++;
    }
  }

  // 2. Conexões implícitas por #tags compartilhadas (opcional na UI)
  const byTag = new Map();
  for (const n of notes) {
    for (const t of n.tags) {
      if (!byTag.has(t)) byTag.set(t, []);
      byTag.get(t).push(n.path);
    }
  }
  const seenTagEdge = new Set();
  for (const [tag, group] of byTag) {
    if (group.length < 2 || group.length > 40) continue;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        const pairKey = a < b ? `${a}\0${b}` : `${b}\0${a}`;
        if (seenWiki.has(pairKey) || seenTagEdge.has(pairKey)) continue;
        seenTagEdge.add(pairKey);
        edges.push({ source: a, target: b, type: 'tag', tag, weight: 0.45 });
      }
    }
  }

  // 3. Camada semântica / descoberta automática estilo Obsidian (menções não linkadas + clusters de pasta + TF-IDF local)
  // Preparada para ser substituída/enriquecida por embeddings de banco vetorial.
  const seenSemantic = new Set();
  const addSemanticEdge = (a, b, weight, reason) => {
    if (a === b) return;
    const pairKey = a < b ? `${a}\0${b}` : `${b}\0${a}`;
    if (seenWiki.has(pairKey) || seenTagEdge.has(pairKey) || seenSemantic.has(pairKey)) return;
    seenSemantic.add(pairKey);
    edges.push({ source: a, target: b, type: 'semantic', reason, weight });
  };

  // 3a. Menções diretas ao título de outra nota no texto (sem [[ ]])
  const titleMatchers = notes
    .filter((n) => n.title.trim().length >= 4)
    .map((n) => ({
      path: n.path,
      needle: n.title.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
    }));
  const normBodies = new Map(
    notes.map((n) => [
      n.path,
      n.body.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
    ])
  );
  for (const n of notes) {
    const body = normBodies.get(n.path) || '';
    for (const tm of titleMatchers) {
      if (tm.path === n.path) continue;
      if (body.includes(tm.needle)) {
        addSemanticEdge(n.path, tm.path, 0.85, 'mention');
      }
    }
  }

  // 3b. Agrupamento estrelado por pasta (evita emaranhado, formando constelações limpas por tema)
  const byFolder = new Map();
  for (const nd of nodes) {
    if (!nd.folder) continue;
    if (!byFolder.has(nd.folder)) byFolder.set(nd.folder, []);
    byFolder.get(nd.folder).push(nd);
  }
  for (const group of byFolder.values()) {
    if (group.length < 2) continue;
    const hub = group.find((x) => /^(index|readme|inicio|home|visao|estado)/i.test(x.title))
      || [...group].sort((a, b) => (b.degree - a.degree) || (b.mtime - a.mtime))[0];
    for (const member of group) {
      if (member.id !== hub.id) addSemanticEdge(hub.id, member.id, 0.55, 'folder');
    }
  }

  // 3c. Similaridade lexical TF-IDF local (até 2 vizinhos mais próximos por nota)
  if (notes.length >= 2 && notes.length <= 250) {
    const df = new Map();
    const docFreqs = notes.map((n) => {
      const counts = new Map();
      const titleTokens = tokenizeForGraph(n.title);
      const bodyTokens = tokenizeForGraph(n.body);
      for (const w of titleTokens) counts.set(w, (counts.get(w) || 0) + 2.5);
      for (const w of bodyTokens) counts.set(w, (counts.get(w) || 0) + 1);
      for (const w of counts.keys()) df.set(w, (df.get(w) || 0) + 1);
      return { path: n.path, counts };
    });

    const N = notes.length;
    const vectors = docFreqs.map(({ path: p, counts }) => {
      const vec = new Map();
      let normSq = 0;
      for (const [w, tf] of counts) {
        const d = df.get(w) || 1;
        if (d < 2) continue; // palavra única não conecta duas notas
        const idf = Math.log(1 + N / d);
        const val = tf * idf;
        vec.set(w, val);
        normSq += val * val;
      }
      return { path: p, vec, norm: Math.sqrt(normSq) };
    });

    const bestNeighbors = new Map(notes.map((n) => [n.path, []]));
    for (let i = 0; i < vectors.length; i++) {
      const a = vectors[i];
      if (!a.norm) continue;
      for (let j = i + 1; j < vectors.length; j++) {
        const b = vectors[j];
        if (!b.norm) continue;
        let dot = 0;
        const [small, big] = a.vec.size <= b.vec.size ? [a.vec, b.vec] : [b.vec, a.vec];
        for (const [w, va] of small) {
          const vb = big.get(w);
          if (vb) dot += va * vb;
        }
        const sim = dot / (a.norm * b.norm);
        if (sim >= 0.14) {
          bestNeighbors.get(a.path).push({ to: b.path, sim });
          bestNeighbors.get(b.path).push({ to: a.path, sim });
        }
      }
    }
    for (const [src, list] of bestNeighbors) {
      list.sort((x, y) => y.sim - x.sim);
      for (const hit of list.slice(0, 2)) {
        addSemanticEdge(src, hit.to, Math.min(0.9, Math.max(0.35, hit.sim)), 'tfidf');
      }
    }
  }

  const hasSemantic = edges.some((e) => e.type === 'semantic');

  return {
    vault: path.basename(VAULT),
    vaultPath: VAULT,
    nodes,
    edges,
    layers: { wikilink: true, tag: true, semantic: hasSemantic },
  };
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
  registerVault(abs);
  startVaultWatcher();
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
  const raw = fs.readFileSync(abs, 'utf8');
  const stat = fs.statSync(abs);
  const { frontmatter, body } = splitFrontmatter(raw);
  const h1 = body.match(/^#\s+(.+)$/m);
  const title = path.basename(rel, '.md');
  const noCode = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '');
  const links = [...noCode.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)].map((m) => m[1].trim());
  const tags = [...new Set([...noCode.matchAll(/(?:^|\s)#([\p{L}][\p{L}\p{N}_/-]*)/gu)].map((m) => m[1]))];
  return {
    path: rel,
    title,
    heading: h1 ? h1[1].trim() : null,
    mtime: stat.mtimeMs,
    links: [...new Set(links)],
    tags,
    frontmatter,
    body,
  };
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
    sseClients.add(res);
    req.on('close', () => { sseClients.delete(res); });
    return;
  }

  if (url.pathname === '/api/graph' && req.method === 'GET') {
    return send(res, 200, buildVaultGraph());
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
      stopVaultWatcher();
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
