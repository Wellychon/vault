// Motor semântico 3D local (100% offline, sem dependências):
// Extração multi-campo (título, headings, tags, wikilinks, bigramas e subpalavras 4-gram),
// TF-IDF + kernel híbrido semântico-estrutural, projeção 3D real via Classical MDS / PCA
// (decomposição espectral nos 3 principais eixos latentes), clusterização k-means++ e busca vetorial.

const STOPWORDS = new Set([
  // Português
  'a', 'ao', 'aos', 'as', 'ate', 'com', 'como', 'da', 'das', 'de', 'dela', 'delas', 'dele', 'deles',
  'depois', 'do', 'dos', 'e', 'ela', 'elas', 'ele', 'eles', 'em', 'entre', 'era', 'eram', 'essa',
  'essas', 'esse', 'esses', 'esta', 'estas', 'este', 'estes', 'eu', 'foi', 'foram', 'ha', 'isso',
  'isto', 'ja', 'la', 'lhe', 'lhes', 'lo', 'mas', 'me', 'mesma', 'mesmo', 'meu', 'meus', 'minha',
  'minhas', 'muito', 'muitos', 'na', 'nas', 'nem', 'no', 'nos', 'nossa', 'nossas', 'nosso', 'nossos',
  'num', 'numa', 'o', 'os', 'ou', 'para', 'pela', 'pelas', 'pelo', 'pelos', 'por', 'porque', 'qual',
  'quando', 'que', 'quem', 'se', 'seja', 'sem', 'ser', 'sera', 'seu', 'seus', 'so', 'sobre', 'somos',
  'sua', 'suas', 'tambem', 'te', 'tem', 'tendo', 'ter', 'teu', 'teus', 'toda', 'todas', 'todo', 'todos',
  'tu', 'tua', 'tuas', 'tudo', 'um', 'uma', 'umas', 'uns', 'vai', 'vao', 'voce', 'voces', 'vos',
  'ainda', 'antes', 'agora', 'apenas', 'aqui', 'assim', 'bem', 'cada', 'dentro', 'entao', 'fazer',
  'feito', 'feita', 'fora', 'mais', 'menos', 'nada', 'neste', 'nesta', 'nesse', 'nessa', 'nunca',
  'onde', 'outra', 'outras', 'outro', 'outros', 'pode', 'podem', 'quase', 'sempre', 'sendo', 'sim',
  'nao', 'nota', 'notas', 'vault', 'arquivo', 'arquivos', 'texto', 'pagina', 'item', 'itens', 'coisa',
  'coisas', 'forma', 'jeito', 'parte', 'ponto', 'dia', 'dias', 'vez', 'vezes', 'uso', 'usar', 'use',
  // Inglês
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'but', 'by', 'can', 'could', 'did',
  'do', 'does', 'doing', 'done', 'for', 'from', 'had', 'has', 'have', 'having', 'he', 'her', 'here',
  'hers', 'him', 'his', 'how', 'if', 'in', 'into', 'is', 'it', 'its', 'just', 'like', 'make', 'made',
  'many', 'may', 'me', 'more', 'most', 'much', 'my', 'no', 'nor', 'not', 'now', 'of', 'on', 'only',
  'or', 'other', 'our', 'ours', 'out', 'over', 'own', 'same', 'she', 'should', 'so', 'some', 'such',
  'than', 'that', 'the', 'their', 'theirs', 'them', 'then', 'there', 'these', 'they', 'this', 'those',
  'through', 'to', 'too', 'under', 'up', 'use', 'used', 'using', 'very', 'was', 'we', 'were', 'what',
  'when', 'where', 'which', 'while', 'who', 'why', 'will', 'with', 'would', 'you', 'your', 'yours',
  'about', 'after', 'all', 'also', 'any', 'because', 'before', 'between', 'both', 'each', 'few',
]);

