// Collects the files a packaged app needs to run game imports without the project folder:
// extraction scripts, desktop modules they require, shared core modules, the runtime npm packages
// they import, and the extractor workers named by desktop/extractor-backends.cjs (plus their dependency folders).
// Worker folders may only contain known generated caches besides top-level files; anything else stops packaging.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import extractorBackends from '../desktop/extractor-backends.cjs';

const TOOL_FILE = /\.(mjs|cjs|js|py|json|ps1)$/i;
// Folders the workers create next to themselves at run time (caches); never shipped.
const GENERATED_WORKER_DIRS = new Set(extractorBackends.extractorCacheSlots);
const RUNTIME_PACKAGES = ['three', 'fflate', 'pngjs'];
export const RUNTIME_ROOTS = ['package.json', 'tools/', 'desktop/', 'src/core/', 'node_modules/', '.cache/extractors/', 'extraction/'];

async function walk(dir, base, out) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error('RUNTIME_BUNDLE_LINK ' + path.relative(base, full));
    if (entry.isDirectory()) await walk(full, base, out); else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}
async function topFiles(root, dir) {
  const out = [];
  for (const entry of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
    if (entry.isFile()) out.push(dir + '/' + entry.name);
    else if (entry.isDirectory() && !GENERATED_WORKER_DIRS.has(entry.name)) throw new Error('RUNTIME_BUNDLE_UNKNOWN_WORKER_DIR ' + dir + '/' + entry.name);
  }
  return out;
}

export async function collectRuntimeFiles(root, backends) {
  const files = new Set(['package.json']);
  for (const entry of await fs.readdir(path.join(root, 'tools'), { withFileTypes: true })) if (entry.isFile() && TOOL_FILE.test(entry.name)) files.add('tools/' + entry.name);
  for (const dir of ['desktop', 'src/core']) for (const f of await walk(path.join(root, dir), root, [])) files.add(f);
  for (const name of RUNTIME_PACKAGES) for (const f of await walk(path.join(root, 'node_modules', name), root, [])) files.add(f);
  for (const backend of Object.values(backends)) {
    const exeDir = path.posix.dirname(backend.executable);
    if (!exeDir.startsWith('.cache/extractors/')) throw new Error('RUNTIME_BUNDLE_WORKER_PATH ' + backend.executable);
    for (const f of await topFiles(root, exeDir)) files.add(f);
    for (const dep of backend.dependencyFiles ?? []) {
      if (dep.startsWith('tools/')) { files.add(dep); continue; }
      if (!dep.startsWith('extraction/')) throw new Error('RUNTIME_BUNDLE_DEPENDENCY_PATH ' + dep);
      // A dependency library folder ships whole (satellite resource folders included).
      for (const f of await walk(path.join(root, path.posix.dirname(dep)), root, [])) files.add(f);
    }
  }
  const list = [...files].sort();
  for (const f of list) if (!RUNTIME_ROOTS.some(r => f === r || f.startsWith(r)) || f.split('/').includes('..')) throw new Error('RUNTIME_BUNDLE_OUTSIDE_ROOTS ' + f);
  return list;
}

// Copies the collected files into `out` and writes runtime-manifest.json (path, size, sha256 per file; id over all).
export async function stageRuntimeBundle(root, out, backends) {
  await fs.rm(out, { recursive: true, force: true });
  const files = [];
  for (const rel of await collectRuntimeFiles(root, backends)) {
    // electron-builder drops node_modules folders from extra resources, so packages are stored as runtime_modules/ and restored on unpack.
    const from = rel.startsWith('node_modules/') ? 'runtime_modules/' + rel.slice('node_modules/'.length) : rel;
    const bytes = await fs.readFile(path.join(root, rel)), dest = path.join(out, from);
    await fs.mkdir(path.dirname(dest), { recursive: true }); await fs.writeFile(dest, bytes);
    files.push({ path: rel, ...(from !== rel ? { from } : {}), size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
  }
  const id = crypto.createHash('sha256').update(files.map(f => f.path + '\0' + f.sha256).join('\n')).digest('hex');
  const manifest = { schemaVersion: 1, id, files };
  await fs.writeFile(path.join(out, 'runtime-manifest.json'), JSON.stringify(manifest));
  return { id, count: files.length, bytes: files.reduce((a, f) => a + f.size, 0) };
}

export function loadBackends(root) { return createRequire(import.meta.url)(path.join(root, 'desktop/extractor-backends.cjs')).backends; }
