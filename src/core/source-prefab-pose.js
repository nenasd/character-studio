import * as THREE from 'three';
import {sourceNodeIndex} from './source-skin-bindings.js';
// A prefab's authored pose can intentionally shrink effect/variant bones. Bind pose is different.
export function restoreSourcePrefabPose(root,document){
 if(document?.schemaVersion!==1||document.basis!=='original-serialized-transform-local-trs'||!Array.isArray(document.nodes))throw Error('지원하지 않는 원본 프리팹 포즈입니다.');
 const nodes=sourceNodeIndex(root),plans=[],seen=new Set(),targets=new Set();
 const valid=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
 for(const row of document.nodes){
  if(typeof row.path!=='string'||seen.has(row.path)||!valid(row.translation,3)||!valid(row.rotation,4)||!valid(row.scale,3))throw Error('원본 프리팹 포즈 값이 올바르지 않습니다.');seen.add(row.path);
  const matches=(nodes.get(row.path.split('/').map(THREE.PropertyBinding.sanitizeNodeName).join('/'))??[]).filter(n=>!Number.isFinite(n.ID)||n.ID!==n.parent?.ID);
  if(matches.length!==1)throw Error('원본 프리팹 포즈의 연결이 없거나 모호합니다: '+row.path);
  if(targets.has(matches[0]))throw Error('원본 프리팹 포즈의 연결이 중복됩니다.');targets.add(matches[0]);
  const rotation=new THREE.Quaternion().fromArray(row.rotation);if(rotation.lengthSq()<1e-12)throw Error('원본 프리팹 회전이 유효하지 않습니다.');rotation.normalize();plans.push({node:matches[0],row,rotation});
 }
 for(const {node,row,rotation} of plans){node.position.fromArray(row.translation);node.quaternion.copy(rotation);node.scale.fromArray(row.scale);}
 root.updateMatrixWorld(true);root.traverse(n=>{if(n.isSkinnedMesh)n.skeleton.update();});
 const result={basis:document.basis,nodes:plans.length,smallScaleNodes:plans.filter(p=>p.row.scale.some(s=>Math.abs(s)<.1)).length};root.userData.sourcePrefabPose=result;return result;
}
