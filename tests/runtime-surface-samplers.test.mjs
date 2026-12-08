import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh, BufferGeometry, MeshStandardMaterial, Texture, ShaderLib } from 'three';
import { prepareRuntimeSurfaces, applyRuntimeSurfaces } from '../src/core/source-runtime-surface.js';
import { applySourceSurfaces } from '../src/core/source-surface.js';

function config(maskBinding = { index: 3, srgb: false }) {
  const program = {
    version: 2, uvOrigin: 'top-left',
    nodes: [{ op: 'constant', value: .5 }, { op: 'sample', sampler: 0, component: 3, u: 0, v: 0 }],
    outputs: [1, 1, 1]
  };
  return { version: 1,
    baseColor: { program, textures: [{ index: 3, srgb: false }] },
    alphaMask: { program: { ...program, outputs: [1] }, textures: [maskBinding], cutoff: .333 }
  };
}

test('colour and coverage sharing a source texture use one loaded texture and one shader sampler', async () => {
  const m = new MeshStandardMaterial(), loads = [];
  const plans = await prepareRuntimeSurfaces(m, config(), async binding => { loads.push(binding); return new Texture(); });
  assert.equal(loads.length, 1);
  assert.equal(plans[0].samplerUniforms[0].name, plans[1].samplerUniforms[0].name);
  const shader = { uniforms: {}, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.standard.fragmentShader };
  applyRuntimeSurfaces(shader, m, '');
  assert.equal((shader.fragmentShader.match(/uniform sampler2D studioBaseMap0;/g) ?? []).length, 1);
  assert.equal((shader.fragmentShader.match(/texture2D\(studioBaseMap0,/g) ?? []).length, 2);
  assert.deepEqual(m.userData.studioRuntimeCompiled.samplers, ['studioBaseMap0']);
  assert.equal(shader.uniforms.studioBaseMap0.value, m.studioBaseMap0);
});

test('different colour spaces, texture indices and texture transforms retain distinct samplers', async () => {
  for (const binding of [
    { index: 3, srgb: true },
    { index: 4, srgb: false },
    { index: 3, srgb: false, extensions: { KHR_texture_transform: { offset: [.1, 0] } } }
  ]) {
    const plans = await prepareRuntimeSurfaces(new MeshStandardMaterial(), config(binding), async () => new Texture());
    assert.notEqual(plans[0].samplerUniforms[0].name, plans[1].samplerUniforms[0].name);
  }
});

test('material shader cache keys distinguish shared and separate cross-role bindings', async () => {
  const keys = [];
  for (const binding of [{ index: 3, srgb: false }, { index: 4, srgb: false }]) {
    const m = new MeshStandardMaterial();
    m.userData.studioSurface = config(binding);
    const scene = new Group();
    scene.add(new Mesh(new BufferGeometry(), m));
    await applySourceSurfaces({ scene, parser: { json: { textures: Array(5) }, getDependency: async () => new Texture() } });
    keys.push(m.customProgramCacheKey());
  }
  assert.notEqual(keys[0], keys[1]);
});
