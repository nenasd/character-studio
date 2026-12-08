import {NoColorSpace, Vector2, Vector4} from 'three';

// Opt-in source material state: the base texture's alternate atlas region mixed
// in by a material scalar through a mask, as proven from the compiled shader
// (studioStateBlend). The serialized value is the default and needs no patch;
// other values patch only the base colour/alpha sampling. Lighting is unchanged.
const finite=(v,min=-1e6,max=1e6)=>Number.isFinite(v)&&v>=min&&v<=max;
const pair=v=>Array.isArray(v)&&v.length===2&&v.every(x=>finite(x));
const CHANNELS={r:[1,0,0,0],g:[0,1,0,0],b:[0,0,1,0],a:[0,0,0,1]};
function validate(c,parser){
 const texture=t=>Number.isInteger(t?.index)&&t.index>=0&&t.index<(parser?.json?.textures?.length??0);
 if(c?.version!==1||c.kind!=='masked-two-state-base-texture'||typeof c.parameter!=='string'||!c.parameter||!finite(c.sourceValue)||!pair(c.range)||!(c.range[0]<c.range[1])||c.sourceValue<c.range[0]||c.sourceValue>c.range[1]
  ||!finite(c.gain,1e-6,1e4)||!pair(c.alternateUv?.scale)||!pair(c.alternateUv?.offset)||!texture(c.mask?.texture)||!Object.hasOwn(CHANNELS,c.mask.channel)||!pair(c.mask.uvScale)||!pair(c.mask.uvOffset)
  ||(c.alphaCutoff!==null&&c.alphaCutoff!==undefined&&!finite(c.alphaCutoff,0,1))||c.uvConvention!=='gltf')throw Error('Invalid source material state');
 return structuredClone(c);
}
export function sourceStateBlendMaterials(root){
 const result=new Set();root?.traverse(n=>[].concat(n.material??[]).forEach(m=>{if(m?.studioStateBlendContext&&!m.studioStateBlendContext.closed)result.add(m);}));return [...result];
}
// Package file URLs exist only while the model loads, so the mask is fetched here.
// A mask that cannot be read leaves that material without the optional state.
export async function prepareSourceStateBlends(gltf){
 const materials=new Map();gltf.scene.traverse(n=>[].concat(n.material??[]).forEach(m=>materials.set(m,(materials.get(m)??true)&&(!n.isMesh||!!n.geometry?.attributes?.uv))));
 const pending=[];
 for(const [m,uv] of materials){const c=m?.userData?.studioStateBlend;if(!c||!uv||!m.map||m.studioStateBlendContext)continue;pending.push([m,validate(c,gltf.parser)]);}
 for(const [m,config] of pending){
  let maskSource;try{maskSource=await gltf.parser.getDependency('texture',config.mask.texture.index);}catch(error){maskSource=null;}
  if(!maskSource?.image){(m.userData.studioOptionalFailures??=[]).push({feature:'source-material-state',target:m.name,reason:'mask-texture-unavailable'});continue;}
  m.studioStateBlendContext={config,closed:false,request:0,uniformSets:new Set(),maskSource,mask:null,original:{onBeforeCompile:m.onBeforeCompile,customProgramCacheKey:m.customProgramCacheKey,defines:m.defines}};m.studioStateBlendValue=config.sourceValue;
 }
}
function install(material,ctx){
 const c=ctx.config;
 material.defines={...ctx.original.defines,USE_UV:''};
 material.onBeforeCompile=function(shader,...args){
  ctx.original.onBeforeCompile.call(material,shader,...args);
  const u=shader.uniforms;
  u.studioStateMask={value:ctx.mask};u.studioStateValue={value:material.studioStateBlendValue};u.studioStateGain={value:c.gain};
  u.studioStateAltScale={value:new Vector2().fromArray(c.alternateUv.scale)};u.studioStateAltOffset={value:new Vector2().fromArray(c.alternateUv.offset)};
  u.studioStateMaskScale={value:new Vector2().fromArray(c.mask.uvScale)};u.studioStateMaskOffset={value:new Vector2().fromArray(c.mask.uvOffset)};u.studioStateChannel={value:new Vector4().fromArray(CHANNELS[c.mask.channel])};
  if(!shader.fragmentShader.includes('#include <map_fragment>'))throw Error('Source material state requires the base map fragment');
  const declarations='uniform sampler2D studioStateMask;\nuniform float studioStateValue;\nuniform float studioStateGain;\nuniform vec2 studioStateAltScale;\nuniform vec2 studioStateAltOffset;\nuniform vec2 studioStateMaskScale;\nuniform vec2 studioStateMaskOffset;\nuniform vec4 studioStateChannel;\n';
  // glTF texture-transform convention: uv' = uv * scale + offset (same as the base map transform).
  const body='#ifdef USE_MAP\n vec4 studioStateClean = texture2D( map, vMapUv );\n vec4 studioStateAlternate = texture2D( map, vUv * studioStateAltScale + studioStateAltOffset );\n float studioStateMaskValue = dot( texture2D( studioStateMask, vUv * studioStateMaskScale + studioStateMaskOffset ), studioStateChannel );\n float studioStateWeight = clamp( ( studioStateValue - studioStateMaskValue ) * studioStateGain, 0.0, 1.0 );\n diffuseColor *= mix( studioStateClean, studioStateAlternate, studioStateWeight );\n#endif\n';
  shader.fragmentShader=declarations+shader.fragmentShader.replace('#include <map_fragment>',body);
  ctx.uniformSets.add(u);
 };
 material.customProgramCacheKey=function(){return ctx.original.customProgramCacheKey.call(material)+':studio-state-blend-v1:'+c.mask.channel;};
 ctx.installed=true;material.needsUpdate=true;
}
function restore(material,ctx){material.onBeforeCompile=ctx.original.onBeforeCompile;material.customProgramCacheKey=ctx.original.customProgramCacheKey;material.defines=ctx.original.defines;ctx.installed=false;ctx.uniformSets.clear();material.needsUpdate=true;}
export async function setSourceStateBlend(material,value){
 const ctx=material.studioStateBlendContext;if(!ctx||ctx.closed)throw Error('Source material state is unavailable');
 const c=ctx.config;if(!finite(value))throw Error('Invalid source material state value');value=Math.min(c.range[1],Math.max(c.range[0],value));const request=++ctx.request;
 material.studioStateBlendValue=value;
 // Once installed the patch stays until close: the renderer reuses a cached
 // program for an earlier key without re-running onBeforeCompile, so removing
 // and re-adding the hook would leave the program with stale uniforms. At the
 // source value the weight is clamp((v - mask) * k) with the original value.
 if(value===c.sourceValue&&!ctx.installed)return value;
 if(ctx.closed||request!==ctx.request)return material.studioStateBlendValue;
 if(!ctx.mask){const mask=ctx.maskSource.clone();mask.colorSpace=NoColorSpace;mask.needsUpdate=true;ctx.mask=mask;}
 if(!ctx.installed)install(material,ctx);
 for(const u of ctx.uniformSets)u.studioStateValue.value=value;
 return value;
}
export function closeSourceStateBlends(root){for(const m of sourceStateBlendMaterials(root)){const ctx=m.studioStateBlendContext;ctx.closed=true;ctx.request++;if(ctx.installed)restore(m,ctx);ctx.mask?.dispose();ctx.mask=null;ctx.maskSource?.dispose();ctx.maskSource=null;}}
