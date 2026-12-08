import {test} from 'node:test';import assert from 'node:assert/strict';import {zipSync,strToU8} from 'fflate';
import {unpack,safePath} from '../src/core/package.js';import {readPackageDirectory} from '../src/core/package-archive.js';
import {LoadBudget,loadLimits,inspectModelBytes} from '../src/core/load-budget.js';import {ResourceScope} from '../src/core/resource-scope.js';
import {Group,Mesh,BoxGeometry,MeshStandardMaterial,Texture} from 'three';
const manifest={version:1,character:{id:'test',name:'Synthetic'},source:{engine:'fixture'},model:'model.glb',animations:[]};
const pack=()=>zipSync({'manifest.json':strToU8(JSON.stringify(manifest)),'model.glb':new Uint8Array([1,2,3]),'source-assets/preserved.bin':new Uint8Array(2*1024**2)});
test('lazy viewer access preserves the complete package while avoiding unused source payload inflation',()=>{
 const bytes=pack(),copy=bytes.slice(),{files}=unpack(bytes,{lazy:true,maxMaterializedBytes:1024});assert.ok(files.has('source-assets/preserved.bin'));assert.equal(files.stats().inflatedFiles,1);assert.deepEqual([...files.get('model.glb')],[1,2,3]);assert.equal(files.stats().inflatedFiles,2);assert.throws(()=>files.get('source-assets/preserved.bin'),/메모리 보호/);assert.deepEqual(bytes,copy);
});
test('directory bounds, oversized entries and CRC corruption are rejected without allocating their declared payload',()=>{
 const original=pack(),directory=readPackageDirectory(original,safePath),bytes=original.slice(),v=new DataView(bytes.buffer);let p=0;for(;p+46<bytes.length;p++)if(v.getUint32(p,true)===0x02014b50)break;v.setUint32(p+24,0x70000000,true);assert.throws(()=>unpack(bytes,{lazy:true}),/크기 제한/);
 const corrupt=original.slice(),row=directory.rows.get('model.glb');corrupt[row.start]^=1;assert.throws(()=>unpack(corrupt).files.get('model.glb'));
 assert.throws(()=>unpack(original.subarray(0,original.length-4)),/ZIP 구조/);
});
test('signature-like bytes in stored content are not treated as an archive directory',()=>{
 const fake=new Uint8Array(60),v=new DataView(fake.buffer);v.setUint32(0,0x02014b50,true);v.setUint32(24,0xffffffff,true);const p=zipSync({'manifest.json':strToU8(JSON.stringify(manifest)),'model.glb':fake},{level:0});assert.equal(unpack(p).files.get('model.glb').length,60);
});
test('image dimensions and accumulated decode budget reject huge textures from only a tiny header',()=>{
 const limits=loadLimits({totalMemory:8*1024**3,freeMemory:4*1024**3},8192),b=new LoadBudget(limits),png=new Uint8Array(24),v=new DataView(png.buffer);v.setUint32(0,0x89504e47);v.setUint32(4,0x0d0a1a0a);v.setUint32(16,1000000);v.setUint32(20,1000000);assert.throws(()=>b.image('oversized.png',png),/GPU 最大|GPU 최대/);
 v.setUint32(16,4096);v.setUint32(20,4096);const small=new LoadBudget({...limits,maxTextureBytes:300*1024**2});small.image('one',png);small.image('one',png);assert.throws(()=>small.image('two',png),/디코딩 예상/);assert.equal(small.images.size,1);
});
test('replacement uses a fresh operation ledger; prior models are not charged again against current free memory',()=>{
 const limits=loadLimits({totalMemory:32*1024**3,freeMemory:16*1024**3});assert.equal(limits.working,6*1024**3);const b=new LoadBudget(limits,{retained:5*1024**3,input:1024});b.model(1024**3);assert.equal(b.state().currentOperationBytes,1024**3+2048);assert.ok(b.state().currentOperationBytes<limits.working);const peak=b.state().peakWorkingBytes;b.settle();assert.equal(b.state().currentOperationBytes,0);assert.equal(b.state().inflatedBytes,0);assert.equal(b.state().peakWorkingBytes,peak);const next=new LoadBudget(limits,{retained:b.state().estimatedResidentBytes,input:1024});assert.equal(next.state().currentOperationBytes,2048);
});
test('over-limit estimates remain actionable but cleanup never throws another budget failure',()=>{const b=new LoadBudget(loadLimits({freeMemory:16*1024**3}),{input:1});assert.throws(()=>b.inflated(b.limits.working),/현재 불러오기/);assert.doesNotThrow(()=>b.inflated(0));});
test('unused replacements are disposed without closing images shared by live textures',()=>{const scope=new ResourceScope(),root=new Group(),image={close(){throw Error('live image closed');}},used=new Texture(image),unused=used.clone(),old=new MeshStandardMaterial({map:unused}),current=new MeshStandardMaterial({map:used});let disposed=0;unused.addEventListener('dispose',()=>disposed++);scope.material(old);scope.material(current);root.add(new Mesh(new BoxGeometry(),current));scope.root(root);scope.prune(root);assert.equal(disposed,1);assert.equal(scope.textures.size,1);assert.equal(scope.materials.size,1);assert.ok(scope.textures.has(used));});
test('binary FBX decompressed array claims are checked before invoking the model parser',()=>{
 const b=new Uint8Array(60),v=new DataView(b.buffer);b.set(new TextEncoder().encode('Kaydara FBX Binary  '));v.setUint32(23,7400,true);v.setUint32(27,54,true);v.setUint32(31,1,true);v.setUint32(35,13,true);b[39]=1;b[40]=65;b[41]=102;v.setUint32(42,0x20000000,true);v.setUint32(46,1,true);v.setUint32(50,0,true);
 assert.throws(()=>inspectModelBytes('test.fbx',b,new LoadBudget(loadLimits())),/모델 버퍼/);
});
test('shared and displaced resources close bitmaps exactly once and clean up late async textures',async()=>{
 const scope=new ResourceScope(),root=new Group();let closed=0,disposed=0;const image={width:1,height:1,close(){closed++;}},t=new Texture(image),other=t.clone();t.addEventListener('dispose',()=>disposed++);const m=new MeshStandardMaterial({map:t});root.add(new Mesh(new BoxGeometry(),m));scope.root(root);scope.texture(other);root.children[0].material=new MeshStandardMaterial();scope.root(root);scope.dispose();scope.dispose();assert.equal(closed,1);assert.equal(disposed,1);
 let resolve;const pending=new Promise(r=>resolve=r),parser={getDependency:()=>pending,loadTextureImage:()=>{},json:{images:[]}};scope.parser(parser,{});const request=parser.getDependency('texture',0);let late=0;const texture=new Texture({close(){late++;}});resolve(texture);await request;assert.equal(late,1);
});
