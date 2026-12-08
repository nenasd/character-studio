import { Matrix4, Quaternion, Vector3 } from 'three';
import path from 'node:path';
import {skinUsage} from './gltf-skin-usage.mjs';
const copy = value => structuredClone(value);
function jointMap(doc,indices=null) {
  const map = new Map();
  for (const i of new Set(indices??(doc.skins ?? []).flatMap(s => s.joints))) {
    const name = indices?(doc.nodes[i].extras?.sourceNodeName??doc.nodes[i].name):doc.nodes[i].name; if (map.has(name)) throw new Error('Ambiguous source bone: ' + name); map.set(name, i);
  }
  return map;
}
function worldMatrices(doc) {
  const parents = new Map(), worlds = new Map(), visiting = new Set();
  doc.nodes.forEach((n, i) => (n.children ?? []).forEach(c => { if (parents.has(c)) throw new Error('Multiple source node parents'); parents.set(c, i); }));
  function world(i) {
    if (worlds.has(i)) return worlds.get(i); if (visiting.has(i)) throw new Error('Cyclic source hierarchy'); visiting.add(i);
    const n = doc.nodes[i]; const local = n.matrix ? new Matrix4().fromArray(n.matrix) : new Matrix4().compose(new Vector3(...(n.translation ?? [0, 0, 0])), new Quaternion(...(n.rotation ?? [0, 0, 0, 1])), new Vector3(...(n.scale ?? [1, 1, 1])));
    const result = parents.has(i) ? world(parents.get(i)).clone().multiply(local) : local;
    visiting.delete(i); worlds.set(i, result); return result;
  }
  doc.nodes.forEach((_, i) => world(i)); return worlds;
}
export function registerPrimaryInstance(doc,id){
 if(!id||(doc.extras?.characterStudioInstances&&Object.hasOwn(doc.extras.characterStudioInstances,id)))throw Error('Invalid primary component identity');
 const roots=doc.scenes[doc.scene??0].nodes.slice(),node=doc.nodes.length;
 doc.nodes.push({name:'Source primary component',children:roots,extras:{sourceComponentInstance:id}});doc.scenes[doc.scene??0].nodes=[node];
 doc.extras??={};doc.extras.characterStudioInstances={[id]:{node,joints:[...new Set((doc.skins??[]).flatMap(s=>s.joints))]}};
}
export function mergePart(target, incoming, prefix, attachment = { kind: 'shared' }, {sourceBuffers}={}) {
  for(const transform of [attachment,...(attachment.chain??[])]){
    for(const [key,length] of [['translation',3],['rotation',4],['scale',3]])if(transform[key]!==undefined&&transform[key]!==null&&(!Array.isArray(transform[key])||transform[key].length!==length||!transform[key].every(Number.isFinite)))throw Error('Invalid source attachment transform: '+key);
    if(transform.rotation&&Math.hypot(...transform.rotation)<1e-8)throw Error('Invalid source attachment rotation');
  }
  const instances=target.extras?.characterStudioInstances;
  const owner=attachment.parentInstance&&instances&&Object.hasOwn(instances,attachment.parentInstance)?instances[attachment.parentInstance]:null;
  if(attachment.instanceId&&!attachment.parentInstance)throw Error('Missing component attachment parent identity');
  if(attachment.parentInstance&&!owner)throw Error('Missing component attachment parent: '+attachment.parentInstance);
  if(attachment.instanceId&&instances&&Object.hasOwn(instances,attachment.instanceId))throw Error('Duplicate component instance: '+attachment.instanceId);
  const primaryJoints = jointMap(target,owner?.joints), sourceJoints = jointMap(incoming), mapping = new Map();
  const usage=attachment.kind==='shared'?skinUsage(incoming,sourceBuffers):null;
  let restPoseDifferences=0;
  if (attachment.kind === 'shared') {
    const primaryWorld = worldMatrices(target), sourceWorld = worldMatrices(incoming);
    const parentsOf=doc=>new Map(doc.nodes.flatMap((n,i)=>(n.children??[]).map(c=>[c,i])));
    const primaryParents=parentsOf(target),sourceParents=parentsOf(incoming);
    const parentJoint=(doc,parents,joints,i)=>{let p=parents.get(i);while(p!==undefined){if(joints.has(p))return doc.nodes[p].extras?.sourceNodeName??doc.nodes[p].name;p=parents.get(p);}return null;};
    const primaryIndices=new Set(primaryJoints.values()),sourceIndices=new Set(sourceJoints.values());
    for (const [name, i] of sourceJoints) if (primaryJoints.has(name)) {
      const j = primaryJoints.get(name), a=primaryWorld.get(j).elements,b=sourceWorld.get(i).elements;
      if(!a.every(Number.isFinite)||!b.every(Number.isFinite))throw new Error('관절의 기준 포즈 값이 잘못됐습니다: '+name);
      if((!usage||usage.required.has(i))&&parentJoint(target,primaryParents,primaryIndices,j)!==parentJoint(incoming,sourceParents,sourceIndices,i))throw new Error('부품의 관절 계층이 다릅니다. 관절·소켓 연결이 필요합니다: '+name);
      if(a.some((v,k)=>Math.abs(v-b[k])>0.0001*Math.max(1,Math.abs(v),Math.abs(b[k]))))restPoseDifferences++;
      mapping.set(i, j);
    }
    if (!mapping.size) throw new Error('공유 관절이 없습니다. 부품을 연결할 관절·소켓을 선택하세요.');
    const parents = new Map(); incoming.nodes.forEach((n, i) => (n.children ?? []).forEach(c => parents.set(c, i)));
    for (const i of sourceJoints.values()) {
      if(usage&&!usage.required.has(i))continue;
      let parent = i; const seen = new Set();
      while (!mapping.has(parent) && parents.has(parent) && !seen.has(parent)) { seen.add(parent); parent = parents.get(parent); }
      if (!mapping.has(parent)) throw new Error('부품에 독립된 관절 루트가 있습니다. 관절·소켓 연결을 선택하세요.');
    }
  } else if (attachment.kind==='component'? !owner : (!['bone', 'socket'].includes(attachment.kind) || !primaryJoints.has(attachment.bone))) throw new Error('원본에 없는 부품 연결 관절입니다.');
  // Preserve every source joint, hierarchy and inverse bind matrix. Matching
  // names describe animation targets only; they never replace source joints.
  const poseSources=new Map([...mapping].map(([i,j])=>[i,target.nodes[j].extras?.characterStudioPoseSource??target.nodes[j].name]));
  mapping.clear();
  let next = target.nodes.length;
  incoming.nodes.forEach((_, i) => { if (!mapping.has(i)) mapping.set(i, next++); });
  for(const key of ['extensionsUsed','extensionsRequired'])if(incoming[key]?.length)target[key]=[...new Set([...(target[key]??[]),...incoming[key]])];
  const keys = ['buffers', 'bufferViews', 'accessors', 'materials', 'meshes', 'skins', 'images', 'textures', 'samplers'];
  const offset = Object.fromEntries(keys.map(k => { target[k] ??= []; return [k, target[k].length]; }));
  const uri = value => value?.startsWith('data:') ? value : path.posix.join(prefix, value);
  for (const b of incoming.buffers ?? []) target.buffers.push({ ...copy(b), ...(b.uri ? { uri: uri(b.uri) } : {}) });
  for (const v of incoming.bufferViews ?? []) target.bufferViews.push({ ...copy(v), buffer: v.buffer + offset.buffers });
  for (const a of incoming.accessors ?? []) {
    const value = copy(a); if (value.bufferView !== undefined) value.bufferView += offset.bufferViews;
    if (value.sparse) { value.sparse.indices.bufferView += offset.bufferViews; value.sparse.values.bufferView += offset.bufferViews; } target.accessors.push(value);
  }
  for (const i of incoming.images ?? []) target.images.push({ ...copy(i), ...(i.uri ? { uri: uri(i.uri) } : {}), ...(i.bufferView !== undefined ? { bufferView: i.bufferView + offset.bufferViews } : {}) });
  target.samplers.push(...copy(incoming.samplers ?? []));
  for (const t of incoming.textures ?? []) target.textures.push({ ...copy(t), ...(t.source !== undefined ? { source: t.source + offset.images } : {}), ...(t.sampler !== undefined ? { sampler: t.sampler + offset.samplers } : {}) });
  for (const m of incoming.materials ?? []) {
    const value = copy(m);
    if(Number.isInteger(value.extras?.studioAion2Colors?.mask?.index))value.extras.studioAion2Colors.mask.index+=offset.textures;
      for(const info of [value.extras?.studioSurface?.skin?.mask,value.extras?.studioSurface?.hair?.alphaTexture,value.extras?.studioSurface?.toon?.shadowMap,value.extras?.studioSurface?.toon?.lightMap,value.extras?.studioSurface?.toon?.skinMask,value.extras?.studioSurface?.skinRegion?.mask])if(info)info.index+=offset.textures;
    for (const slot of [value.normalTexture, value.occlusionTexture, value.emissiveTexture, value.pbrMetallicRoughness?.baseColorTexture, value.pbrMetallicRoughness?.metallicRoughnessTexture]) if (slot) slot.index += offset.textures;
    for(const [extension,data] of Object.entries(value.extensions??{}))if(extension.startsWith('KHR_materials_'))for(const [name,info] of Object.entries(data))if(name.endsWith('Texture')&&Number.isInteger(info?.index))info.index+=offset.textures;
    for(const c of value.extras?.studioOpacityPreview?.candidates??[])if(Number.isInteger(c.baseColorTexture?.index))c.baseColorTexture.index+=offset.textures;
    // Compiled runtime surface roles (baseColor, alphaMask, occlusion, …) list their samplers as glTF texture indices.
    for(const role of Object.values(value.extras?.studioSurface??{}))if(Array.isArray(role?.textures))for(const t of role.textures)if(Number.isInteger(t?.index))t.index+=offset.textures;
    const matcap=value.extras?.studioSurface?.matcapPreview;if(Number.isInteger(matcap?.selectorTexture?.index))matcap.selectorTexture.index+=offset.textures;for(const layer of matcap?.layers??[])if(Number.isInteger(layer.texture?.index))layer.texture.index+=offset.textures;
    target.materials.push(value);
  }
  for (const m of incoming.meshes ?? []) {
    const value = copy(m);
    for (const p of value.primitives) {
      p.attributes = Object.fromEntries(Object.entries(p.attributes).map(([k, v]) => [k, v + offset.accessors]));
      if (p.indices !== undefined) p.indices += offset.accessors; if (p.material !== undefined) p.material += offset.materials;
      if (p.targets) p.targets = p.targets.map(t => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v + offset.accessors])));
    } target.meshes.push(value);
  }
  for (const s of incoming.skins ?? []) target.skins.push({ ...copy(s), joints: s.joints.map(j => mapping.get(j)), ...(s.skeleton !== undefined ? { skeleton: mapping.get(s.skeleton) } : {}), ...(s.inverseBindMatrices !== undefined ? { inverseBindMatrices: s.inverseBindMatrices + offset.accessors } : {}) });
  incoming.nodes.forEach((node, i) => {
    const children = (node.children ?? []).map(c => mapping.get(c));
    const value = copy(node); value.children = children;
    value.extras = { ...value.extras, sourceNodeName: value.name, ...(poseSources.has(i)?{characterStudioPoseSource:poseSources.get(i)}:{}) };
    value.name = prefix.replaceAll('/', '__') + '__' + (value.name??`node_${i}`);
    if (value.mesh !== undefined) value.mesh += offset.meshes; if (value.skin !== undefined) value.skin += offset.skins; delete value.camera;
    target.nodes.push(value);
  });
  const roots = incoming.scenes[incoming.scene ?? 0].nodes.map(i => mapping.get(i));
  let instanceNode=null;
  if(attachment.instanceId||attachment.chain?.length||attachment.kind==='component'){
    let anchor=['bone','socket'].includes(attachment.kind)?primaryJoints.get(attachment.bone):owner?.node;
    if(anchor===undefined)throw Error('Component instance attachment anchor is missing');
    for(const step of attachment.chain??[]){
      const next=target.nodes.length;target.nodes.push({name:'Source attachment '+(step.id??prefix),children:[],translation:step.translation??[0,0,0],rotation:step.rotation??[0,0,0,1],scale:step.scale??[1,1,1]});
      (target.nodes[anchor].children??=[]).push(next);anchor=next;
    }
    instanceNode=target.nodes.length;target.nodes.push({name:'Attached part '+prefix,children:roots,translation:attachment.translation??[0,0,0],rotation:attachment.rotation??[0,0,0,1],scale:attachment.scale??[1,1,1],extras:{sourceComponentInstance:attachment.instanceId}});
    (target.nodes[anchor].children??=[]).push(instanceNode);
  }else if (attachment.kind === 'shared') target.scenes[target.scene ?? 0].nodes.push(...roots);
  else {
    const group = target.nodes.length;
    target.nodes.push({ name: 'Attached part ' + prefix, children: roots, translation: attachment.translation ?? [0, 0, 0], rotation: attachment.rotation ?? [0, 0, 0, 1], scale: attachment.scale ?? [1, 1, 1] });
    const bone = target.nodes[primaryJoints.get(attachment.bone)]; bone.children ??= []; bone.children.push(group);
  }
  if(attachment.instanceId){target.extras??={};target.extras.characterStudioInstances??={};Object.defineProperty(target.extras.characterStudioInstances,attachment.instanceId,{value:{node:instanceNode,joints:[...sourceJoints.values()].map(i=>mapping.get(i))},enumerable:true,writable:true,configurable:true});}
  worldMatrices(target);
  return { addedMeshes: incoming.meshes?.length ?? 0, sharedJoints: poseSources.size, preservedSkinJoints:sourceJoints.size,restPoseDifferences,poseMode:attachment.kind==='shared'?'per-part-skin-animation':'rigid-attachment',vertexInfluencesVerified:!!usage,weightedJoints:usage?.weighted.size??null,attachment: copy(attachment), originalPartOwnershipVerified: false };
}
