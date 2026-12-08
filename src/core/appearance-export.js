import {
  BufferAttribute, Matrix3, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Skeleton, Vector3, Vector4,
} from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';

function neutralModel(rig, modelRoot) {
  const pose = rig.transforms.map(node => [node.position.clone(), node.quaternion.clone(), node.scale.clone()]);
  try {
    rig.restoreBase();
    rig.bodyPreview?.apply();
    rig.root.updateMatrixWorld(true);
    return cloneSkeleton(modelRoot);
  } finally {
    rig.transforms.forEach((node, index) => {
      node.position.copy(pose[index][0]);
      node.quaternion.copy(pose[index][1]);
      node.scale.copy(pose[index][2]);
    });
    rig.root.updateMatrixWorld(true);
  }
}

const availableTexture = texture => texture?.image && texture.image.width !== 0 && texture.image.height !== 0 ? texture : null;

function portableMaterial(source) {
  const props = {
    name: source.name, color: source.color ?? 0xffffff, opacity: source.opacity,
    transparent: source.transparent, alphaTest: source.alphaTest, side: source.side,
    map: availableTexture(source.map) ?? availableTexture(source.userData.studioReleasedMap),
    vertexColors: source.vertexColors,
  };
  if (source.isMeshBasicMaterial) return new MeshBasicMaterial(props);
  const material = new MeshStandardMaterial({
    ...props, metalness: source.metalness ?? 0, roughness: source.roughness ?? 1,
    metalnessMap: source.metalnessMap ?? null, roughnessMap: source.roughnessMap ?? null,
    normalMap: availableTexture(source.normalMap) ?? availableTexture(source.userData.studioReleasedNormalMap),
    aoMap: source.aoMap ?? null, aoMapIntensity: source.aoMapIntensity ?? 1,
    emissive: source.emissive ?? 0x000000, emissiveMap: source.emissiveMap ?? null, emissiveIntensity: source.emissiveIntensity ?? 1,
  });
  if (source.normalScale) material.normalScale.copy(source.normalScale);
  return material;
}

