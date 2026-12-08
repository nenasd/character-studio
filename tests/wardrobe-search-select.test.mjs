import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankOptions } from '../src/wardrobe/search-select.js';
import { missingInstalledParts } from '../tools/wardrobe/extract-parts.mjs';

test('search orders matches by the position of the query in the text, ties keep list order, case-insensitive', () => {
  const options = ['EHLLO', 'hello', 'Other', 'AAH', 'HELP', '(비우기)', 'oh'].map(text => ({ text }));
  assert.deepEqual(rankOptions(options, 'h').map(r => r.option.text), ['hello', 'HELP', 'EHLLO', 'oh', 'Other', 'AAH']);
  assert.deepEqual(rankOptions(options, ' He ').map(r => r.option.text), ['hello', 'HELP', 'Other']);
  assert.deepEqual(rankOptions(options, '').map(r => r.option.text), options.map(o => o.text), 'empty query keeps the full list');
  assert.deepEqual(rankOptions(options, '비우').map(r => r.at), [1]);
  assert.deepEqual(rankOptions(options, 'zz'), []);
});

test('items whose part packages are absent from the installed index are reported with their slots', () => {
  const config = { packageRoots: { '/Game/': 'Game/Content/' } };
  const catalog = { items: [
    { id: 't:A', parts: [{ slot: 'torso', mesh: '/Game/A/Body.Body' }, { slot: 'boots', mesh: '/Game/A/Boots.Boots' }] },
    { id: 't:B', parts: [{ slot: 'torso', mesh: '/Game/B/Body.Body' }] },
    { id: 't:C', parts: [{ slot: 'cape', mesh: '/Other/C.C' }] }] };
  const index = { entries: [{ id: 'Game/Content/A/Body.uasset' }, { id: 'GAME/CONTENT/B/BODY.uasset' }] };
  assert.deepEqual([...missingInstalledParts(catalog, config, index)], [['t:A', ['boots']], ['t:C', ['cape']]]);
});
