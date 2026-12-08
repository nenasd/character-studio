const path = require('node:path');
const crypto = require('node:crypto');
const {probeGame} = require('./game-probe.cjs');
const {backends, backendFor, backendStatus} = require('./extractor-backends.cjs');
const {indexReaderBatches} = require('./input-reader-plan.cjs');
const {partCandidates} = require('./character-discovery.cjs');
const {motionSearch} = require('./motion-search.cjs');
const {mappingClassParents} = require('./usmap-classes.cjs');
const {indexConfig, staleIndexError} = require('./index-config.cjs');
const {readerBinding, entryReaderBinding, modelContext, assertRequestReader} = require('./import-contract.cjs');
const {sourceCatalogFor} = require('./reader-inventory.cjs');
const RECENT_PROBE_MS = 60 * 1000;

// Validates user intent and preserves source/reader context. No worker launch or result acceptance.
async function planImportRequest({workspace, root, preparation, saveProbe, saveRoot, entry, modelSource, takeSuppliedKeys}, rootId, operation, options) {
    if (!['index', 'inspect', 'parts', 'export', 'motions', 'find-keys','postprocessing','blender'].includes(operation)) throw new Error('지원하지 않는 작업입니다.');
    if(options.keySource!==undefined&&!(operation==='find-keys'&&options.keySource==='supplied'))throw new Error('잘못된 키 확인 설정입니다.');
    if (['index','find-keys'].includes(operation)) {
      // A folder connected moments ago (restore/add) was just scanned; scanning again only repeats the same walk.
      if(!(operation==='index'&&root.probedAt&&Date.now()-root.probedAt<RECENT_PROBE_MS)){root.probe = await probeGame(root.probe.root, { exclude: [workspace] });root.probedAt=Date.now();await saveProbe();}
      if (!root.probe.complete) throw new Error('일부 원본을 읽지 못했습니다. 접근 가능한 게임 데이터 폴더를 선택하세요.');
    }
    if (!['unreal', 'unity'].includes(options.engine)) throw new Error('엔진을 선택하세요.');
    if (options.engineMode !== undefined && !['auto', 'manual'].includes(options.engineMode)) throw new Error('잘못된 형식 설정입니다.');
    const {options: preparedOptions, versionTrial, versionSource, autoMapping} = await preparation.prepare(root, operation, options, {saveRoot: () => saveRoot()});
    options = preparedOptions;
    let selection,object;
    const indexing=['index','find-keys'].includes(operation);
    if(!indexing&&root.index)selection=await entry(options.entryId);
    const defaultBackend=backendFor(options.engine);
    let backend = backendFor(options.engine,indexing?undefined:entryReaderBinding(selection,root.index));
    const routed=operation==='index'?indexReaderBatches(root.probe,backends,defaultBackend):null;
    if(routed)backend=backendFor(options.engine,routed.primary);
    if(backend.operations&&!backend.operations.includes(operation))throw Object.assign(new Error('선택한 원본의 '+({index:'목록 조사',inspect:'모델 연결 조사',parts:'부품 조사',export:'모델 추출',motions:'모션 추출',postprocessing:'후처리 자료 조사','find-keys':'키 탐색',blender:'블렌더용 내보내기'}[operation]??operation)+' 기능은 현재 판독기에서 지원하지 않습니다.'),{code:'READER_OPERATION_NOT_AVAILABLE'});
    if(operation==='postprocessing'&&backend.engine!=='unity')throw new Error('원본 후처리 자료 조사는 현재 Unity 형식을 지원합니다.');
    if(operation==='blender'&&backend.engine!=='unreal')throw new Error('블렌더용 내보내기는 현재 언리얼 원본을 지원합니다.');
    if(operation==='find-keys'&&backend.engine!=='unreal')throw new Error('이 키 탐색기는 현재 언리얼 암호화 컨테이너를 대상으로 합니다.');
    const availability=await backendStatus(workspace);
    for(const readerId of routed?routed.readerBatches.map(b=>b.readerBinding.id):[backend.id])if(!availability.find(b=>b.id===readerId)?.available)throw new Error('추출기를 먼저 설치하세요. tools/setup-extractors.ps1을 참고하세요.');
    const version = options.version || null;
    if (backend.engine === 'unreal' && version && !/^GAME_[A-Za-z0-9_]+$/.test(version)) throw new Error('잘못된 언리얼 버전 설정입니다.');
    if (backend.engine === 'unreal' && !version && !['index','find-keys'].includes(operation)) throw new Error('패키지 목록 조사는 완료됐지만 모델 해석에 필요한 버전은 미확인입니다. 버전·게임 프로필을 선택하고 리소스 목록을 다시 조사하세요.');
    if (options.animationScope !== undefined && (typeof options.animationScope !== 'string' || options.animationScope.includes('..') || options.animationScope.includes('\\'))) throw new Error('모션 범위는 색인 안의 / 구분 경로 접두사를 사용하세요.');
    if (options.partScope !== undefined && (typeof options.partScope !== 'string' || options.partScope.includes('..') || options.partScope.includes('\\'))) throw new Error('부품 범위는 원본 패키지 경로 접두사를 사용하세요.');
    if (options.includeCompatibleMotions !== undefined && typeof options.includeCompatibleMotions !== 'boolean') throw new Error('잘못된 모션 선택 옵션입니다.');
    if (options.includeHiddenParts !== undefined && typeof options.includeHiddenParts !== 'boolean') throw new Error('잘못된 숨김 부품 옵션입니다.');
    if (options.hairChoice !== undefined && !['unknown', 'embedded', 'none'].includes(options.hairChoice)) throw new Error('잘못된 머리카락 확인 상태입니다.');
    if (options.faceChoice !== undefined && !['unknown','embedded','none'].includes(options.faceChoice)) throw new Error('잘못된 얼굴 확인 상태입니다.');
    const motionMode=options.motionMode??'indexed',classParents=['export','motions'].includes(operation)&&motionMode==='indexed'&&backend.engine==='unreal'?await mappingClassParents(root.credentials.mappingFile):null;
    const motionPlan=motionSearch(root.index?.entries??[],motionMode,{classParents});
    if(operation==='motions'&&backend.motionSearchModes&&!backend.motionSearchModes.includes(motionPlan.mode))throw Object.assign(new Error('현재 판독기는 선택 원본에 연결된 모션 조사를 지원합니다. 설치 전체 호환 모션 조사는 아직 지원하지 않습니다.'),{code:'MOTION_SEARCH_MODE_NOT_SUPPORTED'});
    if (options.candidateEntryIds !== undefined && (!Array.isArray(options.candidateEntryIds) || options.candidateEntryIds.some(v => typeof v !== 'string'))) throw new Error('잘못된 헤어 후보 목록입니다.');
    // Root settings describe the engine/profile; entry readers retain their ID.
    const settings = { backend: defaultBackend.id, version: backend.engine === 'unreal' ? version ?? null : null, ...root.credentials };
    const {id:configId,snapshot:configSnapshot}=await indexConfig(settings,root.credentials);
    // During a scan a new version stays pending; it is saved only when the index succeeds with that version.
    const pendingVersion=indexing&&backend.engine==='unreal'&&versionSource!=='trial-summary'&&settings.version!==(root.settings?.version??null)?settings.version:undefined;
    root.settings = { engine: options.engine, engineMode: options.engineMode ?? 'auto', version: pendingVersion!==undefined||versionSource==='trial-summary'?(root.settings?.version??null):settings.version, ...(pendingVersion===undefined&&versionSource!=='trial-summary'&&root.settings?.versionSource&&root.settings?.version===settings.version?{versionSource:root.settings.versionSource}:{}) }; await saveRoot();
    if (!['index','find-keys'].includes(operation)) {
      if (root.indexConfig !== configId || !root.index) throw staleIndexError({hasIndex:!!root.index,previous:root.indexConfigSnapshot,current:configSnapshot,resetReason:root.indexResetReason});
      if (!selection) throw new Error('색인에 없는 원본입니다.');
      if(root.index.sourceContext&&root.index.sourceContext.fingerprint!==root.probe.fingerprint)throw Object.assign(new Error('현재 원본과 목록의 조사 시점이 다릅니다. 목록을 다시 조사하세요.'),{code:'SOURCE_CONTEXT_MISMATCH'});
      if(selection.extractable===false)throw new Error(selection.unavailableReason||'이 원본의 모델 계층 연결이 아직 확인되지 않았습니다.');
      if (operation === 'inspect' && backend.engine !== 'unreal') throw new Error('Unity는 Animator 목록에서 모델을 선택하세요.');
      if (['export', 'motions', 'parts','blender'].includes(operation) && backend.engine === 'unreal') {
        object = root.inspections?.get(selection.id)?.find(e => e.id === options.objectId);
        if (!object) throw new Error('먼저 선택 패키지의 모델 참조를 조사하세요.');
      }
      if (operation === 'parts' && backend.engine !== 'unreal') throw new Error('이 추출기는 원본 계층 안의 부품을 함께 처리합니다.');
      const recent=root.probedAt&&Date.now()-root.probedAt<RECENT_PROBE_MS;
      const current = recent?root.probe:await probeGame(root.probe.root, { exclude: [workspace] });if(!recent&&current.complete&&current.fingerprint===root.probe.fingerprint)root.probedAt=Date.now();
      if (!current.complete || current.fingerprint !== root.probe.fingerprint) { root.index = null; throw new Error('원본 폴더가 변경됐거나 읽지 못한 파일이 있습니다. 폴더를 다시 연결해 목록을 갱신하세요.'); }
    }
    // The folder is created only when a worker actually runs; cache hits never write into it.
    const jobId = crypto.randomUUID(); const jobDir = path.join(workspace, '.cache/imports/jobs', jobId);
    const label = selection?.composition?selection.name:object?.name ?? selection?.name ?? path.basename(root.probe.root);
    const partSources = [];
    if (operation === 'parts' && options.candidateEntryIds?.length) {
      const permitted = new Set(partCandidates(root.discovery, selection.id,['face','head','hair']).map(h => h.id));
      for (const candidateId of options.candidateEntryIds) {
        if (!permitted.has(candidateId)) throw new Error('선택한 캐릭터의 얼굴·머리·헤어 후보 목록에 없는 원본입니다.');
        const candidate = root.index.entries.find(e => e.id === candidateId); if (candidate) partSources.push(candidate.source);
      }
    }
    if(['export','blender'].includes(operation)&&selection?.composition){
      if(options.parts?.length)throw new Error('원본 외형 가져오기에서는 부품 연결을 임의로 지정할 수 없습니다.');
      const plan=root.partPlans?.get(object.id);
      if(!plan||plan.entries.some(p=>!p.attachment))throw Object.assign(new Error('연결 해석 미완료: 필수 부품의 원본 연결을 확인하지 못해 불러오기를 중단했습니다.'),{code:'APPEARANCE_ATTACHMENT_REQUIRED'});
    }
    let selectedParts = [];
    if (options.parts !== undefined && !Array.isArray(options.parts)) throw new Error('잘못된 부품 선택입니다.');
    if (operation === 'export' && options.parts?.length) {
      if (backend.engine !== 'unreal') throw new Error('지원하지 않는 외부 부품 선택입니다.');
      const plan = root.partPlans?.get(object.id); if (!plan) throw new Error('먼저 부품 후보를 조사하세요.');
      const seen = new Set();
      selectedParts = options.parts.map(choice => {
        const part = plan.entries.find(p => p.id === choice.id);
        if (!part || seen.has(part.id)) throw new Error('조사 목록에 없거나 중복된 부품입니다.'); seen.add(part.id);
        let attachment;
        if (choice.attachment === 'shared') { if (!part.sharedBones) throw new Error('연결할 관절·소켓을 고르세요.'); attachment = { kind: 'shared' }; }
        else if (typeof choice.attachment === 'string' && choice.attachment.startsWith('bone:') && plan.bones.includes(choice.attachment.slice(5))) attachment = { kind: 'bone', bone: choice.attachment.slice(5) };
        else if (typeof choice.attachment === 'string' && choice.attachment.startsWith('socket:')) {
          const socket = plan.sockets.find(s => s.id === choice.attachment.slice(7)); if (!socket) throw new Error('원본에 없는 소켓입니다.');
          attachment = { kind: 'socket', bone: socket.bone, translation: socket.translation, rotation: socket.rotation, scale: socket.scale };
        } else throw new Error('잘못된 부품 연결 방식입니다.');
        return { id: part.id, source: part.source, attachment };
      });
    }
    const request = { ...settings, operation, root: root.probe.root, archivePaths: root.probe.sources.filter(s=>/\.(pak|utoc)$/i.test(s.path)).map(s=>s.path), fingerprint: root.probe.fingerprint, asset: selection?.source, composition:selection?.composition, object: object?.id, selection, animationScope: options.animationScope ?? '', partScope: options.partScope || undefined, partSources, parts: selectedParts, faceChoice:options.faceChoice??'unknown',faceCandidateCount:selection&&root.discovery&&!root.index?.entryShards?partCandidates(root.discovery,selection.id,['face']).length:0,hairChoice: options.hairChoice ?? 'unknown', includeCompatibleMotions: options.includeCompatibleMotions !== false, includeHiddenParts: options.includeHiddenParts === true, label, gameLabel: path.basename(root.probe.root) };
    request.backend=backend.id;request.readerBinding=readerBinding(backend);
    // Supplied keys: the key values go only to a private candidates file in the job folder, never into request.json.
    let suppliedKeys=null;
    if(options.keySource==='supplied'){suppliedKeys=takeSuppliedKeys();if(!suppliedKeys?.length)throw new Error('확인할 키를 먼저 붙여넣으세요.');request.keySource='supplied';}
    // Without an explicit version, catalog listing opens containers with the detected IoStore family only.
    if(backend.engine==='unreal'&&!settings.version&&indexing){const family=root.probe.versionInfo?.family;if(family?.catalogVersion)request.catalogVersion=family.catalogVersion;}
    if(routed)Object.assign(request,{rootId,readerBatches:routed.readerBatches,unresolvedInputs:routed.unresolvedInputs});
    if(!indexing)request.sourceIndexFile=sourceCatalogFor(selection,root.index);
    // Runtime secondary-physics candidates: blueprint packages by the index's class classification.
    if(operation==='export'&&backend.engine==='unreal'){const entries=root.index?.entries??[];request.animBlueprintPackages=entries.filter(e=>e.kind==='AnimBlueprint').map(e=>e.source);
      // Usage fallback when the cooked registry has no dependencies: Character blueprints are searched only among these.
      request.blueprintPackages=entries.filter(e=>e.kind==='Blueprint').map(e=>e.source);}
    if(['export','motions'].includes(operation))Object.assign(request,{includeMotions:motionPlan.includeMotions,animationPackages:motionPlan.animationPackages,motionSearchMode:motionPlan.mode});
    if(operation==='motions')request.motionTransport=options.motionTransport;
    if(operation==='export')request.sourceContext=modelContext({rootId,engine:backend.engine,version:settings.version,entryId:selection.id,objectId:object?.id,fingerprint:root.probe.fingerprint,reader:backend});
    if(operation==='motions'){
      if(options.motionMode==='preview')throw new Error('모션 전용 추출 설정이 잘못됐습니다.');
      const source=await modelSource(options.sourceJob),c=source.context;
      if(c.rootId!==rootId||c.entryId!==selection.id||c.objectId!==object?.id||c.fingerprint!==root.probe.fingerprint||c.version!==settings.version)throw new Error('현재 모델과 다른 추출 출처입니다.');
      request.motionReference=source.reference;request.sourceContext=c;
    }
    // Optional source-assigned anim classes per mesh (wardrobe: costume table AnimClass); part of the request, hence of the cache key.
    if(operation==='export'&&options.sourceAnimClasses!==undefined){const m=options.sourceAnimClasses;if(!m||typeof m!=='object'||Array.isArray(m)||Object.keys(m).length>256||!Object.entries(m).every(([k,v])=>typeof k==='string'&&k.startsWith('/')&&typeof v==='string'&&v.startsWith('/')&&v.length<=512))throw new Error('잘못된 애님 클래스 지정입니다.');request.sourceAnimClasses=m;}
    assertRequestReader(request,backend);
    return {root, options, request, routed, backend, settings, selection, object, selectedParts, partSources, jobId, jobDir, label, suppliedKeys, autoMapping, pendingVersion, versionSource, versionTrial, configId, configSnapshot};
}
module.exports = {planImportRequest};
