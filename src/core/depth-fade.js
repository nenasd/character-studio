import {MeshBasicMaterial,Color,WebGLRenderTarget,DepthTexture,UnsignedIntType,NearestFilter,Vector2,Matrix4,NoColorSpace} from 'three';

// Translucent layers whose cooked pixel shader output was decoded into an opacity expression over
// material constants and d = distance from the layer's pixel to the opaque surface behind it.
// The viewer renders an opaque-only depth pre-pass and evaluates the same expression in GLSL.
// Without a current depth pre-pass (thumbnails, diagnostics) the layer is treated as in contact:
// distance 0 and scene depth equal to the pixel depth.
const shared={depth:{value:null},size:{value:new Vector2(1,1)},inverseProjection:{value:new Matrix4()},ready:{value:0}};
let target=null;

const glslFloat=v=>{if(!Number.isFinite(v))throw Error('non-finite constant');const s=String(v);return /[.eE]/.test(s)?s:s+'.0';};
// Material expression -> GLSL (float). Only kinds produced by the compiled-shader interpreter are accepted.
export function depthFadeGlsl(e,depth=0){
 if(depth>256)throw Error('expression too deep');const g=x=>depthFadeGlsl(x,depth+1);
 switch(e?.kind){
  case 'constant':return glslFloat(e.value);
  case '__glsl':return e.code; // pre-compiled child (version 3 compiler)
  case 'sceneDepthDistance':return 'studioSourceDistance';
  case 'sceneLinearDepth':return 'studioSceneLinearDepth';case 'pixelLinearDepth':return 'studioPixelLinearDepth';
  case 'compare':{const o={lt:'<',ge:'>=',eq:'==',ne:'!='}[e.operator];if(!o)throw Error('unsupported comparison');return `((${g(e.a)})${o}(${g(e.b)})?1.0:0.0)`;}
  case 'select':return `((${g(e.condition)})!=0.0?(${g(e.a)}):(${g(e.b)}))`;
  case 'add':return `(${g(e.a)}+${g(e.b)})`;case 'multiply':return `(${g(e.a)}*${g(e.b)})`;case 'divide':return `(${g(e.a)}/${g(e.b)})`;
  case 'minimum':return `min(${g(e.a)},${g(e.b)})`;case 'maximum':return `max(${g(e.a)},${g(e.b)})`;
  case 'clamp':return `clamp(${g(e.a)},${g(e.min)},${g(e.max)})`;
  case 'absolute':return `abs(${g(e.a)})`;case 'sqrt':return `sqrt(max(${g(e.a)},0.0))`;
  case 'log2':return `log2(max(${g(e.a)},1e-30))`;case 'exp2':return `exp2(${g(e.a)})`;
  default:throw Error('unsupported expression kind '+e?.kind);
 }
}
// Version 1 records (strength/weight/radius) are the same expression with metres as source units.
function normalized(record){
 if(record?.version===1){if(!Array.isArray(record.color)||!record.color.every(v=>v===0)||![record.strength,record.fadeWeight,record.radiusMeters].every(Number.isFinite)||record.radiusMeters<=0)return null;
  const c=v=>({kind:'constant',value:v}),S=c(record.strength),fade={kind:'clamp',a:{kind:'add',a:{kind:'multiply',a:{kind:'sceneDepthDistance'},b:c(-1/record.radiusMeters)},b:c(1)},min:c(0),max:c(1)};
  return {color:[0,0,0],metersPerSourceUnit:1,opacity:{kind:'clamp',a:{kind:'add',a:{kind:'multiply',a:c(record.fadeWeight),b:{kind:'add',a:{kind:'multiply',a:S,b:fade},b:c(-record.strength)}},b:S},min:c(0),max:c(1)}};}
 if(record?.version===2&&(record.color===null||Array.isArray(record.color)&&record.color.length===3&&record.color.every(v=>Number.isFinite(v)&&v>=0&&v<=1))&&Number.isFinite(record.metersPerSourceUnit)&&record.metersPerSourceUnit>0)return {color:record.color,metersPerSourceUnit:record.metersPerSourceUnit,opacity:record.opacity};
 return null;
}

