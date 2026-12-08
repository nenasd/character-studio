import {NoColorSpace, SRGBColorSpace, NearestFilter, LinearFilter, Vector2, Vector3} from 'three';

const finite=(v,min=-1e6,max=1e6)=>Number.isFinite(v)&&v>=min&&v<=max;
const vector=(v,n,min,max)=>Array.isArray(v)&&v.length===n&&v.every(x=>finite(x,min,max));
function validate(c,parser){
 const texture=t=>Number.isInteger(t?.index)&&t.index>=0&&t.index<(parser?.json?.textures?.length??0);
 if(c.version!==1||c.defaultEnabled!==false||c.originalRuntimeArrayRecovered!==false||c.timeSource!=='viewer-motion-time'||!texture(c.selectorTexture)||!Number.isInteger(c.regionCount)||c.regionCount<1||c.regionCount>8||!Array.isArray(c.layers)||!c.layers.length||c.layers.length>8)throw Error('Invalid source MatCap preview');
 const regions=new Set();
 for(const l of c.layers){
  if(!Number.isInteger(l.region)||l.region<0||l.region>=c.regionCount||regions.has(l.region)||!texture(l.texture)||!vector(l.tint,3,0,1e12)||!finite(l.colorBurst,0,1e4)||!finite(l.alphaBurst,0,1e4)||!vector(l.uvSpeed,2,-1e6,1e6)||!['replace','add','overlay'].includes(l.blendMode)||typeof l.refraction!=='boolean'||!finite(l.refractionDepth,-1e6,1e6)||!vector(l.uvScale,2,-1e6,1e6)||!vector(l.uvOffset,2,-1e6,1e6)||typeof l.sourceParameter!=='string'||!l.sourceParameter||!l.source||!finite(l.originalRuntimeLayerId,-1e6,1e6))throw Error('Invalid source MatCap layer');
  regions.add(l.region);
 }
 return structuredClone(c);
}
export function sourceMatcapMaterials(root){
 const result=new Set();root?.traverse(n=>[].concat(n.material??[]).forEach(m=>{if(m?.studioMatcapContext&&!m.studioMatcapContext.closed)result.add(m);}));return [...result];
}
export function prepareSourceMatcapPreviews(gltf){
 const materials=new Map();gltf.scene.traverse(n=>[].concat(n.material??[]).forEach(m=>materials.set(m,(materials.get(m)??true)&&(!n.isMesh||!!n.geometry?.attributes?.uv))));
 // Validate every candidate first, so malformed metadata cannot partially prepare a root.
 const pending=[];
 for(const [m,uv] of materials){const c=m?.userData?.studioSurface?.matcapPreview;if(!c||!uv||m.studioMatcapContext)continue;pending.push([m,validate(c,gltf.parser)]);}
 for(const [m,config] of pending){m.studioMatcapContext={config,parser:gltf.parser,closed:false,request:0,time:0,uniformSets:new Set(),lastUniforms:null,original:{onBeforeCompile:m.onBeforeCompile,customProgramCacheKey:m.customProgramCacheKey,defines:m.defines}};m.studioMatcapEnabled=false;}
}
function install(material,ctx){
 const c=ctx.config;
 if(ctx.lastUniforms)material.studioMatcapUniforms=ctx.lastUniforms;
 material.defines={...ctx.original.defines,USE_UV:''};
 material.onBeforeCompile=function(shader,...args){
  ctx.original.onBeforeCompile.call(material,shader,...args);
  const u=shader.uniforms;
  u.studioMatcapSelector={value:material.studioMatcapSelector};u.studioMatcapMask={value:material.studioMatcapMask};u.studioMatcapTime={value:ctx.time};
  let declarations='uniform sampler2D studioMatcapSelector;\nuniform sampler2D studioMatcapMask;\nuniform float studioMatcapTime;\n';
  let body='\nfloat studioMatcapRegion = floor(texture2D(studioMatcapSelector,vUv).r * 255.0 + 0.5);\nfloat studioMatcapMaskValue = texture2D(studioMatcapMask,vUv).g;\nvec2 studioMatcapViewUV = normal.xy * 0.5 + 0.5;\n';
  c.layers.forEach((l,i)=>{
   const prefix='studioMatcap'+i;
   u[prefix+'Map']={value:material[prefix+'Map']};u[prefix+'Tint']={value:new Vector3().fromArray(l.tint)};u[prefix+'Gains']={value:new Vector2(l.colorBurst,l.alphaBurst)};u[prefix+'Speed']={value:new Vector2().fromArray(l.uvSpeed)};u[prefix+'Scale']={value:new Vector2().fromArray(l.uvScale)};u[prefix+'Offset']={value:new Vector2().fromArray(l.uvOffset)};u[prefix+'Depth']={value:l.refractionDepth};
   declarations+=`uniform sampler2D ${prefix}Map;\nuniform vec3 ${prefix}Tint;\nuniform vec2 ${prefix}Gains;\nuniform vec2 ${prefix}Speed;\nuniform vec2 ${prefix}Scale;\nuniform vec2 ${prefix}Offset;\nuniform float ${prefix}Depth;\n`;
   // glTF material coordinates conjugate Unity's V axis around ST. View normal
   // coordinates intentionally stay in view space: this is a 2D approximation.
   const materialUV=`vec2(vUv.x * ${prefix}Scale.x + ${prefix}Offset.x, 1.0 - ((1.0-vUv.y) * ${prefix}Scale.y + ${prefix}Offset.y))`;
   body+=`if (studioMatcapRegion == ${l.region}.0) {\nvec2 studioMCUV = ${l.refraction?`${materialUV} + ${prefix}Depth * studioMatcapViewUV`:'studioMatcapViewUV'};\nstudioMCUV += studioMatcapTime * ${prefix}Speed;\nvec4 studioMCSample = texture2D(${prefix}Map,studioMCUV);\nvec3 studioMCTinted = studioMCSample.rgb * ${prefix}Tint;\nfloat studioMCWeight = clamp(studioMatcapMaskValue * studioMCSample.a * ${prefix}Gains.y,0.0,1.0);\n`;
   if(l.blendMode==='replace')body+=`diffuseColor.rgb = mix(diffuseColor.rgb,studioMCTinted * ${prefix}Gains.x,studioMCWeight);\n`;
   else if(l.blendMode==='add')body+=`diffuseColor.rgb += studioMCWeight * studioMCTinted * ${prefix}Gains.x;\n`;
   else body+=`vec3 studioMCNeutral = clamp((studioMCTinted-0.5) * ${prefix}Gains.x + studioMCTinted,0.0,1.0);\nstudioMCNeutral = 0.5 + studioMCWeight * (studioMCNeutral-0.5);\ndiffuseColor.rgb = mix(2.0*diffuseColor.rgb*studioMCNeutral,1.0-2.0*(1.0-diffuseColor.rgb)*(1.0-studioMCNeutral),step(vec3(0.5),diffuseColor.rgb));\n`;
   body+='}\n';
  });
  if(!shader.fragmentShader.includes('#include <normal_fragment_maps>'))throw Error('Source MatCap requires normal fragment maps');
  shader.fragmentShader=declarations+shader.fragmentShader.replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>'+body);material.studioMatcapUniforms=u;ctx.lastUniforms=u;ctx.uniformSets.add(u);
 };
 material.customProgramCacheKey=function(){return ctx.original.customProgramCacheKey.call(material)+':studio-matcap-v1:'+JSON.stringify(c.layers.map(l=>[l.region,l.blendMode,l.refraction]));};
 material.studioMatcapEnabled=true;material.needsUpdate=true;
}
function restore(material,ctx){material.onBeforeCompile=ctx.original.onBeforeCompile;material.customProgramCacheKey=ctx.original.customProgramCacheKey;material.defines=ctx.original.defines;material.studioMatcapEnabled=false;delete material.studioMatcapUniforms;material.needsUpdate=true;}
export async function setSourceMatcapPreview(material,enabled){
 const ctx=material.studioMatcapContext;if(!ctx||ctx.closed)throw Error('Source MatCap preview is unavailable');if(typeof enabled!=='boolean')throw Error('Invalid source MatCap toggle');const request=++ctx.request;
 if(!enabled){restore(material,ctx);return;}
 if(material.studioMatcapSelector){install(material,ctx);return;}
 const indices=[ctx.config.selectorTexture.index,...ctx.config.layers.map(l=>l.texture.index)];
 const sources=await Promise.all(indices.map(index=>ctx.parser.getDependency('texture',index)));
 if(ctx.closed||request!==ctx.request)return;
 const created=[];
 try{
  const clone=(source,colorSpace,filter)=>{const t=source.clone();created.push(t);t.colorSpace=colorSpace;if(filter!==undefined){t.minFilter=filter;t.magFilter=filter;t.generateMipmaps=false;}t.needsUpdate=true;return t;};
  const selector=clone(sources[0],NoColorSpace,NearestFilter),mask=clone(sources[0],NoColorSpace,LinearFilter),layers=sources.slice(1).map(t=>clone(t,SRGBColorSpace));
  if(ctx.closed||request!==ctx.request){created.forEach(t=>t.dispose());return;}
  material.studioMatcapSelector=selector;material.studioMatcapMask=mask;layers.forEach((t,i)=>material['studioMatcap'+i+'Map']=t);install(material,ctx);
 }catch(error){created.forEach(t=>t.dispose());throw error;}
}
export function updateSourceMatcapTime(root,time){if(!finite(time,-1e12,1e12))return;for(const m of sourceMatcapMaterials(root)){const ctx=m.studioMatcapContext;ctx.time=time;for(const uniforms of ctx.uniformSets)uniforms.studioMatcapTime.value=time;}}
export function closeSourceMatcapPreviews(root){for(const m of sourceMatcapMaterials(root)){const ctx=m.studioMatcapContext;ctx.closed=true;ctx.request++;restore(m,ctx);}}
