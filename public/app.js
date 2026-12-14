/* Vault — front-end sem framework. */
const $ = (s) => document.querySelector(s);
const nativeApp = window.vaultApp || null;
if (nativeApp?.isElectron || /Electron/.test(navigator.userAgent)) {
  document.documentElement.classList.add('electron');
}

const urlParams = new URLSearchParams(location.search);
const isDetachedWindow = urlParams.get('detached') === '1';
const isStandbyWindow = urlParams.get('standby') === '1';
const isColdLaunch = urlParams.get('cold') === '1';
const initialParamNote = urlParams.get('note') || '';
const HOME_TAB_ID = 'home';
const GRAPH_TAB_ID = 'graph';
let activeGraph = null;

if (isColdLaunch) {
  try {
    const clean = new URL(location.href);
    clean.searchParams.delete('cold');
    history.replaceState(null, '', clean.pathname + clean.search + clean.hash);
  } catch {}
}

const state = {
  name: '',
  vaultPath: '',
  displayPath: '',
  folders: [],
  notes: [],
  byKey: new Map(),
  current: null,
  editing: false,
  open: new Set(),
  tag: null,
  tabs: [],
  activeTabId: null,
  vaults: [],
};

let tabSeq = 1;
let suppressHash = false;
let closingPalette = false;
let closingModal = false;
let initializedView = false;

