#!/usr/bin/env node
// Atualiza o código embutido, dependências de produção do banco vetorial (arm64), Info.plist (.md), assina e registra o Vault.app no macOS.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const files = ['main.js', 'preload.js', 'server.js', 'semantic.js', 'vectordb.js', 'vector-worker.js', 'mcp-server.js', 'package.json'];
const dirs = ['public', 'vault'];

// Pacotes pesados não usados no runtime Node arm64 (text-only ONNX + SQLite WASM)
const SKIP_PROD_PKGS = new Set([
  'onnxruntime-web',
  '@types/node',
  'undici-types',
  'type-fest',
]);

function collectProdDeps() {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const visited = new Set();
  const walk = (name) => {
    if (visited.has(name) || SKIP_PROD_PKGS.has(name)) return;
    const p = path.join(root, 'node_modules', name, 'package.json');
    if (!fs.existsSync(p)) return;
    visited.add(name);
    const d = JSON.parse(fs.readFileSync(p, 'utf8'));
    for (const dep of Object.keys({ ...(d.dependencies || {}), ...(d.optionalDependencies || {}) })) {
      walk(dep);
    }
  };
  for (const dep of Object.keys(pkg.dependencies || {})) walk(dep);
  return [...visited].sort();
}

function syncProdNodeModules(targetAppDir) {
  const dstRoot = path.join(targetAppDir, 'node_modules');
  fs.rmSync(dstRoot, { recursive: true, force: true });
  fs.mkdirSync(dstRoot, { recursive: true });
  const deps = collectProdDeps();

  for (const dep of deps) {
    const src = path.join(root, 'node_modules', dep);
    const dst = path.join(dstRoot, dep);
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });

    if (dep === 'sql.js') {
      // Copia apenas sql-wasm.js + sql-wasm.wasm (~740 KB em vez de 32 MB)
      fs.mkdirSync(path.join(dst, 'dist'), { recursive: true });
      fs.copyFileSync(path.join(src, 'package.json'), path.join(dst, 'package.json'));
      fs.copyFileSync(path.join(src, 'dist', 'sql-wasm.js'), path.join(dst, 'dist', 'sql-wasm.js'));
      fs.copyFileSync(path.join(src, 'dist', 'sql-wasm.wasm'), path.join(dst, 'dist', 'sql-wasm.wasm'));
      continue;
    }

    if (dep === 'onnxruntime-node') {
      // Copia código JS + apenas o binário nativo darwin/arm64 (economiza ~200 MB)
      fs.cpSync(src, dst, {
        recursive: true,
        filter: (p) => {
          const rel = path.relative(src, p).split(path.sep).join('/');
          if (rel.startsWith('bin/napi-v6/') && !rel.startsWith('bin/napi-v6/darwin')) return false;
          if (rel.startsWith('bin/napi-v6/darwin/') && !rel.startsWith('bin/napi-v6/darwin/arm64')) return false;
          return true;
        },
      });
      continue;
    }

    fs.cpSync(src, dst, { recursive: true });
  }
}

const PLIST_PATCH_PY = `
import plistlib, sys
p = sys.argv[1]
with open(p, 'rb') as f:
    data = plistlib.load(f)

for k in ('CFBundleDisplayName', 'CFBundleName', 'CFBundleIconFile', 'CFBundleIdentifier'):
    if isinstance(data.get(k), str):
        data[k] = data[k].strip()

data['CFBundleDocumentTypes'] = [
    {
        'CFBundleTypeName': 'Markdown Document',
        'CFBundleTypeRole': 'Editor',
        'LSHandlerRank': 'Default',
        'CFBundleTypeExtensions': ['md', 'markdown', 'mdown', 'mkd'],
        'LSItemContentTypes': ['net.daringfireball.markdown', 'public.markdown'],
    }
]

data['UTImportedTypeDeclarations'] = [
    {
        'UTTypeIdentifier': 'net.daringfireball.markdown',
        'UTTypeDescription': 'Markdown Document',
        'UTTypeConformsTo': ['public.plain-text'],
        'UTTypeTagSpecification': {
            'public.filename-extension': ['md', 'markdown', 'mdown', 'mkd'],
            'public.mime-type': ['text/markdown'],
        },
    }
]

with open(p, 'wb') as f:
    plistlib.dump(data, f, fmt=plistlib.FMT_XML)
`;

function syncInto(appBundle) {
  const target = path.join(appBundle, 'Contents', 'Resources', 'app');
  if (!fs.existsSync(target)) {
    throw new Error(`Bundle não encontrado em ${target}`);
  }
  for (const f of files) {
    fs.copyFileSync(path.join(root, f), path.join(target, f));
  }
  for (const d of dirs) {
    const dest = path.join(target, d);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(path.join(root, d), dest, { recursive: true });
  }
  syncProdNodeModules(target);

  const icnsSrc = path.join(root, 'build', 'icon.icns');
  const icnsDst = path.join(appBundle, 'Contents', 'Resources', 'Vault.icns');
  if (fs.existsSync(icnsSrc)) {
    fs.copyFileSync(icnsSrc, icnsDst);
  }
  if (process.platform === 'darwin') {
    const plistPath = path.join(appBundle, 'Contents', 'Info.plist');
    if (fs.existsSync(plistPath)) {
      execFileSync('python3', ['-c', PLIST_PATCH_PY, plistPath], { stdio: 'inherit' });
    }
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', appBundle], { stdio: 'inherit' });
    const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
    if (fs.existsSync(lsregister) && appBundle.startsWith('/Applications/')) {
      try {
        execFileSync(lsregister, ['-f', appBundle], { stdio: 'ignore' });
      } catch {}
    }
  }
  console.log(`Atualizado e assinado: ${appBundle}`);
}

const targets = process.argv.slice(2);
if (targets.length) {
  targets.forEach(syncInto);
} else {
  syncInto(path.join(root, 'dist', 'Vault.app'));
  if (fs.existsSync('/Applications/Vault.app')) {
    syncInto('/Applications/Vault.app');
  }
}
