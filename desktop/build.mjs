// Builds dist/NCG-Ad-Control-Setup.exe: bundles the server and launcher into one file, then packs it with Node 22.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const target = process.argv[2] || 'node22-win-x64';
await build({
  entryPoints: [path.join(root, 'desktop/main.js')], outfile: path.join(root, 'ncg-desktop.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  banner: { js: 'const __import_meta_url = require("url").pathToFileURL(__filename).href;' }, define: { 'import.meta.url': '__import_meta_url' }, logLevel: 'warning',
});
const out = target.includes('win') ? 'dist/NCG-Ad-Control-Setup.exe' : 'dist/ncg-ad-control-' + target.split('-')[1];
execFileSync(path.join(root, 'node_modules/.bin/pkg'), ['ncg-desktop.cjs', '--config', 'package.json', '-t', target, '--options', 'no-warnings', '-o', out, '--no-bytecode', '--public', '--public-packages', '*'], { cwd: root, stdio: 'inherit' });
console.log('built', out, (fs.statSync(path.join(root, out)).size / 1048576).toFixed(1) + ' MB');