const nextTabId = () => `tab-${Date.now().toString(36)}-${tabSeq++}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const prefersReducedMotion = () => reducedMotionQuery.matches;

/* ───────── Integrações UI (Lucide, Motion, AutoAnimate, Floating UI, Notyf, View Transitions) ───────── */
function tagTone(name) {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 8;
}

function renderIcons(root = document) {
  if (!window.lucide?.createIcons) return;
  window.lucide.createIcons({
    icons: window.lucide.icons,
    attrs: { 'stroke-width': 1.5, width: 15, height: 15 },
    root,
  });
}

const notifier = window.Notyf
  ? new window.Notyf({ duration: 3800, position: { x: 'right', y: 'bottom' }, dismissible: false, ripple: false })
  : null;

const undoRegistry = new Map();
let undoSeq = 1;

function notify(message, opts = {}) {
  if (!notifier || !message) return;
  try { notifier.dismissAll(); } catch {}
  const { onUndo, undoLabel = 'Desfazer', duration } = opts;
  let html = `<div class="toast-row"><span class="toast-text">${esc(message)}</span>`;
  let undoId = null;
  if (typeof onUndo === 'function') {
    undoId = `u-${undoSeq++}`;
    html += `<button class="toast-undo" type="button" data-undo-id="${undoId}">${esc(undoLabel)}</button>`;
  }
  html += '</div>';
  const toast = notifier.open({
    type: 'success',
    message: html,
    duration: duration || (onUndo ? 5200 : 3800),
  });
  if (undoId) {
    undoRegistry.set(undoId, { run: onUndo, toast });
    setTimeout(() => undoRegistry.delete(undoId), 7000);
  }
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-undo-id]');
  if (!btn) return;
  const entry = undoRegistry.get(btn.dataset.undoId);
  if (!entry) return;
  undoRegistry.delete(btn.dataset.undoId);
  try { notifier?.dismiss(entry.toast); } catch {}
  try {
    await entry.run();
  } catch (err) {
    notify(err.message || 'Não foi possível desfazer');
  }
});

function animateOpenDoc(el) {
  if (!initializedView || !el || prefersReducedMotion() || !window.Motion?.animate) return;
  window.Motion.animate(el, { opacity: [0, 1], y: [5, 0] }, { duration: 0.16, easing: [0.22, 1, 0.36, 1] });
}

const autoAnimControllers = [];
let treeAnimCtrl = null;
function initAutoAnimate() {
  if (typeof window.autoAnimate !== 'function') return;
  const opts = { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
  for (const el of [$('#tree'), $('#tabsList')]) {
    if (!el) continue;
    const ctrl = window.autoAnimate(el, opts);
    if (el.id === 'tree') treeAnimCtrl = ctrl;
    if (prefersReducedMotion()) ctrl.disable();
    autoAnimControllers.push(ctrl);
  }
  reducedMotionQuery.addEventListener('change', (e) => {
    for (const ctrl of autoAnimControllers) e.matches ? ctrl.disable() : ctrl.enable();
  });
}

let hideTooltip = () => {};

function initTooltips() {
  const f = window.FloatingUIDOM;
  if (!f?.computePosition) return;
  const tip = document.createElement('div');
  tip.className = 'ui-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);

  let activeTarget = null;
  let hideTimer = null;

  const show = async (el) => {
    const text = el.dataset.tooltip;
    if (!text) return;
    clearTimeout(hideTimer);
    activeTarget = el;
    tip.textContent = text;
    tip.hidden = false;
    const { x, y } = await f.computePosition(el, tip, {
      placement: 'bottom',
      middleware: [f.offset(6), f.flip(), f.shift({ padding: 8 })],
    });
    if (activeTarget !== el) return;
    tip.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    tip.classList.add('visible');
  };

  const hide = () => {
    activeTarget = null;
    tip.classList.remove('visible');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!activeTarget) tip.hidden = true; }, 120);
  };
  hideTooltip = hide;

  document.addEventListener('pointerover', (e) => {
    const el = e.target.closest('[data-tooltip]');
    if (el && el !== activeTarget) show(el);
  });
  document.addEventListener('pointerout', (e) => {
    if (!activeTarget) return;
    const related = e.relatedTarget?.closest?.('[data-tooltip]');
    if (related !== activeTarget) hide();
  });
  document.addEventListener('focusin', (e) => {
    const el = e.target.closest('[data-tooltip]');
    if (el) show(el);
  });
  document.addEventListener('focusout', (e) => {
    if (activeTarget && e.target.closest('[data-tooltip]') === activeTarget) hide();
  });
  document.addEventListener('pointerdown', hide);
  document.addEventListener('keydown', hide);
}

function animateOverlayOpen(backdrop, box, listSelector) {
  backdrop.hidden = false;
  if (prefersReducedMotion() || !window.Motion?.animate) return;
  const { animate, stagger } = window.Motion;
  animate(backdrop, { opacity: [0, 1] }, { duration: 0.11 });
  animate(box, { opacity: [0, 1], scale: [0.97, 1], y: [6, 0] }, { type: 'spring', stiffness: 640, damping: 36 });
  if (listSelector) {
    const items = backdrop.querySelectorAll(listSelector);
    if (items.length) {
      animate(items, { opacity: [0, 1], y: [4, 0] }, { duration: 0.13, delay: stagger(0.01) });
    }
  }
}

async function animateOverlayClose(backdrop, box) {
  hideTooltip();
  if (backdrop.hidden) return;
  if (prefersReducedMotion() || !window.Motion?.animate) {
    backdrop.hidden = true;
    return;
  }
  const { animate } = window.Motion;
  const a1 = animate(box, { opacity: 0, scale: 0.96, y: 8 }, { duration: 0.12 });
  const a2 = animate(backdrop, { opacity: 0 }, { duration: 0.12 });
  await Promise.all([a1.finished, a2.finished]).catch(() => {});
  backdrop.hidden = true;
  backdrop.style.opacity = '';
  box.style.opacity = '';
  box.style.transform = '';
}

/* ───────── API ───────── */
async function api(path, opts) {
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || r.statusText);
  return data;
}
const put = (method, path, content) =>
  api('/api/note', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, content }),
  });

async function loadVault() {
  const data = await api('/api/vault');
  state.name = data.name;
  state.vaultPath = data.path || data.name;
  state.displayPath = data.displayPath || data.path || '';
  state.folders = Array.isArray(data.folders) ? data.folders : [];
  state.notes = data.notes;
  state.byKey = new Map();
  for (const n of state.notes) {
    state.byKey.set(n.path.replace(/\.md$/i, '').toLowerCase(), n);
    if (!state.byKey.has(n.title.toLowerCase())) state.byKey.set(n.title.toLowerCase(), n);
  }
  $('#vaultName').textContent = state.name;
  $('#vaultSwitchName').textContent = state.name;
  document.title = state.name;
}

const resolveLink = (name) => state.byKey.get(name.toLowerCase().replace(/\.md$/i, ''));

/* ───────── Preview de Carregamento (Skeleton) ───────── */
function showLoadingPreview() {
  $('#app').classList.add('is-loading');
  $('#tree').innerHTML = `<div class="skel-tree" aria-hidden="true">
    <span class="skel-bar" style="width: 68%"></span>
    <span class="skel-bar bright" style="width: 86%"></span>
    <span class="skel-bar" style="width: 58%"></span>
    <span class="skel-bar" style="width: 78%"></span>
    <span class="skel-bar" style="width: 48%"></span>
  </div>`;
  $('#topbar').classList.add('empty-bar');
  $('#page').classList.remove('is-home');
  $('#page').innerHTML = `<div class="inner">
    <div class="skel-page" aria-hidden="true">
      <div class="skel-title"></div>
      <div class="skel-line" style="width: 92%"></div>
      <div class="skel-line" style="width: 84%"></div>
      <div class="skel-line" style="width: 89%"></div>
      <div class="skel-line" style="width: 64%"></div>
    </div>
  </div>`;
}

function clearLoadingState() {
  $('#app').classList.remove('is-loading');
}

/* ───────── Persistência local ───────── */
function storageKey(kind) {
  return `vault:${kind}:${state.vaultPath}`;
}

function saveTabsState() {
  if (isDetachedWindow) return;
  try {
    localStorage.setItem(storageKey('tabs'), JSON.stringify({
      tabs: state.tabs.map((t) => ({ path: t.path })),
      activeSpecial: state.activeTabId === HOME_TAB_ID || state.activeTabId === GRAPH_TAB_ID ? state.activeTabId : null,
      activeIndex: Math.max(0, state.tabs.findIndex((t) => t.id === state.activeTabId)),
    }));
  } catch {}
}

function restoreTabsState() {
  if (isDetachedWindow) {
    const id = nextTabId();
    const validInitial = initialParamNote && state.notes.some((n) => n.path === initialParamNote) ? initialParamNote : null;
    state.tabs = [{ id, path: validInitial }];
    state.activeTabId = id;
    return;
  }
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey('tabs')) || 'null');
    if (raw && Array.isArray(raw.tabs)) {
      const valid = raw.tabs
        .filter((t) => t.path === null || state.notes.some((n) => n.path === t.path))
        .map((t) => ({ id: nextTabId(), path: t.path }));
      state.tabs = valid;
      if (raw.activeSpecial === GRAPH_TAB_ID) {
        state.activeTabId = GRAPH_TAB_ID;
        return;
      }
      if (raw.activeSpecial === HOME_TAB_ID || raw.activeIsHome || !valid.length) {
        state.activeTabId = HOME_TAB_ID;
        return;
      }
      const idx = Math.min(Math.max(0, raw.activeIndex || 0), valid.length - 1);
      state.activeTabId = valid[idx].id;
      return;
    }
  } catch {}
  state.tabs = [];
  state.activeTabId = HOME_TAB_ID;
}

function saveOpenFolders() {
  try {
    localStorage.setItem(storageKey('folders'), JSON.stringify([...state.open]));
  } catch {}
}

function restoreOpenFolders() {
  state.open = new Set();
  try {
    const arr = JSON.parse(localStorage.getItem(storageKey('folders')) || '[]');
    if (Array.isArray(arr)) arr.forEach((k) => state.open.add(k));
  } catch {}
}

function setTagColors(enabled, persist = true) {
  document.documentElement.classList.toggle('tag-colors', enabled);
  if (persist) {
    try { localStorage.setItem('vault:tag-colors', enabled ? '1' : '0'); } catch {}
  }
  window.dispatchEvent(new Event('vault:tag-colors-change'));
}

function toggleTagColors() {
  const next = !document.documentElement.classList.contains('tag-colors');
  setTagColors(next);
  notify(next ? 'Cores nas tags ativadas' : 'Tags em grafite neutro');
}

function toggleIntroSound() {
  if (!window.VaultIntro) return;
  const next = !window.VaultIntro.isSoundEnabled();
  window.VaultIntro.setSoundEnabled(next);
  notify(next ? 'Som de abertura ativado' : 'Som de abertura silenciado');
}

function replayIntro() {
  if (!window.VaultIntro) return;
  if (prefersReducedMotion()) {
    notify('Movimento reduzido está ativo no sistema');
    return;
  }
  window.VaultIntro.play();
}

function initTagColors() {
  const saved = localStorage.getItem('vault:tag-colors');
  setTagColors(saved === '1', false);
  window.addEventListener('storage', (e) => {
    if (e.key === 'vault:tag-colors') {
      setTagColors(e.newValue === '1', false);
    }
  });
}

/* ───────── Modo Leitura Ultra-Wide + Quiet ao parar o mouse ───────── */
const IDLE_QUIET_MS = 1800;
let idleQuietTimer = null;
let lastMouseY = 999;

function updateWideButton() {
  const btn = $('#wideModeBtn');
  if (!btn) return;
  const active = $('#app').classList.contains('ultra-wide');
  btn.classList.toggle('is-active', active);
  btn.setAttribute('aria-pressed', String(active));
  btn.dataset.tooltip = active
    ? 'Modo leitura ultra-wide ativo (⌘⇧L) — clique para largura padrão'
    : 'Ativar modo leitura ultra-wide (⌘⇧L)';
}

function wakeChrome() {
  clearTimeout(idleQuietTimer);
  $('#app').classList.remove('is-idle');
  scheduleIdleQuiet();
}

function canGoQuiet() {
  const appEl = $('#app');
  if (!appEl.classList.contains('ultra-wide')) return false;
  if (!state.current) return false; // Só oculta chrome quando está lendo/escrevendo uma nota
  if (appEl.classList.contains('sidebar-peek')) return false;
  if (!$('#palette').hidden || !$('#vaultModal').hidden || !$('#vaultPopover').hidden || !$('#appCtxMenu').hidden) return false;
  if (document.querySelector('.ctx-menu:not([hidden]), .slash-menu:not([hidden]), .editor-bubble:not([hidden])')) return false;
  if (lastMouseY <= 56) return false; // Mantém guias visíveis enquanto o cursor está na barra de guias
  return true;
}

function scheduleIdleQuiet() {
  clearTimeout(idleQuietTimer);
  if (!$('#app').classList.contains('ultra-wide')) return;
  idleQuietTimer = setTimeout(() => {
    if (canGoQuiet()) $('#app').classList.add('is-idle');
  }, IDLE_QUIET_MS);
}

function setUltraWide(enabled, persist = true) {
  $('#app').classList.toggle('ultra-wide', enabled);
  if (!enabled) {
    clearTimeout(idleQuietTimer);
    $('#app').classList.remove('is-idle');
  } else {
    scheduleIdleQuiet();
  }
  updateWideButton();
  if (persist) {
    try { localStorage.setItem('vault:ultra-wide', enabled ? '1' : '0'); } catch {}
  }
}

function toggleUltraWide() {
  const next = !$('#app').classList.contains('ultra-wide');
  setUltraWide(next);
  notify(next ? 'Modo leitura ultra-wide ativado' : 'Largura de leitura padrão');
}

function initUltraWide() {
  // Padrão desligado (largura normal); liga apenas quando ativado pelo usuário
  const saved = localStorage.getItem('vault:ultra-wide');
  setUltraWide(saved === '1', false);

  let lastX = -1;
  let lastY = -1;
  window.addEventListener('pointermove', (e) => {
    lastMouseY = e.clientY;
    if (Math.abs(e.clientX - lastX) < 3 && Math.abs(e.clientY - lastY) < 3) return;
    lastX = e.clientX;
    lastY = e.clientY;
    wakeChrome();
  }, { passive: true });

  window.addEventListener('pointerdown', wakeChrome, { passive: true });
  $('#tabbar')?.addEventListener('mouseenter', wakeChrome);
}

/* ───────── Sidebar Retrátil Automática + Fixar Interno ───────── */
const SIDEBAR_TRIGGER_X = 34; // Sensibilidade ("sentido aranha") na margem esquerda
const SIDEBAR_KEEP_X = 284;   // Largura fixa (10px margem + 256px barra + 18px folga) — nunca usa rect animado
const PEEK_OPEN_DELAY = 80;
const PEEK_CLOSE_DELAY = 380; // Time count ao tirar a seta antes de fechar
const PEEK_REOPEN_COOLDOWN = 650; // Time count após fechar antes de poder reabrir

let openPeekTimer = null;
let closePeekTimer = null;
let reopenLockUntil = 0;
let requireExitBeforeReopen = false;

function isNarrow() {
  return window.innerWidth <= 760;
}

function updatePinButton() {
  const btn = $('#pinSidebarBtn');
  if (!btn) return;
  const pinned = !$('#app').classList.contains('sidebar-collapsed');
  btn.classList.toggle('is-pinned', pinned);
  btn.dataset.tooltip = pinned
    ? 'Desafixar barra lateral (retrátil automático) (⌘\\)'
    : 'Fixar barra lateral (⌘\\)';
  btn.setAttribute('aria-pressed', String(pinned));
}

function clearPeekTimers() {
  clearTimeout(openPeekTimer);
  openPeekTimer = null;
  clearTimeout(closePeekTimer);
  closePeekTimer = null;
}

function closeSidebarPeekNow({ applyCooldown = true } = {}) {
  clearPeekTimers();
  const appEl = $('#app');
  if (!appEl.classList.contains('sidebar-peek')) return;
  appEl.classList.remove('sidebar-peek');
  if (applyCooldown) reopenLockUntil = Date.now() + PEEK_REOPEN_COOLDOWN;
}

function setSidebarCollapsed(collapsed, persist = true) {
  clearPeekTimers();
  if (collapsed) {
    closeVaultPopover();
    reopenLockUntil = Date.now() + PEEK_REOPEN_COOLDOWN;
    requireExitBeforeReopen = true;
  } else {
    requireExitBeforeReopen = false;
    reopenLockUntil = 0;
  }
  $('#app').classList.remove('sidebar-peek');
  $('#app').classList.toggle('sidebar-collapsed', collapsed);
  updatePinButton();
  if (persist && !isNarrow() && !isDetachedWindow) {
    try { localStorage.setItem('vault:sidebar-collapsed', collapsed ? '1' : '0'); } catch {}
  }
}

function toggleSidebar() {
  const collapsed = $('#app').classList.contains('sidebar-collapsed');
  setSidebarCollapsed(!collapsed);
}

function scheduleOpenSidebarPeek() {
  clearTimeout(closePeekTimer);
  closePeekTimer = null;
  if (openPeekTimer) return;
  openPeekTimer = setTimeout(() => {
    openPeekTimer = null;
    if (isNarrow() || !$('#app').classList.contains('sidebar-collapsed')) return;
    if (Date.now() < reopenLockUntil) return;
    $('#app').classList.add('sidebar-peek');
  }, PEEK_OPEN_DELAY);
}

function scheduleCloseSidebarPeek(delay = PEEK_CLOSE_DELAY) {
  clearTimeout(openPeekTimer);
  openPeekTimer = null;
  if (closePeekTimer) return;
  closePeekTimer = setTimeout(() => {
    closePeekTimer = null;
    if (!$('#vaultPopover').hidden || !$('#appCtxMenu').hidden) return;
    closeSidebarPeekNow({ applyCooldown: true });
  }, delay);
}

function initSidebar() {
  if (isNarrow() || isDetachedWindow) {
    setSidebarCollapsed(true, false);
  } else {
    const saved = localStorage.getItem('vault:sidebar-collapsed');
    setSidebarCollapsed(saved === '1', false);
  }
  requireExitBeforeReopen = false;
  reopenLockUntil = 0;

  // Controle por coordenadas fixas + time count de fechamento/reabertura (sem piscar)
  window.addEventListener('pointermove', (e) => {
    if (isNarrow()) return;
    const appEl = $('#app');
    if (!appEl.classList.contains('sidebar-collapsed')) return;
    if (e.buttons !== 0) return;

    const isPeek = appEl.classList.contains('sidebar-peek');
    const minY = document.documentElement.classList.contains('electron') ? 44 : 0;

    if (requireExitBeforeReopen) {
      if (e.clientX > SIDEBAR_KEEP_X) requireExitBeforeReopen = false;
      return;
    }

    if (!isPeek) {
      if (Date.now() < reopenLockUntil) return;
      if (e.clientX >= 0 && e.clientX <= SIDEBAR_TRIGGER_X && e.clientY >= minY) {
        scheduleOpenSidebarPeek();
      } else {
        clearTimeout(openPeekTimer);
        openPeekTimer = null;
      }
      return;
    }

    // Enquanto aberta em peek: zona fixa (0..284px) evita qualquer piscada durante o slide
    const insideKeepZone = e.clientX >= 0 && e.clientX <= SIDEBAR_KEEP_X && e.clientY >= 0;
    if (insideKeepZone) {
      clearTimeout(closePeekTimer);
      closePeekTimer = null;
    } else {
      scheduleCloseSidebarPeek(PEEK_CLOSE_DELAY);
    }
  }, { passive: true });

  // Ao tirar a seta da janela do app ou trocar de janela no Mac: nunca fica travada aberta
  document.documentElement.addEventListener('mouseleave', () => {
    clearTimeout(openPeekTimer);
    openPeekTimer = null;
    if ($('#app').classList.contains('sidebar-peek')) {
      scheduleCloseSidebarPeek(PEEK_CLOSE_DELAY);
    }
  });

  window.addEventListener('blur', () => {
    if (!$('#vaultPopover').hidden) closeVaultPopover();
    closeSidebarPeekNow({ applyCooldown: false });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) closeSidebarPeekNow({ applyCooldown: false });
  });
}

/* ───────── Markdown ───────── */
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function fileUrl(src, notePath) {
  if (/^(https?:|data:|\/)/.test(src)) return src;
  const dir = notePath.includes('/') ? notePath.slice(0, notePath.lastIndexOf('/') + 1) : '';
  return '/files/' + encodeURI(dir + src);
}

function inline(src, notePath) {
  const stash = [];
  const keep = (html) => `\u0000${stash.push(html) - 1}\u0000`;
  let s = src.replace(/`([^`]+)`/g, (_, c) => keep(`<code>${esc(c)}</code>`));
  s = esc(s);

  s = s.replace(/!\[\[([^\]]+)\]\]/g, (_, f) => keep(`<img src="${fileUrl(f.split('|')[0], notePath)}" alt="">`));
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, u) => keep(`<img src="${fileUrl(u, notePath)}" alt="${a}">`));
  s = s.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, name, alias) => {
    const target = resolveLink(name.trim());
    const label = alias || name;
    return keep(target
      ? `<a class="wikilink" data-open="${esc(target.path)}" href="#/${encodeURI(target.path)}">${label}</a>`
      : `<a class="wikilink missing" data-new="${esc(name.trim())}">${label}</a>`);
  });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => keep(`<a href="${u}" target="_blank" rel="noopener">${t}</a>`));
  s = s.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<strong>${a || b}</strong>`);
  s = s.replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  s = s.replace(/(^|[\s(])_([^_\s][^_]*)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/(^|\s)#([\p{L}][\p{L}\p{N}_/-]*)/gu, (_, sp, t) => `${sp}<span class="tag" data-tag="${t}" data-tag-tone="${tagTone(t)}">#${t}</span>`);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[i]);
}

function render(md, notePath) {
  const lines = md.replace(/\r/g, '').split('\n');
  const out = [];
  let i = 0;

  const isBlockStart = (l) => /^(#{1,6}\s|>|```|\s*([-*+]|\d+\.)\s|---+\s*$|\|)/.test(l);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (/^```/.test(line)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }
    let m = line.match(/^(#{1,6})\s+(.*)$/);
    if (m) { out.push(`<h${m[1].length}>${inline(m[2], notePath)}</h${m[1].length}>`); i++; continue; }
    if (/^---+\s*$|^\*\*\*+\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (/^>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${render(buf.join('\n'), notePath)}</blockquote>`);
      continue;
    }
    if (/^\|/.test(line) && /^\|?\s*:?-+/.test(lines[i + 1] || '')) {
      const cells = (l) => l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c, notePath)}</th>`).join('')}</tr></thead><tbody>${
        rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, notePath)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (/^\s*([-*+]|\d+\.)\s/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s/.test(lines[i])) {
        const mm = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
        items.push({ depth: Math.floor(mm[1].replace(/\t/g, '  ').length / 2), ordered: /\d/.test(mm[2]), text: mm[3] });
        i++;
      }
      out.push(renderList(items, notePath));
      continue;
    }
    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++]);
    out.push(`<p>${inline(buf.join('\n').replace(/\n/g, '<br>'), notePath)}</p>`);
  }
  return out.join('\n');
}

