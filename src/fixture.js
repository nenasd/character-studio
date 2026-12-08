import * as THREE from 'three';

// Original diagnostic mannequin. Never presented as an extracted game asset.
export function makeFixture(prefix = 'Rig') {
  const root = new THREE.Group(); root.name = 'Diagnostic mannequin';
  const bones = [], byName = {};
  function bone(name, position, parent) {
    const b = new THREE.Bone(); b.name = `${prefix}_${name}`; b.position.set(...position);
    (parent ?? root).add(b); bones.push(b); byName[name] = b; return b;
  }
  const hips = bone('Hips', [0, 1.05, 0]);
  const chest = bone('Chest', [0, .42, 0], hips);
  const head = bone('Head', [0, .36, 0], chest);
  const hair = bone('Hair', [0, .15, -.12], head);
  const la = bone('UpperArm_L', [.3, .18, 0], chest);
  const lf = bone('ForeArm_L', [.3, 0, 0], la);
  bone('Hand_L', [.28, 0, 0], lf);
  const ra = bone('UpperArm_R', [-.3, .18, 0], chest);
  const rf = bone('ForeArm_R', [-.3, 0, 0], ra);
  bone('Hand_R', [-.28, 0, 0], rf);
  const ll = bone('Thigh_L', [.15, -.08, 0], hips);
  const lk = bone('Shin_L', [0, -.44, 0], ll); bone('Foot_L', [0, -.42, .08], lk);
  const rl = bone('Thigh_R', [-.15, -.08, 0], hips);
  const rk = bone('Shin_R', [0, -.44, 0], rl); bone('Foot_R', [0, -.42, .08], rk);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const material = new THREE.MeshStandardMaterial({ color: '#91bdb0', roughness: .58, metalness: .18 });
  function part(b, size, offset, color) {
    const geometry = new THREE.BoxGeometry(...size);
    const point = b.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(...offset));
    geometry.translate(...point.toArray());
    const count = geometry.attributes.position.count, weights = [], indices = [];
    for (let i = 0; i < count; i++) { indices.push(bones.indexOf(b), 0, 0, 0); weights.push(1, 0, 0, 0); }
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
    const mat = material.clone(); if (color) mat.color.set(color);
    const mesh = new THREE.SkinnedMesh(geometry, mat); mesh.name = b.name + '_mesh'; root.add(mesh); mesh.bind(skeleton); mesh.castShadow = true;
  }
  part(hips, [.37, .25, .25], [0, .05, 0]); part(chest, [.48, .48, .27], [0, -.05, 0]);
  part(head, [.29, .3, .28], [0, .05, 0], '#e2cfb3'); part(hair, [.25, .34, .1], [0, -.12, -.06], '#394b61');
  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? 1 : -1;
    part(byName['UpperArm_' + side], [.3, .14, .16], [.15 * sign, 0, 0]);
    part(byName['ForeArm_' + side], [.27, .12, .14], [.135 * sign, 0, 0]);
    part(byName['Hand_' + side], [.12, .15, .16], [.04 * sign, 0, 0], '#e2cfb3');
    part(byName['Thigh_' + side], [.18, .43, .2], [0, -.215, 0], '#587b84');
    part(byName['Shin_' + side], [.15, .4, .18], [0, -.2, 0]);
    part(byName['Foot_' + side], [.18, .12, .32], [0, -.03, .08], '#344650');
  }
  const times = [0, .25, .5, .75, 1];
  const track = (name, axis, angles) => new THREE.QuaternionKeyframeTrack(`${byName[name].name}.quaternion`, times, angles.flatMap(a => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis), a).toArray()));
  const clips = [
    new THREE.AnimationClip('Walk · 샘플 걷기', 1, [track('Thigh_L', [1, 0, 0], [0, .6, 0, -.6, 0]), track('Thigh_R', [1, 0, 0], [0, -.6, 0, .6, 0]), track('Shin_L', [1, 0, 0], [0, -.2, -.7, 0, 0]), track('UpperArm_L', [0, 0, 1], [-1.2, -.8, -1.2, -1.5, -1.2]), track('UpperArm_R', [0, 0, 1], [1.2, 1.5, 1.2, .8, 1.2]), track('Head', [0, 0, 1], [0, .06, 0, -.06, 0])]),
    new THREE.AnimationClip('Attack · 샘플 공격', 1, [track('UpperArm_R', [0, 0, 1], [1.2, .2, -1.6, 1.3, 1.2]), track('Chest', [0, 1, 0], [0, -.45, .65, .2, 0]), track('Head', [0, 0, 1], [0, -.2, .25, 0, 0])]),
    new THREE.AnimationClip('Emote · 샘플 인사', 1, [track('UpperArm_L', [0, 0, 1], [0, .9, 1.3, .9, 0]), track('ForeArm_L', [0, 0, 1], [0, .5, 1, .5, 0]), track('Head', [0, 0, 1], [0, .15, -.15, .15, 0])])
  ];
  root.animations = clips;
  return { root, clips };
}
