import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installCameraKeys, isEditableTarget, moveIntent, moveSpeed } from '../src/camera-keys.js';

function fakeTarget() {
  const handlers = {};
  return { handlers, addEventListener: (t, f) => { handlers[t] = f; }, removeEventListener: t => { delete handlers[t]; } };
}
const key = (code, extra = {}) => ({ code, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, target: null, preventDefault() {}, ...extra });

test('입력 필드에서는 이동 키를 가로채지 않는다', () => {
  assert.equal(isEditableTarget({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isEditableTarget({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(isEditableTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isEditableTarget({ tagName: 'CANVAS' }), false);
});

test('반대 방향 키는 상쇄되고 속도는 거리에 비례한다', () => {
  assert.deepEqual(moveIntent(new Set(['KeyW', 'KeyS', 'KeyD'])), [1, 0, 0]);
  assert.equal(moveSpeed(10, true), moveSpeed(10, false) * 3);
  assert.ok(moveSpeed(0, false) > 0);
});

test('W는 카메라와 궤도 중심을 함께 수평 전방으로 옮긴다', () => {
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 2, 5);
  const orbit = { enabled: true, target: new THREE.Vector3(0, 1, 0) };
  camera.lookAt(orbit.target); camera.updateMatrixWorld();
  const target = fakeTarget();
  const keys = installCameraKeys({ THREE, camera, orbit, target });
  target.handlers.keydown(key('KeyW'));
  const offset = camera.position.clone().sub(orbit.target);
  assert.equal(keys.update(0.1), true);
  assert.ok(camera.position.z < 5);
  assert.equal(camera.position.y, 2);
  assert.ok(camera.position.clone().sub(orbit.target).distanceTo(offset) < 1e-9);
  target.handlers.keyup(key('KeyW'));
  assert.equal(keys.update(0.1), false);
  target.handlers.keydown(key('KeyW', { target: { tagName: 'INPUT', type: 'text' } }));
  assert.equal(keys.update(0.1), false);
});
