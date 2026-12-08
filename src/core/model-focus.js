import * as THREE from 'three';
const median=values=>{const a=[...values].sort((x,y)=>x-y),n=a.length;return n%2?a[(n-1)/2]:(a[n/2-1]+a[n/2])/2;};
// Camera framing only. All parts and their source transforms remain in the scene.
export function modelFocusBounds(root,{all=false}={}){
 root.updateMatrixWorld(true);const rows=[];
 root.traverse(node=>{if(!node.isMesh)return;for(let parent=node;parent;parent=parent.parent)if(!parent.visible)return;
  let box;if(node.isSkinnedMesh){node.skeleton.update();node.computeBoundingBox();box=node.boundingBox?.clone();}else{node.geometry.computeBoundingBox();box=node.geometry.boundingBox?.clone();}
  if(!box||box.isEmpty())return;box.applyMatrix4(node.matrixWorld);if(![...box.min.toArray(),...box.max.toArray()].every(Number.isFinite))return;rows.push({box,center:box.getCenter(new THREE.Vector3()),size:box.getSize(new THREE.Vector3()).length()});
 });
 let chosen=rows;
 if(!all&&rows.length>=4){
  const center=new THREE.Vector3(...['x','y','z'].map(k=>median(rows.map(r=>r.center[k]))));
  const radius=Math.max(1e-6,median(rows.map(r=>r.center.distanceTo(center)))+median(rows.map(r=>r.size)));
  const nearby=rows.filter(r=>r.center.distanceTo(center)<=8*radius);
  // A balanced multi-object scene keeps its complete bounds; no arbitrary primary object.
  if(nearby.length>=Math.ceil(rows.length*.6))chosen=nearby;
 }
 const bounds=new THREE.Box3();for(const row of chosen)bounds.union(row.box);return bounds;
}
