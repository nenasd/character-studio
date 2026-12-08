const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const {readModelFiles}=require('./model-files.cjs');
const { SavedLibrary } = require('./saved-library.cjs');
const { GameImports } = require('./game-imports.cjs');
const { FailureAnalysis } = require('./failure-analysis.cjs');
const { StaticMappingGenerator } = require('./static-mapping.cjs');
const { backendFor } = require('./extractor-backends.cjs');
const { findWorkspace, launcherDirectory, workspaceCandidates: buildWorkspaceCandidates, provisionRuntime } = require('./workspace.cjs');
const { execFile } = require('node:child_process');
let win;
const dataRoot = app.isPackaged ? path.join(launcherDirectory(path.dirname(app.getPath('exe'))), 'CharacterStudio-data') : path.resolve(__dirname, '../.cache/desktop');
app.setPath('userData', path.join(dataRoot, 'user'));
app.setPath('sessionData', path.join(dataRoot, 'session'));
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.whenReady().then(() => {
  ipcMain.handle('resource-state',()=>({totalMemory:os.totalmem(),freeMemory:os.freemem()}));
  win = new BrowserWindow({ width: 1480, height: 940, minWidth: 1050, minHeight: 700,
    backgroundColor: '#11141a', title: 'Character Studio',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  let library, libraryPreference, imports, preparationStarting = false;
  let shuttingDown=false,shutdownComplete=false;
  app.on('before-quit',event=>{
    if(!(imports?.active||imports?.starting)||shutdownComplete)return;
    event.preventDefault();if(shuttingDown)return;shuttingDown=true;
    imports.shutdown({permanent:true}).catch(error=>console.error('Import shutdown failed:',error.message)).finally(()=>{shutdownComplete=true;app.quit();});
  });
  async function getImports() {
    const workspace = await resolveWorkspace();
    if (!imports || imports.workspace !== workspace) { imports = new GameImports(workspace, process.execPath); imports.sweepCache().catch(error => console.warn('cache retention skipped:', error.message)); }
    return imports;
  }
  const { clearImportCache } = require('./wardrobe/ipc.cjs').registerWardrobe(ipcMain, { getImports });
  async function getLibrary(){if(library)return library;let workspace;try{workspace=await findWorkspace(await workspaceCandidates());}catch{workspace=dataRoot;}libraryPreference=path.join(workspace,'library','location.json');let root=path.join(workspace,'library','characters');try{const saved=JSON.parse(await fs.readFile(libraryPreference,'utf8'));if(path.isAbsolute(saved.path))root=saved.path;}catch{}root=process.env.CHARACTER_STUDIO_LIBRARY_DIR||root;library=new SavedLibrary(root);return library;}
  // A project workspace (package.json + tools) wins as before. A packaged app without one unpacks its bundled
  // game-import runtime into the data folder beside the executable once per process and works there.
  let runtimeReady=null;
  async function resolveWorkspace(){
    try{return await findWorkspace(await workspaceCandidates());}catch(error){
      if(!app.isPackaged)throw error;
      runtimeReady??=provisionRuntime({bundle:path.join(process.resourcesPath,'workspace-runtime'),target:dataRoot}).catch(e=>{runtimeReady=null;throw e;});
      await runtimeReady;return findWorkspace([dataRoot]);
    }
  }
  async function workspaceCandidates() {
    const executableDir = path.dirname(app.getPath('exe'));
    let savedWorkspace;
    try { savedWorkspace=JSON.parse(await fs.readFile(path.join(dataRoot, 'workspace.json'), 'utf8')).path; } catch {}
    return buildWorkspaceCandidates({executableDir,appDir:path.resolve(__dirname,'..'),cwd:process.cwd(),savedWorkspace});
  }
  ipcMain.handle('library-catalog',async()=> (await getLibrary()).list());
  ipcMain.handle('library-save',async(_,input)=> (await getLibrary()).save(input));
  ipcMain.handle('library-open',async(_,id)=> (await getLibrary()).open(id));
  ipcMain.handle('save-appearance-glb', async (_, suggestedName, bytes) => {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 20) throw Error('올바른 GLB 파일이 아닙니다.');
    const header = new DataView(bytes.buffer, bytes.byteOffset, 12);
    if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== bytes.byteLength)
      throw Error('올바른 GLB 파일이 아닙니다.');
    const name = (typeof suggestedName === 'string' ? suggestedName : '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').trim().slice(0, 100);
    const picked = await dialog.showSaveDialog(win, {
      title: '현재 외형 저장',
      defaultPath: path.join(app.getPath('documents'), (name || 'character') + '.glb'),
      filters: [{ name: 'GLB 모델', extensions: ['glb'] }],
    });
    if (picked.canceled || !picked.filePath) return null;
    if (path.extname(picked.filePath).toLowerCase() !== '.glb') throw Error('.glb 확장자로 저장하세요.');
    const temporary = picked.filePath + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(temporary, bytes, { flag: 'wx' });
      await fs.rename(temporary, picked.filePath);
    } finally { await fs.rm(temporary, { force: true }); }
    return picked.filePath;
  });
  ipcMain.handle('library-folder',async()=>{const store=await getLibrary();await fs.mkdir(store.root,{recursive:true});const error=await shell.openPath(store.root);if(error)throw Error(error);return true;});
  ipcMain.handle('library-connect',async()=>{await getLibrary();if(library.saving)throw Error('저장 완료 후 폴더를 변경하세요.');const result=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory'],title:'라이브러리 저장 폴더 선택'});if(result.canceled)return false;const root=path.resolve(result.filePaths[0]);const candidate=new SavedLibrary(root);await candidate.list();await fs.mkdir(path.dirname(libraryPreference),{recursive:true});await fs.writeFile(libraryPreference,JSON.stringify({path:root}));library=candidate;return true;});
  ipcMain.handle('library-clear-all',async()=>{const lib=await getLibrary();if(lib.saving)throw Error('저장 완료 후 삭제하세요.');const cache=await clearImportCache();const removed=await lib.clearAll();return{cache,library:removed};});
  ipcMain.handle('library-workspace', async () => {
    if(library?.saving)throw new Error('라이브러리 저장 완료 후 작업 폴더를 변경하세요.');
    if (imports?.active || imports?.starting) throw new Error('게임 폴더 작업 완료 후 추출 폴더를 변경하세요.');
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: '캐릭터 추출 작업 폴더 선택 (character-studio)' });
    if (result.canceled) return false;
    const selected = result.filePaths[0];
    await findWorkspace([selected]);
    if (imports?.active || imports?.starting) throw new Error('추출 작업 완료 후 작업 폴더를 변경하세요.');
    await fs.mkdir(dataRoot, { recursive: true }); await fs.writeFile(path.join(dataRoot, 'workspace.json'), JSON.stringify({ path: selected })); library = null; imports = null;
    return true;
  });
  ipcMain.handle('game-import-folder', async () => {
    if (imports?.active || imports?.starting) throw new Error('진행 중인 작업을 완료하거나 취소하세요.');
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: '분석할 게임 설치 폴더 선택' });
    if (result.canceled) return null;
    return (await getImports()).addRoot(result.filePaths[0]);
  });
  ipcMain.handle('game-import-path', async (_, source) => {
    if (typeof source !== 'string' || !path.isAbsolute(source.trim()) || source.includes('\0')) throw new Error('게임 설치 폴더의 전체 경로를 입력하세요.');
    return (await getImports()).addRoot(source.trim());
  });
  ipcMain.handle('game-import-versions', async () => {
    const engine = await getImports();
    const exe = path.join(engine.workspace, backendFor('unreal').executable);
    return new Promise(resolve => execFile(exe, ['--capabilities'], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve([]);
      try { resolve(JSON.parse(stdout.trim()).versions.filter(v => /^GAME_/.test(v))); } catch { resolve([]); }
    }));
  });
  ipcMain.handle('game-import-credential', async (_, rootId, kind) => {
    if (!['keyFile', 'mappingFile'].includes(kind)) throw new Error('지원하지 않는 설정입니다.');
    // Either field accepts either kind; the content decides (the field only tells the user where a problem is).
    const result = await dialog.showOpenDialog(win, { properties: ['openFile'], title: kind === 'keyFile' ? 'AES 키 파일 선택 (키 문자열·guid·key JSON·FModel 설정, 매핑이면 매핑으로 연결)' : '타입 매핑 선택 (.usmap, 키 파일이면 키로 확인)', filters: [{ name: '키·매핑 파일', extensions: ['usmap', 'json', 'txt'] }, { name: '모든 파일', extensions: ['*'] }] });
    if (result.canceled) return false;
    return (await getImports()).connectFile(rootId, result.filePaths[0]);
  });
  ipcMain.handle('game-import-credential-state', async (_, rootId) => (await getImports()).credentialState(rootId));
  ipcMain.handle('game-import-key-text', async (_, rootId, text) => (await getImports()).supplyKeys(rootId, text));
  // Standalone: generates a .usmap file only. Does not touch registrations, keys, caches or import jobs.
  let staticMapping = null;
  ipcMain.handle('static-mapping-generate', async () => {
    const workspace = await resolveWorkspace();
    if (!staticMapping || staticMapping.workspace !== workspace) staticMapping = new StaticMappingGenerator(workspace, process.execPath);
    const picked = await dialog.showOpenDialog(win, { properties: ['openFile'], title: '매핑을 만들 게임 실행 파일 선택 (실행하지 않고 읽기만 합니다)', filters: [{ name: '게임 실행 파일', extensions: ['exe'] }] });
    if (picked.canceled) return null;
    return staticMapping.generate(picked.filePaths[0]);
  });
  ipcMain.handle('static-mapping-reveal', async (_, file) => {
    const workspace = await resolveWorkspace();
    const dir = path.join(workspace, '.cache', 'mappings');
    const target = path.resolve(String(file ?? ''));
    if (!target.toLowerCase().startsWith(dir.toLowerCase() + path.sep) || !/\.usmap$/i.test(target)) throw new Error('생성된 매핑 파일만 열 수 있습니다.');
    shell.showItemInFolder(target); return true;
  });
  ipcMain.handle('game-import-start', async (_, rootId, operation, options) => {
    if (preparationStarting) throw new Error('다른 추출 작업을 시작 중입니다.');
    preparationStarting = true;
    try {
      return await (await getImports()).start(rootId, operation, options);
    } finally { preparationStarting = false; }
  });
  ipcMain.handle('game-import-registered', async () => (await getImports()).registered());
  ipcMain.handle('game-import-cache-info',async()=>(await getImports()).cacheInfo());
  ipcMain.handle('game-import-cache-clear',clearImportCache);
  ipcMain.handle('game-import-restore', async (_, id) => (await getImports()).restore(id));
  ipcMain.handle('game-import-forget', async (_, id) => (await getImports()).forget(id));
  ipcMain.handle('game-import-motion-source', async (_,sourceJob)=>(await getImports()).resumeModelMotions(sourceJob));
  ipcMain.handle('game-import-details', async (_, id, entry) => (await getImports()).details(id, entry));
  ipcMain.handle('game-import-query', async (_, id, options) => (await getImports()).query(id, options));
  ipcMain.handle('game-import-entry', async (_, id, entryId) => (await getImports()).entryFor(id, entryId));
  ipcMain.handle('game-import-appearance', async (_, id, entry) => (await getImports()).appearance(id, entry));
  ipcMain.handle('game-import-status', async (_, id) => (await getImports()).status(id));
  // Optional external failure analysis: settings and key stay in the main process (key encrypted by the OS).
  let analysis=null;
  async function getAnalysis(){const current=await getImports();if(!analysis||analysis.imports!==current)analysis=new FailureAnalysis({file:path.join(app.getPath('userData'),'failure-analysis.json'),imports:current,workspace:current.workspace,home:os.homedir(),
    encrypt:safeStorage.isEncryptionAvailable()?text=>safeStorage.encryptString(text).toString('base64'):null,decrypt:safeStorage.isEncryptionAvailable()?cipher=>safeStorage.decryptString(Buffer.from(cipher,'base64')):null});return analysis;}
  ipcMain.handle('failure-analysis-settings', async () => (await getAnalysis()).settings());
  ipcMain.handle('failure-analysis-save-settings', async (_, input) => (await getAnalysis()).saveSettings(input));
  ipcMain.handle('failure-analysis-preview', async (_, jobId) => (await getAnalysis()).preview(jobId));
  ipcMain.handle('failure-analysis-models', async (_, input) => (await getAnalysis()).listModels(input));
  ipcMain.handle('failure-analysis-run', async (_, previewId) => (await getAnalysis()).analyze(previewId));
  ipcMain.handle('game-import-cancel', async (_, id) => (await getImports()).cancel(id));
  ipcMain.handle('game-import-open', async (_, id) => (await getImports()).open(id));
  ipcMain.handle('game-import-save-blender', async (_, id) => {
    const picked = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], title: '블렌더용 파일을 저장할 폴더 선택' });
    if (picked.canceled || !picked.filePaths[0]) { await (await getImports()).discardBlender(id); return null; }
    const saved = await (await getImports()).saveBlender(id, picked.filePaths[0]);
    shell.openPath(saved.folder);
    return saved;
  });
  let quitting = false;
  app.on('before-quit', event => {
    if (imports?.active && !quitting) {
      event.preventDefault(); quitting = true;
      imports.cancel(imports.active.id).finally(() => app.quit());
    }
  });
  ipcMain.handle('choose-files', async () => {
    const result = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'],
      filters: [{ name: '캐릭터·모션', extensions: ['charpack', 'glb', 'gltf', 'bin', 'fbx', 'png', 'jpg', 'jpeg', 'webp', 'json'] }] });
    if (result.canceled) return [];
    return readModelFiles(result.filePaths.map(file=>({path:file})));
  });
  ipcMain.handle('initial-files', async () => {
    const index = process.argv.indexOf('--character');
    if(index < 0 || !process.argv[index + 1]) return [];
    const file = path.resolve(process.argv[index + 1]);
    if(!/\.charpack$/i.test(file)) throw new Error('시작 파일은 .charpack이어야 합니다.');
    return readModelFiles([{path:file}]);
  });
  win.loadFile(path.join(__dirname, '../dist/index.html'));
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
