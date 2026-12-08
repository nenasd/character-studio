import test from 'node:test';import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';import {pathToFileURL} from 'node:url';import path from 'node:path';
const moduleUrl=pathToFileURL(path.resolve('tools/worker-lifetime.mjs')).href;
test('losing the real controller IPC channel exits its JS worker',async()=>{
 const child=spawn(process.execPath,['--input-type=module','-e',`import {bindControllerLifetime} from ${JSON.stringify(moduleUrl)};bindControllerLifetime();console.log('ready');setInterval(()=>{},1000);`],{windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
 let timer;try{
  // Verify process death. On Windows/Node 20, explicitly disconnecting IPC can
  // omit ChildProcess.close even after exit and both output pipes have closed.
  const closed=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>resolve(code));timer=setTimeout(()=>reject(Error('Worker outlived IPC controller')),5000);});
  await new Promise(resolve=>child.stdout.once('data',resolve));child.disconnect();assert.equal(await closed,1);
 }finally{clearTimeout(timer);if(child.exitCode===null)child.kill();}
});
test('normal completion disconnects cleanly and permits exit zero',async()=>{
 const child=spawn(process.execPath,['--input-type=module','-e',`import {bindControllerLifetime} from ${JSON.stringify(moduleUrl)};const release=bindControllerLifetime();release();`],{windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
 assert.equal(await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);}),0);
});
