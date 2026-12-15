#!/usr/bin/env node
// Vault VectorDB MCP Server (stdio JSON-RPC 2.0) — 100% local e offline.
// Permite que qualquer IA (Antigravity, Claude Desktop, Claude Code, Cursor) busque
// apenas os trechos relevantes no banco vetorial SQLite + ONNX 384d, economizando 90-99% de tokens.

// Protege stdout exclusivamente para frames JSON-RPC do MCP (qualquer log vai para stderr)
const rawStdoutWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk, encoding, cb) => process.stderr.write(chunk, encoding, cb);
const writeStderr = (...args) => {
  try {
    process.stderr.write(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ') + '\n');
  } catch {}
};
console.log = writeStderr;
console.info = writeStderr;
console.warn = writeStderr;

const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');

// Mantém prioridade de CPU gentil para nunca competir com apps em primeiro plano
try { os.setPriority(process.pid, 10); } catch {}

function calibrateNeuralCosine(rawCos, baseline = 0.80) {
  const floor = Math.min(0.84, Math.max(0.72, baseline));
  const ceil = Math.max(floor + 0.11, 0.945);
  return Math.max(0, Math.min(1, (rawCos - floor) / (ceil - floor)));
}

const GENERIC_SYSTEM_FOLDERS = new Set([
  path.resolve(os.homedir()),
  path.resolve(os.homedir(), 'Downloads'),
  path.resolve(os.homedir(), 'Desktop'),
  path.resolve(os.homedir(), 'Documents'),
  '/tmp',
  '/private/tmp',
]);

function isGenericSystemFolder(dir) {
  return Boolean(dir) && GENERIC_SYSTEM_FOLDERS.has(path.resolve(dir));
}

const IGNORED_DIRS = new Set([
  'node_modules', 'dist', 'build', '.git', '.obsidian', '.trash',
  'venv', '.venv', '__pycache__', 'target', 'vendor', 'Pods', 'DerivedData',
]);
const IGNORED_DIR_EXTS = ['.app', '.framework', '.bundle', '.xcodeproj', '.xcworkspace', '.pkg', '.dmg'];

function expandHome(p) {
  if (!p) return '';
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function isDirectory(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

function walkMarkdown(dir, base = '', depth = 0, limit = { count: 0, max: 1500 }, maxDepth = null) {
  const out = [];
  const capDepth = maxDepth === null ? (isGenericSystemFolder(dir) ? 0 : 8) : maxDepth;
  if (depth > capDepth || limit.count >= limit.max) return out;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (limit.count >= limit.max) break;
    if (entry.name.startsWith('.')) continue;
    if (entry.isDirectory()) {
      const lower = entry.name.toLowerCase();
      if (depth >= capDepth || IGNORED_DIRS.has(entry.name) || IGNORED_DIR_EXTS.some((ext) => lower.endsWith(ext))) continue;
      const rel = base ? `${base}/${entry.name}` : entry.name;
      out.push(...walkMarkdown(path.join(dir, entry.name), rel, depth + 1, limit, capDepth));
    } else if (entry.name.toLowerCase().endsWith('.md')) {
      limit.count++;
      out.push(base ? `${base}/${entry.name}` : entry.name);
    }
  }
  return out;
}

function splitFrontmatter(src) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  return m ? { frontmatter: m[0], body: src.slice(m[0].length) } : { frontmatter: '', body: src };
}

function readNotesFromVault(vaultDir) {
  return walkMarkdown(vaultDir).map((rel) => {
    const abs = path.join(vaultDir, rel);
    const raw = fs.readFileSync(abs, 'utf8');
    const stat = fs.statSync(abs);
    const { frontmatter, body } = splitFrontmatter(raw);
    return {
      path: rel,
      title: path.basename(rel, '.md'),
      mtime: stat.mtimeMs,
      frontmatter,
      body,
    };
  });
}

// Descobre cofres registrados no Vault.app (macOS Application Support) + config CLI (~/.vault-app-config.json)
function loadRegisteredVaults() {
  const candidates = [
    process.env.VAULT_CONFIG_FILE,
    path.join(os.homedir(), 'Library', 'Application Support', 'Vault', 'config.json'),
    path.join(os.homedir(), '.vault-app-config.json'),
  ].filter(Boolean);

  let activePath = process.env.VAULT_PATH ? path.resolve(expandHome(process.env.VAULT_PATH)) : '';
  const seen = new Set();
  const vaults = [];

  for (const cfgPath of candidates) {
    try {
      if (!fs.existsSync(cfgPath)) continue;
      const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (!activePath && raw.vault) {
        const abs = path.resolve(expandHome(raw.vault));
        if (isDirectory(abs)) activePath = abs;
      }
      const list = Array.isArray(raw.vaults) ? raw.vaults : [];
      for (const item of list) {
        const p = typeof item === 'string' ? item : item?.path;
        if (!p) continue;
        const abs = path.resolve(expandHome(p));
        if (seen.has(abs) || !isDirectory(abs)) continue;
        seen.add(abs);
        vaults.push({ name: path.basename(abs) || abs, path: abs });
      }
      if (raw.vault) {
        const abs = path.resolve(expandHome(raw.vault));
        if (!seen.has(abs) && isDirectory(abs)) {
          seen.add(abs);
          vaults.unshift({ name: path.basename(abs) || abs, path: abs });
        }
      }
    } catch {}
  }

  if (!vaults.length) {
    const fallback = path.join(__dirname, 'vault');
    if (isDirectory(fallback)) {
      vaults.push({ name: path.basename(fallback), path: fallback });
      if (!activePath) activePath = fallback;
    }
  }
  if (!activePath && vaults.length) activePath = vaults[0].path;

  return {
    activePath,
    vaults: vaults.map((v) => ({ ...v, active: v.path === activePath })),
  };
}

function resolveTargetVault(vaultArg) {
  const { activePath, vaults } = loadRegisteredVaults();
  if (!vaultArg) {
    if (!activePath) throw new Error('Nenhum cofre configurado.');
    return { name: path.basename(activePath), path: activePath };
  }
  const q = String(vaultArg).trim();
  const expanded = path.resolve(expandHome(q));
  if (isDirectory(expanded)) {
    return { name: path.basename(expanded), path: expanded };
  }
  const exact = vaults.find((v) => v.name.toLowerCase() === q.toLowerCase());
  if (exact) return exact;
  const partial = vaults.find((v) => v.name.toLowerCase().includes(q.toLowerCase()));
  if (partial) return partial;
  throw new Error(`Cofre "${vaultArg}" não encontrado. Cofres disponíveis: ${vaults.map((v) => v.name).join(', ')}`);
}

// Worker filho hibernável (sai após 90s ocioso para devolver 100% dos ~530 MB de RAM do ONNX ao macOS)
let workerChild = null;
let workerReqId = 1;
const workerPending = new Map();

function ensureWorker() {
  if (workerChild && workerChild.connected) return workerChild;
  const workerPath = path.join(__dirname, 'vector-worker.js');
  workerChild = fork(workerPath, [], {
    env: {
      ...process.env,
      VAULT_WORKER_IDLE_MS: process.env.VAULT_WORKER_IDLE_MS || '90000',
    },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  if (workerChild.stderr) {
    workerChild.stderr.on('data', (d) => process.stderr.write(d));
  }
  workerChild.on('message', (msg) => {
    if (!msg || !msg.id || !workerPending.has(msg.id)) return;
    const { resolve, reject } = workerPending.get(msg.id);
    workerPending.delete(msg.id);
    if (msg.ok) resolve(msg.result);
    else reject(new Error(msg.error || 'Vector worker error'));
  });
  workerChild.on('exit', () => {
    workerChild = null;
    for (const [, p] of workerPending) p.reject(new Error('Vector worker exited'));
    workerPending.clear();
  });
  return workerChild;
}

function callWorker(action, payload) {
  const w = ensureWorker();
  return new Promise((resolve, reject) => {
    const id = workerReqId++;
    workerPending.set(id, { resolve, reject });
    w.send({ id, action, payload });
  });
}

async function getSyncedStore(vaultPath, { force = false } = {}) {
  const notes = readNotesFromVault(vaultPath);
  await callWorker('syncVault', { vaultPath, notes, opts: { force } });
  const store = {
    searchChunks: (query, opts) => callWorker('searchChunks', { vaultPath, query, opts }),
    buildRagContext: (query, opts) => callWorker('buildRagContext', { vaultPath, query, opts }),
    getStatus: () => callWorker('getStatus', { vaultPath }),
    getDocumentVectors: async () => {
      const b = await callWorker('getDocumentVectors', { vaultPath });
      const map = new Map();
      for (const [docPath, arr] of b.vectors || []) map.set(docPath, new Float32Array(arr));
      return { ...b, vectors: map };
    },
  };
  return { store, notes };
}

function dotFloat32(a, b) {
  const len = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < len; i++) s += a[i] * b[i];
  return s;
}

/* ───────── Definição das Ferramentas MCP (Otimizadas para Baixo Consumo de Tokens) ───────── */
const TOOLS = [
  {
    name: 'search_vault',
    description:
      'Semantic hybrid vector search (SQLite + local ONNX 384d embeddings) across Vault Markdown notes. '
      + 'ALWAYS prefer this tool over reading full .md files when answering questions about the user\'s notes — '
      + 'returns only the Top-K most relevant sections/chunks and saves 90-99% context tokens.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Concept, question, or keywords to search semantically.' },
        vault: { type: 'string', description: 'Optional vault name or path (defaults to the active Vault; pass "all" to search across all vaults).' },
        topK: { type: 'integer', minimum: 1, maximum: 12, default: 5, description: 'Maximum relevant chunks to retrieve (default 5).' },
        maxTokens: { type: 'integer', minimum: 250, maximum: 6000, default: 1600, description: 'Token budget cap for returned chunks (default 1600).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_rag_context',
    description:
      'Builds a compact, citation-ready Markdown RAG context bundle from the Vault vector database for a question or topic, '
      + 'strictly capped to maxTokens so the AI never reads the whole vault.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Question or topic to gather focused context for.' },
        vault: { type: 'string', description: 'Optional vault name or path (defaults to the active Vault; pass "all" to gather context across all vaults).' },
        topK: { type: 'integer', minimum: 1, maximum: 10, default: 5 },
        maxTokens: { type: 'integer', minimum: 300, maximum: 6000, default: 1800 },
      },
      required: ['query'],
    },
  },
  {
    name: 'find_related_notes',
    description:
      'Finds the most semantically similar notes to a given note using the 384d neural vectors stored in SQLite (without reading all files).',
    inputSchema: {
      type: 'object',
      properties: {
        notePath: { type: 'string', description: 'Relative path or title of the reference note (e.g., "notes/architecture.md" or "Architecture").' },
        vault: { type: 'string', description: 'Optional vault name or path (defaults to the active Vault).' },
        topK: { type: 'integer', minimum: 1, maximum: 12, default: 5 },
      },
      required: ['notePath'],
    },
  },
  {
    name: 'read_note',
    description:
      'Reads a single specific Markdown note by relative path or title. Use ONLY after search_vault/list_vaults when full note detail is needed.',
    inputSchema: {
      type: 'object',
      properties: {
        notePath: { type: 'string', description: 'Relative path (e.g., "notes/getting-started.md") or note title.' },
        vault: { type: 'string', description: 'Optional vault name or path (defaults to the active Vault).' },
        maxChars: { type: 'integer', minimum: 500, maximum: 40000, default: 12000, description: 'Optional character cap to prevent oversized context.' },
      },
      required: ['notePath'],
    },
  },
  {
    name: 'list_vaults',
    description:
      'Lists all registered local Vault folders on this Mac, showing the active vault and Markdown note counts.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'vector_status',
    description:
      'Returns the persistent SQLite vector database health (documents, chunks, dimensions, DB size, total tokens) and optionally forces a full reindex.',
    inputSchema: {
      type: 'object',
      properties: {
        vault: { type: 'string', description: 'Optional vault name or path (defaults to the active Vault).' },
        reindex: { type: 'boolean', default: false, description: 'Set true to force a full rebuild of the SQLite vector DB.' },
      },
    },
  },
];

