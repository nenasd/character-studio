import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import pngjs from 'pngjs';
import {applyUnityOpacity,sourceBlend} from '../tools/unity-opacity.mjs';

test('one fully selected serialized-material baseline preserves alpha and source depth-write with matching clamp modes',async()=>{
 const dir=await fs.mkdtemp(path.resolve('.cache/alpha-baseline-'));try{const image=new pngjs.PNG({width:2,height:1});image.data.set([100,120,130,0,100,120,130,128]);await fs.writeFile(path.join(dir,'base.png'),pngjs.PNG.sync.write(image));const source={textures:[{parameter:'_MainTex',file:'base.png',source:{id:1},wrapS:33071,wrapT:33071}]},alpha={kind:'swizzle',channels:'a',a:{kind:'texture',ref:{file:path.join(dir,'base.png'),source:JSON.stringify({id:1}),srgb:false,wrapS:'TA_Clamp',wrapT:'TA_Clamp'}}},m={pbrMetallicRoughness:{baseColorTexture:{index:0}},extras:{}},row={applied:{baseColorTexture:{parameter:'_MainTex'}},issues:[]};const blend=state(5,10);blend.zWrite=f(1);let actual;await applyUnityOpacity({},m,source,row,{appearanceScope:'serialized-material-baseline',selectedPassId:'0/1',appearanceCandidates:[{sha256:'only',states:[blend],targetCount:1,alpha,hasDiscard:false}]},dir,async ref=>{actual=pngjs.PNG.sync.read(await fs.readFile(path.join(dir,ref.file)));return{info:{index:1}};});assert.equal(m.alphaMode,'BLEND');assert.deepEqual([actual.data[3],actual.data[7]],[0,128]);assert.equal(m.extras.studioUnityDepthWrite,true);}finally{await fs.rm(dir,{recursive:true});}
});
import {Group,Mesh,PlaneGeometry,MeshStandardMaterial,Texture,NormalBlending,SRGBColorSpace} from 'three';
import {prepareSourceOpacityPreviews,setSourceOpacityPreview,closeSourceOpacityPreviews,sourceOpacityMaterials} from '../src/core/source-opacity.js';
const f=val=>({val,name:'<noninit>'}),state=(src,dst)=>({blend:[{srcBlend:f(src),destBlend:f(dst),blendOp:f(0),colMask:f(15)}],zWrite:f(0)});
test('blend state uses serialized values or actual instance overrides, never an absent runtime factor',()=>{
 assert.equal(sourceBlend(state(1,0),{}).mode,'opaque');assert.equal(sourceBlend(state(5,10),{}).mode,'alpha');assert.equal(sourceBlend(state(1,5),{}).mode,'transmittance');
 const s=state(1,0);s.blend[0].destBlend={val:10,name:'_RuntimeBlend'};assert.equal(sourceBlend(s,{floats:{}}),null);assert.equal(sourceBlend(s,{floats:{_RuntimeBlend:10}}).mode,'premultiplied');
 const coverage=state(1,0);coverage.alphaToMask=f(1);assert.equal(sourceBlend(coverage,{}),null);
 const masked=state(1,0);masked.blend[0].colMask=f(0);assert.equal(sourceBlend(masked,{}).mode,'no-color-write');
});

