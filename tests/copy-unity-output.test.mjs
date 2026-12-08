import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {copyUnityOutput} from '../tools/copy-unity-output.mjs';
async function fixture(fn){const root=await fs.mkdtemp(path.join(os.tmpdir(),'unity-copy-'));try{const out=path.join(root,'export'),stage=path.join(root,'prepared');await fs.mkdir(out);await fs.mkdir(stage);await fn(out,stage);}finally{await fs.rm(root,{recursive:true,force:true});}}
test('glTF copies nested buffers and encoded image URIs as well as original source sidecars',async()=>fixture(async(out,stage)=>{
 await fs.mkdir(path.join(out,'derived'));await fs.writeFile(path.join(out,'model.gltf'),JSON.stringify({asset:{version:'2.0'},buffers:[{uri:'geometry.bin'}],images:[{uri:'derived/a%20b.png'}]}));
 await fs.writeFile(path.join(out,'geometry.bin'),'geometry');await fs.writeFile(path.join(out,'derived/a b.png'),'image');await fs.writeFile(path.join(out,'source-skin-bindings.json'),'{}');
 const r=await copyUnityOutput(out,stage,path.join(out,'model.gltf'));assert.equal(r.model,'model.gltf');assert.equal(await fs.readFile(path.join(stage,'derived/a b.png'),'utf8'),'image');assert.equal(await fs.readFile(path.join(stage,'geometry.bin'),'utf8'),'geometry');
}));
test('missing glTF dependency fails before any staging and URI traversal cannot read external files',async()=>fixture(async(out,stage)=>{
 const model=path.join(out,'model.gltf');
 for(const uri of ['missing.bin','../escape.bin','https://example.com/model.bin','%2fabsolute.bin']){
  await fs.writeFile(model,JSON.stringify({asset:{version:'2.0'},buffers:[{uri}]}));await assert.rejects(copyUnityOutput(out,stage,model));assert.deepEqual(await fs.readdir(stage),[]);
 }
}));
test('FBX path retains existing textures and source evidence',async()=>fixture(async(out,stage)=>{
 await fs.writeFile(path.join(out,'model.fbx'),'model');await fs.writeFile(path.join(out,'original.png'),'image');await fs.writeFile(path.join(out,'source-postprocessing.json'),'{}');
 await copyUnityOutput(out,stage,path.join(out,'model.fbx'));assert.deepEqual((await fs.readdir(stage)).sort(),['model.fbx','original.png','source-postprocessing.json']);
}));
