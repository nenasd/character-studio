const fs=require('fs'),path=require('path'),crypto=require('crypto');
const key=Buffer.from(JSON.parse(fs.readFileSync(path.join(__dirname,'local/keys.json'),'utf8'))[0].key,'hex');
const dir='F:/HIT2/X/Content/Paks'; const rows=[];
for(const name of fs.readdirSync(dir).filter(n=>n.endsWith('.pak'))){
 const f=fs.openSync(path.join(dir,name),'r');
 try{
  const len=fs.fstatSync(f).size; const b=Buffer.alloc(Math.min(512,len));fs.readSync(f,b,0,b.length,len-b.length);const i=b.lastIndexOf(Buffer.from('e1126f5a','hex'));if(i<17)continue;
  const offset=Number(b.readBigInt64LE(i+8)),size=Number(b.readBigInt64LE(i+16)); const encrypted=Buffer.alloc(size);fs.readSync(f,encrypted,0,size,offset);
  const d=crypto.createDecipheriv('aes-256-ecb',key,null);d.setAutoPadding(false);const plain=Buffer.concat([d.update(encrypted),d.final()]);const n=plain.readInt32LE();
  if(n>0&&n<1024){const mount=plain.subarray(4,4+n-1).toString();const count=plain.readInt32LE(4+n);rows.push({file:name,mount,count});}
 }finally{fs.closeSync(f);}
}
fs.writeFileSync(path.join(__dirname,'../reports/extraction/mounts.json'),JSON.stringify(rows,null,2));
console.log(JSON.stringify({count:rows.length,character:rows.filter(x=>/character|player|costume/i.test(x.mount)).slice(0,35)},null,2));
