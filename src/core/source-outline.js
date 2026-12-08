import {MeshBasicMaterial,BackSide,SkinnedMesh,Mesh,Color,Vector3} from 'three';
import {surfaceTexture} from './surface-sampling.js';

// Viewer approximation of a source front-culled outline pass (inverted hull).
// Inputs come from the converted material (`extras.studioOutline`) and the
// original auxiliary vertex channels kept by the glTF bridge. Global runtime
// values of the game (style/tint/depth scale, deferred lighting) are not
// recovered; they are fixed viewer choices recorded in the material config.
const ATTRIBUTES={color:'_source_color',tangent:'_source_tangent',normalTangentSpace:'_source_texcoord_1'};
const finite=(v,limit)=>Number.isFinite(v)&&Math.abs(v)<=limit;

export function validateSourceOutline(config){
 if(config?.version!==1||config.model!=='source-front-cull-pass-inverted-hull-approximation')throw Error('Unsupported source outline contract');
 if(!finite(config.width,100)||config.width<=0||!finite(config.zOffset,10))throw Error('Invalid source outline width');
 if(!Array.isArray(config.colors)||config.colors.length!==5||!config.colors.every(c=>Array.isArray(c)&&c.length===3&&c.every(v=>finite(v,1e4)&&v>=0)))throw Error('Invalid source outline colors');
 if(JSON.stringify(config.regionThresholds)!=='[0.8,0.6,0.4,0.2]')throw Error('Unsupported source outline region thresholds');
 if(config.regionTexture!==null&&!Number.isInteger(config.regionTexture?.index))throw Error('Invalid source outline region texture');
 if(JSON.stringify(config.vertexAttributes)!==JSON.stringify({color:'_SOURCE_COLOR',tangent:'_SOURCE_TANGENT',normalTangentSpace:'_SOURCE_TEXCOORD_1'}))throw Error('Unsupported source outline vertex inputs');
 if(config.tangentFrame?.bitangent!=='-cross(normal,tangent)*w')throw Error('Unsupported source outline tangent frame');
 return config;
}

// Load-time: validate configs and load region textures onto the source
// material so the model's ResourceScope owns them. No scene objects are added.
// Optional-feature failures are recorded on the model root and never block loading.
export function recordOptionalFailure(root,feature,target,error){const row={feature,target:String(target??''),reason:String(error?.message??error).slice(0,300)};(root.userData.studioOptionalFailures??=[]).push(row);console.warn('[optional feature skipped]',JSON.stringify(row));return row;}
export async function prepareSourceOutlines(gltf){
 const materials=new Set();gltf.scene.traverse(n=>[].concat(n.material??[]).forEach(m=>materials.add(m)));
 for(const m of materials){const config=m.userData?.studioOutline;if(config===undefined)continue;
  try{validateSourceOutline(config);
   if(config.regionTexture){const index=config.regionTexture.index;if(index<0||index>=(gltf.parser.json.textures?.length??0))throw Error('Invalid source outline region texture');
    m.studioOutlineRegionMap=surfaceTexture(await gltf.parser.getDependency('texture',index),config.regionTexture);}
  }catch(error){delete m.userData.studioOutline;if(m.studioOutlineRegionMap){m.studioOutlineRegionMap.dispose?.();delete m.studioOutlineRegionMap;}recordOptionalFailure(gltf.scene,'outline-prepare',m.name,error);}
 }
}

