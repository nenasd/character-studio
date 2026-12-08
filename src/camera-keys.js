// WASD(+Q/E) 키로 카메라와 궤도 중심을 함께 평행 이동한다. 마우스 궤도 조작은 그대로 유지된다.
// 한글 입력 상태에서도 동작하도록 event.key 대신 물리 키(event.code)를 쓴다.
const MOVE_KEYS = {
  KeyW: [0, 0, 1], KeyS: [0, 0, -1], KeyA: [-1, 0, 0], KeyD: [1, 0, 0], KeyE: [0, 1, 0], KeyQ: [0, -1, 0],
};

export function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  if (target.isContentEditable) return true;
  const tag = String(target.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  const type = String(target.type ?? 'text').toLowerCase();
  return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
}

// 눌린 키 집합 → 카메라 기준 이동 벡터 [오른쪽, 위, 앞] (정규화 전).
export function moveIntent(pressed) {
  const v = [0, 0, 0];
  for (const code of pressed) { const m = MOVE_KEYS[code]; if (m) for (let i = 0; i < 3; i++) v[i] += m[i]; }
  return v;
}

// 모델 크기가 게임마다 달라서 궤도 거리에 비례한 속도(초당 거리의 0.8배)를 쓴다.
export function moveSpeed(distance, fast) {
  return Math.max(distance, 0.05) * 0.8 * (fast ? 3 : 1);
}

export function installCameraKeys({ THREE, camera, orbit, target = window }) {
  const pressed = new Set();
  let fast = false;
  const forward = new THREE.Vector3(), right = new THREE.Vector3(), step = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const onDown = event => {
    fast = event.shiftKey;
    if (!(event.code in MOVE_KEYS) || event.ctrlKey || event.altKey || event.metaKey || isEditableTarget(event.target)) return;
    pressed.add(event.code); event.preventDefault();
  };
  const onUp = event => { fast = event.shiftKey; pressed.delete(event.code); };
  const clear = () => pressed.clear();
  target.addEventListener('keydown', onDown);
  target.addEventListener('keyup', onUp);
  target.addEventListener('blur', clear);
  return {
    update(dt) {
      if (!pressed.size || !orbit.enabled) return false;
      const [x, y, z] = moveIntent(pressed);
      if (!x && !y && !z) return false;
      camera.getWorldDirection(forward); forward.y = 0;
      if (forward.lengthSq() < 1e-8) forward.set(0, 0, -1).applyQuaternion(camera.quaternion).setY(0);
      if (forward.lengthSq() < 1e-8) forward.set(0, 0, -1);
      forward.normalize(); right.crossVectors(forward, up).normalize();
      step.set(0, 0, 0).addScaledVector(right, x).addScaledVector(up, y).addScaledVector(forward, z);
      if (step.lengthSq() === 0) return false;
      step.normalize().multiplyScalar(moveSpeed(camera.position.distanceTo(orbit.target), fast) * dt);
      camera.position.add(step); orbit.target.add(step);
      return true;
    },
    dispose() { target.removeEventListener('keydown', onDown); target.removeEventListener('keyup', onUp); target.removeEventListener('blur', clear); clear(); },
  };
}
