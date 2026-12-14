<div align="center">
  <img src="build/icon.png" alt="Vault App Icon" width="88" height="88" />
  <h1>Vault</h1>
  <p><strong>A minimalist, offline-first Markdown vault &amp; knowledge workspace for macOS.</strong></p>
  <p>Pure neutral graphite. Local plain-text files. Zero build step. Zero cloud lock-in.</p>

  <p>
    <img src="https://img.shields.io/badge/Electron-33-1F1F1F?style=flat-square&logo=electron&logoColor=ECECEC" alt="Electron" />
    <img src="https://img.shields.io/badge/Architecture-Zero%20Bundler-1F1F1F?style=flat-square&colorA=161616&colorB=292929" alt="Zero Bundler" />
    <img src="https://img.shields.io/badge/Network-100%25%20Offline-1F1F1F?style=flat-square&colorA=161616&colorB=292929" alt="100% Offline" />
    <img src="https://img.shields.io/badge/Platform-macOS-1F1F1F?style=flat-square&logo=apple&logoColor=ECECEC" alt="macOS" />
  </p>
</div>

<br />

<div align="center">
  <img src="docs/screenshots/editor.png" alt="Vault — Direct Markdown Editor in Literata & Instrument Serif" width="100%" />
</div>

<br />

## Philosophy

**Vault** turns any folder of plain `.md` files on your Mac into a quiet, fast writing and thinking environment — inspired by the local-first freedom of Obsidian, the tactile block editing of Notion, and the restraint of native macOS design.

- **Pure Neutral Graphite (`R = G = B`)** — Dark-first layered surfaces (`#0E0E0E`, `#111111`, `#161616`, `#1F1F1F`) with zero accent noise. Tags stay monochrome by default, with an opt-in soft palette if you want color.
- **Book-Grade Typography** — **Literata** for effortless long-form reading, **Instrument Serif** for titles, **JetBrains Mono** for code, and native **SF Pro Text** for UI chrome — all self-hosted locally in `public/fonts/`.
- **Zero Bundler, 100% Offline** — Built directly on Electron, a zero-dependency Node HTTP server, and vanilla ES/CSS. Every font and UI library is vendored locally with zero CDN requests.

---

## Interface Tour

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/home.png" alt="Home Dashboard — Vault Grid and Global Recents" width="100%" />
      <p align="center"><sub><strong>Home Dashboard</strong> — Multi-vault folder grid and cross-vault recent notes.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/graph.png" alt="Interactive Knowledge Graph View" width="100%" />
      <p align="center"><sub><strong>Knowledge Graph</strong> — HiDPI Canvas force graph of <code>[[wikilinks]]</code> and <code>#tags</code>, ready for a vector semantic layer.</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="docs/screenshots/palette.png" alt="Command Palette with frosted backdrop blur" width="100%" />
      <p align="center"><sub><strong>Command Palette (⌘K)</strong> — Instant fuzzy note search &amp; creation over frosted glass with Dock-style hover magnification.</sub></p>
    </td>
  </tr>
</table>

---

## Key Features

### Writing & Reading
- **Direct Notion-like Markdown Editing** — Write right inside the rendered note with live formatting, `/` slash command menu, floating selection bubble, highlights, toggle blocks, checklists, tables, blockquotes, and optional raw Markdown toggle.
- **Right-Edge Dock-Zoom Outline** — Floating section indicator that expands on hover with smooth Dock-style magnification for effortless scrolling through long notes.
- **Optional Ultra-Wide Quiet Mode (`⌘⇧L`)** — Expands reading width to full viewport and softly fades surrounding chrome when your cursor rests, keeping tabs accessible whenever you move. Default width stays at a focused `680px`.
- **Safe Instant Delete** — Deleting notes moves files directly into `.trash/` without modal friction, paired with a quick **Undo** toast notification. Folder deletion still asks for confirmation.

