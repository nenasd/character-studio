const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { selectUnrealVersion, checkChosenVersion, genericCandidates, geometryPass, guessText } = require('../desktop/version-trial.cjs');

const VERSIONS = ['GAME_UE4_0', 'GAME_UE4_25', 'GAME_UE4_27', 'GAME_UE5_3', 'GAME_UE5_4', 'GAME_UE5_5', 'GAME_UE5_LATEST', 'GAME_MongilStarDive'];
const measured = (version, sk, sm, sampled = 4) => ({ version, state: 'measured', skeletal: { sampled, consistent: sk }, static: { sampled, consistent: sm } });

// Fake worker results: summaries readable for `readable`, geometry consistent per `geometry` table.
function fakeDeps({ readable, need = 'required', geometry, mapping = 'generated.usmap', calls = [] }) {
  return {
    context: {},
    checkNeed: async ({ version }) => (calls.push(['need', version]), readable.includes(version) ? { need, sampled: 64, failed: 0 } : { need: 'unknown', sampled: 64, failed: 64 }),
    prepareMapping: async () => (calls.push(['mapping']), mapping ? { file: mapping } : null),
    runTrial: async ({ candidates, mappingFile, sampleLimit }) => (calls.push(['trial', candidates.join(','), mappingFile, sampleLimit]), { candidates: candidates.map(v => geometry(v, sampleLimit)) })
  };
}
async function workspace() { return fs.mkdtemp(path.join(os.tmpdir(), 'version-trial-')); }
const worker = { version: 'test-worker', executable: 'none.exe' };

test('candidates are generic engine versions only, filtered by container family', () => {
  assert.deepEqual(genericCandidates(VERSIONS, 'UE5'), ['GAME_UE5_3', 'GAME_UE5_4', 'GAME_UE5_5']);
  assert.deepEqual(genericCandidates(VERSIONS, 'UE4'), ['GAME_UE4_0', 'GAME_UE4_25', 'GAME_UE4_27']);
  assert.equal(genericCandidates(VERSIONS, null).length, 6, 'unknown family tries both, never game profiles or LATEST aliases');
});

test('geometry pass needs enough meshes and every sampled mesh consistent', () => {
  assert.equal(geometryPass(measured('v', 4, 4)).pass, true);
  assert.equal(geometryPass(measured('v', 4, 3)).pass, false, 'one empty static mesh fails the candidate');
  assert.equal(geometryPass(measured('v', 1, 1, 1)).pass, false, 'too few meshes is not a pass');
  assert.equal(geometryPass({ version: 'v', state: 'unreadable' }).pass, false);
  assert.equal(guessText(['GAME_UE5_3', 'GAME_UE5_4', 'GAME_UE5_5']), '5.3 – 5.5');
});