function stripAccents(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

// Stemmer leve PT/EN para aproximar variações morfológicas (ex.: investimento/investidor/investir)
function lightStem(w) {
  if (w.length <= 4) return w;
  const ptRules = [
    /(acoes|icoes|ucoes|coes)$/,
    /(acao|icao|ucao|cao)$/,
    /(amentos|imentos|mentos|amento|imento|mento)$/,
    /(idades|idade)$/,
    /(adores|adoras|ador|adora|idores|idor)$/,
    /(aveis|iveis|avel|ivel)$/,
    /(mente)$/,
    /(ando|endo|indo)$/,
    /(ados|adas|idos|idas|ado|ada|ido|ida)$/,
    /(ismos|ismo|istas|ista)$/,
    /(icos|icas|ico|ica)$/,
    /(ivos|ivas|ivo|iva)$/,
    /(oes|aes|ais|eis|ois)$/,
    /(ing|tion|sion|ment|ness|able|ible|ies|ers|ed|es|s)$/,
  ];
  for (const re of ptRules) {
    if (re.test(w)) {
      const cut = w.replace(re, '');
      if (cut.length >= 3) return cut;
    }
  }
  return w;
}

function cleanMarkdownForTokens(src) {
  return String(src || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, a, b) => ` ${a} ${b || ''} `)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, ' $1 ')
    .replace(/<[^>]+>/g, ' ');
}

function tokenizeWords(text) {
  const rawMatches = String(text || '').match(/[\p{L}\p{N}]+/gu) || [];
  const out = [];
  for (const raw of rawMatches) {
    const norm = stripAccents(raw);
    if (norm.length < 3 || /^\d+$/.test(norm) || STOPWORDS.has(norm)) continue;
    const stem = lightStem(norm);
    if (stem.length < 3 || STOPWORDS.has(stem)) continue;
    out.push({ raw: raw.toLowerCase(), norm, stem });
  }
  return out;
}

function hash4Gram(gram) {
  let h = 2166136261;
  for (let i = 0; i < gram.length; i++) {
    h ^= gram.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 256;
}

function addWeightedFeatures(counts, stemSurface, text, weight, includeSubwords = true) {
  const tokens = tokenizeWords(text);
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i];
    const key = `w:${tk.stem}`;
    counts.set(key, (counts.get(key) || 0) + weight);

    // Guarda forma legível mais frequente/curta para exibir rótulos de clusters e conceitos
    if (stemSurface) {
      const prev = stemSurface.get(tk.stem);
      if (!prev || (tk.raw.length >= 3 && tk.raw.length < prev.length)) {
        stemSurface.set(tk.stem, tk.raw);
      }
    }

    // Bigramas conceituais (ex.: "venture capital", "banco ideias", "service software")
    if (i + 1 < tokens.length) {
      const next = tokens[i + 1];
      if (next.stem !== tk.stem) {
        const bg = `b:${tk.stem}_${next.stem}`;
        counts.set(bg, (counts.get(bg) || 0) + weight * 1.25);
      }
    }

    // Subpalavras 4-gram estilo FastText (aproxima radicais/variações entre PT e EN)
    if (includeSubwords && tk.norm.length >= 5) {
      const padded = `<${tk.norm}>`;
      const subW = weight * 0.22;
      for (let k = 0; k <= padded.length - 4; k++) {
        const bucket = `c:${hash4Gram(padded.slice(k, k + 4))}`;
        counts.set(bucket, (counts.get(bucket) || 0) + subW);
      }
    }
  }
}

