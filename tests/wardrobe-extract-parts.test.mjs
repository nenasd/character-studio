import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { packageOf, selectionParts } from '../tools/wardrobe/extract-parts.mjs';

const catalog = {
  bases: [{ id: '/G/Base.Base', mesh: '/G/Base.Base', gender: 'female' }],
  presets: [{ id: 'P:A', base: '/G/Base.Base', items: ['F:1', 'S:Default'] }],
  items: [
    { id: 'F:1', gender: 'female', parts: [{ slot: 'face', mesh: '/G/Face.Face' }] },
    { id: 'S:Default', gender: 'female', parts: [{ slot: 'top', mesh: '/G/Top.Top' }, { slot: 'feet', mesh: '/G/Feet.Feet' }] },
    { id: 'S:Coat', gender: 'any', parts: [{ slot: 'top', mesh: '/G/Coat.Coat' }] },
    { id: 'S:Male', gender: 'male', parts: [{ slot: 'top', mesh: '/G/M.M' }] }
  ]
};

test('a preset selection extracts the base and one part per slot; later items replace a slot', () => {
  const { base, parts } = selectionParts(catalog, ['P:A', 'S:Coat']);
  assert.equal(base.id, '/G/Base.Base');
  assert.deepEqual(parts.map(p => [p.slot, p.mesh]), [['face', '/G/Face.Face'], ['top', '/G/Coat.Coat'], ['feet', '/G/Feet.Feet']]);
  assert.throws(() => selectionParts(catalog, ['P:A', 'S:Male']), /does not fit base/);
  assert.throws(() => selectionParts(catalog, ['P:A', 'S:Nope']), /Unknown item/);
});

test('object paths map to packages only through the provider prefix map', () => {
  const config = { packageRoots: { '/Game/': 'Proj/Content/' } };
  assert.equal(packageOf(config, '/Game/Character/A/B.B'), 'Proj/Content/Character/A/B.uasset');
  assert.throws(() => packageOf(config, '/Engine/X.X'), /No package root/);
});

test('the part cache key changes with the reader version, the import tools and the mapping', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { pipelineKey } = await import('../tools/wardrobe/extract-parts.mjs');
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'wardrobe-key-'));
  try {
    fs.mkdirSync(path.join(ws, 'tools'));
    fs.writeFileSync(path.join(ws, 'tools', 'translate.mjs'), 'a');
    const k = o => pipelineKey({ workspace: ws, backendVersion: 'v1', mappingFile: 'C:/m/a.usmap', ...o });
    const first = k();
    assert.equal(k(), first);
    assert.notEqual(k({ backendVersion: 'v2' }), first);
    assert.notEqual(k({ mappingFile: 'C:/m/b.usmap' }), first);
    fs.writeFileSync(path.join(ws, 'tools', 'translate.mjs'), 'b');
    assert.notEqual(k(), first);
  } finally { fs.rmSync(ws, { recursive: true, force: true }); }
});

test('a slot can take one part of a set or be emptied', () => {
  const pick = sel => selectionParts(catalog, sel).parts.map(p => [p.slot, p.mesh]);
  assert.deepEqual(pick(['P:A', 'S:Coat@top']), [['face', '/G/Face.Face'], ['top', '/G/Coat.Coat'], ['feet', '/G/Feet.Feet']]);
  assert.deepEqual(pick(['P:A', '@feet']), [['face', '/G/Face.Face'], ['top', '/G/Top.Top']]);
  assert.throws(() => selectionParts(catalog, ['P:A', 'S:Coat@feet']), /has no feet part/);
});

test('an alternate rig with matching gender cannot be assembled onto a player body', () => {
  const c = structuredClone(catalog);
  c.bases[0].rigFamily = 'player';
  c.items.push({ id: 'F:Child', row: 'Child', gender: 'female', parts: [{ slot: 'face', mesh: '/G/Child.Child', rigFamily: 'npc-child' }] });
  assert.throws(() => selectionParts(c, ['P:A', 'F:Child@face']), /골격이 다릅니다/);
  assert.equal(selectionParts(c, ['P:A']).parts.find(p => p.slot === 'face').item, 'F:1');
});

test('a declared replacement swaps another slot only when the chosen part sets the flag', () => {
  const c = structuredClone(catalog);
  c.items.push({ id: 'H:Short', gender: 'female', parts: [{ slot: 'hair', mesh: '/G/Short.Short' }] }, { id: 'H:Long', gender: 'female', parts: [{ slot: 'hair', mesh: '/G/Long.Long' }] });
  c.items.push({ id: 'S:Helm', gender: 'female', parts: [{ slot: 'helmet', mesh: '/G/Helm.Helm', extras: { useHairReplace: true, hairReplace: 'Short' } }] });
  c.items.push({ id: 'S:Hood', gender: 'female', parts: [{ slot: 'helmet', mesh: '/G/Hood.Hood', extras: { hairReplace: 'Short' } }] });
  c.presets[0].items.push('H:Long');
  const rules = [{ whenExtra: 'useHairReplace', slot: 'hair', table: 'H', itemFromExtra: 'hairReplace' }];
  const hair = sel => selectionParts(c, sel, rules).parts.find(p => p.slot === 'hair');
  assert.deepEqual(hair(['P:A', 'S:Helm@helmet']), { slot: 'hair', item: 'H:Short', mesh: '/G/Short.Short', replacedBy: { slot: 'helmet', item: 'S:Helm' }, replaced: 'H:Long' });
  assert.equal(hair(['P:A', 'S:Hood@helmet']).item, 'H:Long', 'a name without the flag does not replace');
  assert.equal(hair(['P:A']).item, 'H:Long');
  c.items = c.items.filter(i => i.id !== 'H:Short');
  assert.throws(() => selectionParts(c, ['P:A', 'S:Helm@helmet'], rules), /Replacement item missing: H:Short/);
});