async function handleToolCall(name, args = {}) {
  if (name === 'list_vaults') {
    const { vaults } = loadRegisteredVaults();
    const lines = vaults.map((v) => {
      const count = walkMarkdown(v.path).length;
      return `- ${v.name}${v.active ? ' (active)' : ''} — ${count} notes — ${v.path}`;
    });
    return lines.length ? `Registered Vaults:\n${lines.join('\n')}` : 'No vaults registered.';
  }

  if (name === 'search_vault') {
    const query = String(args.query || '').trim();
    if (!query) throw new Error('Parameter "query" is required.');
    const topK = Math.min(12, Math.max(1, Number(args.topK) || 5));
    const maxTokens = Math.min(6000, Math.max(250, Number(args.maxTokens) || 1600));

    if (String(args.vault || '').toLowerCase() === 'all') {
      const { vaults } = loadRegisteredVaults();
      const allHits = [];
      let totalVaultTokens = 0;
      for (const v of vaults) {
        const { store } = await getSyncedStore(v.path);
        const res = await store.searchChunks(query, { topK, maxTokens });
        totalVaultTokens += res.metrics.vaultTotalTokens || 0;
        for (const ch of res.chunks) allHits.push({ ...ch, vaultName: v.name });
      }
      allHits.sort((a, b) => b.score - a.score);
      const picked = [];
      let usedTokens = 0;
      for (const h of allHits) {
        if (picked.length >= topK) break;
        if (picked.length > 0 && usedTokens + h.tokenCount > maxTokens) continue;
        usedTokens += h.tokenCount;
        picked.push(h);
      }
      const savedPct = totalVaultTokens > 0 ? (((totalVaultTokens - usedTokens) / totalVaultTokens) * 100).toFixed(1) : '0';
      if (!picked.length) return `No matching chunks found across vaults for "${query}".`;
      const body = picked.map((c, idx) => {
        const loc = c.heading ? `${c.title} > ${c.heading}` : c.title;
        return `[${idx + 1}] [${c.vaultName}] ${loc} (${c.docPath}) — ${Math.round(c.score * 100)}% (${c.tokenCount} tok)\n${c.content}`;
      }).join('\n\n---\n\n');
      return `Vector Search across ${vaults.length} vaults | ${usedTokens} / ${totalVaultTokens} tokens (${savedPct}% saved)\n\n${body}`;
    }

    const target = resolveTargetVault(args.vault);
    const { store } = await getSyncedStore(target.path);
    const res = await store.searchChunks(query, { topK, maxTokens });
    if (!res.chunks.length) {
      return `No matching chunks found in vault "${target.name}" for "${query}".`;
    }
    const m = res.metrics;
    const header = `Vault: ${target.name} | Engine: ${res.engine} | Retrieved: ${m.retrievedTokens} / ${m.vaultTotalTokens} tokens (${m.savedPct}% token savings, ${m.multiplier}x smaller)`;
    const body = res.chunks.map((c, idx) => {
      const loc = c.heading ? `${c.title} > ${c.heading}` : c.title;
      return `[${idx + 1}] ${loc} (${c.docPath}) — ${Math.round(c.score * 100)}% (${c.tokenCount} tok)\n${c.content}`;
    }).join('\n\n---\n\n');
    return `${header}\n\n${body}`;
  }

  if (name === 'get_rag_context') {
    const query = String(args.query || '').trim();
    if (!query) throw new Error('Parameter "query" is required.');
    const topK = Math.min(10, Math.max(1, Number(args.topK) || 5));
    const maxTokens = Math.min(6000, Math.max(300, Number(args.maxTokens) || 1800));

    if (String(args.vault || '').toLowerCase() === 'all') {
      const { vaults } = loadRegisteredVaults();
      const allHits = [];
      let totalVaultTokens = 0;
      for (const v of vaults) {
        const { store } = await getSyncedStore(v.path);
        const res = await store.searchChunks(query, { topK, maxTokens });
        totalVaultTokens += res.metrics.vaultTotalTokens || 0;
        for (const ch of res.chunks) allHits.push({ ...ch, vaultName: v.name });
      }
      allHits.sort((a, b) => b.score - a.score);
      const picked = [];
      let usedTokens = 0;
      for (const h of allHits) {
        if (picked.length >= topK) break;
        if (picked.length > 0 && usedTokens + h.tokenCount > maxTokens) continue;
        usedTokens += h.tokenCount;
        picked.push(h);
      }
      if (!picked.length) return `No relevant chunks found across vaults for "${query}".`;
      const savedPct = totalVaultTokens > 0 ? (((totalVaultTokens - usedTokens) / totalVaultTokens) * 100).toFixed(1) : '0';
      const blocks = picked.map((c, idx) => {
        const pct = Math.round(c.score * 100);
        const loc = c.heading ? `${c.title} > ${c.heading}` : c.title;
        return `### [${idx + 1}] [${c.vaultName}] ${loc} (${pct}% relevante · ${c.docPath})\n\n${c.content}`;
      });
      return `<!-- Contexto recuperado via Vault VectorDB (${usedTokens} de ${totalVaultTokens} tokens · ${savedPct}% economia em ${vaults.length} cofres) -->\n\n${blocks.join('\n\n---\n\n')}\n`;
    }

    const target = resolveTargetVault(args.vault);
    const { store } = await getSyncedStore(target.path);
    const res = await store.buildRagContext(query, { topK, maxTokens });
    return res.context || `No relevant chunks found in vault "${target.name}" for "${query}".`;
  }

  if (name === 'find_related_notes') {
    const queryPath = String(args.notePath || '').trim();
    if (!queryPath) throw new Error('Parameter "notePath" is required.');
    const target = resolveTargetVault(args.vault);
    const { store, notes } = await getSyncedStore(target.path);
    const qLower = queryPath.toLowerCase().replace(/\.md$/i, '');
    const ref = notes.find((n) => n.path.toLowerCase() === queryPath.toLowerCase())
      || notes.find((n) => n.path.toLowerCase().replace(/\.md$/i, '') === qLower)
      || notes.find((n) => n.title.toLowerCase() === qLower)
      || notes.find((n) => n.title.toLowerCase().includes(qLower));
    if (!ref) throw new Error(`Note "${queryPath}" not found in vault "${target.name}".`);

    const bundle = await store.getDocumentVectors();
    const refVec = bundle.vectors.get(ref.path);
    if (!refVec) throw new Error('Vector not available for reference note.');

    const topK = Math.min(12, Math.max(1, Number(args.topK) || 5));
    const ranked = [];
    for (const n of notes) {
      if (n.path === ref.path) continue;
      const v = bundle.vectors.get(n.path);
      if (!v) continue;
      const rawCos = dotFloat32(refVec, v);
      const pct = Math.round(calibrateNeuralCosine(rawCos, bundle.baseline) * 100);
      ranked.push({ path: n.path, title: n.title, pct, rawCos });
    }
    ranked.sort((a, b) => b.rawCos - a.rawCos);
    const lines = ranked.slice(0, topK).map((r, i) => `${i + 1}. ${r.title} (${r.path}) — ${r.pct}% similar`);
    return `Related notes to "${ref.title}" in vault "${target.name}" (ONNX ${bundle.dimensions}d):\n${lines.join('\n')}`;
  }

  if (name === 'read_note') {
    const queryPath = String(args.notePath || '').trim();
    if (!queryPath) throw new Error('Parameter "notePath" is required.');
    const target = resolveTargetVault(args.vault);
    const notes = readNotesFromVault(target.path);
    const qLower = queryPath.toLowerCase().replace(/\.md$/i, '');
    const hit = notes.find((n) => n.path.toLowerCase() === queryPath.toLowerCase())
      || notes.find((n) => n.path.toLowerCase().replace(/\.md$/i, '') === qLower)
      || notes.find((n) => n.title.toLowerCase() === qLower)
      || notes.find((n) => n.title.toLowerCase().includes(qLower));
    if (!hit) throw new Error(`Note "${queryPath}" not found in vault "${target.name}".`);

    const maxChars = Math.min(40000, Math.max(500, Number(args.maxChars) || 12000));
    const full = `${hit.frontmatter || ''}${hit.body || ''}`;
    const truncated = full.length > maxChars;
    const text = truncated ? full.slice(0, maxChars) + `\n\n[... truncated at ${maxChars} chars of ${full.length} ...]` : full;
    return `# ${hit.title} (${hit.path} · vault: ${target.name})\n\n${text}`;
  }

  if (name === 'vector_status') {
    const target = resolveTargetVault(args.vault);
    const { store } = await getSyncedStore(target.path, { force: Boolean(args.reindex) });
    const st = await store.getStatus();
    return JSON.stringify({ vault: target.name, vaultPath: target.path, ...st }, null, 2);
  }

  throw new Error(`Unknown tool: ${name}`);
}

