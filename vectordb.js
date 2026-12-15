// Vault VectorDB — Banco vetorial local persistente em SQLite (sql.js) + chunking Markdown +
// embeddings neurais locais 384d (ONNX / @huggingface/transformers) + busca híbrida (vetorial + lexical).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const SCHEMA_VERSION = '1';
const DEFAULT_MODEL = process.env.VAULT_EMBED_MODEL || 'Xenova/multilingual-e5-small';
const DEFAULT_DIMS = 384;
const MODELS_DIR = process.env.VAULT_MODELS_DIR || path.join(os.homedir(), '.vault-models');
const INDEX_DIR = process.env.VAULT_INDEX_DIR || path.join(os.homedir(), '.vault-index');

let sqlPromise = null;
let embedderPromise = null;
let activeExtractor = null;
let idleUnloadTimer = null;
let embedQueue = Promise.resolve();
let embedderMeta = { ready: false, engine: 'onnx-local', model: DEFAULT_MODEL, dimensions: DEFAULT_DIMS, error: null };
const EMBED_IDLE_MS = Math.max(15000, Number(process.env.VAULT_EMBED_IDLE_MS) || 90000);

function scheduleEmbedderUnload() {
  clearTimeout(idleUnloadTimer);
  idleUnloadTimer = setTimeout(async () => {
    const ext = activeExtractor;
    activeExtractor = null;
    embedderPromise = null;
    embedderMeta.ready = false;
    if (ext && typeof ext.dispose === 'function') {
      try { await ext.dispose(); } catch {}
    }
  }, EMBED_IDLE_MS);
  if (idleUnloadTimer.unref) idleUnloadTimer.unref();
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str || ''), 'utf8').digest('hex');
}

function stripAccents(str) {
  return String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function estimateTokens(text) {
  const s = String(text || '').trim();
  if (!s) return 0;
  return Math.max(1, Math.ceil(s.length / 4));
}

function packFloat32(arr) {
  const f32 = arr instanceof Float32Array ? arr : new Float32Array(arr);
  return new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
}

function unpackFloat32(bytes) {
  if (!bytes || !bytes.byteLength) return null;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Float32Array(copy.buffer);
}

function l2Normalize(vec) {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq) || 1;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm;
  return out;
}

function dotFloat32(a, b) {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) sum += a[i] * b[i];
  return sum;
}

// Calibra cosseno de modelos E5:
// - passage<->passage (grafo) vive em ~0.82..0.95
// - query<->passage (busca) vive em ~0.77..0.90
function calibrateNeuralCosine(rawCos, baseline = 0.80) {
  const floor = Math.min(0.84, Math.max(0.72, baseline));
  const ceil = Math.max(floor + 0.11, 0.945);
  return Math.max(0, Math.min(1, (rawCos - floor) / (ceil - floor)));
}

function calibrateQueryCosine(rawCos) {
  return Math.max(0, Math.min(1, (rawCos - 0.77) / (0.905 - 0.77)));
}

