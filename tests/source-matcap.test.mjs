import test from 'node:test';
import assert from 'node:assert/strict';
import {MeshStandardMaterial,Texture,NoColorSpace,SRGBColorSpace,NearestFilter,LinearFilter} from 'three';
import {prepareSourceMatcapPreviews,sourceMatcapMaterials,setSourceMatcapPreview,updateSourceMatcapTime,closeSourceMatcapPreviews} from '../src/core/source-matcap.js';
function fixture(loader){
 const m=new MeshStandardMaterial();let calls=0,clones=0;
 const source=new Texture();const originalClone=source.clone;source.clone=function(){clones++;return originalClone.call(this);};
 const config={version:1,defaultEnabled:false,originalRuntimeArrayRecovered:false,timeSource:'viewer-motion-time',selectorTexture:{index:0},regionCount:5,layers:[{region:3,texture:{index:1},tint:[.7,.6,.5],colorBurst:.1,alphaBurst:.28,uvSpeed:[.2,.3],blendMode:'overlay',refraction:true,refractionDepth:.6,uvScale:[2,3],uvOffset:[.1,.2],sourceParameter:'_MatCapTex4',source:{cab:'fixture',pathId:'2'},originalRuntimeLayerId:100}]};
 m.userData.studioSurface={matcapPreview:config};
 const root={traverse(fn){fn({material:m,isMesh:true,geometry:{attributes:{uv:{}}}});}};
 const gltf={scene:root,parser:{json:{textures:[{},{}]},async getDependency(...args){calls++;return loader?loader(...args):source;}}};
 return {m,config,root,gltf,source,get calls(){return calls;},get clones(){return clones;}};
}
const shader=()=>({uniforms:{},fragmentShader:'void main() {\n#include <normal_fragment_maps>\n#include <lights_fragment_begin>\n}'});
test('default disabled is exact; enable composes hooks, samples sparse region and restores original hooks',async()=>{
 const f=fixture();let priorCalls=0;const prior=function(s){assert.equal(this,f.m);priorCalls++;s.fragmentShader+='\n// previous';};const key=()=> 'prior-key';f.m.onBeforeCompile=prior;f.m.customProgramCacheKey=key;const defines=f.m.defines;
 prepareSourceMatcapPreviews(f.gltf);assert.equal(f.calls,0);assert.equal(f.m.onBeforeCompile,prior);assert.equal(f.m.customProgramCacheKey,key);assert.equal(f.m.defines,defines);assert.equal(f.m.studioMatcapEnabled,false);
 await setSourceMatcapPreview(f.m,true);assert.equal(f.calls,2);assert.equal(f.clones,3);assert.equal(f.m.studioMatcapSelector.colorSpace,NoColorSpace);assert.equal(f.m.studioMatcapSelector.minFilter,NearestFilter);assert.equal(f.m.studioMatcapMask.magFilter,LinearFilter);assert.equal(f.m.studioMatcap0Map.colorSpace,SRGBColorSpace);
 const s=shader();f.m.onBeforeCompile(s);assert.equal(priorCalls,1);assert.match(s.fragmentShader,/studioMatcapRegion == 3.0/);assert.doesNotMatch(s.fragmentShader,/studioMatcapRegion == 0.0/);assert.match(s.fragmentShader,/1.0 - \(\(1.0-vUv.y\)/);assert.ok(s.fragmentShader.indexOf('studioMCWeight =')<s.fragmentShader.indexOf('#include <lights_fragment_begin>'));assert.equal(s.uniforms.studioMatcap0Gains.value.x,.1);assert.equal(s.uniforms.studioMatcap0Gains.value.y,.28);assert.deepEqual(s.uniforms.studioMatcap0Tint.value.toArray(),[.7,.6,.5]);assert.ok(f.m.customProgramCacheKey().startsWith('prior-key:studio-matcap-v1:'));
 updateSourceMatcapTime(f.root,12);assert.equal(s.uniforms.studioMatcapTime.value,12);updateSourceMatcapTime(f.root,NaN);assert.equal(s.uniforms.studioMatcapTime.value,12);
 await setSourceMatcapPreview(f.m,false);assert.equal(f.m.onBeforeCompile,prior);assert.equal(f.m.customProgramCacheKey,key);assert.equal(f.m.defines,defines);assert.equal(f.m.studioMatcapEnabled,false);assert.equal(f.m.studioMatcapUniforms,undefined);await setSourceMatcapPreview(f.m,true);assert.equal(f.calls,2);
});
test('disable and close invalidate pending requests before cloning or installation',async()=>{
 for(const action of ['disable','close']){let resolve;const pending=new Promise(r=>resolve=r);const f=fixture(()=>pending);prepareSourceMatcapPreviews(f.gltf);const hooks=f.m.onBeforeCompile;const enabling=setSourceMatcapPreview(f.m,true);if(action==='disable')await setSourceMatcapPreview(f.m,false);else closeSourceMatcapPreviews(f.root);resolve(f.source);await enabling;assert.equal(f.clones,0);assert.equal(f.m.studioMatcapSelector,undefined);assert.equal(f.m.studioMatcapEnabled,false);assert.equal(f.m.onBeforeCompile,hooks);if(action==='close'){assert.deepEqual(sourceMatcapMaterials(f.root),[]);await assert.rejects(setSourceMatcapPreview(f.m,true),/unavailable/);}}
});
test('newer enable wins without leaking obsolete clones',async()=>{const pending=[];const f=fixture(()=>new Promise(resolve=>pending.push(resolve)));prepareSourceMatcapPreviews(f.gltf);const a=setSourceMatcapPreview(f.m,true),b=setSourceMatcapPreview(f.m,true);pending[2](f.source);pending[3](f.source);await b;pending[0](f.source);pending[1](f.source);await a;assert.equal(f.clones,3);assert.equal(f.m.studioMatcapEnabled,true);});

test('cached shader variants keep receiving time after disable and re-enable without another compile',async()=>{
 const f=fixture();prepareSourceMatcapPreviews(f.gltf);await setSourceMatcapPreview(f.m,true);const first=shader();f.m.onBeforeCompile(first);const second=shader();f.m.onBeforeCompile(second);await setSourceMatcapPreview(f.m,false);assert.equal(f.m.studioMatcapUniforms,undefined);await setSourceMatcapPreview(f.m,true);assert.equal(f.calls,2);assert.equal(f.m.studioMatcapUniforms,second.uniforms);updateSourceMatcapTime(f.root,7.5);assert.equal(first.uniforms.studioMatcapTime.value,7.5);assert.equal(second.uniforms.studioMatcapTime.value,7.5);
});
test('invalid metadata fails without material mutation or dependencies',()=>{
 for(const change of [c=>c.version=2,c=>c.defaultEnabled=true,c=>c.regionCount=9,c=>c.layers[0].region=5,c=>c.layers[0].tint[0]=NaN,c=>c.layers[0].texture.index=2,c=>c.layers[0].alphaBurst=-1,c=>c.layers.push({...c.layers[0]}),c=>c.layers[0].blendMode='unknown',c=>c.layers[0].refractionDepth=Infinity]){const f=fixture();const hook=f.m.onBeforeCompile;change(f.config);assert.throws(()=>prepareSourceMatcapPreviews(f.gltf),/Invalid source MatCap/);assert.equal(f.m.studioMatcapContext,undefined);assert.equal(f.m.onBeforeCompile,hook);assert.equal(f.calls,0);}
});
test('close restores enabled shader and leaves direct texture properties for root disposal',async()=>{const f=fixture();const hook=f.m.onBeforeCompile;prepareSourceMatcapPreviews(f.gltf);await setSourceMatcapPreview(f.m,true);closeSourceMatcapPreviews(f.root);assert.equal(f.m.onBeforeCompile,hook);assert.equal(f.m.studioMatcapEnabled,false);assert.ok(Object.values(f.m).filter(v=>v?.isTexture).length===3);});
