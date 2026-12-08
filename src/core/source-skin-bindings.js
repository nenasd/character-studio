import * as THREE from 'three';
export function sourceNodeIndex(root){
 root.updateMatrixWorld(true);const nodes=new Map();
 root.traverse(node=>{const chain=[];for(let n=node;n;n=n.parent){chain.unshift(n);if(n===root)break;}const parts=chain.filter((n,i)=>i===0||!Number.isFinite(n.ID)||n.ID!==chain[i-1].ID).map(n=>n.name);if(parts[0]===''&&!Number.isFinite(root.ID))parts.shift();const key=parts.join('/');if(!nodes.has(key))nodes.set(key,[]);nodes.get(key).push(node);});
 return nodes;
}
// Unity inverse binds are mesh-local. FBX may encode a different mesh bind transform.
export function applySourceSkinBindings(root,document){
 if(document?.schemaVersion!==2||document.coordinateSystem!=='right-handed-y-up-x-reflected-from-unity')throw Error('지원하지 않는 원본 스킨 연결 형식입니다.');
 const nodes=sourceNodeIndex(root);
 const matrix=values=>{if(!Array.isArray(values)||values.length!==16||!values.every(Number.isFinite))throw Error('원본 스킨 행렬 형식이 올바르지 않습니다.');const m=new THREE.Matrix4().fromArray(values);if(Math.abs(m.determinant())<1e-12)throw Error('원본 스킨 행렬이 역행렬을 가질 수 없습니다.');return m;};
 const plans=[],seen=new Set(),seenMeshes=new Set();
 for(const skin of document.skins??[]){
  const matches=nodes.get(skin.path.split('/').map(THREE.PropertyBinding.sanitizeNodeName).join('/'))??[];if(matches.length!==1||!matches[0].isSkinnedMesh||seen.has(skin.path))throw Error('원본 스킨 메시 경로가 없거나 모호합니다: '+skin.path+' / 출력 후보: '+[...nodes.keys()].filter(p=>p.endsWith('/'+THREE.PropertyBinding.sanitizeNodeName(skin.path.split('/').at(-1)))).join(' ; '));seen.add(skin.path);const mesh=matches[0],sourceWorld=matrix(skin.meshWorld);if(seenMeshes.has(mesh))throw Error('원본 스킨 메시 연결이 중복됩니다: '+skin.path);seenMeshes.add(mesh);
  if(sourceWorld.elements.some((v,i)=>Math.abs(v-mesh.matrixWorld.elements[i])>1e-3*Math.max(1,Math.abs(v),Math.abs(mesh.matrixWorld.elements[i]))))throw Error('원본 렌더러와 출력 계층의 변환이 다릅니다: '+skin.path);
  if(skin.bones.length!==mesh.skeleton.bones.length)throw Error('원본 스킨 관절 수가 출력과 다릅니다.');
  const worldInverse=sourceWorld.clone().invert(),joints=[];
  const inverses=skin.bones.map((bone,i)=>{
   const path=bone.path.split('/').map(THREE.PropertyBinding.sanitizeNodeName).join('/');
   const candidates=(nodes.get(path)??[]).filter(n=>n.isBone);
   const current=mesh.skeleton.bones[i];
   // Preserve FBX joint aliases only when the complete original path identifies them.
   const canonical=candidates.filter(n=>!Number.isFinite(n.ID)||n.ID!==n.parent?.ID);
   let joint=canonical.length===1?(candidates.includes(current)?current:canonical[0]):null;
   if(!joint)throw Error('원본 스킨 관절 경로가 없거나 모호합니다: '+bone.path);
   joints.push(joint);return matrix(bone.inverseBind).multiply(worldInverse);
  });
  // A permutation of valid joints may also permute skinIndex. Do not repair that
  // without an independently verified vertex-index mapping.
  if(joints.some((joint,i)=>joint!==mesh.skeleton.bones[i]&&joints.includes(mesh.skeleton.bones[i])))throw Error('원본 스킨 관절 순서와 정점 가중치의 대응 확인이 필요합니다: '+skin.path);
  plans.push({mesh,sourceWorld,inverses,joints,skin});
 }
 const covered=new Set(plans.map(p=>p.mesh));root.traverse(n=>{if(n.isSkinnedMesh&&n.skeleton?.bones.length&&!covered.has(n))throw Error('원본 바인드 연결이 없는 스킨이 출력에 포함됐습니다: '+n.name);});
 for(const {mesh,sourceWorld,inverses,joints} of plans){if(joints.some((joint,i)=>joint!==mesh.skeleton.bones[i]))mesh.skeleton=new THREE.Skeleton(joints,inverses);else mesh.skeleton.boneInverses=inverses;mesh.bindMatrix.copy(sourceWorld);mesh.bindMatrixInverse.copy(sourceWorld).invert();mesh.userData.sourceSkinBindingVerified=true;}
 root.userData.studioSourceSkinBindingEvidence={version:1,scope:'declared-original-world-and-ordered-bind-matrix-application',
  skins:plans.map(({mesh,joints,skin})=>({path:skin.path,renderer:skin.renderer??null,sourceMesh:skin.mesh??null,outputMesh:mesh.uuid,
    joints:skin.bones.map((bone,i)=>({path:bone.path,source:bone.source??null,outputJoint:joints[i].uuid}))})),
  vertexWeightsComparedToOriginal:false,sourceGeometryIdentityVerified:false};
 return {basis:document.basis,skins:plans.length};
}
