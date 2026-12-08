import {ShaderChunk,Color,Vector2} from 'three';
import {surfaceTexture,applySurfaceSampling,validateSurfaceUvs} from './surface-sampling.js';
import {surfaceGlsl} from './surface-program.js';
import {prepareSourceOpacityPreviews} from './source-opacity.js';
import {prepareSourceMatcapPreviews} from './source-matcap.js';
import {prepareSourceStateBlends} from './source-state-blend.js';
import {prepareRuntimeSurfaces,applyRuntimeSurfaces,validateRuntimeUvs,assignRuntimeObjectCenters} from './source-runtime-surface.js';
// Viewer comparison switches for the toon approximation (not saved state).
function sourceShadingState(m){return m.userData.studioShadingState??={toon:true,specular:true};}
export function sourceToonMaterials(root){const rows=new Set();root?.traverse(n=>[].concat(n.material??[]).forEach(m=>{if(m?.userData?.studioSurface?.toon)rows.add(m);}));return [...rows];}
export function setSourceShading(root,feature,enabled){if(!['toon','specular'].includes(feature))throw Error('Unsupported shading switch');const rows=sourceToonMaterials(root);
 for(const m of rows){sourceShadingState(m)[feature]=!!enabled;const u=m.studioSurfaceUniforms,key=feature==='toon'?'studioToonEnabled':'studioSpecularScale';if(u?.[key])u[key].value=enabled?1:0;}return rows.length;}
