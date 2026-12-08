import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Bone, BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial,
  Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3,
} from 'three';
import { captureAppearance, exportAppearanceGlb } from '../src/core/appearance-export.js';
import { createAion2AppearanceColors, fillHairGradient, recolorEyeMap } from '../src/core/aion2-appearance-colors.js';
import { RigController } from '../src/core/rig.js';

function fixture() {
  const root = new Group(), bone = new Bone();
  root.add(bone);
  bone.name = 'BodyJoint';
  const geometry = new BufferGeometry();
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('position', new Float32BufferAttribute([1, 0, 0, 2, 0, 0, 2, 1, 0, 1, 1, 0], 3));
  geometry.setAttribute('normal', new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Array(16).fill(0), 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  geometry.morphAttributes.position = [new Float32BufferAttribute([0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 3)];
  geometry.morphTargetsRelative = true;
  geometry.addGroup(0, 3, 0);
  geometry.addGroup(3, 3, 1);
  const shown = new MeshStandardMaterial({ name: 'cloth' }), hidden = new MeshStandardMaterial({ visible: false });
  for (const name of ['Body', 'Outfit']) {
    const mesh = new SkinnedMesh(geometry, [shown, hidden]);
    mesh.name = name;
    mesh.morphTargetDictionary = { Jaw: 0 };
    mesh.morphTargetInfluences[0] = 0.5;
    root.add(mesh);
    mesh.bind(new Skeleton([bone]));
  }
  const rig = new RigController(root);
  rig.bodyPreview = { enabled: true, values: { Height: 2 }, apply: () => { bone.scale.x = 2; } };
  bone.position.x = 7;
  root.updateMatrixWorld(true);
  return { rig, bone, geometry, shown };
}

test('appearance bakes neutral body and clothing, preserves skin and morphs, and leaves the viewer intact', () => {
  const { rig, bone, geometry, shown } = fixture();
  const capture = captureAppearance(rig, 'LF');
  try {
    for (const name of ['Body', 'Outfit']) {
      const mesh = capture.root.getObjectByName(name);
      assert.equal(mesh.geometry.attributes.position.getX(0), 2);
      assert.equal(mesh.geometry.attributes.skinWeight.getX(0), 1);
      assert.equal(mesh.geometry.morphAttributes.position[0].getX(0), 1);
      assert.equal(mesh.getVertexPosition(0, new Vector3()).x, 2.5);
      assert.deepEqual(mesh.geometry.groups, [{ start: 0, count: 3, materialIndex: 0 }]);
      assert.notEqual(mesh.material[0], shown);
    }
    assert.equal(capture.root.userData.studioAppearance.bodySliders.Height, 2);
    assert.equal(bone.position.x, 7);
    assert.equal(geometry.attributes.position.getX(0), 1);
    assert.equal(geometry.groups.length, 2);
  } finally { capture.dispose(); }
});

test('GLB contains distinct skinned meshes, saved slider values and visible primitives only', async () => {
  const { rig } = fixture();
  const previous = globalThis.FileReader;
  // GLTFExporter uses FileReader to combine binary chunks in browsers.
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then(bytes => { this.result = bytes; this.onloadend(); });
    }
  };
  let glb;
  try { glb = await exportAppearanceGlb(rig, 'LF'); }
  finally { globalThis.FileReader = previous; }
  const header = new DataView(glb);
  assert.equal(header.getUint32(0, true), 0x46546c67);
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, header.getUint32(12, true))));
  assert.deepEqual(doc.nodes.filter(node => node.skin !== undefined).map(node => node.name), ['Body', 'Outfit']);
  assert.equal(doc.nodes.find(node => node.name === 'LF').extras.studioAppearance.bodySliders.Height, 2);
  assert.equal(doc.skins.length, 2);
  assert.ok(doc.meshes.every(mesh => mesh.primitives.length === 1 && mesh.extras.targetNames[0] === 'Jaw'));
});

test('export uses original scene units without the viewer centering transform', () => {
  const { rig, bone } = fixture();
  bone.position.x = 0;
  const model = rig.root, viewer = new Group();
  viewer.scale.setScalar(3);
  viewer.position.set(-4, 5, 6);
  viewer.add(model);
  const wrapped = new RigController(viewer);
  wrapped.bodyPreview = rig.bodyPreview;
  const capture = captureAppearance(wrapped, 'LF', model);
  try {
    assert.deepEqual(capture.root.scale.toArray(), [1, 1, 1]);
    assert.deepEqual(capture.root.position.toArray(), [0, 0, 0]);
    assert.equal(capture.root.getObjectByName('Body').geometry.attributes.position.getX(0), 2);
    assert.deepEqual(viewer.scale.toArray(), [3, 3, 3]);
  } finally { capture.dispose(); }
});

test('hair vertex colors follow the strand UV from root to tip', () => {
  const uv = new Float32BufferAttribute([1, 0, 0.5, 0.5, 0, 1], 2);
  const color = new Float32BufferAttribute(new Float32Array(9), 3);
  fillHairGradient(color, uv, [1, 0, 0], [0, 0, 1]);
  assert.deepEqual([...color.array], [1, 0, 0, 0.5, 0, 0.5, 0, 0, 1]);
});

test('live dye changes only hair color parameters and restores their cooked values', () => {
  const geometry = new BufferGeometry();
  geometry.setAttribute('uv', new Float32BufferAttribute([0, 0], 2));
  geometry.setAttribute('uv1', new Float32BufferAttribute([0, 1], 2));
  const material = new MeshStandardMaterial();
  const parameters = {};
  for (const key of ['RootColor', 'TipColor']) for (const c of 'RGB') parameters[key + '_' + c] = { value: 0.1, defaultValue: 0.1 };
  const opacity = { value: 0.7, defaultValue: 0.7 };
  parameters.OpacityNear = opacity;
  material.userData.studioRuntimeParameters = parameters;
  material.userData.studioAion2Colors = { version: 1, kind: 'hair', root: [0.1, 0.1, 0.1], tip: [0.1, 0.1, 0.1], cutoff: 0.333, gain: 0.7, power: 0.5 };
  material.studioColorMask = { image: {} };
  const mesh = new Mesh(geometry, material), colors = createAion2AppearanceColors(mesh);
  const shader = material.onBeforeCompile;
  colors.set('hairRoot', '#ff0000');
  assert.equal(mesh.geometry, geometry);
  assert.equal(mesh.material, material);
  assert.equal(material.onBeforeCompile, shader);
  assert.deepEqual([parameters.RootColor_R.value, parameters.RootColor_G.value, parameters.RootColor_B.value], [1, 0, 0]);
  assert.equal(parameters.TipColor_R.value, 0.1);
  assert.equal(opacity.value, 0.7);
  colors.restore();
  assert.equal(parameters.RootColor_R.value, 0.1);
});

test('portable eye colors keep the iris, pupil and sclera masks independent', () => {
  const mask = Uint8Array.of(64, 0, 0, 255, 0, 0, 255, 255, 0, 0, 0, 255,
    0, 0, 0, 255, 0, 0, 0, 255, 255, 0, 0, 255);
  const pixels = new Uint8Array(12);
  recolorEyeMap(pixels, mask, { mid: [1, 0, 0], edge: [0, 0, 0], pupil: [0, 0, 1], sclera: [1, 1, 1] });
  assert.deepEqual([...pixels], [255, 0, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
});
