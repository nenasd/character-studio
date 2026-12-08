const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
async function readModelFiles(specs){
 const limit=Math.max(16*1024**2,Math.min(256*1024**2,Math.floor(os.freemem()/6))),plans=[];let total=0;
 for(const item of specs){const stat=await fs.stat(item.path);if(!stat.isFile()||!Number.isSafeInteger(stat.size)||stat.size<0)throw Error('모델 파일을 읽을 수 없습니다.');total+=stat.size;if(total>limit)throw Error('메모리 보호: 선택한 파일이 읽기 예산을 초과합니다.');plans.push({...item,size:stat.size,mtime:stat.mtimeMs});}
 const files=[];
 for(const plan of plans){const handle=await fs.open(plan.path,'r');try{const before=await handle.stat();if(before.size!==plan.size||before.mtimeMs!==plan.mtime)throw Error('모델 파일이 읽기 전에 변경됐습니다.');const data=Buffer.allocUnsafe(plan.size);let offset=0;while(offset<data.length){const {bytesRead}=await handle.read(data,offset,data.length-offset,offset);if(!bytesRead)throw Error('모델 파일이 읽는 도중 잘렸습니다.');offset+=bytesRead;}const after=await handle.stat();if(after.size!==plan.size||after.mtimeMs!==plan.mtime)throw Error('모델 파일이 읽는 도중 변경됐습니다.');files.push({name:plan.name??path.basename(plan.path),data:new Uint8Array(data.buffer,data.byteOffset,data.byteLength)});}finally{await handle.close();}}
 return files;
}
module.exports={readModelFiles};
