const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { checkMappingNeed } = require('./auto-mapping.cjs');

// Unreal engine-version selection by trial reading (no game code runs; installation files are read only).
// Stage 1: package summaries readable under the candidate (worker 'mapping-need', all samples read).
// Stage 2: the same skeletal/static mesh sample decodes to self-consistent geometry (worker 'version-trial').
// A version is selected only when exactly one candidate passes every check. A wrong version usually decodes
// without an exception but loses geometry, so "no error" is never treated as a pass.
const TIMEOUT_PER_CANDIDATE_MS = 5 * 60 * 1000;
const MIN_MESHES = 3;

function genericCandidates(versions, family) {
  const parsed = versions.map(v => /^GAME_UE([45])_(\d+)$/.exec(v)).filter(Boolean).map(m => ({ version: m[0], major: Number(m[1]), minor: Number(m[2]) }));
  const wanted = family === 'UE4' ? [4] : family === 'UE5' ? [5] : [4, 5];
  return parsed.filter(c => wanted.includes(c.major)).sort((a, b) => a.major - b.major || a.minor - b.minor).map(c => c.version);
}

// The worker lists EGame names in value order: a game profile follows its base engine version
// (e.g. GAME_UE5_3, GAME_<Game>…, GAME_UE5_4). Placeholders and aliases are never candidates.
function profileVariants(versions, base) {
  const at = versions.indexOf(base); if (at < 0) return [];
  const out = [];
  for (const name of versions.slice(at + 1)) { if (/^GAME_UE\d_(\d+|LATEST)$/.test(name)) break; if (!/Placeholder/i.test(name)) out.push(name); }
  return out;
}
// Install project folder names (the segment before Content/Paks), normalized. Used only to find a profile candidate.
const normalizeName = text => String(text).toLowerCase().replace(/[^a-z0-9]/g, '');
function projectNames(archivePaths = []) {
  const names = new Set();
  for (const p of archivePaths) { const m = /(?:^|[\\/])([^\\/]+)[\\/]Content[\\/]Paks[\\/]/i.exec(p); if (m && !/^engine$/i.test(m[1])) names.add(normalizeName(m[1])); }
  return [...names].filter(Boolean);
}
// Exactly one profile of a summary-readable base whose name equals a project folder name. A name match only proposes
// the candidate; it is used only if it reads like any other candidate (summaries, and geometry when a mapping exists).
function matchedProfile(versions, bases, archivePaths) {
  const names = projectNames(archivePaths); if (!names.length) return null;
  const hits = bases.flatMap(base => profileVariants(versions, base).filter(v => names.includes(normalizeName(v.replace(/^GAME_/, '')))).map(profile => ({ profile, base })));
  return hits.length === 1 ? hits[0] : null;
}

const versionCache = new Map();
async function workerVersions(workspace, worker, execImpl = execFile) {
  const exe = path.join(workspace, worker.executable);
  if (!versionCache.has(exe)) versionCache.set(exe, new Promise(resolve => execImpl(exe, ['--capabilities'], { windowsHide: true }, (error, stdout) => {
    if (error) return resolve([]);
    try { resolve(JSON.parse(String(stdout).trim()).versions ?? []); } catch { resolve([]); }
  })));
  const list = await versionCache.get(exe); if (!list.length) versionCache.delete(exe); return list;
}

