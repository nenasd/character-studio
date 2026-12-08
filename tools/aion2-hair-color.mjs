const hairMaster = '/Game/Material/Chr/MM/Hair/CMM_Hair.CMM_Hair';
export const aion2HairMaster = slot => slot.parentChain?.includes(hairMaster);

export function bindAion2HairColor(doc, slot, materials, row) {
  if (!aion2HairMaster(slot)) return;
  const parameters = new Map((slot.materialState?.parameters ?? []).filter(p => p.association === 'GlobalParameter').map(p => [p.name, p.value]));
  const root = parameters.get('RootColor'), tip = parameters.get('TipColor');
  if (![root, tip].every(value => Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(Number.isFinite))) return;
  const sections = (doc.meshes ?? []).flatMap(mesh => mesh.primitives ?? []).filter(p => materials.includes(doc.materials[p.material]));
  const hasStrandUv = accessor => accessor?.type === 'VEC2' && accessor.min?.[1] < 0.2 && accessor.max?.[1] > 0.8;
  if (!sections.length || !sections.every(section => hasStrandUv(doc.accessors?.[section.attributes.TEXCOORD_1]))) return;

  const gain = parameters.get('OpacityNear'), power = parameters.get('OpacityPowNear');
  if (!Number.isFinite(gain) || gain <= 0 || !Number.isFinite(power) || power <= 0) return;
  for (const material of materials) {
    const alpha = material.extras?.studioSurface?.alphaMask, nodes = alpha?.program?.nodes ?? [];
    const [sample, ...others] = nodes.filter(node => node.op === 'sample');
    const directUv = (index, component) => nodes[index]?.op === 'uv' && nodes[index].channel === 0 && nodes[index].component === component;
    if (!sample || others.length || sample.component !== 1 || !directUv(sample.u, 0) || !directUv(sample.v, 1)) continue;
    const mask = alpha.textures[sample.sampler];
    if (!Number.isInteger(mask?.index) || mask.srgb !== false || !Number.isFinite(alpha.cutoff)) continue;
    material.extras.studioAion2Colors = { kind: 'hair', version: 1, mask: { index: mask.index }, root: root.slice(0, 3), tip: tip.slice(0, 3), cutoff: alpha.cutoff, gain, power };
    row.materialState.applied.hairColorCustomization = { model: 'source-strand-uv-and-coverage-approximation', strandUv: 1, maskUv: 0 };
  }
}
