import {AdditiveBlending,NormalBlending,SRGBColorSpace} from 'three';

const fields=['map','opacity','transparent','alphaTest','depthWrite','blending','premultipliedAlpha'];
export function sourceOpacityMaterials(root){
 const result=new Set();root?.traverse(n=>[].concat(n.material??[]).forEach(m=>{if(m.studioOpacityContext&&!m.studioOpacityContext.closed)result.add(m);}));return [...result];
}
export function prepareSourceOpacityPreviews(gltf){
 const materials=new Map();gltf.scene.traverse(n=>[].concat(n.material??[]).forEach(m=>materials.set(m,(materials.get(m)??true)&&(!n.isMesh||!!n.geometry?.attributes?.uv))));
 for(const [m,uv] of materials){const config=m.userData?.studioOpacityPreview;if(!uv||config?.version!==1||config.default!=='preserve'||m.studioOpacityContext&&!m.studioOpacityContext.closed)continue;
  if(!['alpha','premultiplied','transmittance','additive'].includes(config.sourceMode)||!Array.isArray(config.candidates)||config.candidates.length!==2)throw Error('Invalid source opacity preview');
  if(new Set(config.candidates.map(c=>c.id)).size!==2||config.candidates.some(c=>!['condition-nonzero','condition-zero'].includes(c.id)||!Number.isInteger(c.baseColorTexture?.index)||c.baseColorTexture.index<0||c.baseColorTexture.index>=gltf.parser.json.textures.length))throw Error('Invalid source opacity candidate');
  m.studioOpacityContext={parser:gltf.parser,config,closed:false,request:0,original:Object.fromEntries(fields.map(k=>[k,m[k]]))};m.studioOpacitySelection='preserve';m.studioOpacityOriginalMap=m.map;
 }
}
export async function setSourceOpacityPreview(material,id){
 const ctx=material.studioOpacityContext;if(!ctx||ctx.closed)throw Error('Source opacity preview is unavailable');
 const request=++ctx.request;
 if(id==='preserve'){Object.assign(material,ctx.original);material.studioOpacitySelection=id;material.needsUpdate=true;return;}
 const index=ctx.config.candidates.findIndex(c=>c.id===id);if(index<0)throw Error('Unknown source opacity candidate');
 const key='studioOpacityCandidateMap'+index;let map=material[key];
 if(!map){const source=await ctx.parser.getDependency('texture',ctx.config.candidates[index].baseColorTexture.index);if(ctx.closed||request!==ctx.request)return;map=source.clone();map.colorSpace=ctx.original.map?.colorSpace??SRGBColorSpace;map.needsUpdate=true;material[key]=map;}
 if(ctx.closed||request!==ctx.request)return;
 material.map=map;material.opacity=1;material.transparent=true;material.alphaTest=0;material.depthWrite=false;material.premultipliedAlpha=false;material.blending=ctx.config.sourceMode==='additive'?AdditiveBlending:NormalBlending;material.studioOpacitySelection=id;material.needsUpdate=true;
}
export function closeSourceOpacityPreviews(root){for(const m of sourceOpacityMaterials(root)){m.studioOpacityContext.closed=true;m.studioOpacityContext.request++;}}
