import {inflateSync,strFromU8} from 'fflate';
const table=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0;});
const crc32=bytes=>{let c=0xffffffff;for(const b of bytes)c=(c>>>8)^table[(c^b)&255];return(c^0xffffffff)>>>0;};
const invalid=()=>{throw Error('패키지 ZIP 구조가 손상됐거나 지원하지 않는 형식입니다.');};

// Read the actual directory, not signature-looking bytes inside compressed data.
// Archive bound (inflated total). Actual opening is further limited by assertPackageMemory.
export const MAX_PACKAGE_INFLATED_BYTES=3*1024**3;
export function readPackageDirectory(bytes,validatePath){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let end=-1;
 for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===bytes.length){end=i;break;}
 if(end<0||v.getUint16(end+4,true)||v.getUint16(end+6,true))invalid();
 const count=v.getUint16(end+10,true),size=v.getUint32(end+12,true),offset=v.getUint32(end+16,true);
 if(count!==v.getUint16(end+8,true)||count===65535||offset===0xffffffff||offset+size!==end||count>20000)invalid();
 const rows=new Map();let p=offset,total=0;
 for(let i=0;i<count;i++){
  if(p+46>end||v.getUint32(p,true)!==0x02014b50)invalid();
  const flags=v.getUint16(p+8,true),method=v.getUint16(p+10,true),crc=v.getUint32(p+16,true),compressed=v.getUint32(p+20,true),length=v.getUint32(p+24,true),n=v.getUint16(p+28,true),extra=v.getUint16(p+30,true),comment=v.getUint16(p+32,true),local=v.getUint32(p+42,true);
  if(p+46+n+extra+comment>end||(flags&1)||![0,8].includes(method)||length===0xffffffff||compressed===0xffffffff||local+30>offset)invalid();
  const name=strFromU8(bytes.subarray(p+46,p+46+n),!(flags&2048));validatePath(name.endsWith('/')?name.slice(0,-1):name);if(rows.has(name))invalid();
  total+=length;if(total>MAX_PACKAGE_INFLATED_BYTES)throw Error('패키지 크기 제한(3GB)을 초과했습니다.');
  if(v.getUint32(local,true)!==0x04034b50||v.getUint16(local+8,true)!==method||v.getUint16(local+6,true)!==flags)invalid();
  const ln=v.getUint16(local+26,true),le=v.getUint16(local+28,true),start=local+30+ln+le;
  if(start+compressed>offset||strFromU8(bytes.subarray(local+30,local+30+ln),!(flags&2048))!==name||method===0&&compressed!==length)invalid();
  rows.set(name,{name,length,compressed,start,method,crc});p+=46+n+extra+comment;
 }
 if(p!==end)invalid();
 return {rows,total};
}

export class PackageFiles extends Map {
 constructor(bytes,directory,maxMaterializedBytes=1024**3,onMaterialize){super();this.archive=bytes;this.directory=directory;this.maxMaterializedBytes=maxMaterializedBytes;this.onMaterialize=onMaterialize;this.materializedBytes=0;this.inflatedFiles=0;for(const row of directory.rows.values())if(!row.name.endsWith('/'))super.set(row.name,undefined);}
 get(name){
  if(!super.has(name))return undefined;let data=super.get(name);if(data!==undefined)return data;
  const row=this.directory.rows.get(name);
  if(this.materializedBytes+row.length>this.maxMaterializedBytes)throw Error('메모리 보호: 필요한 패키지 파일의 압축 해제량이 예산을 초과합니다.');
  this.onMaterialize?.(this.materializedBytes+row.length);
  const source=this.archive.subarray(row.start,row.start+row.compressed);
  data=row.method===0?source:inflateSync(source,{out:new Uint8Array(row.length)});
  if(data.length!==row.length||crc32(data)!==row.crc)throw Error('패키지 파일 무결성 검사에 실패했습니다: '+name);
  super.set(name,data);this.materializedBytes+=row.length;this.inflatedFiles++;return data;
 }
 *entries(){for(const name of super.keys())yield[name,this.get(name)];}
 *values(){for(const name of super.keys())yield this.get(name);}
 [Symbol.iterator](){return this.entries();}
 forEach(fn,thisArg){for(const [name,data] of this.entries())fn.call(thisArg,data,name,this);}
  release(name){const data=super.get(name);if(data){super.set(name,undefined);this.materializedBytes-=data.byteLength;this.onMaterialize?.(this.materializedBytes);}}
  releaseAll(){for(const name of super.keys())this.release(name);}
  stats(){return{archiveBytes:this.archive.byteLength,declaredBytes:this.directory.total,materializedBytes:this.materializedBytes,inflatedFiles:this.inflatedFiles,files:this.size};}
}