/* ───────── 1. Chunker Semântico Consciente de Markdown ───────── */
function cleanTextForEmbedding(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[^\n]*\n?|\n?```/g, ' ').slice(0, 420))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a)
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function chunkMarkdown(note, { maxChars = 1150, overlapChars = 180, maxNoteChars = 48000, maxChunks = 48 } = {}) {
  const fullBody = String(note.body || '').replace(/\r\n/g, '\n').trim();
  const rawBody = fullBody.length > maxNoteChars ? fullBody.slice(0, maxNoteChars) : fullBody;
  const title = note.title || path.basename(note.path, '.md');
  if (!rawBody) {
    return [{
      chunkIndex: 0,
      heading: '',
      content: title,
      embedText: `passage: ${title}`,
      tokenCount: estimateTokens(title),
    }];
  }

  // Divide por headings (# .. ####) preservando hierarquia de seção
  const lines = rawBody.split('\n');
  const sections = [];
  let currentHeading = '';
  let buf = [];
  let inCode = false;

  const flushSection = () => {
    const text = buf.join('\n').trim();
    if (text) sections.push({ heading: currentHeading, text });
    buf = [];
  };

  for (const line of lines) {
    if (/^```/.test(line.trim())) inCode = !inCode;
    const hm = !inCode && line.match(/^(#{1,4})\s+(.+)$/);
    if (hm) {
      flushSection();
      const hText = hm[2].trim();
      // Evita repetir H1 idêntico ao título da nota como subtítulo
      currentHeading = (hm[1].length === 1 && hText.toLowerCase() === title.toLowerCase()) ? '' : hText;
      continue;
    }
    buf.push(line);
  }
  flushSection();

  if (!sections.length) {
    sections.push({ heading: '', text: rawBody });
  }

  // Subdivide seções longas em parágrafos com overlap semântico
  const chunks = [];
  for (const sec of sections) {
    if (sec.text.length <= maxChars) {
      chunks.push({ heading: sec.heading, content: sec.text });
      continue;
    }
    const paras = sec.text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    let acc = '';
    for (const para of paras) {
      if (acc && acc.length + para.length + 2 > maxChars) {
        chunks.push({ heading: sec.heading, content: acc.trim() });
        const tail = acc.length > overlapChars ? acc.slice(-overlapChars).trim() : acc.trim();
        acc = tail ? `${tail}\n\n${para}` : para;
      } else {
        acc = acc ? `${acc}\n\n${para}` : para;
      }
      // Parágrafo único gigante: fatia por sentença/tamanho com overlap
      while (acc.length > maxChars * 1.35) {
        const cut = acc.lastIndexOf('. ', maxChars);
        const idx = cut > maxChars * 0.5 ? cut + 1 : maxChars;
        chunks.push({ heading: sec.heading, content: acc.slice(0, idx).trim() });
        acc = acc.slice(Math.max(0, idx - overlapChars)).trim();
      }
    }
    if (acc.trim()) chunks.push({ heading: sec.heading, content: acc.trim() });
  }

  return chunks.slice(0, maxChunks).map((c, idx) => {
    const clean = cleanTextForEmbedding(c.content);
    const header = c.heading ? `${title} — ${c.heading}` : title;
    const embedText = `passage: ${header}\n${clean}`.slice(0, 1600);
    return {
      chunkIndex: idx,
      heading: c.heading,
      content: c.content,
      embedText,
      tokenCount: estimateTokens(c.content),
    };
  });
}

/* ───────── 2. Inicialização SQLite (sql.js) & Embeddings ONNX Locais ───────── */
async function loadSqlJs() {
  if (!sqlPromise) {
    sqlPromise = (async () => {
      const initSqlJs = require('sql.js');
      const wasmDir = path.dirname(require.resolve('sql.js/dist/sql-wasm.wasm'));
      return initSqlJs({
        locateFile: (file) => path.join(wasmDir, file),
      });
    })();
  }
  return sqlPromise;
}

