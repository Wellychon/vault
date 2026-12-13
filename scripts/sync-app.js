#!/usr/bin/env node
// Atualiza o código embutido, configura Info.plist (.md), assina e registra o Vault.app no macOS.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const files = ['main.js', 'preload.js', 'server.js', 'semantic.js', 'package.json'];
const dirs = ['public', 'vault'];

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