test('Mongil-like install: three readable summaries, mapping prepared, only the true version keeps static geometry', async () => {
  const dir = await workspace(), calls = [];
  try {
    const deps = fakeDeps({ calls, readable: ['GAME_UE5_3', 'GAME_UE5_4', 'GAME_UE5_5'], geometry: v => measured(v, 4, v === 'GAME_UE5_5' ? 4 : 0) });
    const result = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'f1', family: 'UE5', versions: VERSIONS, deps });
    assert.equal(result.state, 'decided'); assert.equal(result.version, 'GAME_UE5_5'); assert.equal(result.source, 'trial-read');
    assert.deepEqual(calls.find(c => c[0] === 'trial'), ['trial', 'GAME_UE5_3,GAME_UE5_4,GAME_UE5_5', 'generated.usmap', 8]);
    const again = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'f1', family: 'UE5', versions: VERSIONS, deps: fakeDeps({ readable: [], geometry: () => null }) });
    assert.equal(again.cached, true); assert.equal(again.version, 'GAME_UE5_5', 'same source fingerprint reuses the decision');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('a manual mapping is used as is and never regenerated', async () => {
  const dir = await workspace(), calls = [];
  try {
    const manual = path.join(dir, 'user.usmap'); await fs.writeFile(manual, 'mapping');
    const deps = fakeDeps({ calls, readable: ['GAME_UE5_5'], geometry: v => measured(v, 4, 4) });
    const result = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'f', family: 'UE5', versions: VERSIONS, manualMapping: manual, deps });
    assert.equal(result.version, 'GAME_UE5_5'); assert.ok(!calls.some(c => c[0] === 'mapping'));
    assert.equal(calls.find(c => c[0] === 'trial')[2], manual);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('a tie is re-measured with a wider sample and stays undetermined when it does not split', async () => {
  const dir = await workspace(), calls = [];
  try {
    const deps = fakeDeps({ calls, need: 'not-required', readable: ['GAME_UE4_25', 'GAME_UE4_27'], geometry: v => measured(v, 4, 4) });
    const result = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'f', family: 'UE4', versions: VERSIONS, deps });
    assert.equal(result.state, 'undetermined'); assert.equal(result.reason, 'tied'); assert.equal(result.guessText, '4.25 – 4.27');
    assert.deepEqual(calls.filter(c => c[0] === 'trial').map(c => c[3]), [8, 24]); assert.ok(!calls.some(c => c[0] === 'mapping'), 'versioned packages need no mapping');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('the wider sample can split a tie', async () => {
  const dir = await workspace();
  try {
    const deps = fakeDeps({ need: 'not-required', readable: ['GAME_UE4_25', 'GAME_UE4_27'], geometry: (v, n) => measured(v, 4, n > 8 && v === 'GAME_UE4_27' ? 3 : 4) });
    const result = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'f', family: 'UE4', versions: VERSIONS, deps });
    assert.equal(result.state, 'decided'); assert.equal(result.version, 'GAME_UE4_25');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('no readable candidate, too few meshes and missing mapping never decide (a unique reader without mapping is only provisional)', async () => {
  const dir = await workspace();
  try {
    const none = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'a', family: 'UE5', versions: VERSIONS, deps: fakeDeps({ readable: [], geometry: () => null }) });
    assert.equal(none.state, 'undetermined'); assert.equal(none.reason, 'no-readable-candidate'); assert.equal(none.guessText, null);
    const few = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'b', family: 'UE5', versions: VERSIONS, deps: fakeDeps({ readable: ['GAME_UE5_5'], geometry: v => measured(v, 1, 1, 1) }) });
    assert.equal(few.reason, 'too-few-meshes'); assert.equal(few.guessText, '5.5');
    const nomap = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'c', family: 'UE5', versions: VERSIONS, deps: fakeDeps({ readable: ['GAME_UE5_5'], mapping: null, geometry: v => measured(v, 4, 4) }) });
    assert.equal(nomap.reason, 'mapping-unavailable'); assert.equal(nomap.state, 'provisional'); assert.equal(nomap.version, 'GAME_UE5_5');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('a worker failure is not cached', async () => {
  const dir = await workspace();
  try {
    const failing = { ...fakeDeps({ readable: ['GAME_UE5_5'], geometry: () => null }), runTrial: async () => null };
    const first = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'f', family: 'UE5', versions: VERSIONS, deps: failing });
    assert.equal(first.reason, 'trial-failed');
    const second = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'f', family: 'UE5', versions: VERSIONS, deps: fakeDeps({ readable: ['GAME_UE5_5'], geometry: v => measured(v, 4, 4) }) });
    assert.equal(second.state, 'decided'); assert.ok(!second.cached);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('a chosen version is rejected only on evidence against it', async () => {
  const dir = await workspace();
  try {
    const run = (fingerprint, deps) => checkChosenVersion({ workspace: dir, worker, fingerprint, version: 'GAME_UE5_4', deps });
    assert.equal((await run('r1', fakeDeps({ readable: [], geometry: () => null }))).state, 'rejected', 'unreadable summaries');
    assert.equal((await run('r2', fakeDeps({ readable: ['GAME_UE5_4'], geometry: v => measured(v, 4, 0) }))).state, 'rejected', 'empty static geometry');
    assert.equal((await run('a1', fakeDeps({ readable: ['GAME_UE5_4'], geometry: v => measured(v, 4, 4) }))).state, 'accepted');
    assert.equal((await run('u1', fakeDeps({ readable: ['GAME_UE5_4'], geometry: v => measured(v, 1, 1, 1) }))).state, 'unverified', 'too few meshes is not a rejection');
    const locked = { ...fakeDeps({ readable: [], geometry: () => null }), checkNeed: async () => ({ need: 'unknown', sampled: 0, failed: 0 }) };
    const none = await run('n1', locked);
    assert.equal(none.state, 'unverified', 'nothing sampled (locked containers) is not a rejection'); assert.equal(none.reason, 'nothing-sampled');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('a candidate whose worker crashed keeps an undecided result out of the cache', async () => {
  const dir = await workspace();
  try {
    const crashed = { ...fakeDeps({ readable: ['GAME_UE4_25', 'GAME_UE4_26'], need: 'not-required', geometry: () => null }), runTrial: async () => ({ candidates: [{ version: 'GAME_UE4_25', state: 'worker-failed' }, measured('GAME_UE4_26', 0, 0)], workerFailures: 1 }) };
    const first = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'f', family: 'UE4', versions: VERSIONS, deps: crashed });
    assert.equal(first.state, 'undetermined'); assert.equal(first.reason, 'trial-failed');
    const second = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'f', family: 'UE4', versions: VERSIONS, deps: fakeDeps({ readable: ['GAME_UE4_25'], need: 'not-required', geometry: v => measured(v, 4, 4) }) });
    assert.equal(second.version, 'GAME_UE4_25'); assert.ok(!second.cached);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('a memory-limit crash with no unique winner is reported as memory-limit, keeps the crashed candidate in the guess and is not cached', async () => {
  const dir = await workspace();
  try {
    const oom = { ...fakeDeps({ readable: ['GAME_UE4_24', 'GAME_UE4_25', 'GAME_UE4_26'], need: 'not-required', geometry: () => null }), runTrial: async () => ({ candidates: [measured('GAME_UE4_24', 0, 0), { version: 'GAME_UE4_25', state: 'worker-failed', code: 'WORKER_MEMORY_PRESSURE' }, measured('GAME_UE4_26', 0, 0)], workerFailures: 1, memoryFailures: 1 }) };
    const result = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'm', family: 'UE4', versions: ['GAME_UE4_24', 'GAME_UE4_25', 'GAME_UE4_26'], deps: oom });
    assert.equal(result.state, 'undetermined'); assert.equal(result.reason, 'memory-limit'); assert.equal(result.guessText, '4.25');
    const wrongCrashed = { ...oom, runTrial: async () => ({ candidates: [measured('GAME_UE4_24', 4, 4), { version: 'GAME_UE4_25', state: 'worker-failed', code: 'WORKER_MEMORY_PRESSURE' }, measured('GAME_UE4_26', 0, 0)], workerFailures: 1, memoryFailures: 1 }) };
    const decided = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'n', family: 'UE4', versions: ['GAME_UE4_24', 'GAME_UE4_25', 'GAME_UE4_26'], deps: wrongCrashed });
    assert.equal(decided.state, 'decided', 'a crash is never evidence; a unique consistent candidate stands'); assert.equal(decided.version, 'GAME_UE4_24');
    const again = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'm', family: 'UE4', versions: ['GAME_UE4_24', 'GAME_UE4_25', 'GAME_UE4_26'], deps: fakeDeps({ readable: ['GAME_UE4_25'], need: 'not-required', geometry: v => measured(v, 4, 4) }) });
    assert.equal(again.version, 'GAME_UE4_25'); assert.ok(!again.cached, 'memory-limit result was not cached');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

