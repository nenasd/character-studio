const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { indexConfig } = require('../desktop/index-config.cjs');
const { GameImports } = require('../desktop/game-imports.cjs');
const { probeGame } = require('../desktop/game-probe.cjs');
const { backendFor } = require('../desktop/extractor-backends.cjs');
const { buildBundle, sanitizeRequest, redactSecrets } = require('../desktop/diagnostic-bundle.cjs');

const prunedJob = async dir => { for (let i = 0; i < 100; i++) { try { await fs.access(path.join(dir, 'pruned.json')); return; } catch {} await new Promise(r => setTimeout(r, 20)); } throw new Error('failed-job pruning did not finish'); };
const KEY = '0x' + 'ab'.repeat(32);

test('bundle reduces credentials to presence, caps long lists and redacts AES keys', () => {
  const request = { keyFile: 'C:/private/keys.json', mappingFile: '', customSecret: 'x', operation: 'index', animationPackages: Array.from({ length: 30 }, (_, i) => 'p' + i) };
  const clean = sanitizeRequest(request, ['customSecret']);
  assert.deepEqual([clean.keyFile, clean.mappingFile, clean.customSecret], ['present', 'absent', 'present']);
  assert.deepEqual(clean.animationPackages, { count: 30, head: ['p0', 'p1', 'p2', 'p3', 'p4'] });
  assert.equal(redactSecrets(`key ${KEY} fp ${'cd'.repeat(32)}`), `key 0x<redacted> fp ${'cd'.repeat(32)}`);
  const bundle = buildBundle({ phase: 'worker', operation: 'index', request, error: Object.assign(new Error('bad ' + KEY), { code: 'X' }), log: `a\nkey=${KEY}\n` });
  const text = JSON.stringify(bundle);
  assert.ok(!text.includes(KEY.slice(2)) && !text.includes('C:/private'));
  assert.equal(bundle.failure.code, 'X');
  assert.deepEqual(bundle.logTail, ['a', 'key=0x<redacted>']);
});

// Same shape as the job fixture in game-imports.test.cjs, with a chosen worker body.
async function fixture(prefix, workerBody, run) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    for (const folder of ['tools', 'desktop', 'src/core']) { await fs.mkdir(path.join(temp, folder), { recursive: true }); for (const entry of await fs.readdir(path.resolve(folder), { withFileTypes: true })) if (entry.isFile() && /\.(mjs|cjs|js|py)$/.test(entry.name)) await fs.copyFile(path.resolve(folder, entry.name), path.join(temp, folder, entry.name)); }
    const backend = backendFor('unity'); await fs.mkdir(path.dirname(path.join(temp, backend.executable)), { recursive: true }); await fs.writeFile(path.join(temp, backend.executable), 'fixture-worker-signature');
    const original = path.join(temp, 'original'); await fs.mkdir(original); await fs.writeFile(path.join(original, 'source.bundle'), 'UnityFS\0' + 'content'.repeat(20));
    await fs.writeFile(path.join(temp, 'tools/extract-game.mjs'), workerBody);
    await fs.writeFile(path.join(temp, 'secret-keys.private.json'), JSON.stringify({ key: KEY }));
    const imports = new GameImports(temp, process.execPath), probe = await probeGame(original), sourceIndexFile = path.join(temp, 'source-catalog.json'); await fs.writeFile(sourceIndexFile, '{}');
    const entry = { id: 'original-id', type: 'Animator', name: 'Model', cab: 'CAB-source', sourceInput: path.join(original, 'source.bundle') };
    const credentials = { keyFile: path.join(temp, 'secret-keys.private.json') };
    const config = (await indexConfig({ backend: 'assetstudiomod', version: null }, credentials)).id;
    imports.roots.set('root', { probe, credentials, settings: { engine: 'unity', version: null }, indexConfig: config, index: { entries: [entry], sourceIndexFile }, inspections: new Map(), partPlans: new Map() });
    const finish = async () => { const job = await imports.start('root', 'postprocessing', { engine: 'unity', entryId: entry.id }); let status; for (let i = 0; i < 200; i++) { status = imports.status(job.id); if (!imports.active && ['ready', 'failed'].includes(status.state)) break; await new Promise(r => setTimeout(r, 20)); } return status; };
    await run({ temp, imports, finish });
  } finally { assert.ok(path.basename(temp).startsWith(prefix)); await fs.rm(temp, { recursive: true, force: true }); }
}

