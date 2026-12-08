import fs from 'node:fs/promises';
export function makeKeyPe(key,{stack=false,padding=512}={}){
  const chunks=[];
  for(let i=0;i<8;i++){
    const bytes=Buffer.alloc(i===0&&!stack?6:7);bytes[0]=0xc7;bytes[1]=stack?0x45:i===0?1:0x41;
    if(bytes.length===7)bytes.writeInt8(stack?-48+i*4:i*4,2);key.copy(bytes,bytes.length-4,i*4,i*4+4);chunks.push(bytes);
    if(i===1)chunks.push(Buffer.from([0x48,0x8b,0xc1,0x90]));
  }
  const header=Buffer.alloc(padding);header.write('MZ');header.writeUInt32LE(64,60);header.writeUInt32LE(0x4550,64);
  return Buffer.concat([header,...chunks,Buffer.alloc(16)]);
}
export async function writeKeyPe(file,key,options){await fs.writeFile(file,makeKeyPe(Buffer.from(key,'hex'),options));}