### Workspace & macOS Integration
- **Obsidian-Style Multi-Vault** — Import any local folder as a vault, switch instantly from the floating vault popover or the **Home** vault grid, and open standalone `.md` files directly from Finder.
- **Connected Tabs & Tear-Off Windows** — Drag tabs to reorder, drag them outside the window to detach into an instant pre-warmed Electron window, or merge tabs back across windows anywhere on macOS.
- **Auto-Retractable Sidebar** — Pin it open or leave it floating; edge proximity triggers a translucent overlay with hysteresis timers so it never flickers or gets stuck when leaving the window.
- **Context-Aware Right-Click Menus** — Different actions for notes, folders, tabs, `#tags` (including **Toggle Tag Colors**), editor blocks, graph canvas, and empty space.
- **Default `.md` Handler on macOS** — Bundled with `Info.plist` document types, custom minimalist house app icon (`build/icon.icns`), and automated ad-hoc code signing (`npm run sync-app`).

### Local Vector Database & 3D Semantic Space
- **Persistent SQLite Vector Store (`vectordb.js`)** — Each vault gets its own real `.sqlite` database (`documents`, `chunks`, packed `Float32Array` 384-dim BLOBs) in `~/.vault-index/`, keeping your Markdown folder clean.
- **Markdown-Aware Chunking & Incremental Pipeline** — Automatically splits notes by heading hierarchy (`# .. ####`) with semantic overlap, hashes content with SHA-256, and re-embeds **only modified files** live via `fs.watch`.
- **100% Offline Neural Embeddings (`ONNX 384d`)** — Powered locally by `@huggingface/transformers` (`Xenova/multilingual-e5-small`, quantized `q8`, native Apple Silicon ARM64) with pluggable Ollama support and graceful lexical fallback.
- **Hybrid Retrieval & One-Click RAG Context Packer (`⌘K`)** — Search by concept (not just exact keywords) across chunks with live token-savings telemetry, and click **Copiar contexto RAG** (`POST /api/vector/context`) to copy the Top-K cited Markdown snippets ready for any AI assistant.
- **Local MCP Server (`mcp-server.js`)** — Standard stdio JSON-RPC 2.0 Model Context Protocol server backed directly by the persistent SQLite + ONNX 384d vector store, allowing AI assistants (Antigravity, Claude Desktop, Claude Code, Cursor) to query only the Top-K relevant chunks and cut context token usage by 90–99%.
- **Floorless Cosmic 3D Semantic Map (`⌘G`)** — True Classical MDS 3D projection of the 384d neural vectors, automatic `k-means++` cluster topics, 4 spatial layouts (`3D`, `Sphere`, `Radial`, `Flat`), camera presets (`Top / Front / Side`), Semantic Inspector card, and anticipation-spring 3D choreography powered by `dynamics.js`.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘K` / `⌘P` / `/` | Open Command Palette (search or create note) |
| `⌘N` | Create a new note |
| `⌘T` / `⌘W` | New tab / Close active tab |
| `⌘0` | Open Home Dashboard (Vault Grid) |
| `⌘G` | Open Knowledge Graph |
| `⌘1` – `⌘9` | Jump to tab 1–9 |
| `⌘O` / `⌘⇧O` | Import folder as vault / Manage vaults |
| `⌘\` | Pin or unpin (auto-hide) sidebar |
| `⌘⇧L` | Toggle Ultra-Wide quiet reading mode |
| `⌘B` / `⌘I` / `⌘U` / `⌘⇧H` | Bold / Italic / Underline / Highlight selection |

---

## Quick Start

### Prerequisites
- **Node.js** 18+ (macOS Apple Silicon / Intel)

### Install & Run
```bash
git clone https://github.com/Wellychon/vault.git
cd vault
npm install
npm run vendor
npm run app
```

### Browser-Only Mode (No Electron)
You can also run the zero-dependency local server against any folder of Markdown files:
```bash
node server.js /path/to/your/notes
# Opens at http://localhost:4399 (or custom PORT=...)
```

### Build & Sync macOS `.app`
```bash
# Package standalone Vault.app into dist/
npm run build

