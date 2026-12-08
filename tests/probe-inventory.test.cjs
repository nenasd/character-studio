const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { probeGame, probeSummary } = require('../desktop/game-probe.cjs');
const { GameImports } = require('../desktop/game-imports.cjs');

const big = (head, size = 70 * 1024) => Buffer.concat([Buffer.from(head), Buffer.alloc(size - head.length, 7)]);

test('probing inside a Unity data folder includes the enclosing player in the source generation', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-probe-player-'));
  try {
    const selected=path.join(dir,'Example_Data','StreamingAssets');
    const player=path.join(dir,'UnityPlayer.dll');
    await fs.mkdir(selected,{recursive:true});
    await fs.writeFile(path.join(selected,'known.bundle'),'UnityFS\0payload');
    const withoutPlayer=await probeGame(selected);
    await fs.writeFile(player,'MZ version fixture');
    const before=await probeGame(selected);
    assert.notEqual(before.fingerprint,withoutPlayer.fingerprint);
    assert.deepEqual(before.sources,withoutPlayer.sources);
    await fs.appendFile(player,' updated');
    assert.notEqual((await probeGame(selected)).fingerprint,before.fingerprint);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('probe inventory locates unrecognized containers without changing sources or fingerprint inputs', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-probe-inventory-'));
  try {
    await fs.mkdir(path.join(dir, 'Data'));
    await fs.writeFile(path.join(dir, 'Data', 'known.bundle'), big('UnityFS\0'));          // recognized
    await fs.writeFile(path.join(dir, 'Data', 'locked.bundle'), big('XQZ1\0\0', 90 * 1024)); // conventional ext, unknown header
    await fs.writeFile(path.join(dir, 'Data', 'pack.zzq'), big('NEWPACK', 80 * 1024));       // unfamiliar ext and header
    await fs.writeFile(path.join(dir, 'Data', 'tiny.zzq'), 'small config');                  // below sample size
    await fs.writeFile(path.join(dir, 'README'), big('plain'));
    await fs.writeFile(path.join(dir, 'Data', 'tool.exe'), big('MZ\x90\0', 200 * 1024));           // generic executable
    await fs.writeFile(path.join(dir, 'Data', 'movie.usm'), big('CRID', 300 * 1024));             // generic media
    const probe = await probeGame(dir);
    assert.deepEqual(probe.sources.map(s => s.path).sort(), ['Data/known.bundle', 'Data/locked.bundle', 'README'].sort(), 'source rows are unchanged by inventory');
    const ext = Object.fromEntries(probe.inventory.extensions.map(e => [e.ext, e]));
    assert.deepEqual([ext['.bundle'].files, ext['.bundle'].recognized], [2, 1]);
    assert.deepEqual([ext['.zzq'].files, ext['.zzq'].recognized], [2, 0]);
    assert.equal(ext['(none)'].files, 1);
    assert.deepEqual([ext['.exe'].nonAsset, ext['.exe'].unknownBytes, ext['.usm'].nonAsset], [1, 0, 1], 'executables/media are counted but not sampled');
    assert.equal(ext['.bundle'].unknownBytes, 90 * 1024);
    assert.deepEqual(probe.inventory.unrecognizedSamples.map(s => s.path), ['Data/locked.bundle', 'Data/pack.zzq', 'README']);
    assert.equal(probe.inventory.unrecognizedSamples[1].headerHex.slice(0, 14), Buffer.from('NEWPACK').toString('hex'));
    assert.equal(probe.inventory.unrecognizedSamples[0].headerHex.length, 128, 'header sample is 64 bytes');

    const summary = probeSummary(probe);
    assert.equal(summary.sources, undefined);
    assert.deepEqual(summary.sourceFormats, { 'unity-bundle': 1, '(unrecognized)': 2 });
    assert.equal(summary.evidence.find(e => e.kind === 'bundle-signature').count, 1);
    assert.deepEqual(summary.inventory, probe.inventory);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('header-less sidecars and same-name data files of recognized files are companions, not unknown', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-probe-companion-'));
  try {
    const serialized = Buffer.alloc(80 * 1024); serialized.writeUInt32BE(1, 0); serialized.writeUInt32BE(22, 8); // serialized-file header shape
    await fs.writeFile(path.join(dir, 'level0.assets'), serialized);
    await fs.writeFile(path.join(dir, 'level0.assets.resS'), big('\x2a\x2a\x2a\0'));                     // sidecar after the file
    await fs.writeFile(path.join(dir, 'a.utoc'), big('-==--==--==--==-'));
    await fs.writeFile(path.join(dir, 'a.ucas'), big('\x01\0\0\0'));                                       // same-name pair
    await fs.writeFile(path.join(dir, 'orphan.resS'), big('\x2a\x2a\x2a\0'));                            // no recognized owner
    const inv = (await probeGame(dir)).inventory, ext = Object.fromEntries(inv.extensions.map(e => [e.ext, e]));
    assert.deepEqual([ext['.ress'].companion, ext['.ress'].unknownBytes], [1, 70 * 1024]);
    assert.deepEqual([ext['.ucas'].companion, ext['.ucas'].unknownBytes], [1, 0]);
    assert.deepEqual(inv.unrecognizedSamples.map(s => s.path), ['orphan.resS']);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('probe inventory caps distinct extensions deterministically', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-probe-extcap-'));
  try {
    for (let i = 0; i < 205; i++) await fs.writeFile(path.join(dir, `f.e${i}`), 'x');
    const serial = await probeGame(dir, { concurrency: 1 }), parallel = await probeGame(dir, { concurrency: 8 });
    assert.deepEqual(parallel.inventory, serial.inventory);
    assert.equal(serial.inventory.extensions.length, 201);
    assert.equal(serial.inventory.extensions.find(e => e.ext === '(other)').files, 5);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('added root writes a probe summary for diagnosis', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-probe-ws-'));
  const game = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-probe-game-'));
  try {
    await fs.writeFile(path.join(game, 'pack.zzq'), big('NEWPACK'));
    const imports = new GameImports(workspace, process.execPath);
    const added = await imports.addRoot(game);
    const saved = JSON.parse(await fs.readFile(path.join(workspace, '.cache/imports/probes', added.id + '.json'), 'utf8'));
    assert.equal(saved.fingerprint, added.fingerprint);
    assert.equal(saved.inventory.unrecognizedSamples[0].path, 'pack.zzq');
    assert.ok(saved.probedAt);
  } finally { await fs.rm(workspace, { recursive: true, force: true }); await fs.rm(game, { recursive: true, force: true }); }
});
