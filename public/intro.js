/* VaultIntro — "Pouso na Barra" (~2.25s) com stack indie 100% offline:
 *   - Som procedural: ZzFX (micro-sintetizador da cena demoscene com panning estéreo e delay)
 *   - Ícones vetoriais: Humbleicons (#home e #share-alt no voo e na barra superior)
 *   - Imagem procedural de fundo: OGL (WebGL GLSL com grão analógico, aura volumétrica e onda de luz)
 *   - Efeitos visuais (VFX): @mojs/core (bursts geométricos e anéis de impacto nos nós e no pouso)
 */
(function () {
  const SOUND_KEY = 'vault:intro-sound';
  const DURATION_MS = 2250;

  let activeRun = null;
  let zzfxMod = null;
  let oglMod = null;
  let soundBank = null;

  // Carrega ZzFX e OGL como ES modules locais (sem bundler, zero CDN)
  const libsReady = Promise.all([
    import('/vendor/zzfx.mjs').then((m) => { zzfxMod = m; }).catch(() => {}),
    Promise.all([
      import('/vendor/ogl/core/Renderer.js'),
      import('/vendor/ogl/core/Program.js'),
      import('/vendor/ogl/core/Mesh.js'),
      import('/vendor/ogl/extras/Triangle.js'),
    ]).then(([r, p, m, t]) => {
      oglMod = { Renderer: r.Renderer, Program: p.Program, Mesh: m.Mesh, Triangle: t.Triangle };
    }).catch(() => {}),
  ]);

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const seg = (t, a, b) => clamp01((t - a) / (b - a));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInCubic = (t) => t * t * t;
  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOutBack = (t) => {
    const c1 = 1.38;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  };

  function parseHexRgb(hex, fallback) {
    const m = String(hex || '').trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!m) return fallback;
    let s = m[1];
    if (s.length === 3) s = s.split('').map((c) => c + c).join('');
    return [
      parseInt(s.slice(0, 2), 16),
      parseInt(s.slice(2, 4), 16),
      parseInt(s.slice(4, 6), 16),
    ];
  }

  function readTheme() {
    const cs = getComputedStyle(document.documentElement);
    const get = (k, fb) => cs.getPropertyValue(k).trim() || fb;
    const isLight = window.matchMedia('(prefers-color-scheme: light)').matches;
    const bgHex = get('--bg', isLight ? '#FAFAFA' : '#111111');
    const inkHex = get('--ink', isLight ? '#171717' : '#ECECEC');
    const ink2Hex = get('--ink-2', isLight ? '#525252' : '#B4B4B4');
    const bg = parseHexRgb(bgHex, isLight ? [250, 250, 250] : [17, 17, 17]);
    const ink = parseHexRgb(inkHex, isLight ? [23, 23, 23] : [236, 236, 236]);
    const ink2 = parseHexRgb(ink2Hex, isLight ? [82, 82, 82] : [180, 180, 180]);
    const sparkCore = isLight ? [18, 18, 18] : [255, 255, 255];
    const sparkTail = isLight ? [92, 92, 92] : [232, 232, 232];
    const sparkGlow = isLight ? 'rgba(20, 20, 20, 0.34)' : 'rgba(255, 255, 255, 0.88)';
    return { isLight, bgHex, inkHex, ink2Hex, bg, ink, ink2, sparkCore, sparkTail, sparkGlow };
  }

  const rgba = (rgb, a) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;

  function isSoundEnabled() {
    try {
      return localStorage.getItem(SOUND_KEY) !== '0';
    } catch {
      return true;
    }
  }

  function setSoundEnabled(enabled) {
    try {
      localStorage.setItem(SOUND_KEY, enabled ? '1' : '0');
    } catch {}
    return enabled;
  }

  /* ───────── 1. Som procedural com ZzFX (demoscene synth + stereo panning) ───────── */
  function getSoundBank() {
    if (soundBank || !zzfxMod?.ZZFX) return soundBank;
    const { ZZFX, ZZFXSound } = zzfxMod;
    ZZFX.volume = 0.24;
    // Parâmetros ZzFX: [vol, rand, freq, attack, sustain, release, shape, curve, slide, dSlide, jump, jTime, rep, noise, mod, crush, delay, sVol, decay, tremolo, filter (<0 = low-pass)]
    soundBank = {
      // Abertura serena em quinta aberta (A3 + E4), sem slide retrô, resolvendo nas notas do raiozinho
      houseOpen: new ZZFXSound([0.46, 0.005, 220.0, 0.055, 0.06, 0.48, 0, 1.0, 0, 0, 0, 0, 0, 0, 0, 0, 0.10, 0.62, 0.06, 0, -850]),
      houseFifth: new ZZFXSound([0.34, 0.005, 329.63, 0.075, 0.05, 0.46, 0, 1.0, 0, 0, 0, 0, 0, 0, 0, 0, 0.12, 0.58, 0.06, 0, -1400]),
      // Brilho suave em A4 ligando a casinha ao grafo
      morphPad: new ZZFXSound([0.24, 0.005, 440.0, 0.12, 0.06, 0.36, 0, 1.0, 0, 0, 0, 0, 0, 0, 0, 0, 0.10, 0.55, 0.05, 0.04, -1500]),
      // Raiozinho em 3 notas diatônicas cristalinas (E5 -> A5 -> C6) com eco sutil
      spark1: new ZZFXSound([0.48, 0.01, ZZFX.getNote(4, 440), 0.009, 0.02, 0.36, 0, 1.0, 0, 0, 0, 0, 0, 0, 0, 0, 0.09, 0.6, 0.04, 0.08, -2800]),
      spark2: new ZZFXSound([0.46, 0.01, ZZFX.getNote(9, 440), 0.009, 0.02, 0.38, 0, 1.0, 0, 0, 0, 0, 0, 0, 0, 0, 0.10, 0.6, 0.04, 0.08, -3200]),
      spark3: new ZZFXSound([0.40, 0.01, ZZFX.getNote(12, 440), 0.009, 0.03, 0.46, 0, 1.0, 0, 0, 0, 0, 0, 0, 0, 0, 0.12, 0.58, 0.05, 0.1, -3600]),
      // Sopro de ar filtrado durante a expansão da malha
      expandAir: new ZZFXSound([0.22, 0.02, 240, 0.16, 0.10, 0.36, 4, 1.0, 0.4, 0, 0, 0, 0, 0.35, 0, 0, 0.07, 0.5, 0.08, 0, -780]),
      // Tick tátil de vidro/madeira quando os ícones pousam no topo esquerdo
      barLand: new ZZFXSound([0.52, 0.01, 1174.66, 0.004, 0.01, 0.14, 0, 1.0, -0.9, 0, 0, 0, 0, 0, 0, 0, 0.05, 0.5, 0.02, 0, -2600]),
    };
    return soundBank;
  }

  function playZzfxCue(key, pan = 0, volume = 1) {
    if (!isSoundEnabled() || !zzfxMod?.ZZFX) return;
    const bank = getSoundBank();
    if (!bank || !bank[key]) return;
    try {
      const ac = zzfxMod.ZZFX.audioContext;
      const fire = () => {
        if (!ac || ac.state !== 'running') return;
        bank[key].play(volume, 1, 0.25, pan, false);
      };
      if (ac && ac.state === 'suspended') {
        ac.resume().then(fire).catch(() => {});
      } else {
        fire();
      }
    } catch {
      // Silencioso caso o navegador bloqueie áudio sem gesto
    }
  }

  /* ───────── 2. Imagem procedural WebGL com OGL (grão analógico + aura volumétrica) ───────── */
  const VERT_SHADER = /* glsl */ `
    attribute vec2 uv;
    attribute vec2 position;
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position, 0.0, 1.0);
    }
  `;

  const FRAG_SHADER = /* glsl */ `
    precision highp float;
    uniform float uTime;
    uniform vec2 uRes;
    uniform vec3 uBg;
    uniform vec3 uInk;
    uniform float uSpark;
    uniform float uWave;
    uniform float uAlpha;
    uniform float uLight;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    void main() {
      vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
      vec2 p = (vUv - 0.5) * aspect;
      float d = length(p);
      float ang = atan(p.y, p.x + 0.00001);

      // Vinheta arquitetônica muito sutil
      float vig = 1.0 - smoothstep(0.12, 0.95, d);
      float grain = (hash(gl_FragCoord.xy + floor(uTime * 36.0)) - 0.5) * 0.032;

      // Aura volumétrica difusa + brilho diagonal sutil de estúdio (sem círculo estático ao redor da casa)
      float rays = 0.5 + 0.5 * sin(ang * 5.0 - uTime * 1.6) * cos(ang * 3.0 + uTime * 0.9);
      float studioGlow = exp(-(p.x * p.x * 7.5 + p.y * p.y * 12.0)) * 0.068;
      float sheen = exp(-abs(p.x * 1.6 - p.y * 1.15 - sin(uTime * 0.85) * 0.08) * 9.0) * exp(-d * 3.2) * 0.042;
      float aura = studioGlow + sheen + exp(-d * 3.6) * 0.125 * uSpark + exp(-d * 2.9) * rays * 0.055 * uSpark;

      // Onda refrativa aparece apenas na expansão real do grafo (zero anel durante a casinha)
      float waveVis = smoothstep(0.0, 0.12, uWave) * (1.0 - uWave);
      float waveR = mix(0.08, 0.78, uWave);
      float waveBand = (1.0 - smoothstep(0.0, 0.024, abs(d - waveR))) * waveVis * 0.15;

      float lightMix = clamp(aura + waveBand, 0.0, 0.32);
      vec3 base = uBg + vec3(grain) + (uLight > 0.5 ? -0.02 : 0.015) * (vig - 0.5);
      vec3 col = mix(base, uInk, lightMix);

      gl_FragColor = vec4(col, clamp(uAlpha, 0.0, 1.0));
    }
  `;

  function createOglStage(glCanvas, theme) {
    if (!oglMod || !glCanvas) return null;
    try {
      const { Renderer, Program, Mesh, Triangle } = oglMod;
      const renderer = new Renderer({
        canvas: glCanvas,
        alpha: true,
        premultipliedAlpha: false,
        antialias: false,
        dpr: Math.min(2, window.devicePixelRatio || 1),
      });
      const gl = renderer.gl;
      gl.clearColor(0, 0, 0, 0);

      const geometry = new Triangle(gl);
      const program = new Program(gl, {
        vertex: VERT_SHADER,
        fragment: FRAG_SHADER,
        transparent: true,
        uniforms: {
          uTime: { value: 0 },
          uRes: { value: [window.innerWidth, window.innerHeight] },
          uBg: { value: theme.bg.map((c) => c / 255) },
          uInk: { value: theme.ink.map((c) => c / 255) },
          uSpark: { value: 0 },
          uWave: { value: 0 },
          uAlpha: { value: 1 },
          uLight: { value: theme.isLight ? 1 : 0 },
        },
      });
      const mesh = new Mesh(gl, { geometry, program });

      const resize = (w, h) => {
        renderer.setSize(w, h);
        program.uniforms.uRes.value = [w, h];
      };
      resize(window.innerWidth, window.innerHeight);

      return {
        resize,
        render(timeSec, spark, wave, alpha) {
          program.uniforms.uTime.value = timeSec;
          program.uniforms.uSpark.value = spark;
          program.uniforms.uWave.value = wave;
          program.uniforms.uAlpha.value = alpha;
          renderer.render({ scene: mesh });
        },
        dispose() {
          try {
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.getExtension('WEBGL_lose_context')?.loseContext();
          } catch {}
          try {
            const fresh = glCanvas.cloneNode(false);
            glCanvas.replaceWith(fresh);
          } catch {}
        },
      };
    } catch {
      return null;
    }
  }

  /* ───────── 3. Efeitos visuais geométricos com @mojs/core ───────── */
  function fireMojsBurst(parent, x, y, opts = {}) {
    const mojs = window.mojs;
    if (!mojs || !parent) return;
    try {
      new mojs.Burst({
        parent,
        left: Math.round(x),
        top: Math.round(y),
        x: 0,
        y: 0,
        radius: opts.radius || { 6: 30 },
        count: opts.count || 6,
        degree: 360,
        angle: opts.angle || { 0: 28 },
        isShowEnd: false,
        children: {
          shape: 'line',
          stroke: opts.color || '#ECECEC',
          strokeWidth: opts.strokeWidth || { 1.4: 0 },
          strokeLinecap: 'round',
          radius: opts.dash || { 5: 1 },
          duration: opts.duration || 520,
          easing: 'cubic.out',
        },
      }).play();
    } catch {}
  }

  function fireMojsRing(parent, x, y, opts = {}) {
    const mojs = window.mojs;
    if (!mojs || !parent) return;
    try {
      new mojs.Shape({
        parent,
        shape: 'circle',
        left: Math.round(x),
        top: Math.round(y),
        x: 0,
        y: 0,
        fill: 'none',
        stroke: opts.color || '#ECECEC',
        strokeWidth: opts.strokeWidth || { 1.5: 0 },
        radius: opts.radius || { 16: 165 },
        opacity: opts.opacity || { 0.42: 0 },
        duration: opts.duration || 820,
        easing: 'quint.out',
        isShowEnd: false,
      }).play();
    } catch {}
  }

  /* ───────── 4. Desenho do raiozinho luminoso (Canvas 2D HiDPI) ───────── */
  function drawSpark(ctx, theme, ax, ay, bx, by, u, alpha) {
    if (u <= 0 || u >= 1 || alpha <= 0.01) return;
    const tail = Math.max(0, u - 0.42);
    const hx = lerp(ax, bx, u);
    const hy = lerp(ay, by, u);
    const tx = lerp(ax, bx, tail);
    const ty = lerp(ay, by, tail);

    const grad = ctx.createLinearGradient(tx, ty, hx, hy);
    grad.addColorStop(0, rgba(theme.sparkTail, 0));
    grad.addColorStop(0.62, rgba(theme.sparkTail, 0.56 * alpha));
    grad.addColorStop(1, rgba(theme.sparkCore, 0.98 * alpha));

    ctx.save();
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.shadowColor = theme.sparkGlow;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(hx, hy);
    ctx.stroke();

    ctx.fillStyle = rgba(theme.sparkCore, 0.98 * alpha);
    ctx.beginPath();
    ctx.arc(hx, hy, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function measureTargets(w, h) {
    const homeEl = document.getElementById('homeTabBtn');
    const graphEl = document.getElementById('graphTabBtn');
    const fallbackHome = { x: Math.min(290, w * 0.26), y: 24 };
    const fallbackGraph = { x: fallbackHome.x + 48, y: 24 };
    const centerOf = (el, fb) => {
      if (!el) return fb;
      const r = el.getBoundingClientRect();
      if (!r || r.width < 4 || r.height < 4) return fb;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    return {
      home: centerOf(homeEl, fallbackHome),
      graph: centerOf(graphEl, fallbackGraph),
      homeEl,
      graphEl,
    };
  }

  function resetFlyGlyphs() {
    for (const id of ['introFlyHome', 'introFlyGraph']) {
      const el = document.getElementById(id);
      if (el) {
        el.style.opacity = '0';
        el.style.transform = '';
      }
    }
  }

  function cleanupClasses() {
    document.documentElement.classList.remove('has-intro');
    const splash = document.getElementById('introSplash');
    if (splash) {
      splash.classList.remove('is-active', 'is-canvas-ready', 'is-revealing');
      splash.hidden = true;
    }
    const vfx = document.getElementById('introVfx');
    if (vfx) vfx.innerHTML = '';
    resetFlyGlyphs();
    const app = document.getElementById('app');
    if (app) app.classList.remove('intro-holding', 'intro-revealing');
  }

  function play(opts = {}) {
    if (activeRun) activeRun.cancel();

    const splash = document.getElementById('introSplash');
    const glCanvas = document.getElementById('introGlCanvas');
    const canvas = document.getElementById('introCanvas');
    const vfxLayer = document.getElementById('introVfx');
    const flyHome = document.getElementById('introFlyHome');
    const flyGraph = document.getElementById('introFlyGraph');
    const app = document.getElementById('app');

    if (!splash || !canvas) {
      cleanupClasses();
      return Promise.resolve();
    }

    const ctx = canvas.getContext('2d');
    const theme = readTheme();
    const sound = opts.sound !== undefined ? opts.sound : isSoundEnabled();

    splash.hidden = false;
    splash.classList.add('is-active');
    splash.classList.remove('is-revealing', 'is-canvas-ready');
    if (vfxLayer) vfxLayer.innerHTML = '';
    resetFlyGlyphs();

    if (app) {
      app.classList.remove('intro-revealing');
      app.classList.add('intro-holding');
    }

    let W = window.innerWidth;
    let H = window.innerHeight;
    let DPR = Math.min(2, window.devicePixelRatio || 1);
    let targets = measureTargets(W, H);
    let oglStage = null;

    const resize = () => {
      W = window.innerWidth;
      H = window.innerHeight;
      DPR = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(W * DPR);
      canvas.height = Math.round(H * DPR);
      if (oglStage) oglStage.resize(W, H);
      targets = measureTargets(W, H);
    };
    resize();
    window.addEventListener('resize', resize);

    return new Promise((resolve) => {
      let rafId = 0;
      let startTime = 0;
      let finished = false;
      let revealedUI = false;
      let landedButtons = false;
      const firedCues = new Set();

      const onceCue = (key, cond, fn) => {
        if (cond && !firedCues.has(key)) {
          firedCues.add(key);
          fn();
        }
      };

      const finish = () => {
        if (finished) return;
        finished = true;
        cancelAnimationFrame(rafId);
        window.removeEventListener('resize', resize);
        window.removeEventListener('keydown', onSkipKey);
        splash.removeEventListener('pointerdown', onSkipPointer);
        if (oglStage) {
          oglStage.dispose();
          oglStage = null;
        }
        cleanupClasses();
        if (activeRun && activeRun.finish === finish) activeRun = null;
        if (typeof opts.onComplete === 'function') opts.onComplete();
        resolve();
      };

      const onSkipKey = (e) => { if (e.key === 'Escape') finish(); };
      const onSkipPointer = () => { finish(); };
      window.addEventListener('keydown', onSkipKey);
      splash.addEventListener('pointerdown', onSkipPointer);

      activeRun = { cancel: finish, finish };

      // 5 vértices da casinha -> 5 nós da constelação
      const hPts = [
        [0, -28],    // 0: topo do telhado
        [-28, -4],   // 1: beiral esquerdo
        [28, -4],    // 2: beiral direito
        [-20, 26],   // 3: base esquerda
        [20, 26],    // 4: base direita
      ];
      const gPts = [
        [0, -40],    // 0: topo
        [-46, -6],   // 1: esquerda
        [46, -6],    // 2: direita
        [-20, 40],   // 3: baixo esquerda
        [36, 34],    // 4: baixo direita
      ];

      function drawFrame(p, elapsedSec) {
        const cx = W / 2;
        const cy = H / 2;

        // Fundo dissolve suavemente entre 58% e 88%
        const bgAlpha = 1 - easeInOutCubic(seg(p, 0.58, 0.88));
        const sparkEnergy = seg(p, 0.34, 0.48) * (1 - seg(p, 0.68, 0.86));
        const waveT = easeOutCubic(seg(p, 0.56, 0.90));

        // Camada WebGL (OGL): imagem procedural de fundo com grão + aura volumétrica
        if (oglStage) {
          oglStage.render(elapsedSec, sparkEnergy, waveT, bgAlpha);
        }

        ctx.save();
        ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
        ctx.clearRect(0, 0, W, H);

        // Fallback sólido caso WebGL não esteja disponível
        if (!oglStage && bgAlpha > 0.004) {
          ctx.fillStyle = rgba(theme.bg, bgAlpha);
          ctx.fillRect(0, 0, W, H);
        }

        // Revela a interface real sob o splash
        if (!revealedUI && p >= 0.56) {
          revealedUI = true;
          targets = measureTargets(W, H);
          splash.classList.add('is-revealing');
          if (app) {
            app.classList.remove('intro-holding');
            app.classList.add('intro-revealing');
          }
          if (typeof opts.onRevealStart === 'function') opts.onRevealStart();
        }

        const intro = easeOutBack(seg(p, 0.0, 0.23));
        const morph = easeInOutCubic(seg(p, 0.23, 0.48));
        const meshExpand = easeInCubic(seg(p, 0.58, 0.90));
        const meshAlpha = clamp01(seg(p, 0.0, 0.12)) * (1 - easeInOutCubic(seg(p, 0.60, 0.88)));
        const fly = easeInOutCubic(seg(p, 0.56, 0.82));

        const sc = lerp(0.80, 1.0, clamp01(intro)) * lerp(1.0, 2.25, meshExpand);
        const pts = hPts.map((hp, i) => [
          lerp(hp[0], gPts[i][0], morph),
          lerp(hp[1], gPts[i][1], morph),
        ]);

        // Cues sincronizados de Som (ZzFX) + VFX (@mojs/core)
        if (sound) {
          onceCue('s-house-1', p >= 0.02, () => playZzfxCue('houseOpen', -0.10, 0.95));
          onceCue('s-house-2', p >= 0.06, () => playZzfxCue('houseFifth', 0.10, 0.90));
          onceCue('s-morph', p >= 0.25, () => playZzfxCue('morphPad', 0, 0.80));
          onceCue('s-spark1', p >= 0.37, () => playZzfxCue('spark1', -0.35, 0.95));
          onceCue('s-spark2', p >= 0.45, () => playZzfxCue('spark2', 0.0, 0.95));
          onceCue('s-spark3', p >= 0.53, () => playZzfxCue('spark3', 0.35, 0.95));
          onceCue('s-expand', p >= 0.58, () => playZzfxCue('expandAir', 0, 0.9));
          onceCue('s-land', p >= 0.82, () => playZzfxCue('barLand', -0.45, 1.0));
        }

        onceCue('vfx-node0', p >= 0.44, () => {
          fireMojsBurst(vfxLayer, cx + pts[0][0] * sc, cy + pts[0][1] * sc, {
            color: theme.inkHex, radius: { 5: 24 }, count: 6, duration: 480,
          });
        });
        onceCue('vfx-node2', p >= 0.51, () => {
          fireMojsBurst(vfxLayer, cx + pts[2][0] * sc, cy + pts[2][1] * sc, {
            color: theme.inkHex, radius: { 5: 24 }, count: 6, duration: 480,
          });
        });
        onceCue('vfx-node4', p >= 0.62, () => {
          fireMojsBurst(vfxLayer, cx + pts[4][0] * sc, cy + pts[4][1] * sc, {
            color: theme.inkHex, radius: { 6: 28 }, count: 7, duration: 520,
          });
        });
        onceCue('vfx-expand', p >= 0.58, () => {
          fireMojsRing(vfxLayer, cx, cy, {
            color: theme.inkHex, radius: { 18: 176 }, strokeWidth: { 1.4: 0 }, duration: 840,
          });
          fireMojsRing(vfxLayer, cx, cy, {
            color: theme.ink2Hex, radius: { 10: 118 }, strokeWidth: { 1.0: 0 }, duration: 720, opacity: { 0.32: 0 },
          });
        });

        // 1. Centro: casinha -> morph nos 5 nós do grafo -> raiozinho em cadeia -> expansão
        if (meshAlpha > 0.01) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.scale(sc, sc);

          // Contorno da casinha (some suavemente conforme o grafo se forma)
          const houseA = meshAlpha * (1 - seg(morph, 0.24, 0.86));
          if (houseA > 0.01) {
            ctx.strokeStyle = rgba(theme.ink, houseA);
            ctx.lineWidth = 2.05;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(pts[1][0], pts[1][1]);
            ctx.lineTo(pts[0][0], pts[0][1]);
            ctx.lineTo(pts[2][0], pts[2][1]);
            ctx.moveTo(pts[1][0] + 5.5 * (1 - morph), pts[1][1] + 1 * (1 - morph));
            ctx.lineTo(pts[3][0], pts[3][1]);
            ctx.lineTo(pts[4][0], pts[4][1]);
            ctx.lineTo(pts[2][0] - 5.5 * (1 - morph), pts[2][1] + 1 * (1 - morph));
            ctx.stroke();

            // Portinha em arco (assinatura do Vault)
            const doorA = meshAlpha * (1 - seg(morph, 0.0, 0.42));
            if (doorA > 0.01) {
              ctx.strokeStyle = rgba(theme.ink2, doorA * 0.9);
              ctx.lineWidth = 1.65;
              ctx.beginPath();
              ctx.moveTo(-7.2, 26);
              ctx.lineTo(-7.2, 12);
              ctx.arc(0, 12, 7.2, Math.PI, 0, false);
              ctx.lineTo(7.2, 26);
              ctx.stroke();
            }
          }

          // Arestas do grafo + raiozinho cadenciado correndo em cadeia
          const edges = [[1, 0], [0, 2], [2, 3], [3, 4], [1, 3]];
          const gA = meshAlpha * seg(morph, 0.18, 0.85);
          if (gA > 0.01) {
            ctx.strokeStyle = rgba(theme.ink2, gA * 0.48);
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            for (const [a, b] of edges) {
              ctx.moveTo(pts[a][0], pts[a][1]);
              ctx.lineTo(pts[b][0], pts[b][1]);
            }
            ctx.stroke();

            // Raiozinho em sequência (mais lento e legível): 1 -> 0 -> 2 -> 3 -> 4 + 1 -> 3
            const hops = [
              [1, 0, 0.35, 0.46],
              [0, 2, 0.42, 0.53],
              [2, 3, 0.49, 0.60],
              [3, 4, 0.55, 0.67],
              [1, 3, 0.47, 0.60],
            ];
            const nodeGlow = [0, 0, 0, 0, 0];
            for (const [a, b, t0, t1] of hops) {
              const u = seg(p, t0, t1);
              if (u > 0 && u < 1) {
                drawSpark(ctx, theme, pts[a][0], pts[a][1], pts[b][0], pts[b][1], u, meshAlpha);
              }
              if (u > 0.72) nodeGlow[b] = Math.max(nodeGlow[b], 1 - seg(p, t1, t1 + 0.14));
            }
            nodeGlow[1] = Math.max(nodeGlow[1], seg(p, 0.33, 0.41) * (1 - seg(p, 0.45, 0.59)));

            // Nós nos 5 vértices
            const baseR = lerp(1.0, 4.4, seg(morph, 0.16, 0.9));
            pts.forEach(([x, y], i) => {
              const glow = nodeGlow[i];
              const r = baseR + glow * 1.65;
              if (glow > 0.02) {
                ctx.strokeStyle = rgba(theme.sparkCore, glow * 0.52 * meshAlpha);
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.arc(x, y, r + 6.5 * (1 - glow * 0.32), 0, Math.PI * 2);
                ctx.stroke();
              }
              ctx.fillStyle = glow > 0.12
                ? rgba(theme.sparkCore, meshAlpha)
                : rgba(theme.ink, gA * 0.96);
              ctx.beginPath();
              ctx.arc(x, y, r, 0, Math.PI * 2);
              ctx.fill();
            });
          }

          ctx.restore();
        }

        // 2. Voo sincronizado dos ícones reais da Humbleicons (#home e #share-alt) até a barra superior
        if (flyHome && flyGraph) {
          if (fly > 0.008 && fly < 0.995) {
            const arcLift = Math.sin(fly * Math.PI) * -Math.min(68, H * 0.09);
            const hx = lerp(cx - 22, targets.home.x, fly);
            const hy = lerp(cy, targets.home.y, fly) + arcLift;
            const gx = lerp(cx + 22, targets.graph.x, fly);
            const gy = lerp(cy, targets.graph.y, fly) + arcLift * 0.88;
            const glyphScale = lerp(1.72, 1.0, fly);
            const glyphAlpha = clamp01(seg(fly, 0.0, 0.20)) * (1 - seg(fly, 0.88, 1.0));

            flyHome.style.opacity = glyphAlpha.toFixed(3);
            flyHome.style.transform = `translate3d(${hx.toFixed(1)}px, ${hy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${glyphScale.toFixed(3)})`;

            flyGraph.style.opacity = (glyphAlpha * 0.92).toFixed(3);
            flyGraph.style.transform = `translate3d(${gx.toFixed(1)}px, ${gy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${glyphScale.toFixed(3)})`;
          } else {
            flyHome.style.opacity = '0';
            flyGraph.style.opacity = '0';
          }
        }

        // 3. Pouso nos botões reais + bursts do Mo.js exatamente sobre eles
        if (!landedButtons && p >= 0.82) {
          landedButtons = true;
          targets = measureTargets(W, H);
          fireMojsBurst(vfxLayer, targets.home.x, targets.home.y, {
            color: theme.inkHex, radius: { 8: 26 }, count: 7, dash: { 4: 0.5 }, strokeWidth: { 1.2: 0 }, duration: 390,
          });
          fireMojsBurst(vfxLayer, targets.graph.x, targets.graph.y, {
            color: theme.ink2Hex, radius: { 7: 23 }, count: 6, dash: { 3.5: 0.5 }, strokeWidth: { 1.1: 0 }, duration: 380, angle: { 15: 42 },
          });
          for (const el of [targets.homeEl, targets.graphEl]) {
            if (!el) continue;
            el.classList.remove('intro-landed');
            void el.offsetWidth;
            el.classList.add('intro-landed');
            setTimeout(() => el.classList.remove('intro-landed'), 480);
          }
        }

        ctx.restore();
      }

      // Frame 0 sólido imediato antes de inicializar WebGL/ESM
      drawFrame(0, 0);
      splash.classList.add('is-canvas-ready');

      const beginLoop = async () => {
        if (finished) return;
        await libsReady;
        if (finished) return;

        oglStage = createOglStage(glCanvas, theme);
        if (oglStage) oglStage.resize(W, H);
        if (sound) getSoundBank();

        startTime = performance.now();
        const tick = (now) => {
          if (finished) return;
          const elapsedMs = now - startTime;
          const p = clamp01(elapsedMs / DURATION_MS);
          drawFrame(p, elapsedMs / 1000);
          if (p < 1) {
            rafId = requestAnimationFrame(tick);
          } else {
            finish();
          }
        };
        rafId = requestAnimationFrame(tick);
      };

      if (opts.waitForReveal && typeof opts.waitForReveal.then === 'function') {
        let started = false;
        const go = () => {
          if (started) return;
          started = true;
          beginLoop();
        };
        opts.waitForReveal.then(go).catch(go);
        setTimeout(go, 450);
      } else {
        requestAnimationFrame(() => beginLoop());
      }
    });
  }

  window.VaultIntro = {
    play,
    isSoundEnabled,
    setSoundEnabled,
    cleanup: cleanupClasses,
  };
})();
