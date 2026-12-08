// Shadow eligibility follows material behavior, not asset names or engine.
// A custom view-dependent coverage function cannot use a generic depth shader.
export function configureModelShadows(root){
 const rows=[];
 root.traverse(n=>{if(!n.isMesh)return;const materials=[].concat(n.material??[]);
  const customCoverage=materials.some(m=>m.userData?.studioSurface?.hair||m.userData?.studioOpacityPreview||m.userData?.studioUnityBlend?.mode==='additive');
  const translucent=materials.some(m=>m.transparent||m.transmission>0);
  n.castShadow=materials.length>0&&!customCoverage&&!translucent;
  n.receiveShadow=materials.some(m=>m.isMeshStandardMaterial||m.isMeshPhysicalMaterial);
  rows.push({name:n.name,cast:n.castShadow,receive:n.receiveShadow,basis:customCoverage?'custom-coverage-depth-not-reproduced':translucent?'translucent-shadow-not-reproduced':'opaque-or-source-alpha-test'});
 });return rows;
}