function outlineMaterial(source,config,unit){
 const material=new MeshBasicMaterial({name:(source.name||'material')+' · outline',side:BackSide,map:source.map??null,color:new Color(1,1,1),alphaTest:source.alphaTest??0,toneMapped:source.toneMapped});
 material.userData.studioOutlineSource=source.name;
 const region=source.studioOutlineRegionMap??null;if(region)material.studioOutlineRegionMap=region;
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,{studioOutlineWidth:{value:config.width},studioOutlineZOffset:{value:config.zOffset},studioOutlineUnit:unit,
   studioOutlineColors:{value:config.colors.map(c=>new Vector3().fromArray(c))},studioOutlineRegion:{value:region}});
  shader.vertexShader=`attribute vec4 ${ATTRIBUTES.color};\nattribute vec4 ${ATTRIBUTES.tangent};\nattribute vec2 ${ATTRIBUTES.normalTangentSpace};\nuniform float studioOutlineWidth;\nuniform float studioOutlineZOffset;\nuniform float studioOutlineUnit;\n`+shader.vertexShader
   .replace('#include <skinning_vertex>',`#include <skinning_vertex>
vec3 studioN = normalize(normal);
vec3 studioT = ${ATTRIBUTES.tangent}.xyz;
vec3 studioB = -cross(studioN, studioT) * ${ATTRIBUTES.tangent}.w;
vec2 studioE = ${ATTRIBUTES.normalTangentSpace};
vec3 studioOutlineDir = studioE.x * studioT + studioE.y * studioB + sqrt(1.0 - min(dot(studioE, studioE), 1.0)) * studioN;
#ifdef USE_SKINNING
studioOutlineDir = (skinMatrix * vec4(studioOutlineDir, 0.0)).xyz;
#endif`)
   .replace('#include <project_vertex>',`vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
vec3 studioView = normalMatrix * studioOutlineDir;
vec2 studioDir = normalize(vec3(studioView.xy, 0.00001)).xy;
float studioDepth = -mvPosition.z / studioOutlineUnit;
vec3 studioS = clamp(vec3(studioDepth * 10.0, studioDepth - 0.1, studioDepth * 0.5 - 1.05), 0.0, 1.0);
float studioW = studioS.x * 0.00105;
studioW = mix(studioW, 0.005, studioS.y);
studioW = mix(studioW, 0.0035, studioS.z);
studioW *= ${ATTRIBUTES.color}.r * studioOutlineWidth * studioOutlineUnit;
mvPosition.xy += studioDir * studioW;
mvPosition.xyz += normalize(mvPosition.xyz) * (${ATTRIBUTES.color}.g - 0.502) * studioOutlineZOffset * studioOutlineUnit;
gl_Position = projectionMatrix * mvPosition;`);
  shader.fragmentShader=`uniform vec3 studioOutlineColors[5];\n${region?'uniform sampler2D studioOutlineRegion;\n':''}`+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
{
 vec3 studioC = diffuseColor.rgb;
 float studioV = max(studioC.r, max(studioC.g, studioC.b));
 float studioSat = (studioV - min(studioC.r, min(studioC.g, studioC.b))) / (studioV + 0.0001);
 diffuseColor.rgb = studioC * (0.8 - 0.2 * (studioV - studioSat + 1.0));
 ${region&&source.map?`float studioRegion = texture2D(studioOutlineRegion, vMapUv).r;
 vec3 studioTint = studioRegion < 0.2 ? studioOutlineColors[4] : studioRegion < 0.4 ? studioOutlineColors[3] : studioRegion < 0.6 ? studioOutlineColors[2] : studioRegion < 0.8 ? studioOutlineColors[1] : studioOutlineColors[0];`:'vec3 studioTint = studioOutlineColors[0];'}
 diffuseColor.rgb *= studioTint;
}`);
 };
 material.customProgramCacheKey=()=>`studio-outline-v1:${!!region&&!!source.map}`;
 return material;
}

// After the model's load-time traversals (parts, shadows, candidate checks),
// add one outline child per eligible mesh. Outline materials are registered in
// the model's ResourceScope; geometry, skeleton and morph weights are shared.
export function attachSourceOutlines(root,scope){
 const unit={value:1},meshes=[];root.traverse(n=>{if(n.isMesh&&!n.userData.studioOutline&&!n.children.some(c=>c.userData?.studioOutline))meshes.push(n);});const attached=[];
 for(const mesh of meshes){let outline=null,created=[];
  try{
  const materials=[].concat(mesh.material??[]),configs=materials.map(m=>m?.userData?.studioOutline);if(!configs.some(Boolean))continue;
  const attributes=mesh.geometry?.attributes??{};if(!attributes.normal||Object.values(ATTRIBUTES).some(name=>attributes[name]?.count!==attributes.position?.count))continue;
  const outlineMaterials=materials.map((m,i)=>{if(!configs[i]){const hidden=new MeshBasicMaterial({visible:false});hidden.userData.studioOutlinePlaceholder=true;return hidden;}return outlineMaterial(m,configs[i],unit);});created=outlineMaterials;
  outline=mesh.isSkinnedMesh?new SkinnedMesh(mesh.geometry,Array.isArray(mesh.material)?outlineMaterials:outlineMaterials[0]):new Mesh(mesh.geometry,Array.isArray(mesh.material)?outlineMaterials:outlineMaterials[0]);
  outline.name=(mesh.name||'mesh')+'__studio_outline';outline.userData.studioOutline=true;outline.castShadow=false;outline.receiveShadow=false;outline.frustumCulled=mesh.frustumCulled;outline.raycast=()=>{};
  if(mesh.morphTargetInfluences){outline.morphTargetInfluences=mesh.morphTargetInfluences;outline.morphTargetDictionary=mesh.morphTargetDictionary;}
  if(mesh.isSkinnedMesh){outline.bindMode=mesh.bindMode;outline.bind(mesh.skeleton,mesh.bindMatrix);}
  outline.visible=configs.find(Boolean).defaultEnabled!==false;
  outline.onBeforeRender=()=>{unit.value=mesh.matrixWorld.getMaxScaleOnAxis()||1;};
  mesh.add(outline);for(const m of outlineMaterials)scope?.material(m);attached.push(outline);
  }catch(error){if(outline?.parent)outline.parent.remove(outline);for(const m of created)m.dispose?.();recordOptionalFailure(root,'outline-attach',mesh.name,error);}
 }
 root.userData.studioOutlines={version:1,count:attached.length,enabled:attached.some(o=>o.visible)};
 return attached.length;
}

export function sourceOutlineMeshes(root){const rows=[];root?.traverse(n=>{if(n.userData?.studioOutline)rows.push(n);});return rows;}
export function setSourceOutlinesEnabled(root,enabled){const rows=sourceOutlineMeshes(root);for(const o of rows)o.visible=!!enabled;root?.traverse(n=>{if(n.userData?.studioOutlines)n.userData.studioOutlines.enabled=!!enabled&&rows.length>0;});return rows.length;}
