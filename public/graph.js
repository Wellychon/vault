/* VaultGraph — Espaço Semântico 3D infinito (sem chão) com 4 layouts e coreografia physics via dynamics.js. */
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
      node: isLight ? '#171717' : '#FFFFFF',
      isLight,
    };
  }

  function mountGraph(container, data, hooks) {
    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const dyn = window.dynamics || null;

    container.innerHTML = `
      <div class="graph-stage">
        <canvas class="graph-canvas"></canvas>

        <!-- Botão discreto quando o painel está recolhido (H) -->
        <button class="graph-panel-reopen" data-g-toggle-panel hidden data-tooltip="Mostrar controles (H)" aria-label="Mostrar controles" type="button">
          <i data-lucide="panel-left-open"></i>
          <span>Controles</span>
        </button>

        <!-- Painel lateral flutuante estilo espacial (grafite neutro) -->
        <aside class="graph-panel" id="graphPanel" aria-label="Controles do mapa semântico 3D">
          <div class="gp-header">
            <div class="gp-vault">
              <i data-lucide="box"></i>
              <span class="gp-vault-name">${esc(data.vault || 'Vault')}</span>
            </div>
            <button class="gp-icon-btn" data-g-toggle-panel data-tooltip="Ocultar controles (H)" aria-label="Ocultar controles" type="button">
              <i data-lucide="panel-left-close"></i>
            </button>
          </div>

          <div class="gp-search">
            <i data-lucide="search"></i>
            <input type="text" class="graph-filter-input" placeholder="Buscar conceito…" autocomplete="off" spellcheck="false">
            <button class="graph-search-clear" data-g-clear-q hidden aria-label="Limpar busca" type="button"><i data-lucide="x"></i></button>
          </div>

          <div class="gp-layer-row" role="group" aria-label="Camadas de conexão">
            <button class="gp-mini-toggle is-on" data-g-toggle="semantic" data-tooltip="Conexões semânticas (vetores)" type="button">
              <i data-lucide="sparkles"></i><span>Semântica</span>
            </button>
            <button class="gp-mini-toggle is-on" data-g-toggle="wikilink" data-tooltip="Wikilinks explícitos" type="button">
              <i data-lucide="link-2"></i><span>Links</span>
            </button>
            <button class="gp-mini-toggle is-on" data-g-toggle="tag" data-tooltip="Tags compartilhadas" type="button">
              <i data-lucide="tag"></i><span>Tags</span>
            </button>
          </div>

          <div class="gp-scroll">
            <div class="gp-section">
              <div class="gp-sec-title">Visão</div>
              <button class="gp-row gp-row-accent" data-g-generate type="button">
                <span class="gp-row-left"><i data-lucide="wand-sparkles"></i><span>Gerar mapa</span></span>
                <kbd>G</kbd>
              </button>
              <button class="gp-row" data-g-fit type="button">
                <span class="gp-row-left"><i data-lucide="scan"></i><span>Mostrar grafo inteiro</span></span>
                <kbd>F</kbd>
              </button>
              <button class="gp-row" data-g-reset type="button">
                <span class="gp-row-left"><i data-lucide="rotate-ccw"></i><span>Resetar visão</span></span>
              </button>
            </div>

            <div class="gp-section">
              <div class="gp-sec-title">Layout</div>
              <button class="gp-row is-active" data-g-layout="3d" type="button">
                <span class="gp-row-left"><i data-lucide="box"></i><span>3D Semântico</span></span>
                <kbd>1</kbd>
              </button>
              <button class="gp-row" data-g-layout="sphere" type="button">
                <span class="gp-row-left"><i data-lucide="globe"></i><span>Esfera</span></span>
                <kbd>2</kbd>
              </button>
              <button class="gp-row" data-g-layout="radial" type="button">
                <span class="gp-row-left"><i data-lucide="disc"></i><span>Radial</span></span>
                <kbd>3</kbd>
              </button>
              <button class="gp-row" data-g-layout="flat" type="button">
                <span class="gp-row-left"><i data-lucide="share-2"></i><span>Plano</span></span>
                <kbd>4</kbd>
              </button>
            </div>

            <div class="gp-section">
              <div class="gp-sec-title">Movimento &amp; Exibição</div>
              <button class="gp-row" data-g-spin type="button">
                <span class="gp-row-left"><i data-lucide="refresh-cw"></i><span>Rotação automática</span></span>
                <kbd>R</kbd>
              </button>
              <button class="gp-row is-active" data-g-physics type="button">
                <span class="gp-row-left"><i data-lucide="play"></i><span>Física 3D</span></span>
                <kbd>Espaço</kbd>
              </button>
              <button class="gp-row is-active" data-g-toggle="clusters" type="button">
                <span class="gp-row-left"><i data-lucide="layers"></i><span>Clusters semânticos</span></span>
                <kbd>C</kbd>
              </button>
              <button class="gp-row is-active" data-g-toggle="orphans" type="button">
                <span class="gp-row-left"><i data-lucide="eye"></i><span>Notas órfãs</span></span>
              </button>
            </div>
          </div>

          <div class="gp-footer">
            <div class="gp-sec-title">Câmera</div>
            <div class="gp-cam-seg" role="group" aria-label="Ângulos de câmera">
              <button class="gp-cam-btn" data-g-cam="top" type="button">Topo</button>
              <button class="gp-cam-btn is-active" data-g-cam="front" type="button">Frente</button>
              <button class="gp-cam-btn" data-g-cam="side" type="button">Lado</button>
            </div>
            <div class="gp-stats" id="graphCounter"></div>
            <button class="gp-vec-bar" id="graphVecBar" data-g-reindex data-tooltip="Clique para reindexar o banco vetorial SQLite" type="button">
              <span class="gp-vec-dot"></span>
              <span class="gp-vec-text" id="graphVecText">SQLite Vetorial</span>
            </button>
          </div>
        </aside>

        <aside class="graph-inspector" id="graphInspector" hidden></aside>
      </div>
    `;
    hooks.renderIcons(container);

    const stage = container.querySelector('.graph-stage');
    const canvas = container.querySelector('.graph-canvas');
    const ctx = canvas.getContext('2d');
    const panelEl = container.querySelector('#graphPanel');
    const reopenBtn = container.querySelector('.graph-panel-reopen');
    const filterInput = container.querySelector('.graph-filter-input');
    const clearQBtn = container.querySelector('[data-g-clear-q]');
    const counterEl = container.querySelector('#graphCounter');
    const vecBarEl = container.querySelector('#graphVecBar');
    const vecTextEl = container.querySelector('#graphVecText');
    const inspectorEl = container.querySelector('#graphInspector');
    const spinBtn = container.querySelector('[data-g-spin]');
    const physicsBtn = container.querySelector('[data-g-physics]');

    let palette = readPalette();
    const lightMedia = window.matchMedia('(prefers-color-scheme: light)');
    const onThemeChange = () => { palette = readPalette(); draw(); };
    lightMedia.addEventListener('change', onThemeChange);
    window.addEventListener('vault:tag-colors-change', onThemeChange);

    let lastVecState = '';
    function renderVectorStatus(st) {
      if (!vecTextEl || !vecBarEl) return;
      if (!st || !st.state || st.state === 'idle') {
        vecBarEl.dataset.state = 'idle';
        vecTextEl.textContent = 'SQLite · preparando…';
        return;
      }
      vecBarEl.dataset.state = st.state;
      if (st.state === 'loading-model') {
        vecTextEl.textContent = 'Carregando modelo ONNX…';
      } else if (st.state === 'indexing') {
        const p = st.progress || { done: 0, total: 0 };
        vecTextEl.textContent = `Indexando vetores ${p.done}/${p.total}…`;
      } else if (st.state === 'ready') {
        const kb = st.dbSizeBytes ? ` · ${Math.max(1, Math.round(st.dbSizeBytes / 1024))} KB` : '';
        vecTextEl.textContent = `SQLite ${st.dimensions || 384}d · ${st.chunks || 0} chunks${kb}`;
      } else {
        vecTextEl.textContent = 'Vetorial lexical (fallback)';
      }
    }

    const onVectorStatus = async (ev) => {
      const st = ev.detail || {};
      const prev = lastVecState;
      lastVecState = st.state || '';
      renderVectorStatus(st);
      // Assim que a indexação ONNX termina pela 1ª vez, atualiza suavemente as coordenadas 3D reais
      if (st.state === 'ready' && prev && prev !== 'ready' && hooks.onRefreshGraph && !destroyed) {
        const fresh = await hooks.onRefreshGraph(true).catch(() => null);
        if (fresh && !destroyed) {
          loadGraphData(fresh);
          rebuildVisibleGraph();
          computeLayoutTargets(opts.layout);
          startDynamicsMorph('morph', { fromCore: false });
        }
      }
    };
    window.addEventListener('vault:vector-status', onVectorStatus);
    renderVectorStatus(hooks.getVectorStatus?.() || null);
    fetch('/api/vector/status').then((r) => r.json()).then((st) => {
      if (!destroyed) { lastVecState = st.state || ''; renderVectorStatus(st); }
    }).catch(() => {});

    const opts = {
      layout: '3d', // '3d' | 'sphere' | 'radial' | 'flat'
      wikilink: true,
      tag: true,
      semantic: true,
      clusters: true,
      orphans: true,
      spin: false,
      physics: true,
      panelHidden: false,
      query: '',
    };

    // Poeira estelar 3D ultra-sutil (dá noção de espaço infinito sem chão nem grades)
    const ambientDust = Array.from({ length: 78 }, (_, i) => {
      const phi = Math.acos(1 - 2 * ((i + 0.5) / 78));
      const theta = i * 2.399963229728653 * 3.1;
      const rad = 340 + (i % 7) * 85;
      return {
        x: Math.sin(phi) * Math.cos(theta) * rad,
        y: Math.cos(phi) * rad,
        z: Math.sin(phi) * Math.sin(theta) * rad,
        size: 0.7 + (i % 3) * 0.35,
        alpha: 0.06 + (i % 4) * 0.025,
      };
    });

    let nodes = [];
    let nodeById = new Map();
    let allEdges = [];
    let clusters = [];
    let semanticMatches = new Map();
    let searchTimer = null;

    // Estado de animação coreografada por dynamics.js
    const morph = {
      active: false,
      startTime: 0,
      duration: 1150,
      swirl: 0,
      edgeDraw: 1,
      curve: null,
      edgeCurve: null,
    };

    function buildCurve(kind) {
      if (dyn) {
        if (kind === 'generate') {
          return dyn.spring({ frequency: 235, friction: 265, anticipationSize: 210, anticipationStrength: 340 });
        }
        if (kind === 'morph') {
          return dyn.spring({ frequency: 210, friction: 300, anticipationSize: 110, anticipationStrength: 210 });
        }
        if (kind === 'gravity') {
          return dyn.gravity({ bounciness: 220, elasticity: 210 });
        }
      }
      return (t) => 1 - Math.pow(1 - t, 3);
    }

    function loadGraphData(graphData) {
      const list = graphData.nodes || [];
      nodes = list.map((n, idx) => {
        const ax = Number.isFinite(n.x3) ? n.x3 : Math.cos(idx * 2.3999) * (60 + idx * 18);
        const ay = Number.isFinite(n.y3) ? n.y3 : Math.sin(idx * 2.3999) * (60 + idx * 18);
        const az = Number.isFinite(n.z3) ? n.z3 : Math.sin(idx * 1.618) * 70;
        return {
          ...n,
          ax, ay, az,
          tx: ax, ty: ay, tz: az,
          sx0: ax, sy0: ay, sz0: az,
          x: ax, y: ay, z: az,
          vx: 0, vy: 0, vz: 0,
          fx: null, fy: null, fz: null,
          visibleDegree: 0,
          delayMs: 0,
          swirlDir: idx % 2 === 0 ? 1 : -1,
          proj: null,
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
      clusters = (graphData.clusters || []).map((c) => ({ ...c }));
    }

    loadGraphData(data);

    let activeNodes = [];
    let activeEdges = [];
    let adjacency = new Map();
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
        const clPart = clusters.length > 1 ? ` · ${clusters.length} clusters` : '';
        counterEl.textContent = `${activeNodes.length} ${activeNodes.length === 1 ? 'nó' : 'nós'} · ${activeEdges.length} ${activeEdges.length === 1 ? 'conexão' : 'conexões'}${clPart}`;
      }
    }

    // Calcula coordenadas-alvo para os 4 layouts reais (3D Semântico, Esfera, Radial, Plano)
    function computeLayoutTargets(mode, { randomRotate = false } = {}) {
      const list = activeNodes.length ? activeNodes : nodes;
      const count = list.length;
      if (!count) return;

      const rot = randomRotate ? Math.random() * Math.PI * 2 : 0;
      const cr = Math.cos(rot);
      const sr = Math.sin(rot);

      if (mode === '3d') {
        for (const n of list) {
          const rx = n.ax * cr - n.az * sr;
          const rz = n.ax * sr + n.az * cr;
          n.tx = rx;
          n.ty = n.ay;
          n.tz = rz;
        }
        return;
      }

      if (mode === 'flat') {
        for (const n of list) {
          const rx = n.ax * cr - n.az * sr;
          n.tx = rx;
          n.ty = n.ay;
          n.tz = 0;
        }
        return;
      }

      if (mode === 'sphere') {
        // Esfera Fibonacci agrupada por cluster semântico (continentes temáticos no globo 3D)
        const ordered = [...list].sort((a, b) => (a.cluster - b.cluster) || (b.visibleDegree - a.visibleDegree));
        const R = Math.min(280, Math.max(155, 115 + Math.sqrt(count) * 26));
        const golden = Math.PI * (3 - Math.sqrt(5));
        ordered.forEach((n, i) => {
          const yNorm = count === 1 ? 0 : 1 - (2 * (i + 0.5)) / count;
          const ringR = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
          const theta = rot + golden * i;
          n.tx = Math.cos(theta) * ringR * R;
          n.ty = yNorm * R;
          n.tz = Math.sin(theta) * ringR * R;
        });
        return;
      }

      if (mode === 'radial') {
        // Camadas orbitais concêntricas em 3D: hubs no núcleo, vizinhos no meio, periferia fora
        const ranked = [...list].sort((a, b) => (b.visibleDegree - a.visibleDegree) || (a.cluster - b.cluster));
        const rings = Math.max(2, Math.min(5, Math.ceil(Math.sqrt(count / 2))));
        const stepR = Math.min(115, Math.max(78, 220 / rings));
        ranked.forEach((n, i) => {
          if (i === 0 && count > 2) {
            n.tx = 0; n.ty = 0; n.tz = 0;
            return;
          }
          const ring = Math.min(rings, Math.floor((i / count) * rings) + 1);
          const angle = rot + i * 2.399963229728653;
          const r = ring * stepR;
          const tiltZ = Math.sin(angle * 2 + ring) * (stepR * 0.42);
          n.tx = Math.cos(angle) * r;
          n.ty = Math.sin(angle) * r;
          n.tz = tiltZ;
        });
      }
    }

    // Dispara transição coreografada com dynamics.js (anticipation spring + vórtice 3D)
    function startDynamicsMorph(kind = 'morph', { fromCore = false } = {}) {
      const list = activeNodes.length ? activeNodes : nodes;
      if (hooks.prefersReducedMotion()) {
        for (const n of list) {
          n.x = n.tx; n.y = n.ty; n.z = n.tz;
          n.vx = n.vy = n.vz = 0;
        }
        morph.active = false;
        morph.edgeDraw = 1;
        draw();
        return;
      }

      const ranked = [...list].sort((a, b) => (b.visibleDegree - a.visibleDegree) || (a.cluster - b.cluster));
      const maxStagger = Math.min(340, ranked.length * 16);
      ranked.forEach((n, i) => {
        if (fromCore) {
          // Núcleo comprimido com leve espiral para implodir e florescer em 3D
          const ang = i * 2.3999;
          n.sx0 = Math.cos(ang) * 14;
          n.sy0 = Math.sin(ang) * 14;
          n.sz0 = Math.sin(ang * 1.7) * 14;
        } else {
          n.sx0 = n.x;
          n.sy0 = n.y;
          n.sz0 = n.z;
        }
        n.vx = n.vy = n.vz = 0;
        n.delayMs = ranked.length > 1 ? (i / (ranked.length - 1)) * maxStagger : 0;
      });

      morph.active = true;
      morph.startTime = performance.now();
      morph.duration = kind === 'generate' ? 1280 : 940;
      morph.swirl = kind === 'generate' ? 1.35 : 0.45;
      morph.edgeDraw = kind === 'generate' ? 0 : 1;
      morph.curve = buildCurve(kind);
      morph.edgeCurve = buildCurve('gravity');
      alpha = 0;
      ensureLoop();
    }

    // Câmera 3D esférica com suporte a dynamics.animate() para voos e presets
    let width = 800;
    let height = 500;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const cam = {
      yaw: 0.48,
      pitch: 0.28,
      dist: 520,
      tx: 0, ty: 0, tz: 0,
      vYaw: 0,
      vPitch: 0,
      fov: 640,
    };

    function animateCameraTo(target, duration = 880) {
      if (dyn) dyn.stop(cam);
      cam.vYaw = 0;
      cam.vPitch = 0;

      if (hooks.prefersReducedMotion() || !dyn) {
        Object.assign(cam, target);
        draw();
        return;
      }

      // Garante menor arco angular em yaw
      if (target.yaw !== undefined) {
        let diff = (target.yaw - cam.yaw) % (Math.PI * 2);
        if (diff > Math.PI) diff -= Math.PI * 2;
        if (diff < -Math.PI) diff += Math.PI * 2;
        target = { ...target, yaw: cam.yaw + diff };
      }

      dyn.animate(cam, target, {
        type: dyn.spring,
        frequency: 170,
        friction: 365,
        duration,
        change: () => { if (!destroyed) draw(); },
        complete: () => { if (!destroyed) draw(); },
      });
    }

    function getCameraBasis() {
      const cy = Math.cos(cam.yaw);
      const sy = Math.sin(cam.yaw);
      const cp = Math.cos(cam.pitch);
      const sp = Math.sin(cam.pitch);
      return {
        right: { x: cy, y: 0, z: -sy },
        up: { x: -sy * sp, y: cp, z: -cy * sp },
        back: { x: sy * cp, y: sp, z: cy * cp },
      };
    }

    function getViewportCenterX() {
      // Compensa discretamente o painel lateral esquerdo quando aberto para centralizar o grafo na área livre
      return opts.panelHidden || width < 760 ? width / 2 : (width + 252) / 2;
    }

    function projectPoint(wx, wy, wz, basis, centerX) {
      const dx = wx - cam.tx;
      const dy = wy - cam.ty;
      const dz = wz - cam.tz;

      const cx = dx * basis.right.x + dy * basis.right.y + dz * basis.right.z;
      const cy = dx * basis.up.x + dy * basis.up.y + dz * basis.up.z;
      const cz = dx * basis.back.x + dy * basis.back.y + dz * basis.back.z;

      const depth = cam.dist - cz;
      if (depth <= 22) return { sx: 0, sy: 0, depth, scale: 0, visible: false };

      const scale = cam.fov / depth;
      return {
        sx: centerX + cx * scale,
        sy: height / 2 - cy * scale,
        depth,
        scale,
        visible: true,
      };
    }

    function computeTargetBounds(useTargets = false) {
      const list = activeNodes.length ? activeNodes : nodes;
      if (!list.length) return { cx: 0, cy: 0, cz: 0, maxR: 180 };
      let cx = 0, cy = 0, cz = 0;
      for (const n of list) {
        cx += useTargets ? n.tx : n.x;
        cy += useTargets ? n.ty : n.y;
        cz += opts.layout === 'flat' ? 0 : (useTargets ? n.tz : n.z);
      }
      cx /= list.length; cy /= list.length; cz /= list.length;
      let maxR = 95;
      for (const n of list) {
        const nx = (useTargets ? n.tx : n.x) - cx;
        const ny = (useTargets ? n.ty : n.y) - cy;
        const nz = opts.layout === 'flat' ? 0 : ((useTargets ? n.tz : n.z) - cz);
        const d = Math.hypot(nx, ny, nz);
        if (d > maxR) maxR = d;
      }
      return { cx, cy, cz, maxR };
    }

    function fitView(animate = true, extraCam = {}, useTargets = false) {
      const { cx, cy, cz, maxR } = computeTargetBounds(useTargets);
      const availW = opts.panelHidden || width < 760 ? width : Math.max(320, width - 260);
      const minDim = Math.min(availW, height);
      const targetDist = Math.max(290, Math.min(1400, (maxR * 2.45 * cam.fov) / Math.max(240, minDim - 90)));
      const goal = { tx: cx, ty: cy, tz: cz, dist: targetDist, ...extraCam };
      if (!animate) {
        if (dyn) dyn.stop(cam);
        Object.assign(cam, goal);
        draw();
      } else {
        animateCameraTo(goal, 920);
      }
    }

    function flyToNode(node) {
      if (!node) return;
      animateCameraTo({
        tx: node.x,
        ty: node.y,
        tz: opts.layout === 'flat' ? 0 : node.z,
        dist: Math.max(240, Math.min(cam.dist, 400)),
        yaw: opts.layout === 'flat' ? 0 : cam.yaw + 0.34,
      }, 860);
    }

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

    // Física 3D suave (ancorada no layout atual, pausável via Espaço)
    let alpha = 0;
    let rafId = 0;
    let destroyed = false;

    function tickPhysics() {
      const nCount = activeNodes.length;
      if (!nCount || !opts.physics || morph.active) return;

      const isFlat = opts.layout === 'flat';
      const repulsion = opts.layout === '3d' ? 3200 : 1400;
      const anchorPull = opts.layout === '3d' ? 0.062 : 0.14;
      const damping = 0.82;

      for (let i = 0; i < nCount; i++) {
        const a = activeNodes[i];
        for (let j = i + 1; j < nCount; j++) {
          const b = activeNodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dz = isFlat ? 0 : (b.z - a.z);
          let d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < 25) { dx += 2; dy -= 1.5; dz += isFlat ? 0 : 1.5; d2 = dx * dx + dy * dy + dz * dz; }
          if (d2 > 220000) continue;
          const force = (repulsion / d2) * alpha;
          const inv = 1 / Math.sqrt(d2);
          const fx = dx * inv * force;
          const fy = dy * inv * force;
          const fz = dz * inv * force;
          a.vx -= fx; a.vy -= fy; a.vz -= fz;
          b.vx += fx; b.vy += fy; b.vz += fz;
        }
      }

      if (opts.layout === '3d' || opts.layout === 'flat') {
        for (const e of activeEdges) {
          const dx = e.b.x - e.a.x;
          const dy = e.b.y - e.a.y;
          const dz = isFlat ? 0 : (e.b.z - e.a.z);
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
          const targetLen = e.type === 'wikilink' ? 116 : e.type === 'semantic' ? 132 : 148;
          const strength = (e.type === 'wikilink' ? 0.04 : e.type === 'semantic' ? 0.026 : 0.015) * (e.weight || 1);
          const f = (dist - targetLen) * strength * alpha;
          const fx = (dx / dist) * f;
          const fy = (dy / dist) * f;
          const fz = (dz / dist) * f;
          e.a.vx += fx; e.a.vy += fy; e.a.vz += fz;
          e.b.vx -= fx; e.b.vy -= fy; e.b.vz -= fz;
        }
      }

      for (const n of activeNodes) {
        if (n.fx !== null && n.fy !== null) {
          n.x = n.fx; n.y = n.fy; n.z = isFlat ? 0 : (n.fz ?? n.z);
          n.vx = n.vy = n.vz = 0;
          continue;
        }
        const goalZ = isFlat ? 0 : n.tz;
        n.vx += (n.tx - n.x) * anchorPull * alpha;
        n.vy += (n.ty - n.y) * anchorPull * alpha;
        n.vz += (goalZ - n.z) * (isFlat ? 0.25 : anchorPull) * alpha;
        n.vx *= damping; n.vy *= damping; n.vz *= damping;
        n.x += n.vx; n.y += n.vy; n.z += n.vz;
      }

      alpha *= 0.982;
    }

    function stepMorph(now) {
      if (!morph.active) return false;
      const elapsed = now - morph.startTime;
      const list = activeNodes.length ? activeNodes : nodes;
      let anyRunning = false;

      for (const n of list) {
        const local = (elapsed - (n.delayMs || 0)) / morph.duration;
        if (local < 0) {
          n.x = n.sx0; n.y = n.sy0; n.z = n.sz0;
          anyRunning = true;
          continue;
        }
        const t = Math.min(1, local);
        if (t < 1) anyRunning = true;
        const e = morph.curve ? morph.curve(t) : t;

        let px = n.sx0 + (n.tx - n.sx0) * e;
        let py = n.sy0 + (n.ty - n.sy0) * e;
        let pz = n.sz0 + (n.tz - n.sz0) * e;

        // Torção helicoidal 3D durante o voo (assenta em 0 no fim do arco)
        if (morph.swirl > 0 && t > 0 && t < 1) {
          const envelope = Math.sin(t * Math.PI);
          const ang = envelope * morph.swirl * n.swirlDir;
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const rx = px * ca - pz * sa;
          const rz = px * sa + pz * ca;
          px = rx;
          pz = rz;
        }
        n.x = px; n.y = py; n.z = pz;
      }

      if (morph.edgeDraw < 1) {
        const et = Math.max(0, Math.min(1, (elapsed - 160) / (morph.duration * 0.85)));
        morph.edgeDraw = morph.edgeCurve ? morph.edgeCurve(et) : et;
        if (et < 1) anyRunning = true;
      }

      if (!anyRunning) {
        morph.active = false;
        morph.edgeDraw = 1;
        if (opts.physics && opts.layout === '3d') alpha = 0.16;
      }
      return anyRunning;
    }

    function stepCameraInertia() {
      let moved = false;
      if (!orbiting && !panning && !draggingNode) {
        if (Math.abs(cam.vYaw) > 0.00015 || Math.abs(cam.vPitch) > 0.00015) {
          cam.yaw += cam.vYaw;
          cam.pitch = Math.max(-1.35, Math.min(1.35, cam.pitch + cam.vPitch));
          cam.vYaw *= 0.91;
          cam.vPitch *= 0.91;
          moved = true;
        } else {
          cam.vYaw = 0; cam.vPitch = 0;
        }

        if (opts.layout !== 'flat' && opts.spin && !hovered && !inspectorPinned && !hooks.prefersReducedMotion()) {
          cam.yaw += 0.0024;
          moved = true;
        }
      }
      return moved;
    }

    // Bolinhas brancas puras uniformes (~7px) com leve perspectiva 3D — nunca inflam por conexões!
    function nodeScreenRadius(projScale) {
      if (opts.layout === 'flat') return 7.0;
      return Math.max(4.8, Math.min(8.4, 6.8 * Math.pow(projScale, 0.38)));
    }

    function nodeMatchInfo(n) {
      if (!opts.query) return { match: true, score: 0 };
      if (semanticMatches.size > 0) {
        const hit = semanticMatches.get(n.id);
        return hit ? { match: true, score: hit.score, terms: hit.matchedTerms } : { match: false, score: 0 };
      }
      const q = opts.query;
      if (q.startsWith('#')) {
        const tq = q.slice(1);
        return { match: n.tags.some((t) => t.toLowerCase().includes(tq)), score: 1 };
      }
      const ok = n.title.toLowerCase().includes(q)
        || n.folder.toLowerCase().includes(q)
        || n.tags.some((t) => t.toLowerCase().includes(q));
      return { match: ok, score: ok ? 1 : 0 };
    }

    // Interação de ponteiro 3D
    let hovered = null;
    let inspectorPinned = false;
    let hideInspectorTimer = null;
    let draggingNode = null;
    let orbiting = false;
    let panning = false;
    let pointerDownPos = null;
    let lastPointer = null;
    let movedEnough = false;

    function hitTest(sx, sy) {
      const sorted = activeNodes
        .filter((n) => n.proj && n.proj.visible)
        .sort((a, b) => a.proj.depth - b.proj.depth);
      for (const n of sorted) {
        const r = nodeScreenRadius(n.proj.scale) + 7;
        const dx = sx - n.proj.sx;
        const dy = sy - n.proj.sy;
        if (dx * dx + dy * dy <= r * r) return n;
      }
      return null;
    }

    function renderInspector(node) {
      if (!inspectorEl) return;
      if (!node) {
        inspectorEl.hidden = true;
        return;
      }
      const clusterObj = clusters.find((c) => c.id === node.cluster);
      const neighbors = (node.neighbors || []).slice(0, 4);
      const kws = (node.keywords || []).slice(0, 4);

      inspectorEl.innerHTML = `
        <div class="gi-head">
          <div class="gi-title-wrap">
            <div class="gi-title">${esc(node.title)}</div>
            <div class="gi-sub">${node.folder ? esc(node.folder) : 'Raiz do cofre'}${clusterObj ? ` · ${esc(clusterObj.label)}` : ''}</div>
          </div>
          <button class="gi-open-btn" type="button" data-gi-open="${esc(node.id)}" title="Abrir nota">Abrir →</button>
        </div>
        ${kws.length ? `<div class="gi-tags">${kws.map((w) => `<span class="gi-kw">${esc(w)}</span>`).join('')}</div>` : ''}
        ${neighbors.length ? `
          <div class="gi-sec-label">Proximidade semântica</div>
          <div class="gi-list">
            ${neighbors.map((nb) => {
              const pct = Math.round((nb.score || 0) * 100);
              const shared = nb.sharedTerms?.length ? nb.sharedTerms.slice(0, 2).join(', ') : '';
              return `<button class="gi-row" type="button" data-gi-fly="${esc(nb.id)}">
                <span class="gi-row-main">
                  <span class="gi-row-title">${esc(nb.title)}</span>
                  ${shared ? `<span class="gi-row-why">${esc(shared)}</span>` : ''}
                </span>
                <span class="gi-score">${pct}%</span>
              </button>`;
            }).join('')}
          </div>
        ` : `<div class="gi-empty">Sem vizinhos semânticos próximos.</div>`}
      `;
      inspectorEl.hidden = false;
    }

    function scheduleInspectorUpdate(node) {
      clearTimeout(hideInspectorTimer);
      if (node) {
        renderInspector(node);
      } else if (!inspectorPinned) {
        hideInspectorTimer = setTimeout(() => {
          if (!hovered && !inspectorPinned) renderInspector(null);
        }, 280);
      }
    }

    inspectorEl.addEventListener('pointerenter', () => {
      inspectorPinned = true;
      clearTimeout(hideInspectorTimer);
    });
    inspectorEl.addEventListener('pointerleave', () => {
      inspectorPinned = false;
      if (!hovered) scheduleInspectorUpdate(null);
    });
    inspectorEl.addEventListener('click', (e) => {
      const openBtn = e.target.closest('[data-gi-open]');
      if (openBtn) { hooks.onOpenNote(openBtn.dataset.giOpen); return; }
      const flyBtn = e.target.closest('[data-gi-fly]');
      if (flyBtn) {
        const target = nodeById.get(flyBtn.dataset.giFly);
        if (target) {
          hovered = target;
          renderInspector(target);
          flyToNode(target);
        }
      }
    });

    function draw() {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (!activeNodes.length) {
        ctx.fillStyle = palette.muted;
        ctx.font = '400 14px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Nenhuma nota para exibir no mapa semântico.', getViewportCenterX(), height / 2);
        ctx.restore();
        return;
      }

      const basis = getCameraBasis();
      const centerX = getViewportCenterX();
      const isFlat = opts.layout === 'flat';
      const rgb = palette.isLight ? '23, 23, 23' : '255, 255, 255';

      // 0. Poeira estelar espacial ultra-sutil (infinito sem chão)
      if (!isFlat) {
        for (const st of ambientDust) {
          const sp = projectPoint(st.x, st.y, st.z, basis, centerX);
          if (!sp.visible || sp.sx < -10 || sp.sx > width + 10 || sp.sy < -10 || sp.sy > height + 10) continue;
          ctx.fillStyle = `rgba(${rgb}, ${(st.alpha * Math.min(1, sp.scale)).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sp.sx, sp.sy, st.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Projeção 3D de todos os nós ativos
      let minDepth = Infinity;
      let maxDepth = -Infinity;
      for (const n of activeNodes) {
        const p = projectPoint(n.x, n.y, isFlat ? 0 : n.z, basis, centerX);
        n.proj = p;
        if (p.visible) {
          if (p.depth < minDepth) minDepth = p.depth;
          if (p.depth > maxDepth) maxDepth = p.depth;
        }
      }
      const depthSpan = Math.max(1, maxDepth - minDepth);
      const depthFactor = (depth) => {
        if (isFlat) return 1;
        const t = Math.max(0, Math.min(1, (depth - minDepth) / depthSpan));
        return 1 - t * 0.48;
      };

      const focusNode = draggingNode || hovered;
      const focusNeighbors = focusNode ? adjacency.get(focusNode.id) : null;
      const hasQuery = Boolean(opts.query);

      // 1. Nebulosas sutis + rótulos dos clusters semânticos 3D
      if (opts.clusters && clusters.length > 0 && morph.edgeDraw > 0.25) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const cl of clusters) {
          let sx = 0, sy = 0, sz = 0, cnt = 0;
          for (const id of cl.members || []) {
            const nd = nodeById.get(id);
            if (!nd || !activeNodes.includes(nd)) continue;
            sx += nd.x; sy += nd.y; sz += isFlat ? 0 : nd.z; cnt++;
          }
          if (cnt < 2) continue;
          const p = projectPoint(sx / cnt, sy / cnt, sz / cnt, basis, centerX);
          if (!p.visible) continue;
          const df = depthFactor(p.depth);
          const rad = Math.min(170, Math.max(40, cl.radius * p.scale * 0.54));

          const grad = ctx.createRadialGradient(p.sx, p.sy, 2, p.sx, p.sy, rad);
          const peak = (palette.isLight ? 0.042 : 0.04) * df * morph.edgeDraw * (focusNode ? 0.3 : 1);
          grad.addColorStop(0, `rgba(${rgb}, ${peak.toFixed(4)})`);
          grad.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, rad, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = (focusNode || hasQuery ? 0.14 : 0.34) * df * morph.edgeDraw;
          ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
          ctx.fillStyle = palette.muted;
          ctx.fillText(cl.label.toUpperCase(), p.sx, p.sy - rad * 0.44);
        }
        ctx.globalAlpha = 1;
      }

      // 2. Filamentos / Arestas 3D ordenadas do fundo para a frente
      const drawEdges = activeEdges
        .filter((e) => e.a.proj?.visible && e.b.proj?.visible)
        .map((e) => ({ e, depth: (e.a.proj.depth + e.b.proj.depth) * 0.5 }))
        .sort((x, y) => y.depth - x.depth);

      const edgeProg = Math.max(0, Math.min(1, morph.edgeDraw));
      if (edgeProg > 0.02) {
        for (const { e, depth } of drawEdges) {
          const isFocusEdge = focusNode && (e.a === focusNode || e.b === focusNode);
          const mA = nodeMatchInfo(e.a).match;
          const mB = nodeMatchInfo(e.b).match;
          const matchEdge = !hasQuery || (mA && mB);

          let alphaEdge;
          if (focusNode) alphaEdge = isFocusEdge ? 0.78 : 0.04;
          else if (hasQuery) alphaEdge = matchEdge ? 0.55 : 0.04;
          else alphaEdge = e.type === 'wikilink' ? 0.28 : e.type === 'semantic' ? (0.14 + (e.weight || 0.3) * 0.22) : 0.13;

          alphaEdge *= depthFactor(depth) * edgeProg;

          ctx.beginPath();
          if (e.type === 'tag') ctx.setLineDash([3, 4]);
          else if (e.type === 'semantic') ctx.setLineDash([1.5, 3]);
          else ctx.setLineDash([]);

          ctx.lineWidth = isFocusEdge ? 1.55 : e.type === 'wikilink' ? 1.15 : 0.95;
          ctx.strokeStyle = `rgba(${rgb}, ${alphaEdge.toFixed(3)})`;
          const ex = e.a.proj.sx + (e.b.proj.sx - e.a.proj.sx) * edgeProg;
          const ey = e.a.proj.sy + (e.b.proj.sy - e.a.proj.sy) * edgeProg;
          ctx.moveTo(e.a.proj.sx, e.a.proj.sy);
          ctx.lineTo(ex, ey);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      // 3. Nós brancos puros em profundidade 3D (sem inflar) + rótulos limpos
      const drawNodes = activeNodes
        .filter((n) => n.proj && n.proj.visible)
        .sort((a, b) => b.proj.depth - a.proj.depth);

      const showAllLabels = activeNodes.length <= 36 || cam.dist < 560;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      for (const n of drawNodes) {
        const p = n.proj;
        const r = nodeScreenRadius(p.scale);
        const df = depthFactor(p.depth);
        const isFocus = focusNode === n;
        const isNeighbor = Boolean(focusNeighbors && focusNeighbors.has(n.id));
        const info = nodeMatchInfo(n);

        let alphaNode = 1;
        if (focusNode && !isFocus && !isNeighbor) alphaNode = 0.14;
        else if (hasQuery && !info.match) alphaNode = 0.12;

        // Sutil corona estelar nos nós próximos (dá sensação cósmica limpa sem inflar o tamanho real da bola)
        const nodeDepthAlpha = isFlat ? 1 : (0.76 + 0.24 * ((df - 0.52) / 0.48));
        const finalA = Math.max(0.10, alphaNode * (isFocus ? 1 : nodeDepthAlpha));

        if (!palette.isLight && finalA > 0.35) {
          const glowR = r * 2.1;
          const g = ctx.createRadialGradient(p.sx, p.sy, r * 0.4, p.sx, p.sy, glowR);
          g.addColorStop(0, `rgba(255, 255, 255, ${(0.14 * finalA).toFixed(3)})`);
          g.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, glowR, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.globalAlpha = finalA;
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
        ctx.fillStyle = palette.node;
        ctx.fill();

        const showLabel = isFocus || isNeighbor || (hasQuery && info.match) || (showAllLabels && df >= 0.52);
        if (!showLabel) continue;

        let alphaLabel = 0.86 * df;
        if (focusNode && !isFocus && !isNeighbor) alphaLabel = 0.08;
        else if (hasQuery && !info.match) alphaLabel = 0.06;
        else if (isFocus) alphaLabel = 1;

        ctx.globalAlpha = alphaLabel;
        const fontSize = isFocus ? 12.5 : Math.max(10.5, Math.min(12.2, 11.5 * Math.pow(p.scale, 0.2)));
        ctx.font = `${isFocus ? '500' : '400'} ${fontSize.toFixed(1)}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;

        const baseTitle = n.title.length > 28 && !isFocus ? n.title.slice(0, 27) + '…' : n.title;
        const showPct = hasQuery && info.match && info.score > 0 && semanticMatches.has(n.id);
        const label = showPct ? `${baseTitle} · ${Math.round(info.score * 100)}%` : baseTitle;
        const ly = p.sy + r + 6;

        if (isFocus || showPct) {
          const tw = ctx.measureText(label).width;
          const px = 8;
          const py = 3;
          const bh = fontSize + py * 2;
          ctx.beginPath();
          ctx.roundRect(p.sx - tw / 2 - px, ly - py, tw + px * 2, bh, bh / 2);
          ctx.fillStyle = palette.elevated;
          ctx.fill();
          ctx.fillStyle = palette.ink;
          ctx.fillText(label, p.sx, ly);
        } else {
          ctx.fillStyle = isNeighbor ? palette.ink : palette.ink2;
          ctx.fillText(label, p.sx, ly);
        }
      }

      ctx.globalAlpha = 1;
      ctx.restore();
    }

    function loop(now) {
      if (destroyed) return;
      const morphRunning = stepMorph(now || performance.now());
      const camInertia = stepCameraInertia();
      const physicsRunning = opts.physics && !morphRunning && (alpha > 0.008 || Boolean(draggingNode));

      if (physicsRunning) tickPhysics();

      if (morphRunning || physicsRunning || camInertia) {
        draw();
        rafId = requestAnimationFrame(loop);
      } else {
        rafId = 0;
        draw();
      }
    }

    function ensureLoop() {
      if (!rafId && !destroyed) rafId = requestAnimationFrame(loop);
    }

    function wakeSim(nextAlpha = 0.4) {
      if (!opts.physics) { draw(); return; }
      if (hooks.prefersReducedMotion()) {
        alpha = nextAlpha;
        for (let i = 0; i < 45; i++) tickPhysics();
        alpha = 0;
        draw();
        return;
      }
      alpha = Math.max(alpha, nextAlpha);
      ensureLoop();
    }

    function setLayout(mode, { animate = true } = {}) {
      opts.layout = mode;
      container.querySelectorAll('[data-g-layout]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.gLayout === mode);
      });
      computeLayoutTargets(mode);
      if (animate) startDynamicsMorph('morph', { fromCore: false });
      else {
        for (const n of nodes) { n.x = n.tx; n.y = n.ty; n.z = n.tz; }
      }
      const camExtra = mode === 'flat'
        ? { yaw: 0, pitch: 0 }
        : mode === 'sphere'
          ? { yaw: cam.yaw + 0.45, pitch: 0.24 }
          : mode === 'radial'
            ? { yaw: 0.18, pitch: 0.56 }
            : { yaw: 0.48, pitch: 0.28 };
      fitView(animate, camExtra, true);
      syncCameraButtons(mode === 'flat' ? 'front' : null);
    }

    function syncCameraButtons(activePreset) {
      container.querySelectorAll('[data-g-cam]').forEach((b) => {
        b.classList.toggle('is-active', Boolean(activePreset && b.dataset.gCam === activePreset));
      });
    }

    function setCameraPreset(preset) {
      if (opts.layout === 'flat' && preset !== 'front') {
        opts.layout = '3d';
        container.querySelectorAll('[data-g-layout]').forEach((b) => b.classList.toggle('is-active', b.dataset.gLayout === '3d'));
        computeLayoutTargets('3d');
        startDynamicsMorph('morph', { fromCore: false });
      }
      syncCameraButtons(preset);
      const angles = preset === 'top'
        ? { yaw: 0, pitch: 1.32 }
        : preset === 'side'
          ? { yaw: Math.PI / 2, pitch: 0.08 }
          : { yaw: 0, pitch: 0.08 };
      fitView(true, angles, false);
    }

    async function generateDynamicMap() {
      if (isGenerating || destroyed) return;
      isGenerating = true;
      const wandBtn = container.querySelector('[data-g-generate]');
      wandBtn?.classList.add('is-generating');
      try {
        const fresh = hooks.onRefreshGraph ? await hooks.onRefreshGraph(true).catch(() => null) : null;
        if (destroyed) return;

        opts.wikilink = true;
        opts.tag = true;
        opts.semantic = true;
        opts.clusters = true;
        opts.orphans = true;
        container.querySelectorAll('[data-g-toggle]').forEach((btn) => {
          btn.classList.toggle('is-on', true);
          btn.classList.toggle('is-active', true);
        });

        loadGraphData(fresh || data);
        rebuildVisibleGraph();
        computeLayoutTargets(opts.layout, { randomRotate: opts.layout !== 'flat' });
        hovered = null;
        inspectorPinned = false;
        renderInspector(null);

        startDynamicsMorph('generate', { fromCore: true });
        fitView(true, opts.layout === 'flat'
          ? { yaw: 0, pitch: 0 }
          : { yaw: cam.yaw + 0.92, pitch: 0.30 }, true);

        if (typeof hooks.notify === 'function') {
          hooks.notify(`Mapa gerado · ${activeNodes.length} ${activeNodes.length === 1 ? 'nota' : 'notas'} · ${activeEdges.length} ${activeEdges.length === 1 ? 'conexão' : 'conexões'}`);
        }
      } finally {
        setTimeout(() => {
          wandBtn?.classList.remove('is-generating');
          isGenerating = false;
        }, 560);
      }
    }

    function togglePanel() {
      opts.panelHidden = !opts.panelHidden;
      panelEl.classList.toggle('is-hidden', opts.panelHidden);
      reopenBtn.hidden = !opts.panelHidden;
      fitView(true);
    }

    // Ponteiro 3D (órbita 360°, arrasto de nó no plano da câmera, pan com Shift/meio)
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1) return;
      const r = canvas.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      pointerDownPos = { x: e.clientX, y: e.clientY };
      lastPointer = { x: e.clientX, y: e.clientY };
      movedEnough = false;
      if (dyn) dyn.stop(cam);
      cam.vYaw = 0; cam.vPitch = 0;
      canvas.setPointerCapture(e.pointerId);

      const hit = e.button === 0 && !e.shiftKey ? hitTest(sx, sy) : null;
      if (hit) {
        morph.active = false;
        morph.edgeDraw = 1;
        draggingNode = hit;
        hit.fx = hit.x; hit.fy = hit.y; hit.fz = hit.z;
        stage.style.cursor = 'grabbing';
        wakeSim(0.32);
      } else if (e.shiftKey || e.button === 1 || opts.layout === 'flat') {
        inspectorPinned = false;
        renderInspector(null);
        panning = true;
        stage.style.cursor = 'grabbing';
      } else {
        inspectorPinned = false;
        renderInspector(null);
        syncCameraButtons(null);
        orbiting = true;
        stage.style.cursor = 'grabbing';
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;

      if (draggingNode || orbiting || panning) {
        const dx = e.clientX - lastPointer.x;
        const dy = e.clientY - lastPointer.y;
        lastPointer = { x: e.clientX, y: e.clientY };
        if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 4) movedEnough = true;

        const basis = getCameraBasis();
        const isFlat = opts.layout === 'flat';

        if (draggingNode) {
          const depth = draggingNode.proj?.depth || cam.dist;
          const worldPerPx = depth / cam.fov;
          draggingNode.fx += (basis.right.x * dx - basis.up.x * dy) * worldPerPx;
          draggingNode.fy += (basis.right.y * dx - basis.up.y * dy) * worldPerPx;
          if (!isFlat) draggingNode.fz += (basis.right.z * dx - basis.up.z * dy) * worldPerPx;
          draggingNode.x = draggingNode.fx;
          draggingNode.y = draggingNode.fy;
          draggingNode.z = isFlat ? 0 : draggingNode.fz;
          wakeSim(0.28);
          return;
        }

        if (panning) {
          const worldPerPx = cam.dist / cam.fov;
          cam.tx -= (basis.right.x * dx - basis.up.x * dy) * worldPerPx;
          cam.ty -= (basis.right.y * dx - basis.up.y * dy) * worldPerPx;
          if (!isFlat) cam.tz -= (basis.right.z * dx - basis.up.z * dy) * worldPerPx;
          draw();
          return;
        }

        if (orbiting) {
          const sens = 0.0062;
          cam.vYaw = -dx * sens;
          cam.vPitch = dy * sens;
          cam.yaw += cam.vYaw;
          cam.pitch = Math.max(-1.35, Math.min(1.35, cam.pitch + cam.vPitch));
          draw();
          return;
        }
      }

      const hit = hitTest(sx, sy);
      if (hit !== hovered) {
        hovered = hit;
        stage.style.cursor = hit ? 'pointer' : 'grab';
        scheduleInspectorUpdate(hit);
        draw();
      }
    });

    const releasePointer = (e) => {
      if (draggingNode) {
        const clicked = !movedEnough ? draggingNode : null;
        draggingNode.fx = draggingNode.fy = draggingNode.fz = null;
        draggingNode = null;
        stage.style.cursor = hovered ? 'pointer' : 'grab';
        if (clicked) hooks.onOpenNote(clicked.id);
      }
      if (orbiting) {
        orbiting = false;
        stage.style.cursor = hovered ? 'pointer' : 'grab';
        if (Math.abs(cam.vYaw) > 0.0005 || Math.abs(cam.vPitch) > 0.0005) ensureLoop();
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
      if (dyn) dyn.stop(cam);
      const factor = Math.exp(e.deltaY * 0.0014);
      cam.dist = Math.max(150, Math.min(1800, cam.dist * factor));
      draw();
    }, { passive: false });

    // Busca vetorial semântica
    async function runSemanticQuery(q) {
      opts.query = q.trim().toLowerCase();
      clearQBtn.hidden = !opts.query;
      if (!opts.query) {
        semanticMatches.clear();
        inspectorPinned = false;
        renderInspector(null);
        draw();
        return;
      }
      if (hooks.onSearchGraph) {
        try {
          const res = await hooks.onSearchGraph(opts.query);
          if (destroyed || filterInput.value.trim().toLowerCase() !== opts.query) return;
          semanticMatches = new Map((res.results || []).map((r) => [r.id, r]));
          const top = res.results?.[0];
          if (top) {
            const targetNode = nodeById.get(top.id);
            if (targetNode) {
              flyToNode(targetNode);
              renderInspector(targetNode);
            }
          }
          draw();
          return;
        } catch {}
      }
      semanticMatches.clear();
      draw();
    }

    filterInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runSemanticQuery(filterInput.value), 130);
    });
    filterInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && opts.query) {
        const firstId = semanticMatches.size ? [...semanticMatches.keys()][0] : activeNodes.find((n) => nodeMatchInfo(n).match)?.id;
        if (firstId) hooks.onOpenNote(firstId);
      } else if (e.key === 'Escape') {
        filterInput.value = '';
        runSemanticQuery('');
        filterInput.blur();
      }
    });
    clearQBtn.addEventListener('click', () => {
      filterInput.value = '';
      runSemanticQuery('');
      filterInput.focus();
    });

    // Eventos do painel lateral
    container.querySelectorAll('[data-g-toggle-panel]').forEach((b) => {
      b.addEventListener('click', togglePanel);
    });
    container.querySelector('[data-g-generate]')?.addEventListener('click', generateDynamicMap);
    vecBarEl?.addEventListener('click', async () => {
      if (!hooks.onReindexVector || isGenerating) return;
      renderVectorStatus({ state: 'indexing', progress: { done: 0, total: activeNodes.length } });
      try {
        const st = await hooks.onReindexVector();
        renderVectorStatus(st);
        await generateDynamicMap();
      } catch {
        hooks.notify?.('Erro ao reindexar banco vetorial');
      }
    });
    container.querySelector('[data-g-fit]')?.addEventListener('click', () => fitView(true));
    container.querySelector('[data-g-reset]')?.addEventListener('click', () => {
      syncCameraButtons('front');
      fitView(true, opts.layout === 'flat' ? { yaw: 0, pitch: 0 } : { yaw: 0.48, pitch: 0.28 });
    });

    container.querySelectorAll('[data-g-layout]').forEach((btn) => {
      btn.addEventListener('click', () => setLayout(btn.dataset.gLayout));
    });

    container.querySelectorAll('[data-g-cam]').forEach((btn) => {
      btn.addEventListener('click', () => setCameraPreset(btn.dataset.gCam));
    });

    container.querySelectorAll('[data-g-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.gToggle;
        opts[key] = !opts[key];
        btn.classList.toggle('is-on', opts[key]);
        btn.classList.toggle('is-active', opts[key]);
        rebuildVisibleGraph();
        if (key === 'orphans') {
          computeLayoutTargets(opts.layout);
          startDynamicsMorph('morph', { fromCore: false });
        } else {
          wakeSim(0.32);
        }
        draw();
      });
    });

    spinBtn?.addEventListener('click', () => {
      opts.spin = !opts.spin;
      spinBtn.classList.toggle('is-active', opts.spin);
      if (opts.spin) {
        if (opts.layout === 'flat') setLayout('3d');
        ensureLoop();
      }
    });

    physicsBtn?.addEventListener('click', () => {
      opts.physics = !opts.physics;
      physicsBtn.classList.toggle('is-active', opts.physics);
      const ic = physicsBtn.querySelector('i');
      if (ic) {
        ic.setAttribute('data-lucide', opts.physics ? 'play' : 'pause');
        hooks.renderIcons(physicsBtn);
      }
      if (opts.physics) wakeSim(0.38);
    });

    // Atalhos de teclado dedicados ao espaço 3D (1-4, F, R, Espaço, G, H, C)
    const onGraphKeyDown = (e) => {
      if (destroyed || e.metaKey || e.ctrlKey || e.altKey) return;
      const active = document.activeElement;
      if (active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return;
      if (document.querySelector('#palette:not([hidden]), #vaultModal:not([hidden])')) return;

      const k = e.key.toLowerCase();
      if (k === '1') { e.preventDefault(); setLayout('3d'); }
      else if (k === '2') { e.preventDefault(); setLayout('sphere'); }
      else if (k === '3') { e.preventDefault(); setLayout('radial'); }
      else if (k === '4') { e.preventDefault(); setLayout('flat'); }
      else if (k === 'f') { e.preventDefault(); fitView(true); }
      else if (k === 'r') { e.preventDefault(); spinBtn?.click(); }
      else if (k === 'g') { e.preventDefault(); generateDynamicMap(); }
      else if (k === 'h') { e.preventDefault(); togglePanel(); }
      else if (k === 'c') { e.preventDefault(); container.querySelector('[data-g-toggle="clusters"]')?.click(); }
      else if (e.code === 'Space') { e.preventDefault(); physicsBtn?.click(); }
    };
    window.addEventListener('keydown', onGraphKeyDown);

    const ro = new ResizeObserver(resize);
    ro.observe(stage);

    // Boot inicial: entra com um bloom suave de dynamics.js
    rebuildVisibleGraph();
    computeLayoutTargets('3d');
    resize();
    fitView(false, { yaw: 0.48, pitch: 0.28 }, true);
    startDynamicsMorph('generate', { fromCore: true });

    return {
      destroy() {
        destroyed = true;
        if (dyn) dyn.stop(cam);
        clearTimeout(searchTimer);
        clearTimeout(hideInspectorTimer);
        if (rafId) cancelAnimationFrame(rafId);
        ro.disconnect();
        window.removeEventListener('keydown', onGraphKeyDown);
        window.removeEventListener('vault:vector-status', onVectorStatus);
        lightMedia.removeEventListener('change', onThemeChange);
        window.removeEventListener('vault:tag-colors-change', onThemeChange);
      },
    };
  }

  window.VaultGraph = { mount: mountGraph };
})();