/* ───────── Transporte JSON-RPC 2.0 sobre stdio (MCP) ───────── */
let useContentLengthFraming = false;
let requestQueue = Promise.resolve();

function enqueueRequest(msg) {
  requestQueue = requestQueue
    .catch(() => {})
    .then(() => processRequest(msg));
}

function sendMessage(msg) {
  const json = JSON.stringify(msg);
  if (useContentLengthFraming) {
    const byteLen = Buffer.byteLength(json, 'utf8');
    rawStdoutWrite(`Content-Length: ${byteLen}\r\n\r\n${json}`);
  } else {
    rawStdoutWrite(json + '\n');
  }
}

async function processRequest(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;

  // Notificações não recebem resposta
  if (id === undefined || id === null) return;

  try {
    if (method === 'initialize') {
      return sendMessage({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'vault-vectordb', version: '1.0.0' },
        },
      });
    }

    if (method === 'ping') {
      return sendMessage({ jsonrpc: '2.0', id, result: {} });
    }

    if (method === 'tools/list') {
      return sendMessage({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    }

    if (method === 'resources/list') {
      return sendMessage({ jsonrpc: '2.0', id, result: { resources: [] } });
    }

    if (method === 'prompts/list') {
      return sendMessage({ jsonrpc: '2.0', id, result: { prompts: [] } });
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const text = await handleToolCall(toolName, toolArgs);
        return sendMessage({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text }] },
        });
      } catch (err) {
        return sendMessage({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: `Error: ${err.message || String(err)}` }],
            isError: true,
          },
        });
      }
    }

    return sendMessage({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err) {
    return sendMessage({
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err.message || 'Internal error' },
    });
  }
}

