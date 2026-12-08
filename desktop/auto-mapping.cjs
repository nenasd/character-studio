// Automatic type-mapping preparation before an Unreal resource scan.
// Order: keep a user-chosen mapping → reuse a generated mapping for the same executable bytes → generate one statically
// (the executable is only read, never run). Every failure is fail-soft: the scan continues exactly as before, without a mapping.
// The executable is located by the generic Unreal shipping layout (<Project>/Binaries/Win64/<Project>-Win64-Shipping.exe),
// never by game name. Multiple candidates are reported instead of guessed.
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const SKIP_DIRS = new Set(['content', 'saved', 'intermediate', 'deriveddatacache', 'plugins', '.git', 'paks']);
const SHIPPING = /-Win64-Shipping\.exe$/i;

async function findShippingExecutables(root, { maxDepth = 5, maxDirs = 4000, exclude = [] } = {}) {
  const found = []; let visited = 0, truncated = false;
  const excluded = exclude.map(p => path.resolve(p).toLowerCase());
  const walk = async (dir, depth) => {
    if (excluded.includes(path.resolve(dir).toLowerCase())) return;
    if (visited >= maxDirs) { truncated = true; return; }
    visited++;
    let items; try { items = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    if (path.basename(dir).toLowerCase() === 'win64' && path.basename(path.dirname(dir)).toLowerCase() === 'binaries')
      for (const item of items) if (item.isFile() && SHIPPING.test(item.name)) found.push(path.join(dir, item.name));
    if (depth >= maxDepth) return;
    for (const item of items.filter(i => i.isDirectory()).sort((a, b) => a.name.localeCompare(b.name)))
      if (!SKIP_DIRS.has(item.name.toLowerCase())) await walk(path.join(dir, item.name), depth + 1);
  };
  await walk(path.resolve(root), 0);
  return { executables: found.sort(), truncated };
}

const fileSha256 = file => new Promise((resolve, reject) => {
  const hash = crypto.createHash('sha256');
  fsSync.createReadStream(file).on('error', reject).on('data', d => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
});

// A mapping counts as app-generated only when it is a static-*.usmap inside <workspace>/.cache/mappings.
function isGeneratedMapping(workspace, file) {
  if (typeof file !== 'string') return false;
  const dir = path.join(workspace, '.cache', 'mappings').toLowerCase() + path.sep;
  const full = path.resolve(file);
  return full.toLowerCase().startsWith(dir) && /^static-.+\.usmap$/i.test(path.basename(full));
}

async function generatorModule(workspace) {
  return import(pathToFileURL(path.join(workspace, 'tools', 'unreal-static-usmap.mjs')).href);
}

async function reusable(file, exeSha256, generatorId) {
  try {
    const report = JSON.parse(await fs.readFile(file.replace(/\.usmap$/i, '.report.json'), 'utf8'));
    if (report.exeSha256 !== exeSha256 || report.generator !== generatorId) return false;
    const stat = await fs.stat(file); return stat.isFile() && stat.size > 0;
  } catch { return false; }
}

/**
 * @param {{workspace:string, root:string, current?:string|null, generate:(exe:string)=>Promise<{file:string}>, module?:object}} input
 * @returns {Promise<{state:string, file?:string, exe?:string, message:string, code?:string}>}
 */
async function prepareMapping({ workspace, root, current, generate, module, exclude = [] }) {
  if (current && !isGeneratedMapping(workspace, current)) return { state: 'kept-manual', file: current, message: '사용자가 연결한 타입 매핑을 사용합니다.' };
  let exe;
  try {
    const { executables, truncated } = await findShippingExecutables(root, { exclude });
    if (executables.length > 1) return { state: 'ambiguous', message: `게임 실행 파일 후보가 ${executables.length}개라 자동 매핑을 만들지 않았습니다. "실행 파일에서 매핑 생성"으로 직접 고르세요.`, candidates: executables };
    if (!executables.length) return { state: current ? 'kept-generated' : 'not-found', file: current ?? undefined, message: current ? '실행 파일을 찾지 못해 이전에 생성한 타입 매핑을 그대로 사용합니다.' : `언리얼 배포 실행 파일(*-Win64-Shipping.exe)을 찾지 못해 타입 매핑 없이 조사합니다.${truncated ? ' (폴더 탐색 범위 초과)' : ''}` };
    exe = executables[0];
    const mod = module ?? await generatorModule(workspace);
    const exeSha256 = await fileSha256(exe);
    const expected = path.join(workspace, '.cache', 'mappings', mod.outputName(exe, exeSha256));
    if (await reusable(expected, exeSha256, mod.STATIC_USMAP_GENERATOR))
      return { state: 'reused', file: expected, exe, message: '같은 실행 파일로 만든 타입 매핑을 재사용합니다.' };
    const result = await generate(exe);
    if (!result?.file || path.resolve(result.file).toLowerCase() !== expected.toLowerCase()) throw Object.assign(new Error('생성된 매핑 경로가 예상과 다릅니다.'), { code: 'STATIC_MAPPING_PATH_MISMATCH' });
    return { state: 'generated', file: expected, exe, message: `실행 파일에서 타입 매핑을 새로 만들었습니다${result.warnings?.length ? ' (확인 필요: ' + result.warnings.join(', ') + ')' : ''}.` };
  } catch (error) {
    return { state: current ? 'kept-generated' : 'failed', file: current ?? undefined, exe, code: error.code ?? 'STATIC_MAPPING_FAILED', message: `타입 매핑 자동 생성 실패: ${error.message}${current ? ' — 이전 생성 매핑을 사용합니다.' : ' — 매핑 없이 조사합니다.'}` };
  }
}

// Step 0: does this install need a type mapping at all? Evidence comes from the worker reading package summaries
// (PKG_UnversionedProperties). Result is cached by worker version, source fingerprint, read profile and key-file bytes.
// need: 'required' | 'not-required' | 'unknown' (unreadable / no version) — 'unknown' never triggers generation.
async function checkMappingNeed({ workspace, worker, root, archivePaths, version, catalogVersion, keyFile, fingerprint, spawnImpl, timeoutMs = 5 * 60 * 1000 }) {
  const identity = crypto.createHash('sha256').update(JSON.stringify({ worker: worker.version, fingerprint, version: version ?? null, catalogVersion: catalogVersion ?? null }));
  if (keyFile) identity.update(await fs.readFile(keyFile));
  const key = identity.digest('hex'), dir = path.join(workspace, '.cache', 'mappings', 'need'), cacheFile = path.join(dir, key + '.json');
  try { const cached = JSON.parse(await fs.readFile(cacheFile, 'utf8')); if (cached?.need) return { ...cached, cached: true }; } catch {}
  const job = path.join(dir, 'job-' + key.slice(0, 16)); await fs.rm(job, { recursive: true, force: true }); await fs.mkdir(job, { recursive: true });
  const requestFile = path.join(job, 'request.json');
  await fs.writeFile(requestFile, JSON.stringify({ operation: 'mapping-need', root, output: job, version: version ?? null, catalogVersion: catalogVersion ?? undefined, keyFile: keyFile ?? null, mappingFile: null, archivePaths }));
  try {
    const exe = path.join(workspace, worker.executable);
    const code = await new Promise((resolve, reject) => {
      const child = (spawnImpl ?? require('node:child_process').spawn)(exe, [requestFile], { cwd: workspace, windowsHide: true, env: { ...process.env, TEMP: job, TMP: job }, stdio: ['ignore', 'ignore', 'ignore'] });
      const timer = setTimeout(() => child.kill(), timeoutMs);
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', c => { clearTimeout(timer); resolve(c); });
    });
    let result = null; try { result = JSON.parse(await fs.readFile(path.join(job, 'result.json'), 'utf8')).mappingNeed; } catch {}
    if (code !== 0 || !result || !['required', 'not-required', 'unknown'].includes(result.need)) return { need: 'unknown', reason: 'worker-failed' };
    const record = { need: result.need, profile: result.profile, sampled: result.sampled, unversioned: result.unversioned, versioned: result.versioned, failed: result.failed, firstFailure: result.failures?.[0]?.errorType ?? null, worker: worker.version };
    // Only definite answers are cached; 'unknown' is re-checked next time (e.g. after a version or key is chosen).
    if (record.need !== 'unknown') { await fs.writeFile(cacheFile + '.tmp', JSON.stringify(record)); await fs.rename(cacheFile + '.tmp', cacheFile); }
    return record;
  } catch (error) { return { need: 'unknown', reason: error.code ?? 'worker-failed' }; }
  finally { await fs.rm(job, { recursive: true, force: true }); }
}

module.exports = { findShippingExecutables, isGeneratedMapping, prepareMapping, checkMappingNeed };