function renderList(items, notePath) {
  let pos = 0;
  const build = (depth) => {
    const ordered = items[pos].ordered;
    const tasks = /^\[[ xX]\]\s/.test(items[pos].text);
    let html = `<${ordered ? 'ol' : 'ul'}${tasks ? ' class="tasks"' : ''}>`;
    while (pos < items.length && items[pos].depth >= depth) {
      if (items[pos].depth > depth) { html += build(items[pos].depth); continue; }
      const t = items[pos++].text;
      const task = t.match(/^\[([ xX])\]\s+(.*)$/);
      let li = task
        ? `<li class="${task[1] === ' ' ? '' : 'done'}"><i class="box ${task[1] === ' ' ? '' : 'done'}"></i><span>${inline(task[2], notePath)}</span>`
        : `<li>${inline(t, notePath)}`;
      if (pos < items.length && items[pos].depth > depth) li += build(items[pos].depth);
      html += li + '</li>';
    }
    return html + `</${ordered ? 'ol' : 'ul'}>`;
  };
  return build(items[0].depth);
}

/* ───────── Árvore ───────── */
function buildTree(notes, folders = []) {
  const root = { folders: {}, notes: [] };
  for (const f of folders) {
    let node = root;
    for (const p of f.split('/').filter(Boolean)) {
      node = node.folders[p] ??= { folders: {}, notes: [] };
    }
  }
  for (const n of notes) {
    const parts = n.path.split('/');
    let node = root;
    for (const p of parts.slice(0, -1)) node = node.folders[p] ??= { folders: {}, notes: [] };
    node.notes.push(n);
  }
  return root;
}

function syncActiveTreeRow(activePath) {
  const el = $('#tree');
  if (!el) return;
  el.querySelectorAll('.note-row').forEach((row) => {
    row.classList.toggle('active', row.dataset.notePath === activePath);
  });
  if (!activePath) return;
  const parts = activePath.split('/').slice(0, -1);
  let acc = '';
  for (const p of parts) {
    acc = acc ? `${acc}/${p}` : p;
    state.open.add(acc);
    const folderEl = el.querySelector(`.folder[data-folder-key="${CSS.escape(acc)}"]`);
    if (folderEl) folderEl.classList.add('open');
  }
}

function renderTree() {
  const el = $('#tree');
  // Pausa AutoAnimate durante reconstruções em massa / cofres maiores para zero travamento de layout
  if (treeAnimCtrl) {
    if (prefersReducedMotion() || state.notes.length > 35) treeAnimCtrl.disable();
    else treeAnimCtrl.enable();
  }
  el.innerHTML = '';
  const active = state.current?.path;

  if (state.tag) {
    const list = state.notes.filter((n) => n.tags.includes(state.tag));
    const head = document.createElement('div');
    head.className = 'row folder-row';
    head.innerHTML = `<span class="label">#${esc(state.tag)} — limpar ✕</span>`;
    head.onclick = () => { state.tag = null; renderTree(); };
    el.append(head, ...list.map((n) => noteRow(n, active)));
    return;
  }

  const draw = (node, parent, prefix) => {
    for (const name of Object.keys(node.folders).sort((a, b) => a.localeCompare(b, 'pt'))) {
      const key = prefix + name;
      const wrap = document.createElement('div');
      wrap.className = 'folder' + (state.open.has(key) ? ' open' : '');
      wrap.dataset.folderKey = key;

      let enterTimer = null;
      let leaveTimer = null;
      wrap.addEventListener('mouseenter', () => {
        clearTimeout(leaveTimer);
        if (wrap.classList.contains('open')) return;
        enterTimer = setTimeout(() => wrap.classList.add('hover-open'), 90);
      });
      wrap.addEventListener('mouseleave', () => {
        clearTimeout(enterTimer);
        leaveTimer = setTimeout(() => wrap.classList.remove('hover-open'), 260);
      });

      const row = document.createElement('div');
      row.className = 'row folder-row';
      row.dataset.folderKey = key;
      row.innerHTML = `<span class="chev"><i data-lucide="chevron-right"></i></span><span class="label">${esc(name)}</span>`;
      row.onclick = () => {
        const nextOpen = !state.open.has(key);
        nextOpen ? state.open.add(key) : state.open.delete(key);
        wrap.classList.toggle('open', nextOpen);
        wrap.classList.remove('hover-open');
        saveOpenFolders();
      };
      const kids = document.createElement('div');
      kids.className = 'children';
      const inner = document.createElement('div');
      inner.className = 'children-inner';
      kids.append(inner);
      wrap.append(row, kids);
      parent.append(wrap);
      draw(node.folders[name], inner, key + '/');
    }
    for (const n of node.notes.sort((a, b) => a.title.localeCompare(b.title, 'pt'))) parent.append(noteRow(n, active));
  };
  draw(buildTree(state.notes, state.folders), el, '');
  renderIcons(el);
}

function noteRow(n, active) {
  const row = document.createElement('div');
  row.className = 'row note-row' + (n.path === active ? ' active' : '');
  row.dataset.notePath = n.path;
  row.innerHTML = `<span class="label">${esc(n.title)}</span>`;
  row.onclick = (e) => {
    openNoteInTab(n.path, { forceNew: e.metaKey || e.ctrlKey });
    if (isNarrow()) setSidebarCollapsed(true, false);
  };
  return row;
}

function renderTags() {
  const counts = {};
  state.notes.forEach((n) => n.tags.forEach((t) => (counts[t] = (counts[t] || 0) + 1)));
  $('#tagsBox').innerHTML = Object.keys(counts)
    .sort()
    .map((t) => `<span class="tag-chip" data-tag="${esc(t)}" data-tag-tone="${tagTone(t)}">#${esc(t)}</span>`)
    .join('');
}

/* ───────── Guias (Tabs) no Topo ───────── */
function activeTab() {
  return state.tabs.find((t) => t.id === state.activeTabId) || state.tabs[0] || null;
}

function tabTitle(tab) {
  if (!tab.path) return 'Nova guia';
  const note = state.notes.find((n) => n.path === tab.path);
  return note ? note.title : tab.path.split('/').pop().replace(/\.md$/i, '');
}

function renderTabs() {
  const homeBtn = $('#homeTabBtn');
  if (homeBtn) {
    const isHome = state.activeTabId === HOME_TAB_ID;
    homeBtn.classList.toggle('active', isHome);
    homeBtn.setAttribute('aria-selected', String(isHome));
  }
  const graphBtn = $('#graphTabBtn');
  if (graphBtn) {
    const isGraph = state.activeTabId === GRAPH_TAB_ID;
    graphBtn.classList.toggle('active', isGraph);
    graphBtn.setAttribute('aria-selected', String(isGraph));
  }

  const box = $('#tabsList');
  const existing = new Map([...box.querySelectorAll('.tab[data-tab-id]')].map((el) => [el.dataset.tabId, el]));
  const wantedIds = new Set(state.tabs.map((t) => t.id));

  for (const [id, el] of existing) {
    if (!wantedIds.has(id)) el.remove();
  }

  state.tabs.forEach((t, idx) => {
    const isActive = t.id === state.activeTabId;
    const title = tabTitle(t);
    let el = existing.get(t.id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'tab';
      el.setAttribute('role', 'tab');
      el.dataset.tabId = t.id;
      el.innerHTML = `<span class="tab-title"></span><button class="tab-close" data-close-tab="${t.id}" data-tooltip="Fechar guia (⌘W)" aria-label="Fechar guia"><i data-lucide="x"></i></button>`;
      renderIcons(el);
    }
    el.classList.toggle('active', isActive);
    el.setAttribute('aria-selected', String(isActive));
    el.title = t.path || 'Nova guia';
    const titleEl = el.querySelector('.tab-title');
    if (titleEl && titleEl.textContent !== title) titleEl.textContent = title;

    const currentAtIdx = box.children[idx];
    if (currentAtIdx !== el) box.insertBefore(el, currentAtIdx || null);
  });

  const activeEl = box.querySelector('.tab.active');
  if (activeEl) activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function syncHash(notePath) {
  const target = notePath ? '#/' + encodeURI(notePath) : '';
  if (location.hash === target) return;
  suppressHash = true;
  history.replaceState(null, '', target || location.pathname + location.search);
  setTimeout(() => { suppressHash = false; }, 0);
}

let editor = null;

async function flushCurrentEdit() {
  if (editor) await editor.flushSave().catch(() => {});
}

async function openHomeDashboard() {
  await flushCurrentEdit();
  state.activeTabId = HOME_TAB_ID;
  saveTabsState();
  syncHash(null);
  renderTabs();
  await showHomeDashboard();
  initializedView = true;
}

async function openGraphView() {
  await flushCurrentEdit();
  state.activeTabId = GRAPH_TAB_ID;
  saveTabsState();
  syncHash(null);
  renderTabs();
  await showGraphView();
  initializedView = true;
}

async function activateTab(id) {
  if (id === HOME_TAB_ID) return openHomeDashboard();
  if (id === GRAPH_TAB_ID) return openGraphView();
  await flushCurrentEdit();
  const tab = state.tabs.find((t) => t.id === id);
  if (!tab) return openHomeDashboard();
  state.activeTabId = tab.id;
  saveTabsState();
  syncHash(tab.path);
  renderTabs();
  if (tab.path && state.notes.some((n) => n.path === tab.path)) {
    showNote(tab.path);
  } else {
    tab.path = null;
    showHome();
  }
  initializedView = true;
}

async function openNoteInTab(notePath, { forceNew = false } = {}) {
  await flushCurrentEdit();

  if (!forceNew) {
    const existing = state.tabs.find((t) => t.path === notePath);
    if (existing) return activateTab(existing.id);

    const cur = (state.activeTabId === HOME_TAB_ID || state.activeTabId === GRAPH_TAB_ID) ? null : activeTab();
    if (cur && cur.path === null) {
      cur.path = notePath;
      return activateTab(cur.id);
    }
  }

  const tab = { id: nextTabId(), path: notePath };
  state.tabs.push(tab);
  return activateTab(tab.id);
}

async function newEmptyTab() {
  await flushCurrentEdit();
  const cur = (state.activeTabId === HOME_TAB_ID || state.activeTabId === GRAPH_TAB_ID) ? null : activeTab();
  if (cur && cur.path === null) {
    return activateTab(cur.id);
  }
  const tab = { id: nextTabId(), path: null };
  state.tabs.push(tab);
  return activateTab(tab.id);
}

async function closeTab(id = state.activeTabId) {
  if (id === HOME_TAB_ID || id === GRAPH_TAB_ID) return;
  const idx = state.tabs.findIndex((t) => t.id === id);
  if (idx < 0) return;
  if (id === state.activeTabId) {
    await flushCurrentEdit();
  }
  state.tabs.splice(idx, 1);
  if (!state.tabs.length) {
    if (isDetachedWindow && nativeApp?.closeCurrentWindow) {
      nativeApp.closeCurrentWindow();
      return;
    }
    return openHomeDashboard();
  }
  if (id === state.activeTabId) {
    const next = state.tabs[Math.min(idx, state.tabs.length - 1)];
    return activateTab(next.id);
  }
  saveTabsState();
  renderTabs();
}

async function detachTabToWindow(tab, screenX, screenY) {
  if (!tab) return;
  await flushCurrentEdit();
  if (nativeApp?.detachTab) {
    await nativeApp.detachTab({ notePath: tab.path, screenX, screenY });
    if (tab.id) await closeTab(tab.id);
    return;
  }
  const params = new URLSearchParams({ detached: '1' });
  if (tab.path) params.set('note', tab.path);
  const left = typeof screenX === 'number' ? Math.max(0, Math.round(screenX - 420)) : 120;
  const top = typeof screenY === 'number' ? Math.max(0, Math.round(screenY - 24)) : 120;
  window.open(`${location.pathname}?${params.toString()}`, '_blank', `width=980,height=700,left=${left},top=${top}`);
  if (tab.id) await closeTab(tab.id);
}

/* ───────── Arrastar Guias (reordenar e soltar em nova janela pelo Mac) ───────── */
function initTabDragging() {
  const list = $('#tabsList');
  const ghost = $('#tabDragGhost');
  let drag = null;

  list.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('[data-close-tab]')) return;
    const tabEl = e.target.closest('.tab[data-tab-id]');
    if (!tabEl) return;
    const tab = state.tabs.find((t) => t.id === tabEl.dataset.tabId);
    if (!tab) return;
    drag = {
      tab,
      tabEl,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      detached: false,
      pointerId: e.pointerId,
    };
  });

  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 7) return;
      drag.moved = true;
      drag.tabEl.classList.add('is-dragging');
      document.body.style.userSelect = 'none';
    }

    const barRect = $('#tabbar').getBoundingClientRect();
    const outVert = e.clientY > barRect.bottom + 34 || e.clientY < barRect.top - 24;
    const outHoriz = e.clientX < 4 || e.clientX > window.innerWidth - 4;
    drag.detached = outVert || outHoriz;

    if (drag.detached) {
      ghost.innerHTML = `<span>${esc(tabTitle(drag.tab))}</span><span class="ghost-hint">Solte para abrir em janela</span>`;
      ghost.hidden = false;
      ghost.style.transform = `translate3d(${Math.round(e.clientX + 12)}px, ${Math.round(e.clientY + 12)}px, 0)`;
    } else {
      ghost.hidden = true;
      // Reordena guias horizontalmente
      const siblings = [...list.querySelectorAll('.tab[data-tab-id]')];
      for (const sib of siblings) {
        if (sib === drag.tabEl) continue;
        const r = sib.getBoundingClientRect();
        if (e.clientX >= r.left && e.clientX <= r.right) {
          const fromIdx = state.tabs.findIndex((t) => t.id === drag.tab.id);
          const toIdx = state.tabs.findIndex((t) => t.id === sib.dataset.tabId);
          if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
            const [item] = state.tabs.splice(fromIdx, 1);
            state.tabs.splice(toIdx, 0, item);
            saveTabsState();
            renderTabs();
          }
          break;
        }
      }
    }
  });

  const finishDrag = async (e) => {
    if (!drag) return;
    const cur = drag;
    drag = null;
    cur.tabEl.classList.remove('is-dragging');
    ghost.hidden = true;
    document.body.style.userSelect = '';

    if (cur.moved) {
      // Evita disparo de clique acidental após arrastar
      list._justDraggedUntil = Date.now() + 180;
      if (cur.detached) {
        await detachTabToWindow(cur.tab, e.screenX, e.screenY);
      }
    }
  };

  window.addEventListener('pointerup', finishDrag);
  window.addEventListener('pointercancel', finishDrag);
}

