import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
const {readModelFiles}=createRequire(import.meta.url)('../desktop/model-files.cjs');
test('desktop model reader preserves bytes and requested name',async()=>{
 const dir=await fs.mkdtemp(path.resolve('.cache/model-read-test-'));
 try{const file=path.join(dir,'model.bin');await fs.writeFile(file,Buffer.from([0,2,255]));const rows=await readModelFiles([{path:file,name:'sub/model.bin'}]);assert.equal(rows[0].name,'sub/model.bin');assert.deepEqual([...rows[0].data],[0,2,255]);}finally{await fs.rm(dir,{recursive:true});}
});
test('desktop model reader rejects aggregate size before opening any content',async()=>{
 const dir=await fs.mkdtemp(path.resolve('.cache/model-budget-test-'));
 try{const file=path.join(dir,'one-megabyte.bin');await fs.writeFile(file,Buffer.alloc(1024**2));await assert.rejects(readModelFiles(Array.from({length:257},()=>({path:file}))),/메모리 보호/);}finally{await fs.rm(dir,{recursive:true});}
});
test('desktop model reader rejects directories',async()=>{await assert.rejects(readModelFiles([{path:process.cwd()}]),/읽을 수 없습니다/);});
