import fs from 'node:fs/promises';
import path from 'node:path';
// Static local-file discovery, with no network/history lookup or executable launch.
// Immediate-store reconstruction is generic x86 encoding analysis, not a game-name rule.
function store32(bytes, at, baseOffset) {
  if(bytes[at]!==0xc7||at+6>bytes.length)return null;
  const modrm=bytes[at+1],mode=modrm>>6,rm=modrm&7;if((modrm&0x38)||mode===3)return null;
  // Do not infer a REX prefix from the previous byte: it may be an earlier immediate.
  let end=at+2,base=rm,disp=0;
  if(rm===4){if(end>=bytes.length)return null;const sib=bytes[end++];if((sib&0x38)!==0x20)return null;base=sib&7;if(mode===0&&(sib&7)===5)return null;}
  if(mode===1){if(end+1>bytes.length)return null;disp=bytes.readInt8(end++);}
  if(mode===2||(mode===0&&rm===5)){if(end+4>bytes.length)return null;disp=bytes.readInt32LE(end);end+=4;}
  if(end+4>bytes.length)return null;const value=bytes.subarray(end,end+4);end+=4;
  if(mode===0&&rm===5){base='rip';disp=baseOffset+end+disp;}
  return {base,disp,value,end};
}
export function candidatesInChunk(bytes,{pe=false,offset=0}={}){
  const found=[];
  if(pe){
    for(let at=bytes.indexOf(0xc7);at>=0;at=bytes.indexOf(0xc7,at+1)){
      const first=store32(bytes,at,offset);if(!first)continue;const values=[first.value];let cursor=first.end;
      for(let word=1;word<8;word++){
        let matched=null;
        for(let next=bytes.indexOf(0xc7,cursor);next>=0&&next<=cursor+24;next=bytes.indexOf(0xc7,next+1)){
          const s=store32(bytes,next,offset);if(s&&s.base===first.base&&s.disp===first.disp+4*word){matched=s;break;}
        }
        if(!matched)break;values.push(matched.value);cursor=matched.end;
      }
      if(values.length===8)found.push({key:Buffer.concat(values).toString('hex'),offset:offset+at,method:'x86-dword-store-sequence'});
    }
  }
  for(const [encoding,width] of [['latin1',1],['utf16le',2]]){
    const text=bytes.toString(encoding);
    const hex=/(?<![\da-f])(?:0x)?([\da-f]{64})(?![\da-f])/gi;
    for(const match of text.matchAll(hex)){
      const context=text.slice(Math.max(0,match.index-384),match.index);
      if(pe||/(?:AES[_ .-]*Key|Encryption[_ .-]*Key|Pak[_ .-]*Key|CryptoKeys)[\s\S]{0,320}$/i.test(context))found.push({key:match[1].toLowerCase(),offset:offset+match.index*width,method:pe?'pe-hex-constant':'named-config-hex'});
    }
    const base64=/(?:AES[_ .-]*Key|Encryption[_ .-]*Key|Pak[_ .-]*Key|CryptoKeys)[\s\S]{0,320}?["'=:\s]([a-z\d+/]{43}=)(?![a-z\d+/=])/gi;
    for(const match of text.matchAll(base64)){const key=Buffer.from(match[1],'base64');if(key.length===32)found.push({key:key.toString('hex'),offset:offset+(match.index+match[0].lastIndexOf(match[1]))*width,method:'named-config-base64'});}
  }
  return found;
}
async function isPe(handle,size){
  const dos=Buffer.alloc(64);await handle.read(dos,0,64,0);if(dos.toString('ascii',0,2)!=='MZ')return false;
  const at=dos.readUInt32LE(60);if(at<64||at+24>size)return false;const header=Buffer.alloc(4);await handle.read(header,0,4,at);return header.readUInt32LE(0)===0x4550;
}
export async function scanKeyCandidates(root,target,{exclude=[],progress=()=>{},chunkSize=4*1024*1024}={}){
  root=await fs.realpath(root);const ignored=new Set(exclude.map(p=>path.resolve(p).toLowerCase()));
  const report={scope:'local PE executable/library and named text configuration patterns; no game execution or runtime memory access',filesEligible:0,filesScanned:0,bytesRead:0,candidates:0,skipped:[],readErrors:[],complete:true,networkUsed:false,publicKeyHistoryUsed:false};
  const output=await fs.open(target,'wx',0o600),seen=new Set();
  async function walk(folder){
    const entries=await fs.readdir(folder,{withFileTypes:true});entries.sort((a,b)=>a.name.localeCompare(b.name));
    for(const e of entries){
      const file=path.join(folder,e.name),source=path.relative(root,file).split(path.sep).join('/');
      if(e.isSymbolicLink()||ignored.has(path.resolve(file).toLowerCase())){report.skipped.push({source,reason:'link-or-excluded-workspace'});continue;}
      if(e.isDirectory()){try{await walk(file);}catch(error){report.complete=false;report.readErrors.push({source,code:error.code??'DIRECTORY_READ_FAILED'});}continue;}
      if(!e.isFile()||!['.exe','.dll','.json','.ini','.cfg','.xml','.txt'].includes(path.extname(e.name).toLowerCase()))continue;
      report.filesEligible++;let h;
      try{
        h=await fs.open(file,'r');const size=(await h.stat()).size,pe=/\.(exe|dll)$/i.test(file);
        if(pe&&!await isPe(h,size)){report.skipped.push({source,reason:'not-a-supported-PE'});continue;}
        let position=0,tail=Buffer.alloc(0);const buffer=Buffer.alloc(chunkSize);
        while(position<size){
          const {bytesRead}=await h.read(buffer,0,Math.min(chunkSize,size-position),position);if(!bytesRead){report.complete=false;report.readErrors.push({source,code:'SOURCE_CHANGED_OR_SHORT_READ'});break;}
          const bytes=Buffer.concat([tail,buffer.subarray(0,bytesRead)]),base=position-tail.length;
          for(const c of candidatesInChunk(bytes,{pe,offset:base})){if(seen.has(c.key))continue;seen.add(c.key);report.candidates++;await output.write(JSON.stringify({id:report.candidates,source,offset:c.offset,method:c.method,key:c.key})+'\n');}
          report.bytesRead+=bytesRead;position+=bytesRead;tail=Buffer.from(bytes.subarray(Math.max(0,bytes.length-1024)));
        }
        report.filesScanned++;progress({stage:'key-candidate-discovery',filesScanned:report.filesScanned,candidates:report.candidates,bytesRead:report.bytesRead});
      }catch(error){report.complete=false;report.readErrors.push({source,code:error.code??'FILE_READ_FAILED'});}finally{await h?.close();}
    }
  }
  try{await walk(root);return report;}finally{await output.close();}
}
