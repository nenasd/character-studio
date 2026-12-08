// Explicit source skin bind pose. Account for non-bone groups above joints too.
export function restoreSourceBindPose(root){
 root.updateMatrixWorld(true);const skeletons=new Set(),desired=new Map();
 root.traverse(n=>{if(n.isSkinnedMesh)skeletons.add(n.skeleton);});
 for(const s of skeletons){
  if(s.bones.length!==s.boneInverses.length)throw Error('원본 스킨 기준 포즈의 관절 수가 다릅니다.');
  s.bones.forEach((bone,i)=>{const m=s.boneInverses[i];if(!m.elements.every(Number.isFinite)||Math.abs(m.determinant())<1e-12)throw Error('원본 스킨 기준 포즈 행렬이 유효하지 않습니다.');const world=m.clone().invert(),previous=desired.get(bone);if(previous&&world.elements.some((v,j)=>Math.abs(v-previous.elements[j])>1e-4*Math.max(1,Math.abs(v),Math.abs(previous.elements[j]))))throw Error('공유 관절의 스킨 기준 포즈가 서로 다릅니다.');desired.set(bone,world);});
 }
 const worlds=new Map(desired);
 function world(node){if(!node)return null;if(worlds.has(node))return worlds.get(node);const value=node.matrix.clone(),parent=world(node.parent);if(parent)value.premultiply(parent);worlds.set(node,value);return value;}
 const locals=[...desired].map(([bone,target])=>{const parent=world(bone.parent);return [bone,parent?parent.clone().invert().multiply(target):target.clone()];});
 for(const [bone,local] of locals)local.decompose(bone.position,bone.quaternion,bone.scale);
 root.updateMatrixWorld(true);for(const s of skeletons)s.update();
 return {basis:'source-skin-bind-matrices',skeletons:skeletons.size};
}