# Update embedded app code, patch Info.plist (.md handler), re-sign, and sync /Applications/Vault.app
npm run sync-app
```

### Local MCP Server (Low-Token AI Integration)
Connect **Antigravity** (`~/.gemini/config/mcp_config.json`), **Claude Desktop**, **Claude Code**, or **Cursor** directly to your local SQLite + ONNX 384d vector database so AI assistants search chunks instead of reading full `.md` files:

```json
{
  "mcpServers": {
    "vault-vectordb": {
      "command": "node",
      "args": ["/path/to/vault/mcp-server.js"]
    }
  }
}
```

Exposed tools:
- `search_vault` — Hybrid semantic + lexical Top-K chunk search with strict `maxTokens` budget (supports a single vault or `vault: "all"`).
- `get_rag_context` — Citation-ready Markdown RAG bundle capped to `maxTokens`.
- `find_related_notes` — Top semantically closest notes using the 384d neural document vectors.
- `read_note` — Surgical single-note reader (with character cap) only when full note detail is needed.
- `list_vaults` & `vector_status` — Discover registered local vaults and inspect/reindex SQLite vector health.

---

## Architecture & Project Structure

No webpack, Vite, or TypeScript build step — edits to `public/` reload directly.

```text
vault/
├── main.js               # Electron main process, native menus, window pool & tab detaching
├── preload.js            # Secure contextBridge IPC API
├── server.js             # Local Node HTTP/SSE server, live fs.watch & REST/Vector API
├── vectordb.js           # Persistent SQLite vector DB (sql.js), Markdown chunker & ONNX 384d pipeline
├── mcp-server.js         # Local stdio JSON-RPC 2.0 MCP server for low-token AI RAG queries
├── semantic.js           # Classical MDS 3D projection, hybrid semantic kernel & k-means++ clustering
├── public/
│   ├── index.html        # App shell (zero external CDNs)
│   ├── style.css         # Neutral graphite tokens, typography & spring/hover styles
│   ├── app.js            # Tabs, vaults, sidebar hysteresis, Home grid, ⌘K RAG palette & live SSE sync
│   ├── editor.js         # Notion-like live Markdown editor, code copy button, slash menu & Dock-zoom outline
│   ├── graph.js          # Floorless 3D semantic space (4 layouts, camera presets & dynamics.js choreography)
│   ├── fonts/            # Self-hosted WOFF2 fonts (Literata, Instrument Serif, JetBrains Mono)
│   └── vendor/           # Vendored offline libs (Motion, dynamics.js, AutoAnimate, Lucide, Floating UI, Notyf)
├── scripts/
│   ├── vendor.js         # Copies distribution builds & WOFF2 fonts from node_modules
│   └── sync-app.js       # Syncs code, patches Info.plist (.md), ad-hoc signs & registers Vault.app
├── build/
│   └── icon.{svg,png,icns}
├── docs/screenshots/     # README showcase screenshots
└── vault/                # Starter Markdown vault
```

### Typography & Surface Tokens

| Role | Value |
| --- | --- |
| Sidebar / Base / Chrome / Elevated | `#0E0E0E` · `#111111` · `#161616` · `#1F1F1F` |
| Ink / Secondary / Muted | `#ECECEC` · `#B4B4B4` · `#7A7A7A` |
| Display Headings | `Instrument Serif` (self-hosted WOFF2) |
| Note Body | `Literata` (`16px` / `1.72`, optical sizing, self-hosted WOFF2) |
| UI Chrome | `-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif` |
| Code | `JetBrains Mono` (self-hosted WOFF2) |

---

## Roadmap

- [x] Neutral graphite design system (`R = G = B`) with light/dark theme support & `prefers-reduced-motion`
- [x] Obsidian-style multi-vault management & Home Vault Grid
- [x] Direct Notion-like Markdown editing, slash commands, highlights & Dock-zoom outline
- [x] Connected tabs with macOS cross-window detaching & merging
- [x] Interactive HiDPI Canvas Knowledge Graph
- [x] Monochrome tags by default with opt-in tag color palette
- [x] Self-hosted **Literata** reading typography
- [x] Real-time filesystem auto-sync (`fs.watch` + SSE) & one-click code block copy
- [x] Local persistent SQLite vector database (`ONNX 384d`), Markdown chunking, hybrid RAG search & 3D semantic map
- [x] Local MCP server (`mcp-server.js`) for automatic low-token AI vector search across vaults
- [x] Automatic `k-means++` clustering & floating Semantic Inspector with `%` proximity
- [ ] In-app AI Q&A side panel powered directly by the local RAG context pipeline
