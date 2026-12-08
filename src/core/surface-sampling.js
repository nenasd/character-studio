import {NoColorSpace} from 'three';

// A glTF texture index identifies storage/sampler, not a material's UV binding.
export function surfaceTexture(source,info){
 if(!source?.isTexture)throw Error('Source surface texture could not be loaded: '+(info?.index??'unknown'));
 const transform=info.extensions?.KHR_texture_transform;
 const channel=transform?.texCoord??info.texCoord??0;
 if(!Number.isInteger(channel)||channel<0||channel>3)throw Error('Unsupported source surface UV channel');
 const t=source.clone();t.channel=channel;t.colorSpace=NoColorSpace;
 if(transform){
  const offset=transform.offset??[0,0],scale=transform.scale??[1,1],rotation=transform.rotation??0;
  if(offset.length!==2||scale.length!==2||![...offset,...scale,rotation].every(Number.isFinite))throw Error('Invalid source surface UV transform');
  t.offset.fromArray(offset);t.repeat.fromArray(scale);t.rotation=rotation;t.matrixAutoUpdate=true;
 }
 if(t.matrixAutoUpdate)t.updateMatrix();t.needsUpdate=true;return t;
}

export function applySurfaceSampling(shader,material){
 const entries=[['studioSkinMap','studioSkinUv'],['studioStrandMap','studioStrandUv'],['studioToonShadowMap','studioToonShadowUv'],['studioToonLightMap','studioToonLightUv'],['studioToonSkinMask','studioToonSkinUv']].filter(([name])=>material[name]);
 let declarations='',assignments='';
 for(const [name,uv] of entries){
  const t=material[name],attribute=t.channel===0?'uv':`uv${t.channel}`;
  shader.uniforms[name+'Transform']={value:t.matrix};
  declarations+=`uniform mat3 ${name}Transform;\nvarying vec2 ${uv};\n`;
  assignments+=`${uv} = (${name}Transform * vec3(${attribute},1.0)).xy;\n`;
  shader.fragmentShader=`varying vec2 ${uv};\n`+shader.fragmentShader;
 }
 shader.vertexShader=declarations+shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\n'+assignments);
}

export function validateSurfaceUvs(root){
 root.traverse(n=>{if(!n.isMesh)return;for(const m of [].concat(n.material??[]))for(const name of ['studioSkinMap','studioStrandMap','studioToonShadowMap','studioToonLightMap','studioToonSkinMask']){
  const t=m[name];if(!t)continue;const attribute=t.channel===0?'uv':`uv${t.channel}`;
  if(!n.geometry?.attributes[attribute])throw Error(`Source surface UV channel missing: ${name} / ${attribute}`);
 }});
}