/* ───────── Página ───────── */
const fmtDate = (ms) => new Date(ms).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });

function setPage(html, { home = false, dashboard = false, graph = false } = {}) {
  if (activeGraph) {
    activeGraph.destroy();
    activeGraph = null;
  }
  const page = $('#page');
  page.classList.toggle('is-home', home);
  page.classList.toggle('is-dashboard', dashboard);
  page.classList.toggle('is-graph', graph);
  page.innerHTML = `<div class="inner">${html}</div>`;
  page.scrollTop = 0;
}

async function showGraphView() {
  if (editor) editor.unmount();
  state.current = null;
  $('#app').classList.remove('is-idle');
  $('#topbar').classList.add('empty-bar');
  $('#crumbs').textContent = '';
  $('#status').textContent = '';
  $('#scrollTopBtn').hidden = true;

  const data = await api('/api/graph').catch(() => ({ nodes: [], edges: [], layers: {} }));
  if (state.activeTabId !== GRAPH_TAB_ID) return;

  setPage('', { graph: true });
  const inner = $('#page > .inner');
  if (window.VaultGraph) {
    activeGraph = window.VaultGraph.mount(inner, data, {
      tagTone,
      renderIcons,
      notify,
      prefersReducedMotion,
      getVectorStatus: () => state.vectorStatus,
      onReindexVector: () => api('/api/vector/reindex', { method: 'POST' }),
      onRefreshGraph: (fresh = false) => api(fresh ? '/api/graph?fresh=1' : '/api/graph'),
      onSearchGraph: (q) => api('/api/graph/search?q=' + encodeURIComponent(q)),
      onOpenNote: (notePath) => openNoteInTab(notePath),
    });
  }
  syncActiveTreeRow(null);
}

const fmtShortDate = (ms) => new Date(ms).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace(/\.$/, '');

function fmtRelativeTime(ms) {
  const diff = Math.max(0, Date.now() - ms);
  const min = Math.floor(diff / 60000);
  if (min < 2) return 'agora';
  if (min < 60) return `${min} min`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'ontem';
  if (days < 7) return `${days}d`;
  return fmtShortDate(ms);
}

async function openRecentAcrossVaults(vaultPath, notePath) {
  if (vaultPath && vaultPath !== state.vaultPath) {
    await switchToVault(vaultPath, { openNotePath: notePath });
    return;
  }
  await openNoteInTab(notePath);
}

async function showHomeDashboard({ silent = false } = {}) {
  if (editor) editor.unmount();
  state.current = null;
  state.currentRaw = '';
  $('#app').classList.remove('is-idle');
  $('#topbar').classList.add('empty-bar');
  $('#crumbs').textContent = '';
  $('#status').textContent = '';
  $('#scrollTopBtn').hidden = true;

  const prevScroll = silent ? $('#page').scrollTop : 0;

  const [vaultsRes, recentsRes] = await Promise.all([
    api('/api/vaults').catch(() => ({ vaults: state.vaults })),
    api('/api/recents?limit=8').catch(() => ({ recents: [] })),
  ]);

  if (state.activeTabId !== HOME_TAB_ID) return;

  const vaults = vaultsRes.vaults || [];
  state.vaults = vaults;
  const recents = recentsRes.recents || [];
  const multiVault = vaults.length > 1;

  setPage(`<div class="home-dash">
    <section class="home-top">
      <h1 class="home-title">Seus cofres</h1>
      <button class="home-pill-btn" data-action="import-folder">
        <i data-lucide="folder-plus"></i>
        <span>Importar pasta</span>
      </button>
    </section>

    <section class="vault-grid">
      ${vaults.map((v) => {
        const countText = v.exists
          ? `${v.noteCount} ${v.noteCount === 1 ? 'nota' : 'notas'}`
          : 'Pasta não encontrada';
        return `<button class="vault-tile${v.active ? ' active' : ''}${v.exists ? '' : ' missing'}" type="button" data-home-vault="${esc(v.path)}" title="${esc(v.displayPath)}">
          <div class="vault-tile-head">
            <span class="vault-tile-ic"><i data-lucide="home"></i></span>
            ${v.active ? '<span class="vault-tile-badge">Ativo</span>' : ''}
          </div>
          <div class="vault-tile-name">${esc(v.name)}</div>
          <div class="vault-tile-meta">${countText}</div>
        </button>`;
      }).join('')}
    </section>

    <section class="home-recents-sec">
      <div class="home-sec-head">
        <h2 class="home-sec-title">Abertos recentemente</h2>
      </div>
      ${recents.length ? `<div class="home-recents-grid">
        ${recents.map((r) => `
          <button class="home-recent-row" type="button" data-recent-vault="${esc(r.vaultPath)}" data-recent-path="${esc(r.path)}">
            <span class="home-recent-main">
              <span class="home-recent-title">${esc(r.title)}</span>
              ${multiVault ? `<span class="home-recent-vault">${esc(r.vaultName)}</span>` : ''}
            </span>
            <span class="home-recent-time">${fmtRelativeTime(r.mtime)}</span>
          </button>
        `).join('')}
      </div>` : `<p class="home-empty-hint">Nenhuma nota recente encontrada.</p>`}
    </section>
  </div>`, { dashboard: true });

  renderIcons($('#page'));
  if (silent) $('#page').scrollTop = prevScroll;
  else animateOpenDoc($('#page .home-dash'));
  syncActiveTreeRow(null);
}

function showHome() {
  if (editor) editor.unmount();
  state.current = null;
  $('#app').classList.remove('is-idle');
  $('#topbar').classList.add('empty-bar');
  $('#crumbs').textContent = '';
  $('#status').textContent = '';
  $('#scrollTopBtn').hidden = true;

  setPage(`<div class="newtab-menu">
    <button class="newtab-btn" data-action="quick-new-note">
      <span class="newtab-btn-left">
        <i data-lucide="square-pen"></i>
        <span>Nova nota</span>
      </span>
      <kbd>⌘ N</kbd>
    </button>

    <button class="newtab-btn" data-action="search-notes">
      <span class="newtab-btn-left">
        <i data-lucide="search"></i>
        <span>Abrir arquivo existente</span>
      </span>
      <kbd>⌘ K</kbd>
    </button>

    <button class="newtab-btn" data-action="import-folder">
      <span class="newtab-btn-left">
        <i data-lucide="folder-open"></i>
        <span>Importar pasta como cofre</span>
      </span>
      <kbd>⌘ O</kbd>
    </button>

    <button class="newtab-btn" data-action="open-vaults">
      <span class="newtab-btn-left">
        <i data-lucide="layout-grid"></i>
        <span>Gerenciar cofres</span>
      </span>
      <kbd>⌘ ⇧ O</kbd>
    </button>
  </div>`, { home: true });

  renderIcons($('#page'));
  animateOpenDoc($('#page .newtab-menu'));
  syncActiveTreeRow(null);
}

