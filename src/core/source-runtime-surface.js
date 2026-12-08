import {SRGBColorSpace,NoColorSpace,Box3,Matrix4,Vector3} from 'three';import {runtimeSurfaceGlsl} from './runtime-surface-program.js';
// baseColor (version 2 programs from compiled source shaders) replaces the material's diffuse colour before lighting.
// alphaMask (version 2, single output) discards fragments whose coverage is below the entry's cutoff.
// normal (version 2, engine-world normal encoded as N * 0.5 + 0.5) replaces the shading normal.
// Runtime parameters share one uniform object per name on the material (material.userData.studioRuntimeParameters)
// so a caller can change them live; the cooked value is the default.
const roles=[['diffuseViewTint','diffuse','studioDiffuseMap'],['directLobe','direct','studioLobeMap'],['baseColor','base','studioBaseMap'],['alphaMask','mask','studioMaskMap'],['normal','normal','studioNormalProgramMap']];
export async function prepareRuntimeSurfaces(material,config,texture){
 const plans=[],sharedSamplers=new Map(),loadedSamplers=new Set();
 for(const [role,scope,samplerPrefix] of roles){const entry=config[role];if(!entry)continue;
  if(!Array.isArray(entry.textures)||entry.textures.length>(entry.program?.version===2?12:4))throw Error('Invalid runtime surface texture table');
  // A glTF texture index includes its sampler. Matching bindings across colour, coverage and normal roles share
  // one sampler uniform so WebGL counts the texture once across the complete material shader.
  const samplerNames=entry.textures.map((binding,index)=>{
   const key=JSON.stringify([binding?.index,binding?.srgb,binding?.texCoord??0,binding?.extensions??null]);
   if(!sharedSamplers.has(key))sharedSamplers.set(key,samplerPrefix+index);
   return sharedSamplers.get(key);
  });
  const plan=runtimeSurfaceGlsl(entry.program,{scope,prefix:{direct:'rsl',diffuse:'rsv',base:'rsb',mask:'rsm',normal:'rsn'}[scope],samplerPrefix,samplerNames});
if(scope==='mask'&&(entry.program.version!==2||!Number.isFinite(entry.cutoff)||entry.cutoff<0||entry.cutoff>1))throw Error('Runtime alpha mask requires a version 2 program and a cutoff');
if(scope==='mask')plan.cutoff=entry.cutoff;
if(scope==='base'&&entry.program.version!==2)throw Error('Runtime base colour requires a version 2 program');
if(scope==='normal'&&(entry.program.version!==2||!plan.axes))throw Error('Runtime normal requires a version 2 program with engine axes');
  const shared=material.userData.studioRuntimeParameters??={};for(const p of plan.parameters??[]){if(shared[p.name]&&shared[p.name].defaultValue!==p.value)throw Error('Runtime parameter default disagrees between roles');shared[p.name]??={value:p.value,defaultValue:p.value};}
  if(!Array.isArray(entry.textures)||entry.textures.length>(entry.program.version===2?12:4)||plan.samplers.some(i=>i>=entry.textures.length))throw Error('Invalid runtime surface texture table');
  for(const {index,name} of plan.samplerUniforms){const binding=entry.textures[index];if(typeof binding.srgb!=='boolean')throw Error('Runtime texture color space missing');if(loadedSamplers.has(name))continue;const t=await texture(binding);t.colorSpace=binding.srgb?SRGBColorSpace:NoColorSpace;t.needsUpdate=true;material[name]=t;loadedSamplers.add(name);}
  plans.push({...plan,role,scope,samplerPrefix});
  material.defines??={};for(const channel of plan.uvs)if(channel>0)material.defines['USE_UV'+channel]='';
 }
 // A base colour program replaces diffuseColor.rgb entirely, so the static colour map would be sampled for nothing:
 // release it to keep fragment texture units for the program (WebGL2 guarantees 16).
 if(plans.some(p=>p.scope==='base')&&material.map){material.userData.studioStaticMapReleased=true;material.userData.studioReleasedMap=material.map;material.map=null;}
 // Likewise a normal program replaces the static normal map.
 if(plans.some(p=>p.scope==='normal')&&material.normalMap){material.userData.studioStaticNormalMapReleased=true;material.userData.studioReleasedNormalMap=material.normalMap;material.normalMap=null;}
 material.studioRuntimePlans=plans;return plans;
}
// Camera vector (toward the eye; orthographic: the view axis) and the viewer key light (first directional light), world space.
const FRAME_GLSL=`vec3 studioRuntimeCameraVector=inverseTransformDirection(isOrthographic?vec3(0.0,0.0,1.0):normalize(vViewPosition),viewMatrix);
#if NUM_DIR_LIGHTS > 0
vec3 studioRuntimeLightVector=inverseTransformDirection(directionalLights[0].direction,viewMatrix);
#else
vec3 studioRuntimeLightVector=vec3(0.0,1.0,0.0);
#endif
`;
// Engine primitive bounds centre for 'object-center-offset' nodes: the bind-pose geometry boxes of every mesh of the
// material's source component (nearest ancestor with sourceComponentInstance, else the scene), in the material mesh's
// own space. A material on several components or mesh spaces has no single value: its plans that need one are dropped
// and the static maps they released come back.
export function assignRuntimeObjectCenters(scene){
 scene.updateMatrixWorld(true);
 const componentOf=n=>{for(let p=n;p;p=p.parent)if(typeof p.userData?.sourceComponentInstance==='string')return p;return scene;};
 const users=new Map();scene.traverse(n=>{if(!n.isMesh)return;for(const m of [].concat(n.material??[]))if(m?.studioRuntimePlans?.some(p=>p.objectCenter)){if(!users.has(m))users.set(m,[]);users.get(m).push(n);}});
 for(const [m,meshes] of users){
  const components=new Set(meshes.map(componentOf)),space=meshes[0].matrixWorld;
  if(components.size!==1||meshes.some(x=>!x.matrixWorld.equals(space))){dropObjectCenterPlans(m,'material-on-several-components-or-spaces');continue;}
  const component=[...components][0],inverse=new Matrix4().copy(space).invert(),box=new Box3();
  component.traverse(n=>{if(!n.isMesh||componentOf(n)!==component||!n.geometry?.attributes?.position)return;if(!n.geometry.boundingBox)n.geometry.computeBoundingBox();
   box.union(n.geometry.boundingBox.clone().applyMatrix4(new Matrix4().multiplyMatrices(inverse,n.matrixWorld)));});
  if(box.isEmpty()){dropObjectCenterPlans(m,'component-without-geometry');continue;}
  m.userData.studioRuntimeObjectCenter={value:box.getCenter(new Vector3())};
 }
}
function dropObjectCenterPlans(m,reason){
 const kept=m.studioRuntimePlans.filter(p=>!p.objectCenter);
 if(!kept.some(p=>p.scope==='base')&&m.userData.studioStaticMapReleased){m.map=m.userData.studioReleasedMap??null;delete m.userData.studioStaticMapReleased;}
 if(!kept.some(p=>p.scope==='normal')&&m.userData.studioStaticNormalMapReleased){m.normalMap=m.userData.studioReleasedNormalMap??null;delete m.userData.studioStaticNormalMapReleased;}
 m.studioRuntimePlans=kept;m.userData.studioRuntimeObjectCenterDropped=reason;
}
// Engine game time for 'time' nodes: seconds since the page started, read by three.js at every draw.
const RUNTIME_TIME={get value(){return (globalThis.performance?.now?.()??0)/1000;}};
export function applyRuntimeSurfaces(shader,material,physicalChunk){
 const plans=material.studioRuntimePlans??[],channels=new Set(plans.flatMap(p=>p.uvs));if(!plans.length)return physicalChunk;
 // Vertex colour for runtime programs is read directly (no USE_COLOR, so the material colour is not multiplied by it).
 const color=plans.some(p=>p.vertexColor);if(color&&(material.vertexColors||material.defines?.USE_COLOR||material.defines?.USE_COLOR_ALPHA))throw Error('Runtime vertex colour conflicts with material vertex colours');
 const frame=plans.some(p=>p.frame);
 let declarations='';for(const channel of channels){declarations+=`varying vec2 studioRuntimeUv${channel};\n`;if(channel>0)material.defines['USE_UV'+channel]='';}
 if(color)declarations+='varying vec4 studioRuntimeColor;\n';
 if(frame)declarations+='varying vec3 studioRuntimeWorldNormal;\nvarying vec4 studioRuntimeWorldTangent;\nvarying vec3 studioRuntimeObjectOffset;\n';
 // Shading frame for engine-adapted programs: skinned object normal/tangent in viewer world space (vertex tangent sign kept).
 if(frame)shader.vertexShader='#ifndef USE_TANGENT\nattribute vec4 tangent;\n#endif\n'+shader.vertexShader.replace('#include <defaultnormal_vertex>',`#include <defaultnormal_vertex>
{vec3 studioT=tangent.xyz;
#ifdef USE_TANGENT
studioT=objectTangent;
#elif defined(USE_SKINNING)
studioT=(skinMatrix*vec4(tangent.xyz,0.0)).xyz;
#endif
mat3 studioM=mat3(modelMatrix);
#ifdef USE_INSTANCING
studioM=studioM*mat3(instanceMatrix);
#endif
studioRuntimeWorldNormal=normalize(studioM*objectNormal);studioRuntimeWorldTangent=vec4(normalize(studioM*studioT),tangent.w);
// Mesh origin minus eye in the mesh's own (glTF) space, which undoes the viewer's fit scaling.
studioRuntimeObjectOffset=-(inverse(modelMatrix)*vec4(cameraPosition,1.0)).xyz;}`);
 shader.vertexShader=(color?'attribute vec4 color;\n':'')+declarations+shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\n'+[...channels].map(i=>`studioRuntimeUv${i}=${i?'uv'+i:'uv'};`).join('\n')+(color?'\nstudioRuntimeColor=color;':''));
 // Vertex-stage values: computed per vertex after the UV chunk, interpolated as varyings.
 const stages=plans.flatMap(p=>p.vertexStage??[]);
 if(stages.length){const varyings=stages.map(s=>`varying float ${s.name};\n`).join('');declarations+=varyings;
  shader.vertexShader=varyings+shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\n'+stages.map(s=>`{${s.code}\n${s.name}=${s.result};}`).join('\n'));}
 shader.fragmentShader=declarations+shader.fragmentShader;
 // Shared uniforms (runtime parameters, time) may appear in several roles: each declaration line is emitted once.
 const declared=new Set();
 for(const plan of plans){const enabled={direct:'studioDirectLobeEnabled',diffuse:'studioViewTintEnabled',base:'studioBaseColorEnabled',mask:'studioAlphaMaskEnabled',normal:'studioNormalProgramEnabled'}[plan.scope];shader.uniforms[enabled]={value:1};
  const fresh=plan.declarations.split('\n').filter(line=>!line.startsWith('uniform ')||!declared.has(line));fresh.forEach(line=>declared.add(line));
  shader.fragmentShader=`uniform float ${enabled};\n${fresh.join('\n')}\n`+shader.fragmentShader;
  for(const {name} of plan.samplerUniforms)shader.uniforms[name]??={value:material[name]};
  for(const p of plan.parameters??[])shader.uniforms[p.uniform]=material.userData.studioRuntimeParameters[p.name];
  if(plan.time)shader.uniforms.studioRuntimeTime=RUNTIME_TIME;
  if(plan.objectCenter)shader.uniforms.studioRuntimeObjectCenter=material.userData.studioRuntimeObjectCenter??{value:new Vector3()};
  if(plan.scope==='mask'){const cutoff=String(plan.cutoff).includes('.')||/e/i.test(String(plan.cutoff))?String(plan.cutoff):plan.cutoff+'.';
   shader.fragmentShader=shader.fragmentShader.replace('#include <alphatest_fragment>',`#include <alphatest_fragment>
{${plan.frame?FRAME_GLSL:''}${plan.code}
if(${enabled}>0.5&&${plan.result}<${cutoff})discard;}`);}
  else if(plan.scope==='base'){shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
float studioRuntimeOcclusion=1.0;
{${plan.frame?FRAME_GLSL:''}${plan.code}
diffuseColor.rgb=mix(diffuseColor.rgb,${plan.result},${enabled});${plan.occlusion?`
studioRuntimeOcclusion=mix(1.0,clamp(${plan.occlusion},0.0,1.0),${enabled}*studioOcclusionEnabled);`:''}}`);
   // Surface occlusion acts on indirect light only, as the viewer's own ambient occlusion maps (three.js aomap_fragment).
   if(plan.occlusion){shader.uniforms.studioOcclusionEnabled={value:1};shader.fragmentShader='uniform float studioOcclusionEnabled;\n'+shader.fragmentShader.replace('#include <aomap_fragment>',`#include <aomap_fragment>
reflectedLight.indirectDiffuse*=studioRuntimeOcclusion;
#if defined( USE_CLEARCOAT )
clearcoatSpecularIndirect*=studioRuntimeOcclusion;
#endif
#if defined( USE_SHEEN )
sheenSpecularIndirect*=studioRuntimeOcclusion;
#endif
#if defined( USE_ENVMAP ) && defined( STANDARD )
reflectedLight.indirectSpecular*=computeSpecularOcclusion(saturate(dot(geometryNormal,geometryViewDir)),studioRuntimeOcclusion,material.roughness);
#endif`);}}
  else if(plan.scope==='normal'){
   // Engine axis i of the program output is viewer world axis axes[i]; the result replaces the view-space normal.
   const assign=[0,1,2].map(i=>`studioW.${plan.axes[i]}=studioE.${'xyz'[i]};`).join('');
   shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
{${plan.frame?FRAME_GLSL:''}${plan.code}
vec3 studioE=${plan.result}*2.0-1.0;vec3 studioW;${assign}
if(dot(studioW,studioW)>1e-8)normal=normalize(mix(normal,normalize((viewMatrix*vec4(studioW,0.0)).xyz),${enabled}));}`);}
  else if(plan.scope==='diffuse')shader.fragmentShader=shader.fragmentShader.replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>\n{${plan.code}\nmaterial.diffuseColor*=mix(vec3(1.0),${plan.result},${enabled});}`);
  else physicalChunk=physicalChunk.replace('reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',`reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );\n{${plan.code}\nreflectedLight.directSpecular+=directLight.color*${plan.result}*${enabled};}`);
 }
 material.userData.studioRuntimeCompiled={roles:plans.map(p=>p.role),occlusion:plans.some(p=>p.occlusion),directHook:physicalChunk.includes('reflectedLight.directSpecular+=directLight.color*'),samplers:[...new Set(plans.flatMap(p=>p.samplerUniforms.map(s=>s.name)))]};
 return physicalChunk;
}
export function validateRuntimeUvs(root){root.traverse(n=>{if(!n.isMesh)return;for(const m of [].concat(n.material??[])){if((m.studioRuntimePlans??[]).some(p=>p.frame)&&!(n.geometry.attributes.tangent&&n.geometry.attributes.normal))throw Error('Runtime shading frame requires original normals and tangents: '+n.name);for(const channel of new Set((m.studioRuntimePlans??[]).flatMap(p=>p.uvs))){const name=channel?'uv'+channel:'uv';if(!n.geometry.attributes[name])throw Error('Runtime surface requires original UV channel: '+name+' / '+n.name);}}});}