function extractNoteFeatures(note, globalStemSurface) {
  const counts = new Map();
  const body = String(note.body || '');

  // 1. Título (peso alto)
  addWeightedFeatures(counts, globalStemSurface, note.title, 3.2, true);

  // 2. Headings (#, ##, ###)
  const headings = [...body.matchAll(/^#{1,4}\s+(.+)$/gm)].map((m) => m[1]).join(' ');
  if (headings) addWeightedFeatures(counts, globalStemSurface, headings, 2.1, true);

  // 3. Tags (#tag)
  if (note.tags?.length) {
    addWeightedFeatures(counts, globalStemSurface, note.tags.join(' '), 2.8, true);
  }

  // 4. Wikilinks explícitos
  if (note.links?.length) {
    addWeightedFeatures(counts, globalStemSurface, note.links.join(' '), 2.0, false);
  }

  // 5. Pasta / contexto hierárquico
  const folder = note.path.includes('/') ? note.path.slice(0, note.path.lastIndexOf('/')) : '';
  if (folder) {
    addWeightedFeatures(counts, globalStemSurface, folder.replace(/[/_-]+/g, ' '), 1.4, false);
  }

  // 6. Corpo limpo (Markdown sem blocos de código)
  addWeightedFeatures(counts, globalStemSurface, cleanMarkdownForTokens(body), 1.0, true);

  return counts;
}

// Decomposição espectral (Power Iteration com deflação de Gram-Schmidt) em matriz simétrica NxN
function topEigenvectors(matrix, dim = 3) {
  const n = matrix.length;
  const vecs = [];
  const vals = [];

  for (let d = 0; d < dim; d++) {
    // Vetor inicial determinístico (não-nulo, variando por dimensão)
    let v = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      v[i] = Math.sin((i + 1) * (d + 1.6180339887) * 2.3999632297) + 0.13 * Math.cos((i + 3) * (d + 1));
    }

    // Ortogonaliza contra autovetores anteriores
    const ortho = (vec) => {
      for (const prev of vecs) {
        let dot = 0;
        for (let i = 0; i < n; i++) dot += vec[i] * prev[i];
        for (let i = 0; i < n; i++) vec[i] -= dot * prev[i];
      }
      let norm = 0;
      for (let i = 0; i < n; i++) norm += vec[i] * vec[i];
      norm = Math.sqrt(norm);
      if (norm > 1e-10) {
        for (let i = 0; i < n; i++) vec[i] /= norm;
      }
      return norm;
    };

    ortho(v);
    let lambda = 0;

    for (let iter = 0; iter < 65; iter++) {
      const next = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const row = matrix[i];
        let sum = 0;
        for (let j = 0; j < n; j++) sum += row[j] * v[j];
        next[i] = sum;
      }
      // Remove projeção dos autovetores já encontrados
      for (let p = 0; p < vecs.length; p++) {
        const prev = vecs[p];
        let dot = 0;
        for (let i = 0; i < n; i++) dot += next[i] * prev[i];
        for (let i = 0; i < n; i++) next[i] -= dot * prev[i];
      }
      let rayleigh = 0;
      for (let i = 0; i < n; i++) rayleigh += v[i] * next[i];
      lambda = rayleigh;

      const norm = ortho(next);
      if (norm < 1e-9) break;
      v = next;
    }

    vals.push(Math.max(0, lambda));
    vecs.push(v);
  }

  return { vals, vecs };
}

