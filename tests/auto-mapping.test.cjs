const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { findShippingExecutables, isGeneratedMapping, prepareMapping } = require('../desktop/auto-mapping.cjs');

const generatorMod = {
  STATIC_USMAP_GENERATOR: 'gen-test',
  outputName: (exe, sha) => `static-${path.basename(exe, '.exe')}-${sha.slice(0, 12)}.usmap`,
};
async function setup() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'auto-mapping-'));
  const workspace = path.join(temp, 'ws'), parent = path.join(temp, 'Publisher'), root = path.join(parent, 'GAME');
  await fs.mkdir(path.join(workspace, '.cache', 'mappings'), { recursive: true });
  const bin = path.join(root, 'Proj', 'Binaries', 'Win64');
  await fs.mkdir(bin, { recursive: true });
  const exe = path.join(bin, 'Proj-Win64-Shipping.exe'); await fs.writeFile(exe, 'MZ-one');
  // Decoys: other executables and a shipping-named file outside Binaries/Win64 or under skipped data folders.
  await fs.writeFile(path.join(bin, 'CrashReportClient.exe'), 'MZ');
  await fs.mkdir(path.join(root, 'Proj', 'Content', 'Binaries', 'Win64'), { recursive: true });
  await fs.writeFile(path.join(root, 'Proj', 'Content', 'Binaries', 'Win64', 'X-Win64-Shipping.exe'), 'MZ');
  await fs.writeFile(path.join(root, 'Proj', 'Other-Win64-Shipping.exe'), 'MZ');
  return { temp, workspace, parent, root, exe };
}
const sha = async file => crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
function fakeGenerator(workspace, calls, { fail } = {}) {
  return async exe => {
    calls.push(exe);
    if (fail) throw Object.assign(new Error('지원하지 않는 배치'), { code: 'STATIC_MAPPING_UNSUPPORTED' });
    const digest = await sha(exe), file = path.join(workspace, '.cache', 'mappings', generatorMod.outputName(exe, digest));
    await fs.writeFile(file, 'usmap'); await fs.writeFile(file.replace(/\.usmap$/, '.report.json'), JSON.stringify({ generator: generatorMod.STATIC_USMAP_GENERATOR, exeSha256: digest }));
    return { status: 'completed', file, warnings: [] };
  };
}

test('finds only the generic shipping layout, from the game root or its parent', async () => {
  const { root, parent, exe } = await setup();
  assert.deepEqual((await findShippingExecutables(root)).executables, [exe]);
  assert.deepEqual((await findShippingExecutables(parent)).executables, [exe]);
});

test('generates once, then reuses the mapping for identical executable bytes', async () => {
  const { workspace, root, exe } = await setup(); const calls = [];
  const first = await prepareMapping({ workspace, root, current: null, generate: fakeGenerator(workspace, calls), module: generatorMod });
  assert.equal(first.state, 'generated'); assert.equal(first.exe, exe); assert.ok(isGeneratedMapping(workspace, first.file));
  const second = await prepareMapping({ workspace, root, current: first.file, generate: fakeGenerator(workspace, calls), module: generatorMod });
  assert.equal(second.state, 'reused'); assert.equal(second.file, first.file); assert.equal(calls.length, 1);
});

test('a changed executable regenerates; a report from another generator is not reused', async () => {
  const { workspace, root, exe } = await setup(); const calls = [];
  const first = await prepareMapping({ workspace, root, current: null, generate: fakeGenerator(workspace, calls), module: generatorMod });
  await fs.writeFile(exe, 'MZ-two');
  const second = await prepareMapping({ workspace, root, current: first.file, generate: fakeGenerator(workspace, calls), module: generatorMod });
  assert.equal(second.state, 'generated'); assert.notEqual(second.file, first.file); assert.equal(calls.length, 2);
  await fs.writeFile(second.file.replace(/\.usmap$/, '.report.json'), JSON.stringify({ generator: 'older', exeSha256: await sha(exe) }));
  assert.equal((await prepareMapping({ workspace, root, current: second.file, generate: fakeGenerator(workspace, calls), module: generatorMod })).state, 'generated');
});

test('a user-chosen mapping is never replaced', async () => {
  const { workspace, root, temp } = await setup(); const calls = [], manual = path.join(temp, 'chosen.usmap');
  for (const current of [manual, path.join(workspace, '.cache', 'mappings', 'baseline-static.usmap')]) {
    const r = await prepareMapping({ workspace, root, current, generate: fakeGenerator(workspace, calls), module: generatorMod });
    assert.equal(r.state, 'kept-manual'); assert.equal(r.file, current);
  }
  assert.equal(calls.length, 0);
});