async function runTrialWorker({ workspace, worker, root, archivePaths, keyFile, mappingFile, candidates, sampleLimit, samplePackages = null, spawnImpl = spawn }) {
  const job = path.join(workspace, '.cache', 'version-trial', 'job-' + crypto.randomUUID());
  await fs.mkdir(job, { recursive: true });
  const requestFile = path.join(job, 'request.json');
  await fs.writeFile(requestFile, JSON.stringify({ operation: 'version-trial', root, output: job, version: null, keyFile: keyFile ?? null, mappingFile: mappingFile ?? null, archivePaths, candidates, sampleLimit, samplePackages }));
  let failureCode = null;
  try {
    const code = await new Promise((resolve, reject) => {
      const child = spawnImpl(path.join(workspace, worker.executable), [requestFile], { cwd: workspace, windowsHide: true, env: { ...process.env, TEMP: job, TMP: job }, stdio: ['ignore', 'pipe', 'ignore'] });
      // The worker reports a failure as a JSON line {status:'failed', code}; only the code is kept.
      let pending = '';
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', text => { pending += text; const lines = pending.split(/\r?\n/); pending = lines.pop(); for (const line of lines) { try { const event = JSON.parse(line); if (event?.status === 'failed') failureCode = event.code ?? 'CUE_WORKER_FAILED'; } catch {} } });
      const timer = setTimeout(() => { failureCode ??= 'TRIAL_TIMEOUT'; child.kill(); }, TIMEOUT_PER_CANDIDATE_MS * Math.max(1, candidates.length));
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', c => { clearTimeout(timer); resolve(c); });
    });
    if (code !== 0) return { failed: true, code: failureCode ?? 'CUE_WORKER_FAILED' };
    const result = JSON.parse(await fs.readFile(path.join(job, 'result.json'), 'utf8')).versionTrial;
    if (!Array.isArray(result?.candidates)) return { failed: true, code: 'TRIAL_RESULT_MISSING' };
    return result;
  } catch { return { failed: true, code: failureCode ?? 'CUE_WORKER_FAILED' }; }
  finally { await fs.rm(job, { recursive: true, force: true }); }
}

function geometryPass(entry) {
  if (entry?.state !== 'measured') return { pass: false, meshes: 0 };
  const sk = entry.skeletal ?? { sampled: 0, consistent: 0 }, st = entry.static ?? { sampled: 0, consistent: 0 };
  const meshes = sk.sampled + st.sampled;
  return { meshes, pass: meshes >= MIN_MESHES && sk.consistent === sk.sampled && st.consistent === st.sampled };
}

const short = version => version.replace(/^GAME_UE(\d)_(\d+)$/, '$1.$2');
function guessText(versions) { if (!versions.length) return null; return versions.length === 1 ? short(versions[0]) : short(versions[0]) + ' – ' + short(versions.at(-1)); }