// Projeção 3D real via Classical Multidimensional Scaling (MDS) sobre o kernel semântico
function projectTo3D(simMatrix) {
  const n = simMatrix.length;
  if (n === 0) return [];
  if (n === 1) return [{ x: 0, y: 0, z: 0 }];

  // Matriz de distâncias quadráticas D^2 = 2 * (1 - K)
  const D2 = Array.from({ length: n }, () => new Float64Array(n));
  const rowMean = new Float64Array(n);
  let grandMean = 0;

  for (let i = 0; i < n; i++) {
    let rs = 0;
    for (let j = 0; j < n; j++) {
      const d2 = i === j ? 0 : Math.max(0, 2 * (1 - simMatrix[i][j]));
      D2[i][j] = d2;
      rs += d2;
    }
    rowMean[i] = rs / n;
    grandMean += rs;
  }
  grandMean /= (n * n);

  // Matriz de Gram duplamente centrada B = -0.5 * H * D^2 * H
  const B = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      B[i][j] = -0.5 * (D2[i][j] - rowMean[i] - rowMean[j] + grandMean);
    }
  }

  const { vals, vecs } = topEigenvectors(B, 3);
  const scaleX = Math.sqrt(vals[0] || 0);
  const scaleY = Math.sqrt(vals[1] || 0);
  const scaleZ = Math.sqrt(vals[2] || 0);

  const raw = [];
  for (let i = 0; i < n; i++) {
    // Em cofres muito pequenos onde o 3º autovalor é ~0, preserva profundidade suave determinística
    const x = vecs[0][i] * (scaleX > 1e-4 ? scaleX : 0.45);
    const y = vecs[1][i] * (scaleY > 1e-4 ? scaleY : 0.35);
    const z = scaleZ > 1e-4
      ? vecs[2][i] * scaleZ
      : Math.sin((i + 1) * 2.3999632297) * 0.28 * (scaleX || 0.5);
    raw.push({ x, y, z });
  }

  // Centraliza e normaliza para raio confortável no espaço 3D proporcional ao tamanho do cofre
  let mx = 0, my = 0, mz = 0;
  for (const p of raw) { mx += p.x; my += p.y; mz += p.z; }
  mx /= n; my /= n; mz /= n;

  let maxR = 1e-6;
  for (const p of raw) {
    p.x -= mx; p.y -= my; p.z -= mz;
    const r = Math.hypot(p.x, p.y, p.z);
    if (r > maxR) maxR = r;
  }

  const targetRadius = Math.min(340, Math.max(155, 115 + Math.sqrt(n) * 32));
  const k = targetRadius / maxR;
  return raw.map((p) => ({
    x: Number((p.x * k).toFixed(2)),
    y: Number((p.y * k).toFixed(2)),
    z: Number((p.z * k).toFixed(2)),
  }));
}

// Clusterização semântica k-means++ determinística em 3D + extração de tópicos
function clusterSemanticSpace(coords, docVectors, notes, stemSurface) {
  const n = coords.length;
  if (n === 0) return { assignments: [], clusters: [] };
  const k = n <= 3 ? 1 : Math.min(7, Math.max(2, Math.round(Math.sqrt(n / 1.8))));

  // Inicialização determinística k-means++ (mais distante do centróide anterior)
  const centroids = [{ ...coords[0] }];
  while (centroids.length < k) {
    let bestIdx = 0;
    let bestDist = -1;
    for (let i = 0; i < n; i++) {
      let minD = Infinity;
      for (const c of centroids) {
        const dx = coords[i].x - c.x;
        const dy = coords[i].y - c.y;
        const dz = coords[i].z - c.z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < minD) minD = d;
      }
      if (minD > bestDist) {
        bestDist = minD;
        bestIdx = i;
      }
    }
    centroids.push({ ...coords[bestIdx] });
  }

  const assignments = new Array(n).fill(0);
  for (let iter = 0; iter < 14; iter++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const dx = coords[i].x - centroids[c].x;
        const dy = coords[i].y - centroids[c].y;
        const dz = coords[i].z - centroids[c].z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bestD) { bestD = d; bestC = c; }
      }
      if (assignments[i] !== bestC) {
        assignments[i] = bestC;
        changed = true;
      }
    }
    for (let c = 0; c < k; c++) {
      let sx = 0, sy = 0, sz = 0, cnt = 0;
      for (let i = 0; i < n; i++) {
        if (assignments[i] === c) {
          sx += coords[i].x; sy += coords[i].y; sz += coords[i].z; cnt++;
        }
      }
      if (cnt > 0) centroids[c] = { x: sx / cnt, y: sy / cnt, z: sz / cnt };
    }
    if (!changed) break;
  }

  const clusters = [];
  for (let c = 0; c < k; c++) {
    const memberIdx = [];
    for (let i = 0; i < n; i++) if (assignments[i] === c) memberIdx.push(i);
    if (!memberIdx.length) continue;

    // Soma TF-IDF das palavras (w:) dos membros para nomear o cluster automaticamente
    const termScore = new Map();
    for (const i of memberIdx) {
      for (const [feat, val] of docVectors[i].vec) {
        if (!feat.startsWith('w:')) continue;
        const stem = feat.slice(2);
        termScore.set(stem, (termScore.get(stem) || 0) + val);
      }
    }
    const topWords = [...termScore.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([stem]) => stemSurface.get(stem) || stem);

    const ctr = centroids[c];
    let maxD = 42;
    for (const i of memberIdx) {
      const d = Math.hypot(coords[i].x - ctr.x, coords[i].y - ctr.y, coords[i].z - ctr.z);
      if (d + 28 > maxD) maxD = d + 28;
    }

    clusters.push({
      id: c,
      label: topWords.length ? topWords.join(' · ') : (notes[memberIdx[0]]?.title || `Grupo ${c + 1}`),
      keywords: topWords,
      size: memberIdx.length,
      x: Number(ctr.x.toFixed(2)),
      y: Number(ctr.y.toFixed(2)),
      z: Number(ctr.z.toFixed(2)),
      radius: Number(maxD.toFixed(1)),
      members: memberIdx.map((i) => notes[i].path),
    });
  }

  return { assignments, clusters };
}

