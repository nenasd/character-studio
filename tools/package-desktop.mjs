import fs from 'node:fs/promises';import path from 'node:path';import {spawn} from 'node:child_process';
import {stageRuntimeBundle,loadBackends} from './runtime-bundle.mjs';
const root=path.resolve(import.meta.dirname,'..'),temp=path.join(root,'.cache/tmp');await fs.mkdir(temp,{recursive:true});
const manifest=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
if(manifest.build?.directories?.output!==`release/${manifest.version}`)throw Error('Release output must match the package version; refusing to overwrite another release.');
// Keep Windows download caches and extraction temporaries on the workspace
// drive: redirected profile folders can otherwise break atomic cache renames.
const env={...process.env,TEMP:temp,TMP:temp,ELECTRON_BUILDER_CACHE:path.join(root,'.cache/electron-builder'),ELECTRON_CACHE:path.join(root,'.cache/electron')};
// Game import runtime (scripts, workers, runtime packages) ships as resources/workspace-runtime; the app unpacks it
// beside the executable when no project workspace is found (desktop/workspace.cjs provisionRuntime).
const bundle=path.join(temp,'workspace-runtime');const staged=await stageRuntimeBundle(root,bundle,loadBackends(root));
console.log(`runtime bundle: ${staged.count} files, ${(staged.bytes/1048576).toFixed(0)} MB, id ${staged.id.slice(0,12)}`);
const config=path.join(temp,'electron-builder.config.json');
await fs.writeFile(config,JSON.stringify({...manifest.build,extraResources:[...(manifest.build.extraResources??[]),{from:bundle,to:'workspace-runtime'}]}));
for(const args of [['node_modules/vite/bin/vite.js','build','--base=./'],['tools/write-notices.mjs'],['node_modules/electron-builder/cli.js','--win','portable','--publish','never','--config',config],['tools/update-launchers.mjs']]){
  const child=spawn(process.execPath,args,{cwd:root,env,stdio:'inherit',windowsHide:true});
  const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
  if(code!==0){process.exitCode=code??1;break;}
}
