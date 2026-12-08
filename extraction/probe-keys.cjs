const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const root = 'F:/HIT2';
const exe = fs.readFileSync(path.join(root, 'X/Binaries/Win64/X-Win64-Shipping.exe'));
const strings = exe.toString('latin1');
const candidates = new Set([...strings.matchAll(/(?:0x)?[0-9a-fA-F]{64}/g)].map(m => m[0].replace(/^0x/,'')));
for(const m of strings.matchAll(/(?:[0-9a-fA-F]\x00){64}/g)) candidates.add(m[0].replace(/\x00/g,''));
// Optional local candidates must not be included in distributed app packages.
for(const file of ['local/candidate-keys.json','local/keys.json']) {
 const p=path.join(__dirname,file);
 if(fs.existsSync(p)) for(const row of JSON.parse(fs.readFileSync(p,'utf8'))) candidates.add((typeof row==='string'?row:row.key).replace(/^0x/,''));
}
const dir = path.join(root, 'X/Content/Paks');
const name = fs.readdirSync(dir).find(n => n.endsWith('.pak'));
const f = fs.openSync(path.join(dir,name),'r');
const length=fs.fstatSync(f).size;
const footer=Buffer.alloc(Math.min(length,512)); fs.readSync(f,footer,0,footer.length,length-footer.length);
const i=footer.lastIndexOf(Buffer.from('e1126f5a','hex'));
const offset=Number(footer.readBigInt64LE(i+8)); const size=Number(footer.readBigInt64LE(i+16));
const encrypted=Buffer.alloc(size); fs.readSync(f,encrypted,0,size,offset); fs.closeSync(f);
const hits=[];
for(const key of candidates){
 try {
  const decipher=crypto.createDecipheriv('aes-256-ecb',Buffer.from(key,'hex'),null); decipher.setAutoPadding(false);
  const plain=Buffer.concat([decipher.update(encrypted),decipher.final()]);
  const n=plain.readInt32LE(0);
  if(n>0 && n<200 && plain[n+3]===0 && /^[ -~]+\x00$/.test(plain.subarray(4,n+4).toString('latin1'))){
   const mount=plain.subarray(4,n+3).toString();
   hits.push({key,mount});
  }
 }catch{}
}
const local=path.join(__dirname,'local'); fs.mkdirSync(local,{recursive:true});
fs.writeFileSync(path.join(local,'keys.json'),JSON.stringify(hits,null,2));
console.log(JSON.stringify({candidateCount:candidates.size,validatedKeyCount:hits.length,mounts:hits.map(x=>x.mount)}));