function showNote(path, { preserveScroll = false, silent = false } = {}) {
  const note = state.notes.find((n) => n.path === path);
  if (!note) return showHome();
  const prevScroll = preserveScroll ? $('#page').scrollTop : 0;
  state.current = note;
  state.currentRaw = (note.frontmatter || '') + (note.body || '');
  $('#topbar').classList.remove('empty-bar');
  if (!silent) $('#status').textContent = '';
  $('#crumbs').textContent = note.path.replace(/\.md$/i, '').split('/').join('  /  ');
  if (!preserveScroll) $('#scrollTopBtn').hidden = true;

  let body = note.body;
  const h1 = body.match(/^\s*#\s+(.+)\n?/);
  if (h1 && h1[1].trim().toLowerCase() === note.title.toLowerCase()) body = body.slice(h1[0].length);

  const back = state.notes.filter((n) => n.path !== note.path && n.links.some((l) => resolveLink(l)?.path === note.path));
  const tags = note.tags.map((t) => `<span class="tag" data-tag="${esc(t)}" data-tag-tone="${tagTone(t)}">#${esc(t)}</span>`).join('');

  setPage(`<div class="doc">
    <h1 class="doc-title" contenteditable="true" spellcheck="true">${esc(note.title)}</h1>
    <div class="meta"><span>${fmtDate(note.mtime)}</span>${tags}</div>
    <div class="doc-body-wrap"></div>
    ${back.length ? `<section class="backlinks"><h5>Mencionada em</h5>${back.map((b) => `<a data-open="${esc(b.path)}" href="#/${encodeURI(b.path)}">${esc(b.title)}</a>`).join('')}</section>` : ''}
  </div>`);

  const docEl = $('#page .doc');
  if (editor) editor.mount(docEl, note, body);
  if (preserveScroll) $('#page').scrollTop = prevScroll;
  if (!silent) animateOpenDoc(docEl);
  syncActiveTreeRow(note.path);
  scheduleIdleQuiet();
}

/* ───────── Atualização Automática em Tempo Real (SSE + Focus) ───────── */
let liveSyncBusy = false;
let liveSyncQueued = false;
let lastFocusSyncAt = 0;

function normalizeRawMd(s) {
  return String(s || '').replace(/\r\n/g, '\n').trim();
}

function vaultTreeFingerprint() {
  const noteSig = state.notes.map((n) => `${n.path}|${n.title}`).sort().join('\n');
  const folderSig = [...state.folders].sort().join('\n');
  return `${state.vaultPath}\n---\n${folderSig}\n---\n${noteSig}`;
}

function vaultTagsFingerprint() {
  return [...new Set(state.notes.flatMap((n) => n.tags))].sort().join(',');
}

function vaultGraphFingerprint() {
  return state.notes
    .map((n) => `${n.path}:${n.links.join(',')}:${n.tags.join(',')}`)
    .sort()
    .join('\n');
}

async function syncVaultLive(eventData = {}) {
  if (isStandbyWindow) return;
  if (liveSyncBusy) {
    liveSyncQueued = true;
    return;
  }
  liveSyncBusy = true;
  try {
    const prevVault = state.vaultPath;
    const prevTreeSig = vaultTreeFingerprint();
    const prevTagsSig = vaultTagsFingerprint();
    const prevGraphSig = vaultGraphFingerprint();
    const prevNotesSig = state.notes.map((n) => `${n.path}:${Math.round(n.mtime)}`).sort().join('|');
    const prevCurrentPath = state.current?.path || null;

    await loadVault();

    // Outro cofre passou a ser o ativo (ex.: trocado por outra janela)
    if (state.vaultPath !== prevVault) {
      restoreOpenFolders();
      restoreTabsState();
      renderTree();
      renderTags();
      await activateTab(state.activeTabId);
      return;
    }

    const treeChanged = vaultTreeFingerprint() !== prevTreeSig;
    const tagsChanged = vaultTagsFingerprint() !== prevTagsSig;
    const graphChanged = vaultGraphFingerprint() !== prevGraphSig;
    const anyFileChanged = state.notes.map((n) => `${n.path}:${Math.round(n.mtime)}`).sort().join('|') !== prevNotesSig;

    if (treeChanged) {
      renderTree();
      // Atualiza guias abertas se algum arquivo foi removido externamente
      const validPaths = new Set(state.notes.map((n) => n.path));
      let tabsChanged = false;
      for (const tab of state.tabs) {
        if (tab.path && !validPaths.has(tab.path)) {
          tab.path = null;
          tabsChanged = true;
        }
      }
      if (tabsChanged) {
        saveTabsState();
        renderTabs();
      }
    }

    if (tagsChanged) {
      if (state.tag && !state.notes.some((n) => n.tags.includes(state.tag))) {
        state.tag = null;
        renderTree();
      }
      renderTags();
    }

    if (!$('#palette').hidden && (treeChanged || anyFileChanged)) {
      runSearch();
    }

    // Atualiza a tela ativa de acordo com o que está aberto
    if (state.activeTabId === HOME_TAB_ID) {
      if (treeChanged || anyFileChanged || eventData.reason === 'focus') {
        await showHomeDashboard({ silent: true });
      }
      return;
    }

    if (state.activeTabId === GRAPH_TAB_ID) {
      if (graphChanged || treeChanged) {
        await showGraphView();
      }
      return;
    }

    if (prevCurrentPath) {
      const fresh = state.notes.find((n) => n.path === prevCurrentPath);
      if (!fresh) {
        state.current = null;
        state.currentRaw = '';
        showHome();
        notify('Nota aberta foi removida externamente');
        return;
      }

      const freshRaw = (fresh.frontmatter || '') + (fresh.body || '');
      const contentChanged = normalizeRawMd(freshRaw) !== normalizeRawMd(state.currentRaw);

      if (contentChanged) {
        if (editor?.isDirty?.()) {
          $('#status').textContent = 'Alterado externamente';
        } else {
          showNote(fresh.path, { preserveScroll: true, silent: true });
          $('#status').textContent = 'Atualizado';
          setTimeout(() => {
            if ($('#status')?.textContent === 'Atualizado') $('#status').textContent = '';
          }, 1600);
        }
      } else {
        // Mantém referência atualizada sem mexer no DOM do editor (zero salto de cursor)
        state.current = fresh;
      }
    }
  } catch {
    // Falha transitória de rede/disco: ignora até próximo evento
  } finally {
    liveSyncBusy = false;
    if (liveSyncQueued) {
      liveSyncQueued = false;
      syncVaultLive();
    }
  }
}

function initLiveSync() {
  if (typeof EventSource === 'function') {
    let es = null;
    let reconnectTimer = null;
    const connect = () => {
      if (es) { try { es.close(); } catch {} }
      es = new EventSource('/api/events');
      es.addEventListener('vault-change', (ev) => {
        let payload = {};
        try { payload = JSON.parse(ev.data || '{}'); } catch {}
        syncVaultLive(payload);
      });
      es.addEventListener('vector-status', (ev) => {
        try {
          state.vectorStatus = JSON.parse(ev.data || '{}');
          window.dispatchEvent(new CustomEvent('vault:vector-status', { detail: state.vectorStatus }));
        } catch {}
      });
      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED) {
          clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(connect, 2500);
        }
      };
    };
    connect();
    window.addEventListener('beforeunload', () => {
      clearTimeout(reconnectTimer);
      try { es?.close(); } catch {}
    });
  }

  // Fallback silencioso ao voltar para a janela do app (SSE já entrega eventos ao vivo)
  const syncOnFocus = () => {
    if (document.visibilityState === 'hidden') return;
    const now = Date.now();
    if (now - lastFocusSyncAt < 8000) return;
    lastFocusSyncAt = now;
    syncVaultLive({ reason: 'focus' });
  };
  window.addEventListener('focus', syncOnFocus);
  document.addEventListener('visibilitychange', syncOnFocus);
}

/* ───────── Operações de Nota (Renomear, Duplicar, Apagar, Menu Lateral) ───────── */
async function renameNote(note, nextTitle, { silent = false } = {}) {
  const cleanTitle = nextTitle.replace(/[\\/]/g, '-').trim();
  if (!cleanTitle || cleanTitle === note.title) return;
  const dir = note.path.includes('/') ? note.path.slice(0, note.path.lastIndexOf('/') + 1) : '';
  const newPath = `${dir}${cleanTitle}.md`;
  try {
    await api('/api/note/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: note.path, to: newPath }),
    });
    const oldPath = note.path;
    const oldTitle = note.title;
    await loadVault();
    state.tabs.forEach((t) => { if (t.path === oldPath) t.path = newPath; });
    saveTabsState();
    renderTree();
    renderTags();
    renderTabs();
    if (state.current?.path === oldPath) {
      state.current = state.notes.find((n) => n.path === newPath) || null;
      $('#crumbs').textContent = newPath.replace(/\.md$/i, '').split('/').join('  /  ');
      const titleEl = $('#page .doc-title');
      if (titleEl && titleEl.textContent.trim() !== cleanTitle) titleEl.textContent = cleanTitle;
      syncHash(newPath);
    }
    if (!silent) {
      notify(`Renomeada para “${cleanTitle}”`, {
        onUndo: async () => {
          const renamed = state.notes.find((n) => n.path === newPath);
          if (renamed) await renameNote(renamed, oldTitle, { silent: true });
          notify(`Nome restaurado: “${oldTitle}”`);
        },
      });
    }
  } catch (e) {
    notify(e.message || 'Erro ao renomear nota');
  }
}

async function duplicateNote(note) {
  if (!note) return;
  const dir = note.path.includes('/') ? note.path.slice(0, note.path.lastIndexOf('/') + 1) : '';
  let name = `${note.title} (cópia)`;
  let n = 2;
  while (state.notes.some((x) => x.path.toLowerCase() === `${dir}${name}.md`.toLowerCase())) {
    name = `${note.title} (cópia ${n++})`;
  }
  const newPath = `${dir}${name}.md`;
  const content = `${note.frontmatter || ''}${note.body || ''}`;
  try {
    await put('POST', newPath, content);
    await loadVault();
    renderTree();
    renderTags();
    await openNoteInTab(newPath, { forceNew: true });
    notify('Nota duplicada');
  } catch (e) {
    notify(e.message || 'Erro ao duplicar nota');
  }
}

/* ───────── Operações de Nota e Pasta + Menu Contextual Universal ───────── */
async function restoreFromTrash(trashName, originalPath, openAfter = true) {
  await api('/api/trash/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashName, originalPath }),
  });
  await loadVault();
  renderTree();
  renderTags();
  if (openAfter && state.notes.some((n) => n.path === originalPath)) {
    await openNoteInTab(originalPath);
  }
  notify('Restaurado');
}

async function deleteNote(note, { silent = false } = {}) {
  // Exclusão direta de nota (vai com segurança para .trash sem diálogo de confirmação)
  if (!note) return;
  const deletedPath = note.path;
  const res = await api('/api/note?path=' + encodeURIComponent(deletedPath), { method: 'DELETE' });
  await loadVault();
  renderTree();
  renderTags();
  state.tabs = state.tabs.filter((t) => t.path !== deletedPath);
  if (state.activeTabId === HOME_TAB_ID) {
    renderTabs();
    showHomeDashboard();
  } else if (state.activeTabId === GRAPH_TAB_ID) {
    renderTabs();
    showGraphView();
  } else if (!state.tabs.length) {
    await openHomeDashboard();
  } else if (!state.tabs.some((t) => t.id === state.activeTabId)) {
    await activateTab(state.tabs[0].id);
  } else {
    renderTabs();
  }
  if (!silent) {
    notify(`Nota “${note.title}” excluída`, {
      onUndo: res.trashName ? () => restoreFromTrash(res.trashName, deletedPath, true) : undefined,
    });
  }
}

async function createFolder(parentPath = '') {
  const raw = prompt(parentPath ? `Nova subpasta em “${parentPath}”:` : 'Nome da nova pasta:');
  const clean = (raw || '').replace(/[\\/]/g, '-').trim();
  if (!clean) return;
  const rel = parentPath ? `${parentPath}/${clean}` : clean;
  try {
    await api('/api/folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: rel }),
    });
    state.open.add(rel);
    if (parentPath) state.open.add(parentPath);
    saveOpenFolders();
    await loadVault();
    renderTree();
    notify(`Pasta “${clean}” criada`);
  } catch (e) {
    notify(e.message || 'Erro ao criar pasta');
  }
}

async function renameFolder(folderPath) {
  const currentName = folderPath.split('/').pop();
  const raw = prompt('Novo nome da pasta:', currentName);
  const clean = (raw || '').replace(/[\\/]/g, '-').trim();
  if (!clean || clean === currentName) return;
  const parent = folderPath.includes('/') ? folderPath.slice(0, folderPath.lastIndexOf('/')) : '';
  const nextPath = parent ? `${parent}/${clean}` : clean;
  try {
    await api('/api/folder/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: folderPath, to: nextPath }),
    });
    const oldPrefix = folderPath + '/';
    const newPrefix = nextPath + '/';
    state.tabs.forEach((t) => {
      if (t.path && t.path.startsWith(oldPrefix)) t.path = newPrefix + t.path.slice(oldPrefix.length);
    });
    if (state.open.has(folderPath)) {
      state.open.delete(folderPath);
      state.open.add(nextPath);
      saveOpenFolders();
    }
    saveTabsState();
    await loadVault();
    renderTree();
    renderTabs();
    if (state.current?.path.startsWith(oldPrefix)) {
      const updatedPath = newPrefix + state.current.path.slice(oldPrefix.length);
      state.current = state.notes.find((n) => n.path === updatedPath) || null;
      $('#crumbs').textContent = updatedPath.replace(/\.md$/i, '').split('/').join('  /  ');
    }
    notify(`Pasta renomeada para “${clean}”`);
  } catch (e) {
    notify(e.message || 'Erro ao renomear pasta');
  }
}

async function deleteFolder(folderPath) {
  const folderName = folderPath.split('/').pop();
  const insideCount = state.notes.filter((n) => n.path.startsWith(folderPath + '/')).length;
  const details = insideCount ? ` e ${insideCount === 1 ? '1 nota dentro dela' : `${insideCount} notas dentro dela`}` : '';
  if (!confirm(`Excluir a pasta “${folderName}”${details}? Ela será movida para a lixeira do cofre.`)) return;
  try {
    const res = await api('/api/folder?path=' + encodeURIComponent(folderPath), { method: 'DELETE' });
    state.open.delete(folderPath);
    saveOpenFolders();
    await loadVault();
    renderTree();
    renderTags();
    const prefix = folderPath + '/';
    state.tabs = state.tabs.filter((t) => !t.path || !t.path.startsWith(prefix));
    if (state.activeTabId === HOME_TAB_ID) {
      renderTabs();
      showHomeDashboard();
    } else if (!state.tabs.length) {
      await openHomeDashboard();
    } else if (!state.tabs.some((t) => t.id === state.activeTabId)) {
      await activateTab(state.tabs[0].id);
    } else {
      renderTabs();
    }
    notify(`Pasta “${folderName}” excluída`, {
      onUndo: res.trashName ? () => restoreFromTrash(res.trashName, folderPath, false) : undefined,
    });
  } catch (e) {
    notify(e.message || 'Erro ao excluir pasta');
  }
}

