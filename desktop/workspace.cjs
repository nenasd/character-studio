const fs = require('node:fs/promises');
const path = require('node:path');
// electron-builder's portable child runs from an extraction directory. Its
// launcher exports the original location; process.execPath points at the child.
function launcherDirectory(executableDir, env = process.env) {
  if (typeof env.PORTABLE_EXECUTABLE_DIR === 'string' && path.isAbsolute(env.PORTABLE_EXECUTABLE_DIR)) return path.resolve(env.PORTABLE_EXECUTABLE_DIR);
  if (typeof env.PORTABLE_EXECUTABLE_FILE === 'string' && path.isAbsolute(env.PORTABLE_EXECUTABLE_FILE)) return path.dirname(env.PORTABLE_EXECUTABLE_FILE);
  return executableDir;
}
function workspaceCandidates({executableDir, appDir, cwd, env = process.env, savedWorkspace}) {
  const candidates = [env.CHARACTER_STUDIO_WORKSPACE, savedWorkspace].filter(p=>typeof p==='string'&&path.isAbsolute(p));
  for (const base of [launcherDirectory(executableDir,env),executableDir,appDir,cwd]) {
    if(typeof base!=='string'||!path.isAbsolute(base))continue;
    let current=path.resolve(base);
    while(true){candidates.push(current);const parent=path.dirname(current);if(parent===current)break;current=parent;}
  }
  return [...new Set(candidates)];
}
async function findWorkspace(candidates, required = ['package.json', 'tools/extract-game.mjs', 'desktop/extractor-backends.cjs']) {
  for (const candidate of [...new Set(candidates.filter(Boolean))]) {
    try { for (const file of required) await fs.access(path.join(candidate, file)); return path.resolve(candidate); } catch {}
  }
  throw new Error('추출 작업 폴더를 연결하세요. package.json과 tools가 있는 Character Studio 폴더입니다.');
}
// Packaged app without a project folder: unpack the bundled game-import runtime (tools, workers, runtime packages)
// into `target` (the writable data folder beside the executable). Only manifest-listed files under the runtime roots
// are written; user data in the same folder (.cache/imports, library, user, session) is never touched.
// A stamp with the bundle id skips the copy when every listed file is already present with the right size.
const RUNTIME_ROOTS = ['package.json', 'tools/', 'desktop/', 'src/core/', 'node_modules/', '.cache/extractors/', 'extraction/'];
async function provisionRuntime({ bundle, target }) {
  let manifest;
  try { manifest = JSON.parse(await fs.readFile(path.join(bundle, 'runtime-manifest.json'), 'utf8')); } catch { throw Object.assign(new Error('앱에 동봉된 작업 도구를 찾지 못했습니다.'), { code: 'RUNTIME_BUNDLE_MISSING' }); }
  if (manifest?.schemaVersion !== 1 || !/^[0-9a-f]{64}$/.test(manifest.id ?? '') || !Array.isArray(manifest.files)) throw Object.assign(new Error('동봉된 작업 도구 목록이 올바르지 않습니다.'), { code: 'RUNTIME_BUNDLE_INVALID' });
  for (const f of manifest.files) {
    // `from` is the stored name inside the bundle (packages are stored as runtime_modules/, see tools/runtime-bundle.mjs).
    const p = f?.path, from = f?.from ?? p, unsafe = q => typeof q !== 'string' || path.isAbsolute(q) || q.includes('\\') || q.split('/').some(s => s === '..' || s === '');
    if (unsafe(p) || unsafe(from) || !RUNTIME_ROOTS.some(r => p === r || p.startsWith(r)) || (f.from !== undefined && !from.startsWith('runtime_modules/')) || !Number.isInteger(f.size))
      throw Object.assign(new Error('동봉된 작업 도구 목록이 올바르지 않습니다.'), { code: 'RUNTIME_BUNDLE_INVALID' });
  }
  const stampFile = path.join(target, '.runtime-stamp.json');
  let stamp = null; try { stamp = JSON.parse(await fs.readFile(stampFile, 'utf8')); } catch {}
  const present = async () => { for (const f of manifest.files) { try { if ((await fs.stat(path.join(target, f.path))).size !== f.size) return false; } catch { return false; } } return true; };
  if (stamp?.id === manifest.id && await present()) return { state: 'current', id: manifest.id, count: manifest.files.length };
  for (const f of manifest.files) {
    const dest = path.join(target, ...f.path.split('/')), partial = dest + '.partial';
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(path.join(bundle, ...(f.from ?? f.path).split('/')), partial);
    if ((await fs.stat(partial)).size !== f.size) { await fs.rm(partial, { force: true }); throw Object.assign(new Error('작업 도구를 풀지 못했습니다.'), { code: 'RUNTIME_BUNDLE_COPY_FAILED' }); }
    await fs.rename(partial, dest);
  }
  await fs.writeFile(stampFile, JSON.stringify({ schemaVersion: 1, id: manifest.id, count: manifest.files.length, provisionedAt: new Date().toISOString() }));
  return { state: 'provisioned', id: manifest.id, count: manifest.files.length };
}
module.exports = { findWorkspace, launcherDirectory, workspaceCandidates, provisionRuntime };
