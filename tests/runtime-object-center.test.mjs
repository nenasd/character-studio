import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { assignRuntimeObjectCenters } from '../src/core/source-runtime-surface.js';

const box = (min, max) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...min, ...max], 3)); return g; };
const planned = () => { const m = new THREE.MeshStandardMaterial(); m.studioRuntimePlans = [{ scope: 'base', objectCenter: true }, { scope: 'mask' }]; m.userData.studioStaticMapReleased = true; m.userData.studioReleasedMap = new THREE.Texture(); return m; };
const component = id => { const g = new THREE.Group(); g.userData.sourceComponentInstance = id; return g; };

test('object centre is the bounds centre of every mesh of the source component, in the material mesh space', () => {
  const scene = new THREE.Group(), head = component('head'), body = component('body'), m = planned();
  head.position.set(0, 10, 0); scene.add(head, body);
  const face = new THREE.Mesh(box([-1, 0, -1], [1, 2, 1]), m), eye = new THREE.Mesh(box([0, 2, 0], [1, 4, 1]), new THREE.MeshStandardMaterial());
  head.add(face, eye); body.add(new THREE.Mesh(box([-50, -50, -50], [50, 50, 50]), new THREE.MeshStandardMaterial()));
  assignRuntimeObjectCenters(scene);
  assert.deepEqual(m.userData.studioRuntimeObjectCenter.value.toArray(), [0, 2, 0]);
  assert.equal(m.studioRuntimePlans.length, 2);
});

test('a material on two components has no single centre: its centre plans drop and the static map returns', () => {
  const scene = new THREE.Group(), a = component('a'), b = component('b'), m = planned(), map = m.userData.studioReleasedMap;
  scene.add(a, b); a.add(new THREE.Mesh(box([0, 0, 0], [1, 1, 1]), m)); b.add(new THREE.Mesh(box([5, 5, 5], [6, 6, 6]), m));
  assignRuntimeObjectCenters(scene);
  assert.deepEqual(m.studioRuntimePlans, [{ scope: 'mask' }]);
  assert.equal(m.map, map); assert.equal(m.userData.studioRuntimeObjectCenterDropped, 'material-on-several-components-or-spaces');
});