async function createNoteInFolder(folderPath) {
  let base = 'Sem título';
  let name = base;
  let n = 2;
  const prefix = folderPath ? `${folderPath}/` : '';
  while (state.notes.some((x) => x.path.toLowerCase() === `${prefix}${name}.md`.toLowerCase())) {
    name = `${base} ${n++}`;
  }
  if (folderPath) {
    state.open.add(folderPath);
    saveOpenFolders();
  }
  await createNote(`${prefix}${name}`);
}

function closeAppContextMenu() {
  $('#appCtxMenu').hidden = true;
}

function showAppContextMenu(e, items) {
  const menu = $('#appCtxMenu');
  menu._actions = new Map();
  menu.innerHTML = items.map((it, idx) => {
    if (it.sep) return '<div class="ctx-sep"></div>';
    if (it.header) return `<div class="ctx-group-label">${esc(it.header)}</div>`;
    const id = `a${idx}`;
    menu._actions.set(id, it.run);
    return `<button class="ctx-item" data-app-ctx="${id}"><i data-lucide="${it.icon}"></i><span>${esc(it.label)}</span></button>`;
  }).join('');
  renderIcons(menu);
  menu.hidden = false;

  const f = window.FloatingUIDOM;
  const rect = { top: e.clientY, bottom: e.clientY, left: e.clientX, right: e.clientX, width: 0, height: 0 };
  if (f?.computePosition) {
    f.computePosition({ getBoundingClientRect: () => rect }, menu, {
      placement: 'right-start',
      middleware: [f.offset(6), f.flip(), f.shift({ padding: 8 })],
    }).then(({ x, y }) => {
      menu.style.left = `${Math.round(x)}px`;
      menu.style.top = `${Math.round(y)}px`;
    });
  } else {
    menu.style.left = `${e.clientX}px`;
    menu.style.top = `${e.clientY}px`;
  }
  if (!prefersReducedMotion() && window.Motion?.animate) {
    window.Motion.animate(menu, { opacity: [0, 1], scale: [0.96, 1] }, { duration: 0.14 });
  }
}

/* ───────── Popover & Gerenciador de Cofres (Obsidian-style) ───────── */
function setVaultError(msg) {
  const el = $('#vaultError');
  if (!msg) { el.hidden = true; el.textContent = ''; return; }
  el.textContent = msg;
  el.hidden = false;
}

async function fetchVaults() {
  const data = await api('/api/vaults');
  state.vaults = data.vaults || [];
  return state.vaults;
}

function renderVaultPopover() {
  const list = $('#vaultPopoverList');
  list.innerHTML = state.vaults.map((v) => `
    <button class="vault-pop-item${v.active ? ' active' : ''}${v.exists ? '' : ' missing'}" role="menuitemradio" aria-checked="${v.active}" data-pop-vault="${esc(v.path)}" title="${esc(v.displayPath)}">
      <span class="vault-pop-check">${v.active ? '<i data-lucide="check"></i>' : ''}</span>
      <span class="vault-pop-label">${esc(v.name)}</span>
    </button>
  `).join('');
  renderIcons(list);
}

async function openVaultPopover() {
  await fetchVaults();
  renderVaultPopover();
  const pop = $('#vaultPopover');
  pop.hidden = false;
  $('#vaultSwitchBtn').setAttribute('aria-expanded', 'true');
  if (!prefersReducedMotion() && window.Motion?.animate) {
    window.Motion.animate(pop, { opacity: [0, 1], scale: [0.96, 1], y: [6, 0] }, { type: 'spring', stiffness: 500, damping: 34 });
  }
}

function closeVaultPopover() {
  $('#vaultPopover').hidden = true;
  $('#vaultSwitchBtn').setAttribute('aria-expanded', 'false');
}

function toggleVaultPopover() {
  $('#vaultPopover').hidden ? openVaultPopover() : closeVaultPopover();
}

async function refreshVaultsList() {
  await fetchVaults();
  const list = $('#vaultList');

  list.innerHTML = state.vaults.map((v) => {
    const notesLabel = v.exists
      ? `${v.noteCount} ${v.noteCount === 1 ? 'nota' : 'notas'}`
      : 'Pasta não encontrada';
    return `<div class="vault-item${v.active ? ' active' : ''}${v.exists ? '' : ' missing'}" data-vault-path="${esc(v.path)}">
      <div class="vault-item-main">
        <div class="vault-item-top">
          <span class="vault-item-name">${esc(v.name)}</span>
          ${v.active ? '<span class="vault-badge">Ativo</span>' : ''}
        </div>
        <div class="vault-item-meta">${esc(v.displayPath)} · ${notesLabel}</div>
      </div>
      <div class="vault-item-actions">
        ${state.vaults.length > 1 ? `<button class="vault-remove-btn" data-remove-vault="${esc(v.path)}" data-tooltip="Remover da lista (não apaga arquivos)" aria-label="Remover cofre da lista"><i data-lucide="x"></i></button>` : ''}
      </div>
    </div>`;
  }).join('');
  renderIcons(list);
}

async function openVaultModal() {
  closeVaultPopover();
  setVaultError('');
  $('#revealVaultBtn').hidden = !nativeApp?.isElectron;
  $('#vaultPathInput').value = '';
  await refreshVaultsList();
  animateOverlayOpen($('#vaultModal'), $('#vaultModal .modal-box'));
}

async function closeVaultModal() {
  if (closingModal || $('#vaultModal').hidden) return;
  closingModal = true;
  await animateOverlayClose($('#vaultModal'), $('#vaultModal .modal-box'));
  closingModal = false;
}

async function switchToVault(targetPath, opts = {}) {
  setVaultError('');
  closeVaultPopover();
  try {
    if (state.editing) await flushCurrentEdit().catch(() => {});
    await closeVaultModal();
    showLoadingPreview();
    const minDelay = sleep(260);
    await api('/api/vaults/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: targetPath, create: Boolean(opts.create) }),
    });
    state.tag = null;
    await Promise.all([loadVault(), minDelay]);
    clearLoadingState();
    restoreOpenFolders();
    restoreTabsState();
    renderTree();
    renderTags();
    if (opts.openNotePath && state.notes.some((n) => n.path === opts.openNotePath)) {
      await openNoteInTab(opts.openNotePath);
    } else {
      await activateTab(state.activeTabId);
    }
    notify(`Cofre “${state.name}” aberto`);
  } catch (e) {
    clearLoadingState();
    await openVaultModal();
    const msg = e.message || 'Não foi possível abrir essa pasta.';
    setVaultError(msg);
    notify(msg);
  }
}

async function pickAndImportVault() {
  setVaultError('');
  closeVaultPopover();
  try {
    if (nativeApp?.pickFolder) {
      const res = await nativeApp.pickFolder({
        title: 'Importar pasta como cofre',
        buttonLabel: 'Importar como cofre',
      });
      if (!res.canceled && res.path) await switchToVault(res.path);
      return;
    }

    const picked = await api('/api/vaults/pick', { method: 'POST' });
    if (picked.canceled) return;
    await closeVaultModal();
    showLoadingPreview();
    const minDelay = sleep(260);
    state.tag = null;
    await Promise.all([loadVault(), minDelay]);
    clearLoadingState();
    restoreOpenFolders();
    restoreTabsState();
    renderTree();
    renderTags();
    await activateTab(state.activeTabId);
    notify(`Cofre “${state.name}” importado`);
  } catch (e) {
    clearLoadingState();
    await openVaultModal();
    const msg = e.message || 'Não foi possível abrir o seletor de pastas.';
    setVaultError(msg);
    notify(msg);
  }
}

/* ───────── Busca híbrida / banco vetorial / nova nota (⌘K / ⌘N) ───────── */
let palette = { items: [], sel: 0, vecChunks: [], vecMetrics: null, vecQuery: '' };
let paletteVecTimer = null;

function scoreNote(note, q) {
  const t = note.title.toLowerCase();
  if (t === q) return 100;
  if (t.startsWith(q)) return 60;
  if (t.includes(q)) return 40;
  if (note.body.toLowerCase().includes(q)) return 10;
  return 0;
}

function snippet(body, q) {
  const i = body.toLowerCase().indexOf(q);
  if (i < 0) return '';
  const s = body.slice(Math.max(0, i - 40), i + 80).replace(/\s+/g, ' ');
  return esc(s).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), (m) => `<mark>${m}</mark>`);
}

function openPalette(initial = '') {
  closeVaultPopover();
  const input = $('#paletteInput');
  input.value = initial;
  runSearch();
  animateOverlayOpen($('#palette'), $('#palette .palette-box'), '#paletteList li');
  input.focus();
}
async function closePalette() {
  clearTimeout(paletteVecTimer);
  if (closingPalette || $('#palette').hidden) return;
  closingPalette = true;
  await animateOverlayClose($('#palette'), $('#palette .palette-box'));
  closingPalette = false;
}

async function copyRagContextFromPalette(query) {
  const q = String(query || '').trim();
  if (!q) return;
  try {
    const res = await api('/api/vector/context', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: q, topK: 5, maxTokens: 2200 }),
    });
    if (!res.context) {
      notify('Nenhum trecho relevante encontrado no banco vetorial');
      return;
    }
    await navigator.clipboard?.writeText(res.context);
    const m = res.metrics || {};
    notify(`Contexto RAG copiado · ${m.retrievedTokens || 0} tokens (${m.savedPct || 0}% economia)`);
    closePalette();
  } catch (e) {
    notify(e.message || 'Erro ao gerar contexto RAG');
  }
}

