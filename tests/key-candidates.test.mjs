import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {candidatesInChunk,scanKeyCandidates} from '../tools/key-candidates.mjs';
import {makeKeyPe} from '../harness/key-fixture.mjs';
test('raw PE immediate stores reconstruct 32-byte candidates without game names or public key history',()=>{
 const key=Buffer.from(Array.from({length:32},(_,i)=>i*7%256));key[3]=0x48;key[7]=0x41;
 for(const stack of [false,true]){const hits=candidatesInChunk(makeKeyPe(key,{stack}),{pe:true});assert.ok(hits.some(c=>c.key===key.toString('hex')&&c.method==='x86-dword-store-sequence'));}
 assert.equal(candidatesInChunk(Buffer.from('sha256='+key.toString('hex'))).length,0,'unnamed config hashes are not AES claims');
 assert.ok(candidatesInChunk(Buffer.from('AESKey='+key.toString('base64'))).some(c=>c.key===key.toString('hex')));
});
test('streaming search preserves cross-chunk candidates and reports scope without publishing key values',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-key-candidates-'));
 try{
  const game=path.join(dir,'unknown-title');await fs.mkdir(game);const key=Buffer.alloc(32,0x53);await fs.writeFile(path.join(game,'Client.dll'),makeKeyPe(key,{padding:960}));
  await fs.writeFile(path.join(game,'config.json'),JSON.stringify({EncryptionKey:{Key:Buffer.alloc(32,0x31).toString('base64')}}));
  const target=path.join(dir,'candidates.private.jsonl'),report=await scanKeyCandidates(game,target,{chunkSize:1024});
  const candidates=(await fs.readFile(target,'utf8')).trim().split('\n').map(t=>JSON.parse(t));
  assert.ok(candidates.some(c=>c.key===key.toString('hex')));assert.equal(report.filesScanned,2);assert.equal(report.networkUsed,false);assert.equal(report.publicKeyHistoryUsed,false);assert.equal(report.complete,true);assert.ok(!JSON.stringify(report).includes(key.toString('hex')));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