const { profileVariants, projectNames, matchedProfile } = require('../desktop/version-trial.cjs');
// Worker order: a game profile follows its base version (EGame value order).
const ORDERED = ['GAME_UE5_2', 'GAME_PaxDei', 'GAME_UE5_3', 'GAME_MarvelRivals', 'GAME_Placeholder7', 'GAME_Aion2', 'GAME_UE5_4', 'GAME_InfinityNikki', 'GAME_UE5_LATEST'];
test('profile variants follow their base; project names come from <Project>/Content/Paks; one exact match among readable bases only', () => {
  assert.deepEqual(profileVariants(ORDERED, 'GAME_UE5_3'), ['GAME_MarvelRivals', 'GAME_Aion2']);
  assert.deepEqual(profileVariants(ORDERED, 'GAME_UE5_4'), ['GAME_InfinityNikki']);
  assert.deepEqual(projectNames(['Aion2/Content/Paks/a.pak', 'Engine/Content/Paks/b.pak', 'Aion2\\Content\\Paks\\x.utoc']), ['aion2']);
  assert.deepEqual(matchedProfile(ORDERED, ['GAME_UE5_3'], ['Aion2/Content/Paks/a.pak']), { profile: 'GAME_Aion2', base: 'GAME_UE5_3' });
  assert.equal(matchedProfile(ORDERED, ['GAME_UE5_4'], ['Aion2/Content/Paks/a.pak']), null, 'a profile of a base that cannot read summaries is never proposed');
  assert.equal(matchedProfile(ORDERED, ['GAME_UE5_3'], ['BigCat/Content/Paks/a.pak']), null, 'no name match, no profile');
});

