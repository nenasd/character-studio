const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { GameImports } = require('../desktop/game-imports.cjs');
const { ImportCache } = require('../desktop/import-cache.cjs');
const { readDerivation } = require('../desktop/mapping-derivation.cjs');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const usmap = () => { const b = Buffer.alloc(16); b.writeUInt16LE(0x30C4, 0); b.writeUInt8(4, 2); return b; };
const manifest = (bytes, extra = {}) => JSON.stringify({ schemaVersion: 1, kind: 'derived-usmap', base: { sha256: 'a'.repeat(64), name: 'base.usmap' }, output: { sha256: sha(bytes) }, patch: { sha256: 'b'.repeat(64), unresolved: [{ struct: 'S', indices: [1, 2] }, { struct: 'T', indices: [3] }] }, report: [{ struct: 'S' }, { struct: 'T' }], ...extra });

test('a derived mapping is connected with its manifest and reported as derived', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-derived-'));
  try {
    const imports = new GameImports(dir, process.execPath);
    imports.roots.set('root', { probe: {}, credentials: {}, settings: {} }); imports.saveRoot = async () => {};
    const file = path.join(dir, 'd.usmap'), bytes = usmap(); await fs.writeFile(file, bytes); await fs.writeFile(file + '.derivation.json', manifest(bytes));
    const expected = { kind: 'derived', baseSha256: 'a'.repeat(64), baseName: 'base.usmap', structs: ['S', 'T'], unresolved: 3, patchSha256: 'b'.repeat(64) };
    assert.deepEqual(await imports.connectFile('root', file), { kind: 'mapping', name: 'd.usmap', derived: expected });
    assert.deepEqual(await imports.credentialState('root'), { hasKeyFile: false, mappingFile: 'd.usmap', mappingDerived: expected });
    // Edited mapping bytes no longer match the manifest: reported, and a fresh connect is refused.
    await fs.writeFile(file, Buffer.concat([bytes, Buffer.from([1])]));
    assert.deepEqual(await imports.credentialState('root'), { hasKeyFile: false, mappingFile: 'd.usmap', mappingDerivedError: 'MAPPING_DERIVATION_MISMATCH' });
    await assert.rejects(imports.connectFile('root', file), /일치하지 않습니다/);
    await fs.writeFile(file + '.derivation.json', '{"kind":"other"}');
    await assert.rejects(readDerivation(file), e => e.code === 'MAPPING_DERIVATION_INVALID');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('an ordinary mapping has no derivation and storing keeps a derived manifest beside the copy', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-derived-store-'));
  try {
    const plain = path.join(dir, 'p.usmap'); await fs.writeFile(plain, usmap());
    assert.equal(await readDerivation(plain), null);
    const cache = new ImportCache(dir), derived = path.join(dir, 'src', 'd.usmap'), bytes = Buffer.concat([usmap(), Buffer.from('x')]);
    await fs.mkdir(path.dirname(derived)); await fs.writeFile(derived, bytes); await fs.writeFile(derived + '.derivation.json', manifest(bytes));
    const stored = await cache.storeCredential(derived, 'mappingFile');
    assert.equal(path.basename(stored), sha(bytes) + '.usmap');
    assert.equal((await readDerivation(stored)).kind, 'derived');
    const storedPlain = await cache.storeCredential(plain, 'mappingFile');
    assert.equal(await readDerivation(storedPlain), null);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