// deps: { checkNeed, runTrial, prepareMapping(): {file}|null, versions }
async function evaluate({ candidates, context, deps, manualMapping }) {
  const evidence = { stage1: [], stage2: [], expanded: null };
  const passed1 = [];
  let mappingRequired = false;
  for (const version of candidates) {
    const need = await deps.checkNeed({ ...context, version });
    const ok = need.need !== 'unknown' && !need.failed;
    evidence.stage1.push({ version, need: need.need, sampled: need.sampled ?? 0, failed: need.failed ?? 0, passed: ok });
    if (ok) { passed1.push(version); if (need.need === 'required') mappingRequired = true; }
  }
  if (!passed1.length) return { state: 'undetermined', reason: 'no-readable-candidate', guess: [], evidence };
  // A parser profile found by the install's project folder name joins as a candidate only if it reads summaries too.
  let profile = null, base = passed1.length === 1 ? passed1[0] : null;
  const hit = deps.profileFor ? deps.profileFor(passed1) : null;
  if (hit) {
    const need = await deps.checkNeed({ ...context, version: hit.profile });
    const ok = need.need !== 'unknown' && !need.failed;
    evidence.stage1.push({ version: hit.profile, need: need.need, sampled: need.sampled ?? 0, failed: need.failed ?? 0, passed: ok, profileOf: hit.base, projectNameMatch: true });
    if (ok) { profile = hit.profile; if (passed1.length === 1) base = hit.base; if (need.need === 'required') mappingRequired = true; }
  }
  const stage2 = profile ? [...passed1, profile] : passed1;
  let mappingFile = null;
  if (mappingRequired) {
    mappingFile = manualMapping ?? (await deps.prepareMapping())?.file ?? null;
    // Without a mapping the geometry stage cannot run. A unique summary reader is still used for listing and the
    // mapping-need check, as a provisional choice that is never saved; the full trial runs once a mapping exists.
    if (!mappingFile) return base ? { state: 'provisional', version: profile ?? base, base, reason: 'mapping-unavailable', guess: stage2, evidence } : { state: 'undetermined', reason: 'mapping-unavailable', guess: passed1, evidence };
  }
  // A candidate whose worker died (e.g. memory limit) is neither a pass nor a fail: it stays in the guess, and an
  // undecided result is not cached so the next scan measures again.
  const unfinished = run => run ? run.candidates.filter(c => c.state === 'worker-failed').map(c => c.version) : [];
  const failure = (run, guess) => ({ state: 'undetermined', reason: run?.memoryFailures ? 'memory-limit' : 'trial-failed', guess: stage2.filter(v => guess.includes(v)), evidence, mappingFile, transient: true });
  const trial = await deps.runTrial({ candidates: stage2, mappingFile, sampleLimit: 8 });
  if (!trial || trial.workerFailures === stage2.length) return failure(trial, stage2);
  evidence.stage2 = trial.candidates.map(c => ({ version: c.version, state: c.state, code: c.code, skeletal: c.skeletal, static: c.static, ms: c.ms }));
  const measured = trial.candidates.map(c => ({ version: c.version, ...geometryPass(c) }));
  if (!trial.workerFailures && measured.every(m => m.meshes < MIN_MESHES)) return { state: 'undetermined', reason: 'too-few-meshes', guess: passed1, evidence, mappingFile };
  let winners = measured.filter(m => m.pass).map(m => m.version), lastRun = trial;
  // The name-matched profile and its own base both consistent: the profile carries the game's serialization rules.
  if (profile && winners.includes(profile) && winners.every(w => w === profile || profileVariants(deps.versions ?? [], w).includes(profile))) { winners = [profile]; evidence.profileChosen = { profile, reason: 'project-name-match-and-consistent-geometry' }; }
  if (winners.length > 1) {
    const wider = await deps.runTrial({ candidates: winners, mappingFile, sampleLimit: 24 });
    if (!wider || wider.workerFailures === winners.length) return failure(wider, winners);
    evidence.expanded = wider.candidates.map(c => ({ version: c.version, state: c.state, code: c.code, skeletal: c.skeletal, static: c.static, ms: c.ms }));
    winners = wider.candidates.filter(c => geometryPass(c).pass).map(c => c.version); lastRun = wider;
  }
  const crashed = [...unfinished(trial), ...unfinished(lastRun === trial ? null : lastRun)];
  // A unique consistent candidate stands even if a wrong candidate crashed: a crash is never evidence for a version.
  if (winners.length === 1) return { state: 'decided', version: winners[0], guess: winners, evidence, mappingFile };
  if (crashed.length) return failure({ memoryFailures: (trial.memoryFailures ?? 0) + (lastRun === trial ? 0 : lastRun.memoryFailures ?? 0) }, [...winners, ...crashed]);
  return { state: 'undetermined', reason: winners.length ? 'tied' : 'no-consistent-geometry', guess: winners, evidence, mappingFile };
}