test('failures and ambiguity are fail-soft and never guess', async () => {
  const { workspace, root, temp } = await setup(); const calls = [];
  const failed = await prepareMapping({ workspace, root, current: null, generate: fakeGenerator(workspace, calls, { fail: true }), module: generatorMod });
  assert.equal(failed.state, 'failed'); assert.equal(failed.file, undefined); assert.equal(failed.code, 'STATIC_MAPPING_UNSUPPORTED');
  const empty = path.join(temp, 'empty'); await fs.mkdir(empty);
  assert.equal((await prepareMapping({ workspace, root: empty, current: null, generate: fakeGenerator(workspace, calls), module: generatorMod })).state, 'not-found');
  const second = path.join(root, 'Tool', 'Binaries', 'Win64'); await fs.mkdir(second, { recursive: true }); await fs.writeFile(path.join(second, 'Tool-Win64-Shipping.exe'), 'MZ');
  const ambiguous = await prepareMapping({ workspace, root, current: null, generate: fakeGenerator(workspace, calls), module: generatorMod });
  assert.equal(ambiguous.state, 'ambiguous'); assert.equal(ambiguous.file, undefined); assert.equal(calls.length, 1);
});

test('a mapping whose generator returns an unexpected path is rejected', async () => {
  const { workspace, root, temp } = await setup();
  const r = await prepareMapping({ workspace, root, current: null, generate: async () => ({ file: path.join(temp, 'elsewhere.usmap') }), module: generatorMod });
  assert.equal(r.state, 'failed'); assert.equal(r.code, 'STATIC_MAPPING_PATH_MISMATCH');
});

const { EventEmitter } = require('node:events');
const { checkMappingNeed } = require('../desktop/auto-mapping.cjs');
function fakeWorker(answer, calls) {
  return (exe, [requestFile]) => {
    const child = new EventEmitter(); child.kill = () => {};
    setImmediate(async () => {
      const request = JSON.parse(await fs.readFile(requestFile, 'utf8')); calls.push(request);
      if (answer === 'crash') return child.emit('close', 1);
      await fs.writeFile(path.join(request.output, 'result.json'), JSON.stringify({ mappingNeed: { need: answer, sampled: 64, unversioned: answer === 'required' ? 64 : 0, versioned: answer === 'not-required' ? 64 : 0, failed: answer === 'unknown' ? 64 : 0, failures: [] } }));
      child.emit('close', 0);
    });
    return child;
  };
}
const needInput = (workspace, extra = {}) => ({ workspace, worker: { version: 'w1', executable: 'worker.exe' }, root: 'R:/game', archivePaths: ['a.utoc'], version: 'GAME_X', fingerprint: 'fp1', ...extra });

test('mapping need: definite answers are cached per worker/source/profile, unknown is re-checked', async () => {
  const { workspace } = await setup(); const calls = [];
  const first = await checkMappingNeed({ ...needInput(workspace), spawnImpl: fakeWorker('required', calls) });
  assert.equal(first.need, 'required'); assert.equal(calls[0].operation, 'mapping-need'); assert.equal(calls[0].mappingFile, null);
  const again = await checkMappingNeed({ ...needInput(workspace), spawnImpl: fakeWorker('not-required', calls) });
  assert.equal(again.need, 'required'); assert.equal(again.cached, true); assert.equal(calls.length, 1);
  const otherVersion = await checkMappingNeed({ ...needInput(workspace, { version: 'GAME_Y' }), spawnImpl: fakeWorker('not-required', calls) });
  assert.equal(otherVersion.need, 'not-required'); assert.equal(calls.length, 2);
  const otherWorker = await checkMappingNeed({ ...needInput(workspace, { worker: { version: 'w2', executable: 'worker.exe' } }), spawnImpl: fakeWorker('not-required', calls) });
  assert.equal(otherWorker.cached, undefined); assert.equal(calls.length, 3);
  for (let i = 0; i < 2; i++) assert.equal((await checkMappingNeed({ ...needInput(workspace, { fingerprint: 'fp2' }), spawnImpl: fakeWorker('unknown', calls) })).need, 'unknown');
  assert.equal(calls.length, 5);
});

test('mapping need: a failed worker or a changed key file is never treated as a definite answer', async () => {
  const { workspace, temp } = await setup(); const calls = [];
  assert.equal((await checkMappingNeed({ ...needInput(workspace), spawnImpl: fakeWorker('crash', calls) })).need, 'unknown');
  const keyFile = path.join(temp, 'keys.json'); await fs.writeFile(keyFile, '[1]');
  await checkMappingNeed({ ...needInput(workspace, { keyFile }), spawnImpl: fakeWorker('required', calls) });
  await fs.writeFile(keyFile, '[2]');
  await checkMappingNeed({ ...needInput(workspace, { keyFile }), spawnImpl: fakeWorker('required', calls) });
  assert.equal(calls.length, 3);
});
