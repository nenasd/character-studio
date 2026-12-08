// First-frame preparation: programs compile against the real render target, textures upload a few per frame,
// the model is hidden only while preparing, and every failure still reveals the model.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { prepareFirstFrame, materialTextures, modelTextures } from '../src/core/first-frame-prep.js';

function model() {
  const map = new THREE.Texture(), normal = new THREE.Texture(), custom = new THREE.Texture(), shared = map;
  const a = new THREE.MeshStandardMaterial({ map, normalMap: normal });
  a.studioSurfaceUniforms = { studioSample0: { value: custom }, studioScale: { value: 2 } };
  const b = new THREE.MeshStandardMaterial({ map: shared });
  const root = new THREE.Group();
  root.add(new THREE.Mesh(new THREE.BoxGeometry(), a), new THREE.Mesh(new THREE.BoxGeometry(), [a, b]));
  return { root, textures: [map, normal, custom] };
}

function fakeRenderer({ compile = () => Promise.resolve(), initTexture = () => {} } = {}) {
  const log = [];let target = null;
  return {
    log, info: { programs: [1, 2] },
    getRenderTarget: () => target,
    setRenderTarget: t => { log.push(['target', t]); target = t; },
    compileAsync: (object, camera, scene) => { log.push(['compile', target, object, scene]); return compile(); },
    initTexture: texture => { log.push(['upload', texture]); initTexture(texture); }
  };
}

test('collects map slots and viewer uniform textures once', () => {
  const { root, textures } = model();
  assert.deepEqual(new Set(modelTextures(root)), new Set(textures));
  assert.equal(materialTextures(null).size, 0);
});

test('compiles under the scene render target, restores it, uploads every texture and reveals the model', async () => {
  const { root, textures } = model(), scene = new THREE.Scene(), hdr = { name: 'hdr' }, renderer = fakeRenderer();
  let shownDuring = null, frames = 0;
  const stats = await prepareFirstFrame({ renderer, scene, camera: new THREE.PerspectiveCamera(), model: root, target: () => hdr, frameBudgetMs: -1,
    frame: async () => { frames++; shownDuring ??= root.visible; } });
  const compile = renderer.log.find(e => e[0] === 'compile');
  assert.equal(compile[1], hdr, 'programs are built for the target the frame renders into');
  assert.equal(compile[2], root); assert.equal(compile[3], scene, 'scene lights decide the program variant');
  assert.equal(renderer.getRenderTarget(), null, 'previous render target restored');
  assert.deepEqual(new Set(renderer.log.filter(e => e[0] === 'upload').map(e => e[1])), new Set(textures));
  assert.equal(stats.uploaded, 3); assert.equal(stats.error, null);
  assert.ok(frames >= 1, 'uploads are spread across frames'); assert.equal(shownDuring, false, 'hidden while preparing');
  assert.equal(root.visible, true);
});

test('a failure or a replaced model never leaves the current model hidden', async () => {
  const { root } = model();
  const failing = fakeRenderer({ initTexture: () => { throw Error('upload failed'); } });
  const stats = await prepareFirstFrame({ renderer: failing, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), model: root });
  assert.match(stats.error, /upload failed/); assert.equal(root.visible, true);
  const slow = fakeRenderer({ compile: () => new Promise(() => {}) });
  const timed = await prepareFirstFrame({ renderer: slow, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), model: root, compileTimeoutMs: 5 });
  assert.equal(timed.stopped, 'compile-timeout'); assert.equal(timed.uploaded, 3); assert.equal(root.visible, true);
  let live = true; const replaced = await prepareFirstFrame({ renderer: fakeRenderer({ compile: async () => { live = false; } }), scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), model: root, current: () => live });
  assert.equal(replaced.stopped, 'model-replaced'); assert.equal(replaced.uploaded, 0);
});
