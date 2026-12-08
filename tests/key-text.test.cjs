const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { parseKeyText, candidateLines } = require('../desktop/key-text.cjs');
const { probeGame } = require('../desktop/game-probe.cjs');
const { GameImports } = require('../desktop/game-imports.cjs');
const { backendFor } = require('../desktop/extractor-backends.cjs');

const A = 'ab'.repeat(32), B = '0x' + '1F'.repeat(32);
test('pasted key text yields normalized unique 64-hex keys from bare, 0x and FModel JSON forms', () => {
  assert.deepEqual(parseKeyText(A), ['0x' + A.toUpperCase()]);
  assert.deepEqual(parseKeyText(`${B}\n0x${A}, ${A}`), [B.toUpperCase().replace('0X', '0x'), '0x' + A.toUpperCase()]);
  const fmodel = JSON.stringify({ mainKey: '0x' + A, dynamicKeys: [{ guid: '0123456789ABCDEF0123456789ABCDEF', key: B }] });
  assert.deepEqual(parseKeyText(fmodel).sort(), ['0x' + A.toUpperCase(), B.toUpperCase().replace('0X', '0x')].sort());
  // A GUID (32 hex) or a longer hex run (e.g. a SHA-512) is never a key claim.
  assert.throws(() => parseKeyText('0123456789ABCDEF0123456789ABCDEF'), { code: 'KEY_TEXT_NO_KEY' });
  assert.throws(() => parseKeyText('ab'.repeat(64)), { code: 'KEY_TEXT_NO_KEY' });
  assert.throws(() => parseKeyText('   '), { code: 'KEY_TEXT_EMPTY' });
  const lines = candidateLines(['0x' + A]).trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(lines, [{ id: 1, source: 'user-supplied', offset: 0, method: 'user-supplied', key: '0x' + A }]);
});

test('supplied-key validation writes keys only to the private candidates file, never to request.json, and is consumed once', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-key-text-'));
  try {
    for (const folder of ['tools', 'desktop', 'src/core']) { await fs.mkdir(path.join(temp, folder), { recursive: true }); for (const entry of await fs.readdir(path.resolve(folder), { withFileTypes: true })) if (entry.isFile() && /\.(mjs|cjs|js|py)$/.test(entry.name)) await fs.copyFile(path.resolve(folder, entry.name), path.join(temp, folder, entry.name)); }
    const backend = backendFor('unreal'); await fs.mkdir(path.dirname(path.join(temp, backend.executable)), { recursive: true }); await fs.writeFile(path.join(temp, backend.executable), 'fixture-worker-signature');
    const original = path.join(temp, 'original'); await fs.mkdir(original);
    const pak = Buffer.alloc(80); Buffer.from([0xe1, 0x12, 0x6f, 0x5a]).copy(pak, 36); pak.writeInt32LE(9, 40); await fs.writeFile(path.join(original, 'game.pak'), pak);
    await fs.writeFile(path.join(temp, 'tools/extract-game.mjs'), "import fs from 'node:fs/promises';import path from 'node:path';const file=process.argv[3],dir=path.dirname(file);const r=JSON.parse(await fs.readFile(file,'utf8'));const c=await fs.readFile(path.join(dir,'key-candidates.private.jsonl'),'utf8');await fs.writeFile(path.join(dir,'received.json'),JSON.stringify({request:r,candidates:c}));await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({entries:[],keyDiscovery:{status:'not-found',candidatesTested:1,verifiedCandidates:0,openedArchives:0,remainingEncryptedArchives:1,matches:[],validatedKeyFile:null,limitations:'',scan:{source:'user-supplied',candidates:1}},validatedKeyFile:null}));");
    const imports = new GameImports(temp, process.execPath), probe = await probeGame(original);
    imports.roots.set('root', { probe, credentials: {}, settings: { engine: 'unreal', version: null }, inspections: new Map(), partPlans: new Map() });
    imports.saveRoot = async () => {};
    await assert.rejects(imports.start('root', 'find-keys', { engine: 'unreal', keySource: 'supplied' }), /붙여넣/);
    await assert.rejects(imports.start('root', 'index', { engine: 'unreal', keySource: 'supplied' }), /잘못된 키 확인 설정/);
    assert.deepEqual(imports.supplyKeys('root', A), { kind: 'keys', count: 1 });
    const job = await imports.start('root', 'find-keys', { engine: 'unreal', keySource: 'supplied' }); let status;
    for (let i = 0; i < 200; i++) { status = imports.status(job.id); if (['ready', 'failed'].includes(status.state)) break; await new Promise(r => setTimeout(r, 20)); }
    assert.equal(status.state, 'ready', status.log); assert.equal(status.result.keyConnected, false);
    const received = JSON.parse(await fs.readFile(path.join(temp, '.cache/imports/jobs', job.id, 'received.json'), 'utf8'));
    assert.equal(received.request.keySource, 'supplied');
    assert.ok(!JSON.stringify(received.request).toLowerCase().includes(A), 'key value must not enter request.json');
    assert.ok(received.candidates.includes('0x' + A.toUpperCase()));
    assert.equal(imports.suppliedKeys.has('root'), false, 'pasted keys are consumed by one job');
    await assert.rejects(fs.access(path.join(temp, '.cache/imports/jobs', job.id, 'key-candidates.private.jsonl')), { code: 'ENOENT' });
  } finally { assert.ok(path.basename(temp).startsWith('studio-key-text-')); await fs.rm(temp, { recursive: true, force: true }); }
});

