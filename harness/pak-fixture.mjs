import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,createCipheriv} from 'node:crypto';
// Container-directory fixture; the payload is never a renderable model. By default it is only a package tag;
// pass `payload` (e.g. uasset-fixture.mjs minimalCookedPackage) when readers must open a real package summary.
export async function writePakFixture(root,{encrypted=false,corruptIndex=false,asset='Characters/Hero.uasset',payload:content=null}={}){
 const sha=b=>createHash('sha1').update(b).digest();const string=s=>{const b=Buffer.from(s+'\0');const n=Buffer.alloc(4);n.writeInt32LE(b.length);return Buffer.concat([n,b]);};
 const payload=content??Buffer.from([0xc1,0x83,0x2a,0x9e]),entry=Buffer.alloc(53);entry.writeBigInt64LE(BigInt(payload.length),8);entry.writeBigInt64LE(BigInt(payload.length),16);sha(payload).copy(entry,28);
 const count=Buffer.alloc(4);count.writeInt32LE(1);let index=Buffer.concat([string('../../../Fixture/Content/'),count,string(asset),entry]);
 if(corruptIndex)index.writeInt32LE(0x7fffffff);
 const hash=sha(index),key=createHash('sha256').update('synthetic-only-test-key').digest();
 if(encrypted){const padded=Buffer.alloc(Math.ceil(index.length/16)*16);index.copy(padded);const cipher=createCipheriv('aes-256-ecb',key,null);cipher.setAutoPadding(false);index=Buffer.concat([cipher.update(padded),cipher.final()]);}
 const footer=Buffer.alloc(61);footer[16]=encrypted?1:0;footer.writeUInt32LE(0x5a6f12e1,17);footer.writeInt32LE(encrypted?7:3,21);footer.writeBigInt64LE(BigInt(entry.length+payload.length),25);footer.writeBigInt64LE(BigInt(index.length),33);hash.copy(footer,41);
 await fs.mkdir(root,{recursive:true});await fs.writeFile(path.join(root,'fixture.pak'),Buffer.concat([entry,payload,index,footer]));return {key:key.toString('hex'),guid:'00000000000000000000000000000000'};
}