async function embedWithOllama(texts) {
  const baseUrl = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const model = process.env.VAULT_EMBED_MODEL || 'nomic-embed-text';
  const res = await fetch(`${baseUrl}/api/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: texts }),
  });
  if (!res.ok) throw new Error(`Ollama embed HTTP ${res.status}`);
  const data = await res.json();
  const list = data.embeddings || [];
  return list.map((v) => l2Normalize(new Float32Array(v)));
}

async function loadEmbedder(onStatus) {
  if (process.env.VAULT_EMBED_PROVIDER === 'ollama') {
    embedderMeta = {
      ready: true,
      engine: 'ollama',
      model: process.env.VAULT_EMBED_MODEL || 'nomic-embed-text',
      dimensions: 768,
      error: null,
    };
    return async (texts) => embedWithOllama(texts);
  }

  if (!embedderPromise) {
    embedderPromise = (async () => {
      try {
        if (typeof onStatus === 'function') onStatus({ state: 'loading-model', model: DEFAULT_MODEL });
        const { env, pipeline } = await import('@huggingface/transformers');
        fs.mkdirSync(MODELS_DIR, { recursive: true });
        env.cacheDir = MODELS_DIR;

        // Prefere carregar 100% offline do cache local com limite de 2 threads ONNX (evita 240%+ CPU)
        const pipeOpts = {
          dtype: 'q8',
          device: 'cpu',
          session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
        };
        let extractor = null;
        try {
          extractor = await pipeline('feature-extraction', DEFAULT_MODEL, {
            ...pipeOpts,
            local_files_only: true,
          });
        } catch {
          extractor = await pipeline('feature-extraction', DEFAULT_MODEL, pipeOpts);
        }

        activeExtractor = extractor;
        embedderMeta = {
          ready: true,
          engine: 'onnx-local',
          model: DEFAULT_MODEL,
          dimensions: DEFAULT_DIMS,
          error: null,
        };
        scheduleEmbedderUnload();

        return (texts) => {
          const run = async () => {
            clearTimeout(idleUnloadTimer);
            const out = [];
            const batchSize = 12;
            for (let i = 0; i < texts.length; i += batchSize) {
              const batch = texts.slice(i, i + batchSize);
              const tensor = await extractor(batch, { pooling: 'mean', normalize: true });
              const dim = tensor.dims[tensor.dims.length - 1] || DEFAULT_DIMS;
              embedderMeta.dimensions = dim;
              for (let b = 0; b < batch.length; b++) {
                const slice = new Float32Array(dim);
                const off = b * dim;
                for (let d = 0; d < dim; d++) slice[d] = tensor.data[off + d];
                out.push(l2Normalize(slice));
              }
            }
            scheduleEmbedderUnload();
            return out;
          };
          // Serializa inferência na sessão ONNX (onnxruntime-node não é seguro para .run() paralelo)
          const next = embedQueue.catch(() => {}).then(run);
          embedQueue = next;
          return next;
        };
      } catch (err) {
        embedderMeta = {
          ready: false,
          engine: 'fallback-lexical',
          model: DEFAULT_MODEL,
          dimensions: 0,
          error: err.message || String(err),
        };
        embedderPromise = null;
        return null;
      }
    })();
  }
  return embedderPromise;
}

/* ───────── 3. Banco Vetorial SQLite por Cofre ───────── */
function createVectorStore({ onStatusChange } = {}) {
  let SQL = null;
  let db = null;
  let currentVault = '';
  let currentDbPath = '';
  let lastDbMtime = 0;
  let syncChain = Promise.resolve();
  let status = {
    state: 'idle', // 'idle' | 'loading-model' | 'indexing' | 'ready' | 'fallback'
    engine: 'onnx-local',
    model: DEFAULT_MODEL,
    dimensions: DEFAULT_DIMS,
    documents: 0,
    chunks: 0,
    totalTokens: 0,
    dbSizeBytes: 0,
    dbPath: '',
    progress: { done: 0, total: 0 },
    lastIndexedAt: 0,
    error: null,
  };

  // Cache quente em memória (espelha 1:1 o SQLite para busca < 2ms)
  let hotDocs = new Map(); // path -> { path, title, folder, hash, mtime, tokenCount, chunkCount, vector: Float32Array }
  let hotChunks = [];      // [{ id, docPath, title, chunkIndex, heading, content, normText, tokenCount, vector: Float32Array }]
  let vaultBaselineCos = 0.80;

  function emitStatus(patch = {}) {
    status = { ...status, ...patch };
    if (typeof onStatusChange === 'function') {
      try { onStatusChange(getStatus()); } catch {}
    }
  }

  function getStatus() {
    return {
      ...status,
      progress: { ...status.progress },
    };
  }

  function dbFileForVault(vaultPath) {
    fs.mkdirSync(INDEX_DIR, { recursive: true });
    const h = sha256(path.resolve(vaultPath)).slice(0, 16);
    const slug = (path.basename(vaultPath) || 'vault').replace(/[^a-z0-9_-]+/gi, '-').slice(0, 28);
    return path.join(INDEX_DIR, `${slug}-${h}.sqlite`);
  }

  function ensureSchema(database) {
    database.run(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS documents (
        path TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        folder TEXT NOT NULL DEFAULT '',
        content_hash TEXT NOT NULL,
        mtime INTEGER NOT NULL,
        token_count INTEGER NOT NULL DEFAULT 0,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        doc_vector BLOB,
        indexed_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chunks (
        id TEXT PRIMARY KEY,
        doc_path TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        heading TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        token_count INTEGER NOT NULL DEFAULT 0,
        vector BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_path);
    `);
  }

  function getMeta(key) {
    if (!db) return null;
    const stmt = db.prepare('SELECT value FROM meta WHERE key = ?');
    stmt.bind([key]);
    const val = stmt.step() ? stmt.get()[0] : null;
    stmt.free();
    return val;
  }

  function setMeta(key, value) {
    if (!db) return;
    db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [key, String(value)]);
  }

  function persistToDisk() {
    if (!db || !currentDbPath) return;
    fs.mkdirSync(path.dirname(currentDbPath), { recursive: true });
    const data = db.export();
    const tmp = `${currentDbPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, Buffer.from(data));
    fs.renameSync(tmp, currentDbPath);
    try {
      const st = fs.statSync(currentDbPath);
      status.dbSizeBytes = st.size;
      lastDbMtime = st.mtimeMs;
    } catch {}
  }

  function refreshHotCache() {
    hotDocs = new Map();
    hotChunks = [];
    if (!db) return;

    let totalTokens = 0;
    const dStmt = db.prepare('SELECT path, title, folder, content_hash, mtime, token_count, chunk_count, doc_vector FROM documents');
    while (dStmt.step()) {
      const [p, title, folder, hash, mtime, tokenCount, chunkCount, vecBlob] = dStmt.get();
      totalTokens += Number(tokenCount) || 0;
      hotDocs.set(p, {
        path: p,
        title,
        folder,
        hash,
        mtime: Number(mtime) || 0,
        tokenCount: Number(tokenCount) || 0,
        chunkCount: Number(chunkCount) || 0,
        vector: unpackFloat32(vecBlob),
      });
    }
    dStmt.free();

    const cStmt = db.prepare('SELECT id, doc_path, chunk_index, heading, content, token_count, vector FROM chunks ORDER BY doc_path, chunk_index');
    while (cStmt.step()) {
      const [id, docPath, chunkIndex, heading, content, tokenCount, vecBlob] = cStmt.get();
      const doc = hotDocs.get(docPath);
      const vec = unpackFloat32(vecBlob);
      if (!vec) continue;
      hotChunks.push({
        id,
        docPath,
        title: doc?.title || path.basename(docPath, '.md'),
        chunkIndex: Number(chunkIndex) || 0,
        heading: heading || '',
        content: content || '',
        normText: stripAccents(`${doc?.title || ''} ${heading || ''} ${content || ''}`),
        tokenCount: Number(tokenCount) || 0,
        vector: vec,
      });
    }
    cStmt.free();

    // Estima baseline empírico de cosseno do cofre para calibração limpa de %
    const docVecs = [...hotDocs.values()].map((d) => d.vector).filter(Boolean);
    if (docVecs.length >= 3) {
      const samples = [];
      const limit = Math.min(docVecs.length, 32);
      for (let i = 0; i < limit; i++) {
        for (let j = i + 1; j < limit; j++) {
          samples.push(dotFloat32(docVecs[i], docVecs[j]));
        }
      }
      samples.sort((a, b) => a - b);
      const p20 = samples[Math.floor(samples.length * 0.2)] ?? 0.80;
      vaultBaselineCos = Math.min(0.84, Math.max(0.72, p20 - 0.02));
    } else {
      vaultBaselineCos = 0.80;
    }

    status.documents = hotDocs.size;
    status.chunks = hotChunks.length;
    status.totalTokens = totalTokens;
    status.lastIndexedAt = Number(getMeta('last_indexed_at')) || status.lastIndexedAt;
  }

  async function openVaultDb(vaultPath) {
    const abs = path.resolve(vaultPath);
    if (currentVault === abs && db) {
      // Se outro processo (ex.: Vault.app) atualizou o .sqlite em disco, recarrega automaticamente
      let diskNewer = false;
      try {
        if (currentDbPath && fs.existsSync(currentDbPath)) {
          diskNewer = fs.statSync(currentDbPath).mtimeMs > lastDbMtime + 50;
        }
      } catch {}
      if (!diskNewer) return;
    }
    if (!SQL) SQL = await loadSqlJs();
    if (db) {
      try { db.close(); } catch {}
      db = null;
    }
    currentVault = abs;
    currentDbPath = dbFileForVault(abs);

    if (fs.existsSync(currentDbPath)) {
      try {
        const buf = fs.readFileSync(currentDbPath);
        db = new SQL.Database(new Uint8Array(buf));
        ensureSchema(db);
        // Se mudou modelo ou versão de schema, recria tabela limpa
        if (getMeta('schema_version') !== SCHEMA_VERSION || getMeta('model') !== DEFAULT_MODEL) {
          db.run('DELETE FROM chunks; DELETE FROM documents;');
          setMeta('schema_version', SCHEMA_VERSION);
          setMeta('model', DEFAULT_MODEL);
        }
      } catch {
        db = new SQL.Database();
        ensureSchema(db);
      }
    } else {
      db = new SQL.Database();
      ensureSchema(db);
    }
    setMeta('schema_version', SCHEMA_VERSION);
    setMeta('vault_path', abs);
    setMeta('model', DEFAULT_MODEL);
    try {
      if (fs.existsSync(currentDbPath)) {
        const st = fs.statSync(currentDbPath);
        status.dbSizeBytes = st.size;
        lastDbMtime = st.mtimeMs;
      } else {
        status.dbSizeBytes = 0;
        lastDbMtime = 0;
      }
    } catch {}
    status.dbPath = currentDbPath;
    refreshHotCache();
  }

  async function syncVaultInternal(vaultPath, notes, { force = false } = {}) {
    await openVaultDb(vaultPath);

    const noteByPath = new Map(notes.map((n) => [n.path, n]));
    let dirtyDb = false;

    // 1. Remove documentos excluídos ou renomeados do SQLite
    for (const existingPath of [...hotDocs.keys()]) {
      if (force || !noteByPath.has(existingPath)) {
        db.run('DELETE FROM chunks WHERE doc_path = ?', [existingPath]);
        db.run('DELETE FROM documents WHERE path = ?', [existingPath]);
        dirtyDb = true;
      }
    }
    if (force) {
      db.run('DELETE FROM chunks; DELETE FROM documents;');
      hotDocs.clear();
      hotChunks = [];
      dirtyDb = true;
    }

    // 2. Identifica apenas notas novas ou alteradas (via SHA-256) ANTES de carregar o ONNX (economiza ~500 MB RAM na abertura!)
    const toIndex = [];
    for (const note of notes) {
      const raw = `${note.frontmatter || ''}${note.body || ''}`;
      const hash = sha256(`${note.path}\0${raw}`);
      const prev = hotDocs.get(note.path);
      if (!force && prev && prev.hash === hash && prev.vector) continue;
      toIndex.push({ note, hash, raw });
    }

    if (!toIndex.length) {
      if (dirtyDb) {
        setMeta('last_indexed_at', Date.now());
        persistToDisk();
        refreshHotCache();
      }
      const savedEngine = getMeta('engine') || embedderMeta.engine || 'onnx-local';
      const savedDims = Number(getMeta('dimensions')) || embedderMeta.dimensions || DEFAULT_DIMS;
      emitStatus({
        state: 'ready',
        engine: savedEngine,
        model: getMeta('model') || embedderMeta.model,
        dimensions: savedDims,
        progress: { done: notes.length, total: notes.length },
        error: null,
      });
      return getStatus();
    }

    // Só carrega o modelo ONNX (~500 MB RAM) se realmente existir nota nova ou editada
    const embedFn = await loadEmbedder((st) => emitStatus(st));
    if (!embedFn) {
      emitStatus({
        state: 'fallback',
        engine: embedderMeta.engine,
        model: embedderMeta.model,
        dimensions: 0,
        error: embedderMeta.error,
      });
      return getStatus();
    }

    emitStatus({
      state: 'indexing',
      engine: embedderMeta.engine,
      model: embedderMeta.model,
      dimensions: embedderMeta.dimensions,
      progress: { done: 0, total: toIndex.length },
      error: null,
    });

    // 3. Processa incrementalmente: chunking -> embedding neural -> centroid do doc -> SQLite
    for (let i = 0; i < toIndex.length; i++) {
      const { note, hash, raw } = toIndex[i];
      const chunks = chunkMarkdown(note);
      const texts = chunks.map((c) => c.embedText);
      const vectors = await embedFn(texts);

      // Centróide ponderado pelo tamanho dos chunks para representar o documento no Mapa 3D
      const dim = vectors[0]?.length || embedderMeta.dimensions;
      const accum = new Float64Array(dim);
      for (let c = 0; c < chunks.length; c++) {
        const v = vectors[c];
        if (!v) continue;
        const w = Math.max(1, Math.sqrt(chunks[c].tokenCount)) * (c === 0 ? 1.25 : 1.0);
        for (let d = 0; d < dim; d++) accum[d] += v[d] * w;
      }
      const docVec = l2Normalize(accum);
      const totalDocTokens = estimateTokens(raw);
      const folder = note.path.includes('/') ? note.path.slice(0, note.path.lastIndexOf('/')) : '';
      const now = Date.now();

      db.run('BEGIN TRANSACTION');
      try {
        db.run('DELETE FROM chunks WHERE doc_path = ?', [note.path]);
        db.run(
          `INSERT OR REPLACE INTO documents (path, title, folder, content_hash, mtime, token_count, chunk_count, doc_vector, indexed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [note.path, note.title, folder, hash, Math.round(note.mtime || now), totalDocTokens, chunks.length, packFloat32(docVec), now]
        );
        for (let c = 0; c < chunks.length; c++) {
          const ch = chunks[c];
          const cid = `${note.path}#${c}`;
          db.run(
            `INSERT INTO chunks (id, doc_path, chunk_index, heading, content, token_count, vector)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [cid, note.path, ch.chunkIndex, ch.heading, ch.content, ch.tokenCount, packFloat32(vectors[c])]
          );
        }
        db.run('COMMIT');
      } catch (err) {
        db.run('ROLLBACK');
        throw err;
      }

      dirtyDb = true;
      if ((i + 1) % 4 === 0 || i + 1 === toIndex.length) {
        emitStatus({
          state: 'indexing',
          progress: { done: i + 1, total: toIndex.length },
        });
      }
      // Cede o event loop entre notas para nunca travar respostas nem UI
      if (toIndex.length > 2) {
        await new Promise((r) => setTimeout(r, 12));
      }
    }

    if (dirtyDb) {
      const now = Date.now();
      setMeta('last_indexed_at', now);
      setMeta('dimensions', embedderMeta.dimensions);
      setMeta('engine', embedderMeta.engine);
      persistToDisk();
      refreshHotCache();
    }

    emitStatus({
      state: 'ready',
      engine: embedderMeta.engine,
      model: embedderMeta.model,
      dimensions: embedderMeta.dimensions,
      progress: { done: toIndex.length, total: toIndex.length },
      lastIndexedAt: Number(getMeta('last_indexed_at')) || Date.now(),
      error: null,
    });
    return getStatus();
  }

  function syncVault(vaultPath, notes, opts = {}) {
    syncChain = syncChain
      .catch(() => {})
      .then(() => syncVaultInternal(vaultPath, notes, opts));
    return syncChain;
  }

  // Busca híbrida em chunks (Cosseno Neural 384d + bônus lexical + RRF) com métricas reais de economia de tokens
  async function searchChunks(query, { topK = 6, maxTokens = 2400 } = {}) {
    const q = String(query || '').trim();
    const vaultTotalTokens = status.totalTokens || 0;
    if (!q || !hotChunks.length) {
      return {
        query: q,
        engine: status.engine,
        chunks: [],
        metrics: { vaultTotalTokens, retrievedTokens: 0, savedTokens: vaultTotalTokens, savedPct: 0, multiplier: 1 },
      };
    }

    // Carrega ONNX sob demanda na primeira busca semântica (lazy) e hiberna após 90s ocioso
    const embedFn = embedderMeta.engine !== 'fallback-lexical' ? await loadEmbedder() : null;
    const qVec = embedFn ? (await embedFn([`query: ${q}`]))[0] : null;
    const qTerms = stripAccents(q).split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
    const qFull = stripAccents(q);
    const wantsNav = /\b(conex|links?|mapa|indice|index|navega|grafo|backlink)\b/.test(qFull);

    // 1. Pontuação neural + lexical por chunk (penalizando blocos puramente de navegação/wikilinks)
    const scored = hotChunks.map((ch) => {
      const rawCos = qVec ? dotFloat32(qVec, ch.vector) : 0;
      const neural = qVec ? calibrateQueryCosine(rawCos) : 0;

      let lex = 0;
      if (qFull && ch.normText.includes(qFull)) lex += 0.45;
      if (qTerms.length) {
        let hits = 0;
        for (const t of qTerms) if (ch.normText.includes(t)) hits++;
        lex += (hits / qTerms.length) * 0.45;
      }
      if (stripAccents(ch.title).includes(qFull)) lex += 0.3;
      if (ch.heading && stripAccents(ch.heading).includes(qFull)) lex += 0.25;
      lex = Math.min(1, lex);

      let hybrid = qVec ? (neural * 0.78 + lex * 0.22) : lex;

      // Evita que rodapés "## Conexões" ou índices de [[wikilinks]] roubem o Top-K do conteúdo real
      if (!wantsNav) {
        const normHeading = stripAccents(ch.heading || '').trim();
        const isConnHeading = /^(conexoes|links|referencias|ver tambem|see also|related|backlinks|indice|index)$/.test(normHeading);
        const lines = String(ch.content || '').split('\n').map((l) => l.trim()).filter(Boolean);
        const wikiLines = lines.filter((l) => /^[-*]\s+.*\[\[[^\]]+\]\]/.test(l)).length;
        const wikiRatio = lines.length >= 3 ? wikiLines / lines.length : 0;
        const isIndexFile = /(^|\/)(index|mapa-de-conexoes)\.md$/i.test(ch.docPath || '');

        if (isConnHeading || wikiRatio >= 0.55) {
          hybrid *= 0.62;
        } else if (isIndexFile) {
          hybrid *= 0.80;
        }
      }

      return { ch, rawCos, neural, lex, score: Math.min(0.99, hybrid) };
    });

    scored.sort((a, b) => b.score - a.score);

    // Seleciona top-K respeitando diversidade (máx 2 chunks por documento) e orçamento de tokens
    const perDoc = new Map();
    const picked = [];
    let retrievedTokens = 0;
    const minThreshold = qVec ? 0.28 : 0.15;

    for (const item of scored) {
      if (picked.length >= topK) break;
      if (item.score < minThreshold && picked.length > 0) break;
      const cnt = perDoc.get(item.ch.docPath) || 0;
      if (cnt >= 2) continue;
      if (picked.length > 0 && retrievedTokens + item.ch.tokenCount > maxTokens) continue;
      perDoc.set(item.ch.docPath, cnt + 1);
      retrievedTokens += item.ch.tokenCount;

      const cleanPreview = cleanTextForEmbedding(item.ch.content).replace(/\s+/g, ' ');
      picked.push({
        id: item.ch.id,
        docPath: item.ch.docPath,
        title: item.ch.title,
        heading: item.ch.heading,
        content: item.ch.content,
        snippet: cleanPreview.length > 180 ? cleanPreview.slice(0, 177) + '…' : cleanPreview,
        tokenCount: item.ch.tokenCount,
        score: Number(item.score.toFixed(3)),
        neuralScore: Number(item.neural.toFixed(3)),
        rawCosine: Number(item.rawCos.toFixed(4)),
      });
    }

    const fullCost = Math.max(1, vaultTotalTokens);
    const savedTokens = Math.max(0, fullCost - retrievedTokens);
    const savedPct = vaultTotalTokens > 0 ? Number(((savedTokens / fullCost) * 100).toFixed(1)) : 0;
    const multiplier = retrievedTokens > 0 ? Number((fullCost / retrievedTokens).toFixed(1)) : 1;

    return {
      query: q,
      engine: qVec ? embedderMeta.engine : 'fallback-lexical',
      model: embedderMeta.model,
      chunks: picked,
      metrics: {
        vaultTotalTokens,
        retrievedTokens,
        savedTokens,
        savedPct,
        multiplier,
      },
    };
  }

  // Busca em nível de documento para o Mapa Semântico 3D (agrega melhor chunk + vetor do documento)
  async function searchDocuments(query) {
    const res = await searchChunks(query, { topK: 16, maxTokens: 16000 });
    const byDoc = new Map();
    for (const ch of res.chunks) {
      const prev = byDoc.get(ch.docPath);
      if (!prev || ch.score > prev.score) {
        byDoc.set(ch.docPath, {
          id: ch.docPath,
          title: ch.title,
          score: ch.score,
          heading: ch.heading,
          matchedTerms: ch.heading ? [ch.heading] : [],
        });
      }
    }
    return [...byDoc.values()].sort((a, b) => b.score - a.score);
  }

  // Empacota os trechos recuperados em contexto Markdown pronto para colar/enviar à IA
  async function buildRagContext(query, { topK = 5, maxTokens = 2200 } = {}) {
    const res = await searchChunks(query, { topK, maxTokens });
    const blocks = res.chunks.map((c, idx) => {
      const pct = Math.round(c.score * 100);
      const loc = c.heading ? `${c.title} > ${c.heading}` : c.title;
      return `### [${idx + 1}] ${loc} (${pct}% relevante · ${c.docPath})\n\n${c.content}`;
    });
    const context = blocks.length
      ? `<!-- Contexto recuperado via Vault VectorDB (${res.metrics.retrievedTokens} de ${res.metrics.vaultTotalTokens} tokens · ${res.metrics.savedPct}% economia) -->\n\n${blocks.join('\n\n---\n\n')}\n`
      : '';
    return { ...res, context };
  }

  function getDocumentVectors() {
    const map = new Map();
    for (const [p, doc] of hotDocs) {
      if (doc.vector) map.set(p, doc.vector);
    }
    const savedEngine = getMeta('engine') || embedderMeta.engine || 'onnx-local';
    const savedDims = Number(getMeta('dimensions')) || embedderMeta.dimensions || DEFAULT_DIMS;
    return {
      vectors: map,
      baseline: vaultBaselineCos,
      ready: map.size > 0 && savedEngine !== 'fallback-lexical',
      engine: savedEngine,
      model: getMeta('model') || embedderMeta.model,
      dimensions: savedDims,
    };
  }

  function close() {
    if (db) {
      try { db.close(); } catch {}
      db = null;
    }
  }

  return {
    openVaultDb,
    syncVault,
    searchChunks,
    searchDocuments,
    buildRagContext,
    getDocumentVectors,
    getStatus,
    close,
  };
}

module.exports = {
  createVectorStore,
  chunkMarkdown,
  calibrateNeuralCosine,
  DEFAULT_MODEL,
  MODELS_DIR,
  INDEX_DIR,
};
