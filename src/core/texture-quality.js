// Sampling quality is independent of game/engine and never changes source pixels,
// UVs, color space, filtering, mip policy or material values.
export function applyTextureQuality(root, maximumAnisotropy) {
 const limit=Number.isFinite(maximumAnisotropy)?Math.max(1,Math.floor(maximumAnisotropy)):1;
 const materials=new Set(),textures=new Set();
 root.traverse(n=>{for(const m of [].concat(n.material??[]))materials.add(m);});
 for(const m of materials){
  const values=[...Object.values(m),...Object.values(m.uniforms??{}).map(u=>u?.value)];
  for(const texture of values){
   if(!texture?.isTexture||textures.has(texture))continue;textures.add(texture);
   if(texture.anisotropy!==limit){texture.anisotropy=limit;texture.needsUpdate=true;}
  }
 }
 return {policy:'hardware-max-anisotropy-source-pixels-preserved',maximumAnisotropy:limit,textures:textures.size};
}