function depthFadeMaterial(source,record,glsl){
 // A null colour keeps the source base colour (factor and texture); only the opacity is replaced.
 const material=new MeshBasicMaterial({color:record.color?new Color(...record.color):(source.color?.clone?.()??new Color(1,1,1)),map:record.color?null:(source.map??null),transparent:true,depthWrite:false,side:source.side,name:source.name});
 material.userData={...source.userData,studioDepthFadeApplied:true};
 const local={metersPerUnit:{value:record.metersPerSourceUnit},unit:record.metersPerSourceUnit};
 material.userData.studioDepthFadeUniforms=local;
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,{studioSceneDepth:shared.depth,studioDepthSize:shared.size,studioInverseProjection:shared.inverseProjection,studioDepthReady:shared.ready,studioMetersPerUnit:local.metersPerUnit});
  shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vStudioViewPosition;').replace('#include <project_vertex>','#include <project_vertex>\nvStudioViewPosition = mvPosition.xyz;');
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
varying vec3 vStudioViewPosition;
uniform sampler2D studioSceneDepth;uniform vec2 studioDepthSize;uniform mat4 studioInverseProjection;uniform float studioDepthReady;uniform float studioMetersPerUnit;`).replace('#include <alphatest_fragment>',`float studioSourceDistance=0.0;
float studioPixelLinearDepth=-vStudioViewPosition.z/studioMetersPerUnit;
float studioSceneLinearDepth=studioPixelLinearDepth;
if(studioDepthReady>0.5){
 vec2 studioUv=gl_FragCoord.xy/studioDepthSize;
 float studioZ=texture2D(studioSceneDepth,studioUv).x;
 vec4 studioScene=studioInverseProjection*vec4(studioUv*2.0-1.0,studioZ*2.0-1.0,1.0);
 studioSourceDistance=distance(studioScene.xyz/studioScene.w,vStudioViewPosition)/studioMetersPerUnit;
 studioSceneLinearDepth=-(studioScene.z/studioScene.w)/studioMetersPerUnit;
}
diffuseColor.a=clamp(${glsl},0.0,1.0);
#include <alphatest_fragment>`);
 };
 material.customProgramCacheKey=()=>'studio-depth-fade-v2:'+glsl;
 return material;
}

// Replace glTF materials carrying a verified studioDepthFade record. Returns the replaced count.
export function applyDepthFadeMaterials(root){
 const replaced=new Map();let count=0;
 function replacement(m){
  if(replaced.has(m))return replaced.get(m);let result=null;
  const record=normalized(m?.userData?.studioDepthFade);
  if(record){try{result=depthFadeMaterial(m,record,depthFadeGlsl(record.opacity));}catch{result=null;}} // invalid expressions keep the source material
  replaced.set(m,result);return result;
 }
 root.traverse(node=>{
  if(!node.isMesh)return;const list=[].concat(node.material??[]);let changed=false;
  const next=list.map(m=>{const r=replacement(m);if(!r)return m;changed=true;return r;});
  if(!changed)return;node.material=Array.isArray(node.material)?next:next[0];count++;
  // Distance is converted to source units with the mesh's world scale at draw time.
  const previous=node.onBeforeRender;node.onBeforeRender=function(...args){previous?.apply(this,args);const s=this.matrixWorld.getMaxScaleOnAxis();for(const m of [].concat(this.material)){const u=m.userData?.studioDepthFadeUniforms;if(u)u.metersPerUnit.value=u.unit*s;}};
 });
 for(const [m,r] of replaced)if(r)m.dispose?.();
 return count;
}

function active(scene){let found=false;scene.traverseVisible(n=>{if(!found&&n.isMesh&&[].concat(n.material).some(m=>m?.userData?.studioDepthFadeApplied))found=true;});return found;}

