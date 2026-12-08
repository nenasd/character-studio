// Launch the actual portable wrapper, not win-unpacked. Read existing registry only.
import fs from 'node:fs/promises';import path from 'node:path';import {spawn} from 'node:child_process';import {createServer} from 'node:net';import {createHash} from 'node:crypto';import {chromium} from 'playwright';
const root=path.resolve('.'),{version}=JSON.parse(await fs.readFile('package.json','utf8')),out=path.join(root,'reports/portable-workspace');await fs.mkdir(out,{recursive:true});
const registry=path.join(root,'.cache/imports/registered-games.json'),before=await fs.readFile(registry),saved=Object.values(JSON.parse(before)),hash=b=>createHash('sha256').update(b).digest('hex');
// A sibling of the workspace deliberately prevents cwd from hiding this bug.
const temporaryParent=path.dirname(root),temp=await fs.mkdtemp(path.join(temporaryParent,'.studio-portable-test-'));
const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));
const env={...process.env,TEMP:temp,TMP:temp};delete env.ELECTRON_RUN_AS_NODE;delete env.CHARACTER_STUDIO_WORKSPACE;delete env.PORTABLE_EXECUTABLE_DIR;delete env.PORTABLE_EXECUTABLE_FILE;
let browser,page,child,exit;try{
 child=spawn(path.join(root,`release/${version}/Character Studio ${version}.exe`),[`--remote-debugging-port=${port}`],{cwd:temp,env,windowsHide:true,stdio:'ignore'});exit=new Promise((resolve,reject)=>{child.once('exit',code=>resolve(code));child.once('error',reject);});
 const deadline=Date.now()+90000;while(!browser&&Date.now()<deadline){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`,{timeout:1500});}catch{await new Promise(r=>setTimeout(r,300));}}if(!browser)throw Error('Portable wrapper did not expose its Electron window');
 const context=browser.contexts()[0];page=context.pages()[0]??await context.waitForEvent('page');await page.waitForFunction(()=>!!window.desktop?.importRegistered);
 const actual=await page.evaluate(()=>window.desktop.importRegistered());if(JSON.stringify(actual.map(r=>r.id).sort())!==JSON.stringify(saved.map(r=>r.id).sort()))throw Error('Portable registry differs from existing workspace');
 if(hash(await fs.readFile(registry))!==hash(before))throw Error('Read-only check changed registered games');
 const userData=path.join(root,`release/${version}/CharacterStudio-data/user`);await fs.access(userData);
 const report={status:'passed',version,actualPortableWrapper:true,cwdOutsideWorkspace:true,launcherEnvironmentNotInjectedByHarness:true,registeredGames:actual.length,registryUnchanged:true,dataStoredBesidePortableLauncher:true,scope:'Actual NSIS portable startup and production game-import-registered IPC; no game scanning/extraction'};await fs.writeFile(path.join(out,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{
 if(page)await page.evaluate(()=>window.close()).catch(()=>{});await browser?.close().catch(()=>{});
 if(exit){const code=await Promise.race([exit,new Promise(r=>setTimeout(()=>r('timeout'),15000))]);if(code==='timeout')throw Error('Portable test process did not finish; temporary folder retained');}
 // Delete only this newly created fixture after the wrapper and its child exit.
 const resolved=await fs.realpath(temp);if(path.dirname(resolved).toLowerCase()!==temporaryParent.toLowerCase()||!path.basename(resolved).startsWith('.studio-portable-test-'))throw Error('Unsafe fixture cleanup path');await fs.rm(resolved,{recursive:true,force:true,maxRetries:8,retryDelay:250});
}
