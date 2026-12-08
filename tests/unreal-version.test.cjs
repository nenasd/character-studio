const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {versionEvidence,summarizeVersions,fromBranch,engineFamily}=require('../desktop/unreal-version.cjs');
test('IoStore TOC version selects only a catalog family, never an exact engine version',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-family-'));
 const toc=v=>{const b=Buffer.alloc(64);b.write('-==--==--==--==-',0,'ascii');b.writeUInt8(v,16);return b;};
 try{
  await fs.writeFile(path.join(dir,'global.utoc'),toc(8));await fs.writeFile(path.join(dir,'pakchunk0.utoc'),toc(8));
  let p=await probeGame(dir);
  assert.equal(p.versionInfo.status,'unknown');assert.equal(p.versionInfo.version,null);
  assert.deepEqual(p.versionInfo.family,{family:'UE5',catalogVersion:'GAME_UE5_LATEST',tocVersions:[8],containers:2});
  await fs.writeFile(path.join(dir,'pakchunk0.utoc'),toc(3));
  p=await probeGame(dir);assert.equal(p.versionInfo.family.family,'conflict');assert.equal(p.versionInfo.family.catalogVersion,null);
  assert.equal(engineFamily([{kind:'iostore-signature',tocVersion:2}]).catalogVersion,'GAME_UE4_LATEST');
  assert.equal(engineFamily([{kind:'pak-footer',pakVersion:11}]).family,null);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
const {probeGame}=require('../desktop/game-probe.cjs');
test('only explicit engine metadata supplies versions; product versions and pak numbers never do',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-version-'));
 try{
  const pak=Buffer.alloc(80);Buffer.from([0xe1,0x12,0x6f,0x5a]).copy(pak,36);pak.writeInt32LE(9,40);await fs.writeFile(path.join(dir,'game.pak'),pak);
  assert.equal((await probeGame(dir)).versionInfo.status,'unknown');
  await fs.writeFile(path.join(dir,'Build.version'),JSON.stringify({MajorVersion:4,MinorVersion:26,PatchVersion:2}));
  const p=await probeGame(dir);assert.equal(p.versionInfo.version,'GAME_UE4_26');assert.equal(p.versionInfo.evidence[0].source,'Build.version');
  assert.deepEqual(fromBranch('ProductVersion 4.27.1'),[]);assert.deepEqual(fromBranch('++UE4+Release-4.26'),['GAME_UE4_26']);
  const bytes=Buffer.alloc(1024);bytes.write('MZ');bytes.writeUInt32LE(64,60);bytes.writeUInt32LE(0x4550,64);bytes.writeUInt16LE(1,70);bytes.write('.rsrc',88);bytes.writeUInt32LE(128,104);bytes.writeUInt32LE(256,108);bytes.write('++UE5+Release-5.3',256,'utf16le');const exe=path.join(dir,'Game.exe');await fs.writeFile(exe,bytes);
  const e=await versionEvidence(exe,'Game.exe');assert.equal(e[0].version,'GAME_UE5_3');assert.equal((await probeGame(dir)).versionInfo.status,'conflict');assert.equal(summarizeVersions([...p.versionInfo.evidence,...e]).version,null);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