// Leitor resiliente em Buffer UTF-8 (suporta JSON delimitado por linha e Content-Length com acentos)
let rxBuf = Buffer.alloc(0);
const HEADER_SEP = Buffer.from('\r\n\r\n', 'ascii');

process.stdin.on('data', (chunk) => {
  rxBuf = Buffer.concat([rxBuf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')]);
  while (rxBuf.length > 0) {
    // Descarta espaços/quebras líderes antes de decidir o framing
    while (rxBuf.length > 0 && (rxBuf[0] === 0x0a || rxBuf[0] === 0x0d || rxBuf[0] === 0x20 || rxBuf[0] === 0x09)) {
      rxBuf = rxBuf.subarray(1);
    }
    if (!rxBuf.length) break;

    const startsWithCL = rxBuf.length >= 15 && rxBuf.subarray(0, 15).toString('ascii').toLowerCase() === 'content-length:';
    const maybePartialCL = rxBuf.length < 15 && 'content-length:'.startsWith(rxBuf.toString('ascii').toLowerCase());
    if (maybePartialCL) break;

    if (startsWithCL) {
      const sep = rxBuf.indexOf(HEADER_SEP);
      if (sep < 0) break;
      const header = rxBuf.subarray(0, sep).toString('ascii');
      const m = header.match(/Content-Length:\s*(\d+)/i);
      if (!m) { rxBuf = rxBuf.subarray(sep + 4); continue; }
      const byteLen = Number(m[1]);
      const bodyStart = sep + 4;
      if (rxBuf.length < bodyStart + byteLen) break;
      const bodyStr = rxBuf.subarray(bodyStart, bodyStart + byteLen).toString('utf8');
      rxBuf = rxBuf.subarray(bodyStart + byteLen);
      useContentLengthFraming = true;
      try { enqueueRequest(JSON.parse(bodyStr)); } catch (e) { writeStderr('MCP parse error:', e.message); }
    } else {
      const nl = rxBuf.indexOf(0x0a);
      if (nl < 0) break;
      const line = rxBuf.subarray(0, nl).toString('utf8').trim();
      rxBuf = rxBuf.subarray(nl + 1);
      if (!line) continue;
      useContentLengthFraming = false;
      try { enqueueRequest(JSON.parse(line)); } catch (e) { writeStderr('MCP parse error:', e.message); }
    }
  }
});

process.stdin.on('end', () => {
  if (workerChild) { try { workerChild.kill(); } catch {} }
  process.exit(0);
});
