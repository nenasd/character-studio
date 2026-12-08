const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { versionEvidence, summarizeVersions, engineFamily } = require('./unreal-version.cjs');

// Failure-diagnostic inventory (docs/failure-diagnostics.md). A container with an
// unfamiliar extension/header is otherwise only counted, never located.
const SAMPLE_MIN_BYTES=64*1024,SAMPLES_PER_EXTENSION=3,MAX_SAMPLES=64,MAX_EXTENSIONS=200;
const inventoryExtension=ext=>!ext?'(none)':ext.length>12?'(long)':ext;
// Generic media/executable signatures. Only used to keep such files out of the
// unrecognized samples and byte share; they never become sources or evidence.
// Archives (zip etc.) are deliberately absent: some games pack assets in them.
const NON_ASSET_SIGNATURES=[['pe-executable',0,'MZ'],['cri-usm',0,'CRID'],['cri-awb',0,'AFS2'],['cri-acb',0,'@UTF'],['wwise-pck',0,'AKPK'],['wwise-bnk',0,'BKHD'],
  ['bink2',0,'KB2'],['bink',0,'BIK'],['riff',0,'RIFF'],['ogg',0,'OggS'],['png',0,'\x89PNG'],['pdf',0,'%PDF'],['mp4',4,'ftyp'],['matroska',0,'\x1aE\xdf\xa3']];