// Bake the evaluated shape into the mesh's local coordinates, then bind the
// same joint indices and weights to the adjusted skeleton's new rest pose.
function bakeSkin(mesh) {
  const geometry = mesh.geometry, positions = geometry.getAttribute('position');
  const joints = geometry.getAttribute('skinIndex'), weights = geometry.getAttribute('skinWeight');
  const normals = geometry.getAttribute('normal'), tangents = geometry.getAttribute('tangent');
  const boneTransforms = mesh.skeleton.bones.map((bone, index) => new Matrix4()
    .multiplyMatrices(mesh.bindMatrixInverse, bone.matrixWorld)
    .multiply(mesh.skeleton.boneInverses[index]).multiply(mesh.bindMatrix));
  const position = new BufferAttribute(new Float32Array(positions.count * 3), 3);
  const normal = normals && new BufferAttribute(new Float32Array(normals.count * 3), 3);
  const tangent = tangents && new BufferAttribute(new Float32Array(tangents.count * 4), 4);
  const morphs = ['position', 'normal'].flatMap(kind => (geometry.morphAttributes[kind] ?? []).map(source => {
    const output = new BufferAttribute(new Float32Array(source.count * 3), 3);
    output.name = source.name;
    return { kind, source, output };
  }));
  const matrix = new Matrix4(), linear = new Matrix3(), value = new Vector3();
  const indices = new Vector4(), influences = new Vector4();
  const bindInverse = mesh.bindMatrixInverse.elements;

  for (let index = 0; index < positions.count; index++) {
    indices.fromBufferAttribute(joints, index);
    influences.fromBufferAttribute(weights, index);
    const elements = matrix.elements;
    elements.fill(0);
    let sum = 0;
    for (let slot = 0; slot < 4; slot++) {
      const weight = influences.getComponent(slot);
      if (!weight) continue;
      const bone = boneTransforms[indices.getComponent(slot)].elements;
      for (let component = 0; component < 16; component++) elements[component] += weight * bone[component];
      sum += weight;
    }
    // The final bind inverse applies once, including when stored weights round away from 1.
    for (let axis = 12; axis <= 14; axis++) elements[axis] += (1 - sum) * bindInverse[axis];
    elements[15] = 1;
    linear.setFromMatrix4(matrix);
    value.fromBufferAttribute(positions, index).applyMatrix4(matrix);
    position.setXYZ(index, value.x, value.y, value.z);
    let normalLength = 1;
    if (normal) {
      value.fromBufferAttribute(normals, index).applyMatrix3(linear);
      normalLength = value.length() || 1;
      value.divideScalar(normalLength);
      normal.setXYZ(index, value.x, value.y, value.z);
    }
    if (tangent) {
      value.fromBufferAttribute(tangents, index).applyMatrix3(linear).normalize();
      tangent.setXYZW(index, value.x, value.y, value.z, tangents.getW(index));
    }
    for (const { kind, source, output } of morphs) {
      value.fromBufferAttribute(source, index);
      if (kind === 'normal') value.applyMatrix3(linear).divideScalar(normalLength);
      else if (geometry.morphTargetsRelative) value.applyMatrix3(linear);
      else value.applyMatrix4(matrix);
      output.setXYZ(index, value.x, value.y, value.z);
    }
  }
  geometry.setAttribute('position', position);
  if (normal) geometry.setAttribute('normal', normal);
  if (tangent) geometry.setAttribute('tangent', tangent);
  for (const kind of ['position', 'normal']) {
    if (geometry.morphAttributes[kind]) geometry.morphAttributes[kind] = morphs.filter(morph => morph.kind === kind).map(morph => morph.output);
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  mesh.bind(new Skeleton(mesh.skeleton.bones), mesh.matrixWorld);
}

const visibleMaterial = material => material?.visible === true && material.colorWrite !== false;

export function captureAppearance(rig, name, modelRoot = rig.root) {
  const root = neutralModel(rig, modelRoot), materials = new Map(), geometries = [];
  const body = rig.bodyPreview;
  const materialFor = source => {
    if (!materials.has(source)) materials.set(source, portableMaterial(source));
    return materials.get(source);
  };
  let meshes = 0;
  function visit(node, parentVisible = true) {
    const visible = parentVisible && node.visible && !node.userData.studioOutline;
    node.userData = {};
    if (node.isMesh) {
      const source = node.material;
      const groups = Array.isArray(source) ? node.geometry.groups.filter(group => visibleMaterial(source[group.materialIndex])) : null;
      if (visible && (groups ? groups.length > 0 : visibleMaterial(source))) {
        meshes++;
        const hair = !groups && rig.appearanceColors?.exportHair(source);
        if (node.isSkinnedMesh || groups || hair) {
          node.geometry = node.geometry.clone();
          geometries.push(node.geometry);
        }
        if (groups) {
          // Compact slots because the exporter builds a material for every visible primitive.
          node.material = groups.map(group => materialFor(source[group.materialIndex]));
          node.geometry.groups = groups.map((group, materialIndex) => ({ ...group, materialIndex }));
        } else {
          node.material = materialFor(hair?.material ?? source);
          hair?.applyColors(node.geometry);
        }
        if (node.isSkinnedMesh) bakeSkin(node);
      } else {
        // Keep transforms and bones so skins that reference this subtree remain valid.
        node.isMesh = false;
        node.isSkinnedMesh = false;
      }
    }
    for (const child of node.children) visit(child, visible);
  }
  const dispose = () => {
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials.values()) material.dispose();
  };
  try {
    root.updateMatrixWorld(true);
    visit(root);
    if (!meshes) throw Error('내보낼 수 있는 표시 모델이 없습니다.');
    root.name = name;
    root.userData.studioAppearance = {
      version: 1, pose: 'neutral', bodyShapeApplied: body?.enabled ?? false, bodySliders: body?.values ?? null,
    };
    return { root, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

export async function exportAppearanceGlb(rig, name, modelRoot = rig.root) {
  const { root, dispose } = captureAppearance(rig, name, modelRoot);
  try {
    return await new GLTFExporter().parseAsync(root, { binary: true, trs: true, onlyVisible: false });
  } finally { dispose(); }
}
