/* VaultGraph — Mapa Semântico 3D interativo (TF-IDF + 4-gram + Classical MDS 3D + Física 3D). */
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

    container.innerHTML = `
      <div class="graph-stage">
        <canvas class="graph-canvas"></canvas>

        <div class="graph-hud-bar">
          <div class="graph-hud-group graph-hud-left">
            <div class="graph-search-pill">
              <i data-lucide="search"></i>
              <input type="text" class="graph-filter-input" placeholder="Buscar conceito ou nota 3D…" autocomplete="off" spellcheck="false">
              <button class="graph-search-clear" data-g-clear-q hidden aria-label="Limpar busca" type="button"><i data-lucide="x"></i></button>
            </div>
          </div>

          <div class="graph-hud-group graph-hud-right">
            <button class="graph-chip graph-wand-btn" data-g-generate data-tooltip="Gerar mapa semântico 3D (recalcular vetores e constelações)" aria-label="Gerar mapa 3D" type="button">
              <i data-lucide="wand-sparkles"></i>
              <span>Gerar mapa</span>
            </button>
            <button class="graph-chip is-on" data-g-mode3d data-tooltip="Alternar espaço 3D / 2D" type="button">3D</button>
            <button class="graph-chip is-on" data-g-toggle="semantic" data-tooltip="Conexões semânticas (vetores)" type="button">Semântica</button>
            <button class="graph-chip is-on" data-g-toggle="wikilink" type="button">Links</button>
            <button class="graph-chip is-on" data-g-toggle="tag" type="button">Tags</button>
            <button class="graph-chip is-on" data-g-toggle="clusters" type="button">Clusters</button>
            <button class="graph-chip is-on" data-g-toggle="orphans" type="button">Órfãs</button>
            <button class="icon-btn graph-fit-btn" data-g-spin data-tooltip="Rotação automática 3D" aria-label="Rotação automática 3D" type="button">
              <i data-lucide="rotate-3d"></i>
            </button>
            <button class="icon-btn graph-fit-btn" data-g-fit data-tooltip="Centralizar câmera 3D" aria-label="Centralizar câmera 3D" type="button">
              <i data-lucide="crosshair"></i>
            </button>
          </div>
        </div>

        <aside class="graph-inspector" id="graphInspector" hidden></aside>

        <div class="graph-bottom-left">
          <span class="graph-counter" id="graphCounter"></span>
          <div class="graph-hint" id="graphHint">Arraste para orbitar 3D · Scroll zoom · Clique abre nota</div>
        </div>
      </div>
    `;
    hooks.renderIcons(container);

    const stage = container.querySelector('.graph-stage');
    const canvas = container.querySelector('.graph-canvas');
    const ctx = canvas.getContext('2d');
    const filterInput = container.querySelector('.graph-filter-input');
    const clearQBtn = container.querySelector('[data-g-clear-q]');
    const counterEl = container.querySelector('#graphCounter');
    const inspectorEl = container.querySelector('#graphInspector');
    const hintEl = container.querySelector('#graphHint');
    const spinBtn = container.querySelector('[data-g-spin]');
    const mode3dBtn = container.querySelector('[data-g-mode3d]');

    let palette = readPalette();
    const lightMedia = window.matchMedia('(prefers-color-scheme: light)');
    const onThemeChange = () => { palette = readPalette(); draw(); };
    lightMedia.addEventListener('change', onThemeChange);
    window.addEventListener('vault:tag-colors-change', onThemeChange);

    const opts = {
      is3D: true,
      wikilink: true,
      tag: true,
      semantic: true,
      clusters: true,
      orphans: true,
      spin: false,
      query: '',
    };

    let nodes = [];
    let nodeById = new Map();
    let allEdges = [];
    let clusters = [];
    let semanticMatches = new Map(); // id -> { score, matchedTerms }
    let searchTimer = null;

    function loadGraphData(graphData, { bloomFromCore = false, jitter = 0 } = {}) {
      const list = graphData.nodes || [];
      nodes = list.map((n, idx) => {
        const ax = Number.isFinite(n.x3) ? n.x3 : Math.cos(idx * 2.3999) * (60 + idx * 18);
        const ay = Number.isFinite(n.y3) ? n.y3 : Math.sin(idx * 2.3999) * (60 + idx * 18);
        const az = Number.isFinite(n.z3) ? n.z3 : Math.sin(idx * 1.618) * 70;
        const jx = jitter ? (Math.random() - 0.5) * jitter : 0;
        const jy = jitter ? (Math.random() - 0.5) * jitter : 0;
        const jz = jitter ? (Math.random() - 0.5) * jitter : 0;
        return {
          ...n,
          ax, ay, az,
          x: bloomFromCore ? ax * 0.08 + jx : ax + jx,
          y: bloomFromCore ? ay * 0.08 + jy : ay + jy,
          z: bloomFromCore ? az * 0.08 + jz : az + jz,
          vx: 0, vy: 0, vz: 0,
          fx: null, fy: null, fz: null,
          visibleDegree: 0,
          orderIdx: idx,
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
    let bloomStart = 0;
    const BLOOM_MS = 1050;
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
        const clusterPart = opts.clusters && clusters.length > 1 ? ` · ${clusters.length} clusters` : '';
        counterEl.textContent = `${activeNodes.length} ${activeNodes.length === 1 ? 'nó' : 'nós'} · ${activeEdges.length} ${activeEdges.length === 1 ? 'conexão' : 'conexões'}${clusterPart}`;
      }
    }

    // Câmera 3D esférica com alvo interpolado e inércia suave
    let width = 800;
    let height = 500;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const cam = {
      yaw: 0.52,
      pitch: 0.34,
      dist: 520,
      tx: 0, ty: 0, tz: 0,
      // Alvos de animação suave (fly-to / fit / 2D-3D)
      goalYaw: null,
      goalPitch: null,
      goalDist: null,
      goalTx: null, goalTy: null, goalTz: null,
      vYaw: 0,
      vPitch: 0,
      fov: 620,
    };

    function getCameraBasis() {
      const cy = Math.cos(cam.yaw);
      const sy = Math.sin(cam.yaw);
      const cp = Math.cos(cam.pitch);
      const sp = Math.sin(cam.pitch);
      // Vetores ortonormais da câmera: right, up, forward (olhando da câmera para o target)
      const right = { x: cy, y: 0, z: -sy };
      const up = { x: -sy * sp, y: cp, z: -cy * sp };
      const back = { x: sy * cp, y: sp, z: cy * cp }; // direção do target para a câmera
      return { right, up, back };
    }

    function projectPoint(wx, wy, wz, basis) {
      const dx = wx - cam.tx;
      const dy = wy - cam.ty;
      const dz = wz - cam.tz;

      const cx = dx * basis.right.x + dy * basis.right.y + dz * basis.right.z;
      const cy = dx * basis.up.x + dy * basis.up.y + dz * basis.up.z;
      const cz = dx * basis.back.x + dy * basis.back.y + dz * basis.back.z;

      const depth = cam.dist - cz; // distância da câmera ao ponto (> 0 está na frente)
      if (depth <= 24) return { sx: 0, sy: 0, depth, scale: 0, visible: false };

      const scale = cam.fov / depth;
      return {
        sx: width / 2 + cx * scale,
        sy: height / 2 - cy * scale,
        depth,
        scale,
        visible: true,
      };
    }

    function computeBoundsRadius() {
      if (!activeNodes.length) return 180;
      let cx = 0, cy = 0, cz = 0;
      for (const n of activeNodes) { cx += n.x; cy += n.y; cz += n.z; }
      cx /= activeNodes.length; cy /= activeNodes.length; cz /= activeNodes.length;
      let maxR = 90;
      for (const n of activeNodes) {
        const d = Math.hypot(n.x - cx, n.y - cy, opts.is3D ? (n.z - cz) : 0);
        if (d > maxR) maxR = d;
      }
      return { cx, cy, cz: opts.is3D ? cz : 0, maxR };
    }

    function fitView(animate = true) {
      const { cx, cy, cz, maxR } = computeBoundsRadius();
      const minDim = Math.min(width, height);
      const targetDist = Math.max(290, Math.min(1300, (maxR * 2.45 * cam.fov) / Math.max(240, minDim - 110)));
      if (!animate || hooks.prefersReducedMotion()) {
        cam.tx = cx; cam.ty = cy; cam.tz = cz;
        cam.dist = targetDist;
        cam.goalTx = cam.goalTy = cam.goalTz = cam.goalDist = null;
        if (!opts.is3D) { cam.yaw = 0; cam.pitch = 0; }
        draw();
      } else {
        cam.goalTx = cx; cam.goalTy = cy; cam.goalTz = cz;
        cam.goalDist = targetDist;
        if (!opts.is3D) { cam.goalYaw = 0; cam.goalPitch = 0; }
        wakeSim(0.02);
      }
    }

    function flyToNode(node) {
      if (!node) return;
      cam.goalTx = node.x;
      cam.goalTy = node.y;
      cam.goalTz = opts.is3D ? node.z : 0;
      cam.goalDist = Math.max(250, Math.min(cam.dist, 420));
      if (opts.is3D) {
        cam.goalYaw = cam.yaw + 0.32;
        cam.goalPitch = Math.max(-0.5, Math.min(0.55, cam.pitch));
      }
      wakeSim(0.06);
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

    // Física 3D ancorada nas coordenadas semânticas reais (MDS 3D)
    let alpha = 1;
    let rafId = 0;
    let destroyed = false;

    function tick() {
      const nCount = activeNodes.length;
      if (!nCount) return;

      const repulsion = 3600;
      const anchorPull = 0.055; // preserva fidelidade espacial do vetor semântico 3D
      const damping = 0.82;

      for (let i = 0; i < nCount; i++) {
        const a = activeNodes[i];
        for (let j = i + 1; j < nCount; j++) {
          const b = activeNodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dz = opts.is3D ? (b.z - a.z) : 0;
          let d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < 25) { dx += 2.2; dy -= 1.7; dz += opts.is3D ? 1.5 : 0; d2 = dx * dx + dy * dy + dz * dz; }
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

      // Molas 3D ao longo de wikilinks, conexões semânticas e tags
      for (const e of activeEdges) {
        const dx = e.b.x - e.a.x;
        const dy = e.b.y - e.a.y;
        const dz = opts.is3D ? (e.b.z - e.a.z) : 0;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const targetLen = e.type === 'wikilink' ? 118 : e.type === 'semantic' ? 132 : 148;
        const strength = (e.type === 'wikilink' ? 0.042 : e.type === 'semantic' ? 0.028 : 0.016) * (e.weight || 1);
        const f = (dist - targetLen) * strength * alpha;
        const fx = (dx / dist) * f;
        const fy = (dy / dist) * f;
        const fz = (dz / dist) * f;
        e.a.vx += fx; e.a.vy += fy; e.a.vz += fz;
        e.b.vx -= fx; e.b.vy -= fy; e.b.vz -= fz;
      }

      // Atração para a âncora semântica real (ax, ay, az) + integração 3D
      for (const n of activeNodes) {
        if (n.fx !== null && n.fy !== null) {
          n.x = n.fx; n.y = n.fy; n.z = opts.is3D ? (n.fz ?? n.z) : 0;
          n.vx = n.vy = n.vz = 0;
          continue;
        }
        const targetZ = opts.is3D ? n.az : 0;
        n.vx += (n.ax - n.x) * anchorPull * alpha;
        n.vy += (n.ay - n.y) * anchorPull * alpha;
        n.vz += (targetZ - n.z) * (opts.is3D ? anchorPull : 0.24) * alpha;
        n.vx *= damping; n.vy *= damping; n.vz *= damping;
        n.x += n.vx; n.y += n.vy; n.z += n.vz;
      }

      alpha *= 0.982;
    }

    function stepCamera() {
      let moved = false;

      if (!orbiting && !panning && !draggingNode) {
        if (Math.abs(cam.vYaw) > 0.00015 || Math.abs(cam.vPitch) > 0.00015) {
          cam.yaw += cam.vYaw;
          cam.pitch = Math.max(-1.28, Math.min(1.28, cam.pitch + cam.vPitch));
          cam.vYaw *= 0.91;
          cam.vPitch *= 0.91;
          moved = true;
        } else {
          cam.vYaw = 0;
          cam.vPitch = 0;
        }

        if (opts.is3D && opts.spin && !hovered && !inspectorPinned && !hooks.prefersReducedMotion()) {
          cam.yaw += 0.0022;
          moved = true;
        }
      }

      const lerpProp = (k, gk, eps = 0.001) => {
        if (cam[gk] === null) return;
        const diff = cam[gk] - cam[k];
        if (Math.abs(diff) < eps) {
          cam[k] = cam[gk];
          cam[gk] = null;
        } else {
          cam[k] += diff * 0.12;
          moved = true;
        }
      };

      lerpProp('yaw', 'goalYaw', 0.0015);
      lerpProp('pitch', 'goalPitch', 0.0015);
      lerpProp('dist', 'goalDist', 0.5);
      lerpProp('tx', 'goalTx', 0.2);
      lerpProp('ty', 'goalTy', 0.2);
      lerpProp('tz', 'goalTz', 0.2);

      return moved;
    }

    // Raio uniforme maiorzinho e elegante (~7.2px) com leve perspectiva 3D — nunca infla por conexões!
    function nodeScreenRadius(projScale) {
      if (!opts.is3D) return 7.2;
      return Math.max(4.6, Math.min(8.6, 6.8 * Math.pow(projScale, 0.42)));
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
    let inspectorNode = null;
    let inspectorPinned = false;
    let hideInspectorTimer = null;
    let draggingNode = null;
    let orbiting = false;
    let panning = false;
    let pointerDownPos = null;
    let lastPointer = null;
    let movedEnough = false;

    function hitTest(sx, sy) {
      // Testa de frente para trás (menor depth primeiro)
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
        inspectorNode = null;
        return;
      }
      inspectorNode = node;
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
      if (openBtn) {
        hooks.onOpenNote(openBtn.dataset.giOpen);
        return;
      }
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

    function draw3DGuides(basis, boundsR) {
      if (!opts.is3D) return;
      const ringR = Math.max(150, boundsR * 1.12);
      const floorY = -Math.max(115, boundsR * 0.72);
      const guideAlpha = palette.isLight ? 0.065 : 0.055;
      const gridAlpha = palette.isLight ? 0.04 : 0.032;
      const rgb = palette.isLight ? '23, 23, 23' : '255, 255, 255';

      // 1. Grade espacial sutil no plano inferior (dá percepção imediata de volume 3D)
      const gridSpan = ringR * 0.92;
      const steps = 4;
      ctx.strokeStyle = `rgba(${rgb}, ${gridAlpha})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = -steps; i <= steps; i++) {
        const v = (i / steps) * gridSpan;
        const p1 = projectPoint(v, floorY, -gridSpan, basis);
        const p2 = projectPoint(v, floorY, gridSpan, basis);
        if (p1.visible && p2.visible) {
          ctx.moveTo(p1.sx, p1.sy);
          ctx.lineTo(p2.sx, p2.sy);
        }
        const q1 = projectPoint(-gridSpan, floorY, v, basis);
        const q2 = projectPoint(gridSpan, floorY, v, basis);
        if (q1.visible && q2.visible) {
          ctx.moveTo(q1.sx, q1.sy);
          ctx.lineTo(q2.sx, q2.sy);
        }
      }
      ctx.stroke();

      // 2. Anel orbital equatorial suave em torno do espaço semântico
      ctx.strokeStyle = `rgba(${rgb}, ${guideAlpha})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const segs = 72;
      let started = false;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const p = projectPoint(Math.cos(a) * ringR, 0, Math.sin(a) * ringR, basis);
        if (!p.visible) { started = false; continue; }
        if (!started) { ctx.moveTo(p.sx, p.sy); started = true; }
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.stroke();

      // 3. Eixos centrais discretos (X / Y / Z)
      const axLen = ringR * 0.24;
      const o = projectPoint(0, 0, 0, basis);
      if (o.visible) {
        ctx.strokeStyle = `rgba(${rgb}, ${guideAlpha * 1.15})`;
        ctx.beginPath();
        for (const [ex, ey, ez] of [[axLen, 0, 0], [0, axLen, 0], [0, 0, axLen]]) {
          const ep = projectPoint(ex, ey, ez, basis);
          if (ep.visible) {
            ctx.moveTo(o.sx, o.sy);
            ctx.lineTo(ep.sx, ep.sy);
          }
        }
        ctx.stroke();
      }
    }

    function draw() {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (!activeNodes.length) {
        ctx.fillStyle = palette.muted;
        ctx.font = '400 14px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Nenhuma nota para exibir no mapa semântico.', width / 2, height / 2);
        ctx.restore();
        return;
      }

      const basis = getCameraBasis();
      const bounds = computeBoundsRadius();
      const rgb = palette.isLight ? '23, 23, 23' : '255, 255, 255';

      // Projeção 3D de todos os nós ativos
      let minDepth = Infinity;
      let maxDepth = -Infinity;
      for (const n of activeNodes) {
        const p = projectPoint(n.x, n.y, opts.is3D ? n.z : 0, basis);
        n.proj = p;
        if (p.visible) {
          if (p.depth < minDepth) minDepth = p.depth;
          if (p.depth > maxDepth) maxDepth = p.depth;
        }
      }
      const depthSpan = Math.max(1, maxDepth - minDepth);
      const depthFactor = (depth) => {
        if (!opts.is3D) return 1;
        const t = Math.max(0, Math.min(1, (depth - minDepth) / depthSpan));
        return 1 - t * 0.56; // frente = 1.0, fundo = 0.44 (névoa atmosférica real)
      };

      // 0. Referências espaciais 3D (grade inferior + anel equatorial)
      draw3DGuides(basis, bounds.maxR);

      const focusNode = draggingNode || hovered;
      const focusNeighbors = focusNode ? adjacency.get(focusNode.id) : null;
      const hasQuery = Boolean(opts.query);
      const bloomT = bloomStart ? Math.min(1, (performance.now() - bloomStart) / BLOOM_MS) : 1;
      const nodeReveal = (n) => {
        if (bloomT >= 1) return 1;
        const total = Math.max(1, activeNodes.length);
        const slot = (n.orderIdx || 0) / total;
        return Math.max(0, Math.min(1, (bloomT - slot * 0.52) / 0.38));
      };

      // 1. Halo sutil + rótulos dos clusters semânticos 3D
      if (opts.clusters && clusters.length > 0 && bloomT > 0.35) {
        const clusterAlphaBase = Math.min(1, (bloomT - 0.35) / 0.45);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const cl of clusters) {
          // Recalcula centro vivo a partir dos membros atuais
          let sx = 0, sy = 0, sz = 0, cnt = 0;
          for (const id of cl.members || []) {
            const nd = nodeById.get(id);
            if (!nd || !activeNodes.includes(nd)) continue;
            sx += nd.x; sy += nd.y; sz += opts.is3D ? nd.z : 0; cnt++;
          }
          if (cnt < 2) continue;
          const p = projectPoint(sx / cnt, sy / cnt, sz / cnt, basis);
          if (!p.visible) continue;
          const df = depthFactor(p.depth);
          const rad = Math.min(180, Math.max(38, cl.radius * p.scale * 0.56));

          // Aura sutil monocromática marcando o território semântico do cluster
          const grad = ctx.createRadialGradient(p.sx, p.sy, 2, p.sx, p.sy, rad);
          const peak = (palette.isLight ? 0.045 : 0.042) * df * clusterAlphaBase * (focusNode ? 0.35 : 1);
          grad.addColorStop(0, `rgba(${rgb}, ${peak.toFixed(4)})`);
          grad.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, rad, 0, Math.PI * 2);
          ctx.fill();

          // Rótulo discreto do tópico semântico
          ctx.globalAlpha = (focusNode || hasQuery ? 0.14 : 0.36) * df * clusterAlphaBase;
          ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
          ctx.fillStyle = palette.muted;
          ctx.fillText(cl.label.toUpperCase(), p.sx, p.sy - rad * 0.42);
        }
        ctx.globalAlpha = 1;
      }

      // 2. Arestas ordenadas do fundo para a frente
      const drawEdges = activeEdges
        .filter((e) => e.a.proj?.visible && e.b.proj?.visible)
        .map((e) => ({ e, depth: (e.a.proj.depth + e.b.proj.depth) * 0.5 }))
        .sort((x, y) => y.depth - x.depth);

      for (const { e, depth } of drawEdges) {
        const rev = Math.min(nodeReveal(e.a), nodeReveal(e.b));
        if (rev <= 0.02) continue;
        const isFocusEdge = focusNode && (e.a === focusNode || e.b === focusNode);
        const mA = nodeMatchInfo(e.a).match;
        const mB = nodeMatchInfo(e.b).match;
        const matchEdge = !hasQuery || (mA && mB);

        let alphaEdge;
        if (focusNode) alphaEdge = isFocusEdge ? 0.78 : 0.04;
        else if (hasQuery) alphaEdge = matchEdge ? 0.55 : 0.04;
        else alphaEdge = e.type === 'wikilink' ? 0.30 : e.type === 'semantic' ? (0.14 + (e.weight || 0.3) * 0.22) : 0.14;

        alphaEdge *= depthFactor(depth) * rev;

        ctx.beginPath();
        if (e.type === 'tag') ctx.setLineDash([3, 4]);
        else if (e.type === 'semantic') ctx.setLineDash([1.5, 3]);
        else ctx.setLineDash([]);

        ctx.lineWidth = isFocusEdge ? 1.55 : e.type === 'wikilink' ? 1.15 : 0.95;
        ctx.strokeStyle = `rgba(${rgb}, ${alphaEdge.toFixed(3)})`;
        ctx.moveTo(e.a.proj.sx, e.a.proj.sy);
        ctx.lineTo(e.b.proj.sx, e.b.proj.sy);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // 3. Linha vertical de projeção no piso 3D para o nó em foco (ancora espacialmente)
      if (opts.is3D && focusNode && focusNode.proj?.visible) {
        const floorY = -Math.max(115, bounds.maxR * 0.72);
        const foot = projectPoint(focusNode.x, floorY, focusNode.z, basis);
        if (foot.visible) {
          ctx.beginPath();
          ctx.setLineDash([2, 3]);
          ctx.strokeStyle = `rgba(${rgb}, 0.22)`;
          ctx.lineWidth = 1;
          ctx.moveTo(focusNode.proj.sx, focusNode.proj.sy);
          ctx.lineTo(foot.sx, foot.sy);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = `rgba(${rgb}, 0.28)`;
          ctx.beginPath();
          ctx.arc(foot.sx, foot.sy, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4. Nós + rótulos ordenados do fundo para a frente (Painter's Algorithm 3D)
      const drawNodes = activeNodes
        .filter((n) => n.proj && n.proj.visible)
        .sort((a, b) => b.proj.depth - a.proj.depth);

      const showAllLabels = activeNodes.length <= 34 || cam.dist < 560;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      for (const n of drawNodes) {
        const rev = nodeReveal(n);
        if (rev <= 0.02) continue;
        const p = n.proj;
        const r = nodeScreenRadius(p.scale);
        const df = depthFactor(p.depth);
        const isFocus = focusNode === n;
        const isNeighbor = Boolean(focusNeighbors && focusNeighbors.has(n.id));
        const info = nodeMatchInfo(n);

        let alphaNode = 1;
        if (focusNode && !isFocus && !isNeighbor) alphaNode = 0.14;
        else if (hasQuery && !info.match) alphaNode = 0.12;

        // Bolinha branca pura, tamanho normal uniforme maiorzinho, sem inflar
        const nodeDepthAlpha = opts.is3D ? (0.76 + 0.24 * ((df - 0.44) / 0.56)) : 1;
        ctx.globalAlpha = Math.max(0.10, alphaNode * (isFocus ? 1 : nodeDepthAlpha) * rev);
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
        ctx.fillStyle = palette.node;
        ctx.fill();

        // Rótulo em profundidade 3D
        const showLabel = isFocus || isNeighbor || (hasQuery && info.match) || (showAllLabels && df >= 0.48);
        if (!showLabel || rev <= 0.12) continue;

        let alphaLabel = 0.86 * df;
        if (focusNode && !isFocus && !isNeighbor) alphaLabel = 0.08;
        else if (hasQuery && !info.match) alphaLabel = 0.06;
        else if (isFocus) alphaLabel = 1;

        ctx.globalAlpha = alphaLabel * rev;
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

    function loop() {
      if (destroyed) return;
      const blooming = Boolean(bloomStart && (performance.now() - bloomStart) < BLOOM_MS + 60);
      if (bloomStart && !blooming) bloomStart = 0;

      const camMoved = stepCamera();
      const physicsActive = alpha > 0.008 || Boolean(draggingNode);

      if (physicsActive) tick();
      if (physicsActive || camMoved || blooming) {
        draw();
        rafId = requestAnimationFrame(loop);
      } else {
        rafId = 0;
        draw();
      }
    }

    function wakeSim(nextAlpha = 0.45) {
      if (hooks.prefersReducedMotion() && nextAlpha >= 0.1) {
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
        const fresh = hooks.onRefreshGraph ? await hooks.onRefreshGraph(true).catch(() => null) : null;
        if (destroyed) return;

        opts.wikilink = true;
        opts.tag = true;
        opts.semantic = true;
        opts.clusters = true;
        opts.orphans = true;
        container.querySelectorAll('[data-g-toggle]').forEach((btn) => {
          btn.classList.toggle('is-on', Boolean(opts[btn.dataset.gToggle]));
        });

        loadGraphData(fresh || data, { bloomFromCore: !hooks.prefersReducedMotion(), jitter: 18 });
        rebuildVisibleGraph();
        hovered = null;
        inspectorPinned = false;
        renderInspector(null);

        const ranked = [...activeNodes].sort((a, b) => (b.visibleDegree - a.visibleDegree) || (b.mtime - a.mtime));
        ranked.forEach((n, i) => { n.orderIdx = i; });

        if (hooks.prefersReducedMotion()) {
          bloomStart = 0;
          alpha = 1;
          for (let i = 0; i < 120; i++) tick();
          alpha = 0;
          fitView(false);
        } else {
          bloomStart = performance.now();
          fitView(true);
          if (opts.is3D) {
            cam.goalYaw = cam.yaw + 0.72;
            cam.goalPitch = 0.34;
          }
          wakeSim(0.95);
        }

        if (typeof hooks.notify === 'function') {
          hooks.notify(`Mapa 3D gerado · ${activeNodes.length} ${activeNodes.length === 1 ? 'nota' : 'notas'} · ${activeEdges.length} ${activeEdges.length === 1 ? 'conexão' : 'conexões'}`);
        }
      } finally {
        setTimeout(() => {
          wandBtn?.classList.remove('is-generating');
          isGenerating = false;
        }, 560);
      }
    }

    // Eventos de ponteiro 3D (orbitar, arrastar nó no plano da câmera, pan com Shift/botão do meio)
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1) return;
      const r = canvas.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      pointerDownPos = { x: e.clientX, y: e.clientY };
      lastPointer = { x: e.clientX, y: e.clientY };
      movedEnough = false;
      cam.goalYaw = cam.goalPitch = cam.goalDist = cam.goalTx = cam.goalTy = cam.goalTz = null;
      cam.vYaw = 0; cam.vPitch = 0;
      canvas.setPointerCapture(e.pointerId);

      const hit = e.button === 0 && !e.shiftKey ? hitTest(sx, sy) : null;
      if (hit) {
        draggingNode = hit;
        hit.fx = hit.x; hit.fy = hit.y; hit.fz = hit.z;
        stage.style.cursor = 'grabbing';
        wakeSim(0.32);
      } else if (e.shiftKey || e.button === 1 || !opts.is3D) {
        inspectorPinned = false;
        renderInspector(null);
        panning = true;
        stage.style.cursor = 'grabbing';
      } else {
        inspectorPinned = false;
        renderInspector(null);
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

        if (draggingNode) {
          const depth = draggingNode.proj?.depth || cam.dist;
          const worldPerPx = depth / cam.fov;
          draggingNode.fx += (basis.right.x * dx - basis.up.x * dy) * worldPerPx;
          draggingNode.fy += (basis.right.y * dx - basis.up.y * dy) * worldPerPx;
          if (opts.is3D) draggingNode.fz += (basis.right.z * dx - basis.up.z * dy) * worldPerPx;
          draggingNode.x = draggingNode.fx;
          draggingNode.y = draggingNode.fy;
          draggingNode.z = opts.is3D ? draggingNode.fz : 0;
          wakeSim(0.28);
          return;
        }

        if (panning) {
          const worldPerPx = cam.dist / cam.fov;
          cam.tx -= (basis.right.x * dx - basis.up.x * dy) * worldPerPx;
          cam.ty -= (basis.right.y * dx - basis.up.y * dy) * worldPerPx;
          if (opts.is3D) cam.tz -= (basis.right.z * dx - basis.up.z * dy) * worldPerPx;
          draw();
          return;
        }

        if (orbiting) {
          const sens = 0.0062;
          cam.vYaw = -dx * sens;
          cam.vPitch = dy * sens;
          cam.yaw += cam.vYaw;
          cam.pitch = Math.max(-1.28, Math.min(1.28, cam.pitch + cam.vPitch));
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
        if (Math.abs(cam.vYaw) > 0.0005 || Math.abs(cam.vPitch) > 0.0005) wakeSim(0.01);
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
      cam.goalDist = null;
      const factor = Math.exp(e.deltaY * 0.0014);
      cam.dist = Math.max(150, Math.min(1800, cam.dist * factor));
      draw();
    }, { passive: false });

    // Busca semântica vetorial ao vivo (voa a câmera 3D para a vizinhança mais próxima)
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

    // Controles do HUD
    container.querySelectorAll('[data-g-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.gToggle;
        opts[key] = !opts[key];
        btn.classList.toggle('is-on', opts[key]);
        rebuildVisibleGraph();
        wakeSim(0.42);
        draw();
      });
    });

    mode3dBtn?.addEventListener('click', () => {
      opts.is3D = !opts.is3D;
      mode3dBtn.textContent = opts.is3D ? '3D' : '2D';
      mode3dBtn.classList.toggle('is-on', opts.is3D);
      if (opts.is3D) {
        cam.goalYaw = 0.52;
        cam.goalPitch = 0.34;
        hintEl.textContent = 'Arraste para orbitar 3D · Scroll zoom · Clique abre nota';
      } else {
        cam.goalYaw = 0;
        cam.goalPitch = 0;
        hintEl.textContent = 'Arraste para mover · Scroll zoom · Clique abre nota';
      }
      wakeSim(0.55);
      fitView(true);
    });

    spinBtn?.addEventListener('click', () => {
      opts.spin = !opts.spin;
      spinBtn.classList.toggle('is-active', opts.spin);
      if (opts.spin) {
        if (!opts.is3D) mode3dBtn?.click();
        wakeSim(0.01);
      }
    });

    container.querySelector('[data-g-generate]')?.addEventListener('click', generateObsidianMap);
    container.querySelector('[data-g-fit]')?.addEventListener('click', () => {
      if (opts.is3D) {
        cam.goalYaw = 0.52;
        cam.goalPitch = 0.34;
      }
      fitView(true);
    });

    const ro = new ResizeObserver(resize);
    ro.observe(stage);

    // Boot inicial: pré-estabiliza posições 3D semânticas e posiciona câmera
    rebuildVisibleGraph();
    resize();
    for (let i = 0; i < 80; i++) tick();
    fitView(false);
    if (!hooks.prefersReducedMotion()) {
      alpha = 0.22;
      rafId = requestAnimationFrame(loop);
    } else {
      alpha = 0;
      draw();
    }

    return {
      destroy() {
        destroyed = true;
        clearTimeout(searchTimer);
        clearTimeout(hideInspectorTimer);
        if (rafId) cancelAnimationFrame(rafId);
        ro.disconnect();
        lightMedia.removeEventListener('change', onThemeChange);
        window.removeEventListener('vault:tag-colors-change', onThemeChange);
      },
    };
  }

  window.VaultGraph = { mount: mountGraph };
})();
