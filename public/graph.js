/* VaultGraph — mapa de grafo interativo em Canvas HiDPI (preparado para camada vetorial). */
(function () {
  function readPalette() {
    const cs = getComputedStyle(document.documentElement);
    const get = (k, fb) => cs.getPropertyValue(k).trim() || fb;
    const isLight = window.matchMedia('(prefers-color-scheme: light)').matches;
    return {
      bg: get('--bg', '#111111'),
      elevated: get('--bg-elevated', '#1F1F1F'),
      ink: get('--ink', '#ECECEC'),
      ink2: get('--ink-2', '#B4B4B4'),
      muted: get('--muted', '#7A7A7A'),
      line: get('--line-strong', '#2E2E2E'),
      tags: Array.from({ length: 8 }, (_, i) => get(`--tag-${i}`, '#B4B4B4')),
      isLight,
    };
  }

  function mountGraph(container, data, hooks) {
    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    container.innerHTML = `
      <div class="graph-stage">
        <canvas class="graph-canvas"></canvas>

        <div class="graph-hud graph-hud-left">
          <div class="graph-search-pill">
            <i data-lucide="search"></i>
            <input type="text" class="graph-filter-input" placeholder="Filtrar notas ou #tag…" autocomplete="off" spellcheck="false">
          </div>
          <span class="graph-counter" id="graphCounter"></span>
        </div>

        <div class="graph-hud graph-hud-right">
          <button class="graph-chip graph-wand-btn" data-g-generate data-tooltip="Gerar mapa estilo Obsidian (conectar notas e organizar)" aria-label="Gerar mapa" type="button">
            <i data-lucide="wand-sparkles"></i>
            <span>Gerar mapa</span>
          </button>
          <button class="graph-chip is-on" data-g-toggle="wikilink" type="button">Links</button>
          <button class="graph-chip is-on" data-g-toggle="tag" type="button">Tags</button>
          <button class="graph-chip" data-g-toggle="semantic" type="button">Auto</button>
          <button class="graph-chip is-on" data-g-toggle="orphans" type="button">Órfãs</button>
          <button class="icon-btn graph-fit-btn" data-g-fit data-tooltip="Centralizar grafo" aria-label="Centralizar grafo" type="button">
            <i data-lucide="crosshair"></i>
          </button>
        </div>

        <div class="graph-hint">Arraste nós · Scroll para zoom · Clique para abrir</div>
      </div>
    `;
    hooks.renderIcons(container);

    const stage = container.querySelector('.graph-stage');
    const canvas = container.querySelector('.graph-canvas');
    const ctx = canvas.getContext('2d');
    const filterInput = container.querySelector('.graph-filter-input');
    const counterEl = container.querySelector('#graphCounter');

    let palette = readPalette();
    const lightMedia = window.matchMedia('(prefers-color-scheme: light)');
    const onThemeChange = () => { palette = readPalette(); draw(); };
    lightMedia.addEventListener('change', onThemeChange);
    window.addEventListener('vault:tag-colors-change', onThemeChange);

    const opts = {
      wikilink: true,
      tag: true,
      semantic: false,
      orphans: true,
      query: '',
    };

    let nodes = [];
    let nodeById = new Map();
    let allEdges = [];

    function loadGraphData(graphData, { tightSeed = false, angleOffset = 0 } = {}) {
      const list = graphData.nodes || [];
      nodes = list.map((n, idx) => {
        const angle = angleOffset + idx * 2.399963229728653;
        const dist = tightSeed
          ? 12 + Math.sqrt(idx + 1) * 18
          : 40 + Math.sqrt(idx + 1) * 48;
        const primaryTag = n.tags && n.tags.length ? n.tags[0] : null;
        return {
          ...n,
          x: Math.cos(angle) * dist,
          y: Math.sin(angle) * dist,
          vx: 0,
          vy: 0,
          fx: null,
          fy: null,
          tone: primaryTag ? hooks.tagTone(primaryTag) : -1,
          visibleDegree: 0,
          orderIdx: idx,
        };
      });
      nodeById = new Map(nodes.map((n) => [n.id, n]));
      allEdges = (graphData.edges || [])
        .map((e) => ({
          ...e,
          a: nodeById.get(e.source),
          b: nodeById.get(e.target),
        }))
        .filter((e) => e.a && e.b);
    }

    loadGraphData(data);

    let activeNodes = [];
    let activeEdges = [];
    let adjacency = new Map();
    let bloomStart = 0;
    const BLOOM_MS = 950;
    let isGenerating = false;

    function rebuildVisibleGraph() {
      activeEdges = allEdges.filter((e) => {
        if (e.type === 'wikilink') return opts.wikilink;
        if (e.type === 'tag') return opts.tag;
        if (e.type === 'semantic') return opts.semantic;
        return false;
      });

      adjacency = new Map();
      for (const n of nodes) {
        n.visibleDegree = 0;
        adjacency.set(n.id, new Set());
      }
      for (const e of activeEdges) {
        e.a.visibleDegree++;
        e.b.visibleDegree++;
        adjacency.get(e.a.id).add(e.b.id);
        adjacency.get(e.b.id).add(e.a.id);
      }

      activeNodes = opts.orphans ? nodes : nodes.filter((n) => n.visibleDegree > 0);
      const visibleSet = new Set(activeNodes.map((n) => n.id));
      activeEdges = activeEdges.filter((e) => visibleSet.has(e.a.id) && visibleSet.has(e.b.id));

      if (counterEl) {
        counterEl.textContent = `${activeNodes.length} ${activeNodes.length === 1 ? 'nó' : 'nós'} · ${activeEdges.length} ${activeEdges.length === 1 ? 'conexão' : 'conexões'}`;
      }
    }

    // Câmera (pan + zoom)
    let width = 800;
    let height = 500;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cam = { x: 0, y: 0, k: 1 };

    function resize() {
      const r = stage.getBoundingClientRect();
      width = Math.max(100, Math.round(r.width));
      height = Math.max(100, Math.round(r.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      draw();
    }

    function screenToWorld(sx, sy) {
      return {
        x: (sx - width / 2 - cam.x) / cam.k,
        y: (sy - height / 2 - cam.y) / cam.k,
      };
    }

    function fitView() {
      if (!activeNodes.length) {
        cam.x = 0; cam.y = 0; cam.k = 1;
        draw();
        return;
      }
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const n of activeNodes) {
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
      }
      const spanX = Math.max(180, maxX - minX + 140);
      const spanY = Math.max(180, maxY - minY + 140);
      const k = Math.min(1.45, Math.max(0.42, Math.min((width - 80) / spanX, (height - 100) / spanY)));
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      cam.k = k;
      cam.x = -cx * k;
      cam.y = -cy * k;
      draw();
    }

    // Simulação de forças (repulsão + molas + gravidade suave)
    let alpha = 1;
    let rafId = 0;
    let destroyed = false;

    function tick() {
      const nCount = activeNodes.length;
      if (!nCount) return;

      const repulsion = 4500;
      const gravity = 0.025;
      const damping = 0.84;

      // Repulsão entre nós
      for (let i = 0; i < nCount; i++) {
        const a = activeNodes[i];
        for (let j = i + 1; j < nCount; j++) {
          const b = activeNodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1) { dx = 0.5; dy = 0.5; d2 = 0.5; }
          if (d2 > 260000) continue;
          const force = (repulsion / d2) * alpha;
          const inv = 1 / Math.sqrt(d2);
          const fx = dx * inv * force;
          const fy = dy * inv * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      // Molas ao longo das conexões
      for (const e of activeEdges) {
        const dx = e.b.x - e.a.x;
        const dy = e.b.y - e.a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const targetLen = e.type === 'wikilink' ? 124 : e.type === 'semantic' ? 138 : 154;
        const strength = (e.type === 'wikilink' ? 0.058 : e.type === 'semantic' ? 0.036 : 0.024) * (e.weight || 1);
        const f = (dist - targetLen) * strength * alpha;
        const fx = (dx / dist) * f;
        const fy = (dy / dist) * f;
        e.a.vx += fx;
        e.a.vy += fy;
        e.b.vx -= fx;
        e.b.vy -= fy;
      }

      // Gravidade suave ao centro + integração
      for (const n of activeNodes) {
        if (n.fx !== null && n.fy !== null) {
          n.x = n.fx;
          n.y = n.fy;
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        const g = n.visibleDegree === 0 ? gravity * 0.62 : gravity;
        n.vx += -n.x * g * alpha;
        n.vy += -n.y * g * alpha;
        n.vx *= damping;
        n.vy *= damping;
        n.x += n.vx;
        n.y += n.vy;
      }

      alpha *= 0.986;
    }

    function nodeRadius() {
      const screenR = Math.min(7.2, Math.max(4.4, 7.2 * Math.sqrt(cam.k)));
      return screenR / cam.k;
    }

    function nodeMatchesQuery(n) {
      if (!opts.query) return true;
      const q = opts.query;
      if (q.startsWith('#')) {
        const tq = q.slice(1);
        return n.tags.some((t) => t.toLowerCase().includes(tq));
      }
      return n.title.toLowerCase().includes(q)
        || n.folder.toLowerCase().includes(q)
        || n.tags.some((t) => t.toLowerCase().includes(q));
    }

    // Interação de ponteiro
    let hovered = null;
    let draggingNode = null;
    let panning = false;
    let pointerDownPos = null;
    let panStartCam = null;
    let movedEnough = false;

    function hitTest(wx, wy) {
      const pad = 8 / cam.k;
      for (let i = activeNodes.length - 1; i >= 0; i--) {
        const n = activeNodes[i];
        const r = nodeRadius(n) + pad;
        const dx = wx - n.x;
        const dy = wy - n.y;
        if (dx * dx + dy * dy <= r * r) return n;
      }
      return null;
    }

    function draw() {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Grade de pontos sutil que acompanha pan/zoom
      const step = 36 * cam.k;
      if (step >= 16) {
        const ox = ((width / 2 + cam.x) % step + step) % step;
        const oy = ((height / 2 + cam.y) % step + step) % step;
        ctx.fillStyle = palette.isLight ? 'rgba(0, 0, 0, 0.06)' : 'rgba(255, 255, 255, 0.04)';
        for (let x = ox; x < width; x += step) {
          for (let y = oy; y < height; y += step) {
            ctx.fillRect(x, y, 1.2, 1.2);
          }
        }
      }

      if (!activeNodes.length) {
        ctx.fillStyle = palette.muted;
        ctx.font = '400 14px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Nenhuma nota para exibir no grafo.', width / 2, height / 2);
        ctx.restore();
        return;
      }

      ctx.translate(width / 2 + cam.x, height / 2 + cam.y);
      ctx.scale(cam.k, cam.k);

      const focusNode = draggingNode || hovered;
      const focusNeighbors = focusNode ? adjacency.get(focusNode.id) : null;
      const hasQuery = Boolean(opts.query);
      const bloomT = bloomStart ? Math.min(1, (performance.now() - bloomStart) / BLOOM_MS) : 1;
      const nodeReveal = (n) => {
        if (bloomT >= 1) return 1;
        const total = Math.max(1, activeNodes.length);
        const slot = (n.orderIdx || 0) / total;
        const t = (bloomT - slot * 0.58) / 0.36;
        return Math.max(0, Math.min(1, t));
      };

      // 1. Arestas
      for (const e of activeEdges) {
        const rev = Math.min(nodeReveal(e.a), nodeReveal(e.b));
        if (rev <= 0.02) continue;
        const isFocusEdge = focusNode && (e.a === focusNode || e.b === focusNode);
        const matchEdge = !hasQuery || (nodeMatchesQuery(e.a) && nodeMatchesQuery(e.b));
        let alphaEdge;
        if (focusNode) alphaEdge = isFocusEdge ? 0.76 : 0.05;
        else if (hasQuery) alphaEdge = matchEdge ? 0.52 : 0.05;
        else alphaEdge = e.type === 'wikilink' ? 0.28 : e.type === 'semantic' ? 0.20 : 0.14;
        alphaEdge *= rev;

        ctx.beginPath();
        ctx.setLineDash(e.type === 'tag' ? [3 / cam.k, 4 / cam.k] : []);
        ctx.lineWidth = (isFocusEdge ? 1.5 : e.type === 'wikilink' ? 1.15 : 0.95) / cam.k;
        ctx.strokeStyle = palette.isLight
          ? `rgba(23, 23, 23, ${alphaEdge})`
          : `rgba(236, 236, 236, ${alphaEdge})`;
        ctx.moveTo(e.a.x, e.a.y);
        ctx.lineTo(e.b.x, e.b.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // 2. Nós (tamanho normal maiorzinho e uniforme, sem inflar, todos brancos no modo escuro)
      const nodeColor = palette.isLight ? '#171717' : '#FFFFFF';
      for (const n of activeNodes) {
        const rev = nodeReveal(n);
        if (rev <= 0.02) continue;
        const r = nodeRadius();
        const isFocus = focusNode === n;
        const isNeighbor = Boolean(focusNeighbors && focusNeighbors.has(n.id));
        const isMatch = nodeMatchesQuery(n);

        let alphaNode = 1;
        if (focusNode && !isFocus && !isNeighbor) alphaNode = 0.16;
        else if (hasQuery && !isMatch) alphaNode = 0.14;

        ctx.globalAlpha = alphaNode * rev;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = nodeColor;
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // 3. Rótulos
      const showAllLabels = cam.k >= 0.7 || activeNodes.length <= 28;
      const fontSize = Math.max(10, Math.min(13, 12 / Math.pow(cam.k, 0.15))) / cam.k;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      for (const n of activeNodes) {
        const rev = nodeReveal(n);
        if (rev <= 0.08) continue;
        const isFocus = focusNode === n;
        const isNeighbor = Boolean(focusNeighbors && focusNeighbors.has(n.id));
        const isMatch = nodeMatchesQuery(n);
        if (!isFocus && !isNeighbor && !(hasQuery && isMatch) && !showAllLabels) continue;

        let alphaLabel = 0.82;
        if (focusNode && !isFocus && !isNeighbor) alphaLabel = 0.1;
        else if (hasQuery && !isMatch) alphaLabel = 0.08;
        else if (isFocus) alphaLabel = 1;

        ctx.globalAlpha = alphaLabel * rev;
        ctx.font = `${isFocus ? '500' : '400'} ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
        const label = n.title.length > 28 && !isFocus ? n.title.slice(0, 27) + '…' : n.title;
        const r = nodeRadius(n);
        const ly = n.y + r + 5 / cam.k;

        if (isFocus) {
          const tw = ctx.measureText(label).width;
          const px = 8 / cam.k;
          const py = 3 / cam.k;
          const bh = fontSize + py * 2;
          const bx = n.x - tw / 2 - px;
          const by = ly - py;
          const rad = bh / 2;
          ctx.beginPath();
          ctx.roundRect(bx, by, tw + px * 2, bh, rad);
          ctx.fillStyle = palette.elevated;
          ctx.fill();
          ctx.fillStyle = palette.ink;
          ctx.fillText(label, n.x, ly);
        } else {
          ctx.fillStyle = isNeighbor ? palette.ink : palette.ink2;
          ctx.fillText(label, n.x, ly);
        }
      }

      ctx.restore();
    }

    function loop() {
      if (destroyed) return;
      const blooming = Boolean(bloomStart && (performance.now() - bloomStart) < BLOOM_MS + 40);
      if (bloomStart && !blooming) bloomStart = 0;

      if (alpha > 0.008 || draggingNode || blooming) {
        if (alpha > 0.008 || draggingNode) tick();
        if (blooming && !panning && !draggingNode) fitView();
        else draw();
        rafId = requestAnimationFrame(loop);
      } else {
        rafId = 0;
        draw();
      }
    }

    function wakeSim(nextAlpha = 0.45) {
      if (hooks.prefersReducedMotion()) {
        alpha = nextAlpha;
        for (let i = 0; i < 60; i++) tick();
        alpha = 0;
        draw();
        return;
      }
      alpha = Math.max(alpha, nextAlpha);
      if (!rafId && !destroyed) rafId = requestAnimationFrame(loop);
    }

    async function generateObsidianMap() {
      if (isGenerating || destroyed) return;
      isGenerating = true;
      const wandBtn = container.querySelector('[data-g-generate]');
      wandBtn?.classList.add('is-generating');
      try {
        const fresh = hooks.onRefreshGraph ? await hooks.onRefreshGraph().catch(() => null) : null;
        if (destroyed) return;

        // Ativa todas as camadas (Links + Tags + Auto semântica) para gerar o mapa estilo Obsidian
        opts.wikilink = true;
        opts.tag = true;
        opts.semantic = true;
        opts.orphans = true;
        container.querySelectorAll('[data-g-toggle]').forEach((btn) => {
          btn.classList.toggle('is-on', Boolean(opts[btn.dataset.gToggle]));
        });

        // Re-semeia o grafo no núcleo com ângulo aleatório para gerar uma constelação fresca
        const seedAngle = Math.random() * Math.PI * 2;
        loadGraphData(fresh || data, { tightSeed: true, angleOffset: seedAngle });
        rebuildVisibleGraph();

        // Revela dos hubs mais conectados para fora (efeito timelapse do Obsidian)
        const ranked = [...activeNodes].sort((a, b) => (b.visibleDegree - a.visibleDegree) || (b.mtime - a.mtime));
        ranked.forEach((n, i) => { n.orderIdx = i; });

        if (hooks.prefersReducedMotion()) {
          bloomStart = 0;
          alpha = 1;
          for (let i = 0; i < 150; i++) tick();
          alpha = 0;
          fitView();
        } else {
          alpha = 1;
          for (let i = 0; i < 24; i++) tick();
          bloomStart = performance.now();
          fitView();
          wakeSim(0.92);
        }

        if (typeof hooks.notify === 'function') {
          hooks.notify(`Mapa gerado · ${activeNodes.length} ${activeNodes.length === 1 ? 'nota' : 'notas'} · ${activeEdges.length} ${activeEdges.length === 1 ? 'conexão' : 'conexões'}`);
        }
      } finally {
        setTimeout(() => {
          wandBtn?.classList.remove('is-generating');
          isGenerating = false;
        }, 520);
      }
    }

    // Eventos do canvas
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r = canvas.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      const w = screenToWorld(sx, sy);
      const hit = hitTest(w.x, w.y);
      pointerDownPos = { x: e.clientX, y: e.clientY };
      movedEnough = false;
      canvas.setPointerCapture(e.pointerId);

      if (hit) {
        draggingNode = hit;
        hit.fx = hit.x;
        hit.fy = hit.y;
        stage.style.cursor = 'grabbing';
        wakeSim(0.32);
      } else {
        panning = true;
        panStartCam = { x: cam.x, y: cam.y };
        stage.style.cursor = 'grabbing';
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      const w = screenToWorld(sx, sy);

      if (draggingNode) {
        if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 4) movedEnough = true;
        draggingNode.fx = w.x;
        draggingNode.fy = w.y;
        draggingNode.x = w.x;
        draggingNode.y = w.y;
        wakeSim(0.28);
        draw();
        return;
      }
      if (panning) {
        if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 4) movedEnough = true;
        cam.x = panStartCam.x + (e.clientX - pointerDownPos.x);
        cam.y = panStartCam.y + (e.clientY - pointerDownPos.y);
        draw();
        return;
      }

      const hit = hitTest(w.x, w.y);
      if (hit !== hovered) {
        hovered = hit;
        stage.style.cursor = hit ? 'pointer' : 'grab';
        draw();
      }
    });

    const releasePointer = (e) => {
      if (draggingNode) {
        const clicked = !movedEnough ? draggingNode : null;
        draggingNode.fx = null;
        draggingNode.fy = null;
        draggingNode = null;
        stage.style.cursor = hovered ? 'pointer' : 'grab';
        if (clicked) hooks.onOpenNote(clicked.id);
      }
      if (panning) {
        panning = false;
        stage.style.cursor = hovered ? 'pointer' : 'grab';
      }
      try { canvas.releasePointerCapture(e.pointerId); } catch {}
    };
    canvas.addEventListener('pointerup', releasePointer);
    canvas.addEventListener('pointercancel', releasePointer);

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      const factor = Math.exp(-e.deltaY * 0.0018);
      const nextK = Math.min(3.2, Math.max(0.28, cam.k * factor));
      const ratio = nextK / cam.k;
      cam.x = (sx - width / 2) * (1 - ratio) + cam.x * ratio;
      cam.y = (sy - height / 2) * (1 - ratio) + cam.y * ratio;
      cam.k = nextK;
      draw();
    }, { passive: false });

    // Controles do HUD
    filterInput.addEventListener('input', () => {
      opts.query = filterInput.value.trim().toLowerCase();
      draw();
    });

    container.querySelectorAll('[data-g-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.gToggle;
        opts[key] = !opts[key];
        btn.classList.toggle('is-on', opts[key]);
        rebuildVisibleGraph();
        wakeSim(0.5);
        draw();
      });
    });

    container.querySelector('[data-g-generate]')?.addEventListener('click', generateObsidianMap);
    container.querySelector('[data-g-fit]')?.addEventListener('click', fitView);

    const ro = new ResizeObserver(resize);
    ro.observe(stage);

    // Boot inicial: pré-estabiliza layout e centraliza
    rebuildVisibleGraph();
    resize();
    for (let i = 0; i < 120; i++) tick();
    fitView();
    if (!hooks.prefersReducedMotion()) {
      alpha = 0.28;
      rafId = requestAnimationFrame(loop);
    } else {
      alpha = 0;
      draw();
    }

    return {
      destroy() {
        destroyed = true;
        if (rafId) cancelAnimationFrame(rafId);
        ro.disconnect();
        lightMedia.removeEventListener('change', onThemeChange);
        window.removeEventListener('vault:tag-colors-change', onThemeChange);
      },
    };
  }

  window.VaultGraph = { mount: mountGraph };
})();
