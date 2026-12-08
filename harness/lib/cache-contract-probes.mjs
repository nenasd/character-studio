import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
// Synthetic filesystem only. Restore shared functions before the caller writes a report.
export async function runCacheContractProbes(){
 const original={realpath:fs.realpath,stat:fs.stat,readdir:fs.readdir,open:fs.open};
 const stamp={'Game.bundle':{size:128,mtimeMs:1},'launcher.log':{size:20,mtimeMs:1}};
 let revision=1;
 try{
  fs.realpath=async()=> 'F:\\synthetic-import-contract-source';
  fs.stat=async p=>{const name=p.split(/[\\/]/).at(-1);return {isDirectory:()=>name==='synthetic-import-contract-source',...(stamp[name]??{})};};
  fs.readdir=async()=>Object.keys(stamp).map(name=>({name,isSymbolicLink:()=>false,isDirectory:()=>false,isFile:()=>true}));
  fs.open=async()=>({read:async b=>{Buffer.from('UnityFS\0').copy(b);b[20]=revision;return{bytesRead:b.length};},close:async()=>{}});
  const {probeGame}=require('../../desktop/game-probe.cjs');
  const baseline=await probeGame('synthetic');stamp['launcher.log'].mtimeMs=2;
  const logChanged=await probeGame('synthetic');stamp['launcher.log'].mtimeMs=1;revision=2;
  const contentChanged=await probeGame('synthetic');
  const sameSources=JSON.stringify(baseline.sources)===JSON.stringify(logChanged.sources);
  return[
   {id:'cache-nonasset-log-invalidates-source-fingerprint',family:'cache-scope',evidenceLevel:'reproduced',status:'limited-evidence',expected:{rule:'A broad fingerprint is conservative; distinguish invalidation cost from asset corruption.'},actual:{sameRelevantSources:sameSources,fingerprintChanged:baseline.fingerprint!==logChanged.fingerprint},scope:'Synthetic file metadata in the actual probe function; no installed game scanned.',limitation:'Including all file metadata is not itself a correctness bug. This demonstrates possible avoidable invalidation, not measured real-game latency.',sourceAnchors:[{file:'desktop/game-probe.cjs',line:29,reason:'Every file path, length and mtime contributes before source filtering.'}]},
   {id:'cache-source-content-change-with-preserved-size-time',family:'cache-snapshot-identity',evidenceLevel:'reproduced',status:baseline.fingerprint===contentChanged.fingerprint?'confirmed-gap':'satisfied',expected:{rule:'A fingerprint used as immutable content identity must detect changed relevant bytes.',fingerprintChanges:true},actual:{fingerprintChanges:baseline.fingerprint!==contentChanged.fingerprint,contentRevisionBefore:1,contentRevisionAfter:2,metadataUnchanged:true},scope:'Limit of metadata-only identity, not a reproduced stale export from a running installed game.',limitation:'Ordinary updates generally change metadata. Export package checksums and tool-byte hashing are existing guards but do not hash game input content. Decide whether content identity or only change hint is promised before changing production behavior.',sourceAnchors:[{file:'desktop/game-probe.cjs',line:29,reason:'Fingerprint hashes metadata, not relevant file bytes.'},{file:'desktop/game-imports.cjs',line:121,reason:'Fresh metadata probe is used before import operations.'},{file:'desktop/game-imports.cjs',line:173,reason:'Backend tool bytes are separately hashed; this probe does not challenge that guard.'}]}
  ];
 }finally{Object.assign(fs,original);}
}
