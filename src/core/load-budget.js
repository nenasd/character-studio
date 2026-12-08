const MiB=1024**2;
const fail=detail=>{throw Error('메모리 보호: '+detail+' 기존 모델을 유지합니다.');};
export function loadLimits(system={},maxTextureSize=8192){
 const total=Number(system.totalMemory)||4*1024**3,free=Number(system.freeMemory)||total/2;
 const working=Math.max(64*MiB,Math.min(6144*MiB,free*.6));
 return {working,available:free,maxInputBytes:working/3,maxInflatedBytes:working/2,maxTextureBytes:working,maxModelBytes:working,maxTextureSize};
}
// Measured 2026-11-06: ZZZ-Jufufu-all (565 MB inflated) raised the viewer renderer
// process by ~2.0 GB (about 3.7x). Packages are refused before inflation when the
// projected renderer memory would exceed 85% of free system memory, so a package
// near the 3 GiB archive bound fails with a message instead of crashing the renderer.
export const RENDERER_BYTES_PER_INFLATED_BYTE=3.7,PACKAGE_MEMORY_SHARE=.85;
export function assertPackageMemory(inflatedBytes,limits,retained=0){
 const estimate=inflatedBytes*RENDERER_BYTES_PER_INFLATED_BYTE+Math.max(0,retained),ceiling=(limits.available??limits.working)*PACKAGE_MEMORY_SHARE;
 if(!Number.isFinite(estimate)||estimate>ceiling){const gb=v=>(v/1024**3).toFixed(2)+' GiB';throw Object.assign(Error(`메모리 보호: 패키지 압축 해제 ${gb(inflatedBytes)} → 예상 화면 메모리 ${gb(estimate)}가 사용 가능 메모리의 85%(${gb(ceiling)})를 넘어 열지 않습니다.`),{memoryEstimate:{inflatedBytes,estimate,ceiling}});}
 return {inflatedBytes,estimate,ceiling};
}
export function imageDimensions(bytes){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(bytes.length>=24&&v.getUint32(0)===0x89504e47&&v.getUint32(4)===0x0d0a1a0a)return [v.getUint32(16),v.getUint32(20)];
 if(bytes.length>=30&&v.getUint32(0)===0x52494646&&v.getUint32(8)===0x57454250){
  const tag=v.getUint32(12);if(tag===0x56503858)return[1+bytes[24]+(bytes[25]<<8)+(bytes[26]<<16),1+bytes[27]+(bytes[28]<<8)+(bytes[29]<<16)];
  if(tag===0x5650384c&&bytes[20]===0x2f){const bits=v.getUint32(21,true);return[1+(bits&16383),1+((bits>>>14)&16383)];}
  if(tag===0x56503820&&bytes[23]===0x9d&&bytes[24]===1&&bytes[25]===0x2a)return[v.getUint16(26,true)&16383,v.getUint16(28,true)&16383];
 }
 if(bytes.length>=4&&bytes[0]===255&&bytes[1]===216){let p=2;while(p+4<=bytes.length){if(bytes[p++]!==255)return null;let marker=bytes[p++];while(marker===255&&p<bytes.length)marker=bytes[p++];if(marker===217||marker===218)return null;if(marker===1||marker>=208&&marker<=215)continue;const length=v.getUint16(p);if(length<2||p+length>bytes.length)return null;if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)&&length>=7)return[v.getUint16(p+5),v.getUint16(p+3)];p+=length;}}
 return null;
}
export class LoadBudget {
 constructor(limits,{retained=0,input=0}={}){this.limits=limits;this.retained=retained;this.input=input;this.inflatedBytes=0;this.textureBytes=0;this.modelBytes=0;this.images=new Set();this.active=true;this.peakWorkingBytes=0;this.residentEstimateBytes=0;if(input>limits.maxInputBytes)this.reject('입력 파일이 작업 예산을 초과합니다.');this.check();}
 reject(detail){try{fail(detail);}catch(error){error.memoryBudget=this.state();this.failure=error;throw error;}}
 check(){this.active=true;const bytes=this.input*2+this.inflatedBytes+this.modelBytes+this.textureBytes;this.peakWorkingBytes=Math.max(this.peakWorkingBytes,bytes);if(bytes>this.limits.working)this.reject('현재 불러오기 작업의 예상 메모리가 작업 한도를 초과합니다.');}
 inflated(bytes){const growing=bytes>this.inflatedBytes;this.inflatedBytes=bytes;if(growing)this.check();}
 model(bytes){if(!Number.isFinite(bytes)||bytes<0||bytes>this.limits.maxModelBytes)this.reject('모델 버퍼가 작업 예산을 초과합니다.');this.modelBytes=Math.max(this.modelBytes,bytes);this.check();}
 image(key,bytes){if(this.images.has(key))return;const size=imageDimensions(bytes);if(!size)this.reject('이미지 크기를 디코딩 전에 확인할 수 없습니다: '+String(key).slice(0,90));const [w,h]=size;
  if(!w||!h||w>this.limits.maxTextureSize||h>this.limits.maxTextureSize)this.reject('텍스처가 GPU 최대 해상도를 초과합니다.');
  const estimate=w*h*12;if(!Number.isSafeInteger(estimate)||this.textureBytes+estimate>this.limits.maxTextureBytes)this.reject('텍스처 디코딩 예상 메모리가 예산을 초과합니다.');
  this.textureBytes+=estimate;this.images.add(key);this.check();
 }
 dataUri(uri){if(!/^data:image\//i.test(uri))return;const comma=uri.indexOf(',');if(comma<0||!uri.slice(0,comma).endsWith(';base64'))this.reject('지원하지 않는 내장 이미지 형식입니다.');const header=atob(uri.slice(comma+1,comma+1+Math.min(1024*1024,Math.floor((uri.length-comma-1)/4)*4)));this.image(uri,Uint8Array.from(header,c=>c.charCodeAt(0)));}
 settle(){this.residentEstimateBytes=this.input+this.modelBytes+this.textureBytes;this.loadedImageCount=this.images.size;this.inflatedBytes=0;this.modelBytes=0;this.textureBytes=0;this.images.clear();this.active=false;}
 state(){return{inputBytes:this.input,inflatedBytes:this.inflatedBytes,modelBytes:this.modelBytes,textureEstimateBytes:this.textureBytes,images:this.active?this.images.size:this.loadedImageCount,previousModelEstimateBytes:this.retained,currentOperationBytes:this.active?this.input*2+this.inflatedBytes+this.modelBytes+this.textureBytes:0,peakWorkingBytes:this.peakWorkingBytes,estimatedResidentBytes:this.active?this.input+this.modelBytes+this.textureBytes:this.residentEstimateBytes,workingLimitBytes:this.limits.working};}
}

// Inspect binary FBX array declarations before FBXLoader allocates inflated arrays.
export function inspectModelBytes(name,bytes,budget){
 if(!/\.fbx$/i.test(name)){budget.model(bytes.byteLength*3);return;}
 const text=new TextDecoder().decode(bytes.subarray(0,23));if(!text.startsWith('Kaydara FBX Binary')){budget.model(bytes.byteLength*8);return;}
 if(bytes.length<27)throw Error('잘린 FBX 헤더입니다.');const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),wide=v.getUint32(23,true)>=7500,header=wide?25:13;let arrays=0,nodes=0;
 const number=pos=>{if(pos+(wide?8:4)>bytes.length)throw Error('잘린 FBX 노드입니다.');const n=wide?Number(v.getBigUint64(pos,true)):v.getUint32(pos,true);if(!Number.isSafeInteger(n))throw Error('잘못된 FBX 크기입니다.');return n;};
 function scan(start,limit,depth){if(depth>128)throw Error('FBX 계층 깊이가 과도합니다.');let p=start;while(p+header<=limit){const end=number(p);if(!end)return;if(++nodes>1000000||end<=p+header||end>limit)throw Error('잘못된 FBX 노드 범위입니다.');const count=number(p+(wide?8:4)),length=number(p+(wide?16:8)),n=bytes[p+header-1];let q=p+header+n;const propertiesEnd=q+length;if(propertiesEnd>end||count>length)throw Error('잘못된 FBX 속성 범위입니다.');
  for(let i=0;i<count;i++){if(q>=propertiesEnd)throw Error('잘린 FBX 속성입니다.');const t=String.fromCharCode(bytes[q++]),sizes={Y:2,C:1,I:4,F:4,D:8,L:8};if(t in sizes)q+=sizes[t];else if(t==='S'||t==='R'){if(q+4>propertiesEnd)throw Error('잘린 FBX 데이터입니다.');const len=v.getUint32(q,true);q+=4;if(q+len>propertiesEnd)throw Error('잘린 FBX 데이터입니다.');if(t==='R'&&imageDimensions(bytes.subarray(q,q+len)))budget.image('fbx-embedded:'+q,bytes.subarray(q,q+len));q+=len;}else if('fdlibc'.includes(t)){if(q+12>propertiesEnd)throw Error('잘린 FBX 배열입니다.');const count=v.getUint32(q,true),encoding=v.getUint32(q+4,true),stored=v.getUint32(q+8,true),size={f:4,d:8,l:8,i:4,b:1,c:1}[t];if(encoding>1)throw Error('지원하지 않는 FBX 배열 인코딩입니다.');arrays+=count*size;budget.model(bytes.byteLength+arrays*2);q+=12+(encoding?stored:count*size);}else throw Error('지원하지 않는 FBX 속성 형식입니다.');if(q>propertiesEnd)throw Error('잘린 FBX 속성입니다.');}
  if(q!==propertiesEnd)throw Error('FBX 속성 길이가 일치하지 않습니다.');scan(propertiesEnd,end,depth+1);p=end;
 }}
 budget.model(bytes.byteLength*2);scan(27,bytes.length,0);
}