// Opaque-only depth of the current view (translucent objects hidden), as the source shader's SceneDepth.
export function renderDepthFadePrepass(renderer,scene,camera){
 shared.ready.value=0;if(!active(scene))return false;
 const size=renderer.getDrawingBufferSize(new Vector2()),w=Math.max(1,Math.floor(size.x)),h=Math.max(1,Math.floor(size.y));
 if(!target){target=new WebGLRenderTarget(w,h,{depthBuffer:true,stencilBuffer:false});target.depthTexture=new DepthTexture(w,h,UnsignedIntType);target.depthTexture.minFilter=target.depthTexture.magFilter=NearestFilter;}
 else if(target.width!==w||target.height!==h)target.setSize(w,h);
 const hidden=[];scene.traverse(n=>{if((n.isMesh||n.isPoints||n.isLine||n.isSprite)&&n.visible&&[].concat(n.material).some(m=>m?.transparent)){hidden.push(n);n.visible=false;}});
 const previousTarget=renderer.getRenderTarget(),background=scene.background,autoShadow=renderer.shadowMap.autoUpdate;
 try{scene.background=null;renderer.shadowMap.autoUpdate=false;renderer.setRenderTarget(target);renderer.clear(true,true,false);renderer.render(scene,camera);}
 finally{renderer.setRenderTarget(previousTarget);scene.background=background;renderer.shadowMap.autoUpdate=autoShadow;for(const n of hidden)n.visible=true;}
 shared.depth.value=target.depthTexture;shared.size.value.set(w,h);shared.inverseProjection.value.copy(camera.projectionMatrixInverse);shared.ready.value=1;return true;
}
export function endDepthFadeFrame(){shared.ready.value=0;}
export function disposeDepthFade(){target?.dispose();target=null;shared.depth.value=null;shared.ready.value=0;}

