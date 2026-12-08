const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const path=require('node:path');const os=require('node:os');
const {findWorkspace,launcherDirectory,workspaceCandidates}=require('../desktop/workspace.cjs');
test('portable launcher location wins over temporary child exe and cwd',async()=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'studio-workspace-'));
 try{const root=path.join(temp,'installed','studio');for(const name of ['package.json','tools/extract-game.mjs','desktop/extractor-backends.cjs']){await fs.mkdir(path.dirname(path.join(root,name)),{recursive:true});await fs.writeFile(path.join(root,name),'{}');}
  const executableDir=path.join(temp,'temporary-child'),env={PORTABLE_EXECUTABLE_DIR:path.join(root,'release','0.1.68')};const candidates=workspaceCandidates({executableDir,appDir:path.join(executableDir,'resources','app.asar'),cwd:temp,env});assert.equal(await findWorkspace(candidates),root);assert.equal(launcherDirectory(executableDir,env),env.PORTABLE_EXECUTABLE_DIR);assert.ok(!launcherDirectory(executableDir,env).includes('temporary-child'));
 }finally{await fs.rm(temp,{recursive:true,force:true});}
});
test('explicit and saved workspaces precede discovery; standalone viewer can retain an invalid candidate without accepting it',()=>{
 const base=path.resolve('workspace-test'),explicit=path.join(base,'explicit'),saved=path.join(base,'saved');const candidates=workspaceCandidates({executableDir:path.join(base,'child'),appDir:base,cwd:base,env:{CHARACTER_STUDIO_WORKSPACE:explicit},savedWorkspace:saved});assert.deepEqual(candidates.slice(0,2),[explicit,saved]);assert.equal(candidates.length,new Set(candidates).size);
});
test('ordinary installed exe and portable file fallback keep their own launch directories',()=>{
 const exe=path.resolve('temporary-child'),portable=path.resolve('install','Studio.exe');assert.equal(launcherDirectory(exe,{}),exe);assert.equal(launcherDirectory(exe,{PORTABLE_EXECUTABLE_FILE:portable}),path.dirname(portable));assert.equal(launcherDirectory(exe,{PORTABLE_EXECUTABLE_DIR:'relative'}),exe);
});
