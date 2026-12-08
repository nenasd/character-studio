const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { ImportJobRunner } = require('../desktop/import-job-runner.cjs');

const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const job = (workspace, id = 'one') => ({ id, operation: 'postprocessing', state: 'running', log: '', jobDir: path.join(workspace, id) });
async function fixture(body, run) {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-job-runner-'));
  const runner = new ImportJobRunner({ workspace, executable: process.execPath });
  try {
    await fs.mkdir(path.join(workspace, 'tools'));
    await fs.writeFile(path.join(workspace, 'tools/extract-game.mjs'), body);
    const start = async (item, options) => {
      await fs.mkdir(item.jobDir, { recursive: true });
      const requestFile = path.join(item.jobDir, 'request.json');await fs.writeFile(requestFile, '{}');
      return runner.start(item, { requestFile, ...options });
    };
    await run({ workspace, runner, start });
  } finally {
    await runner.shutdown();
    assert.equal(path.dirname(workspace), path.resolve(os.tmpdir()));
    assert(path.basename(workspace).startsWith('studio-job-runner-'));
    await fs.rm(workspace, { recursive: true, force: true });
  }
}
const output = `import fs from 'node:fs/promises';import path from 'node:path';const dir=path.dirname(process.argv[3]);await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({value:'source-result'}));`;

test('shutdown owns pre-job preparation and blocks late worker/cache dispatch', async () => {
  const runner=new ImportJobRunner({workspace:process.cwd(),executable:process.execPath});
  const release=gate();let shutdownFinished=false;
  const preparation=runner.prepare(async()=>{await release.promise;runner.acceptCached(job(process.cwd()),()=>{});});
  assert(runner.preparing);await assert.rejects(runner.prepare(()=>{}),/실행 중/);
  const shutdown=runner.shutdown({permanent:true}).then(()=>{shutdownFinished=true;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(shutdownFinished,false);
  release.resolve();await assert.rejects(preparation,{code:'IMPORT_SHUTTING_DOWN'});await shutdown;
  assert.equal(runner.active,null);assert.equal(runner.preparing,null);assert.equal(runner.jobs.size,0);
  await assert.rejects(runner.prepare(()=>{}),{code:'IMPORT_SHUTTING_DOWN'});
});

test('preparation failure releases ownership for a later request', async () => {
  const runner=new ImportJobRunner({workspace:process.cwd(),executable:process.execPath});
  await assert.rejects(runner.prepare(()=>{throw Error('profile rejected');}),/profile rejected/);
  assert.equal(runner.preparing,null);assert.equal(await runner.prepare(()=>42),42);
});

test('ready jobs retain ownership through cache finalization and shutdown waits for cleanup', () => fixture(output, async ({ workspace, runner, start }) => {
  const entered = gate(), release = gate();let cleaned = false, shutdownFinished = false;
  const first = job(workspace);
  await start(first, { accept: result => result, onAccepted: async () => { entered.resolve();await release.promise; }, cleanup: async () => { cleaned = true; } });
  await entered.promise;
  try {
    assert.equal(first.state, 'ready');assert.equal(first.executionPhase, 'finalizing');
    assert.throws(() => runner.acceptCached(job(workspace, 'two'), async () => {}), /실행 중/);
    const shutdown = runner.shutdown().then(() => { shutdownFinished = true; });
    await new Promise(resolve => setImmediate(resolve));assert.equal(shutdownFinished, false);
    release.resolve();await shutdown;
  } finally { release.resolve(); }
  assert.equal(cleaned, true);assert.equal(runner.active, null);assert.equal(first.executionPhase, 'settled');
}));

test('a failed worker with exit zero never reaches domain acceptance or result caching', () => fixture(output + `console.log(JSON.stringify({status:'failed',code:'WORKER_RUNTIME_CRASH',message:'original failure',exitCode:-532462766,exceptionCode:'0xe0434352'}));`, async ({ workspace, runner, start }) => {
  const item = job(workspace);let accepted = false, stored = false, phase;
  await start(item, { accept: () => { accepted = true; }, onAccepted: () => { stored = true; }, onFailure: failure => { phase = failure.phase; } });
  await item.settled;
  assert.equal(item.state, 'failed');assert.equal(accepted, false);assert.equal(stored, false);assert.equal(phase, 'worker');
  assert.equal(item.problem.exceptionCode, '0xe0434352');assert.equal(runner.active, null);
}));

test('domain rejection is an acceptance failure and cannot publish a cache result', () => fixture(output, async ({ workspace, runner, start }) => {
  const item = job(workspace);let phase, stored = false;
  await start(item, { accept: () => { throw Object.assign(Error('wrong source generation'), { code: 'SOURCE_CHANGED' }); }, onAccepted: () => { stored = true; }, onFailure: failure => { phase = failure.phase; } });
  await item.settled;
  assert.equal(item.problem.code, 'SOURCE_CHANGED');assert.equal(phase, 'acceptance');assert.equal(stored, false);
}));

test('cached classification can be cancelled before it starts without spawning a worker', () => fixture('', async ({ workspace, runner }) => {
  const item = job(workspace);let accepted = false;
  runner.acceptCached(item, () => { accepted = true; });
  assert.equal(await runner.cancel(item.id), true);await item.settled;
  assert.equal(item.state, 'cancelled');assert.equal(item.cached, true);assert.equal(accepted, false);assert.equal(item.child, undefined);
}));

test('failed cached acceptance settles and leaves the queue usable', () => fixture('', async ({ workspace, runner }) => {
  const failed = job(workspace);
  runner.acceptCached(failed, () => { throw Error('cached source invalid'); });await failed.settled;
  assert.equal(failed.state, 'failed');assert.equal(runner.active, null);
  const next = job(workspace, 'next');runner.acceptCached(next, () => {});await next.settled;assert.equal(next.state, 'ready');
}));

test('domain commit is not reported cancelled unless the domain declares a cancellation point', () => fixture('', async ({ workspace, runner }) => {
  const item = job(workspace), entered = gate(), release = gate();
  runner.acceptCached(item, async () => { entered.resolve();await release.promise; });
  await entered.promise;
  try { assert.equal(await runner.cancel(item.id), false);assert.equal(item.state, 'running'); }
  finally { release.resolve(); }
  await item.settled;assert.equal(item.state, 'ready');
}));

test('diagnostic and cleanup failures do not conceal the process start failure or hold the queue', () => fixture('', async ({ workspace, runner, start }) => {
  runner.executable = path.join(workspace, 'missing-worker.exe');const item = job(workspace);
  await start(item, { accept: () => {}, onFailure: () => { throw Error('diagnostic unavailable'); }, cleanup: () => { throw Error('cleanup unavailable'); } });
  await item.settled;
  assert.equal(item.problem.code, 'ENOENT');assert.match(item.log, /diagnostic-write-warning/);assert.match(item.log, /cleanup-warning/);assert.equal(runner.active, null);
}));

test('cancelling a real worker settles without accepting its partial result', () => fixture(`console.log('started');setInterval(()=>{},1000);`, async ({ workspace, runner, start }) => {
  const item = job(workspace);let accepted = false;
  await start(item, { accept: () => { accepted = true; } });
  await runner.shutdown();
  assert.equal(item.state, 'cancelled');assert.equal(accepted, false);assert.equal(runner.active, null);
}));
