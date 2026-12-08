import {PropertyBinding} from 'three';
import {sourceNodeIndex} from './source-skin-bindings.js';

export function applySourceMaterialPasses(root,document,materials){
 if(document?.schemaVersion!==1)throw Error('지원하지 않는 원본 재질 슬롯 형식입니다.');
 const nodes=sourceNodeIndex(root),plans=[],seen=new Set(),geometryUsers=new Map();
 root.traverse(n=>{if(n.isMesh)geometryUsers.set(n.geometry,(geometryUsers.get(n.geometry)??0)+1);});
 for(const row of document.renderers??[]){
  const path=row.path.split('/').map(PropertyBinding.sanitizeNodeName).join('/');
  const matches=(nodes.get(path)??[]).filter(n=>n.isMesh);
  if(matches.length!==1||seen.has(path))throw Error('원본 재질 렌더러 경로가 없거나 모호합니다: '+row.path);seen.add(path);
  const mesh=matches[0],counts=row.submeshIndexCounts,slots=row.slots;
  if(!Array.isArray(counts)||!counts.length||counts.some(n=>!Number.isSafeInteger(n)||n<0||n%3)||!Array.isArray(slots)||slots.length<=counts.length)throw Error('원본 추가 재질의 기하 범위가 올바르지 않습니다.');
  const total=mesh.geometry.index?.count??mesh.geometry.attributes.position.count;
  if(counts.reduce((a,b)=>a+b,0)!==total)throw Error('원본 재질 범위와 출력 기하가 다릅니다: '+row.path);
  const current=[].concat(mesh.material),resolved=slots.map((name,i)=>{
   if(name===null){if(i>=counts.length)return null;return current[i]??current[0];}
   const material=materials.get(name);if(!material)throw Error('원본 추가 재질을 찾지 못했습니다: '+name);return material;
  });
  if(resolved.slice(0,counts.length).some(m=>!m))throw Error('원본 기본 재질 슬롯을 복원하지 못했습니다.');
  plans.push({mesh,counts,resolved});
 }
 for(const {mesh,counts,resolved} of plans){
  // Preserve the mesh, skeleton, skin indices and morph targets. Only draw ranges change.
  if(geometryUsers.get(mesh.geometry)>1)mesh.geometry=mesh.geometry.clone();
  const materials=[],groups=[];let start=0;
  for(let i=0;i<resolved.length;i++){
   const count=counts[Math.min(i,counts.length-1)];
   if(resolved[i]){
    // Sequential IDs preserve original opaque pass order in Three's material sort.
    materials.push(resolved[i].clone());groups.push({start:i<counts.length?start:totalLastStart(counts),count,materialIndex:materials.length-1});
   }
   if(i<counts.length)start+=count;
  }
  mesh.geometry.clearGroups();for(const g of groups)mesh.geometry.addGroup(g.start,g.count,g.materialIndex);
  mesh.material=materials;mesh.userData.sourceMaterialPasses={basis:document.basis,slots:resolved.length,draws:groups.length};
 }
 return {renderers:plans.length,extraPasses:plans.reduce((n,p)=>n+p.resolved.slice(p.counts.length).filter(Boolean).length,0)};
}
const totalLastStart=counts=>counts.slice(0,-1).reduce((a,b)=>a+b,0);
