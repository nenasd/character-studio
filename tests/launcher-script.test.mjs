import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {sourceLauncher} from '../tools/launcher-script.mjs';

test('source launcher forwards the actual app/workspace and clears inherited Node mode on Windows',{skip:process.platform!=='win32'},async()=>{
  const root=path.resolve('.cache/launcher-validation',randomUUID()+' source with spaces'),result=path.join(root,'observed.json');
  await fs.mkdir(path.join(root,'desktop'),{recursive:true});await fs.mkdir(path.join(root,'dist'),{recursive:true});
  await fs.writeFile(path.join(root,'package.json'),JSON.stringify({name:'character-studio-launcher-probe',version:'0.0.0',main:'desktop/main.cjs'}));
  await fs.writeFile(path.join(root,'dist/index.html'),'<!doctype html>');
  await fs.writeFile(path.join(root,'desktop/main.cjs'),`const {app}=require('electron'),fs=require('node:fs'),path=require('node:path');app.setPath('userData',path.join(__dirname,'../profile'));app.whenReady().then(()=>{fs.writeFileSync(path.join(__dirname,'../observed.json'),JSON.stringify({app:app.getAppPath(),workspace:process.env.CHARACTER_STUDIO_WORKSPACE,nodeMode:process.env.ELECTRON_RUN_AS_NODE??null}));app.quit();});`);
  const launcher=path.join(root,'start.cmd');
  const script=sourceLauncher({runtimePath:path.resolve('node_modules/electron/dist/electron.exe')}).replace('start "" "%STUDIO_EXE%"','start "" /wait "%STUDIO_EXE%"');
  await fs.writeFile(launcher,script);
  await new Promise((resolve,reject)=>execFile('cmd.exe',['/d','/c',launcher],{cwd:root,windowsHide:true,timeout:20000,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}},(error)=>error?reject(error):resolve()));
  const observed=JSON.parse(await fs.readFile(result,'utf8'));
  assert.equal(path.resolve(observed.app).toLowerCase(),root.toLowerCase());
  assert.equal(path.resolve(observed.workspace).toLowerCase(),root.toLowerCase());
  assert.equal(observed.nodeMode,null);
});
test('malformed runtime and package paths cannot turn the generated command into another command',()=>{
  for(const asset of ['../outside.charpack','bad".charpack','%TEMP%.charpack','a\nb.charpack'])assert.throws(()=>sourceLauncher({asset}),/Invalid/);
  assert.throws(()=>sourceLauncher({runtimePath:'bad"\ncommand'}),/Invalid/);
});
