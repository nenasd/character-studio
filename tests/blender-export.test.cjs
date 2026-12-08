// Blender export (.psk): a partial copy is a failure, and the job copy is released once saved or declined.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { GameImports } = require('../desktop/game-imports.cjs');

const exists = file => fs.access(file).then(() => true, () => false);

async function blenderJob(run) {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-blender-'));
  try {
    const imports = new GameImports(workspace, process.execPath), id = crypto.randomUUID();
    const jobDir = path.join(workspace, '.cache/imports/jobs', id), blender = path.join(jobDir, 'export', 'blender');
    await fs.mkdir(path.join(blender, 'Game/Textures'), { recursive: true });
    await fs.writeFile(path.join(blender, 'Body.psk'), 'mesh');
    await fs.writeFile(path.join(blender, 'Game/Textures/T_Body.png'), 'pixels');
    await fs.writeFile(path.join(blender, 'source-reference.json'), '{}');
    await fs.writeFile(path.join(jobDir, 'result.json'), '{}');
    await fs.writeFile(path.join(jobDir, 'extract.log'), 'log');
    const meshes = [{ role: 'primary', source: '/Game/Body.Body', files: ['Body.psk'], exported: true, error: null }];
    imports.jobs.set(id, { id, operation: 'blender', rootId: 'root', label: 'Hero', state: 'ready', log: '', jobDir, result: { blender: { directory: blender, reference: 'source-reference.json', meshes } } });
    const destination = path.join(workspace, 'out'); await fs.mkdir(destination);
    await run({ imports, id, jobDir, blender, destination });
  } finally { await fs.rm(workspace, { recursive: true, force: true }); }
}

test('saving copies the export, then releases the job copy and refuses a second save', () => blenderJob(async ({ imports, id, jobDir, blender, destination }) => {
  const saved = await imports.saveBlender(id, destination);
  assert.equal(saved.folder, path.join(destination, 'Hero_blender')); assert.equal(saved.meshes, 1);
  assert.equal(await fs.readFile(path.join(saved.folder, 'Game/Textures/T_Body.png'), 'utf8'), 'pixels');
  assert.equal(await exists(blender), false, 'meshes and full-size textures leave the job folder');
  assert.equal(await exists(path.join(jobDir, 'export')), false);
  assert.ok(await exists(path.join(jobDir, 'result.json')) && await exists(path.join(jobDir, 'extract.log')), 'result and log are kept');
  await assert.rejects(imports.saveBlender(id, destination), /이미 저장했거나 취소한/);
  assert.equal(await imports.discardBlender(id), false);
}));

test('declining the save releases the job copy', () => blenderJob(async ({ imports, id, blender, destination }) => {
  assert.equal(await imports.discardBlender(id), true);
  assert.equal(await exists(blender), false);
  await assert.rejects(imports.saveBlender(id, destination), /이미 저장했거나 취소한/);
  assert.deepEqual(await fs.readdir(destination), []);
  assert.equal(await imports.discardBlender('missing-job'), false);
}));

test('worker fails the blender job on any failed mesh, material or texture result', async () => {
  const source = await fs.readFile(path.join(__dirname, '../tools/cue-worker/CueModelOperation.cs'), 'utf8');
  const host = await fs.readFile(path.join(__dirname, '../tools/cue-worker/Program.cs'), 'utf8');
  const branch = source.slice(source.indexOf('if(req.Operation=="blender"){'), source.indexOf('var materialGraphs='));
  const check = branch.indexOf('blenderResults.Where(r=>!r.Success)'), thrown = branch.indexOf('throw new Exception("BLENDER_EXPORT_FAILED")');
  assert.ok(check > 0 && thrown > check, 'failed results are collected and thrown');
  assert.ok(thrown < branch.indexOf('File.WriteAllText(resultFile'), 'no result is written for a partial copy');
  assert.match(branch, /EXPORT_RESULT_NOT_FOUND/);
  assert.match(host, /var known = new\[\] \{[^}]*"BLENDER_EXPORT_FAILED"/);
  assert.match(host, /"BLENDER_EXPORT_FAILED" => "/);
});