export async function applySourceSurfaces(gltf){
 prepareSourceOpacityPreviews(gltf);
 const materials=new Set();gltf.scene.traverse(n=>[].concat(n.material??[]).forEach(m=>materials.add(m)));
 for(const m of materials){const config=m.userData?.studioSurface;if(config?.version!==1)continue;
  if(config.skin&&(!Array.isArray(config.skin.scatterColor)||config.skin.scatterColor.length!==3||!config.skin.scatterColor.every(v=>Number.isFinite(v)&&v>=0&&v<=1e4)||!Number.isFinite(config.skin.distanceCm)||config.skin.distanceCm<0))throw Error('Invalid source scattering profile');
  if(config.hair&&(!Array.isArray(config.hair.uvOffset)||config.hair.uvOffset.length!==2||!config.hair.uvOffset.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e6)))throw Error('Invalid source strand coordinates');
  if(config.toon&&![config.toon.shadow,config.toon.light].every(c=>Array.isArray(c)&&c.length===3&&c.every(v=>Number.isFinite(v)&&v>=0&&v<=1e4)))throw Error('Invalid source toon palette');
  async function texture(info){if(!Number.isInteger(info?.index)||info.index<0||info.index>=gltf.parser.json.textures.length)throw Error('Invalid source surface texture');return surfaceTexture(await gltf.parser.getDependency('texture',info.index),info);}
  if(config.skin)m.studioSkinMap=await texture(config.skin.mask);if(config.hair)m.studioStrandMap=await texture(config.hair.alphaTexture);
  if(config.toon?.shadowMap)m.studioToonShadowMap=await texture(config.toon.shadowMap);
  if(config.toon?.lightMap)m.studioToonLightMap=await texture(config.toon.lightMap);
  if(config.toon?.skinMask)m.studioToonSkinMask=await texture(config.toon.skinMask);
  await prepareRuntimeSurfaces(m,config,texture);
  const alpha=config.hair?surfaceGlsl(config.hair.program):null;m.defines??={};m.defines.USE_UV='';
  if(config.hair){m.depthWrite=!m.transparent;m.forceSinglePass=true;}
  for(const key of ['studioSkinMap','studioStrandMap','studioToonShadowMap','studioToonLightMap','studioToonSkinMask'])if(m[key]?.channel>0)m.defines['USE_UV'+m[key].channel]='';
  const previous=m.onBeforeCompile;
  m.onBeforeCompile=shader=>{
   previous.call(m,shader);
   let physicalChunk=ShaderChunk.lights_physical_pars_fragment;
   if(config.toon){
    shader.uniforms.studioToonShadow={value:new Color().fromArray(config.toon.shadow)};shader.uniforms.studioToonLight={value:new Color().fromArray(config.toon.light)};shader.uniforms.studioToonEnabled={value:sourceShadingState(m).toon?1:0};shader.uniforms.studioSpecularScale={value:sourceShadingState(m).specular?1:0};
    let declarations='uniform vec3 studioToonShadow;\nuniform vec3 studioToonLight;\nuniform float studioToonEnabled;\nuniform float studioSpecularScale;\n';
    if(m.studioToonShadowMap&&m.studioToonLightMap){shader.uniforms.studioToonShadowMap={value:m.studioToonShadowMap};shader.uniforms.studioToonLightMap={value:m.studioToonLightMap};shader.uniforms.studioRegionPaletteEnabled={value:1};declarations+='uniform sampler2D studioToonShadowMap;\nuniform sampler2D studioToonLightMap;\nuniform float studioRegionPaletteEnabled;\n';}
    if(m.studioToonSkinMask){shader.uniforms.studioToonSkinMask={value:m.studioToonSkinMask};shader.uniforms.studioSkinRegionEnabled={value:1};declarations+='uniform sampler2D studioToonSkinMask;\nuniform float studioSkinRegionEnabled;\n';}
    shader.fragmentShader=declarations+shader.fragmentShader;
    const sourceShadow=m.studioToonShadowMap?'mix(studioToonShadow,texture2D(studioToonShadowMap,studioToonShadowUv).rgb,studioRegionPaletteEnabled)':'studioToonShadow',sourceLight=m.studioToonLightMap?'mix(studioToonLight,texture2D(studioToonLightMap,studioToonLightUv).rgb,studioRegionPaletteEnabled)':'studioToonLight';
    physicalChunk=physicalChunk.replace('vec3 irradiance = dotNL * directLight.color;',`float studioBand = smoothstep(0.32,0.38,dotNL);
${m.studioToonSkinMask?'studioBand = mix(studioBand,smoothstep(0.20,0.60,dotNL),texture2D(studioToonSkinMask,studioToonSkinUv).g * studioSkinRegionEnabled);':''}
vec3 studioPalette = mix(${sourceShadow},${sourceLight},studioBand);
vec3 irradiance = mix(vec3(dotNL),studioPalette * mix(0.30,1.0,studioBand),studioToonEnabled) * directLight.color;
vec3 studioSpecularIrradiance = dotNL * directLight.color * studioSpecularScale;`);
    // The palette is a diffuse approximation. Specular BRDFs assume the cosine
    // factor is already applied; keeping it avoids unbounded values where dotNL->0.
    for(const term of ['BRDF_GGX','BRDF_Sheen'])physicalChunk=physicalChunk.replace(`irradiance * ${term}(`,`studioSpecularIrradiance * ${term}(`);

   }
   if(config.skin){
    const skin=config.skin,distance=skin.distanceCm*.01,strength=1-Math.exp(-Math.max(0,distance)/.001);
    shader.uniforms.studioSkinMap={value:m.studioSkinMap};shader.uniforms.studioScatter={value:new Color().fromArray(skin.scatterColor)};shader.uniforms.studioScatterStrength={value:strength,original:strength};
    shader.fragmentShader='uniform sampler2D studioSkinMap;\nuniform vec3 studioScatter;\nuniform float studioScatterStrength;\nfloat studioSkinWeight;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nstudioSkinWeight = texture2D(studioSkinMap,studioSkinUv).g;');
    physicalChunk=physicalChunk.replace('reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',`reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
float studioRawNL = dot(geometryNormal,directLight.direction);
float studioWrap = max(clamp((studioRawNL + 0.5)/1.5,0.0,1.0)-max(studioRawNL,0.0),0.0);
reflectedLight.directDiffuse += directLight.color * material.diffuseColor * studioScatter * (studioWrap * studioSkinWeight * studioScatterStrength * RECIPROCAL_PI);`);

   }
   physicalChunk=applyRuntimeSurfaces(shader,m,physicalChunk);
   if(config.toon||config.skin||m.studioRuntimePlans.length)shader.fragmentShader=shader.fragmentShader.replace('#include <lights_physical_pars_fragment>',physicalChunk);
   if(alpha){shader.uniforms.studioStrandMap={value:m.studioStrandMap};shader.uniforms.studioStrandOffset={value:new Vector2().fromArray(config.hair.uvOffset)};
    shader.uniforms.studioStrandEnabled={value:1};shader.fragmentShader='uniform sampler2D studioStrandMap;\nuniform vec2 studioStrandOffset;\nuniform float studioStrandEnabled;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <alphamap_fragment>',`#include <alphamap_fragment>
#ifdef FLAT_SHADED
vec3 studioStrandNormal = normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
#else
vec3 studioStrandNormal = normalize(vNormal);
#endif
float studioFacing = abs(dot(studioStrandNormal,normalize(vViewPosition)));
float studioAlphaSample = texture2D(studioStrandMap,studioStrandUv + studioStrandOffset).a;
${alpha}
diffuseColor.a = mix(1.0,diffuseColor.a,studioStrandEnabled);`);
   }
   applySurfaceSampling(shader,m);
   m.userData.studioSurfaceCompiled=true;
   m.studioSurfaceUniforms=shader.uniforms;
  };
  const runtimeKey=JSON.stringify([config.diffuseViewTint?.program,config.directLobe?.program,config.baseColor?.program,config.alphaMask?.program,config.alphaMask?.cutoff,config.normal?.program]);
  m.customProgramCacheKey=()=>`studio-surface-v6:${runtimeKey}:${JSON.stringify(m.studioRuntimePlans.map(p=>[p.scope,p.samplerUniforms]))}:${!!config.skin}:${!!config.toon}:${!!config.toon?.shadowMap}:${!!config.toon?.skinMask}:${alpha??''}:${['studioSkinMap','studioStrandMap','studioToonShadowMap','studioToonLightMap','studioToonSkinMask'].map(k=>m[k]?.channel??'-').join(',')}`;m.needsUpdate=true;
 }
 assignRuntimeObjectCenters(gltf.scene);
 validateSurfaceUvs(gltf.scene);
 validateRuntimeUvs(gltf.scene);
 prepareSourceMatcapPreviews(gltf);
 await prepareSourceStateBlends(gltf);
}
