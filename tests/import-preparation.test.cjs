const test = require('node:test');
const assert = require('node:assert/strict');
const {ImportPreparation} = require('../desktop/import-preparation.cjs');

function fixture(overrides = {}) {
  const calls = [];
  const root = {probe:{root:'original',fingerprint:'source-fingerprint',sources:[{path:'original/game.pak'},{path:'original/pixels.bin'}],versionInfo:{}},credentials:{},settings:{},index:{entries:[]}};
  const preparation = new ImportPreparation({workspace:'workspace',executable:'node'}, {
    backendFor: () => ({id:'reader'}),
    isGeneratedMapping: (_workspace, file) => file === 'generated.usmap',
    selectUnrealVersion: async options => { calls.push(['trial',options]);return {state:'decided',version:'GAME_UE5_4'}; },
    checkChosenVersion: async () => ({state:'accepted',evidence:{}}),
    checkMappingNeed: async options => { calls.push(['need',options]);return {need:'unknown',failed:1}; },
    prepareMapping: async options => { calls.push(['mapping',options]);return {state:'ready',file:'generated.usmap',message:'prepared'}; },
    StaticMappingGenerator: class { generate() {} },
    ...overrides,
  });
  const prepare = (options = {}, operation = 'index', saveRoot = async () => calls.push(['save'])) => preparation.prepare(root,operation,{engine:'unreal',...options},{saveRoot});
  return {root,calls,prepare};
}

test('trial version stays pending and only archive sources reach preparation', async () => {
  const {root,calls,prepare} = fixture();const result = await prepare();
  assert.equal(result.options.version,'GAME_UE5_4');assert.equal(result.versionSource,'trial-read');assert.deepEqual(root.settings,{});
  assert.deepEqual(calls[0][1].archivePaths,['original/game.pak']);assert.equal(calls[1][1].version,'GAME_UE5_4');
  assert.equal(result.autoMapping.state,'need-unknown');assert.equal(calls.some(([kind])=>kind==='mapping'),false);
});

test('provisional version is distinguished from a successful read', async () => {
  const {prepare} = fixture({selectUnrealVersion:async()=>({state:'provisional',version:'GAME_UE5_3'})});
  const result = await prepare();assert.equal(result.versionSource,'trial-summary');assert.equal(result.options.version,'GAME_UE5_3');
});

test('rejected user version stops before mapping discovery or persistence', async () => {
  const {prepare,calls} = fixture({checkChosenVersion:async()=>({state:'rejected',reason:'bad layout'})});
  await assert.rejects(prepare({version:'GAME_UE5_4'}),{code:'UNREAL_VERSION_REJECTED'});assert.deepEqual(calls,[]);
});

test('manual mapping is preserved and generated mapping removal invalidates the index', async () => {
  const first = fixture();first.root.credentials.mappingFile='manual.usmap';
  assert.equal((await first.prepare()).autoMapping.state,'kept-manual');assert.equal(first.calls.some(([kind])=>kind==='need'),false);
  const second = fixture({checkMappingNeed:async()=>({need:'not-required',sampled:2,versioned:2})});second.root.credentials.mappingFile='generated.usmap';
  const result=await second.prepare();assert.equal(result.autoMapping.need.versioned,2);assert.equal(second.root.credentials.mappingFile,undefined);assert.equal(second.root.index,null);assert.equal(second.calls.at(-1)[0],'save');
});

test('required mapping persists once and failed persistence restores the prior credential object', async () => {
  const {root,prepare,calls} = fixture({checkMappingNeed:async()=>({need:'required',unversioned:1})});
  const original = root.credentials,index=root.index;
  await assert.rejects(prepare({},'index',async()=>{throw Error('disk full');}),/disk full/);
  assert.equal(root.credentials,original);assert.equal(root.index,index);assert.equal(calls.filter(([kind])=>kind==='mapping').length,1);
  await prepare();assert.equal(root.credentials.mappingFile,'generated.usmap');assert.equal(root.index,null);
});

test('Unity and non-index operations never launch Unreal preparation', async () => {
  const {prepare,calls} = fixture();
  for(const [options,operation] of [[{engine:'unity'},'index'],[{},'export'],[{},'find-keys']]) {
    const result=await prepare(options,operation);assert.equal(result.versionTrial,null);assert.equal(result.autoMapping,null);
  }
  assert.deepEqual(calls,[]);
});