function dotFloat32(a, b) {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) sum += a[i] * b[i];
  return sum;
}

function calibrateNeuralCosine(rawCos, baseline = 0.80) {
  const floor = Math.min(0.84, Math.max(0.70, baseline));
  const ceil = Math.max(floor + 0.12, 0.945);
  return Math.max(0, Math.min(1, (rawCos - floor) / (ceil - floor)));
}

function buildSemanticGraph(notes, vaultName, vaultPath, neuralBundle = null) {
  const n = notes.length;
  const neuralMap = neuralBundle?.vectors instanceof Map && neuralBundle.vectors.size > 0
    ? neuralBundle.vectors
    : null;
  const neuralBaseline = Number.isFinite(neuralBundle?.baseline) ? neuralBundle.baseline : 0.80;
  let neuralMatchesCount = 0;
  if (neuralMap) {
    for (const note of notes) if (neuralMap.has(note.path)) neuralMatchesCount++;
  }
  const hasNeural = Boolean(neuralMap && neuralMatchesCount >= Math.min(2, n));
  const byKey = new Map();
  for (const note of notes) {
    byKey.set(note.path.replace(/\.md$/i, '').toLowerCase(), note);
    if (!byKey.has(note.title.toLowerCase())) byKey.set(note.title.toLowerCase(), note);
  }

  // 1. Extração de features + vocabulário TF-IDF
  const stemSurface = new Map();
  const rawDocs = notes.map((note) => extractNoteFeatures(note, stemSurface));
  const df = new Map();
  for (const counts of rawDocs) {
    for (const feat of counts.keys()) df.set(feat, (df.get(feat) || 0) + 1);
  }

  const idfMap = new Map();
  for (const [feat, d] of df) {
    idfMap.set(feat, Math.log((1 + n) / (1 + d)) + 1);
  }

  const docVectors = rawDocs.map((counts) => {
    const vec = new Map();
    let normSq = 0;
    for (const [feat, tf] of counts) {
      const w = (1 + Math.log(tf)) * (idfMap.get(feat) || 1);
      vec.set(feat, w);
      normSq += w * w;
    }
    const norm = Math.sqrt(normSq) || 1;
    for (const [feat, w] of vec) vec.set(feat, w / norm);
    return { vec };
  });

  // 2. Conexões estruturais explícitas (wikilinks, tags, menções, pastas)
  const edges = [];
  const seenWiki = new Set();
  const seenTag = new Set();
  const seenSemantic = new Set();
  const wikiBoost = new Set();
  const tagCounts = new Map();
  const mentionBoost = new Set();

  const pairKeyOf = (a, b) => (a < b ? `${a}\0${b}` : `${b}\0${a}`);

  const degreeByPath = new Map(notes.map((x) => [x.path, 0]));
  for (const note of notes) {
    for (const link of note.links) {
      const target = byKey.get(link.toLowerCase().replace(/\.md$/i, ''));
      if (!target || target.path === note.path) continue;
      const pk = pairKeyOf(note.path, target.path);
      if (seenWiki.has(pk)) continue;
      seenWiki.add(pk);
      wikiBoost.add(pk);
      edges.push({ source: note.path, target: target.path, type: 'wikilink', weight: 1, sharedTerms: [] });
      degreeByPath.set(note.path, (degreeByPath.get(note.path) || 0) + 1);
      degreeByPath.set(target.path, (degreeByPath.get(target.path) || 0) + 1);
    }
  }

  const byTag = new Map();
  for (const note of notes) {
    for (const t of note.tags) {
      if (!byTag.has(t)) byTag.set(t, []);
      byTag.get(t).push(note.path);
    }
  }
  for (const [tag, group] of byTag) {
    if (group.length < 2 || group.length > 40) continue;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const pk = pairKeyOf(group[i], group[j]);
        tagCounts.set(pk, (tagCounts.get(pk) || 0) + 1);
        if (seenWiki.has(pk) || seenTag.has(pk)) continue;
        seenTag.add(pk);
        edges.push({ source: group[i], target: group[j], type: 'tag', tag, weight: 0.45, sharedTerms: [`#${tag}`] });
      }
    }
  }

  // Menções de título não linkadas
  const normBodies = notes.map((note) => stripAccents(note.body));
  const titleNeedles = notes.map((note) => stripAccents(note.title.trim()));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j || titleNeedles[j].length < 4) continue;
      if (normBodies[i].includes(titleNeedles[j])) {
        mentionBoost.add(pairKeyOf(notes[i].path, notes[j].path));
      }
    }
  }

  // 3. Matriz de similaridade cosseno exata + kernel híbrido para projeção 3D
  const cosineMatrix = Array.from({ length: n }, () => new Float64Array(n));
  const hybridKernel = Array.from({ length: n }, () => new Float64Array(n));
  const sharedTermsCache = new Map();

  for (let i = 0; i < n; i++) {
    cosineMatrix[i][i] = 1;
    hybridKernel[i][i] = 1;
    const va = docVectors[i].vec;
    const folderA = notes[i].path.includes('/') ? notes[i].path.slice(0, notes[i].path.lastIndexOf('/')) : '';

    for (let j = i + 1; j < n; j++) {
      const vb = docVectors[j].vec;
      const [small, big] = va.size <= vb.size ? [va, vb] : [vb, va];
      let dot = 0;
      const wordHits = [];
      for (const [feat, wa] of small) {
        const wb = big.get(feat);
        if (!wb) continue;
        const prod = wa * wb;
        dot += prod;
        if (feat.startsWith('w:')) wordHits.push([feat.slice(2), prod]);
      }

      const lexCos = Math.min(1, Math.max(0, dot));
      const nvA = hasNeural ? neuralMap.get(notes[i].path) : null;
      const nvB = hasNeural ? neuralMap.get(notes[j].path) : null;
      const neuralCos = (nvA && nvB) ? calibrateNeuralCosine(dotFloat32(nvA, nvB), neuralBaseline) : 0;
      const cos = (nvA && nvB) ? Math.min(1, neuralCos * 0.74 + lexCos * 0.26) : lexCos;
      cosineMatrix[i][j] = cos;
      cosineMatrix[j][i] = cos;

      const pk = pairKeyOf(notes[i].path, notes[j].path);
      const folderB = notes[j].path.includes('/') ? notes[j].path.slice(0, notes[j].path.lastIndexOf('/')) : '';
      let kVal = cos;
      if (wikiBoost.has(pk)) kVal += 0.34;
      if (mentionBoost.has(pk)) kVal += 0.26;
      const tCount = tagCounts.get(pk) || 0;
      if (tCount) kVal += Math.min(0.28, tCount * 0.16);
      if (folderA && folderA === folderB) kVal += 0.12;
      kVal = Math.min(0.98, kVal);

      hybridKernel[i][j] = kVal;
      hybridKernel[j][i] = kVal;

      if (wordHits.length) {
        wordHits.sort((a, b) => b[1] - a[1]);
        sharedTermsCache.set(pk, wordHits.slice(0, 3).map(([st]) => stemSurface.get(st) || st));
      }
    }
  }

  // 4. Arestas semânticas (top-K vizinhos semânticos + menções + hubs de pasta)
  const addSemanticEdge = (i, j, weight, reason) => {
    const a = notes[i].path;
    const b = notes[j].path;
    const pk = pairKeyOf(a, b);
    if (seenWiki.has(pk) || seenTag.has(pk) || seenSemantic.has(pk)) return;
    seenSemantic.add(pk);
    edges.push({
      source: a,
      target: b,
      type: 'semantic',
      reason,
      weight: Number(weight.toFixed(3)),
      sharedTerms: sharedTermsCache.get(pk) || [],
    });
  };

  // Menções diretas entram primeiro
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const pk = pairKeyOf(notes[i].path, notes[j].path);
      if (mentionBoost.has(pk)) {
        addSemanticEdge(i, j, Math.max(0.75, cosineMatrix[i][j]), 'menção');
      }
    }
  }

  // Top vizinhos por similaridade vetorial cosseno
  const neighborsByIdx = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    const list = [];
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const score = hybridKernel[i][j];
      const cos = cosineMatrix[i][j];
      if (score >= 0.08 || cos >= 0.06) {
        const pk = pairKeyOf(notes[i].path, notes[j].path);
        list.push({
          idx: j,
          id: notes[j].path,
          title: notes[j].title,
          score: Number(score.toFixed(3)),
          cosine: Number(cos.toFixed(3)),
          sharedTerms: sharedTermsCache.get(pk) || [],
        });
      }
    }
    list.sort((a, b) => b.score - a.score);
    neighborsByIdx[i] = list.slice(0, 5);

    // Conecta os 2 vizinhos semânticos mais próximos acima do limiar
    for (const hit of list.slice(0, 2)) {
      if (hit.cosine >= 0.09 || hit.score >= 0.22) {
        addSemanticEdge(i, hit.idx, Math.max(0.3, hit.score), 'semântica');
      }
    }
  }

  // Agrupamento estrelado por pasta (quando há 2+ notas na mesma subpasta)
  const byFolder = new Map();
  for (let i = 0; i < n; i++) {
    const f = notes[i].path.includes('/') ? notes[i].path.slice(0, notes[i].path.lastIndexOf('/')) : '';
    if (!f) continue;
    if (!byFolder.has(f)) byFolder.set(f, []);
    byFolder.get(f).push(i);
  }
  for (const idxs of byFolder.values()) {
    if (idxs.length < 2) continue;
    const hubIdx = idxs.find((i) => /^(index|readme|inicio|home|visao|estado)/i.test(notes[i].title))
      ?? [...idxs].sort((a, b) => ((degreeByPath.get(notes[b].path) || 0) - (degreeByPath.get(notes[a].path) || 0)) || (notes[b].mtime - notes[a].mtime))[0];
    for (const idx of idxs) {
      if (idx !== hubIdx) addSemanticEdge(hubIdx, idx, 0.48, 'pasta');
    }
  }

  // 5. Projeção 3D real (Classical MDS sobre o kernel semântico) + clusterização 3D
  const coords3D = projectTo3D(hybridKernel);
  const { assignments, clusters } = clusterSemanticSpace(coords3D, docVectors, notes, stemSurface);

  // Palavras-chave principais por nota (para o inspector semântico)
  const nodes = notes.map((note, i) => {
    const topTerms = [...docVectors[i].vec.entries()]
      .filter(([f]) => f.startsWith('w:'))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([f]) => stemSurface.get(f.slice(2)) || f.slice(2));

    return {
      id: note.path,
      title: note.title,
      folder: note.path.includes('/') ? note.path.slice(0, note.path.lastIndexOf('/')) : '',
      tags: note.tags,
      mtime: note.mtime,
      degree: degreeByPath.get(note.path) || 0,
      x3: coords3D[i].x,
      y3: coords3D[i].y,
      z3: coords3D[i].z,
      cluster: assignments[i] ?? 0,
      keywords: topTerms,
      neighbors: neighborsByIdx[i].map(({ id, title, score, cosine, sharedTerms }) => ({
        id,
        title,
        score,
        cosine,
        sharedTerms,
      })),
    };
  });

  // 6. Função de busca vetorial semântica na mesma base TF-IDF
  function search(query) {
    const q = String(query || '').trim();
    if (!q) return [];
    const qCounts = new Map();
    addWeightedFeatures(qCounts, null, q, 1.0, true);
    const qVec = new Map();
    let qNormSq = 0;
    for (const [feat, tf] of qCounts) {
      const idf = idfMap.get(feat);
      if (!idf) continue;
      const w = (1 + Math.log(tf)) * idf;
      qVec.set(feat, w);
      qNormSq += w * w;
    }
    const qNorm = Math.sqrt(qNormSq) || 1;
    for (const [feat, w] of qVec) qVec.set(feat, w / qNorm);

    const qNormStr = stripAccents(q);
    const results = [];
    for (let i = 0; i < n; i++) {
      let cos = 0;
      const matchedTerms = [];
      const dv = docVectors[i].vec;
      for (const [feat, qw] of qVec) {
        const dw = dv.get(feat);
        if (!dw) continue;
        cos += qw * dw;
        if (feat.startsWith('w:')) matchedTerms.push(stemSurface.get(feat.slice(2)) || feat.slice(2));
      }
      const titleHit = stripAccents(notes[i].title).includes(qNormStr) ? 0.42 : 0;
      const tagHit = notes[i].tags.some((t) => stripAccents(t).includes(qNormStr.replace(/^#/, ''))) ? 0.35 : 0;
      const bodyHit = normBodies[i].includes(qNormStr) ? 0.16 : 0;
      const score = Math.min(1, cos * 1.35 + titleHit + tagHit + bodyHit);
      if (score >= 0.08) {
        results.push({
          id: notes[i].path,
          title: notes[i].title,
          score: Number(score.toFixed(3)),
          matchedTerms: [...new Set(matchedTerms)].slice(0, 3),
        });
      }
    }
    results.sort((a, b) => b.score - a.score);
    return results;
  }

  return {
    payload: {
      vault: vaultName,
      vaultPath,
      nodes,
      edges,
      clusters,
      meta: {
        dimensions: hasNeural ? (neuralBundle.dimensions || 384) : 3,
        vocabSize: df.size,
        vectorEngine: hasNeural ? (neuralBundle.engine || 'onnx-local') : 'tfidf-local',
        vectorModel: hasNeural ? (neuralBundle.model || 'Xenova/multilingual-e5-small') : null,
        method: hasNeural
          ? `ONNX ${neuralBundle.dimensions || 384}d (SQLite) + Classical MDS (3D)`
          : 'TF-IDF + 4-gram + Classical MDS (3D)',
      },
      layers: {
        wikilink: true,
        tag: true,
        semantic: edges.some((e) => e.type === 'semantic'),
      },
    },
    search,
  };
}

module.exports = { buildSemanticGraph };
