// Installed-source fixture equations, independently calculated from observed
// DXBC. This is research validation, never a game-specific production mapping.
import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import pngjs from 'pngjs';
const root=path.resolve(process.env.UNITY_MATERIAL_JOB??'.cache/unity-material-research/summer'),audit=JSON.parse(await fs.readFile(path.join(root,'unity-material-audit.json'))),source=JSON.parse(await fs.readFile(path.join(root,'unity-material-source.json'))),doc=JSON.parse(await fs.readFile(path.join(root,'character.gltf')));let values=0,materials=0;
const linear=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
async function png(file){return pngjs.PNG.sync.read(await fs.readFile(file));}
function pixel(image,x,y,c){return image.data[(y*image.width+x)*4+c]/255;}
for(const row of audit.materials){
 if(!row.applied.compiledMetallicRoughness?.metallic||!row.applied.regionPalette)continue;
 const mat=source.materials.find(m=>m.slot===row.slot);if(!['e5b33a8fded25cb7f5f996253d83b3993a2948f6aad48a592da9ef2697817b33','61cb75ad08b7e34242a275d5b512d3357cb5d3e2f5bc466974dc01f56bf456ff'].includes(mat.shader.compiled.sha256))continue;
 const m=doc.materials.find(m=>m.name===row.slot),refs=Object.fromEntries(mat.textures.filter(t=>t.file).map(t=>[t.parameter,t]));
 const original=await png(path.join(root,refs._OtherDataTex.file)),smooth=await png(path.join(root,refs._OtherDataTex2.file));
 async function image(info){return png(path.join(root,doc.images[doc.textures[info.index].source].uri));}
 const baked=await image(m.pbrMetallicRoughness.metallicRoughnessTexture),shadow=await image(m.extras.studioSurface.toon.shadowMap),light=await image(m.extras.studioSurface.toon.lightMap),skin=m.extras.studioSurface.toon.skinMask?await image(m.extras.studioSurface.toon.skinMask):null;
 assert.equal(baked.width,Math.max(original.width,smooth.width));assert.equal(shadow.width,original.width);
 for(let i=0;i<73;i++){const x=(i*137+29)%original.width,y=(i*251+71)%original.height,r=pixel(original,x,y,0),id=Math.max(4-Math.floor(r*5),0),sx=Math.floor((x+.5)/original.width*smooth.width),sy=Math.floor((y+.5)/original.height*smooth.height);
  const metallic=pixel(original,x,y,1)*(mat.floats._Metallic??1),roughness=1-pixel(smooth,sx,sy,1)*(mat.floats._Glossiness??1),xx=Math.floor((x+.5)/original.width*baked.width),yy=Math.floor((y+.5)/original.height*baked.height);
  assert.ok(Math.abs(pixel(baked,xx,yy,2)-metallic)<=1/255+1e-7);assert.ok(Math.abs(pixel(baked,xx,yy,1)-roughness)<=1/255+1e-7);values+=2;
  if(skin){assert.equal(Math.round(pixel(skin,x,y,1)),id===mat.floats._SkinMatId?1:0);values++;}
  for(const [name,out] of [['_ShadowColor',shadow],['_ShallowColor',light]]){const color=mat.colors[name+(id?String(id+1):'')];for(let c=0;c<3;c++){assert.ok(Math.abs(pixel(out,x,y,c)-linear(color[c]))<=1/255+1e-7,`${row.slot} ${name} region ${id} component ${c}`);values++;}}
 }
 if(row.applied.compiledNormal){const n=await png(path.join(root,refs._LightTex.file)),normal=await image(m.normalTexture);assert.equal(normal.width,n.width);for(let i=0;i<37;i++){const x=(i*73+11)%n.width,y=(i*127+17)%n.height,nx=(pixel(n,x,y,0)*2-1.004)*(mat.floats._BumpScale??1),ny=(pixel(n,x,y,1)*2-1.004)*(mat.floats._BumpScale??1),nz=Math.sqrt(1-Math.min(nx*nx+ny*ny,1)),length=Math.max(Math.sqrt(nx*nx+ny*ny+nz*nz),1e-5);for(const [c,v] of [nx,ny,nz].entries()){assert.ok(Math.abs(pixel(normal,x,y,c)-(v/length*.5+.5))<=1/255+1e-7);values++;}}}
 assert.equal(row.compiledInputs.Metallic.provenance.resolvedPrograms,row.compiledInputs.Metallic.provenance.requiredPrograms);materials++;
 if(row.applied.directionalHair){const tint=await image(m.extensions.KHR_materials_specular.specularColorTexture);for(let i=0;i<37;i++){const x=(i*97+3)%original.width,y=(i*163+5)%original.height,id=Math.max(4-Math.floor(pixel(original,x,y,0)*5),0),color=mat.colors['_SpecularColor'+(id?String(id+1):'')];for(let c=0;c<3;c++){assert.ok(Math.abs(pixel(tint,x,y,c)-Math.min(1,color[c]))<=1/255+1e-7);values++;}}}
}
let matcapMaterials=0;
for(const row of audit.materials.filter(m=>m.matcapPreview)){
 const mat=source.materials.find(m=>m.slot===row.slot);if(!['61cb75ad08b7e34242a275d5b512d3357cb5d3e2f5bc466974dc01f56bf456ff','36ad8bc29d01b1630502e61c63492c71e20dc63c0390c0361c6b76c3eaf28235'].includes(mat.shader.compiled.sha256))continue;
 const material=doc.materials.find(m=>m.name===row.slot),preview=material.extras.studioSurface.matcapPreview,refs=Object.fromEntries(mat.textures.filter(t=>t.file).map(t=>[t.parameter,t])),ids=await png(path.join(root,refs._OtherDataTex.file)),mask=await png(path.join(root,refs._OtherDataTex2.file)),baked=await png(path.join(root,doc.images[doc.textures[preview.selectorTexture.index].source].uri));
 assert.equal(baked.width,ids.width);assert.equal(baked.height,ids.height);assert.equal(mask.width,ids.width);assert.equal(mask.height,ids.height);assert.equal(preview.defaultEnabled,false);assert.equal(preview.originalRuntimeArrayRecovered,false);
 // Independently observed source program formulas, not the production AST.
 for(let i=0;i<83;i++){const x=(i*109+17)%ids.width,y=(i*191+13)%ids.height,id=Math.max(4-Math.floor(pixel(ids,x,y,0)*5),0),blue=pixel(mask,x,y,2),useMask=mat.floats._UseMatCapMask>=.5,splitEmission=useMask&&mat.floats._Emission>.5,weight=useMask?(splitEmission?(blue<=.2?Math.min(blue*5.1,1):0):blue):1;assert.equal(Math.round(pixel(baked,x,y,0)*255),id);assert.ok(Math.abs(pixel(baked,x,y,1)-weight)<=1/255+1e-7,`${row.slot} source MatCap mask at ${x},${y}`);values+=2;}
 for(const layer of preview.layers){const suffix=layer.region?String(layer.region+1):'',ref=refs['_MatCapTex'+suffix];assert.ok(ref);assert.deepEqual(layer.source,ref.source);assert.equal(layer.originalRuntimeLayerId,mat.floats['_MatCapTexID'+suffix]);assert.equal(layer.colorBurst,mat.floats['_MatCapColorBurst'+suffix]);assert.equal(layer.alphaBurst,mat.floats['_MatCapAlphaBurst'+suffix]);values+=3;}
 matcapMaterials++;
}
assert.ok(materials>0,'No matching installed-source shader fixture was validated');if(audit.summary.matcapPreviews)assert.equal(matcapMaterials,audit.summary.matcapPreviews,'Every source MatCap preview needs an independent supported fixture');const result={status:'passed',jobDir:root,materials,matcapMaterials,independentlyCheckedValues:values,scope:'Original shader fixture equations and original texture pixels, not in-game rendered appearance'};await fs.writeFile(path.join(root,'compiled-input-fixture-report.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
