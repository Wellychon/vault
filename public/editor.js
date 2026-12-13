/* VaultEditor — edição direta estilo Notion com Markdown, grifos, slash menu e clique direito. */
(function () {
  const $ = (s) => document.querySelector(s);
  const HL_OPTIONS = [
    { id: 'neutral', label: 'Grafite' },
    { id: 'amber', label: 'Âmbar' },
    { id: 'sage', label: 'Sálvia' },
    { id: 'sky', label: 'Azul' },
    { id: 'violet', label: 'Lavanda' },
    { id: 'rose', label: 'Rosa' },
  ];

  const SLASH_ITEMS = [
    { id: 'p', label: 'Texto', desc: 'Parágrafo normal', icon: 'pilcrow', keywords: 'texto paragrafo normal p' },
    { id: 'h1', label: 'Título 1', desc: 'Título principal (#)', icon: 'heading-1', keywords: 'h1 titulo grande heading' },
    { id: 'h2', label: 'Título 2', desc: 'Subtítulo de seção (##)', icon: 'heading-2', keywords: 'h2 subtitulo secao heading' },
    { id: 'h3', label: 'Título 3', desc: 'Título menor (###)', icon: 'heading-3', keywords: 'h3 titulo menor heading' },
    { id: 'ul', label: 'Lista com marcadores', desc: 'Lista simples (-)', icon: 'list', keywords: 'lista bullets marcadores ul' },
    { id: 'ol', label: 'Lista numerada', desc: 'Passos ordenados (1.)', icon: 'list-ordered', keywords: 'lista numerada ordenada ol' },
    { id: 'task', label: 'Checklist', desc: 'Lista de tarefas (- [ ])', icon: 'check-square', keywords: 'checklist tarefa todo checkbox' },
    { id: 'toggle', label: 'Bloco recolhível', desc: 'Seção expansível (abrir/fechar)', icon: 'chevron-down-square', keywords: 'toggle recolhivel sanfona rolar details acordeao' },
    { id: 'quote', label: 'Citação', desc: 'Destaque lateral (>)', icon: 'quote', keywords: 'citacao quote bloco' },
    { id: 'code', label: 'Bloco de código', desc: 'Código em fonte mono', icon: 'code-2', keywords: 'codigo code pre bloco' },
    { id: 'highlight', label: 'Grifo / Marca-texto', desc: 'Destacar trecho (== ==)', icon: 'highlighter', keywords: 'grifo highlight marca texto destacar' },
    { id: 'hr', label: 'Divisor', desc: 'Linha horizontal (---)', icon: 'minus', keywords: 'divisor linha separador hr' },
    { id: 'table', label: 'Tabela', desc: 'Grade editável 3×2', icon: 'table', keywords: 'tabela table grade colunas' },
  ];

  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function fileUrl(src, notePath) {
    if (/^(https?:|data:|\/)/.test(src)) return src;
    const dir = notePath.includes('/') ? notePath.slice(0, notePath.lastIndexOf('/') + 1) : '';
    return '/files/' + encodeURI(dir + src);
  }

  /* ───────── Markdown → HTML Editável ───────── */
  function renderInline(src, notePath, ctx) {
    const stash = [];
    const keep = (html) => `\u0000${stash.push(html) - 1}\u0000`;

    // Preserva <mark data-hl="...">...</mark> e <u>...</u> salvos no markdown
    let s = src.replace(/<mark(?:\s+data-hl="([a-z]+)")?>([\s\S]*?)<\/mark>/gi, (_, hl, inner) =>
      keep(`<mark class="hl" data-hl="${esc(hl || 'neutral')}">${renderInline(inner, notePath, ctx)}</mark>`)
    );
    s = s.replace(/<u>([\s\S]*?)<\/u>/gi, (_, inner) => keep(`<u>${renderInline(inner, notePath, ctx)}</u>`));
    s = s.replace(/`([^`]+)`/g, (_, c) => keep(`<code>${esc(c)}</code>`));
    s = esc(s);

    s = s.replace(/!\[\[([^\]]+)\]\]/g, (_, f) => keep(`<img src="${fileUrl(f.split('|')[0], notePath)}" alt="">`));
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, u) => keep(`<img src="${fileUrl(u, notePath)}" alt="${a}">`));
    s = s.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, name, alias) => {
      const clean = name.trim();
      const target = ctx.resolveLink(clean);
      const label = alias || clean;
      return keep(target
        ? `<a class="wikilink" data-wiki="${esc(clean)}" data-open="${esc(target.path)}" href="#/${encodeURI(target.path)}">${label}</a>`
        : `<a class="wikilink missing" data-wiki="${esc(clean)}" data-new="${esc(clean)}">${label}</a>`);
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => keep(`<a href="${u}" target="_blank" rel="noopener">${t}</a>`));
    s = s.replace(/==([^=]+)==/g, (_, txt) => `<mark class="hl" data-hl="neutral">${txt}</mark>`);
    s = s.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<strong>${a || b}</strong>`);
    s = s.replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
    s = s.replace(/(^|[\s(])_([^_\s][^_]*)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/(^|\s)#([\p{L}][\p{L}\p{N}_/-]*)/gu, (_, sp, t) =>
      `${sp}<span class="tag" data-tag="${t}" data-tag-tone="${ctx.tagTone(t)}">#${t}</span>`
    );
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[i]);
  }

  function renderList(items, notePath, ctx) {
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
          ? `<li class="${task[1] === ' ' ? '' : 'done'}"><i class="box ${task[1] === ' ' ? '' : 'done'}" contenteditable="false"></i><span class="task-text">${renderInline(task[2], notePath, ctx)}</span>`
          : `<li>${renderInline(t, notePath, ctx)}`;
        if (pos < items.length && items[pos].depth > depth) li += build(items[pos].depth);
        html += li + '</li>';
      }
      return html + `</${ordered ? 'ol' : 'ul'}>`;
    };
    return build(items[0].depth);
  }

  function renderMarkdown(md, notePath, ctx) {
    const lines = String(md || '').replace(/\r/g, '').split('\n');
    const out = [];
    let i = 0;

    const isBlockStart = (l) => /^(#{1,6}\s|>|```|\s*([-*+]|\d+\.)\s|---+\s*$|\||<details\b)/i.test(l);

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      // Bloco recolhível <details><summary>...</summary>...</details>
      if (/^<details\b/i.test(line.trim())) {
        const buf = [line];
        i++;
        while (i < lines.length && !/<\/details>/i.test(buf[buf.length - 1])) {
          buf.push(lines[i++]);
        }
        const raw = buf.join('\n');
        const sm = raw.match(/<summary>([\s\S]*?)<\/summary>/i);
        const summary = sm ? sm[1].trim() : 'Detalhes';
        const inner = raw
          .replace(/^[\s\S]*?<\/summary>/i, '')
          .replace(/<\/details>\s*$/i, '')
          .trim();
        const openAttr = /<details[^>]*\bopen\b/i.test(raw) ? ' open' : '';
        out.push(`<details class="toggle-block"${openAttr}><summary>${renderInline(summary, notePath, ctx)}</summary><div class="toggle-body">${inner ? renderMarkdown(inner, notePath, ctx) : '<p><br></p>'}</div></details>`);
        continue;
      }

      if (/^```/.test(line)) {
        const lang = line.slice(3).trim();
        const buf = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
        i++;
        out.push(`<pre data-lang="${esc(lang)}"><button class="code-copy-btn" type="button" contenteditable="false" data-copy-code data-tooltip="Copiar código" aria-label="Copiar código"><i data-lucide="copy"></i></button><code>${esc(buf.join('\n'))}</code></pre>`);
        continue;
      }

      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) { out.push(`<h${h[1].length}>${renderInline(h[2], notePath, ctx)}</h${h[1].length}>`); i++; continue; }

      if (/^---+\s*$|^\*\*\*+\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

      if (/^>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^>/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
        out.push(`<blockquote>${renderMarkdown(buf.join('\n'), notePath, ctx)}</blockquote>`);
        continue;
      }

      if (/^\|/.test(line) && /^\|?\s*:?-+/.test(lines[i + 1] || '')) {
        const cells = (l) => l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const head = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && /^\|/.test(lines[i])) rows.push(cells(lines[i++]));
        out.push(`<table><thead><tr>${head.map((c) => `<th>${renderInline(c, notePath, ctx)}</th>`).join('')}</tr></thead><tbody>${
          rows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c, notePath, ctx)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
        continue;
      }

      if (/^\s*([-*+]|\d+\.)\s/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*([-*+]|\d+\.)\s/.test(lines[i])) {
          const mm = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
          items.push({ depth: Math.floor(mm[1].replace(/\t/g, '  ').length / 2), ordered: /\d/.test(mm[2]), text: mm[3] });
          i++;
        }
        out.push(renderList(items, notePath, ctx));
        continue;
      }

      const buf = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++]);
      out.push(`<p>${renderInline(buf.join('\n').replace(/\n/g, '<br>'), notePath, ctx)}</p>`);
    }

    return out.length ? out.join('\n') : '<p><br></p>';
  }

  /* ───────── HTML Editável → Markdown limpo ───────── */
  function inlineToMd(node) {
    if (node.nodeType === 3) return node.nodeValue.replace(/\u00a0/g, ' ');
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    if (tag === 'br') return '\n';
    if (tag === 'i' && node.classList.contains('box')) return '';
    const inner = [...node.childNodes].map(inlineToMd).join('');

    if (tag === 'strong' || tag === 'b') return inner.trim() ? `**${inner}**` : inner;
    if (tag === 'em' || tag === 'i') return inner.trim() ? `*${inner}*` : inner;
    if (tag === 'del' || tag === 's' || tag === 'strike') return inner.trim() ? `~~${inner}~~` : inner;
    if (tag === 'u') return inner.trim() ? `<u>${inner}</u>` : inner;
    if (tag === 'code') return `\`${node.textContent}\``;
    if (tag === 'mark') {
      if (!inner.trim()) return inner;
      const hl = node.dataset.hl || 'neutral';
      return hl === 'neutral' ? `==${inner}==` : `<mark data-hl="${hl}">${inner}</mark>`;
    }
    if (tag === 'a') {
      if (node.classList.contains('wikilink')) {
        const target = node.dataset.wiki || inner.trim();
        return inner.trim() && inner.trim() !== target ? `[[${target}|${inner.trim()}]]` : `[[${target}]]`;
      }
      const href = node.getAttribute('href') || '';
      return href ? `[${inner || href}](${href})` : inner;
    }
    if (tag === 'img') {
      const alt = node.getAttribute('alt') || '';
      const src = (node.getAttribute('src') || '').replace(/^\/files\//, '');
      return `![${alt}](${decodeURI(src)})`;
    }
    if (tag === 'span' && node.classList.contains('tag')) {
      return inner.startsWith('#') ? inner : `#${inner}`;
    }
    return inner;
  }

  function listToMd(listEl, depth = 0) {
    const ordered = listEl.tagName.toLowerCase() === 'ol';
    const isTasks = listEl.classList.contains('tasks');
    const pad = '  '.repeat(depth);
    const lines = [];
    let num = 1;
    for (const child of listEl.children) {
      if (child.tagName.toLowerCase() !== 'li') continue;
      const nested = [];
      let text = '';
      for (const n of child.childNodes) {
        if (n.nodeType === 1 && (n.tagName === 'UL' || n.tagName === 'OL')) {
          nested.push(listToMd(n, depth + 1));
        } else {
          text += inlineToMd(n);
        }
      }
      text = text.replace(/\n+$/g, '').trim();
      const box = child.querySelector(':scope > i.box');
      if (isTasks || box) {
        const done = child.classList.contains('done') || box?.classList.contains('done');
        lines.push(`${pad}- [${done ? 'x' : ' '}] ${text}`);
      } else {
        lines.push(`${pad}${ordered ? `${num++}.` : '-'} ${text}`);
      }
      for (const sub of nested) if (sub) lines.push(sub);
    }
    return lines.join('\n');
  }

  function tableToMd(tableEl) {
    const getRow = (tr) => [...tr.children].map((c) => inlineToMd(c).replace(/\n/g, ' ').trim());
    const theadRow = tableEl.querySelector('thead tr');
    const bodyRows = [...tableEl.querySelectorAll('tbody tr')];
    const allRows = theadRow ? [getRow(theadRow), ...bodyRows.map(getRow)] : [...tableEl.querySelectorAll('tr')].map(getRow);
    if (!allRows.length) return '';
    const head = allRows[0];
    const sep = head.map(() => '---');
    const lines = [
      `| ${head.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...allRows.slice(1).map((r) => `| ${r.join(' | ')} |`),
    ];
    return lines.join('\n');
  }

  function blockToMd(node) {
    if (node.nodeType === 3) return node.nodeValue.trim();
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();

    if (/^h[1-6]$/.test(tag)) {
      const txt = inlineToMd(node).replace(/\n/g, ' ').trim();
      return txt ? `${'#'.repeat(Number(tag[1]))} ${txt}` : '';
    }
    if (tag === 'hr') return '---';
    if (tag === 'pre') {
      const lang = node.dataset.lang || '';
      const code = (node.querySelector('code')?.textContent ?? node.textContent).replace(/\n$/, '');
      return `\`\`\`${lang}\n${code}\n\`\`\``;
    }
    if (tag === 'blockquote') {
      const inner = serializeContainer(node);
      return inner.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n');
    }
    if (tag === 'details') {
      const summary = inlineToMd(node.querySelector('summary') || document.createElement('span')).trim() || 'Detalhes';
      const bodyEl = node.querySelector('.toggle-body');
      const bodyMd = bodyEl ? serializeContainer(bodyEl) : '';
      const openAttr = node.hasAttribute('open') ? ' open' : '';
      return `<details${openAttr}>\n<summary>${summary}</summary>\n\n${bodyMd}\n</details>`;
    }
    if (tag === 'ul' || tag === 'ol') return listToMd(node, 0);
    if (tag === 'table') return tableToMd(node);
    if (tag === 'p' || tag === 'div') {
      const txt = inlineToMd(node).replace(/\n+$/, '');
      return txt.trim() ? txt : '';
    }
    return inlineToMd(node).trim();
  }

  function serializeContainer(el) {
    const blocks = [];
    for (const child of el.childNodes) {
      const md = blockToMd(child);
      if (md !== '') blocks.push(md);
    }
    return blocks.join('\n\n');
  }

  /* ───────── Utilitários de Seleção e Blocos ───────── */
  function getClosestBlock(node, root) {
    let cur = node && node.nodeType === 3 ? node.parentElement : node;
    while (cur && cur !== root) {
      if (/^(P|DIV|H1|H2|H3|H4|H5|H6|LI|BLOCKQUOTE|PRE|SUMMARY|TH|TD)$/.test(cur.tagName) && !cur.classList.contains('toggle-body')) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function placeCaretEnd(el) {
    const sel = window.getSelection();
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
  }

  function placeCaretStart(el) {
    const sel = window.getSelection();
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  }

  function getRangeIn(root) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    if (!root.contains(r.commonAncestorContainer)) return null;
    return r;
  }

  function unwrapElement(el) {
    const parent = el.parentNode;
    if (!parent) return;
    while (el.firstChild) parent.insertBefore(el.firstChild, el);
    parent.removeChild(el);
  }

  /* ───────── Controller do Editor ───────── */
  function createEditorController(hooks) {
    let currentEl = null;
    let currentNote = null;
    let savedRange = null;
    let saveTimer = null;
    let dirty = false;
    let slashState = null; // { range, block, query, items, sel }
    let rawMode = false;

    /* Elementos flutuantes compartilhados */
    const bubble = document.createElement('div');
    bubble.className = 'editor-bubble';
    bubble.hidden = true;
    bubble.innerHTML = `
      <div class="bubble-row">
        <button class="b-btn" data-cmd="bold" data-tooltip="Negrito (⌘B)" aria-label="Negrito"><i data-lucide="bold"></i></button>
        <button class="b-btn" data-cmd="italic" data-tooltip="Itálico (⌘I)" aria-label="Itálico"><i data-lucide="italic"></i></button>
        <button class="b-btn" data-cmd="underline" data-tooltip="Sublinhado (⌘U)" aria-label="Sublinhado"><i data-lucide="underline"></i></button>
        <button class="b-btn" data-cmd="strike" data-tooltip="Tachado (⌘⇧X)" aria-label="Tachado"><i data-lucide="strikethrough"></i></button>
        <button class="b-btn" data-cmd="code" data-tooltip="Código inline (⌘E)" aria-label="Código"><i data-lucide="code"></i></button>
        <span class="b-sep"></span>
        <button class="b-btn" data-cmd="toggle-hl-bar" data-tooltip="Grifar (⌘⇧H)" aria-label="Grifar"><i data-lucide="highlighter"></i></button>
        <button class="b-btn" data-cmd="link" data-tooltip="Inserir link (⌘⇧K)" aria-label="Link"><i data-lucide="link-2"></i></button>
        <button class="b-btn" data-cmd="wikilink" data-tooltip="Transformar em [[wikilink]]" aria-label="Wikilink"><i data-lucide="braces"></i></button>
      </div>
      <div class="bubble-hl-row" hidden>
        ${HL_OPTIONS.map((h) => `<button class="hl-dot" data-hl-pick="${h.id}" data-tooltip="Grifo ${h.label}" aria-label="Grifo ${h.label}"></button>`).join('')}
        <button class="hl-dot hl-clear" data-hl-pick="clear" data-tooltip="Remover grifo" aria-label="Remover grifo"><i data-lucide="x"></i></button>
      </div>
    `;

    const slashMenu = document.createElement('div');
    slashMenu.className = 'slash-menu';
    slashMenu.hidden = true;

    const ctxMenu = document.createElement('div');
    ctxMenu.className = 'ctx-menu';
    ctxMenu.hidden = true;

    document.body.append(bubble, slashMenu, ctxMenu);
    hooks.renderIcons(bubble);

    function positionAtRect(el, rect, placement = 'top') {
      const f = window.FloatingUIDOM;
      if (!f?.computePosition) {
        el.style.left = `${Math.round(rect.left)}px`;
        el.style.top = `${Math.round(rect.bottom + 8)}px`;
        return;
      }
      const virtual = { getBoundingClientRect: () => rect };
      f.computePosition(virtual, el, {
        placement,
        middleware: [f.offset(8), f.flip(), f.shift({ padding: 10 })],
      }).then(({ x, y }) => {
        el.style.left = `${Math.round(x)}px`;
        el.style.top = `${Math.round(y)}px`;
      });
    }

    function hideBubble() {
      bubble.hidden = true;
      bubble.querySelector('.bubble-hl-row').hidden = true;
    }

    function hideSlash() {
      slashMenu.hidden = true;
      slashState = null;
    }

    function hideCtx() {
      ctxMenu.hidden = true;
    }

    function hideAllPopups() {
      hideBubble();
      hideSlash();
      hideCtx();
    }

    function restoreSelection() {
      if (!savedRange) return;
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(savedRange);
    }

    /* ───────── Salvamento automático ───────── */
    function buildFullMarkdown() {
      if (!currentEl || !currentNote) return '';
      if (rawMode) {
        const ta = currentEl.querySelector('.raw-editor');
        return ta ? ta.value : '';
      }
      const titleEl = currentEl.querySelector('.doc-title');
      const bodyEl = currentEl.querySelector('.doc-body');
      const titleText = (titleEl?.textContent || currentNote.title).trim();
      const bodyMd = serializeContainer(bodyEl);
      const fm = currentNote.frontmatter || '';
      return `${fm}# ${titleText}\n\n${bodyMd}\n`;
    }

    function scheduleSave() {
      if (!currentNote) return;
      dirty = true;
      hooks.onStatus('Salvando…');
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => flushSave(), 480);
    }

    async function flushSave() {
      clearTimeout(saveTimer);
      if (!dirty || !currentNote || !currentEl) return;
      dirty = false;
      const content = buildFullMarkdown();
      try {
        await hooks.onSave(currentNote.path, content);
        hooks.onStatus('Salvo');
        setTimeout(() => { if ($('#status')?.textContent === 'Salvo') hooks.onStatus(''); }, 1400);
        updateOutline();
      } catch (e) {
        dirty = true;
        hooks.onStatus('Erro ao salvar');
        hooks.notify(e.message || 'Erro ao salvar nota');
      }
    }

    /* ───────── Comandos de Formatação Inline ───────── */
    const INLINE_MERGEABLE = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'DEL', 'S', 'STRIKE', 'A']);
    const STRUCTURAL_CONTAINERS = new Set(['UL', 'OL', 'TABLE', 'THEAD', 'TBODY', 'TR', 'DETAILS']);

    function getActiveRange(bodyEl) {
      const live = getRangeIn(bodyEl);
      if (live && !live.collapsed) return live;
      if (savedRange && bodyEl.contains(savedRange.commonAncestorContainer)) {
        restoreSelection();
        return getRangeIn(bodyEl);
      }
      return live;
    }

    function collectSelectedTextSlices(range, root) {
      const slices = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (!node.nodeValue) continue;
        const parent = node.parentElement;
        if (!parent) continue;
        if (parent.closest('pre, [contenteditable="false"]')) continue;
        if ((parent === root || STRUCTURAL_CONTAINERS.has(parent.tagName)) && !node.nodeValue.trim()) continue;

        const nr = document.createRange();
        nr.selectNodeContents(node);
        // Ignora nós antes do início ou a partir do fim (evita invadir o próximo <li>/bloco em triple-click)
        if (range.compareBoundaryPoints(Range.END_TO_START, nr) >= 0) continue;
        if (range.compareBoundaryPoints(Range.START_TO_END, nr) <= 0) continue;

        const start = node === range.startContainer ? range.startOffset : 0;
        const end = node === range.endContainer ? range.endOffset : node.nodeValue.length;
        if (end > start) slices.push({ node, start, end });
      }
      return slices;
    }

    function hasMeaningfulNodes(nodes) {
      return nodes.some((n) => (n.nodeType === 3 ? n.nodeValue.length > 0 : true));
    }

    function extractFromMark(targetNode, ancestorMark) {
      let cur = targetNode;
      while (cur && cur.parentNode && ancestorMark.contains(cur)) {
        const parent = cur.parentNode;
        const before = [];
        const after = [];
        let seen = false;
        for (const child of [...parent.childNodes]) {
          if (child === cur) { seen = true; continue; }
          if (!seen) before.push(child);
          else after.push(child);
        }

        const isMark = parent === ancestorMark;
        const grand = parent.parentNode;
        if (!grand) break;

        if (hasMeaningfulNodes(before)) {
          const leftEl = parent.cloneNode(false);
          for (const b of before) leftEl.appendChild(b);
          grand.insertBefore(leftEl, parent);
        }

        if (isMark) {
          grand.insertBefore(cur, parent);
          if (hasMeaningfulNodes(after)) {
            const rightEl = parent.cloneNode(false);
            for (const a of after) rightEl.appendChild(a);
            grand.insertBefore(rightEl, parent);
          }
          grand.removeChild(parent);
          break;
        } else {
          if (hasMeaningfulNodes(after)) {
            const rightEl = parent.cloneNode(false);
            for (const a of after) rightEl.appendChild(a);
            grand.insertBefore(rightEl, parent.nextSibling);
          }
          cur = parent;
        }
      }
      return cur;
    }

    function isolateTextSlice(slice) {
      let { node, start, end } = slice;
      if (end < node.nodeValue.length) node.splitText(end);
      if (start > 0) node = node.splitText(start);
      return node;
    }

    function unmarkNode(node, root) {
      let guard = 0;
      while (guard++ < 16) {
        const mark = node.parentElement?.closest('mark');
        if (!mark || !root.contains(mark)) break;
        const codeEl = node.parentElement?.closest('code');
        const target = codeEl && mark.contains(codeEl) ? codeEl : node;
        extractFromMark(target, mark);
      }
    }

    function normalizeMarks(root) {
      for (const m of [...root.querySelectorAll('mark')]) {
        if (!m.textContent) { m.remove(); continue; }
        if (m.querySelector('p, div, ul, ol, li, h1, h2, h3, h4, h5, h6, blockquote, pre, table, details')) {
          unwrapElement(m);
        }
      }
      for (const el of [...root.querySelectorAll('strong, b, em, i:not(.box), u, del, s, strike')]) {
        if (!el.textContent && !el.querySelector('img, br')) el.remove();
      }
      let changed = true;
      let loops = 0;
      while (changed && loops++ < 10) {
        changed = false;
        for (const m of [...root.querySelectorAll('mark')]) {
          const p = m.parentElement;
          if (!p || !root.contains(p)) continue;
          if (p.tagName === 'MARK') {
            unwrapElement(m);
            changed = true;
            continue;
          }
          if (INLINE_MERGEABLE.has(p.tagName)) {
            const sig = [...p.childNodes].filter((c) => c.nodeType !== 3 || c.nodeValue.length > 0);
            if (sig.length === 1 && sig[0] === m) {
              const outer = m.cloneNode(false);
              p.parentNode.insertBefore(outer, p);
              while (m.firstChild) p.insertBefore(m.firstChild, m);
              m.remove();
              outer.appendChild(p);
              changed = true;
              continue;
            }
          }
          const next = m.nextSibling;
          if (next && next.nodeType === 1 && next.tagName === 'MARK' && (next.dataset.hl || 'neutral') === (m.dataset.hl || 'neutral')) {
            while (next.firstChild) m.appendChild(next.firstChild);
            next.remove();
            changed = true;
          }
        }
        // Funde wrappers inline adjacentes idênticos (ex.: <strong>a</strong><strong>b</strong>)
        for (const el of [...root.querySelectorAll('strong, b, em, i:not(.box), u, del, s, strike')]) {
          if (!el.parentNode || !root.contains(el)) continue;
          const next = el.nextSibling;
          if (next && next.nodeType === 1 && next.tagName === el.tagName && !next.classList.contains('box')) {
            while (next.firstChild) el.appendChild(next.firstChild);
            next.remove();
            changed = true;
          }
        }
      }
    }

    function selectBetweenNodes(firstNode, lastNode, bodyEl) {
      if (!firstNode || !lastNode || !bodyEl.contains(firstNode) || !bodyEl.contains(lastNode)) return;
      const nr = document.createRange();
      if (firstNode.nodeType === 3) nr.setStart(firstNode, 0);
      else nr.setStartBefore(firstNode);
      if (lastNode.nodeType === 3) nr.setEnd(lastNode, lastNode.nodeValue.length);
      else nr.setEndAfter(lastNode);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(nr);
      savedRange = nr.cloneRange();
    }

    function applyWrap(tagName, attrs = {}) {
      const bodyEl = currentEl?.querySelector('.doc-body');
      if (!bodyEl) return;
      const rawRange = getActiveRange(bodyEl);
      if (!rawRange || rawRange.collapsed) return;

      const slices = collectSelectedTextSlices(rawRange, bodyEl);
      if (!slices.length) return;

      // Ajusta o range aos nós de texto reais (nunca extrai blocos como <p> ou <li>)
      const firstBlock = getClosestBlock(slices[0].node, bodyEl);
      const sameBlockSlices = slices.filter((s) => getClosestBlock(s.node, bodyEl) === firstBlock);
      const r = document.createRange();
      r.setStart(sameBlockSlices[0].node, sameBlockSlices[0].start);
      const lastSlice = sameBlockSlices[sameBlockSlices.length - 1];
      r.setEnd(lastSlice.node, lastSlice.end);

      const parentMatch = r.commonAncestorContainer.nodeType === 1
        ? r.commonAncestorContainer.closest(tagName)
        : r.commonAncestorContainer.parentElement?.closest(tagName);

      if (parentMatch && bodyEl.contains(parentMatch)) {
        const firstChild = parentMatch.firstChild;
        const lastChild = parentMatch.lastChild;
        unwrapElement(parentMatch);
        if (firstChild && lastChild) selectBetweenNodes(firstChild, lastChild, bodyEl);
        scheduleSave();
        return;
      }

      const wrapper = document.createElement(tagName);
      for (const [k, v] of Object.entries(attrs)) wrapper.setAttribute(k, v);
      try {
        const frag = r.extractContents();
        if (frag.querySelector?.('p, div, ul, ol, li, h1, h2, h3, h4, h5, h6, blockquote, pre, table, details')) {
          r.insertNode(frag);
          return;
        }
        wrapper.appendChild(frag);
        r.insertNode(wrapper);
        selectBetweenNodes(wrapper, wrapper, bodyEl);
        scheduleSave();
      } catch {}
    }

    function applyHighlight(hlId) {
      const bodyEl = currentEl?.querySelector('.doc-body');
      if (!bodyEl) return;
      const r = getActiveRange(bodyEl);
      if (!r) return;

      // Cursor sem seleção (colapsado)
      if (r.collapsed) {
        const existing = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)?.closest('mark');
        if (hlId === 'clear') {
          if (existing && bodyEl.contains(existing)) {
            unwrapElement(existing);
            normalizeMarks(bodyEl);
            savedRange = getRangeIn(bodyEl)?.cloneRange() || null;
            scheduleSave();
          }
          return;
        }
        if (existing && bodyEl.contains(existing)) {
          if ((existing.dataset.hl || 'neutral') === hlId) unwrapElement(existing);
          else existing.dataset.hl = hlId;
          normalizeMarks(bodyEl);
          savedRange = getRangeIn(bodyEl)?.cloneRange() || null;
          scheduleSave();
          return;
        }
        const mark = document.createElement('mark');
        mark.className = 'hl';
        mark.dataset.hl = hlId;
        mark.textContent = 'texto grifado';
        r.insertNode(mark);
        selectBetweenNodes(mark, mark, bodyEl);
        scheduleSave();
        return;
      }

      const slices = collectSelectedTextSlices(r, bodyEl);
      if (!slices.length) return;

      // Verifica se toda a seleção já está com a mesma cor (toggle desliga grifo)
      const nonSpaceSlices = slices.filter((s) => s.node.nodeValue.slice(s.start, s.end).trim().length > 0);
      const checkList = nonSpaceSlices.length ? nonSpaceSlices : slices;
      const allSameColor = hlId !== 'clear' && checkList.every((s) => {
        const m = s.node.parentElement?.closest('mark');
        return m && bodyEl.contains(m) && (m.dataset.hl || 'neutral') === hlId;
      });
      const removing = hlId === 'clear' || allSameColor;

      // Isola todos os nós de texto selecionados sem nunca mexer em blocos (<p>, <ul>, <li>, etc.)
      const textNodes = slices.map(isolateTextSlice);

      for (const tn of textNodes) {
        unmarkNode(tn, bodyEl);
      }

      if (!removing) {
        for (const tn of textNodes) {
          if (!bodyEl.contains(tn)) continue;
          const codeEl = tn.parentElement?.closest('code');
          if (codeEl && bodyEl.contains(codeEl)) {
            if (codeEl.parentElement?.tagName === 'MARK') continue;
            const mark = document.createElement('mark');
            mark.className = 'hl';
            mark.dataset.hl = hlId;
            codeEl.parentNode.insertBefore(mark, codeEl);
            mark.appendChild(codeEl);
            continue;
          }
          const mark = document.createElement('mark');
          mark.className = 'hl';
          mark.dataset.hl = hlId;
          tn.parentNode.insertBefore(mark, tn);
          mark.appendChild(tn);
        }
      }

      normalizeMarks(bodyEl);
      selectBetweenNodes(textNodes[0], textNodes[textNodes.length - 1], bodyEl);
      scheduleSave();
    }

    function execFormat(cmd) {
      const bodyEl = currentEl?.querySelector('.doc-body');
      if (!bodyEl) return;
      const live = getRangeIn(bodyEl);
      if (!live || live.collapsed) restoreSelection();
      bodyEl.focus();

      if (cmd === 'bold') { document.execCommand('bold'); scheduleSave(); }
      else if (cmd === 'italic') { document.execCommand('italic'); scheduleSave(); }
      else if (cmd === 'underline') { document.execCommand('underline'); scheduleSave(); }
      else if (cmd === 'strike') { document.execCommand('strikeThrough'); scheduleSave(); }
      else if (cmd === 'code') { applyWrap('code'); }
      else if (cmd === 'clear-format') {
        applyHighlight('clear');
        document.execCommand('removeFormat');
        const r = getRangeIn(bodyEl);
        const codeEl = r && (r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement)?.closest('code');
        if (codeEl && bodyEl.contains(codeEl)) unwrapElement(codeEl);
        scheduleSave();
      } else if (cmd === 'link') {
        const r = getRangeIn(bodyEl);
        if (!r) return;
        const url = prompt('URL do link:', 'https://');
        if (!url) return;
        if (r.collapsed) {
          const a = document.createElement('a');
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener';
          a.textContent = url;
          r.insertNode(a);
          placeCaretEnd(a);
        } else {
          applyWrap('a', { href: url, target: '_blank', rel: 'noopener' });
        }
        scheduleSave();
      } else if (cmd === 'wikilink') {
        const r = getRangeIn(bodyEl);
        const selected = r ? r.toString().trim() : '';
        const name = selected || prompt('Nome da nota para [[wikilink]]:');
        if (!name) return;
        const target = hooks.resolveLink(name);
        const a = document.createElement('a');
        a.className = 'wikilink' + (target ? '' : ' missing');
        a.dataset.wiki = name;
        if (target) { a.dataset.open = target.path; a.href = '#/' + encodeURI(target.path); }
        else a.dataset.new = name;
        a.textContent = name;
        if (r) {
          r.deleteContents();
          r.insertNode(a);
          placeCaretEnd(a);
        }
        scheduleSave();
      }
    }

    async function copyTextToClipboard(text) {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {}
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }

    function createCopyCodeBtn() {
      const btn = document.createElement('button');
      btn.className = 'code-copy-btn';
      btn.type = 'button';
      btn.setAttribute('contenteditable', 'false');
      btn.setAttribute('data-copy-code', '');
      btn.dataset.tooltip = 'Copiar código';
      btn.setAttribute('aria-label', 'Copiar código');
      btn.innerHTML = '<i data-lucide="copy"></i>';
      return btn;
    }

    function decorateCodeBlocks(root) {
      if (!root) return;
      for (const pre of root.querySelectorAll('pre')) {
        if (!pre.querySelector('[data-copy-code]')) {
          pre.insertBefore(createCopyCodeBtn(), pre.firstChild);
        }
      }
      hooks.renderIcons(root);
    }

    async function triggerCopyCode(pre, btn) {
      const text = pre?.querySelector('code')?.textContent ?? '';
      const ok = await copyTextToClipboard(text);
      if (!ok) {
        hooks.notify('Não foi possível copiar o código');
        return;
      }
      if (btn) {
        btn.classList.add('is-copied');
        btn.dataset.tooltip = 'Copiado';
        btn.innerHTML = '<i data-lucide="check"></i>';
        hooks.renderIcons(btn);
        clearTimeout(btn._copyTimer);
        btn._copyTimer = setTimeout(() => {
          btn.classList.remove('is-copied');
          btn.dataset.tooltip = 'Copiar código';
          btn.innerHTML = '<i data-lucide="copy"></i>';
          hooks.renderIcons(btn);
        }, 1600);
      }
      hooks.notify('Código copiado');
    }

    /* ───────── Transformação / Inserção de Blocos (Notion-like) ───────── */
    function insertOrConvertBlock(type, explicitBlock = null, extra = {}) {
      const bodyEl = currentEl?.querySelector('.doc-body');
      if (!bodyEl) return;
      bodyEl.focus();
      const r = getRangeIn(bodyEl) || savedRange;
      const block = explicitBlock || (r ? getClosestBlock(r.startContainer, bodyEl) : null) || bodyEl.lastElementChild;

      if (type === 'highlight') {
        applyHighlight('neutral');
        return;
      }

      const text = block && !/^(PRE|TABLE|DETAILS|UL|OL)$/.test(block.tagName) ? block.innerHTML : '';
      const cleanText = text === '<br>' ? '' : text;

      const replaceWith = (newEl, focusTarget = newEl) => {
        if (block && block.parentNode) {
          if (block.tagName === 'LI' && block.parentElement && /^(UL|OL)$/.test(block.parentElement.tagName)) {
            block.parentElement.insertAdjacentElement('afterend', newEl);
            block.remove();
          } else {
            block.replaceWith(newEl);
          }
        } else {
          bodyEl.append(newEl);
        }
        placeCaretEnd(focusTarget);
        scheduleSave();
        updateOutline();
      };

      if (type === 'p' || type === 'h1' || type === 'h2' || type === 'h3') {
        const el = document.createElement(type);
        el.innerHTML = cleanText || '<br>';
        replaceWith(el);
        return;
      }
      if (type === 'quote') {
        const bq = document.createElement('blockquote');
        const p = document.createElement('p');
        p.innerHTML = cleanText || '<br>';
        bq.append(p);
        replaceWith(bq, p);
        return;
      }
      if (type === 'ul' || type === 'ol') {
        const list = document.createElement(type);
        const li = document.createElement('li');
        li.innerHTML = cleanText || '<br>';
        list.append(li);
        replaceWith(list, li);
        return;
      }
      if (type === 'task') {
        const list = document.createElement('ul');
        list.className = 'tasks';
        const li = document.createElement('li');
        li.innerHTML = `<i class="box" contenteditable="false"></i><span class="task-text">${cleanText || '<br>'}</span>`;
        list.append(li);
        replaceWith(list, li.querySelector('.task-text'));
        return;
      }
      if (type === 'toggle') {
        const det = document.createElement('details');
        det.className = 'toggle-block';
        det.open = true;
        const sum = document.createElement('summary');
        sum.innerHTML = cleanText || 'Seção recolhível';
        const body = document.createElement('div');
        body.className = 'toggle-body';
        body.innerHTML = '<p><br></p>';
        det.append(sum, body);
        replaceWith(det, sum);
        return;
      }
      if (type === 'code') {
        const pre = document.createElement('pre');
        if (extra.lang) pre.dataset.lang = extra.lang;
        const btn = createCopyCodeBtn();
        const code = document.createElement('code');
        code.textContent = block ? block.textContent : '';
        pre.append(btn, code);
        replaceWith(pre, code);
        hooks.renderIcons(pre);
        return;
      }
      if (type === 'hr') {
        const hr = document.createElement('hr');
        const p = document.createElement('p');
        p.innerHTML = '<br>';
        if (block && block.parentNode) {
          block.insertAdjacentElement('afterend', hr);
          hr.insertAdjacentElement('afterend', p);
          if (!cleanText) block.remove();
        } else {
          bodyEl.append(hr, p);
        }
        placeCaretStart(p);
        scheduleSave();
        return;
      }
      if (type === 'table') {
        const tbl = document.createElement('table');
        tbl.innerHTML = `<thead><tr><th>Coluna 1</th><th>Coluna 2</th><th>Coluna 3</th></tr></thead>
          <tbody><tr><td><br></td><td><br></td><td><br></td></tr><tr><td><br></td><td><br></td><td><br></td></tr></tbody>`;
        const p = document.createElement('p');
        p.innerHTML = '<br>';
        if (block && block.parentNode) {
          block.insertAdjacentElement('afterend', tbl);
          tbl.insertAdjacentElement('afterend', p);
          if (!cleanText) block.remove();
        } else {
          bodyEl.append(tbl, p);
        }
        placeCaretStart(tbl.querySelector('tbody td'));
        scheduleSave();
      }
    }

    /* ───────── Slash Menu (/) ───────── */
    function renderSlashMenu() {
      if (!slashState) return;
      const q = slashState.query.toLowerCase();
      slashState.items = SLASH_ITEMS.filter((it) =>
        !q || it.label.toLowerCase().includes(q) || it.keywords.includes(q)
      );
      if (!slashState.items.length) {
        hideSlash();
        return;
      }
      slashState.sel = Math.min(slashState.sel, slashState.items.length - 1);
      slashMenu.innerHTML = slashState.items.map((it, i) => `
        <button class="slash-item${i === slashState.sel ? ' sel' : ''}" data-slash-i="${i}">
          <span class="slash-ic"><i data-lucide="${it.icon}"></i></span>
          <span class="slash-txt">
            <span class="slash-label">${esc(it.label)}</span>
            <span class="slash-desc">${esc(it.desc)}</span>
          </span>
        </button>
      `).join('');
      hooks.renderIcons(slashMenu);
      slashMenu.hidden = false;
      const rect = slashState.range.getBoundingClientRect();
      if (rect && (rect.width || rect.height || rect.top || rect.left)) {
        positionAtRect(slashMenu, rect, 'bottom-start');
      }
    }

    function applySlashItem(item) {
      if (!slashState || !item) return;
      const { block } = slashState;
      // Remove o "/comando" digitado no bloco
      if (block) {
        const txt = block.textContent;
        const idx = txt.lastIndexOf('/');
        if (idx >= 0) {
          const clean = txt.slice(0, idx).trim();
          block.innerHTML = clean ? esc(clean) : '<br>';
        }
      }
      hideSlash();
      insertOrConvertBlock(item.id, block);
    }

    /* ───────── Input Rules ao digitar (Markdown ao vivo) ───────── */
    function handleLiveInput(bodyEl) {
      const r = getRangeIn(bodyEl);
      if (!r || !r.collapsed) return;
      const block = getClosestBlock(r.startContainer, bodyEl);
      if (!block || block.tagName === 'PRE' || block.closest('pre')) return;

      const text = block.textContent || '';

      // Detecta slash menu "/"
      const slashMatch = text.match(/(?:^|\s)\/([^\s/]{0,20})$/);
      if (slashMatch) {
        slashState = {
          range: r.cloneRange(),
          block,
          query: slashMatch[1] || '',
          items: SLASH_ITEMS,
          sel: 0,
        };
        renderSlashMenu();
        return;
      } else if (slashState) {
        hideSlash();
      }

      // Regras de bloco em <p> ou <div>
      if (block.tagName === 'P' || block.tagName === 'DIV') {
        const t = text.replace(/\u00a0/g, ' ');
        if (/^###\s/.test(t)) { block.textContent = t.slice(4); insertOrConvertBlock('h3', block); return; }
        if (/^##\s/.test(t)) { block.textContent = t.slice(3); insertOrConvertBlock('h2', block); return; }
        if (/^#\s/.test(t)) { block.textContent = t.slice(2); insertOrConvertBlock('h1', block); return; }
        if (/^>>\s/.test(t)) { block.textContent = t.slice(3); insertOrConvertBlock('toggle', block); return; }
        if (/^>\s/.test(t)) { block.textContent = t.slice(2); insertOrConvertBlock('quote', block); return; }
        if (/^(?:\[\s?\]|-\s\[\s?\])\s/.test(t)) {
          block.textContent = t.replace(/^(?:\[\s?\]|-\s\[\s?\])\s/, '');
          insertOrConvertBlock('task', block);
          return;
        }
        if (/^[-*]\s/.test(t)) { block.textContent = t.slice(2); insertOrConvertBlock('ul', block); return; }
        if (/^1\.\s/.test(t)) { block.textContent = t.slice(3); insertOrConvertBlock('ol', block); return; }
        if (/^---\s?$/.test(t)) { block.innerHTML = ''; insertOrConvertBlock('hr', block); return; }
        const codeFence = t.match(/^```([a-z0-9_+-]*)\s$/i);
        if (codeFence || /^```$/.test(t)) {
          block.textContent = '';
          insertOrConvertBlock('code', block, { lang: codeFence ? codeFence[1] : '' });
          return;
        }
      }

      // Regras inline no nó de texto atual: **bold**, *italic*, ~~del~~, `code`, ==grifo==
      if (r.startContainer.nodeType === 3) {
        const node = r.startContainer;
        const val = node.nodeValue;
        const pos = r.startOffset;
        const before = val.slice(0, pos);
        const patterns = [
          { re: /\*\*([^*\n]+)\*\*$/, tag: 'strong' },
          { re: /==([^=\n]+)==$/, tag: 'mark', attrs: { class: 'hl', 'data-hl': 'neutral' } },
          { re: /~~([^~\n]+)~~$/, tag: 'del' },
          { re: /`([^`\n]+)`$/, tag: 'code' },
          { re: /(?:^|[\s(])\*([^*\n]+)\*$/, tag: 'em', keepPrefix: true },
        ];
        for (const p of patterns) {
          const m = before.match(p.re);
          if (!m) continue;
          const full = m[0];
          const prefix = p.keepPrefix && !full.startsWith('*') ? full[0] : '';
          const matchStart = before.length - full.length + prefix.length;
          const after = val.slice(pos);
          const beforeText = val.slice(0, matchStart);
          const el = document.createElement(p.tag);
          if (p.attrs) Object.entries(p.attrs).forEach(([k, v]) => el.setAttribute(k, v));
          el.textContent = m[1];
          const trail = document.createTextNode('\u00a0' + after);
          const parent = node.parentNode;
          if (beforeText) parent.insertBefore(document.createTextNode(beforeText), node);
          parent.insertBefore(el, node);
          parent.insertBefore(trail, node);
          parent.removeChild(node);

          const sel = window.getSelection();
          const nr = document.createRange();
          nr.setStart(trail, 1);
          nr.collapse(true);
          sel.removeAllRanges();
          sel.addRange(nr);
          break;
        }
      }
    }

    /* ───────── Bubble Flutuante na Seleção ───────── */
    function updateSelectionBubble() {
      const bodyEl = currentEl?.querySelector('.doc-body');
      if (!bodyEl || rawMode) { hideBubble(); return; }
      const r = getRangeIn(bodyEl);
      if (!r || r.collapsed || !r.toString().trim()) {
        hideBubble();
        return;
      }
      savedRange = r.cloneRange();
      const rect = r.getBoundingClientRect();
      if (!rect.width && !rect.height) { hideBubble(); return; }
      bubble.hidden = false;
      positionAtRect(bubble, rect, 'top');
    }

    /* ───────── Menu de Contexto (Botão Direito na Nota) ───────── */
    function openNoteContextMenu(e) {
      if (e.target.closest('.tag')) return;
      const bodyEl = currentEl?.querySelector('.doc-body');
      if (!bodyEl) return;
      e.preventDefault();
      hideBubble();
      hideSlash();

      const r = getRangeIn(bodyEl);
      if (r) savedRange = r.cloneRange();
      const hasSel = Boolean(r && !r.collapsed && r.toString().trim());
      const clickedBlock = getClosestBlock(e.target, bodyEl);
      const clickedPre = e.target.closest('pre');

      ctxMenu.innerHTML = `
        ${hasSel ? `
          <div class="ctx-group-label">Formatar seleção</div>
          <div class="ctx-inline-bar">
            <button class="ctx-ic-btn" data-ctx-fmt="bold" data-tooltip="Negrito"><i data-lucide="bold"></i></button>
            <button class="ctx-ic-btn" data-ctx-fmt="italic" data-tooltip="Itálico"><i data-lucide="italic"></i></button>
            <button class="ctx-ic-btn" data-ctx-fmt="underline" data-tooltip="Sublinhado"><i data-lucide="underline"></i></button>
            <button class="ctx-ic-btn" data-ctx-fmt="strike" data-tooltip="Tachado"><i data-lucide="strikethrough"></i></button>
            <button class="ctx-ic-btn" data-ctx-fmt="code" data-tooltip="Código"><i data-lucide="code"></i></button>
            <button class="ctx-ic-btn" data-ctx-fmt="link" data-tooltip="Link"><i data-lucide="link-2"></i></button>
            <button class="ctx-ic-btn" data-ctx-fmt="wikilink" data-tooltip="Wikilink"><i data-lucide="braces"></i></button>
          </div>
          <div class="ctx-hl-row">
            <span class="ctx-hl-title">Grifo</span>
            ${HL_OPTIONS.map((h) => `<button class="hl-dot" data-ctx-hl="${h.id}" title="Grifo ${h.label}"></button>`).join('')}
            <button class="hl-dot hl-clear" data-ctx-hl="clear" title="Remover grifo"><i data-lucide="x"></i></button>
          </div>
          <button class="ctx-item" data-ctx-fmt="clear-format"><i data-lucide="remove-formatting"></i><span>Limpar formatação</span></button>
          <div class="ctx-sep"></div>
        ` : `
          <div class="ctx-hl-row">
            <span class="ctx-hl-title">Grifo</span>
            ${HL_OPTIONS.map((h) => `<button class="hl-dot" data-ctx-hl="${h.id}" title="Inserir grifo ${h.label}"></button>`).join('')}
            ${e.target.closest('mark') ? '<button class="hl-dot hl-clear" data-ctx-hl="clear" title="Remover grifo"><i data-lucide="x"></i></button>' : ''}
          </div>
          <div class="ctx-sep"></div>
        `}
        <div class="ctx-group-label">Transformar / Inserir bloco</div>
        <div class="ctx-grid">
          <button class="ctx-chip" data-ctx-block="p"><i data-lucide="pilcrow"></i><span>Texto</span></button>
          <button class="ctx-chip" data-ctx-block="h1"><i data-lucide="heading-1"></i><span>Título 1</span></button>
          <button class="ctx-chip" data-ctx-block="h2"><i data-lucide="heading-2"></i><span>Título 2</span></button>
          <button class="ctx-chip" data-ctx-block="h3"><i data-lucide="heading-3"></i><span>Título 3</span></button>
          <button class="ctx-chip" data-ctx-block="ul"><i data-lucide="list"></i><span>Lista</span></button>
          <button class="ctx-chip" data-ctx-block="ol"><i data-lucide="list-ordered"></i><span>Numerada</span></button>
          <button class="ctx-chip" data-ctx-block="task"><i data-lucide="check-square"></i><span>Checklist</span></button>
          <button class="ctx-chip" data-ctx-block="toggle"><i data-lucide="chevron-down-square"></i><span>Recolhível</span></button>
          <button class="ctx-chip" data-ctx-block="quote"><i data-lucide="quote"></i><span>Citação</span></button>
          <button class="ctx-chip" data-ctx-block="code"><i data-lucide="code-2"></i><span>Código</span></button>
          <button class="ctx-chip" data-ctx-block="hr"><i data-lucide="minus"></i><span>Divisor</span></button>
          <button class="ctx-chip" data-ctx-block="table"><i data-lucide="table"></i><span>Tabela</span></button>
        </div>
        <div class="ctx-sep"></div>
        ${clickedPre ? '<button class="ctx-item" data-ctx-note="copy-code"><i data-lucide="copy"></i><span>Copiar bloco de código</span></button>' : ''}
        <button class="ctx-item" data-ctx-note="toggle-raw"><i data-lucide="file-code"></i><span>${rawMode ? 'Voltar à edição visual' : 'Editar Markdown bruto'}</span></button>
        <button class="ctx-item" data-ctx-note="copy-md"><i data-lucide="copy"></i><span>Copiar como Markdown</span></button>
        <button class="ctx-item" data-ctx-note="duplicate"><i data-lucide="copy-plus"></i><span>Duplicar nota</span></button>
        <button class="ctx-item" data-ctx-note="delete"><i data-lucide="trash-2"></i><span>Excluir nota</span></button>
      `;

      ctxMenu._targetBlock = clickedBlock;
      ctxMenu._targetPre = clickedPre;
      hooks.renderIcons(ctxMenu);
      ctxMenu.hidden = false;
      const pointRect = { top: e.clientY, bottom: e.clientY, left: e.clientX, right: e.clientX, width: 0, height: 0 };
      positionAtRect(ctxMenu, pointRect, 'right-start');
      if (!hooks.prefersReducedMotion() && window.Motion?.animate) {
        window.Motion.animate(ctxMenu, { opacity: [0, 1], scale: [0.96, 1] }, { duration: 0.14 });
      }
    }

    /* ───────── Sumário / Formas de Rolar (Notion-style right outline) ───────── */
    function updateOutline() {
      const outlineEl = $('#docOutline');
      const pageEl = $('#page');
      if (!outlineEl || !currentEl || rawMode) {
        if (outlineEl) outlineEl.innerHTML = '';
        return;
      }
      const headings = [...currentEl.querySelectorAll('.doc-body h1, .doc-body h2, .doc-body h3')];
      if (!headings.length) {
        outlineEl.innerHTML = '';
        return;
      }
      headings.forEach((h, i) => { h.dataset.secId = `sec-${i}`; });

      outlineEl.innerHTML = `
        <div class="outline-bars" aria-hidden="true">
          ${headings.map((h, i) => `<span class="outline-bar lvl-${h.tagName[1]}" data-sec-i="${i}"></span>`).join('')}
        </div>
        <div class="outline-card">
          <div class="outline-head">Nesta nota</div>
          ${headings.map((h, i) => `<button class="outline-link lvl-${h.tagName[1]}" data-sec-jump="${i}"><span class="outline-text">${esc(h.textContent.trim() || 'Seção')}</span></button>`).join('')}
        </div>
      `;

      const card = outlineEl.querySelector('.outline-card');
      const links = [...outlineEl.querySelectorAll('.outline-link')];
      const bars = [...outlineEl.querySelectorAll('.outline-bar')];

      if (card && links.length) {
        let rafId = 0;
        card.addEventListener('pointermove', (e) => {
          if (hooks.prefersReducedMotion()) return;
          const y = e.clientY;
          if (rafId) cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(() => {
            card.classList.add('is-tracking');
            for (const link of links) {
              const r = link.getBoundingClientRect();
              const d = Math.abs(y - (r.top + r.height / 2));
              const f = Math.exp(-(d * d) / (2 * 44 * 44));
              link.style.setProperty('--f', f.toFixed(3));
              link.classList.toggle('is-zoomed', f > 0.55);
            }
          });
        });
        card.addEventListener('pointerleave', () => {
          if (rafId) cancelAnimationFrame(rafId);
          card.classList.remove('is-tracking');
          for (const link of links) {
            link.style.setProperty('--f', '0');
            link.classList.remove('is-zoomed');
          }
        });
      }

      const barsWrap = outlineEl.querySelector('.outline-bars');
      if (barsWrap && bars.length) {
        barsWrap.addEventListener('pointermove', (e) => {
          if (hooks.prefersReducedMotion()) return;
          for (const bar of bars) {
            const r = bar.getBoundingClientRect();
            const d = Math.abs(e.clientY - (r.top + r.height / 2));
            const factor = Math.exp(-(d * d) / (2 * 22 * 22));
            bar.style.setProperty('--bar-zoom', (1 + 0.55 * factor).toFixed(3));
          }
        });
        barsWrap.addEventListener('pointerleave', () => {
          for (const bar of bars) bar.style.setProperty('--bar-zoom', '1');
        });
      }

      const syncActiveHeading = () => {
        const top = pageEl.getBoundingClientRect().top + 80;
        let activeIdx = 0;
        headings.forEach((h, i) => {
          if (h.getBoundingClientRect().top <= top) activeIdx = i;
        });
        bars.forEach((b, i) => b.classList.toggle('active', i === activeIdx));
        links.forEach((l, i) => l.classList.toggle('active', i === activeIdx));
      };
      syncActiveHeading();
      pageEl._syncOutline = syncActiveHeading;
    }

    /* ───────── Eventos dos Popups ───────── */
    bubble.addEventListener('mousedown', (e) => e.preventDefault());
    bubble.addEventListener('click', (e) => {
      const hlBtn = e.target.closest('[data-hl-pick]');
      if (hlBtn) {
        applyHighlight(hlBtn.dataset.hlPick);
        bubble.querySelector('.bubble-hl-row').hidden = true;
        return;
      }
      const btn = e.target.closest('[data-cmd]');
      if (!btn) return;
      const cmd = btn.dataset.cmd;
      if (cmd === 'toggle-hl-bar') {
        const row = bubble.querySelector('.bubble-hl-row');
        row.hidden = !row.hidden;
        return;
      }
      execFormat(cmd);
    });

    slashMenu.addEventListener('mousedown', (e) => e.preventDefault());
    slashMenu.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-slash-i]');
      if (btn && slashState) applySlashItem(slashState.items[+btn.dataset.slashI]);
    });

    ctxMenu.addEventListener('mousedown', (e) => e.preventDefault());
    ctxMenu.addEventListener('click', async (e) => {
      const fmt = e.target.closest('[data-ctx-fmt]');
      if (fmt) { hideCtx(); execFormat(fmt.dataset.ctxFmt); return; }

      const hl = e.target.closest('[data-ctx-hl]');
      if (hl) { hideCtx(); applyHighlight(hl.dataset.ctxHl); return; }

      const blk = e.target.closest('[data-ctx-block]');
      if (blk) {
        const targetBlock = ctxMenu._targetBlock;
        hideCtx();
        insertOrConvertBlock(blk.dataset.ctxBlock, targetBlock);
        return;
      }

      const act = e.target.closest('[data-ctx-note]');
      if (act) {
        const targetPre = ctxMenu._targetPre;
        hideCtx();
        const a = act.dataset.ctxNote;
        if (a === 'copy-code' && targetPre) {
          await triggerCopyCode(targetPre, targetPre.querySelector('[data-copy-code]'));
        } else if (a === 'toggle-raw') toggleRawMode();
        else if (a === 'copy-md') {
          await navigator.clipboard?.writeText(buildFullMarkdown()).catch(() => {});
          hooks.notify('Markdown copiado');
        } else if (a === 'duplicate') {
          await flushSave();
          hooks.onDuplicate(currentNote);
        } else if (a === 'delete') {
          hooks.onDelete(currentNote);
        }
      }
    });

    document.addEventListener('pointerdown', (e) => {
      if (!bubble.hidden && !e.target.closest('.editor-bubble')) hideBubble();
      if (!slashMenu.hidden && !e.target.closest('.slash-menu')) hideSlash();
      if (!ctxMenu.hidden && !e.target.closest('.ctx-menu')) hideCtx();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideAllPopups();
    });

    document.addEventListener('selectionchange', () => {
      if (!currentEl || rawMode) return;
      updateSelectionBubble();
    });

    /* ───────── Modo Markdown Bruto (opcional pelo botão direito) ───────── */
    async function toggleRawMode() {
      if (!currentNote || !currentEl) return;
      const md = buildFullMarkdown();
      await flushSave();
      rawMode = !rawMode;
      const bodyWrap = currentEl.querySelector('.doc-body-wrap');
      if (!bodyWrap) return;
      if (rawMode) {
        bodyWrap.innerHTML = `<textarea class="editor raw-editor" spellcheck="false"></textarea>`;
        const ta = bodyWrap.querySelector('.raw-editor');
        ta.value = md;
        const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.max(ta.scrollHeight, innerHeight * 0.65) + 'px'; };
        fit();
        ta.focus();
        ta.addEventListener('input', () => { fit(); scheduleSave(); });
        updateOutline();
      } else {
        const stripped = md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').replace(/^\s*#\s+(.+)\n?/, '');
        currentNote.body = md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
        mountEditableBody(bodyWrap, stripped);
        updateOutline();
      }
    }

    function mountEditableBody(bodyWrap, bodyMd) {
      bodyWrap.innerHTML = `<div class="doc-body" contenteditable="true" spellcheck="true" data-placeholder="Digite '/' para comandos ou comece a escrever…">${renderMarkdown(bodyMd, currentNote.path, hooks)}</div>`;
      const bodyEl = bodyWrap.querySelector('.doc-body');
      decorateCodeBlocks(bodyEl);

      bodyEl.addEventListener('mousedown', (e) => {
        if (e.target.closest('[data-copy-code]')) e.preventDefault();
      });

      // Clique em botão de copiar código, checkbox de tarefa ou wikilink
      bodyEl.addEventListener('click', (e) => {
        const copyBtn = e.target.closest('[data-copy-code]');
        if (copyBtn) {
          e.preventDefault();
          e.stopPropagation();
          triggerCopyCode(copyBtn.closest('pre'), copyBtn);
          return;
        }
        const box = e.target.closest('i.box');
        if (box) {
          e.preventDefault();
          const li = box.closest('li');
          const done = !box.classList.contains('done');
          box.classList.toggle('done', done);
          li?.classList.toggle('done', done);
          scheduleSave();
          return;
        }
        const wiki = e.target.closest('a.wikilink');
        if (wiki && (e.metaKey || e.ctrlKey || window.getSelection()?.isCollapsed)) {
          e.preventDefault();
          if (wiki.dataset.open) hooks.onOpenNote(wiki.dataset.open);
          else if (wiki.dataset.new) hooks.onCreateNote(wiki.dataset.new);
        }
      });

      bodyEl.addEventListener('contextmenu', openNoteContextMenu);

      bodyEl.addEventListener('input', () => {
        if (!bodyEl.innerHTML.trim()) bodyEl.innerHTML = '<p><br></p>';
        handleLiveInput(bodyEl);
        scheduleSave();
      });

      bodyEl.addEventListener('keydown', (e) => {
        // Navegação no Slash Menu
        if (slashState && !slashMenu.hidden) {
          if (e.key === 'ArrowDown') { e.preventDefault(); slashState.sel = (slashState.sel + 1) % slashState.items.length; renderSlashMenu(); return; }
          if (e.key === 'ArrowUp') { e.preventDefault(); slashState.sel = (slashState.sel - 1 + slashState.items.length) % slashState.items.length; renderSlashMenu(); return; }
          if (e.key === 'Enter') { e.preventDefault(); applySlashItem(slashState.items[slashState.sel]); return; }
          if (e.key === 'Escape') { e.preventDefault(); hideSlash(); return; }
        }

        const mod = e.metaKey || e.ctrlKey;
        const key = e.key.toLowerCase();
        if (mod && key === 'b') { e.preventDefault(); execFormat('bold'); return; }
        if (mod && key === 'i') { e.preventDefault(); execFormat('italic'); return; }
        if (mod && key === 'u') { e.preventDefault(); execFormat('underline'); return; }
        if (mod && e.shiftKey && key === 'x') { e.preventDefault(); execFormat('strike'); return; }
        if (mod && !e.shiftKey && key === 'e') { e.preventDefault(); execFormat('code'); return; }
        if (mod && e.shiftKey && key === 'h') { e.preventDefault(); applyHighlight('neutral'); return; }
        if (mod && e.shiftKey && key === 'k') { e.preventDefault(); execFormat('link'); return; }

        // Enter em checklist cria nova tarefa (ou sai se vazia)
        if (e.key === 'Enter' && !e.shiftKey) {
          const r = getRangeIn(bodyEl);
          const li = r && getClosestBlock(r.startContainer, bodyEl);
          if (li && li.tagName === 'LI' && li.parentElement?.classList.contains('tasks')) {
            e.preventDefault();
            const span = li.querySelector('.task-text');
            if (!span?.textContent.trim()) {
              const p = document.createElement('p');
              p.innerHTML = '<br>';
              li.parentElement.insertAdjacentElement('afterend', p);
              li.remove();
              placeCaretStart(p);
            } else {
              const nextLi = document.createElement('li');
              nextLi.innerHTML = '<i class="box" contenteditable="false"></i><span class="task-text"><br></span>';
              li.insertAdjacentElement('afterend', nextLi);
              placeCaretStart(nextLi.querySelector('.task-text'));
            }
            scheduleSave();
            return;
          }
          // Tab / Enter dentro de <pre>
          const pre = r && (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)?.closest('pre');
          if (pre) {
            e.preventDefault();
            document.execCommand('insertText', false, '\n');
            scheduleSave();
          }
        }

        if (e.key === 'Tab') {
          const r = getRangeIn(bodyEl);
          const pre = r && (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)?.closest('pre');
          if (pre) {
            e.preventDefault();
            document.execCommand('insertText', false, '  ');
            scheduleSave();
          }
        }
      });

      // Paste como texto simples limpo (evita estilos externos sujos)
      bodyEl.addEventListener('paste', (e) => {
        const text = e.clipboardData?.getData('text/plain');
        if (text != null) {
          e.preventDefault();
          document.execCommand('insertText', false, text);
          scheduleSave();
        }
      });
    }

    /* ───────── Montar Nota Editável ───────── */
    function mount(docEl, note, bodyWithoutH1) {
      hideAllPopups();
      currentEl = docEl;
      currentNote = note;
      dirty = false;
      rawMode = false;

      const titleEl = docEl.querySelector('.doc-title');
      if (titleEl) {
        titleEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const bodyEl = docEl.querySelector('.doc-body');
            if (bodyEl) { bodyEl.focus(); placeCaretStart(bodyEl.firstElementChild || bodyEl); }
          }
        });
        titleEl.addEventListener('blur', async () => {
          const nextTitle = titleEl.textContent.trim();
          if (!nextTitle) { titleEl.textContent = note.title; return; }
          if (nextTitle !== note.title) {
            await flushSave();
            hooks.onRename(note, nextTitle);
          }
        });
        titleEl.addEventListener('input', scheduleSave);
      }

      const bodyWrap = docEl.querySelector('.doc-body-wrap');
      if (bodyWrap) mountEditableBody(bodyWrap, bodyWithoutH1);
      docEl.addEventListener('contextmenu', (e) => {
        if (!e.target.closest('.doc-body')) openNoteContextMenu(e);
      });
      updateOutline();
    }

    function unmount() {
      hideAllPopups();
      currentEl = null;
      currentNote = null;
      rawMode = false;
      const outlineEl = $('#docOutline');
      if (outlineEl) outlineEl.innerHTML = '';
    }

    return {
      mount,
      unmount,
      flushSave,
      openNoteContextMenu,
      updateOutline,
      isDirty: () => dirty,
      isRawMode: () => rawMode,
      getCurrentPath: () => currentNote?.path || null,
      isFocused: () => Boolean(currentEl && currentEl.contains(document.activeElement)),
    };
  }

  window.VaultEditor = { create: createEditorController };
})();