test('opaque MRT cutout uses the proven discard coverage and refuses unknown or conflicting masks',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'unity-cutout-'));try{
  const image=new pngjs.PNG({width:2,height:1});image.data.set([100,150,200,51,50,60,70,179]);await fs.writeFile(path.join(dir,'base.png'),pngjs.PNG.sync.write(image));
  const channel={kind:'swizzle',channels:'a',a:{kind:'texture',ref:{file:path.join(dir,'base.png'),source:'base',srgb:false}}},coverage={kind:'compare',operator:'ge',a:channel,b:{kind:'constant',value:.5}},m={name:'Cutout',pbrMetallicRoughness:{baseColorTexture:{index:0}},extras:{}},source={textures:[{parameter:'_MainTex',file:'base.png',source:'base'}]},row={applied:{baseColorTexture:{parameter:'_MainTex'}},issues:[]};
  const candidates=['a','b'].map(sha256=>({sha256,states:[state(1,0)],targetCount:4,hasDiscard:true,coverage,alpha:null}));let derived;
  await applyUnityOpacity({},m,source,row,{appearanceCandidates:candidates},dir,async ref=>{derived=pngjs.PNG.sync.read(await fs.readFile(path.join(dir,ref.file)));return {info:{index:1}};});
  assert.equal(m.alphaMode,'MASK');assert.equal(m.alphaCutoff,.5);assert.equal(derived.data[3],0);assert.equal(derived.data[7],255);assert.equal(row.applied.compiledOpacity.evidence,'source-discard-predicate-consensus');
  for(const altered of [null,{kind:'constant',value:1}]){const bad={applied:{},issues:[]},target={pbrMetallicRoughness:{},extras:{}};await applyUnityOpacity({},target,source,bad,{appearanceCandidates:[candidates[0],{...candidates[1],coverage:altered}]},dir,()=>{throw Error('must not bake')});assert.equal(target.alphaMode,undefined);assert.equal(bad.issues[0].code,'source-cutout-function-unresolved-or-disagrees');}
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('MRT alpha and unknown opacity cannot silently turn source control textures into transparency',async()=>{
 const m={alphaMode:'OPAQUE',pbrMetallicRoughness:{},extras:{}},row={applied:{},issues:[]},source={floats:{}};
 const alpha={kind:'constant',value:.3},recovered={appearanceCandidates:[{sha256:'a',states:[state(5,10)],targetCount:4,hasDiscard:false,alpha}]};
 await applyUnityOpacity({},m,source,row,recovered,'.',()=>{throw Error('must not bake')});assert.equal(m.alphaMode,'OPAQUE');assert.equal(row.issues[0].code,'source-alpha-runtime-or-coverage-unresolved');
 const opaque={appearanceCandidates:[{sha256:'a',states:[state(1,0)],targetCount:4,hasDiscard:false,alpha:null}]};await applyUnityOpacity({},m,source,row,opaque,'.',()=>{});assert.equal(row.applied.compiledOpacity.mode,'OPAQUE');
});
test('verified single-target alpha uses its original channel, overriding an unrelated base alpha',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'unity-alpha-'));try{
  const base=new pngjs.PNG({width:2,height:1}),mask=new pngjs.PNG({width:2,height:1});base.data.set([100,150,200,9,50,60,70,230]);mask.data.set([51,0,0,255,179,0,0,255]);await fs.writeFile(path.join(dir,'base.png'),pngjs.PNG.sync.write(base));await fs.writeFile(path.join(dir,'mask.png'),pngjs.PNG.sync.write(mask));
  const expr={kind:'swizzle',channels:'r',a:{kind:'texture',ref:{file:path.join(dir,'mask.png'),source:'mask',srgb:false}}},m={pbrMetallicRoughness:{baseColorTexture:{index:0}},extras:{}},row={applied:{baseColorTexture:{parameter:'_MainTex'}},issues:[]},source={textures:[{parameter:'_MainTex',file:'base.png',source:'base'}]},recovered={appearanceCandidates:['a','b'].map(sha256=>({sha256,states:[state(5,10)],targetCount:1,hasDiscard:false,alpha:expr}))};let derived;
  await applyUnityOpacity({},m,source,row,recovered,dir,async ref=>{derived=pngjs.PNG.sync.read(await fs.readFile(path.join(dir,ref.file)));return {info:{index:1}};});assert.equal(m.alphaMode,'BLEND');assert.equal(derived.data[3],51);assert.equal(derived.data[7],179);assert.deepEqual(Array.from(derived.data.slice(0,3)),[100,150,200]);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('runtime-selected alpha prepares both consensus candidates without changing the default material',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'unity-alpha-candidates-'));try{
  const image=new pngjs.PNG({width:1,height:1});image.data.set([90,120,150,255]);await fs.writeFile(path.join(dir,'base.png'),pngjs.PNG.sync.write(image));
  const alternatives={selectorUniforms:['UnknownSetting'],whenNonzero:{kind:'constant',value:.2},whenZero:{kind:'constant',value:.8}},candidate=sha256=>({sha256,states:[state(1,5)],targetCount:1,hasDiscard:false,alpha:null,alphaAlternatives:alternatives}),m={alphaMode:'OPAQUE',pbrMetallicRoughness:{baseColorTexture:{index:0}},extras:{}},row={applied:{baseColorTexture:{parameter:'_MainTex'}},issues:[]},source={textures:[{parameter:'_MainTex',file:'base.png',source:'base'}]};const alpha=[];
  await applyUnityOpacity({},m,source,row,{appearanceCandidates:['a','b'].map(candidate)},dir,async ref=>{alpha.push(pngjs.PNG.sync.read(await fs.readFile(path.join(dir,ref.file))).data[3]);return {info:{index:alpha.length}};});
  assert.equal(m.alphaMode,'OPAQUE');assert.equal(m.pbrMetallicRoughness.baseColorTexture.index,0);assert.equal(row.applied.compiledOpacity,undefined);assert.deepEqual(alpha,[204,51]);assert.equal(m.extras.studioOpacityPreview.default,'preserve');assert.equal(row.runtimeOpacity.selectorUniforms[0],'UnknownSetting');
  const disagree={...candidate('b'),alphaAlternatives:{...alternatives,whenZero:{kind:'constant',value:.9}}},unchanged={pbrMetallicRoughness:{},extras:{}};await applyUnityOpacity({},unchanged,source,{applied:{},issues:[]},{appearanceCandidates:[candidate('a'),disagree]},dir,()=>{throw Error('must not bake')});assert.equal(unchanged.extras.studioOpacityPreview,undefined);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

function previewFixture(dependency){const root=new Group(),original=new Texture(),m=new MeshStandardMaterial({map:original,transparent:false,opacity:.7,alphaTest:.3,depthWrite:true});m.userData.studioOpacityPreview={version:1,default:'preserve',sourceMode:'transmittance',candidates:['condition-nonzero','condition-zero'].map((id,index)=>({id,baseColorTexture:{index}}))};root.add(new Mesh(new PlaneGeometry(),m));let reads=0;prepareSourceOpacityPreviews({scene:root,parser:{json:{textures:[{},{}]},getDependency:async(type,index)=>{reads++;return dependency?dependency(index):new Texture();}}});return {root,m,original,reads:()=>reads};}

test('viewer alpha candidates load lazily and restore the entire original display state',async()=>{
 const {root,m,original,reads}=previewFixture();assert.equal(reads(),0);assert.equal(sourceOpacityMaterials(root).length,1);await setSourceOpacityPreview(m,'condition-nonzero');assert.equal(reads(),1);assert.notEqual(m.map,original);assert.equal(m.map.colorSpace,original.colorSpace);assert.equal(m.transparent,true);assert.equal(m.opacity,1);assert.equal(m.blending,NormalBlending);assert.equal(m.alphaTest,0);assert.equal(m.depthWrite,false);
 await setSourceOpacityPreview(m,'preserve');assert.equal(m.map,original);assert.equal(m.opacity,.7);assert.equal(m.transparent,false);assert.equal(m.alphaTest,.3);assert.equal(m.depthWrite,true);await setSourceOpacityPreview(m,'condition-nonzero');assert.equal(reads(),1);await assert.rejects(()=>setSourceOpacityPreview(m,'invented'),/Unknown/);
});

test('an obsolete or closed model cannot install an asynchronously loaded alpha candidate',async()=>{
 let release;const pending=new Promise(r=>release=r),f=previewFixture(()=>pending);const selecting=setSourceOpacityPreview(f.m,'condition-zero');await setSourceOpacityPreview(f.m,'preserve');release(new Texture());await selecting;assert.equal(f.m.map,f.original);assert.equal(f.m.studioOpacitySelection,'preserve');
 let finish;const waiting=new Promise(r=>finish=r),closed=previewFixture(()=>waiting);const loading=setSourceOpacityPreview(closed.m,'condition-zero');closeSourceOpacityPreviews(closed.root);finish(new Texture());await loading;assert.equal(closed.m.map,closed.original);assert.equal(sourceOpacityMaterials(closed.root).length,0);await assert.rejects(()=>setSourceOpacityPreview(closed.m,'condition-zero'),/unavailable/);
});