function runSearch() {
  const raw = $('#paletteInput').value.trim();
  const q = raw.toLowerCase();
  let items;
  if (!q) {
    items = [...state.notes].sort((a, b) => b.mtime - a.mtime).slice(0, 8).map((n) => ({ note: n }));
  } else {
    items = state.notes
      .map((n) => ({ note: n, score: scoreNote(n, q) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((x) => ({ ...x, snip: snippet(x.note.body, q) }));
    if (!state.notes.some((n) => n.title.toLowerCase() === q)) {
      items.push({ create: raw });
    }
  }
  palette = { items, sel: 0, vecChunks: [], vecMetrics: null, vecQuery: raw };
  drawPalette();

  clearTimeout(paletteVecTimer);
  if (q.length >= 3) {
    paletteVecTimer = setTimeout(async () => {
      try {
        const res = await api('/api/vector/search?topK=4&q=' + encodeURIComponent(raw));
        if ($('#palette').hidden || $('#paletteInput').value.trim().toLowerCase() !== q) return;
        const seen = new Set(palette.items.filter((x) => x.note).map((x) => x.note.path));
        const chunks = res.chunks || [];
        palette.vecChunks = chunks;
        palette.vecMetrics = res.metrics || null;
        // Adiciona trechos semânticos (mesmo de notas que não tinham a palavra exata) como itens selecionáveis
        const baseItems = palette.items.filter((x) => !x.semanticChunk);
        const createIdx = baseItems.findIndex((x) => x.create);
        const semItems = chunks.map((ch) => ({
          semanticChunk: ch,
          note: state.notes.find((n) => n.path === ch.docPath) || { path: ch.docPath, title: ch.title },
          alreadyListed: seen.has(ch.docPath),
        }));
        if (createIdx >= 0) {
          baseItems.splice(createIdx, 0, ...semItems);
        } else {
          baseItems.push(...semItems);
        }
        palette.items = baseItems;
        drawPalette();
      } catch {}
    }, 140);
  }
}

function drawPalette() {
  let renderedSemanticHeader = false;
  const html = palette.items.map((it, i) => {
    const cls = i === palette.sel ? 'sel' : '';
    if (it.create) return `<li class="${cls}" data-i="${i}"><div class="t">Criar “${esc(it.create)}”</div></li>`;
    if (it.semanticChunk) {
      const ch = it.semanticChunk;
      const pct = Math.round((ch.score || 0) * 100);
      let headHtml = '';
      if (!renderedSemanticHeader) {
        renderedSemanticHeader = true;
        const m = palette.vecMetrics;
        const tokInfo = m && m.vaultTotalTokens > 0
          ? `${m.retrievedTokens} / ${m.vaultTotalTokens} tok · ${m.savedPct}% economia`
          : 'Banco Vetorial';
        headHtml = `<li class="palette-vec-head" role="presentation">
          <span class="pvh-left">Semântica · ${esc(tokInfo)}</span>
          <button class="palette-rag-btn" type="button" data-copy-rag="${esc(palette.vecQuery)}">Copiar contexto RAG</button>
        </li>`;
      }
      const titleLine = ch.heading ? `${esc(ch.title)} · <span class="pv-sec">${esc(ch.heading)}</span>` : esc(ch.title);
      return `${headHtml}<li class="${cls} is-semantic" data-i="${i}">
        <div class="t pv-row"><span>${titleLine}</span><span class="palette-score">${pct}%</span></div>
        <div class="s">${esc(ch.snippet)}</div>
      </li>`;
    }
    return `<li class="${cls}" data-i="${i}"><div class="t">${esc(it.note.title)}</div>${it.snip ? `<div class="s">${it.snip}</div>` : `<div class="s">${esc(it.note.path)}</div>`}</li>`;
  }).join('');
  $('#paletteList').innerHTML = html || '<li class="none">Nada por aqui</li>';
}

async function pick(it) {
  if (!it) return;
  closePalette();
  if (it.create) return createNote(it.create);
  await openNoteInTab(it.note.path);
}

async function createQuickNote() {
  let base = 'Sem título';
  let name = base;
  let n = 2;
  while (state.notes.some((x) => x.path.toLowerCase() === `${name}.md`.toLowerCase())) {
    name = `${base} ${n++}`;
  }
  await createNote(name);
}

async function createNote(name) {
  const rel = name.replace(/\.md$/i, '').replace(/^\/+/, '') + '.md';
  let created = false;
  try {
    await put('POST', rel, `# ${name.split('/').pop()}\n\n`);
    created = true;
  } catch (e) {
    if (!/Já existe/.test(e.message)) {
      notify(e.message || 'Erro ao criar nota');
      return;
    }
  }
  await loadVault();
  renderTree();
  renderTags();
  await openNoteInTab(rel);
  if (created) {
    const createdNote = state.notes.find((n) => n.path === rel);
    notify('Nota criada', {
      onUndo: createdNote ? () => deleteNote(createdNote, { silent: true }).then(() => notify('Criação desfeita')) : undefined,
    });
  }
  setTimeout(() => { $('#page .doc-body')?.focus(); }, 40);
}

/* ───────── Eventos ───────── */
document.addEventListener('click', (e) => {
  const t = e.target;

  if (!$('#vaultPopover').hidden && !t.closest('#vaultPopover') && !t.closest('#vaultSwitchBtn')) {
    closeVaultPopover();
  }
  if (!$('#appCtxMenu').hidden && !t.closest('#appCtxMenu')) {
    closeAppContextMenu();
  }

  if (t.dataset.tag) {
    state.tag = t.dataset.tag;
    renderTree();
    setSidebarCollapsed(false, !isNarrow());
    return;
  }

  const openEl = t.closest('[data-open]');
  if (openEl) {
    e.preventDefault();
    openNoteInTab(openEl.dataset.open, { forceNew: e.metaKey || e.ctrlKey });
    return;
  }

  if (t.dataset.new) {
    e.preventDefault();
    createNote(t.dataset.new);
    return;
  }

  const homeVault = t.closest('[data-home-vault]');
  if (homeVault) {
    const target = homeVault.dataset.homeVault;
    if (target === state.vaultPath) {
      setSidebarCollapsed(false, !isNarrow());
    } else {
      switchToVault(target);
    }
    return;
  }

  const recentBtn = t.closest('[data-recent-path]');
  if (recentBtn) {
    openRecentAcrossVaults(recentBtn.dataset.recentVault, recentBtn.dataset.recentPath);
    return;
  }

  const actEl = t.closest('[data-action]');
  if (actEl) {
    const a = actEl.dataset.action;
    if (a === 'quick-new-note') createQuickNote();
    else if (a === 'search-notes') openPalette();
    else if (a === 'import-folder') pickAndImportVault();
    else if (a === 'open-vaults') openVaultModal();
    else if (a === 'new-folder') createFolder('');
    return;
  }

  if (t.id === 'palette') closePalette();
  if (t.id === 'vaultModal') closeVaultModal();
});

$('#tabsList').addEventListener('click', (e) => {
  if ($('#tabsList')._justDraggedUntil && Date.now() < $('#tabsList')._justDraggedUntil) return;
  const closeBtn = e.target.closest('[data-close-tab]');
  if (closeBtn) {
    e.stopPropagation();
    closeTab(closeBtn.dataset.closeTab);
    return;
  }
  const tabEl = e.target.closest('[data-tab-id]');
  if (tabEl) activateTab(tabEl.dataset.tabId);
});

$('#tabsList').addEventListener('auxclick', (e) => {
  if (e.button !== 1) return;
  const tabEl = e.target.closest('[data-tab-id]');
  if (tabEl) {
    e.preventDefault();
    closeTab(tabEl.dataset.tabId);
  }
});

$('#tabsList').addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
    $('#tabsList').scrollLeft += e.deltaY;
  }
}, { passive: true });

$('#page').addEventListener('scroll', () => {
  const pageEl = $('#page');
  $('#scrollTopBtn').hidden = pageEl.scrollTop < 260;
  if (typeof pageEl._syncOutline === 'function') pageEl._syncOutline();
});

$('#scrollTopBtn').onclick = () => {
  $('#page').scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
};

$('#docOutline').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-sec-jump]');
  if (!btn) return;
  const target = $('#page .doc-body')?.querySelector(`[data-sec-id="sec-${btn.dataset.secJump}"]`);
  if (target) target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
});

$('#appCtxMenu').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-app-ctx]');
  const fn = btn && $('#appCtxMenu')._actions?.get(btn.dataset.appCtx);
  closeAppContextMenu();
  if (fn) await fn();
});

// Botão direito contextual em qualquer lugar da aplicação
document.addEventListener('contextmenu', (e) => {
  const t = e.target;
  const tagEl = t.closest('.tag-chip, .doc .tag');
  // Dentro de uma nota aberta (exceto sobre uma tag): delega ao editor Notion-like
  if (t.closest('.doc') && !tagEl) return;
  // Permite menu nativo apenas em campos de texto de formulários/modais
  if (t.closest('input, textarea')) return;

  e.preventDefault();
  closeVaultPopover();

  const isPinned = !$('#app').classList.contains('sidebar-collapsed');
  const pinItem = {
    icon: 'panel-left',
    label: isPinned ? 'Desafixar barra lateral (retrátil)' : 'Fixar barra lateral',
    run: () => toggleSidebar(),
  };
  const isWide = $('#app').classList.contains('ultra-wide');
  const wideItem = {
    icon: 'move-horizontal',
    label: isWide ? 'Sair do modo leitura ultra-wide' : 'Modo leitura ultra-wide',
    run: () => toggleUltraWide(),
  };
  const hasTagColors = document.documentElement.classList.contains('tag-colors');
  const tagColorItem = {
    icon: 'palette',
    label: hasTagColors ? 'Desativar cores nas tags' : 'Ativar cores nas tags',
    run: () => toggleTagColors(),
  };

  // 0. Tag clicada com botão direito (na barra lateral ou dentro da nota)
  if (tagEl) {
    const tagName = tagEl.dataset.tag;
    showAppContextMenu(e, [
      { header: `#${tagName}` },
      { icon: 'filter', label: 'Filtrar por esta tag', run: () => { state.tag = tagName; renderTree(); setSidebarCollapsed(false, !isNarrow()); } },
      { sep: true },
      tagColorItem,
    ]);
    return;
  }

  // 1. Pasta na sidebar
  const folderRow = t.closest('.folder-row[data-folder-key]');
  if (folderRow) {
    const key = folderRow.dataset.folderKey;
    showAppContextMenu(e, [
      { header: key.split('/').pop() },
      { icon: 'file-plus', label: 'Nova nota nesta pasta', run: () => createNoteInFolder(key) },
      { icon: 'folder-plus', label: 'Nova subpasta', run: () => createFolder(key) },
      { icon: 'pencil', label: 'Renomear pasta', run: () => renameFolder(key) },
      { sep: true },
      { icon: 'trash-2', label: 'Excluir pasta…', run: () => deleteFolder(key) },
    ]);
    return;
  }

  // 2. Nota na sidebar
  const noteRowEl = t.closest('.note-row[data-note-path]');
  if (noteRowEl) {
    const note = state.notes.find((n) => n.path === noteRowEl.dataset.notePath);
    if (note) {
      showAppContextMenu(e, [
        { header: note.title },
        { icon: 'external-link', label: 'Abrir em nova guia', run: () => openNoteInTab(note.path, { forceNew: true }) },
        { icon: 'app-window', label: 'Abrir em nova janela', run: () => detachTabToWindow({ id: null, path: note.path }, e.screenX, e.screenY) },
        { icon: 'pencil', label: 'Renomear nota', run: async () => { const next = prompt('Novo nome da nota:', note.title); if (next) await renameNote(note, next); } },
        { icon: 'copy-plus', label: 'Duplicar nota', run: () => duplicateNote(note) },
        { sep: true },
        { icon: 'trash-2', label: 'Excluir nota', run: () => deleteNote(note) },
      ]);
      return;
    }
  }

  // 3. Guia no topo
  const tabEl = t.closest('.tab[data-tab-id]');
  if (tabEl) {
    const tab = state.tabs.find((x) => x.id === tabEl.dataset.tabId);
    if (tab) {
      const note = tab.path ? state.notes.find((n) => n.path === tab.path) : null;
      const items = [
        { icon: 'plus', label: 'Nova guia', run: () => newEmptyTab() },
        { icon: 'app-window', label: 'Mover para nova janela', run: () => detachTabToWindow(tab, e.screenX, e.screenY) },
        { icon: 'copy', label: 'Duplicar guia', run: () => tab.path ? openNoteInTab(tab.path, { forceNew: true }) : newEmptyTab() },
        { sep: true },
        { icon: 'x', label: 'Fechar guia', run: () => closeTab(tab.id) },
      ];
      if (state.tabs.length > 1) {
        items.push({
          icon: 'x-circle',
          label: 'Fechar outras guias',
          run: async () => {
            state.tabs = [tab];
            await activateTab(tab.id);
          },
        });
      }
      if (note) {
        items.push({ sep: true }, { icon: 'trash-2', label: 'Excluir nota', run: () => deleteNote(note) });
      }
      showAppContextMenu(e, items);
      return;
    }
  }

  // 4. Espaço vazio na barra lateral
  if (t.closest('#sidebar')) {
    showAppContextMenu(e, [
      { icon: 'square-pen', label: 'Nova nota', run: () => createQuickNote() },
      { icon: 'folder-plus', label: 'Nova pasta', run: () => createFolder('') },
      { sep: true },
      { icon: 'folder-open', label: 'Importar pasta como cofre…', run: () => pickAndImportVault() },
      { icon: 'layout-grid', label: 'Gerenciar cofres…', run: () => openVaultModal() },
      { sep: true },
      tagColorItem,
      pinItem,
    ]);
    return;
  }

  // 5. Qualquer outro lugar (área vazia, nova guia, barra superior)
  const items = [
    { icon: 'square-pen', label: 'Nova nota', run: () => createQuickNote() },
    { icon: 'plus', label: 'Nova guia', run: () => newEmptyTab() },
    { icon: 'search', label: 'Buscar ou abrir nota…', run: () => openPalette() },
    { icon: 'folder-plus', label: 'Nova pasta', run: () => createFolder('') },
    { sep: true },
    { icon: 'folder-open', label: 'Importar pasta como cofre…', run: () => pickAndImportVault() },
  ];
  if (nativeApp?.openNewWindow) {
    items.push({ icon: 'app-window', label: 'Nova janela', run: () => nativeApp.openNewWindow() });
  }
  items.push({ sep: true }, wideItem, tagColorItem, pinItem);
  showAppContextMenu(e, items);
});

