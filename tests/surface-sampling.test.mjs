import {test} from 'node:test';import assert from 'node:assert/strict';
import {Texture,Group,Mesh,BoxGeometry,MeshStandardMaterial,ShaderLib} from 'three';
import {surfaceTexture,validateSurfaceUvs} from '../src/core/surface-sampling.js';
import {applySourceSurfaces} from '../src/core/source-surface.js';
import {configureModelShadows} from '../src/core/model-shadows.js';

test('surface bindings preserve independent texture-info UV channels and transforms without mutating shared storage',()=>{
 const source=new Texture({width:1024,height:512}),a=surfaceTexture(source,{texCoord:1,extensions:{KHR_texture_transform:{offset:[.2,.3],scale:[2,3],rotation:.4,texCoord:2}}}),b=surfaceTexture(source,{});
 assert.equal(a.channel,2);assert.deepEqual(a.offset.toArray(),[.2,.3]);assert.deepEqual(a.repeat.toArray(),[2,3]);assert.equal(a.rotation,.4);assert.equal(b.channel,0);assert.deepEqual(b.offset.toArray(),[0,0]);assert.equal(source.channel,0);assert.equal(a.image,source.image);
 assert.throws(()=>surfaceTexture(source,{texCoord:4}),/Unsupported/);assert.throws(()=>surfaceTexture(source,{extensions:{KHR_texture_transform:{scale:[NaN,1]}}}),/Invalid/);
 assert.throws(()=>surfaceTexture(null,{index:7}),/texture could not be loaded: 7/);
});
test('toon and skin calculations compose while each custom mask samples its original UV transform',async()=>{
 const root=new Group(),g=new BoxGeometry();g.setAttribute('uv1',g.attributes.uv.clone());const m=new MeshStandardMaterial();
 m.userData.studioSurface={version:1,skin:{scatterColor:[.6,.3,.2],distanceCm:.1,mask:{index:0,texCoord:1}},toon:{shadow:[.2,.2,.2],light:[1,1,1],shadowMap:{index:0},lightMap:{index:0}}};root.add(new Mesh(g,m));
 await applySourceSurfaces({scene:root,parser:{json:{textures:[{}]},getDependency:async()=>new Texture()}});
 const shader={uniforms:{},vertexShader:ShaderLib.standard.vertexShader,fragmentShader:ShaderLib.standard.fragmentShader};m.onBeforeCompile(shader);
 assert.match(shader.fragmentShader,/float studioBand/);assert.match(shader.fragmentShader,/float studioWrap/);assert.match(shader.fragmentShader,/texture2D\(studioSkinMap,studioSkinUv\)/);assert.match(shader.vertexShader,/studioSkinMapTransform \* vec3\(uv1,1.0\)/);assert.equal(m.defines.USE_UV1,'');
 assert.ok(shader.uniforms.studioSkinMapTransform);assert.doesNotMatch(shader.fragmentShader,/#include <lights_physical_pars_fragment>/);
 delete g.attributes.uv1;assert.throws(()=>validateSurfaceUvs(root),/UV channel missing/);
});
test('shadow policy respects alpha-test cutouts and never casts solid cards for custom/translucent coverage',()=>{
 const root=new Group(),solid=new MeshStandardMaterial(),cutout=new MeshStandardMaterial({alphaTest:.4}),blend=new MeshStandardMaterial({transparent:true}),custom=new MeshStandardMaterial();custom.userData.studioSurface={hair:{}};
 for(const m of [solid,cutout,blend,custom])root.add(new Mesh(new BoxGeometry(),m));const rows=configureModelShadows(root);
 assert.deepEqual(rows.map(r=>r.cast),[true,true,false,false]);assert.ok(rows.every(r=>r.receive));assert.equal(cutout.alphaTest,.4);assert.equal(blend.transparent,true);
});
