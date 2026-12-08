// Wardrobe work kept off the desktop main thread: assemble runs on a worker thread, and per-index lookups are
// computed once per index object with the same results as the old full scans.
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { indexLookup, findIndexEntry, missingInstalledParts } from '../tools/wardrobe/extract-parts.mjs';

const workerFile = path.resolve(import.meta.dirname, '../tools/wardrobe/assemble-worker.mjs');
const runWorker = workerData => new Promise((resolve, reject) => {
  const worker = new Worker(workerFile, { workerData });
  worker.once('message', resolve); worker.once('error', reject);
});

test('assemble on the worker thread reports assembly errors as results, not crashes', async () => {
  const message = await runWorker({ config: {}, configDir: '.', catalog: {}, report: { parts: [] }, cacheDir: '.', outDir: '.' });
  assert.equal(message.ok, false); assert.match(message.message, /no base part/);
});

test('index lookup: exact id first, then the first id that matches ignoring case', () => {
  const a = { id: 'Game/Hair/H.uasset' }, b = { id: 'game/hair/h.uasset' }, c = { id: 'Game/Body.uasset' };
  const index = { entries: [a, b, c] }, lookup = indexLookup(index);
  assert.equal(indexLookup(index), lookup, 'built once per index object');
  assert.equal(findIndexEntry(lookup, 'game/hair/h.uasset'), b);
  assert.equal(findIndexEntry(lookup, 'GAME/HAIR/H.UASSET'), a, 'first case-insensitive match, as the old scan');
  assert.equal(findIndexEntry(lookup, 'Game/Missing.uasset'), undefined);
  assert.notEqual(indexLookup({ entries: [a] }), lookup, 'a re-scanned index gets its own lookup');
});

test('installed-part check is reused per index and catalog, returned as a fresh copy', () => {
  const config = { packageRoots: { '/Game/': 'Proj/Content/' } };
  const catalog = { items: [{ id: 'hat', parts: [{ slot: 'helmet', mesh: '/Game/Hat.Hat' }] }, { id: 'boots', parts: [{ slot: 'boots', mesh: '/Game/Boots.Boots' }] }] };
  const index = { entries: [{ id: 'proj/content/hat.uasset' }] };
  const first = missingInstalledParts(catalog, config, index);
  assert.deepEqual([...first], [['boots', ['boots']]]);
  first.get('boots').push('changed');
  assert.deepEqual([...missingInstalledParts(catalog, config, index)], [['boots', ['boots']]], 'callers cannot change the saved result');
  const moved = { packageRoots: { '/Game/': 'Other/' } };
  assert.deepEqual([...missingInstalledParts(catalog, moved, index)].map(([id]) => id), ['hat', 'boots'], 'a different package root is checked again');
  const more = { items: [...catalog.items, { id: 'cape', parts: [{ slot: 'cape', mesh: '/Game/Cape.Cape' }] }] };
  assert.deepEqual([...missingInstalledParts(more, config, index)].map(([id]) => id), ['boots', 'cape'], 'a changed catalog is checked again');
  assert.deepEqual([...missingInstalledParts(catalog, config, { entries: [{ id: 'Proj/Content/Hat.uasset' }, { id: 'Proj/Content/Boots.uasset' }] })], []);
});