test('name-matched profile: provisional without mapping only if it reads summaries; otherwise the engine version', async () => {
  const dir = await workspace(), calls = [];
  try {
    const r = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'aion', family: 'UE5', versions: ORDERED, archivePaths: ['Aion2/Content/Paks/a.pak'], deps: fakeDeps({ calls, readable: ['GAME_UE5_3', 'GAME_Aion2'], mapping: null, geometry: v => measured(v, 4, 4) }) });
    assert.equal(r.state, 'provisional'); assert.equal(r.version, 'GAME_Aion2'); assert.equal(r.base, 'GAME_UE5_3');
    assert.ok(r.evidence.stage1.some(e => e.version === 'GAME_Aion2' && e.projectNameMatch && e.passed));
    assert.ok(!calls.some(c => c[0] === 'trial'), 'no geometry trial without a mapping');
    const r2 = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'aion-2', family: 'UE5', versions: ORDERED, archivePaths: ['Aion2/Content/Paks/a.pak'], deps: fakeDeps({ readable: ['GAME_UE5_3'], mapping: null, geometry: v => measured(v, 4, 4) }) });
    assert.equal(r2.version, 'GAME_UE5_3', 'a profile that cannot read summaries falls back to the engine version');
    const r3 = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'other', family: 'UE5', versions: ORDERED, archivePaths: ['BigCat/Content/Paks/a.pak'], deps: fakeDeps({ readable: ['GAME_UE5_3', 'GAME_Aion2'], mapping: null, geometry: v => measured(v, 4, 4) }) });
    assert.equal(r3.version, 'GAME_UE5_3', 'no name match: engine version only');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('with a mapping the base and the name-matched profile are both measured; the profile needs consistent geometry', async () => {
  const dir = await workspace(), calls = [];
  try {
    const both = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'm1', family: 'UE5', versions: ORDERED, archivePaths: ['Aion2/Content/Paks/a.pak'], deps: fakeDeps({ calls, readable: ['GAME_UE5_3', 'GAME_Aion2'], geometry: v => measured(v, 4, 4) }) });
    assert.equal(both.state, 'decided'); assert.equal(both.version, 'GAME_Aion2');
    assert.ok(calls.some(c => c[0] === 'trial' && c[1] === 'GAME_UE5_3,GAME_Aion2'));
    const onlyBase = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'm2', family: 'UE5', versions: ORDERED, archivePaths: ['Aion2/Content/Paks/a.pak'], deps: fakeDeps({ readable: ['GAME_UE5_3', 'GAME_Aion2'], geometry: v => measured(v, 4, v === 'GAME_Aion2' ? 0 : 4) }) });
    assert.equal(onlyBase.version, 'GAME_UE5_3', 'a name match never overrides inconsistent geometry');
    const onlyProfile = await selectUnrealVersion({ workspace: dir, worker, fingerprint: 'm3', family: 'UE5', versions: ORDERED, archivePaths: ['Aion2/Content/Paks/a.pak'], deps: fakeDeps({ readable: ['GAME_UE5_3', 'GAME_Aion2'], geometry: v => measured(v, 4, v === 'GAME_UE5_3' ? 0 : 4) }) });
    assert.equal(onlyProfile.version, 'GAME_Aion2');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
