import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildSlotCatalog, readResearchRows } from '../tools/wardrobe/slot-catalog.mjs';

const soft = p => ({ AssetPathName: p, SubPathString: '' });
const config = {
  provider: 'synthetic', genders: { 'G::F': 'female', 'G::M': 'male', 'G::N': 'any', F: 'female', M: 'male' }, anyGender: 'any',
  rowGroups: [{ pattern: '^Npc', group: 'npc' }, { pattern: '_Arena', group: 'arena' }], defaultGroup: 'player',
  slots: [{ id: 'face' }, { id: 'top' }, { id: 'feet' }],
  itemTables: [
    { table: 'Faces', kind: 'single', slot: 'face', mesh: ['Mesh', 'Alts.0.Mesh'], gender: 'Gender', variants: { array: 'Alts', mesh: 'Mesh' } },
    { table: 'Sets', kind: 'set', gender: 'Gender', parts: { array: 'Parts', slot: 'Kind', mesh: 'Data.Mesh', slots: { 'K::Top': 'top', 'K::Feet': 'feet' }, extras: { hide: 'Data.Hide', mask: 'Data.Mask' } } }
  ],
  presets: { table: 'Presets', baseMesh: 'Mesh', gender: 'Key', groups: ['player'], links: [{ field: 'Face', table: 'Faces' }, { field: 'Outfit', table: 'Sets' }] }
};
const tables = {
  Faces: { F1: { Mesh: soft('/m/F1.F1'), Gender: 'G::F' }, F2: { Mesh: soft(''), Alts: [{ Mesh: soft('/m/F2.F2') }, { Mesh: soft('/m/F2b.F2b') }], Gender: 'G::F' }, Empty: { Mesh: soft(''), Gender: 'G::M' } },
  Sets: {
    Default: { Gender: 'G::F', Parts: [{ Kind: 'K::Top', Data: { Mesh: soft('/m/Top.Top'), Hide: soft('/e/Eps.Eps'), Mask: 0 } }, { Kind: 'K::Feet', Data: { Mesh: soft('/m/Feet.Feet'), Hide: soft(''), Mask: 4 } }, { Kind: 'K::Top', Data: { Mesh: soft('') } }] },
    NpcCoat: { Gender: 'G::N', Parts: [{ Kind: 'K::Top', Data: { Mesh: soft('/m/Coat.Coat') } }] }
  },
  Presets: { A: { Mesh: soft('/m/Base.Base'), Key: 'F', Face: 'F1', Outfit: 'Default' }, B_Arena: { Mesh: soft('/m/Arena.Arena'), Key: 'F', Face: 'None', Outfit: 'None' }, C: { Mesh: soft('/m/Base.Base'), Key: 'F', Face: 'Missing', Outfit: 'None' } }
};

test('a set item fills several slots, presets point at items and only configured groups make bases', () => {
  const c = buildSlotCatalog(config, tables);
  assert.deepEqual(c.bases.map(b => [b.mesh, b.gender]), [['/m/Base.Base', 'female']]);
  assert.deepEqual(c.standalone.map(s => s.row), ['B_Arena']);
  const set = c.items.find(i => i.id === 'Sets:Default');
  assert.deepEqual(set.parts.map(p => [p.slot, p.mesh, p.extras]), [['top', '/m/Top.Top', { hide: '/e/Eps.Eps' }], ['feet', '/m/Feet.Feet', { mask: 4 }]]);
  assert.deepEqual(c.presets.find(p => p.row === 'A').items, ['Faces:F1', 'Sets:Default']);
  assert.deepEqual(c.issues, [{ code: 'preset-link-unresolved', preset: 'C', item: 'Faces:Missing' }]);
  // Mesh fallback and variants; rows without any mesh are not items.
  assert.deepEqual(c.items.find(i => i.id === 'Faces:F2').parts[0], { slot: 'face', mesh: '/m/F2.F2', variants: ['/m/F2.F2', '/m/F2b.F2b'], extras: undefined });
  assert.equal(c.items.some(i => i.id === 'Faces:Empty'), false);
  assert.equal(c.items.find(i => i.id === 'Sets:NpcCoat').group, 'npc');
  // Candidates by base gender include gender-free items.
  assert.deepEqual(c.slots.find(s => s.id === 'top').candidates, { female: 2 });
});

test('unmapped enum values and genders fail instead of being guessed', () => {
  const bad = structuredClone(tables); bad.Sets.Default.Parts[0].Kind = 'K::Wings';
  assert.throws(() => buildSlotCatalog(config, bad), /Unmapped Sets:Default slot: K::Wings/);
  const g = structuredClone(tables); g.Faces.F1.Gender = 'G::X';
  assert.throws(() => buildSlotCatalog(config, g), /Unmapped Faces:F1 gender/);
});

test('research rows are flattened to field values', () => {
  assert.deepEqual(readResearchRows({ R: [{ Name: 'A', Tag: 1 }, { Name: 'B', Tag: soft('/x.x') }] }), { R: { A: 1, B: soft('/x.x') } });
  assert.throws(() => readResearchRows({ R: { A: 1 } }), /Unexpected research row shape/);
});

test('body presets use the source profile and mesh prefixes mark incompatible rigs', () => {
  const cfg = { ...config,
    bodyPresets: { table: 'Bodies', key: 'Key', values: 'Values', profiles: { F: 'body-f' } },
    rigFamilies: { base: 'player', restrictedParts: [{ prefix: '/npc/child/', slots: ['face'], family: 'npc-child' }] }
  };
  const input = structuredClone(tables);
  input.Faces.F1.Mesh = soft('/NPC/Child/Face.Face');
  input.Bodies = { '2000': { Key: 'F', Values: { Height: 1.08 } }, '1000': { Key: 'M', Values: { Height: 1 } } };
  const c = buildSlotCatalog(cfg, input);
  assert.equal(c.bases[0].rigFamily, 'player');
  assert.equal(c.presets[0].bodyProfile, 'body-f');
  assert.equal(c.items.find(item => item.id === 'Faces:F1').parts[0].rigFamily, 'npc-child');
  assert.deepEqual(c.bodyPresets, [{ id: 'Bodies:2000', row: '2000', profile: 'body-f', values: { Height: 1.08 } }]);
  delete input.Bodies;
  assert.deepEqual(buildSlotCatalog(cfg, input).bodyPresets, []);
});

test('thumbnail resources follow named feature rows and may cover exact mesh aliases', () => {
  const cfg = { ...config, thumbnails: { table: 'Features', profiles: ['F'], features: [{ field: 'Faces', itemTable: 'Faces' }] } };
  const input = structuredClone(tables);
  input.Faces.Alias = { ...input.Faces.F1 };
  input.Features = { F: { Faces: [{ Value: { ResourceName: 'F1', Icon: soft('/icons/F1.F1') } }] } };
  const catalog = buildSlotCatalog(cfg, input);
  assert.equal(catalog.items.find(item => item.id === 'Faces:F1').thumbnail, '/icons/F1.F1');
  assert.equal(catalog.items.find(item => item.id === 'Faces:Alias').thumbnail, '/icons/F1.F1');
  assert.equal(catalog.items.find(item => item.id === 'Faces:F2').thumbnail, undefined);
});
