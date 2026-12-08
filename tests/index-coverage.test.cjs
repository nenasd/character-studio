const test = require('node:test');
const assert = require('node:assert/strict');
const { indexCoverageAlerts } = require('../desktop/index-coverage.cjs');

const MiB = 1024 ** 2;
const probe = (sources, extensions = []) => ({ sources, inventory: { extensions } });
const codes = alerts => alerts.map(a => a.code).sort();

test('a normal index with matched readers raises no alerts', () => {
  const p = probe([{ path: 'a.bundle', formats: ['unity-bundle'] }], [{ ext: '.bundle', files: 1, bytes: 500 * MiB, recognized: 1 }]);
  assert.deepEqual(indexCoverageAlerts({ probe: p, result: { totalEntries: 10, entries: [] } }), []);
});

test('recognized containers with an empty index are flagged', () => {
  const p = probe([{ path: 'a.bundle', formats: ['unity-bundle'] }, { path: 'cfg.json', formats: [] }]);
  const alerts = indexCoverageAlerts({ probe: p, result: { totalEntries: 0, entries: [] } });
  assert.deepEqual(codes(alerts), ['INDEX_EMPTY_WITH_CONTAINERS']);
  assert.equal(alerts[0].detail.recognizedInputs, 1);
});

test('a reader that was assigned inputs but returned nothing is flagged while others succeeded', () => {
  const p = probe([{ path: 'sdk/a.bundle', formats: ['unity-bundle'] }, { path: 'game/b.blk', formats: ['mhy1'] }]);
  const result = { totalEntries: 372, entries: [], readerInventories: [
    { readerBinding: { id: 'general' }, totalEntries: 372 },
    { readerBinding: { id: 'protected' }, totalEntries: 0, sourceFailures: [{}, {}] }] };
  const readerBatches = [{ readerBinding: { id: 'general' }, sourceInputs: ['x'] }, { readerBinding: { id: 'protected' }, sourceInputs: ['y', 'z'] }];
  const alerts = indexCoverageAlerts({ probe: p, result, readerBatches });
  assert.deepEqual(codes(alerts), ['READER_RETURNED_NO_ENTRIES']);
  assert.deepEqual(alerts[0].detail, { reader: 'protected', inputs: 2, sourceFailures: 2 });
});

test('recognized inputs left without a reader are grouped by format', () => {
  const p = probe([{ path: 'a.blk', formats: ['mhy1'] }, { path: 'b.blk', formats: ['mhy1'] }, { path: 'c.bin', formats: [] }]);
  const result = { totalEntries: 5, entries: [], unresolvedInputs: [{ path: 'a.blk' }, { path: 'b.blk' }, { path: 'c.bin' }] };
  const alerts = indexCoverageAlerts({ probe: p, result });
  assert.deepEqual(codes(alerts), ['RECOGNIZED_FORMAT_UNREAD']);
  assert.deepEqual(alerts[0].detail, { format: 'mhy1', inputs: 2 });
});

test('a large unrecognized share is informational and skips media/executables', () => {
  const p = probe([{ path: 'a.bundle', formats: ['unity-bundle'] }], [
    { ext: '.zzq', files: 900, bytes: 6000 * MiB, recognized: 0 },
    { ext: '.usm', files: 10, bytes: 3000 * MiB, recognized: 0 },
    { ext: '.bundle', files: 1, bytes: 1000 * MiB, recognized: 1 },
    { ext: '.tiny', files: 1, bytes: 50 * MiB, recognized: 0 }]);
  const alerts = indexCoverageAlerts({ probe: p, result: { totalEntries: 3, entries: [] } });
  assert.deepEqual(alerts.map(a => [a.code, a.level, a.detail.ext]), [['UNRECOGNIZED_BULK', 'info', '.zzq']]);
  assert.equal(alerts[0].detail.share, 60);
});

test('header-less data files paired with a recognized same-stem file are not flagged; partly unknown extensions are', () => {
  const sources = [];
  for (let i = 0; i < 10; i++) sources.push({ path: `Paks/c${i}.utoc`, formats: [] }, { path: `Paks/c${i}.ucas`, formats: [] });
  for (let i = 0; i < 100; i++) sources.push({ path: `b/x${i}.bundle`, formats: i < 2 ? ['unity-bundle'] : [] });
  const p = { sources, evidence: sources.filter(s => s.path.endsWith('.utoc')).map(s => ({ engine: 'unreal', kind: 'iostore-signature', path: s.path })),
    inventory: { extensions: [
      { ext: '.ucas', files: 10, bytes: 9000 * MiB, recognized: 0, nonAsset: 0, unknownBytes: 9000 * MiB },
      { ext: '.bundle', files: 100, bytes: 8000 * MiB, recognized: 2, nonAsset: 0, unknownBytes: 7900 * MiB },
      { ext: '.utoc', files: 10, bytes: 10 * MiB, recognized: 10, nonAsset: 0, unknownBytes: 0 },
      { ext: '.dll', files: 3, bytes: 3000 * MiB, recognized: 0, nonAsset: 3, unknownBytes: 0 }] } };
  const alerts = indexCoverageAlerts({ probe: p, result: { totalEntries: 3, entries: [] } });
  assert.deepEqual(alerts.map(a => [a.code, a.detail.ext, a.detail.files]), [['UNRECOGNIZED_BULK', '.bundle', 98]]);
});

test('inputs opened without objects are flagged from per-input reader diagnostics', () => {
  const p = probe([{ path: 'a.bundle', formats: ['unity-bundle'] }]);
  const many = indexCoverageAlerts({ probe: p, result: { backend: 'assetstudiomod', totalEntries: 4, entries: [],
    inputDiagnostics: { inputs: 10, states: { read: 7, 'read-no-objects': 3 }, examples: { 'read-no-objects': [{ source: 'x.bundle' }] } } } });
  assert.deepEqual(many.map(a => [a.code, a.level, a.detail.empty, a.detail.examples[0]]), [['INPUTS_WITHOUT_OBJECTS', 'warning', 3, 'x.bundle']]);
  const few = indexCoverageAlerts({ probe: p, result: { totalEntries: 4, entries: [], readerInventories: [
    { readerBinding: { id: 'assetstudiomod' }, totalEntries: 4, inputDiagnostics: { inputs: 100, states: { read: 99, 'read-no-objects': 1 } } }] } });
  assert.deepEqual(few.map(a => [a.code, a.level, a.detail.reader]), [['INPUTS_WITHOUT_OBJECTS', 'info', 'assetstudiomod']]);
});

test('missing inputs produce no alerts instead of throwing', () => {
  assert.deepEqual(indexCoverageAlerts({}), []);
  assert.deepEqual(indexCoverageAlerts({ probe: {}, result: {} }), []);
});
