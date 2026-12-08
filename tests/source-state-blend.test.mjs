import test from 'node:test';
import assert from 'node:assert/strict';
import {MeshStandardMaterial,Texture,NoColorSpace} from 'three';
import {prepareSourceStateBlends,sourceStateBlendMaterials,setSourceStateBlend,closeSourceStateBlends} from '../src/core/source-state-blend.js';

function fixture({maskFails=false,config:override={}}={}){
 const m=new MeshStandardMaterial();m.name='Arbitrary';m.map=new Texture();
 const mask=new Texture();mask.image={width:4,height:4};let calls=0;
 const config={version:1,kind:'masked-two-state-base-texture',parameter:'_ArbitraryScalar',sourceValue:0,range:[0,1.16],gain:6.25,alternateUv:{scale:[.5,1],offset:[.5,0]},mask:{texture:{index:1},channel:'r',uvScale:[1,1],uvOffset:[0,0]},alphaCutoff:.1,uvConvention:'gltf',...override};
 m.userData.studioStateBlend=config;
 const root={traverse(fn){fn({material:m,isMesh:true,geometry:{attributes:{uv:{}}}});}};
 const gltf={scene:root,parser:{json:{textures:[{},{}]},async getDependency(){calls++;if(maskFails)throw Error('gone');return mask;}}};
 return {m,root,gltf,mask,get calls(){return calls;}};
}
const shader=()=>({uniforms:{},fragmentShader:'void main() {\n#include <map_fragment>\n#include <alphatest_fragment>\n}'});

test('the serialized value is the default and needs no shader patch',async()=>{
 const f=fixture();const prior=function(s){s.fragmentShader+='\n// prior';},key=()=>'prior-key';f.m.onBeforeCompile=prior;f.m.customProgramCacheKey=key;
 await prepareSourceStateBlends(f.gltf);assert.equal(f.calls,1,'mask is read while package files are available');
 assert.deepEqual(sourceStateBlendMaterials(f.root),[f.m]);assert.equal(f.m.studioStateBlendValue,0);assert.equal(f.m.onBeforeCompile,prior);assert.equal(f.m.customProgramCacheKey,key);
});
test('another value mixes the alternate region through the mask and restores exactly at the source value',async()=>{
 const f=fixture();const prior=function(s){s.fragmentShader+='\n// prior';},key=()=>'prior-key';f.m.onBeforeCompile=prior;f.m.customProgramCacheKey=key;const defines=f.m.defines;
 await prepareSourceStateBlends(f.gltf);
 assert.equal(await setSourceStateBlend(f.m,.6),.6);assert.notEqual(f.m.onBeforeCompile,prior);assert.ok('USE_UV' in f.m.defines);assert.match(f.m.customProgramCacheKey(),/^prior-key:studio-state-blend-v1:r$/);
 const s=shader();f.m.onBeforeCompile(s);
 assert.match(s.fragmentShader,/\/\/ prior/);assert.doesNotMatch(s.fragmentShader,/#include <map_fragment>/);assert.match(s.fragmentShader,/mix\( studioStateClean, studioStateAlternate, studioStateWeight \)/);assert.match(s.fragmentShader,/#include <alphatest_fragment>/);
 assert.equal(s.uniforms.studioStateValue.value,.6);assert.equal(s.uniforms.studioStateGain.value,6.25);assert.deepEqual(s.uniforms.studioStateAltOffset.value.toArray(),[.5,0]);assert.deepEqual(s.uniforms.studioStateChannel.value.toArray(),[1,0,0,0]);assert.equal(s.uniforms.studioStateMask.value.colorSpace,NoColorSpace);
 assert.equal(await setSourceStateBlend(f.m,9),1.16,'values are clamped to the proven range');assert.equal(s.uniforms.studioStateValue.value,1.16);
 // Back at the source value the installed program stays and only the uniform returns
 // (re-adding a removed hook would reuse a cached program with stale uniforms).
 const hook=f.m.onBeforeCompile;assert.equal(await setSourceStateBlend(f.m,0),0);assert.equal(f.m.onBeforeCompile,hook);assert.equal(s.uniforms.studioStateValue.value,0);
 assert.equal(await setSourceStateBlend(f.m,.4),.4);assert.equal(s.uniforms.studioStateValue.value,.4,'a value after returning to the source value still reaches the program');
 closeSourceStateBlends(f.root);assert.equal(f.m.onBeforeCompile,prior);assert.equal(f.m.customProgramCacheKey,key);assert.equal(f.m.defines,defines);assert.deepEqual(sourceStateBlendMaterials(f.root),[]);await assert.rejects(setSourceStateBlend(f.m,.5),/unavailable/);
});
test('an unreadable mask leaves the model without the optional state',async()=>{
 const f=fixture({maskFails:true});await prepareSourceStateBlends(f.gltf);
 assert.deepEqual(sourceStateBlendMaterials(f.root),[]);assert.equal(f.m.userData.studioOptionalFailures[0].reason,'mask-texture-unavailable');
});
test('malformed metadata is rejected before any material is prepared',async()=>{
 for(const config of [{gain:0},{mask:{texture:{index:9},channel:'r',uvScale:[1,1],uvOffset:[0,0]}},{mask:{texture:{index:1},channel:'q',uvScale:[1,1],uvOffset:[0,0]}},{range:[1,0]},{uvConvention:'unity'}]){
  const f=fixture({config});await assert.rejects(prepareSourceStateBlends(f.gltf),/Invalid source material state/);assert.equal(f.m.studioStateBlendContext,undefined);
 }
});
