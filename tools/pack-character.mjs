import fs from 'node:fs/promises';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { safePath, validateManifest } from '../src/core/package.js';
const args=process.argv.slice(2);const arg=name=>args[args.indexOf(name)+1];
if(!args.includes('--input')||!args.includes('--manifest')||!args.includes('--output')) {
  console.error('Usage: node tools/pack-character.mjs --input prepared-folder --manifest manifest.json --output character.charpack');process.exit(2);
}
const input=path.resolve(arg('--input')),output=path.resolve(arg('--output'));
const manifest=JSON.parse(await fs.readFile(path.resolve(arg('--manifest')),'utf8'));
const entries={'manifest.json':strToU8(JSON.stringify(manifest,null,2))};let total=0;
async function walk(directory) {
  for(const item of await fs.readdir(directory,{withFileTypes:true})) {
    if(item.name.startsWith('.')||item.isSymbolicLink())continue;
    const target=path.join(directory,item.name),name=path.relative(input,target).split(path.sep).join('/');
    if(item.isDirectory()){await walk(target);continue;}
    if(target===output||name==='manifest.json'||!/\.(glb|gltf|bin|fbx|png|jpg|jpeg|webp|ktx2|json)$/i.test(name))continue;
    safePath(name);const info=await fs.stat(target);total+=info.size;
    if(total>3*1024**3)throw new Error('패키지 크기 제한 3GB 초과');
    entries[name]=new Uint8Array(await fs.readFile(target));
  }
}
await walk(input);validateManifest(manifest,Object.keys(entries));
await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,zipSync(entries,{level:4}));
console.log(`Created ${output}: ${Object.keys(entries).length} files, ${total} source bytes`);
