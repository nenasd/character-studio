// Startup cache sweep: job references are found by reading result caches in pieces (never one whole multi-hundred-MB
// string on the main thread) and reused while a cache keeps its size and modification time.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ImportCache } = require('../desktop/import-cache.cjs');

test('piecewise scan finds ids across 1 MiB boundaries and the memo is reused only for an unchanged file', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-refs-'));
  try {
    const cache = new ImportCache(workspace), file = path.join(cache.base, 'a'.repeat(64) + '.json');
    await fs.mkdir(cache.base, { recursive: true });
    const id = n => `${String(n).padStart(8, '0')}-aaaa-bbbb-cccc-${'d'.repeat(12)}`;
    const piece = 1024 * 1024, edge = id(1), korean = '가'.repeat(1000);
    // One id straddles the first 1 MiB boundary, one sits after multi-byte text, one at the very end.
    const text = 'x'.repeat(piece - 18) + edge + korean + id(2).toUpperCase() + 'y'.repeat(piece) + id(3);
    await fs.writeFile(file, text);
    const memo = {}, stat = await fs.stat(file);
    assert.deepEqual([...await cache.referencedJobs(file, stat, {}, memo)].sort(), [id(1), id(2), id(3)]);
    const reused = {}, poisoned = { [path.basename(file)]: { ...memo[path.basename(file)], ids: ['only-from-memo'] } };
    assert.deepEqual([...await cache.referencedJobs(file, stat, poisoned, reused)], ['only-from-memo'], 'unchanged file: memo used');
    await fs.writeFile(file, id(4)); const changed = await fs.stat(file);
    assert.deepEqual([...await cache.referencedJobs(file, changed, poisoned, {})], [id(4)], 'changed file: scanned again');
  } finally { await fs.rm(workspace, { recursive: true, force: true }); }
});