test('extractor failure lines carry the pipeline phase the real extractor was in', async () => {
  const { spawnSync } = require('node:child_process');
  // Inside the project so the copied extractor resolves the project's node_modules.
  const base = path.resolve('.cache/import-validation'); await fs.mkdir(base, { recursive: true });
  const temp = await fs.mkdtemp(path.join(base, 'studio-diag-phase-'));
  try {
    for (const folder of ['tools', 'desktop', 'src/core']) { await fs.mkdir(path.join(temp, folder), { recursive: true }); for (const entry of await fs.readdir(path.resolve(folder), { withFileTypes: true })) if (entry.isFile() && /\.(mjs|cjs|js|py)$/.test(entry.name)) await fs.copyFile(path.resolve(folder, entry.name), path.join(temp, folder, entry.name)); }
    const { backends } = require('../desktop/extractor-backends.cjs'), { readerBinding } = require('../desktop/import-contract.cjs');
    const job = path.join(temp, 'job'); await fs.mkdir(job);
    const request = { operation: 'index', backend: 'assetstudiomod', readerBinding: readerBinding({ ...backends.assetstudiomod, id: 'assetstudiomod' }), root: temp };
    await fs.writeFile(path.join(job, 'request.json'), JSON.stringify(request));
    // The worker executable is absent in this copy, so the identity check (setup) fails.
    const run = spawnSync(process.execPath, [path.join(temp, 'tools/extract-game.mjs'), '--request', path.join(job, 'request.json')], { encoding: 'utf8', timeout: 60000 });
    const failed = run.stdout.split(/\r?\n/).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(e => e?.status === 'failed').at(-1);
    assert.ok(failed, run.stdout + run.stderr);
    assert.equal(failed.phase, 'setup');
    assert.ok('workerStage' in failed);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('worker failure leaves a bundle at the job root that survives failed-job pruning', () => fixture('studio-diag-worker-',
  `import fs from 'node:fs/promises';import path from 'node:path';const dir=path.dirname(process.argv[3]);await fs.mkdir(path.join(dir,'export'),{recursive:true});await fs.writeFile(path.join(dir,'export/big.bin'),'x'.repeat(4096));console.log(JSON.stringify({stage:'decode',note:'${KEY}'}));console.log(JSON.stringify({status:'failed',code:'UNITY_HEADER_UNKNOWN',message:'unknown header',phase:'read',workerStage:'load-unity-source'}));process.exitCode=1;`,
  async ({ temp, finish }) => {
    const status = await finish();
    assert.equal(status.state, 'failed');
    assert.equal(status.problem.code, 'UNITY_HEADER_UNKNOWN', status.log);
    assert.deepEqual([status.problem.phase, status.problem.workerStage], ['read', 'load-unity-source']);
    assert.ok(status.diagnosticBundle);
    const text = await fs.readFile(status.diagnosticBundle, 'utf8'), bundle = JSON.parse(text);
    assert.equal(bundle.failure.phase, 'worker');
    assert.equal(bundle.failure.code, 'UNITY_HEADER_UNKNOWN');
    assert.deepEqual([bundle.failure.pipelinePhase, bundle.failure.workerStage], ['read', 'load-unity-source']);
    assert.equal(bundle.request.keyFile, 'present');
    assert.equal(bundle.request.operation, 'postprocessing');
    assert.ok(bundle.source.inventory && bundle.source.sources === undefined);
    assert.ok(bundle.logTail.some(l => l.includes('UNITY_HEADER_UNKNOWN')));
    assert.ok(!text.includes('secret-keys') && !text.includes(KEY.slice(2)));
    await prunedJob(path.dirname(status.diagnosticBundle));
    await assert.rejects(fs.access(path.join(path.dirname(status.diagnosticBundle), 'export/big.bin')), { code: 'ENOENT' });
  }));

test('a failed worker cannot publish a ready result with exit zero, and the original crash identity is retained',()=>fixture('studio-diag-false-ready-',
 `console.log(JSON.stringify({stage:'decode'}));console.log(JSON.stringify({status:'failed',code:'WORKER_RUNTIME_CRASH',message:'runtime failed',exitCode:-532462766,exceptionCode:'0xe0434352'}));`,
 async({finish})=>{
  const status=await finish();assert.equal(status.state,'failed');assert.equal(status.problem.code,'WORKER_RUNTIME_CRASH');
  assert.equal(status.problem.exceptionCode,'0xe0434352');
  const bundle=JSON.parse(await fs.readFile(status.diagnosticBundle,'utf8'));
  assert.equal(bundle.failure.phase,'worker');assert.equal(bundle.failure.exitCode,-532462766);assert.equal(bundle.failure.exceptionCode,'0xe0434352');
 }));

test('app shutdown settles an active import, and another import can run afterwards',()=>fixture('studio-diag-shutdown-',
 `console.log(JSON.stringify({stage:'decode'}));setInterval(()=>{},1000);`,
 async({imports,finish,temp})=>{
  const job=await imports.start('root','postprocessing',{engine:'unity',entryId:'original-id'});
  await imports.shutdown();assert.equal(imports.status(job.id).state,'cancelled');assert.equal(imports.active,null);
  await fs.writeFile(path.join(temp,'tools/extract-game.mjs'),`import fs from 'node:fs/promises';import path from 'node:path';const dir=path.dirname(process.argv[3]);await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({postProcessing:{schemaVersion:1,engine:'unity',volumes:[],profiles:[]}}));`);
  const next=await finish();assert.equal(next.state,'ready',next.log);await imports.shutdown();
 }));

test('a failed Unity index keeps per-input diagnostics in the job and the bundle', () => fixture('studio-diag-inputs-',
  `import fs from 'node:fs/promises';import path from 'node:path';const dir=path.dirname(process.argv[3]);await fs.mkdir(path.join(dir,'export'),{recursive:true});
   const rows=[{source:'a.bundle',state:'read-no-objects',objects:0,models:0},{source:'b.bundle',state:'failed',message:'bad header'},{source:'c.bundle',state:'read',objects:5,models:1}];
   await fs.writeFile(path.join(dir,'export/input-diagnostics.json'),JSON.stringify({schema:'unity-input-diagnostics/v1',planned:3,inputs:3,states:{'read-no-objects':1,failed:1,read:1},rows}));
   await fs.writeFile(path.join(dir,'export/big.bin'),'x');console.log(JSON.stringify({status:'failed',code:'UNITY_SOURCE_OBJECTS_UNREADABLE',message:'no objects'}));process.exitCode=1;`,
  async ({ finish }) => {
    const status = await finish();
    assert.equal(status.state, 'failed');
    const jobDir = path.dirname(status.diagnosticBundle);
    await prunedJob(jobDir);
    await fs.access(path.join(jobDir, 'export/input-diagnostics.json'));
    await assert.rejects(fs.access(path.join(jobDir, 'export/big.bin')), { code: 'ENOENT' });
    const bundle = JSON.parse(await fs.readFile(status.diagnosticBundle, 'utf8'));
    assert.deepEqual(bundle.coverage.inputDiagnostics.states, { 'read-no-objects': 1, failed: 1, read: 1 });
    assert.deepEqual(Object.keys(bundle.coverage.inputDiagnostics.examples).sort(), ['failed', 'read-no-objects']);
  }));

test('a worker that exits cleanly without a usable result is recorded as an acceptance failure', () => fixture('studio-diag-accept-',
  `console.log('done');`,
  async ({ finish }) => {
    const status = await finish();
    assert.equal(status.state, 'failed');
    const bundle = JSON.parse(await fs.readFile(status.diagnosticBundle, 'utf8'));
    assert.equal(bundle.failure.phase, 'acceptance');
    assert.ok(bundle.failure.stack);
  }));

test('a request rejected before any worker runs is recorded under diagnostics', () => fixture('studio-diag-prejob-',
  `process.exitCode=1;`,
  async ({ temp, imports }) => {
    await assert.rejects(imports.start('root', 'not-an-operation', { engine: 'unity' }), /지원하지 않는 작업/);
    const dir = path.join(temp, '.cache/imports/diagnostics'), files = await fs.readdir(dir);
    assert.equal(files.length, 1);
    const bundle = JSON.parse(await fs.readFile(path.join(dir, files[0]), 'utf8'));
    assert.equal(bundle.failure.phase, 'pre-job');
    assert.equal(bundle.context.operation, 'not-an-operation');
    assert.equal(bundle.context.jobId, null);
    assert.ok(bundle.source.fingerprint);
  }));
