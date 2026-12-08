const {readModelFiles}=require('./model-files.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { planImportRequest } = require('./import-request-plan.cjs');
const { importCacheIdentity } = require('./import-cache-identity.cjs');
const { ImportPreparation } = require('./import-preparation.cjs');
const { ImportJobRunner } = require('./import-job-runner.cjs');
const { importJobStatus } = require('./import-job-status.cjs');
const { probeGame, probeSummary } = require('./game-probe.cjs');
const { buildBundle, writeBundle, writePreJobBundle, readInputDiagnostics } = require('./diagnostic-bundle.cjs');
const { indexCoverageAlerts } = require('./index-coverage.cjs');
const APP_VERSION = (() => { try { return require('../package.json').version; } catch { return null; } })();
const { backends,backendFor, backendStatus } = require('./extractor-backends.cjs');
const { hairCandidates,partCandidates } = require('./character-discovery.cjs');
const { cachedCharacterCatalog } = require('./catalog-cache.cjs');
const { auditHair } = require('./hair-audit.cjs');
const { auditFace } = require('./face-audit.cjs');
const { ImportRegistry } = require('./import-registry.cjs');
const { ImportCache } = require('./import-cache.cjs');
const { inventoryPage, inventoryEntry } = require('./paged-inventory.cjs');
const { buildAppearanceInventory, appearanceEntry } = require('./appearance-inventory.cjs');
const {readDerivation}=require('./mapping-derivation.cjs');
const {readerBinding,sameBinding,entryReaderBinding,inventoryContract}=require('./import-contract.cjs');
const {validateInventoryIdentities}=require('./reader-inventory.cjs');
const { CREDENTIAL_LABELS } = require('./index-config.cjs');
const { parseKeyText, candidateLines } = require('./key-text.cjs');
const { classifyFile } = require('./credential-input.cjs');
const id = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const checksum = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const automaticCleanup = Symbol('automatic cache cleanup');

class GameImports {
  constructor(workspace, executable) {
    this.workspace = workspace; this.executable = executable;
    this.roots = new Map();
    this.jobRunner = new ImportJobRunner({workspace, executable});
    this.preparation = new ImportPreparation({workspace, executable});
    // Pasted keys wait here (memory only) until the next supplied-key find-keys job consumes them.
    this.suppliedKeys = new Map();
    this.registry = new ImportRegistry(workspace);
    this.cache = new ImportCache(workspace);
    this.sessionJobs = new Set();
  }
  get jobs() { return this.jobRunner.jobs; }
  get active() { return this.jobRunner.active; }
  set active(job) { this.jobRunner.active = job; }

  async addRoot(root) {
    if (this.active || this.starting) throw new Error('진행 중인 작업을 완료하거나 취소하세요.');
    if ((await fs.realpath(root)).toLowerCase() === (await fs.realpath(this.workspace)).toLowerCase()) throw new Error('추출 작업 폴더 대신 원본 게임 데이터 폴더를 선택하세요.');
    const probe = await probeGame(root, { exclude: [this.workspace] });
    const rootId = id(probe.root); const existing = this.roots.get(rootId), saved = await this.registry.settings(rootId);
    const rootState = { probe, probedAt: Date.now(), credentials: existing?.credentials ?? saved.credentials ?? {}, settings: saved.settings ?? {}, index: null };
    this.roots.set(rootId, rootState); await this.saveRoot(rootId); await this.saveProbe(rootId);
    return { id: rootId, ...this.summary(probe), versionInfo: probe.versionInfo, settings: rootState.settings, hasKeyFile: !!rootState.credentials.keyFile, mappingFile: rootState.credentials.mappingFile ? path.basename(rootState.credentials.mappingFile) : null, backends: await backendStatus(this.workspace) };
  }
  async modelSource(sourceJob) {
    if(typeof sourceJob!=='string'||!/^[a-f0-9-]{36}$/i.test(sourceJob))throw new Error('이 모델에는 연결된 추출 기록이 없습니다. 게임 폴더에서 빠른 확인으로 다시 열어주세요.');
    const retained=await this.cache.sourceRecord(sourceJob);if(retained)return retained;
    const dir=path.join(this.workspace,'.cache/imports/jobs',sourceJob),result=JSON.parse(await fs.readFile(path.join(dir,'result.json'),'utf8'));
    if(!result.sourceContext||!['unreal','unity'].includes(result.sourceContext.engine))throw new Error('이 모델의 모션 전용 추출 출처가 없습니다. 게임 폴더에서 다시 준비하세요.');
    const reference=path.resolve(dir,'prepared',result.manifest.model);
    if(!reference.startsWith(path.join(dir,'prepared')+path.sep)||!(result.sourceContext.engine==='unity'?/\.(fbx|gltf)$/i:/\.gltf$/i).test(reference))throw new Error('잘못된 모델 참조입니다.');
    await fs.access(reference);
    return {context:result.sourceContext,reference};
  }
  async resumeModelMotions(sourceJob) {
    const {context}=await this.modelSource(sourceJob);
    if(!this.roots.has(context.rootId))await this.restore(context.rootId);
    const root=this.root(context.rootId);
    if(root.probe.fingerprint!==context.fingerprint)throw new Error('모델 추출 이후 게임 파일이 바뀌었습니다. 모델을 다시 준비하세요.');
    let readerChanged=false;
    if(context.readerBinding){
      backendFor(context.engine,context.readerBinding);
      const selected=root.index?await this.entry(root,context.entryId):null,binding=entryReaderBinding(selected,root.index);
      readerChanged=!binding||!sameBinding(binding,context.readerBinding);
    }
    const staleIndex=root.index?.sourceContext&&root.index.sourceContext.fingerprint!==context.fingerprint;
    const reader=backendFor(context.engine,context.readerBinding);
    return {rootId:context.rootId,motionSearchModes:reader.motionSearchModes??['indexed','full'],options:{engine:context.engine,version:context.version,entryId:context.entryId,objectId:context.objectId,motionMode:'indexed',sourceJob},needsIndex:!root.index||!!staleIndex||readerChanged||root.settings.engine!==context.engine||root.settings.version!==context.version,needsInspect:context.engine==='unreal'&&!root.inspections?.get(context.entryId)?.some(e=>e.id===context.objectId)};
  }
  async saveRoot(rootId) { const r = this.root(rootId); await this.registry.write(rootId, { id: rootId, root: r.probe.root, engine: r.settings.engine ?? r.probe.engine, updatedAt: new Date().toISOString() }, { credentials: r.credentials, settings: r.settings }); }
  // Last folder survey for failure diagnosis (docs/failure-diagnostics.md). Never
  // read back for reader selection; a write failure must not block the import.
  async saveProbe(rootId){const r=this.roots.get(rootId);if(!r?.probe)return null;
    const file=path.join(this.workspace,'.cache/imports/probes',rootId+'.json');
    try{await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file+'.tmp',JSON.stringify({...probeSummary(r.probe),probedAt:new Date(r.probedAt??Date.now()).toISOString()},null,1));await fs.rename(file+'.tmp',file);return file;}catch{return null;}}
  async registered() { return this.registry.all(); }
  async cacheInfo(){return this.cache.info();}
  // Per extraction target keep the newest result and one previous (for comparison after tool changes); older ones are retired.
  async retireSuperseded(target,cacheKey,jobId,keep=2){const file=path.join(this.workspace,'.cache/imports/targets',target+'.json');let history=[];try{history=(await this.cache.read(file))?.history??[];}catch{history=[];}
    history=[{cacheKey,jobId,at:new Date().toISOString()},...history.filter(h=>h.cacheKey!==cacheKey&&h.jobId!==jobId)];let pinned=new Set();try{pinned=new Set(JSON.parse(await fs.readFile(path.join(this.workspace,'.cache/imports/pinned-jobs.json'),'utf8')).jobs.map(id=>String(id).toLowerCase()));}catch{}
    const held=[],retired=[];for(const old of history.slice(keep)){const id=String(old.jobId).toLowerCase();if(!/^[a-f0-9-]{36}$/.test(id)||!/^[a-f0-9]{64}$/i.test(old.cacheKey))continue;if(pinned.has(id)||this.sessionJobs.has(id)||this.jobs.has(old.jobId)){held.push(old);continue;}
      try{await this.cache.retireJob(this.registry,path.join(this.workspace,'.cache/imports/jobs',old.jobId),path.join(this.workspace,'.cache/imports',old.cacheKey+'.json'));retired.push(id);}catch{held.push(old);}}
    await this.cache.write(file,{history:[...history.slice(0,keep),...held]});
    if(retired.length){for(const [rootId,root]of this.roots)root.credentials=(await this.registry.settings(rootId))?.credentials??root.credentials;await this.cache.purgeTrash().catch(()=>{});}return retired;}
  // Background retention at app start. Each removal takes the job lock briefly; jobs of this session are never touched.
  async sweepCache(options={}) {
    if(this.sweeping)return this.sweeping;
    const controller=new AbortController();
    this.sweepController=controller;
    this.sweeping=(async()=>{
      let pinned=new Set();
      try{pinned=new Set(JSON.parse(await fs.readFile(path.join(this.workspace,'.cache/imports/pinned-jobs.json'),'utf8')).jobs.map(id=>String(id).toLowerCase()));}catch{}
      return this.cache.sweep(this.registry,{
        ...options,pinned,signal:controller.signal,
        busy:()=>new Set([...this.jobs.keys()].map(id=>id.toLowerCase())),
        lock:async fn=>{
          if(this.active||this.starting)return false;
          this.starting=automaticCleanup;
          try{
            await fn();
            for(const [rootId,root]of this.roots)root.credentials=(await this.registry.settings(rootId))?.credentials??root.credentials;
            return true;
          }finally{
            if(this.starting===automaticCleanup)this.starting=false;
          }
        }
      });
    })().catch(error=>{
      if(!controller.signal.aborted||error.name!=='AbortError')throw error;
    }).finally(()=>{this.sweeping=null;this.sweepController=null;});
    return this.sweeping;
  }
  async clearCache() {
    const job=this.active;
    const settling=job&&['ready','failed','cancelled'].includes(job.state)?job.settled:null;
    if((job&&!settling)||(this.starting&&this.starting!==automaticCleanup))throw new Error('스캔·추출 작업을 마친 뒤 캐시를 삭제하세요.');
    this.starting=true;
    try{
      this.sweepController?.abort();
      await this.sweeping?.catch(()=>{});
      await settling;
      try{return await this.cache.clear(this.registry);}
      finally{
        for(const [rootId,root]of this.roots){
          root.index=null;root.indexConfig=null;root.indexConfigSnapshot=null;root.indexResetReason='캐시를 비워 목록이 초기화되었습니다';
          root.appearances=null;root.discovery=null;root.queryEntries=new Map();root.inspections=new Map();root.partPlans=new Map();
          root.credentials=(await this.registry.settings(rootId)).credentials??root.credentials;
        }
        this.jobs.clear();
      }
    }finally{this.starting=false;}
  }
  async restore(rootId) { const record = (await this.registry.all()).find(r => r.id === rootId); if (!record) throw new Error('등록되지 않은 경로입니다.'); return this.addRoot(record.root); }
  async forget(rootId) { if (this.active || this.starting) throw new Error('작업 완료 후 등록을 해제하세요.'); await this.registry.write(rootId, null, null); this.roots.delete(rootId); return true; }
  async entry(root,entryId) {return root.queryEntries?.get(entryId)??root.discovery?.members.get(entryId)??root.index?.entries.find(e=>e.id===entryId)??await appearanceEntry(root.appearances,entryId)??(root.index?.entryShards?await inventoryEntry(root.index,entryId):null);}
  async appearance(rootId,entryId){const root=this.root(rootId);const entry=await appearanceEntry(root.appearances,entryId);if(!entry)throw new Error('현재 외형 목록에 없는 원본입니다.');return entry;}
  async query(rootId,options={}) {
    const root=this.root(rootId);if(!root.index)throw new Error('페이지 목록이 준비되지 않았습니다.');
    if(!root.index.entryShards)return this.memoryQuery(root,options);
    const revision=root.queryRevision=(root.queryRevision??0)+1;
    const page=await inventoryPage(root.index,{...options,cancelled:()=>revision!==root.queryRevision});
    root.queryEntries=new Map(page.entries.map(entry=>[entry.id,entry]));
    return page;
  }
  // In-memory index search with the same filters and 200-row pages the window used when it held the whole list.
  memoryQuery(root,{query='',page=0,audience='all',kind='all',view='raw'}={}){
    const models=root.discovery?.models??[];
    if(root.modelIdsFor!==root.discovery){root.modelIds=new Map(models.map(m=>[m.id,m]));root.modelIdsFor=root.discovery;}
    const input=view==='models'?models:root.index.entries,engine=root.settings?.engine;
    const audienced=input.filter(e=>audience==='all'||(e.audience??root.modelIds.get(e.id)?.audience??'unknown')===audience);
    const kinds=kind==='all'?audienced:audienced.filter(e=>engine==='unity'?kind==='animated'?(e.type==='Animator'||e.hasAnimation||e.hasSkin):e.type!=='Animator'&&!e.hasAnimation:(e.modelKinds??[e.kind]).includes(kind==='animated'?'SkeletalMesh':'StaticMesh'));
    const needle=String(query).trim().toLowerCase(),matches=needle?kinds.filter(e=>(e.name+' '+e.source).toLowerCase().includes(needle)):kinds,size=200;
    const pages=Math.max(1,Math.ceil(matches.length/size)),at=Math.max(0,Math.min(pages-1,Number(page)||0));
    return {entries:matches.slice(at*size,(at+1)*size),total:matches.length,pages,page:at,offset:at*size};
  }
  async entryFor(rootId,entryId){const root=this.root(rootId);if(typeof entryId!=='string'||!entryId)return null;return (await this.entry(root,entryId))??null;}
  async details(rootId, entryId) {
    const root = this.root(rootId), entry = await this.entry(root,entryId); if (!entry || !root.discovery) throw new Error('먼저 원본 목록을 만드세요.');
    if(entry.composition)return{entryId,hairCandidates:[],faceCandidates:[],headCandidates:[],faceAudit:{...auditFace({entry}),message:'원본 구성의 부품을 불러올 때 확인합니다.'},hairAudit:{...auditHair({entry}),message:'원본 구성이 지정한 헤어·재질을 자동으로 연결합니다. 읽지 못한 필수 부품은 실패로 처리합니다.'}};
    if(root.index.entryShards)return{entryId,hairCandidates:[],faceCandidates:[],headCandidates:[],faceAudit:auditFace({entry,components:entry.components??[],candidateCount:0}),hairAudit:auditHair({entry,components:entry.components??[],sourceIdentity:entry.id})};
    const faces=partCandidates(root.discovery,entryId,['face']);
    return { entryId, hairCandidates: hairCandidates(root.discovery, entryId), faceCandidates:faces,headCandidates:partCandidates(root.discovery,entryId,['head']),faceAudit:auditFace({entry,components:entry.components??[],candidateCount:faces.length}),hairAudit: auditHair({ entry, components: entry.components ?? [], sourceIdentity: entry.id }) };
  }
  summary(p) { return { root: p.root, engine: p.engine, profile: p.profile, files: p.files, fingerprint: p.fingerprint, evidenceCount: p.evidence.length, evidenceKinds: p.evidence.reduce((counts, e) => { const key = e.engine + ':' + e.kind; counts[key] = (counts[key] ?? 0) + 1; return counts; }, {}), complete: p.complete, errors: p.errors, compatibilityVerified: false }; }
  root(rootId) { const root = this.roots.get(rootId); if (!root) throw new Error('선택한 게임 폴더를 다시 연결하세요.'); return root; }
  setCredential(rootId, kind, file) {
    if (this.active || this.starting) throw new Error('작업 완료 후 원본 읽기 설정을 변경하세요.');
    if (!['keyFile', 'mappingFile'].includes(kind)) throw new Error('잘못된 설정입니다.');
    const root = this.root(rootId); root.credentials[kind] = file; root.index = null; root.indexResetReason = (CREDENTIAL_LABELS[kind] ?? kind) + ' 설정이 바뀌어 목록이 초기화되었습니다'; return this.saveRoot(rootId);
  }
  // Stage pasted key text for validation. Nothing is stored as a credential until a key actually mounts directories.
  supplyKeys(rootId, text) {
    if (this.active || this.starting) throw new Error('작업 완료 후 키를 확인하세요.');
    this.root(rootId); const keys = parseKeyText(text); this.suppliedKeys.set(rootId, keys); return { kind: 'keys', count: keys.length };
  }
  // A file given to either field is routed by its content: .usmap -> mapping, [{guid,key}] list -> key file, other text with keys -> validation.
  async connectFile(rootId, file) {
    if (this.active || this.starting) throw new Error('작업 완료 후 원본 읽기 설정을 변경하세요.');
    this.root(rootId); const input = await classifyFile(file);
    if (input.kind === 'keys') { this.suppliedKeys.set(rootId, input.keys); return { kind: 'keys', count: input.keys.length }; }
    // A derived mapping is checked against its manifest before it is connected (a mismatch is refused).
    const derivation = input.kind === 'mapping' ? await readDerivation(file) : null;
    await this.setCredential(rootId, input.kind === 'mapping' ? 'mappingFile' : 'keyFile', file);
    return derivation ? { kind: input.kind, name: path.basename(file), derived: derivation } : { kind: input.kind, name: path.basename(file) };
  }
  async credentialState(rootId) {
    const c = this.root(rootId).credentials ?? {}, state = { hasKeyFile: !!c.keyFile, mappingFile: c.mappingFile ? path.basename(c.mappingFile) : null };
    if (c.mappingFile) { try { const derived = await readDerivation(c.mappingFile); if (derived) state.mappingDerived = derived; } catch (error) { state.mappingDerivedError = error.code ?? 'MAPPING_DERIVATION_INVALID'; } }
    return state;
  }
  async start(rootId, operation, options = {}) {
    if (this.active || this.starting) throw new Error('실행 중인 폴더 작업이 있습니다. 완료하거나 취소하세요.');
    this.starting = true;
    try {
      return await this.jobRunner.prepare(async () => {
        try { return await this.startInternal(rootId, operation, options); }
        catch (error) { await this.recordFailure({ phase: 'pre-job', rootId, operation, error, request: { operation, ...options } }); throw error; }
      });
    }
    finally { this.starting = false; }
  }
  // Writes a diagnostic bundle (docs/failure-diagnostics.md). Diagnosis only:
  // a write failure never changes the job outcome or the error the caller sees.
  async recordFailure({ phase, rootId, operation, error, request, job, noJobDir = false, extra }) {
    try {
      const root = this.roots.get(rootId);
      const inputDiagnostics = job?.jobDir && !noJobDir && !job?.result ? await readInputDiagnostics(path.join(job.jobDir, 'export/input-diagnostics.json')) : null;
      const bundle = buildBundle({ inputDiagnostics, appVersion: APP_VERSION, phase, operation, rootId, jobId: job?.id, probe: root?.probe, reader: request?.readerBinding ?? null,
        request, credentialFields: Object.keys(root?.credentials ?? {}), problem: job?.problem, error, log: job?.log, result: job?.result, diagnostics: job?.diagnostics, extra });
      // A cache-hit job has a jobDir name but no folder; its bundle goes with pre-job ones.
      const file = job?.jobDir && !noJobDir ? await writeBundle(path.join(job.jobDir, 'diagnostic-bundle.json'), bundle) : await writePreJobBundle(this.workspace, bundle);
      if (job) job.diagnosticBundle = file;
      return file;
    } catch { return null; }
  }
  async startInternal(rootId, operation, options) {
    const {root, options: plannedOptions, request, routed, backend, settings, selection, object, selectedParts, partSources, jobId, jobDir, label, suppliedKeys, autoMapping, pendingVersion, versionSource, versionTrial, configId, configSnapshot} = await planImportRequest({
      workspace: this.workspace,
      root: this.root(rootId),
      preparation: this.preparation,
      saveProbe: () => this.saveProbe(rootId),
      saveRoot: () => this.saveRoot(rootId),
      entry: entryId => this.entry(this.root(rootId), entryId),
      modelSource: sourceJob => this.modelSource(sourceJob),
      takeSuppliedKeys: () => { const keys=this.suppliedKeys.get(rootId); this.suppliedKeys.delete(rootId); return keys; },
    }, rootId, operation, options);
    options = plannedOptions;
    const {cacheKey, target, cacheFile} = await importCacheIdentity({workspace:this.workspace, request, routed, backend, options, root, operation, settings, selection, object, selectedParts, partSources});
    let cached;
    try {
      const cachedText = await fs.readFile(cacheFile, 'utf8'); cached = JSON.parse(cachedText);
      for (const m of cachedText.matchAll(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi)) this.sessionJobs.add(m[0].toLowerCase());
      try{const now=new Date();await fs.utimes(cacheFile,now,now);}catch{}
      if (['export','motions'].includes(operation) && checksum(await fs.readFile(cached.packageFile)) !== cached.packageChecksum) cached = null;
    } catch { cached = null; }
    if(['find-keys','blender'].includes(operation))cached=null;
    // A derived mapping is named in the job so its results are never read as coming from a dumped mapping; a broken manifest stops the job.
    const mappingProvenance = root.credentials.mappingFile ? await readDerivation(root.credentials.mappingFile) : null;
    const job = { id: jobId, operation, rootId, label, state: 'running', mappingProvenance, log: autoMapping?JSON.stringify({stage:'auto-mapping',state:autoMapping.state,need:autoMapping.need,code:autoMapping.code,file:autoMapping.file?path.basename(autoMapping.file):undefined})+'\n':'', mapping:autoMapping?{state:autoMapping.state,message:autoMapping.message,file:autoMapping.file??null,need:autoMapping.need??null}:null, jobDir, startedAt: new Date().toISOString(), pendingVersion, versionSource, versionTrial:versionTrial?{state:versionTrial.state,version:versionTrial.version??null,base:versionTrial.base??null,guessText:versionTrial.guessText??null,reason:versionTrial.reason??null,source:versionSource,cached:!!versionTrial.cached}:null };
    if(versionTrial)job.log=JSON.stringify({stage:'version-trial',state:versionTrial.state,version:versionTrial.version??null,reason:versionTrial.reason??null,guess:versionTrial.guess??null,evidence:versionTrial.evidence??null,cached:!!versionTrial.cached})+'\n'+job.log;
    this.jobs.set(jobId, job);
    const accept = async (input,{fromCache=false}={}) => {
      // A cached index ran no reader, so the folder cannot have changed "during" it; the start check above already covers it.
      if(operation==='index'&&!fromCache){const current=await probeGame(root.probe.root,{exclude:[this.workspace]});if(!current.complete||current.fingerprint!==root.probe.fingerprint)throw Object.assign(new Error('조사 중 원본 폴더가 변경됐습니다. 이전 목록을 유지합니다. 폴더를 다시 조사하세요.'),{code:'SOURCE_CHANGED_DURING_INDEX'});}
      if(operation==='index'&&input?.readerInventories){for(const item of input.readerInventories)backendFor(backend.engine,item.readerBinding);await validateInventoryIdentities(input);}
      const result=operation==='index'?inventoryContract(input,backend,{rootId,fingerprint:root.probe.fingerprint}):input;
      if(operation==='index'){
        // Describes coverage only; the index is accepted exactly as before.
        try{result.coverageAlerts=indexCoverageAlerts({probe:root.probe,result,readerBatches:request.readerBatches});}catch{result.coverageAlerts=[];}
        if(!fromCache&&result.coverageAlerts.some(a=>a.level==='warning'))await this.recordFailure({phase:'coverage',rootId,operation,request,job,noJobDir:true,extra:{coverageAlerts:result.coverageAlerts}});
      }
      job.result = result;
      if(operation==='find-keys'&&result.validatedKeyFile){
        const validated=path.resolve(result.validatedKeyFile),expected=path.join(jobDir,'export/validated-keys.private.json');
        if(validated.toLowerCase()!==expected.toLowerCase()||!result.keyDiscovery.openedArchives)throw new Error('검증된 키 결과 경로가 올바르지 않습니다.');
        const stored=await this.cache.storeCredential(validated,'keyFile'),previous=root.credentials;root.credentials={...previous,keyFile:stored};
        try{await this.saveRoot(rootId);}catch(error){root.credentials=previous;throw error;}
        await fs.rm(validated,{force:true});
        root.index=null;root.indexResetReason='키 탐색으로 검증된 AES 키가 새로 연결되어 목록이 초기화되었습니다';
      }
      if (operation === 'index') {
        let appearances=null;
        if(result.entryShards){job.buildingAppearances=true;try{appearances=await buildAppearanceInventory(this.workspace,result,{cancelled:()=>job.state==='cancelled',progress:p=>{job.log=(job.log+'\n'+JSON.stringify({stage:'classify-character-appearances',...p})).slice(-20000);}});}finally{job.buildingAppearances=false;}}
        if(job.state==='cancelled')return;
        const discovery=await cachedCharacterCatalog(this.workspace,cacheKey,[...result.entries,...(result.appearanceEntries??[])]);
        if(job.pendingVersion&&!result.catalogOnly){const previous=root.settings;root.settings={...previous,version:job.pendingVersion,versionSource:job.versionSource??'user'};try{await this.saveRoot(rootId);}catch(error){root.settings=previous;throw error;}}
        Object.assign(root,{index:result,appearances,queryEntries:new Map(),queryRevision:(root.queryRevision??0)+1,discovery,indexConfig:configId,indexConfigSnapshot:configSnapshot,indexResetReason:null,inspections:new Map(),partPlans:new Map()});
      }
      if (operation === 'inspect') {root.inspections.set(selection.id,result.entries);if(selection.composition&&result.entries[0])root.partPlans.set(result.entries[0].id,{entries:result.compositionParts??[],bones:result.bones??[],sockets:result.sockets??[]});}
      if (operation === 'parts') root.partPlans.set(object.id, result);
      return result;
    };
    if (cached) {
      this.jobRunner.acceptCached(job, () => accept(cached, {fromCache:true}), {
        cancelAcceptance: () => !!job.buildingAppearances,
        onFailure: async ({error}) => {
          if (!error.code && operation==='index' && cached.entryShards) job.problem.code='APPEARANCE_INDEX_FAILED';
          await this.recordFailure({phase:'acceptance',rootId,operation,error,request,job,noJobDir:true});
        },
      });
      if (!(operation==='index' && cached.entryShards)) await job.settled;
      return this.status(jobId);
    }
    if(operation==='export')request.sourceJob=jobId;
    this.jobRunner.assertOpen();
    const requestFile = path.join(jobDir, 'request.json');
    try {
    await fs.mkdir(jobDir, { recursive: true });
    if(suppliedKeys)await fs.writeFile(path.join(jobDir,'key-candidates.private.jsonl'),candidateLines(suppliedKeys));
    await fs.writeFile(requestFile, JSON.stringify(request));
    this.jobRunner.start(job, {
      requestFile,
      cancelAcceptance: () => !!job.buildingAppearances,
      accept: async result => {
        if (['export','motions'].includes(operation)) result.packageChecksum=checksum(await fs.readFile(result.packageFile));
        return accept(result);
      },
      onAccepted: async (accepted, append) => {
        if (['find-keys','blender'].includes(operation)) return;
        try {
          const text=JSON.stringify(accepted);
          await fs.writeFile(cacheFile+'.tmp',text);
          await fs.rename(cacheFile+'.tmp',cacheFile);
          try { await this.retireSuperseded(target,cacheKey,jobId); }
          catch(error) { append('\n'+JSON.stringify({stage:'cleanup-warning',message:'이전 결과를 정리하지 못했습니다: '+error.message})); }
          // A cache with no reference into this job owns the complete result.
          if (!text.toLowerCase().includes(jobId.toLowerCase())) {
            try { await this.cache.pruneCompletedJob(jobDir); }
            catch(error) { append('\n'+JSON.stringify({stage:'cleanup-warning',message:'완료 작업 중간 파일을 정리하지 못했습니다: '+error.message})); }
          }
        } catch(error) {
          append('\n'+JSON.stringify({stage:'cache-write-warning',code:error.code??'CACHE_WRITE_FAILED',message:'결과는 준비됐지만 재사용 캐시를 저장하지 못했습니다.'}));
        }
      },
      onFailure: async ({phase,error}) => {
        if (phase==='worker') {
          try { job.diagnostics=JSON.parse(await fs.readFile(path.join(jobDir,'export/archive-diagnostics.json'),'utf8')); } catch {}
        }
        await this.recordFailure({phase,rootId,operation,error:phase==='worker'?null:error,request,job});
      },
      cleanup: async () => {
        await fs.rm(requestFile,{force:true});
        await fs.rm(path.join(jobDir,'key-candidates.private.jsonl'),{force:true});
        if (['failed','cancelled'].includes(job.state)) await this.cache.pruneFailedJob(this.registry,jobDir);
      },
    });
    } catch (error) {
      // Preparation may settle after quit was requested; never leave its private inputs behind.
      await Promise.allSettled([fs.rm(requestFile,{force:true}),fs.rm(path.join(jobDir,'key-candidates.private.jsonl'),{force:true})]);
      throw error;
    }
    return this.status(jobId);
  }
  status(jobId) {
    const job=this.jobs.get(jobId);
    if (!job) throw new Error('없는 작업입니다.');
    return importJobStatus(job,{root:this.roots.get(job.rootId),backends});
  }
  async cancel(jobId) {
    const job=this.jobs.get(jobId);
    if (job?.state==='running' && !job.executionPhase && job.buildingAppearances) { job.state='cancelled'; return true; }
    return this.jobRunner.cancel(jobId);
  }
  shutdown(options) { return this.jobRunner.shutdown(options); }
  // Copies a finished Blender export out of the job folder into a new subfolder of the chosen folder; never overwrites.
  // The job copy (meshes, materials, full-size textures) is removed once saved or declined; only result.json and the log stay.
  async saveBlender(jobId,destination){
    const job=this.jobs.get(jobId);if(job?.state!=='ready'||job.operation!=='blender')throw new Error('블렌더용 내보내기가 완료된 작업을 선택하세요.');
    if(job.blenderReleased)throw new Error('이미 저장했거나 취소한 블렌더용 내보내기입니다. 다시 내보내세요.');
    if(typeof destination!=='string'||!path.isAbsolute(destination))throw new Error('저장 폴더를 선택하세요.');
    const source=path.join(job.jobDir,'export','blender'),reported=path.resolve(job.result.blender.directory);
    if(reported.toLowerCase()!==source.toLowerCase())throw new Error('블렌더용 내보내기 결과 경로가 올바르지 않습니다.');
    const base=String(job.label||'character').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim().slice(0,80)||'character';
    let target=path.join(path.resolve(destination),base+'_blender');
    for(let n=2;await fs.access(target).then(()=>true,()=>false);n++)target=path.join(path.resolve(destination),base+'_blender_'+n);
    await fs.cp(source,target,{recursive:true,errorOnExist:true,force:false});
    await this.releaseBlender(job);
    return {folder:target,meshes:job.result.blender.meshes.filter(m=>m.exported).length};
  }
  async discardBlender(jobId){const job=this.jobs.get(jobId);if(job?.state!=='ready'||job.operation!=='blender'||job.blenderReleased)return false;await this.releaseBlender(job);return true;}
  async releaseBlender(job){job.blenderReleased=true;try{await this.cache.pruneCompletedJob(job.jobDir);}catch(error){job.log+='\n'+JSON.stringify({stage:'cleanup-warning',message:'블렌더용 내보내기 작업 파일을 정리하지 못했습니다: '+error.message});}}
  async open(jobId) {
    const job = this.jobs.get(jobId); if (job?.state !== 'ready' || !['export','motions'].includes(job.operation)) throw new Error('추출이 완료된 모델을 선택하세요.');
    const [{data:bytes}]=await readModelFiles([{path:job.result.packageFile}]);
    if (checksum(bytes) !== job.result.packageChecksum) throw new Error('추출 패키지가 변경됐습니다. 다시 추출하세요.');
    return [{ name: 'character.charpack', data: bytes }];
  }
}
module.exports = { GameImports };
