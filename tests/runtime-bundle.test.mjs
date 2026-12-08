import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { collectRuntimeFiles, stageRuntimeBundle } from '../tools/runtime-bundle.mjs';
const { provisionRuntime, findWorkspace } = createRequire(import.meta.url)('../desktop/workspace.cjs');

async function put(root, rel, text = rel) { const f = path.join(root, rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, text); }
async function fakeProject(root) {
  for (const f of ['package.json', 'tools/extract-game.mjs', 'tools/w.py', 'tools/data.json', 'tools/cue-worker/Program.cs', 'tools/__pycache__/x.pyc', 'desktop/extractor-backends.cjs', 'desktop/a.cjs',
    'src/core/rig.js', 'src/viewer.js', 'node_modules/three/build/three.module.js', 'node_modules/fflate/index.js', 'node_modules/pngjs/lib/png.js', 'node_modules/vite/index.js',
    '.cache/extractors/w1/W.exe', '.cache/extractors/w1/W.dll', '.cache/extractors/w2/U.exe', '.cache/extractors/w2/source-inventory/big.bin', '.cache/extractors/w2/motion-bindings/big.bin', '.cache/extractors/old/X.exe',
    'extraction/zzz/tools/Lib/bin/A.dll', 'extraction/zzz/tools/Lib/bin/B.dll', 'extraction/zzz/tools/Lib/Maps/m.bin', 'extraction/local/keys.json', '.cache/imports/roots.private.json']) await put(root, f);
}
const backends = { a: { executable: '.cache/extractors/w1/W.exe' }, b: { executable: '.cache/extractors/w2/U.exe', dependencyFiles: ['extraction/zzz/tools/Lib/bin/A.dll', 'tools/w.py'] } };

test('runtime bundle takes scripts, workers and runtime packages, never caches, keys or user data', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rt-collect-'));
  try {
    await fakeProject(root);
    assert.deepEqual(await collectRuntimeFiles(root, backends), [
      '.cache/extractors/w1/W.dll', '.cache/extractors/w1/W.exe', '.cache/extractors/w2/U.exe', 'desktop/a.cjs', 'desktop/extractor-backends.cjs',
      'extraction/zzz/tools/Lib/bin/A.dll', 'extraction/zzz/tools/Lib/bin/B.dll', 'node_modules/fflate/index.js', 'node_modules/pngjs/lib/png.js', 'node_modules/three/build/three.module.js',
      'package.json', 'src/core/rig.js', 'tools/data.json', 'tools/extract-game.mjs', 'tools/w.py']);
    await put(root, '.cache/extractors/w1/runtimes/x.dll');
    await assert.rejects(collectRuntimeFiles(root, backends), /UNKNOWN_WORKER_DIR/);
    await assert.rejects(collectRuntimeFiles(root, { a: { executable: 'elsewhere/W.exe' } }), /WORKER_PATH/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('provisioning unpacks once, keeps user data, refreshes changed files and refuses unsafe manifests', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rt-provision-'));
  try {
    const project = path.join(root, 'p'), bundle = path.join(root, 'bundle'), target = path.join(root, 'data');
    await fakeProject(project);
    const staged = await stageRuntimeBundle(project, bundle, backends);
    await put(target, '.cache/imports/roots.private.json', 'user'); await put(target, 'library/x.charpack', 'lib');
    assert.deepEqual(await provisionRuntime({ bundle, target }), { state: 'provisioned', id: staged.id, count: staged.count });
    assert.equal(await findWorkspace([target]), path.resolve(target));
    await assert.rejects(fs.access(path.join(bundle, 'node_modules')), 'packages are not stored under node_modules inside the bundle');
    assert.equal(await fs.readFile(path.join(target, 'node_modules/three/build/three.module.js'), 'utf8'), 'node_modules/three/build/three.module.js');
    assert.equal(await fs.readFile(path.join(target, '.cache/imports/roots.private.json'), 'utf8'), 'user');
    assert.equal(await fs.readFile(path.join(target, 'library/x.charpack'), 'utf8'), 'lib');
    await assert.rejects(fs.access(path.join(target, 'extraction/local/keys.json')));
    assert.equal((await provisionRuntime({ bundle, target })).state, 'current');
    await fs.writeFile(path.join(target, 'tools/extract-game.mjs'), 'damaged!!');
    assert.equal((await provisionRuntime({ bundle, target })).state, 'provisioned');
    assert.equal(await fs.readFile(path.join(target, 'tools/extract-game.mjs'), 'utf8'), 'tools/extract-game.mjs');
    const manifest = JSON.parse(await fs.readFile(path.join(bundle, 'runtime-manifest.json'), 'utf8'));
    for (const bad of [{ path: '../escape.txt' }, { path: '.cache/imports/roots.private.json' }, { path: 'C:/x' }, { path: 'tools\\x.mjs' }, { path: 'tools/x.mjs', from: '../x' }, { path: 'tools/x.mjs', from: 'tools/y.mjs' }]) {
      await fs.writeFile(path.join(bundle, 'runtime-manifest.json'), JSON.stringify({ ...manifest, files: [{ ...bad, size: 1 }] }));
      await assert.rejects(provisionRuntime({ bundle, target }), e => e.code === 'RUNTIME_BUNDLE_INVALID', JSON.stringify(bad));
    }
    await assert.rejects(provisionRuntime({ bundle: path.join(root, 'none'), target }), e => e.code === 'RUNTIME_BUNDLE_MISSING');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