const nonAssetKind=(header,bytesRead)=>NON_ASSET_SIGNATURES.find(([,at,magic])=>bytesRead>=at+magic.length&&header.toString('latin1',at,at+magic.length)===magic)?.[0]??null;
const bySizeThenPath=(a,b)=>b.size-a.size||(a.path<b.path?-1:a.path>b.path?1:0);
// Persistable summary: drops per-file source rows, keeps counts and capped examples.
function probeSummary(probe){
  const evidence=new Map();
  for(const e of probe.evidence){const key=[e.engine,e.kind,e.format??''].join('|');const row=evidence.get(key)??{engine:e.engine,kind:e.kind,...(e.format?{format:e.format}:{}),count:0,examples:[]};row.count++;if(row.examples.length<3)row.examples.push(e.path);evidence.set(key,row);}
  const formats={};for(const s of probe.sources){const key=s.formats?.length?s.formats.join('+'):'(unrecognized)';formats[key]=(formats[key]??0)+1;}
  return {schemaVersion:1,root:probe.root,fingerprint:probe.fingerprint,engine:probe.engine,profile:probe.profile,files:probe.files,directories:probe.directories,complete:probe.complete,
    errorCount:probe.errors.length,errors:probe.errors.slice(0,100),evidence:[...evidence.values()],sourceFormats:formats,versionInfo:probe.versionInfo,inventory:probe.inventory};
}
async function probeGame(root,{ exclude = [], signal, concurrency = 8 } = {}) {
  root = await fs.realpath(root);
  if (!(await fs.stat(root)).isDirectory()) throw new Error('게임 폴더를 선택하세요.');
  const excluded = new Set(exclude.map(p => path.resolve(p).toLowerCase()));
  const evidence = [], sources = [], errors = [], versions = [], versionReadErrors = [];
  const fingerprint = crypto.createHash('sha256');
  let files = 0, directories = 0;
  const width=Math.max(1,Math.min(16,Math.trunc(Number(concurrency))||8));
  async function inspect(file,rel,name){
    signal?.throwIfAborted();const result={evidence:[],versions:[],versionErrors:[],errors:[]};const ext=path.extname(name).toLowerCase();
    try{
      const stat=await fs.stat(file);result.stamp=[rel,stat.size,stat.mtimeMs];
      if(/\.exe$/i.test(name)||/^Build\.version$/i.test(name))try{result.versions=await versionEvidence(file,rel);}catch(e){result.versionErrors.push({path:rel,code:e.code??'VERSION_READ_FAILED'});}
      const conventional=['','.pak','.utoc','.ucas','.uasset','.bundle','.assetbundle','.ab','.unity3d','.assets','.blk'].includes(ext)||/^(UnityPlayer\.dll|globalgamemanagers|data\.unity3d)$/i.test(name);
      // Probe a bounded header even for an unfamiliar extension. Renaming a
      // container must not turn it into an invisible input of the reader plan.
      const handle=await fs.open(file,'r');
      try{
        const header=Buffer.alloc(64);const {bytesRead}=await handle.read(header,0,64,0);
        const formats=[];
        if(/^Unity(FS|Web|Raw)\0/.test(header.toString('ascii'))){result.evidence.push({engine:'unity',kind:'bundle-signature',path:rel});formats.push('unity-bundle');}
        if(bytesRead>=4&&header.toString('ascii',0,4)==='mhy1'){result.evidence.push({engine:'unity',kind:'protected-block-signature',format:'mhy1',path:rel});formats.push('mhy1');}
        if((ext==='.assets'||name==='globalgamemanagers')&&header.readUInt32BE(8)>=5&&header.readUInt32BE(8)<=30&&header.readUInt32BE(0)>0){result.evidence.push({engine:'unity',kind:'serialized-header',path:rel});formats.push('unity-serialized');}
        if(ext==='.utoc'&&header.toString('ascii',0,16).startsWith('-==--==--==--==-'))result.evidence.push({engine:'unreal',kind:'iostore-signature',path:rel,...(bytesRead>16?{tocVersion:header.readUInt8(16)}:{})});
        if(ext==='.uasset'&&header.readUInt32LE(0)===0x9e2a83c1)result.evidence.push({engine:'unreal',kind:'package-signature',path:rel});
        if(ext==='.pak'&&stat.size>=44){const tail=Buffer.alloc(Math.min(512,stat.size));await handle.read(tail,0,tail.length,stat.size-tail.length);const magic=tail.lastIndexOf(Buffer.from([0xe1,0x12,0x6f,0x5a]));if(magic>=0&&magic+8<=tail.length)result.evidence.push({engine:'unreal',kind:'pak-footer',path:rel,pakVersion:tail.readInt32LE(magic+4)});}
        if(/^UnityPlayer\.dll$/i.test(name)&&header.toString('ascii',0,2)==='MZ')result.evidence.push({engine:'unity',kind:'unity-player',path:rel});
        if(conventional||formats.length)result.source={path:rel,size:stat.size,mtimeMs:stat.mtimeMs,formats,headerPrefix:header.subarray(0,Math.min(8,bytesRead)).toString('hex')};
        // Diagnostic only: no reader selection or fingerprint depends on this.
        result.ext=inventoryExtension(ext);result.size=stat.size;result.recognized=formats.length>0||result.evidence.length>0;
        if(!result.recognized)result.nonAsset=nonAssetKind(header,bytesRead);
        if(!result.recognized&&!result.nonAsset)result.unknown={path:rel,size:stat.size,...(stat.size>=SAMPLE_MIN_BYTES?{headerHex:header.subarray(0,bytesRead).toString('hex')}:{})};
      }finally{await handle.close();}
    }catch(e){result.errors.push({path:rel,code:e.code??'SOURCE_READ_FAILED'});}return result;
  }
  const extensions=new Map(),unknowns=[],recognizedPaths=new Set();
  function tally(result){
    if(result.ext===undefined)return;
    const key=extensions.has(result.ext)||extensions.size<MAX_EXTENSIONS?result.ext:'(other)';
    const row=extensions.get(key)??{ext:key,files:0,bytes:0,recognized:0,nonAsset:0,companion:0,unknownBytes:0};row.files++;row.bytes+=result.size;
    if(result.recognized){row.recognized++;recognizedPaths.add(result.stamp[0].toLowerCase());}else if(result.nonAsset)row.nonAsset++;else unknowns.push({key,...result.unknown});
    extensions.set(key,row);
  }
  // A header-less data file next to a recognized file is part of that container:
  // "<recognized path>.<ext>" (e.g. a streamed-data sidecar) or the same name
  // with another extension (e.g. a table/data pair). Resolved after the walk
  // because the recognized file may come later in directory order.
  function resolveUnknowns(){
    const stems=new Set([...recognizedPaths].map(p=>{const e=path.posix.extname(p);return e?p.slice(0,-e.length):p;}));
    const samples=new Map();
    for(const u of unknowns){
      const row=extensions.get(u.key),lower=u.path.toLowerCase(),e=path.posix.extname(lower),base=e?lower.slice(0,-e.length):lower;
      if(recognizedPaths.has(base)||stems.has(base)){row.companion++;continue;}
      row.unknownBytes+=u.size;
      if(u.headerHex){const list=samples.get(u.key)??[];list.push({path:u.path,size:u.size,headerHex:u.headerHex});list.sort(bySizeThenPath);if(list.length>SAMPLES_PER_EXTENSION)list.pop();samples.set(u.key,list);}
    }
    return [...samples.values()].flat().sort(bySizeThenPath).slice(0,MAX_SAMPLES);
  }
  function merge(result){tally(result);files++;if(result.stamp)fingerprint.update(JSON.stringify(result.stamp));if(result.source)sources.push(result.source);evidence.push(...result.evidence);versions.push(...result.versions);versionReadErrors.push(...result.versionErrors);errors.push(...result.errors);}
  async function walk(dir){
    signal?.throwIfAborted();directories++;let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch(e){errors.push({path:path.relative(root,dir),code:e.code});return;}entries.sort((a,b)=>a.name.localeCompare(b.name));
    for(let at=0;at<entries.length;){
      signal?.throwIfAborted();const entry=entries[at],file=path.join(dir,entry.name);
      if(entry.isSymbolicLink()||excluded.has(path.resolve(file).toLowerCase())){at++;continue;}
      if(entry.isDirectory()){await walk(file);at++;continue;}
      // Only file I/O overlaps. Ordered merging preserves the original depth-first fingerprint and evidence order.
      const pending=[];while(at<entries.length&&pending.length<width&&!entries[at].isDirectory()){
        const item=entries[at++],target=path.join(dir,item.name);if(item.isSymbolicLink()||excluded.has(path.resolve(target).toLowerCase())||!item.isFile())continue;
        pending.push(inspect(target,path.relative(root,target).split(path.sep).join('/'),item.name));
      }
      const results=await Promise.all(pending);signal?.throwIfAborted();for(const result of results)merge(result);
    }
  }
  await walk(root);
  const engines = [...new Set(evidence.map(e => e.engine))];
  // A selected Unity data subtree can use the nearby player's version resource.
  // Include that external input in the same generation check as in-root sources.
  if(engines.includes('unity')){
    let dir=root;
    while(!path.basename(dir).toLowerCase().endsWith('_data')&&path.dirname(dir)!==dir)dir=path.dirname(dir);
    if(path.basename(dir).toLowerCase().endsWith('_data')){
      const player=path.join(path.dirname(dir),'UnityPlayer.dll');
      try{
        const stat=await fs.lstat(player,{bigint:true});
        if(stat.isFile()&&!stat.isSymbolicLink())fingerprint.update(JSON.stringify(['enclosing-unity-player',player,String(stat.size),String(stat.mtimeNs)]));
      }catch(error){
        if(error.code!=='ENOENT')errors.push({path:player,code:error.code??'SOURCE_READ_FAILED'});
      }
    }
  }
  const profile = sources.some(s => /ZenlessZoneZero_Data\//i.test(s.path)) ? 'zzz' : null;
  const unrecognizedSamples=resolveUnknowns();
  const inventory={sampleMinBytes:SAMPLE_MIN_BYTES,
    extensions:[...extensions.values()].sort((a,b)=>b.bytes-a.bytes||a.ext.localeCompare(b.ext)),
    unrecognizedSamples};
  return { schemaVersion: 1, root, fingerprint: fingerprint.digest('hex'), inventory, engine: engines.length === 1 ? engines[0] : engines.length > 1 ? 'mixed' : 'unknown', profile, files, directories, sources, evidence, errors, versionInfo: {...summarizeVersions(versions),readErrors:versionReadErrors,family:engineFamily(evidence)}, complete: errors.length === 0, stage: 'detected', compatibilityVerified: false };
}
module.exports = { probeGame, probeSummary };