const { classifyFile } = require('../desktop/credential-input.cjs');
test('either field routes by content: usmap -> mapping, guid/key list -> key file, key text -> validation, other -> clear error', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-credential-input-'));
  try {
    const usmap = Buffer.alloc(16); usmap.writeUInt16LE(0x30C4, 0); usmap.writeUInt8(3, 2);
    // A mapping with a misleading .json name is still a mapping; the extension never decides.
    await fs.writeFile(path.join(dir, 'Mappings.json'), usmap);
    assert.equal((await classifyFile(path.join(dir, 'Mappings.json'))).kind, 'mapping');
    await fs.writeFile(path.join(dir, 'keys.json'), JSON.stringify([{ guid: '0'.repeat(32), key: '0x' + A }]));
    assert.equal((await classifyFile(path.join(dir, 'keys.json'))).kind, 'keyFile');
    await fs.writeFile(path.join(dir, 'key.usmap'), '\uFEFFAES Key: 0x' + A + '\n');
    assert.deepEqual(await classifyFile(path.join(dir, 'key.usmap')), { kind: 'keys', keys: ['0x' + A.toUpperCase()] });
    await fs.writeFile(path.join(dir, 'AppSettings.json'), JSON.stringify({ PerDirectory: { 'F:/Game': { AesKeys: { mainKey: '0x' + A, dynamicKeys: [] } } } }));
    assert.equal((await classifyFile(path.join(dir, 'AppSettings.json'))).kind, 'keys');
    await fs.writeFile(path.join(dir, 'readme.txt'), 'nothing here');
    await assert.rejects(classifyFile(path.join(dir, 'readme.txt')), { code: 'CREDENTIAL_INPUT_UNKNOWN' });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('connectFile stores mappings/key lists as credentials and stages key text without storing it', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-connect-file-'));
  try {
    const imports = new GameImports(dir, process.execPath); const saved = [];
    imports.roots.set('root', { probe: {}, credentials: {}, settings: {} }); imports.saveRoot = async id => saved.push(id);
    const usmap = Buffer.alloc(16); usmap.writeUInt16LE(0x30C4, 0); await fs.writeFile(path.join(dir, 'a.bin'), usmap);
    assert.deepEqual(await imports.connectFile('root', path.join(dir, 'a.bin')), { kind: 'mapping', name: 'a.bin' });
    assert.equal(imports.roots.get('root').credentials.mappingFile, path.join(dir, 'a.bin'));
    await fs.writeFile(path.join(dir, 'k.txt'), '0x' + A);
    assert.deepEqual(await imports.connectFile('root', path.join(dir, 'k.txt')), { kind: 'keys', count: 1 });
    assert.equal(imports.roots.get('root').credentials.keyFile, undefined, 'unvalidated key text is never stored');
    assert.deepEqual(imports.suppliedKeys.get('root'), ['0x' + A.toUpperCase()]);
    assert.deepEqual(await imports.credentialState('root'), { hasKeyFile: false, mappingFile: 'a.bin' });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
