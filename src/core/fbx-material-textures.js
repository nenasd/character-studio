import {Matrix3} from 'three';
const reflectV=new Matrix3().set(1,0,0,0,-1,1,0,0,1);
// Normalize FBX geometry to the glTF UV convention when using a glTF material sidecar.
// ImageBitmap uploads ignore Texture.flipY, so changing that flag alone is insufficient.
const uvMaps=['map','alphaMap','aoMap','bumpMap','normalMap','displacementMap','emissiveMap','lightMap','metalnessMap','roughnessMap','specularMap','specularColorMap','specularIntensityMap','clearcoatMap','clearcoatNormalMap','clearcoatRoughnessMap','iridescenceMap','iridescenceThicknessMap','sheenColorMap','sheenRoughnessMap','transmissionMap','thicknessMap','anisotropyMap'];
export function alignFbxMaterialTextures(root){
 const geometries=new Set(),textures=new Set();root.traverse(node=>{
  const geometry=node.geometry;
  if(geometry&&!geometries.has(geometry)){geometries.add(geometry);if(!geometry.userData.studioGltfUv){
   for(const [name,attribute] of Object.entries(geometry.attributes))if(/^uv[0-9]*$/.test(name)){for(let i=0;i<attribute.count;i++)attribute.setY(i,1-attribute.getY(i));attribute.needsUpdate=true;}
   const tangent=geometry.attributes.tangent;if(tangent?.itemSize===4){for(let i=0;i<tangent.count;i++)tangent.setW(i,-tangent.getW(i));tangent.needsUpdate=true;}
   geometry.userData.studioGltfUv=true;
  }}
  for(const material of [].concat(node.material??[]))for(const key of uvMaps){const texture=material[key];if(!texture?.isTexture||textures.has(texture))continue;textures.add(texture);if(texture.flipY!==false){if(texture.matrixAutoUpdate)texture.updateMatrix();texture.matrix.premultiply(reflectV).multiply(reflectV);texture.matrixAutoUpdate=false;texture.flipY=false;texture.needsUpdate=true;}}
 });return{geometries:geometries.size,textures:textures.size};
}