function deps({ workspace, worker, root, archivePaths, keyFile, fingerprint, prepareMapping, spawnImpl }) {
  const context = { workspace, worker, root, archivePaths, keyFile, fingerprint, spawnImpl };
  return {
    context,
    checkNeed: args => checkMappingNeed(args),
    // One process per candidate: a wrong version can allocate several GB while misreading lengths, and must not take
    // the other candidates down with it. The first measured sample is reused so every candidate reads the same meshes.
    runTrial: async ({ candidates, mappingFile, sampleLimit }) => {
      const measured = []; let sample = null, workerFailures = 0, memoryFailures = 0;
      for (const version of candidates) {
        const result = await runTrialWorker({ workspace, worker, root, archivePaths, keyFile, mappingFile, candidates: [version], sampleLimit, samplePackages: sample, spawnImpl });
        if (result.failed) { workerFailures++; if (result.code === 'WORKER_MEMORY_PRESSURE') memoryFailures++; measured.push({ version, state: 'worker-failed', code: result.code }); continue; }
        if (!sample && result.sample?.length) sample = result.sample.map(s => s.path);
        measured.push(...result.candidates);
      }
      return { candidates: measured, workerFailures, memoryFailures };
    },
    prepareMapping
  };
}

async function cacheKey({ worker, fingerprint, keyFile, manualMapping, candidates, purpose }) {
  const hash = crypto.createHash('sha256').update(JSON.stringify({ worker: worker.version, fingerprint, candidates, purpose }));
  for (const file of [keyFile, manualMapping]) if (file) hash.update(await fs.readFile(file));
  return hash.digest('hex');
}
async function cached(workspace, key, compute) {
  const file = path.join(workspace, '.cache', 'version-trial', key + '.json');
  try { const value = JSON.parse(await fs.readFile(file, 'utf8')); if (value?.state) return { ...value, cached: true }; } catch {}
  const value = await compute();
  if (!value.transient) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file + '.tmp', JSON.stringify(value)); await fs.rename(file + '.tmp', file); }
  return value;
}

// Select a version for an install with no saved/explicit version.
async function selectUnrealVersion(options) {
  const { workspace, worker, family, manualMapping = null, versions } = options;
  const candidates = genericCandidates(versions ?? await workerVersions(workspace, worker), family);
  if (!candidates.length) return { state: 'undetermined', reason: 'no-candidates', guess: [] };
  const d = options.deps ?? deps(options);
  const allVersions = versions ?? await workerVersions(workspace, worker);
  d.versions ??= allVersions;
  d.profileFor ??= bases => matchedProfile(allVersions, bases, options.archivePaths);
  const key = await cacheKey({ ...options, manualMapping, candidates, purpose: 'select-v4:' + projectNames(options.archivePaths).join(',') });
  const result = await cached(workspace, key, () => evaluate({ candidates, context: d.context, deps: d, manualMapping }));
  return { ...result, guessText: guessText(result.guess ?? []), source: 'trial-read' };
}

// Check a version the user (or an explicit source) chose before it is used and saved.
// rejected: summaries unreadable, or meshes decoded with inconsistent geometry. Too few meshes is not a rejection.
async function checkChosenVersion(options) {
  const { workspace, version, manualMapping = null } = options;
  const d = options.deps ?? deps(options);
  const key = await cacheKey({ ...options, manualMapping, candidates: [version], purpose: 'check' });
  return cached(workspace, key, async () => {
    const result = await evaluate({ candidates: [version], context: d.context, deps: d, manualMapping });
    if (result.state === 'decided') return { state: 'accepted', version, evidence: result.evidence };
    if (result.transient) return { state: 'unverified', version, reason: result.reason, evidence: result.evidence, transient: true };
    if (['too-few-meshes', 'mapping-unavailable'].includes(result.reason)) return { state: 'unverified', version, reason: result.reason, evidence: result.evidence };
    // Nothing was read at all (e.g. encrypted containers before their key is known): no evidence against the version.
    // The scan then reports the real blocker (key required), and the version is checked again once packages open.
    if (result.reason === 'no-readable-candidate' && result.evidence.stage1.every(s => !s.sampled && !s.failed)) return { state: 'unverified', version, reason: 'nothing-sampled', evidence: result.evidence };
    return { state: 'rejected', version, reason: result.reason, evidence: result.evidence };
  });
}

module.exports = { selectUnrealVersion, checkChosenVersion, genericCandidates, geometryPass, guessText, evaluate, workerVersions, profileVariants, projectNames, matchedProfile };