// Arrastar arquivos .md ou pastas do Finder direto para o Vault
window.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
});
window.addEventListener('drop', async (e) => {
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  for (const file of files) {
    const p = nativeApp?.getPathForFile?.(file) || file.path;
    if (!p) continue;
    if (nativeApp?.openExternalFile) {
      await nativeApp.openExternalFile(p);
    } else {
      try {
        const res = await api('/api/open-file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: p }),
        });
        await loadVault();
        renderTree();
        renderTags();
        if (res.notePath) await openNoteInTab(res.notePath);
      } catch (err) {
        notify(err.message || 'Não foi possível abrir o arquivo');
      }
    }
  }
});

$('#homeTabBtn').onclick = openHomeDashboard;
$('#graphTabBtn').onclick = openGraphView;
$('#pinSidebarBtn').onclick = toggleSidebar;
$('#mobileMenuBtn').onclick = toggleSidebar;
$('#scrim').onclick = () => setSidebarCollapsed(true, false);
$('#newTabBtn').onclick = newEmptyTab;
$('#newBtn').onclick = createQuickNote;
$('#searchBtn').onclick = () => openPalette();
$('#wideModeBtn').onclick = toggleUltraWide;
$('#topSearchBtn').onclick = () => openPalette();
$('#vaultSwitchBtn').onclick = (e) => { e.stopPropagation(); toggleVaultPopover(); };
$('#openManageVaultsBtn').onclick = openVaultModal;
$('#vaultModalClose').onclick = closeVaultModal;
$('#pickVaultBtn').onclick = pickAndImportVault;
$('#revealVaultBtn').onclick = () => nativeApp?.revealInFinder?.(state.vaultPath);

$('#vaultPopoverList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-pop-vault]');
  if (!btn) return;
  const target = btn.dataset.popVault;
  if (target === state.vaultPath) { closeVaultPopover(); return; }
  await switchToVault(target);
});

$('#vaultPathForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const val = $('#vaultPathInput').value.trim();
  if (!val) return;
  await switchToVault(val);
});

$('#vaultList').addEventListener('click', async (e) => {
  const rm = e.target.closest('[data-remove-vault]');
  if (rm) {
    e.stopPropagation();
    const target = rm.dataset.removeVault;
    const wasActive = target === state.vaultPath;
    try {
      await api('/api/vaults?path=' + encodeURIComponent(target), { method: 'DELETE' });
      await refreshVaultsList();
      if (wasActive) {
        await loadVault();
        restoreOpenFolders();
        restoreTabsState();
        renderTree();
        renderTags();
        await activateTab(state.activeTabId);
      }
    } catch (err) {
      setVaultError(err.message);
    }
    return;
  }

  const item = e.target.closest('[data-vault-path]');
  if (item) {
    await switchToVault(item.dataset.vaultPath);
  }
});

$('#paletteInput').addEventListener('input', runSearch);
$('#paletteList').addEventListener('click', (e) => {
  const ragBtn = e.target.closest('[data-copy-rag]');
  if (ragBtn) {
    e.stopPropagation();
    copyRagContextFromPalette(ragBtn.dataset.copyRag);
    return;
  }
  const li = e.target.closest('li[data-i]');
  if (li) pick(palette.items[+li.dataset.i]);
});

// Zoom suave estilo Dock ao passar o mouse nos itens da paleta ⌘K
(() => {
  const list = $('#paletteList');
  let rafId = 0;
  list.addEventListener('pointermove', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) {
      const idx = +li.dataset.i;
      if (palette.sel !== idx) {
        palette.sel = idx;
        list.querySelectorAll('li[data-i]').forEach((el, i) => el.classList.toggle('sel', i === idx));
      }
    }
    if (prefersReducedMotion()) return;
    const y = e.clientY;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      list.classList.add('is-tracking');
      list.querySelectorAll('li[data-i]').forEach((el) => {
        const r = el.getBoundingClientRect();
        const d = Math.abs(y - (r.top + r.height / 2));
        const f = Math.exp(-(d * d) / (2 * 56 * 56));
        el.style.setProperty('--f', f.toFixed(3));
      });
    });
  });
  list.addEventListener('pointerleave', () => {
    if (rafId) cancelAnimationFrame(rafId);
    list.classList.remove('is-tracking');
    list.querySelectorAll('li[data-i]').forEach((el) => el.style.setProperty('--f', '0'));
  });
})();

document.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();

  if (e.key === 'Escape') {
    if (!$('#appCtxMenu').hidden) { closeAppContextMenu(); return; }
    if (!$('#vaultPopover').hidden) { closeVaultPopover(); return; }
    if (!$('#palette').hidden) { closePalette(); return; }
    if (!$('#vaultModal').hidden) { closeVaultModal(); return; }
  }

  if (mod && (key === 'k' || key === 'p')) {
    e.preventDefault();
    $('#palette').hidden ? openPalette() : closePalette();
    return;
  }
  if (!mod && !e.altKey && e.key === '/' && $('#palette').hidden && $('#vaultModal').hidden) {
    const active = document.activeElement;
    const typing = active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
    if (!typing) {
      e.preventDefault();
      openPalette();
      return;
    }
  }
  if (mod && key === 'n' && !e.shiftKey) {
    e.preventDefault();
    createQuickNote();
    return;
  }
  if (mod && e.shiftKey && key === 'o') {
    e.preventDefault();
    $('#vaultModal').hidden ? openVaultModal() : closeVaultModal();
    return;
  }
  if (mod && !e.shiftKey && key === 'o') {
    e.preventDefault();
    pickAndImportVault();
    return;
  }
  if (mod && e.shiftKey && key === 'l') {
    e.preventDefault();
    toggleUltraWide();
    return;
  }
  if (mod && (e.key === '\\' || (key === 'b' && !editor?.isFocused()))) {
    e.preventDefault();
    toggleSidebar();
    return;
  }
  if (mod && key === 't' && !e.shiftKey) {
    e.preventDefault();
    newEmptyTab();
    return;
  }
  if (mod && key === 'w' && !e.shiftKey && !nativeApp?.isElectron) {
    e.preventDefault();
    closeTab();
    return;
  }
  if (mod && e.key === '0') {
    e.preventDefault();
    openHomeDashboard();
    return;
  }
  if (mod && !e.shiftKey && key === 'g') {
    e.preventDefault();
    openGraphView();
    return;
  }
  if (mod && /^[1-9]$/.test(e.key)) {
    const idx = Number(e.key) - 1;
    if (state.tabs[idx]) {
      e.preventDefault();
      activateTab(state.tabs[idx].id);
    }
    return;
  }

  if ($('#palette').hidden) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); palette.sel = Math.min(palette.sel + 1, palette.items.length - 1); drawPalette(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); palette.sel = Math.max(palette.sel - 1, 0); drawPalette(); }
  else if (e.key === 'Enter') { e.preventDefault(); pick(palette.items[palette.sel]); }
});

window.addEventListener('hashchange', () => {
  if (suppressHash) return;
  const path = decodeURI(location.hash.replace(/^#\/?/, ''));
  if (path && state.notes.some((n) => n.path === path)) {
    openNoteInTab(path);
  }
});

if (nativeApp?.onAction) {
  nativeApp.onAction(async (action, payload) => {
    if (action === 'new-note') createQuickNote();
    else if (action === 'new-tab') newEmptyTab();
    else if (action === 'close-tab') closeTab();
    else if (action === 'open-vaults') openVaultModal();
    else if (action === 'switch-vault' && payload?.path) switchToVault(payload.path);
    else if (action === 'toggle-sidebar') toggleSidebar();
    else if (action === 'toggle-wide') toggleUltraWide();
    else if (action === 'toggle-tag-colors') toggleTagColors();
    else if (action === 'toggle-intro-sound') toggleIntroSound();
    else if (action === 'replay-intro') replayIntro();
    else if (action === 'open-home') openHomeDashboard();
    else if (action === 'open-graph') openGraphView();
    else if (action === 'sync-warm-vault') {
      await loadVault();
      renderTree();
      renderTags();
    } else if (action === 'hydrate-detached') {
      const targetPath = payload?.notePath || null;
      const id = nextTabId();
      if (targetPath && state.notes.some((n) => n.path === targetPath)) {
        state.tabs = [{ id, path: targetPath }];
        state.activeTabId = id;
        clearLoadingState();
        initializedView = false;
        await activateTab(id);
        // Atualiza em segundo plano sem travar a abertura
        loadVault().then(() => { renderTree(); renderTags(); }).catch(() => {});
      } else {
        await loadVault();
        clearLoadingState();
        renderTree();
        renderTags();
        state.tabs = [{ id, path: targetPath && state.notes.some((n) => n.path === targetPath) ? targetPath : null }];
        state.activeTabId = id;
        initializedView = false;
        await activateTab(id);
      }
    } else if (action === 'open-note' && payload?.path) {
      if (!state.notes.some((n) => n.path === payload.path)) {
        await loadVault();
        renderTree();
        renderTags();
      }
      await openNoteInTab(payload.path);
    } else if (action === 'vault-reloaded') {
      await loadVault();
      restoreOpenFolders();
      renderTree();
      renderTags();
      if (payload?.notePath && state.notes.some((n) => n.path === payload.notePath)) {
        await openNoteInTab(payload.notePath);
      } else {
        restoreTabsState();
        await activateTab(state.activeTabId);
      }
    }
  });
}

(async () => {
  editor = window.VaultEditor.create({
    resolveLink,
    tagTone,
    renderIcons,
    notify,
    prefersReducedMotion,
    onStatus: (text) => { $('#status').textContent = text; },
    onSave: async (notePath, content) => {
      if (state.current?.path === notePath) state.currentRaw = content;
      await put('PUT', notePath, content);
      const note = state.notes.find((n) => n.path === notePath);
      if (note) {
        const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
        const noCode = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '');
        const prevTags = note.tags.join(',');
        note.body = body;
        note.mtime = Date.now();
        note.links = [...new Set([...noCode.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)].map((m) => m[1].trim()))];
        note.tags = [...new Set([...noCode.matchAll(/(?:^|\s)#([\p{L}][\p{L}\p{N}_/-]*)/gu)].map((m) => m[1]))];
        if (note.tags.join(',') !== prevTags) renderTags();
      }
    },
    onOpenNote: (p) => openNoteInTab(p),
    onCreateNote: (name) => createNote(name),
    onRename: (note, nextTitle) => renameNote(note, nextTitle),
    onDuplicate: (note) => duplicateNote(note),
    onDelete: (note) => deleteNote(note),
  });

  renderIcons();
  initTooltips();
  initAutoAnimate();
  initTagColors();
  initSidebar();
  initUltraWide();
  initTabDragging();
  initLiveSync();

  if (isDetachedWindow || isStandbyWindow) {
    // Abertura instantânea para janelas soltas / pré-aquecidas (zero atraso artificial)
    window.VaultIntro?.cleanup();
    await loadVault();
    clearLoadingState();
    restoreOpenFolders();
    restoreTabsState();
    renderTree();
    renderTags();
    if (!isStandbyWindow) await activateTab(state.activeTabId);
    return;
  }

  const runIntro = !prefersReducedMotion() && Boolean(window.VaultIntro?.play);
  if (runIntro) {
    window.VaultIntro.play({
      waitForReveal: isColdLaunch && nativeApp?.whenWindowShown ? nativeApp.whenWindowShown() : null,
    });
    await loadVault();
  } else {
    window.VaultIntro?.cleanup();
    showLoadingPreview();
    const minDelay = sleep(220);
    await Promise.all([loadVault(), minDelay]);
  }

  clearLoadingState();
  restoreOpenFolders();
  restoreTabsState();
  renderTree();
  renderTags();

  const initialHash = decodeURI(location.hash.replace(/^#\/?/, ''));
  if (initialHash && state.notes.some((n) => n.path === initialHash)) {
    await openNoteInTab(initialHash);
  } else {
    await activateTab(state.activeTabId);
  }
})();
