import fs from 'node:fs/promises';import path from 'node:path';import crypto from 'node:crypto';
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
export async function recoverNativeDefaults({root,workspace,context,job,run}){
 if(!context?.ownerClass||!context.components?.length)return null;
 const matches=[];for(const binary of await nativeBinaryCandidates(root)){const bytes=await fs.readFile(binary);if(bytes.subarray(0,2).toString()!=='MZ')continue;if(context.components.every(n=>bytes.includes(Buffer.from(n+'\0','utf16le')))&&bytes.includes(Buffer.from(context.ownerClass.split('.').at(-1)+'\0','utf16le')))matches.push({binary,hash:digest(bytes)});}
 if(matches.length!==1)return null;
 const selected=matches[0],adapter=await fs.readFile(path.join(workspace,'tools/native-component-defaults.py'));
 const key=digest(JSON.stringify([selected.hash,digest(adapter),context])),cache=path.join(workspace,'.cache/native-component-defaults');await fs.mkdir(cache,{recursive:true});const output=path.join(cache,key+'.json');
 try{const manifest=JSON.parse(await fs.readFile(output,'utf8'));if(manifest.binarySha256===selected.hash&&manifest.ownerClass===context.ownerClass)return manifest.bindings.length?output:null;}catch{}
 const request=path.join(job,'native-component-request.json');await fs.writeFile(request,JSON.stringify({...context,binary:selected.binary}));
 await run('py',['-3',path.join(workspace,'tools/native-component-defaults.py'),request,output],workspace);
 const result=JSON.parse(await fs.readFile(output,'utf8'));return result.bindings.length?output:null;
}

export async function nativeBinaryCandidates(root){const files=new Set();let dir=path.resolve(root);for(;;){const bin=path.join(dir,'Binaries','Win64');for(const name of await fs.readdir(bin).catch(()=>[]))if(name.toLowerCase().endsWith('.exe'))files.add(path.join(bin,name));const parent=path.dirname(dir);if(parent===dir)break;dir=parent;}return [...files].sort();}
