import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { unpackPart } from '../tools/wardrobe/assemble.mjs';
import { beforeMerge } from '../tools/wardrobe/providers/aion2-rules.mjs';

test('cached part packages unpack inside their folder only and skip source texture dumps', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wardrobe-unpack-'));
  try {
    const ok = path.join(dir, 'ok.charpack'); fs.writeFileSync(ok, zipSync({ 'character.gltf': strToU8('{}'), 'textures/0.png': strToU8('x'), 'source-textures/a.png': strToU8('y') }));
    unpackPart(ok, path.join(dir, 'out'));
    assert.deepEqual(fs.readdirSync(path.join(dir, 'out')).sort(), ['character.gltf', 'textures']);
    const bad = path.join(dir, 'bad.charpack'); fs.writeFileSync(bad, zipSync({ '../escape.txt': strToU8('z') }));
    assert.throws(() => unpackPart(bad, path.join(dir, 'out2')), /escaped/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const root = '/Game/Character/Player/GF/GF_RootMesh.GF_RootMesh';
const body = '/Game/Character/Player/GF/Basebody/Materials/GF_BaseBody_Naked.GF_BaseBody_Naked';
const defaults = ['GF_BaseBody', 'GF_BasePants', 'GF_BaseBoots'].map(n => ({ slot: n, mesh: `/Game/Character/Player/GF/Basebody/${n}.${n}` }));
const doc = () => ({ scenes: [{}], materials: [{ name: 'GF_BaseBody_Naked' }, { name: 'M_Hide' }], meshes: [{ primitives: [{ material: 0 }, { material: 1 }] }] });
const context = parts => ({ catalog: { presets: [{ id: 'PcResourceTable:LF', row: 'LF' }] }, report: { selection: 'PcResourceTable:LF' }, base: { mesh: root, materialSlots: [{ slot: 'GF_BaseBody_Naked', source: body }, { slot: 'M_Hide', source: '/Game/M_Hide.M_Hide' }] }, parts, gameRoot: null });

test('the root body section is hidden for any parts; sliders stay with the observed default assembly', async () => {
  const d = doc(); const r = await beforeMerge(d, context(defaults));
  assert.equal(r.rootSection, 'hidden'); assert.equal(d.meshes[0].primitives[0].extras.studioSourceSectionHidden, true);
  assert.equal(d.scenes[0].extras.studioBodyPreview.profile, 'aion2-kr-female');
  const swapped = [...defaults.slice(0, 2), { slot: 'torso', mesh: '/Game/Character/Player/GF/Armor/X.X' }];
  const e = doc(); const s = await beforeMerge(e, context(swapped.filter(p => p.slot !== 'GF_BaseBody')));
  assert.equal(s.rootSection, 'hidden'); assert.equal(e.meshes[0].primitives[0].extras.studioSourceSectionHidden, true); assert.equal(s.sourceSectionVisibility.profile, null);
});

test('body sliders follow the female base body even when the parts are swapped; the root Body section is hidden', async () => {
  const swapped = [{ slot: 'torso', mesh: '/Game/Character/Player/GF/Armor/X.X' }];
  const ctx = context(swapped);
  ctx.catalog.bases = [{ mesh: root, gender: 'female', extras: { customizeAnimClass: '/Game/Character/Player/GF/ABP_PC_GF_BodyCustomize.ABP_PC_GF_BodyCustomize_C' } }];
  const d = doc(); const r = await beforeMerge(d, ctx);
  assert.equal(r.rootSection, 'hidden'); assert.equal(d.meshes[0].primitives[0].extras.studioSourceSectionHidden, true);
  assert.equal(d.scenes[0].extras.studioBodyPreview.profile, 'aion2-kr-female');
  assert.equal(r.bodyPreview.basis, 'base-body-customize-class');
  // A base without the female customize class gets no sliders.
  ctx.catalog.bases[0].extras.customizeAnimClass = '/Game/Other/ABP_X.ABP_X_C';
  const e = doc(); await beforeMerge(e, ctx); assert.equal(e.scenes[0].extras, undefined);
});

test('part secondary physics joins the base sidecar with each part addressed by its merge prefix', async () => {
  const { mergeSecondaryPhysics } = await import('../tools/wardrobe/assemble.mjs');
  const doc = (n, extra = {}) => ({ version: 1, model: 'kawaii-physics-chain-approximation', units: 'unreal-centimeters', status: 'found', physics: Array.from({ length: n }, (_, i) => ({ nodePrefix: '', chains: [{ id: i }] })), skipped: [], ...extra });
  const merged = mergeSecondaryPhysics([{ prefix: '', doc: doc(1, { usage: { actors: 1 } }) }, { prefix: 'parts__0__', doc: null }, { prefix: 'parts__1__', doc: doc(2) }]);
  assert.deepEqual(merged.physics.map(e => e.nodePrefix), ['', 'parts__1__', 'parts__1__']);
  assert.equal(merged.status, 'found'); assert.deepEqual(merged.usage, { actors: 1 });
  assert.equal(mergeSecondaryPhysics([{ prefix: '', doc: null }]), null);
});
