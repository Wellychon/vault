#!/usr/bin/env node
// Worker dedicado (processo filho de baixa prioridade) para o banco vetorial SQLite + ONNX 384d.
// Hiberna automaticamente após 2 min ocioso para devolver 100% da RAM (inclusive ~500 MB do ONNX) ao macOS.
const os = require('os');
const { createVectorStore } = require('./vectordb');

// Reduz prioridade de CPU no macOS/Linux para nunca disputar fluidez com a UI
try { os.setPriority(process.pid, 10); } catch {}

const WORKER_IDLE_MS = Math.max(30000, Number(process.env.VAULT_WORKER_IDLE_MS) || 120000);
let idleExitTimer = null;
let inFlight = 0;

function bumpIdleTimer() {
  clearTimeout(idleExitTimer);
  if (inFlight > 0) return;
  idleExitTimer = setTimeout(() => {
    if (inFlight > 0) return;
    try { store.close(); } catch {}
    process.exit(0);
  }, WORKER_IDLE_MS);
  if (idleExitTimer.unref) idleExitTimer.unref();
}

const store = createVectorStore({
  onStatusChange: (status) => {
    if (typeof process.send === 'function') {
      try { process.send({ type: 'status', status }); } catch {}
    }
  },
});

function serializeDocVectors(bundle) {
  const vectors = [];
  for (const [docPath, f32] of bundle.vectors) {
    vectors.push([docPath, Array.from(f32)]);
  }
  return {
    vectors,
    baseline: bundle.baseline,
    ready: bundle.ready,
    engine: bundle.engine,
    model: bundle.model,
    dimensions: bundle.dimensions,
  };
}

process.on('message', async (msg) => {
  if (!msg || !msg.id) return;
  const { id, action, payload = {} } = msg;
  inFlight++;
  clearTimeout(idleExitTimer);
  try {
    let result = null;
    if (action === 'syncVault') {
      result = await store.syncVault(payload.vaultPath, payload.notes || [], payload.opts || {});
      const docBundle = serializeDocVectors(store.getDocumentVectors());
      if (typeof process.send === 'function') {
        try { process.send({ type: 'doc-vectors', bundle: docBundle }); } catch {}
      }
    } else if (action === 'searchChunks') {
      if (payload.vaultPath) await store.openVaultDb(payload.vaultPath);
      result = await store.searchChunks(payload.query, payload.opts || {});
    } else if (action === 'searchDocuments') {
      if (payload.vaultPath) await store.openVaultDb(payload.vaultPath);
      result = await store.searchDocuments(payload.query);
    } else if (action === 'buildRagContext') {
      if (payload.vaultPath) await store.openVaultDb(payload.vaultPath);
      result = await store.buildRagContext(payload.query, payload.opts || {});
    } else if (action === 'getStatus') {
      result = store.getStatus();
    } else if (action === 'getDocumentVectors') {
      if (payload.vaultPath) await store.openVaultDb(payload.vaultPath);
      result = serializeDocVectors(store.getDocumentVectors());
    } else if (action === 'close') {
      store.close();
      result = { ok: true };
    }
    if (typeof process.send === 'function') process.send({ id, ok: true, result });
  } catch (err) {
    if (typeof process.send === 'function') {
      process.send({ id, ok: false, error: err?.message || String(err) });
    }
  } finally {
    inFlight = Math.max(0, inFlight - 1);
    bumpIdleTimer();
  }
});

process.on('disconnect', () => {
  try { store.close(); } catch {}
  process.exit(0);
});

bumpIdleTimer();