// ---- version 3: viewer-evaluated opacity with textures, mesh attributes and scene depth ----------
// Textures are glTF texture indices added by the extractor; they are sampled raw (sRGB decoded in GLSL
// when the source texture is sRGB). Mesh UV sets and the vertex colour are passed as varyings.
function v3Glsl(e,ctx,depth=0){
 if(depth>256)throw Error('expression too deep');const g=x=>v3Glsl(x,ctx,depth+1);
 switch(e?.kind){
  case 'textureSample':{if(!Number.isInteger(e.texture)||e.texture<0||e.texture>=ctx.textures||!/^[rgba]$/.test(e.channel))throw Error('invalid texture sample');return `studioSample${e.texture}(vec2(${g(e.uv?.x)},${g(e.uv?.y)})).${e.channel}`;}
  case 'vertexUV':{if(!Number.isInteger(e.set)||e.set<0||e.set>3||!/^[xy]$/.test(e.component))throw Error('invalid uv set');ctx.uv.add(e.set);return `vStudioUv${e.set}.${e.component}`;}
  case 'vertexColor':{if(!/^[rgba]$/.test(e.channel))throw Error('invalid colour channel');ctx.color=true;return `vStudioColor.${e.channel}`;}
  case 'add':case 'multiply':case 'divide':case 'minimum':case 'maximum':case 'clamp':case 'compare':case 'select':case 'absolute':case 'sqrt':case 'log2':case 'exp2':{
   // Re-use the scalar compiler for operators; children go through this function.
   const sub={...e};for(const k of ['a','b','min','max','condition'])if(e[k])sub[k]={kind:'__glsl',code:g(e[k])};return depthFadeGlsl(sub);}
  case '__glsl':return e.code;
  default:return depthFadeGlsl(e,depth+1);
 }
}
function v3Material(source,record,samplers){
 const ctx={textures:samplers.length,uv:new Set(),color:false};const glsl=v3Glsl(record.opacity,ctx);
 const material=new MeshBasicMaterial({color:record.color?new Color(...record.color):(source.color?.clone?.()??new Color(1,1,1)),map:record.color?null:(source.map??null),transparent:true,depthWrite:false,side:source.side,name:source.name});
 material.userData={...source.userData,studioDepthFadeApplied:true};
 const local={metersPerUnit:{value:record.metersPerSourceUnit},unit:record.metersPerSourceUnit};material.userData.studioDepthFadeUniforms=local;
 const uvSets=[...ctx.uv].sort();
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,{studioSceneDepth:shared.depth,studioDepthSize:shared.size,studioInverseProjection:shared.inverseProjection,studioDepthReady:shared.ready,studioMetersPerUnit:local.metersPerUnit});
  samplers.forEach((t,i)=>{shader.uniforms['studioTexture'+i]={value:t};});
  const attributeDecl=[...uvSets.filter(s=>s>0).map(s=>`#ifndef USE_UV${s}\nattribute vec2 uv${s};\n#endif`),...(ctx.color?['#if !defined(USE_COLOR) && !defined(USE_COLOR_ALPHA)\nattribute vec4 color;\n#endif']:[])].join('\n');
  const varyings=[...uvSets.map(s=>`varying vec2 vStudioUv${s};`),...(ctx.color?['varying vec4 vStudioColor;']:[])].join('\n');
  const assign=[...uvSets.map(s=>`vStudioUv${s}=${s?'uv'+s:'uv'};`),...(ctx.color?['vStudioColor=vec4(color);']:[])].join('\n');
  shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>\nvarying vec3 vStudioViewPosition;\n${attributeDecl}\n${varyings}`).replace('#include <project_vertex>',`#include <project_vertex>\nvStudioViewPosition = mvPosition.xyz;\n${assign}`);
  const sampleFns=samplers.map((t,i)=>`uniform sampler2D studioTexture${i};\nvec4 studioSample${i}(vec2 uv){vec4 c=texture2D(studioTexture${i},uv);${t.userData.studioSrgb?'c.rgb=mix(c.rgb/12.92,pow((c.rgb+0.055)/1.055,vec3(2.4)),step(0.04045,c.rgb));':''}return c;}`).join('\n');
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
varying vec3 vStudioViewPosition;
${varyings}
uniform sampler2D studioSceneDepth;uniform vec2 studioDepthSize;uniform mat4 studioInverseProjection;uniform float studioDepthReady;uniform float studioMetersPerUnit;
${sampleFns}`).replace('#include <alphatest_fragment>',`float studioSourceDistance=0.0;
float studioPixelLinearDepth=-vStudioViewPosition.z/studioMetersPerUnit;
float studioSceneLinearDepth=studioPixelLinearDepth;
if(studioDepthReady>0.5){
 vec2 studioUv=gl_FragCoord.xy/studioDepthSize;
 float studioZ=texture2D(studioSceneDepth,studioUv).x;
 vec4 studioScene=studioInverseProjection*vec4(studioUv*2.0-1.0,studioZ*2.0-1.0,1.0);
 studioSourceDistance=distance(studioScene.xyz/studioScene.w,vStudioViewPosition)/studioMetersPerUnit;
 studioSceneLinearDepth=-(studioScene.z/studioScene.w)/studioMetersPerUnit;
}
diffuseColor.a=clamp(${glsl},0.0,1.0);
#include <alphatest_fragment>`);
 };
 material.customProgramCacheKey=()=>'studio-compiled-opacity-v3:'+glsl+':'+uvSets.join(',')+(ctx.color?':c':'')+':'+samplers.map(t=>t.userData.studioSrgb?1:0).join('');
 return material;
}
// Prepare version 3 records after glTF load (textures come from the parser). Invalid records keep the source material.
export async function prepareCompiledOpacity(gltf){
 const root=gltf?.scene,parser=gltf?.parser;if(!root||!parser)return 0;const replaced=new Map();let count=0;
 async function replacement(m){
  if(replaced.has(m))return replaced.get(m);let result=null;const record=m?.userData?.studioDepthFade;
  if(record?.version===3&&Array.isArray(record.textures)&&Number.isFinite(record.metersPerSourceUnit)&&record.metersPerSourceUnit>0&&(record.color===null||Array.isArray(record.color)&&record.color.length===3)){
   try{
    const samplers=await Promise.all(record.textures.map(async t=>{if(!Number.isInteger(t.index)||t.index<0||t.index>=(parser.json.textures?.length??0))throw Error('invalid texture');const tex=(await parser.getDependency('texture',t.index)).clone();tex.colorSpace=NoColorSpace;tex.needsUpdate=true;tex.userData={...tex.userData,studioSrgb:t.srgb!==false};return tex;}));
    result=v3Material(m,record,samplers);
   }catch{result=null;}
  }
  replaced.set(m,result);return result;
 }
 const meshes=[];root.traverse(n=>{if(n.isMesh)meshes.push(n);});
 for(const node of meshes){
  const list=[].concat(node.material??[]);let changed=false;const next=[];
  for(const m of list){const r=await replacement(m);if(r){changed=true;next.push(r);}else next.push(m);}
  if(!changed)continue;node.material=Array.isArray(node.material)?next:next[0];count++;
  const previous=node.onBeforeRender;node.onBeforeRender=function(...args){previous?.apply(this,args);const s=this.matrixWorld.getMaxScaleOnAxis();for(const m of [].concat(this.material)){const u=m.userData?.studioDepthFadeUniforms;if(u)u.metersPerUnit.value=u.unit*s;}};
 }
 for(const [m,r] of replaced)if(r)m.dispose?.();
 return count;
}
