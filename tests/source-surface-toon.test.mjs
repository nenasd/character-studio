import test from 'node:test';import assert from 'node:assert/strict';
import {Group,Mesh,BufferGeometry,Float32BufferAttribute,MeshStandardMaterial,ShaderLib,ShaderChunk,Texture} from 'three';
import {applySourceSurfaces} from '../src/core/source-surface.js';

async function compiled(surface){
 const m=new MeshStandardMaterial();m.userData.studioSurface={version:1,...surface};
 const g=new BufferGeometry();g.setAttribute('position',new Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));g.setAttribute('uv',new Float32BufferAttribute([0,0,1,0,0,1],2));
 const scene=new Group();scene.add(new Mesh(g,m));
 await applySourceSurfaces({scene,parser:{json:{textures:[{},{}]},getDependency:async()=>new Texture()}});
 const shader={uniforms:{},vertexShader:ShaderLib.physical.vertexShader,fragmentShader:ShaderLib.physical.fragmentShader};m.onBeforeCompile(shader);return shader.fragmentShader;
}
const toon={shadow:[.5,.4,.4],light:[.9,.8,.8]};

test('toon palette drives diffuse only; specular keeps the cosine-weighted irradiance',async()=>{
 assert.ok(ShaderChunk.lights_physical_pars_fragment.includes('irradiance * BRDF_GGX('),'three anchor present');
 const fs=await compiled({toon});
 assert.ok(fs.includes('vec3 studioSpecularIrradiance = dotNL * directLight.color * studioSpecularScale;'));
 assert.ok(fs.includes('studioSpecularIrradiance * BRDF_GGX('),'direct specular uses dotNL * light');
 assert.ok(!/[^r]irradiance \* BRDF_GGX\(/.test(fs.replace(/studioSpecularIrradiance/g,'')),'no specular term uses the palette irradiance');
 assert.ok(fs.includes('reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );'),'diffuse anchor kept for later patches');
});

test('skin scattering still finds the diffuse anchor after the toon patch',async()=>{
 const fs=await compiled({toon,skin:{mask:{index:0},scatterColor:[1,.3,.2],distanceCm:.5}});
 assert.ok(fs.includes('studioWrap')&&fs.includes('studioSpecularIrradiance * BRDF_GGX('));
});

test('comparison switches update compiled uniforms and persist for later compiles',async()=>{
 const {setSourceShading,sourceToonMaterials}=await import('../src/core/source-surface.js');
 const m=new MeshStandardMaterial();m.userData.studioSurface={version:1,toon};const plain=new MeshStandardMaterial();
 const g=new BufferGeometry();g.setAttribute('position',new Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));g.setAttribute('uv',new Float32BufferAttribute([0,0,1,0,0,1],2));
 const scene=new Group();scene.add(new Mesh(g,m),new Mesh(g,plain));
 await applySourceSurfaces({scene,parser:{json:{textures:[]},getDependency:async()=>new Texture()}});
 assert.deepEqual(sourceToonMaterials(scene),[m]);
 assert.equal(setSourceShading(scene,'specular',false),1);
 let shader={uniforms:{},vertexShader:ShaderLib.physical.vertexShader,fragmentShader:ShaderLib.physical.fragmentShader};m.onBeforeCompile(shader);
 assert.equal(shader.uniforms.studioSpecularScale.value,0,'state applied at compile');assert.equal(shader.uniforms.studioToonEnabled.value,1);
 setSourceShading(scene,'toon',false);assert.equal(shader.uniforms.studioToonEnabled.value,0,'live uniform updated');
 setSourceShading(scene,'specular',true);assert.equal(shader.uniforms.studioSpecularScale.value,1);
 assert.throws(()=>setSourceShading(scene,'other',false),/Unsupported/);
});
