import fs from 'node:fs/promises';
import path from 'node:path';
import {sourceLauncher} from './launcher-script.mjs';
const root=path.resolve(import.meta.dirname,'..');
const {version}=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
if(!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version))throw new Error('Invalid release version');
for(const [name,asset] of [['Start Character Studio.cmd',null],['Open HIT2 Character.cmd','HIT2-HF-Bow-002.charpack'],['Open ZZZ Character.cmd','ZZZ-Character.charpack']]){
 await fs.writeFile(path.join(root,name),sourceLauncher({asset}));
}

// Keep existing character-check launchers on the active app version.
for(const name of await fs.readdir(root)){
 if(!name.toLowerCase().endsWith('.cmd'))continue;
 const file=path.join(root,name),before=await fs.readFile(file,'utf8');
 const after=before.replace(/release\\\d+\.\d+\.\d+\\win-unpacked\\Character Studio\.exe/g,`release\\${version}\\win-unpacked\\Character Studio.exe`);
 if(after!==before)await fs.writeFile(file,after);
}
