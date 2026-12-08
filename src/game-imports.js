import {categoryLabels,treeCategories,treeGroups,treeVariants,configurationGroups,configurationLabels} from './core/character-tree.js';
import { createGameImportDialog } from './game-imports-view.js';
import { createFailureAnalysisPanel } from './failure-analysis-view.js';
import { candidatePage,candidateLabel,orderByMeshLinks } from './core/candidate-pages.js';
export function installGameImports(loadFiles) {
  const launch = document.createElement('button'); launch.id = 'game-import'; launch.textContent = '게임 폴더 가져오기';
  document.querySelector('header .row').prepend(launch);
  const dialog=createGameImportDialog();document.body.append(dialog);
  const $ = name => document.getElementById('import-' + name);
  const failureAnalysis=createFailureAnalysisPanel(window.desktop);$('state').after(failureAnalysis.element);
  // remoteEntries: the main process keeps the whole index; the window holds only rows it has shown or looked up.
  let remoteEntries=false,known=new Map();
  const remember=list=>{for(const e of list??[])if(e?.id)known.set(e.id,e);};
  const byEntry=id=>id?known.get(id)??entries.find(e=>e.id===id):undefined;
  let root, entries = [], characters = [], indexedModels=[], models = [], pageIndex = 0, pageCount = 1, detailRevision = 0,detailEntryId=null,pendingModel=null,candidateParts=new Map();
  let compositionBlocked=false;
  // Per-field status: the latest problem/result for keys and for the type mapping, shown under each field.
  const credentialNotes={key:'',mapping:'',keysAllOpen:false};
  let provisionalTrial=null;
  // Connection summary line: the key note and the mapping note are kept apart so a later scan never erases the other.
  const connectionNotes={key:'',mapping:''};
  function setConnection(kind,text,append=false){connectionNotes[kind]=append&&connectionNotes[kind]?connectionNotes[kind]+' '+text:text;$('credentials').textContent=[connectionNotes.key,connectionNotes.mapping].filter(Boolean).join(' ');}
  // A derived mapping (layout corrected from package data) is always labelled as such, with its unresolved field count.
  const derivedNote=state=>state?.mappingDerivedError?' · 파생 매핑 기록 오류: 이 매핑으로는 작업하지 않습니다.':state?.mappingDerived?` · 파생 매핑(원본 ${state.mappingDerived.baseName??'매핑'} + 데이터로 검증한 구조 보정 ${state.mappingDerived.structs.length}개, 이름 미확정 필드 ${state.mappingDerived.unresolved}개)`:'';
  function showCredentials(state){
    $('key-status').textContent=credentialNotes.key||(state?.hasKeyFile?(credentialNotes.keysAllOpen?'연결됨 · 암호화 컨테이너가 모두 열렸습니다.':'연결됨.'):(credentialNotes.keysAllOpen?'필요 없음 (암호화 컨테이너가 모두 열렸습니다).':'연결된 키 없음.'));
    $('mapping-status').textContent=credentialNotes.mapping||(state?.mappingFile?'연결됨: '+state.mappingFile+derivedNote(state):'연결된 매핑 없음.');
    renderAdvancedStatus();
  }
  async function refreshCredentials(){if(!root)return;try{showCredentials(await window.desktop.importCredentialState(root.id));}catch{showCredentials(null);}}
  // Derive field notes from what a scan actually reported (archive mounts, mapping need), not from what was connected.
  function noteFromScan(status){
    const d=status?.diagnostics;
    if(d){if(d.keyNotAccepted>0)credentialNotes.key=`맞지 않음: 키를 넣었지만 암호화 컨테이너 ${d.keyNotAccepted}개가 열리지 않았습니다. 게임 버전에 맞는 키인지 확인하세요.`;
      else if(d.waitingForKey>0)credentialNotes.key=`필요함: 암호화 컨테이너 ${d.waitingForKey}개가 키를 기다립니다.`;
      else if(d.discovered)credentialNotes.key='';credentialNotes.keysAllOpen=!d.keyNotAccepted&&!d.waitingForKey&&!!d.discovered;}
    const m=status?.mapping;
    if(m){if(m.state==='kept-manual')credentialNotes.mapping='';
      else if(['generated','reused'].includes(m.state))credentialNotes.mapping='자동 생성 매핑 사용: '+(m.file??'').split(/[\\/]/).pop();
      else if(m.state==='not-required')credentialNotes.mapping='필요 없음 (패키지에 속성 버전 정보가 있음).';
      else if((m.need?.need??m.need)==='required')credentialNotes.mapping='필요함: 패키지가 버전 정보 없는 형식이라 매핑 없이는 모델을 해석할 수 없습니다. 실행 파일에서 자동으로 만들지 못했으니 매핑 파일을 넣어 주세요.';}
  }
  let pagedInventory=false,queryRevision=0,queryPending=false,queryTimer,variantRevision=0;
  const operation={phase:'idle',jobId:null,cancelRequested:false};
  const isBusy=()=>operation.phase!=='idle';
  // One actionable banner under the status line: names what is missing and jumps straight to that setting.
  const ALERTS={key:{text:'암호화 키가 필요합니다.',action:'키 입력하기',section:'settings',focus:'key-text'},version:{text:'모델 해석 버전을 골라야 합니다.',action:'버전 선택하기',section:'version-settings',focus:'version-search'},format:{text:'엔진 형식을 직접 지정해야 합니다.',action:'형식 지정하기',section:'format-settings',focus:'engine'},log:{text:'작업을 마치지 못했습니다.',action:'작업 로그 보기',section:'log-panel'}};
  let alertKind=null;
  function showAlert(kind){alertKind=ALERTS[kind]?kind:null;$('alert').hidden=!alertKind;if(!alertKind)return;$('alert-text').textContent=ALERTS[kind].text;$('alert-action').textContent=ALERTS[kind].action;}
  $('alert-action').onclick=()=>{const a=ALERTS[alertKind];if(!a)return;$('advanced').open=true;const section=$(a.section);section.open=true;section.scrollIntoView({block:'start'});const target=a.focus&&$(a.focus);if(target&&!target.disabled)target.focus({preventScroll:true});};
  let flowFocus=null;
  function beginFlow(phase){if(isBusy())return false;if(!['selection','initialize'].includes(phase))showAlert(null);flowFocus=dialog.contains(document.activeElement)?document.activeElement:null;failureAnalysis.hide();operation.phase=phase;operation.cancelRequested=false;update();return true;}
  function endFlow(){operation.phase='idle';operation.jobId=null;update();const target=flowFocus;flowFocus=null;if(target?.isConnected&&!target.disabled&&dialog.open&&(document.activeElement===document.body||!dialog.contains(document.activeElement)))target.focus({preventScroll:true});}
  const chosenCandidates=()=>['face-candidate','head-candidate','hair-candidate'].map(n=>$(n).value).filter(Boolean);
  const engine = () => $('engine').value || (['unity','unreal'].includes(root?.engine) ? root.engine : '');
  const options = () => ({ engine: engine(), engineMode: $('engine').value ? 'manual' : 'auto', version: engine()==='unreal' ? $('version').value : '', entryId: $('entry').value, objectId: $('object').value, motionMode:'preview', faceChoice:$('face-choice').value,hairChoice: $('hair-choice').value, candidateEntryIds: chosenCandidates(), includeHiddenParts: $('hidden').checked, parts: [...$('parts-list').querySelectorAll('[data-part-id]')].filter(row => row.querySelector('input').checked).map(row => ({ id: row.dataset.partId, attachment: row.querySelector('select').value })) });
  const clearParts = () => $('parts-list').replaceChildren();
  function message(text, error = false) { $('state').textContent = text; $('state').classList.toggle('error', error); }
  function archiveDiagnostics(report,failed=false){
    $('archive-diagnostics').hidden=!report;$('archive-list').replaceChildren();$('archive-summary').textContent='';if(!report)return;
    setRowStatus('archive-status',`열림 ${report.mounted}/${report.discovered}`,report.waitingForKey||report.keyNotAccepted||report.mountFailed||report.headerFailed);
    $('archive-diagnostics').open=failed;
    $('archive-summary').textContent=`발견 ${report.discovered}개 · 등록 ${report.registered}개 · 마운트 성공 ${report.mounted}개 · 키 미제출 ${report.waitingForKey}개 · 키 제출 후 미해석 ${report.keyNotAccepted}개 · 헤더 등록 실패 ${report.headerFailed}개 · 등록되지 않음 ${report.notRegistered}개 · 마운트 실패 ${report.mountFailed}개 · 디렉터리 없음 ${report.noDirectoryIndex}개 · 열린 파일 ${report.visibleFiles}개`;
    const states={'mounted':'열림','key-required':'암호화 확인 · 해당 GUID 키 미제출','key-not-accepted':'키 제출했으나 미해석','header-failed':'헤더 등록 실패 · 암호화 여부 미확인','not-registered':'등록되지 않음 · 제외 또는 미지원 형식','mount-failed':'마운트 실패','no-directory-index':'디렉터리 색인 없음'};
    for(const a of report.archives){const row=document.createElement('p');row.className='archive-diagnostic-row';row.dataset.archiveState=a.state;row.textContent=`${a.source}\n${states[a.state]??a.state} · 암호화: ${a.indexEncrypted===null?'미확인':a.indexEncrypted?'예':'아니오'}${a.keyGuid?' · 키 ID(GUID): '+a.keyGuid:''}${a.errorType?' · 예외 종류: '+a.errorType:''} · 파일 ${a.files}개`;$('archive-list').append(row);}
  }
  // Collapsed advanced rows show their current state, so nothing needs opening just to check it.
  const shortNote=text=>(text||'').split(/[:.(·]/)[0].trim();
  function setRowStatus(id,text,warn=false){const el=$(id);el.textContent=text;el.title=text;el.classList.toggle('warn',!!warn);}
  function renderAdvancedStatus(){
    const key=shortNote($('key-status').textContent),map=shortNote($('mapping-status').textContent);
    const keyLabel=!key?'':/^(키|연결된 키)/.test(key)?key:'키 '+key,mapLabel=!map?'':/매핑/.test(map)?map:'매핑 '+map;
    setRowStatus('settings-summary',[keyLabel,mapLabel].filter(Boolean).join(' · '),/필요함|맞지 않음|실패/.test(key+' '+map));
    const name=engine()==='unreal'?'Unreal':engine()==='unity'?'Unity':'';
    setRowStatus('format-summary',$('engine').value?'직접 지정 · '+name:name?'자동 · '+name:root?'판별 필요':'',!!root&&!name);
    const chosen=$('version').selectedOptions[0];
    setRowStatus('version-summary',$('version').value?chosen.textContent.split(' · ')[0]:provisionalTrial?'임시 · '+provisionalTrial.version.replace('GAME_','').replaceAll('_',' '):'자동',alertKind==='version');
  }
  function update() {
    const busy = isBusy();
    dialog.querySelector('.import-picker').hidden = !root;
    dialog.querySelector('.import-footer').hidden = !root;
    for (const n of ['folder', 'path', 'scan', 'engine', 'version', 'key', 'mapping', 'hidden', 'kind', 'registered', 'registered-button', 'forget', 'key-text', 'key-paste', 'view', 'character', 'configuration-group', 'variant', 'character-search', 'audience','face-choice','face-candidate','head-candidate','hair-choice', 'hair-candidate','auto-key','uncertain']) $(n).disabled = busy;
    const unreal = engine() === 'unreal';
    for(const n of ['find-keys','auto-key-label','key-search-help'])$(n).hidden=!unreal;
    $('find-keys').disabled=busy||!root||!unreal;
    $('cache-clear').disabled=busy||!window.desktop?.importCacheClear;$('cache-info').disabled=busy||!window.desktop?.importCacheInfo;
    $('format-settings').hidden = !root;
    $('current-game').hidden=!root;$('current-game').textContent=root?.root??'';$('current-game').title=root?.root??'';$('folder').textContent=root?'다른 게임 폴더 선택':'게임 폴더 선택';
    $('format-status').textContent = !root ? '게임 폴더를 선택하면 엔진 형식을 자동으로 감지합니다.' : $('engine').value ? `형식 직접 지정: ${unreal?'Unreal':'Unity'} · 자동 감지로 되돌릴 수 있습니다.` : engine() ? `자동 감지: ${unreal?'Unreal':'Unity'}` : root.engine==='mixed' ? '여러 엔진 형식이 발견됐습니다. 사용할 형식을 직접 지정하세요.' : '형식을 자동으로 판별하지 못했습니다. 지원하는 형식을 알고 있다면 직접 지정하세요.';
    const info=root?.versionInfo;
    $('version-help').textContent = info?.evidence?.length ? `원본 버전 근거: ${info.evidence.map(e=>`${e.version.replace('GAME_','')} · ${e.source}`).join(' / ')}. ${info.reason}` : info?.reason??'원본에서 명시적인 엔진 버전 정보를 확인합니다. PAK 번호를 엔진 버전으로 추측하지 않습니다.';
    const family=info?.family;
    const trialVersion=root?.settings?.versionSource==='trial-read'?root.settings.version:null;
    if(provisionalTrial&&!$('version').value){const ue=v=>v.replace(/^GAME_UE(\d)_(\d+)$/,'$1.$2'),profile=provisionalTrial.base&&provisionalTrial.base!==provisionalTrial.version;
      $('version-help').textContent=profile?`자동 임시 선택: 게임 프로필 ${provisionalTrial.version.replace('GAME_','')} (UE${ue(provisionalTrial.base)} 기반). 설치 프로젝트 폴더 이름과 일치하고 패키지 요약도 읽혀서 이 프로필로 목록을 조사했습니다.`:`자동 임시 선택: 엔진 ${ue(provisionalTrial.version)}. 패키지 요약을 읽을 수 있는 버전이 하나뿐이라 이 버전으로 목록을 조사했습니다.`;
      $('version-help').textContent+=' 형상 검증은 타입 매핑을 연결한 뒤 다시 하며, 지금은 저장하지 않습니다. 다른 프로필은 위 검색 칸에서 찾아 고를 수 있습니다.';}
    else if(trialVersion)$('version-help').textContent='시험 판독으로 확인한 엔진 버전: '+trialVersion.replace('GAME_UE','').replace('_','.')+' (메시 형상 일치). 고급 설정에서 바꿀 수 있습니다.';
    else if(!info?.version&&family?.family)$('version-help').textContent+=family.family==='conflict'?' IoStore 컨테이너 형식이 UE4·UE5 계열로 섞여 있어 목록 조사 기본값을 정하지 않았습니다. 버전·게임 프로필을 선택하세요.':` IoStore 컨테이너 형식상 ${family.family} 계열입니다(정확한 버전 아님). 목록 조사만 ${family.family} 기본 형식으로 열며, 모델 해석에는 버전·게임 프로필 선택이 필요합니다.`;
    for (const n of ['version-settings', 'settings']) $(n).hidden = !unreal;
    $('object-label').hidden=!unreal||models.length<2;
    $('cancel').hidden=!busy||operation.phase.startsWith('cache-');
    $('parts-panel').hidden = !unreal||(!candidateParts.size&&!$('parts-list').children.length); $('hidden-label').hidden = unreal;
    $('kind').options[0].textContent = unreal ? '캐릭터 / 스켈레탈 메시' : '캐릭터 / Animator';
    $('kind').options[1].textContent = unreal ? '일반 / StaticMesh' : '일반·구형 모델';
    $('kind').options[2].textContent = $('view').value==='raw'?'전체 색인 원본':'전체 모델 종류';
    const curated = $('view').value === 'characters'; $('curated').hidden = !curated;
    $('uncertain-label').hidden=!pagedInventory;
    $('audience').closest('label').hidden=false;
    for (const n of ['kind', 'search', 'entry']) $(n).closest('label').hidden = curated;
    $('character-search-label').hidden=!curated;
    $('prev').parentElement.hidden = curated;
    for (const control of $('parts-list').querySelectorAll('input,select')) control.disabled = busy||(control.type==='checkbox'&&control.closest('[data-required]')?.dataset.required==='true');
    $('load').textContent=compositionBlocked?'불러오기 불가 · 연결 해석 미완료':'선택한 외형 불러오기';
    // The footer says why loading is unavailable instead of leaving a silent disabled button.
    const chosen=$('entry').value,chosenEntry=byEntry(chosen);
    if(!curated)$('tree-path').textContent=chosen?$('entry').selectedOptions[0]?.textContent??'':'';
    $('load-reason').textContent=busy?'':queryPending?'선택한 외형을 확인하는 중…':compositionBlocked?'필수 부품의 원본 연결을 확인하지 못했습니다.':!chosen?(curated?'캐릭터와 외형을 선택하세요.':'목록에서 모델을 선택하세요.'):chosenEntry?.extractable===false?(chosenEntry.unavailableReason||'계층 연결이 확인되지 않은 원본이라 불러올 수 없습니다.'):'';
    $('load').disabled=compositionBlocked||busy||queryPending||!$('entry').value||byEntry($('entry').value)?.extractable===false;
    $('index').disabled = busy || !root || !engine();
    $('cancel').disabled = !busy; $('entry').disabled = busy; $('object').disabled = busy; $('close').disabled=busy; $('search').disabled = busy;
    $('prev').disabled = busy || pageIndex === 0; $('next').disabled = busy || pageIndex + 1 >= pageCount;
    renderAdvancedStatus();
  }
  function clearIndex() { pagedInventory=false;remoteEntries=false;known=new Map();queryRevision++;variantRevision++;queryPending=false;$('uncertain').checked=false;clearTimeout(queryTimer);for(const o of $('view').options)o.disabled=false;entries=[];characters=[];indexedModels=[];models=[];for(const n of ['entry','object','character','configuration-group','variant'])$(n).replaceChildren();$('configuration-group-label').hidden=true;resetDetails();clearParts();archiveDiagnostics(null);update(); }
  function resetDetails(){
    compositionBlocked=false;$('composition-status').hidden=true;$('composition-status').replaceChildren();
    detailRevision++;detailEntryId=null;candidateParts.clear();$('hair-choice').value=$('face-choice').value='unknown';
    for(const n of ['hair-candidate','face-candidate','head-candidate'])$(n).replaceChildren(new Option('선택 안 함 · 미확인',''));
    $('hair-status').textContent=$('face-status').textContent='모델을 선택하세요.';
  }
  async function details() {
    resetDetails();const revision=detailRevision;$('hair-status').textContent='머리카락 참조를 확인하는 중입니다…';$('face-status').textContent='얼굴 구성을 확인하는 중입니다…';
    if(!root || !$('entry').value) { $('face-status').textContent=$('hair-status').textContent='모델을 선택하세요.'; return; }
    try { const d=await window.desktop.importDetails(root.id,$('entry').value); if(revision!==detailRevision)return; $('hair-status').textContent=d.hairAudit.message;$('face-status').textContent=d.faceAudit.message;
      detailEntryId=$('entry').value;
      for(const [target,items] of [['hair-candidate',d.hairCandidates],['face-candidate',d.faceCandidates],['head-candidate',d.headCandidates]])for(const h of items){candidateParts.set(h.id,h);$(target).add(new Option(`${h.name} · ${h.reasons.join(' / ')}`,h.id));}
    } catch(error) { if(revision===detailRevision)$('face-status').textContent=$('hair-status').textContent=error.message; } update();
  }
  const visibleVariants=c=>treeVariants(c,{includeUncertain:!pagedInventory||$('uncertain').checked});
  function categories(){
    const previous=$('audience').value,curated=$('view').value==='characters';
    const rows=curated?treeCategories(characters,{includeUncertain:!pagedInventory||$('uncertain').checked}):Object.entries(categoryLabels).filter(([id])=>id!=='all').map(([id,label])=>({id,label}));
    $('audience').replaceChildren(new Option('전체 · 미분류 포함','all'),...rows.map(r=>new Option(r.label+(r.count?' · '+r.count+'개 묶음':''),r.id)));
    $('audience').value=[...$('audience').options].some(o=>o.value===previous)?previous:'all';
  }
  function treePath(){const c=characters.find(c=>c.id===$('character').value),v=c?.variants.find(v=>v.entryId===$('variant').value),group=configurationGroups(c,filteredVariants()).find(g=>g.id===$('configuration-group').value);$('tree-path').textContent=[categoryLabels[$('audience').value],c?.label,group?.label,v?.name].filter(Boolean).join(' › ');$('tree-path').title=v?`${v.source??''}\n${v.entryId}`:'';}
  function filteredVariants(){
    const c=characters.find(c=>c.id===$('character').value);
    const query=$('character-search').value.trim().toLowerCase();return visibleVariants(c).filter(v=>!query||c.label.toLowerCase().includes(query)||v.name.toLowerCase().includes(query)||String(v.label??'').toLowerCase().includes(query));
  }
  // keep: a search-driven rebuild keeps the group and model still listed; explicit navigation resets as before.
  function variants({keep=false}={}) {
    const c=characters.find(c=>c.id===$('character').value),rows=filteredVariants(),groups=configurationGroups(c,rows);
    $('configuration-group-label').hidden=!groups.length;
    $('variant-label').textContent=groups.length?'원본 이름 / 구성':'외형 / 구성';
    const previousGroup=$('configuration-group').value;
    $('configuration-group').replaceChildren(new Option('외형 코드 묶음을 선택하세요',''),new Option('전체 구성','all'),...groups.map(g=>new Option(`${g.label} · 구성 ${g.variants.length}개`,g.id)));
    // Narrowing the search keeps the chosen group while it still matches.
    if(keep&&previousGroup&&[...$('configuration-group').options].some(o=>o.value===previousGroup))$('configuration-group').value=previousGroup;
    else if(groups.length===1)$('configuration-group').value=groups[0].id;
    configurationVariants({keep});
  }
  function configurationVariants({keep=false}={}){
    const c=characters.find(c=>c.id===$('character').value),rows=filteredVariants(),groups=configurationGroups(c,rows),key=$('configuration-group').value;
    const selected=!groups.length||key==='all'?rows:groups.find(g=>g.id===key)?.variants??[];
    const labels=pagedInventory?configurationLabels(selected):selected.map(v=>({...v,configurationLabel:v.label}));
    const previousVariant=$('variant').value;
    $('variant').replaceChildren(new Option('모델·구성을 선택하세요',''),...labels.map(v=>new Option(v.configurationLabel,v.entryId)));
    if(keep&&previousVariant&&labels.some(v=>v.entryId===previousVariant))$('variant').value=previousVariant;
    // A still-listed choice keeps its loaded entry, parts and details; anything else resets as before.
    if(!previousVariant||$('variant').value!==previousVariant)selectVariant();else treePath();
  }
  async function selectVariant() {
    treePath();const selected=$('variant').value,revision=++variantRevision;
    if(pagedInventory){queryRevision++;queryPending=false;}
    const configured=characters.flatMap(c=>c.variants).find(v=>v.entryId===selected&&v.composition);
    let e=byEntry(selected)??(configured?{...configured,id:configured.entryId,kind:'Appearance'}:undefined);
    if(!e&&remoteEntries&&selected){e=await lookupEntry(selected);if(revision!==variantRevision)return;}
    if(pagedInventory&&selected){$('entry').replaceChildren();models=[];$('object').replaceChildren();clearParts();resetDetails();queryPending=true;update();try{e=await window.desktop.importAppearance(root.id,selected);if(revision!==variantRevision)return;entries=[e];}catch(error){if(revision===variantRevision)message(error.message,true);return;}finally{if(revision===variantRevision){queryPending=false;update();}}}
    if(revision!==variantRevision)return;
    $('entry').replaceChildren(...(e?[new Option(e.name,e.id)]:[])); models=[]; $('object').replaceChildren(); clearParts(); resetDetails(); update();
  }
  function characterFilter() {
    categories();
    const query=$('character-search').value.trim().toLowerCase();
    const groups=treeGroups(characters,{category:$('audience').value,query,includeUncertain:!pagedInventory||$('uncertain').checked});
    const previousCharacter=$('character').value;
    const matched=c=>!query||c.label.toLowerCase().includes(query)?visibleVariants(c).length:visibleVariants(c).filter(v=>v.name.toLowerCase().includes(query)||String(v.label??'').toLowerCase().includes(query)).length;
    $('character').replaceChildren(new Option('캐릭터 / 체형·직업 선택',''),...groups.map(c=>new Option(`${c.label} · 외형 후보 ${query&&matched(c)!==visibleVariants(c).length?`검색 일치 ${matched(c)} / `:''}${visibleVariants(c).length}개`,c.id)));
    // Typing a skin/prefab name keeps the chosen character (or picks the only match) so its lower list stays visible.
    if(previousCharacter&&groups.some(c=>c.id===previousCharacter))$('character').value=previousCharacter;
    else if(query&&groups.length===1)$('character').value=groups[0].id;
    variants({keep:true});
    $('candidate-state').textContent=$('character').options.length>1?`현재 분류의 캐릭터 후보 ${$('character').options.length-1}개`:query?'현재 분류와 검색어를 동시에 만족하는 후보가 없습니다. 검색어를 지우거나 다른 분류를 선택하세요.':'현재 분류의 캐릭터 후보가 없습니다. 원본 종류가 미분류이면 목록 조사 결과를 확인하세요.';
  }
  function filter(reset = true) {
    if(pagedInventory){queryPage(reset);return;}
    if(remoteEntries&&$('view').value!=='models'){rawPage(reset);return;}
    const previous = $('entry').value, query = $('search').value.trim().toLowerCase();
    const input=$('view').value==='models'?indexedModels:entries,audience=$('audience').value,byId=new Map(indexedModels.map(m=>[m.id,m]));
    const candidates=input.filter(e=>audience==='all'||(e.audience??byId.get(e.id)?.audience??'unknown')===audience);
    const filtered = $('kind').value === 'all' ? candidates : candidates.filter(e => engine() === 'unity' ? $('kind').value==='animated'?(e.type==='Animator'||e.hasAnimation||e.hasSkin):e.type!=='Animator'&&!e.hasAnimation : (e.modelKinds??[e.kind]).includes($('kind').value==='animated'?'SkeletalMesh':'StaticMesh'));
    const result = candidatePage(filtered, query, reset ? 0 : pageIndex); pageIndex = result.page; pageCount = result.pages;
    const rows = result.entries;remember(rows);
    $('page').textContent = `검색 ${result.total}개 · ${rows.length ? result.offset + 1 : 0}–${result.offset + rows.length}`;
    $('entry').replaceChildren(new Option('모델을 선택하세요',''),...orderByMeshLinks(rows).map(e => new Option(candidateLabel(e), e.id)));
    if (rows.some(e => e.id === previous)) $('entry').value = previous;
    models = []; $('object').replaceChildren(); clearParts(); resetDetails(); update();
  }
  async function lookupEntry(id){let e=byEntry(id);if(!e&&remoteEntries&&id&&root){try{e=await window.desktop.importEntry(root.id,id);}catch{e=null;}if(e)remember([e]);}return e??undefined;}
  // Whole-index search held by the main process (same filters and 200-row pages as the local list).
  async function rawPage(reset=true){
    variantRevision++;const revision=++queryRevision,previous=$('entry').value;queryPending=true;if(reset)pageIndex=0;update();$('page').textContent='원본 목록에서 검색하는 중…';
    try{
      const result=await window.desktop.importQuery(root.id,{view:'raw',query:$('search').value,page:pageIndex,audience:$('audience').value,kind:$('kind').value});
      if(revision!==queryRevision)return;
      pageIndex=result.page;pageCount=result.pages;entries=result.entries;remember(entries);
      $('entry').replaceChildren(new Option('모델을 선택하세요',''),...orderByMeshLinks(entries).map(e=>new Option(candidateLabel(e),e.id)));
      if(entries.some(e=>e.id===previous))$('entry').value=previous;
      $('page').textContent=`검색 ${result.total}개 · ${entries.length?result.offset+1:0}–${result.offset+entries.length}`;
      models=[];$('object').replaceChildren();clearParts();resetDetails();
    }catch(error){if(revision===queryRevision)message(error.message,true);}
    finally{if(revision===queryRevision){queryPending=false;update();}}
  }
  async function queryPage(reset=true){
    variantRevision++;const revision=++queryRevision,previous=$('entry').value;queryPending=true;if(reset)pageIndex=0;update();$('page').textContent='원본 목록에서 검색하는 중…';
    try{
      const result=await window.desktop.importQuery(root.id,{query:$('search').value,page:pageIndex,audience:$('audience').value,kind:$('kind').value});
      if(revision!==queryRevision)return;
      pageIndex=result.page;pageCount=result.pages;entries=result.entries;indexedModels=result.entries;
      $('entry').replaceChildren(new Option('모델을 선택하세요',''),...orderByMeshLinks(entries).map(e=>new Option(candidateLabel(e),e.id)));
      if(entries.some(e=>e.id===previous))$('entry').value=previous;
      $('page').textContent=`검색 ${result.total}개 · ${entries.length?result.offset+1:0}–${result.offset+entries.length}`;
      models=[];$('object').replaceChildren();clearParts();resetDetails();
    }catch(error){if(revision===queryRevision)message(error.message,true);}
    finally{if(revision===queryRevision){queryPending=false;update();}}
  }
  function showParts(result){
      clearParts();
      const explicitSources=new Set(chosenCandidates().map(id=>candidateParts.get(id)?.source));
      for (const part of result.entries) {
        const row = document.createElement('div'); row.className = 'import-part-row'; row.dataset.partId = part.id;row.dataset.source=part.source;
        const label = document.createElement('label'), check = document.createElement('input'); check.type = 'checkbox';row.dataset.required=part.required?'true':''; label.append(check, document.createTextNode(`${part.name} · 공유 관절 ${part.sharedBones}개`));
        const select = document.createElement('select'); select.setAttribute('aria-label', part.name + ' 연결 방식');
        select.add(new Option('연결 방식 선택', ''));
        if (part.sharedBones) select.add(new Option('같은 모션 연결 · 부품 원본 스킨 유지', 'shared'));
        for (const socket of result.sockets) select.add(new Option(`원본 소켓 · ${socket.name} (${socket.bone})`, 'socket:' + socket.id));
        for (const bone of result.bones) select.add(new Option('관절에 연결 · ' + bone, 'bone:' + bone));
        if (part.sharedBones) select.value = 'shared';if(part.attachment?.kind==='bone')select.value='bone:'+part.attachment.bone;if(part.required)check.checked=true;
        if(explicitSources.has(part.source)&&part.sameSkeleton&&part.sharedBones)check.checked=true;
        check.onchange=update;select.onchange=update;
        row.append(label, select); $('parts-list').append(row);
      }
    $('parts-panel').hidden=false;$('parts-panel').open=true;
  }
  async function finish(status) {
    const action = status.operation; operation.jobId = null;
    archiveDiagnostics(status.diagnostics,status.state==='failed');
    if(action==='index'){noteFromScan(status);refreshCredentials();}
    if (status.state === 'failed') {
      const phaseLabel={setup:'추출기 준비','key-scan':'키 탐색',read:'원본 판독','composition-inspect':'원본 구성 조사','motion-read':'모션 판독',convert:'변환·조립',audit:'구성 검사',package:'패키지 작성'}[status.problem?.phase];
      if(status.diagnosticBundle)failureAnalysis.show(status.id);
      message(`${action==='index'?'리소스 목록 조사':action==='find-keys'?'키 탐색·검증':'모델 처리'} 단계 실패${phaseLabel?` (${phaseLabel})`:''}: ${status.problem?.message??'로그에서 원본 형식·의존성 문제를 확인하세요.'}`, true); return;
    }
    if (status.state === 'cancelled') { message('작업을 취소했습니다. 기존 추출 결과는 유지됩니다.'); return; }
    if(action==='find-keys'){
      const d=status.result.keyDiscovery;
      $('key-evidence').hidden=false;$('key-evidence-text').textContent=JSON.stringify(d,null,2);
      const supplied=d.scan?.source==='user-supplied';
      credentialNotes.key=status.result.keyConnected?`${supplied?'넣은 키':'설치 파일에서 찾은 키'}를 검증해 연결함: 암호화 컨테이너 ${d.openedArchives}개 열림${d.remainingEncryptedArchives?` · 아직 ${d.remainingEncryptedArchives}개 남음`:''}.`
        :supplied&&!d.remainingEncryptedArchives?'연결됨 · 이미 모든 암호화 컨테이너가 열려 있어 새 키가 필요 없습니다.'
        :supplied?`맞지 않음: 넣은 키 ${d.scan.candidates}개로 열리는 암호화 디렉터리가 없습니다. 게임 버전에 맞는 키인지 확인하세요.`
        :'필요함: 설치 파일에서 키를 찾지 못했습니다. 실행 파일이 보호돼 있으면 정적 탐색으로는 찾을 수 없습니다. 키를 넣어 주세요.';
      refreshCredentials();
      if(supplied&&!status.result.keyConnected&&!d.remainingEncryptedArchives)message('이미 모든 암호화 컨테이너가 열려 있습니다. 연결된 키를 그대로 사용합니다.');
      else if(supplied&&!status.result.keyConnected)message(`붙여넣은 키 ${d.scan.candidates}개로 열리는 암호화 디렉터리가 없습니다. 게임 버전에 맞는 키인지 확인하세요. 남은 암호화 컨테이너 ${d.remainingEncryptedArchives}개.`,true);
      else if(status.result.keyConnected){clearIndex();archiveDiagnostics(status.diagnostics);setConnection('key',supplied?'붙여넣은 키를 실제 검증해 연결했습니다.':'설치 파일에서 찾아 실제 검증한 키가 자동 연결됐습니다.');message(`검증된 후보 ${d.verifiedCandidates}개로 컨테이너 ${d.openedArchives}개를 열었습니다. 연결된 키로 리소스 목록을 다시 조사합니다.`);}
      else message(`키 탐색 결과: ${d.status==='not-applicable'?'현재 정적 검증 대상이 없습니다.':'검증된 키를 찾지 못했습니다.'} 파일 ${d.scan.filesScanned}개 · 후보 ${d.scan.candidates}개 · 검사 ${d.candidatesTested}개. ${d.limitations}${d.scan.complete?'':' 일부 파일을 읽지 못해 탐색 범위가 불완전합니다.'}`);
    } else if (action === 'index') {
      const scopeNote=(status.result.indexComplete===false?' · 설치 전체 범위는 미확인':'')+(status.result.indexOnlyReaders?.length?' · 일부 형식은 현재 목록·계층 조사만 지원':'')+(status.mapping?.message?' · '+status.mapping.message:'')+(status.result.coverageAlerts??[]).filter(a=>a.level==='warning').map(a=>' · '+a.message).join('');
      if(status.mapping?.file&&['generated','reused'].includes(status.mapping.state))setConnection('mapping','타입 매핑 자동 연결됨: '+status.mapping.file.split(/[\\/]/).pop());
      else if(status.mapping?.state==='not-required')setConnection('mapping','타입 매핑 필요 없음(패키지 속성 버전 정보 확인).');
      if(status.result.pagedInventory){
        pagedInventory=true;entries=[];characters=status.result.characters??[];indexedModels=[];$('audience').value='all';$('kind').value='all';$('uncertain').checked=false;$('view').value=characters.length?'characters':'models';
        for(const option of $('view').options)option.disabled=false;
        const summary=status.result.appearanceSummary;
        $('catalog-detail').textContent=`원본 후보 ${status.result.totalEntries}개 · 캐릭터 이름 묶음 ${summary?.characterGroups??0}개 · 외형 후보 ${summary?.appearanceCandidates??0}개 · 미확인 후보 ${summary?.uncertainCandidates??0}개${status.result.unreadArchives?' · 읽지 못한 원본 '+status.result.unreadArchives+'개':''}${status.result.unresolvedInputCount?' · 파일 역할·형식 미확인 '+status.result.unresolvedInputCount+'개':''}`;
        if(characters.length){characterFilter();$('candidate-state').textContent=`캐릭터 묶음은 이름으로 추정했고, 원본 외형은 하나씩 따로 보존합니다.${summary?.uncertainCandidates?` 미확인 후보 ${summary.uncertainCandidates}개는 "미확인 외형 후보도 보기"를 켜면 보입니다.`:''}`;update();}else await queryPage();
        message(`외형 목록 준비 완료 · 후보 ${summary?.appearanceCandidates??0}개${status.result.unreadArchives?' · 일부 원본 읽기 실패, 작업 로그를 확인하세요.':''}${scopeNote}`);return;
      }
      pagedInventory=false;for(const option of $('view').options)option.disabled=false;
      remoteEntries=!!status.result.remoteEntries;known=new Map();entries = status.result.entries??[]; characters=status.result.characters??[];indexedModels=status.result.models??[];remember(entries);remember(indexedModels);$('audience').value='all';$('kind').value='all';$('view').value=characters.length?'characters':indexedModels.length?'models':'raw';characterFilter();if($('view').value!=='characters')filter();$('candidate-state').textContent=`발견된 모델 ${indexedModels.length}개${status.result.unclassifiedPackages?` · 종류를 아직 모르는 원본 ${status.result.unclassifiedPackages}개는 "원본 전체" 보기에 남아 있습니다`:''}.`;$('catalog-detail').textContent=`원본 ${status.result.total}개 색인 · 모델 ${indexedModels.length}개 · 캐릭터 묶음 ${characters.length}개 · 공용 헤어 ${status.result.sharedHairCount??0}개${status.result.unclassifiedPackages?' · 모델 종류 미확인 '+status.result.unclassifiedPackages+'개':''}${status.cached?' · 캐시 사용':''}${status.result.unreadArchives?` · 읽지 못한 아카이브 ${status.result.unreadArchives}개`:''}${status.result.catalogOnly?' · 원본 해석 버전 미확인. 고급 설정의 버전·프로필을 확인하세요.':''}`;message(`목록 준비 완료 · 발견된 모델 ${indexedModels.length}개${scopeNote}`);
    } else if (action === 'inspect') {
      if(status.result.compositionParts?.length){
        clearParts();const parts=status.result.compositionParts;compositionBlocked=parts.some(p=>!p.attachment);
        const title=document.createElement('p');title.textContent=compositionBlocked?'연결 해석 미완료 · 필수 부품의 원본 연결을 확인하지 못해 불러올 수 없습니다.':'부품의 원본 연결을 확인했습니다.';title.classList.toggle('error',compositionBlocked);
        $('composition-status').replaceChildren(title,...parts.map(p=>{const line=document.createElement('p');line.className='muted';line.textContent=p.name+' · '+(p.attachment?'원본 연결 확인':'연결 해석 미완료');return line;}));$('composition-status').hidden=false;
      }
      models = status.result.entries; $('object').replaceChildren(...models.map(m => new Option(`${m.name} · ${m.type}`, m.id)));
      message(compositionBlocked?'연결 해석 미완료: 필수 부품의 원본 연결을 확인하지 못했습니다.':models.length ? `${models.length}개 모델 참조를 확인했습니다.` : '이 패키지에는 지원하는 모델이 없습니다. 다른 패키지를 선택하세요.');
    } else if (action === 'parts') {
      showParts(status.result);
      message(`별도 부품 후보 ${status.result.entries.length}개 · 사용할 부품과 연결 방식을 선택하세요.`);
    } else {
      message('추출 완료 · 모델을 여는 중입니다.');
      const loaded=await loadFiles(await window.desktop.importOpen(status.id));
      if(loaded?.assemblyStatus==='failed')message('전체 외형 조립 실패: 일부 형상만 표시했습니다. 원본 부품 선택 관계를 해석하지 못해 완성 모델로 저장할 수 없습니다.',true);
      else {message('모델을 열었습니다. 모션은 왼쪽 창에서 추가할 수 있습니다.');dialog.close();}
    }
  }
  const STALE_INDEX=/^(목록을 만든 뒤 추출기 설정이 바뀌었습니다|원본 목록을 다시 만들어야 합니다)/;let staleIndex=null;
  async function runStage(action,extra={}) {
    operation.phase=action;update();message({'find-keys':extra.keySource==='supplied'?'붙여넣은 키로 암호화 디렉터리를 검증하는 중…':'설치 파일에서 키를 자동 탐색·검증하는 중…',inspect:'선택한 모델을 확인하는 중…',parts:'선택한 부품의 연결을 확인하는 중…',export:'모델과 선택 부품을 빠르게 준비하는 중…',index:'게임 목록을 조사하는 중…'}[action]);
    try{
      let status=await window.desktop.importStart(root.id,action,{...options(),...extra});
      while(['running','cancelling'].includes(status.state)){
        operation.jobId=status.id;update();
        if(operation.cancelRequested&&status.state==='running')await window.desktop.importCancel(operation.jobId);
        await new Promise(resolve=>setTimeout(resolve,400));status=await window.desktop.importStatus(operation.jobId);$('log').textContent=status.log??'';
      }
      operation.jobId=null;await finish(status);return status;
    }catch(error){if(operation.jobId)try{await window.desktop.importCancel(operation.jobId);}catch{}operation.jobId=null;const text=error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/,'');
      // The list no longer matches the reader settings: the caller rebuilds it automatically instead of asking the user.
      if(action!=='index'&&STALE_INDEX.test(text)){staleIndex=text;return null;}
      message(text,true);return null;}
  }
  // A version found by trial reading is shown in the selector; the main process saves it after the scan succeeds.
  function applyVersionTrial(status){
    const trial=status?.versionTrial;
    // Provisional: chosen from package summaries only (no mapping yet). Shown, used for this scan, not saved or put in the selector.
    provisionalTrial=status?.state==='ready'&&trial?.state==='provisional'&&trial.version?trial:null;
    if(provisionalTrial){update();return;}
    if(status?.state!=='ready'||trial?.state!=='decided'||!trial.version)return;
    if(![...$('version').options].some(o=>o.value===trial.version))$('version').append(new Option(trial.version.replace('GAME_','').replaceAll('_',' '),trial.version));
    $('version').value=trial.version;if(root)root.settings={...root.settings,version:trial.version,versionSource:'trial-read'};update();
  }
  function revealSettings(text,kind='version'){$('advanced').open=true;if(engine()==='unreal'&&!$('version').value)$('version-settings').open=true;message(text,true);showAlert(kind);}
  async function automaticIndex(){
    let status=await runStage('index');
    const locked=status?.state==='failed'&&['ARCHIVE_KEY_REQUIRED','ARCHIVE_KEY_NOT_ACCEPTED'].includes(status.problem?.code)||status?.diagnostics?.waitingForKey||status?.diagnostics?.keyNotAccepted;
    if(!operation.cancelRequested&&locked&&$('auto-key').checked){
      const found=await runStage('find-keys');
      if(found?.state==='ready'&&found.result.keyConnected&&!operation.cancelRequested)status=await runStage('index');
      else if(!operation.cancelRequested){revealSettings('설치 파일에서 아카이브를 여는 키를 찾지 못했습니다. 실행 파일이 보호돼 있으면 정적 탐색으로는 찾을 수 없습니다. 준비된 목록은 유지하며, 고급 설정에서 키를 붙여넣거나 키 파일을 연결할 수 있습니다.','key');$('settings').open=true;}
    }
    if((!status||status.state==='failed')&&!operation.cancelRequested){$('advanced').open=true;if(!alertKind)showAlert('log');}
    if(!status&&engine()==='unreal'&&!operation.cancelRequested){$('version-settings').open=true;showAlert('version');}
    applyVersionTrial(status);
    if(status?.result?.catalogOnly&&!operation.cancelRequested)revealSettings((status.versionTrial?.reason==='memory-limit'?'엔진 버전을 판정하던 중 일부 후보가 메모리 한도(6GB)를 넘어 정답을 찾지 못했습니다. 아래에서 버전을 선택해 주세요.':'엔진 버전을 찾지 못했습니다. 아래에서 버전을 선택해 주세요.')+(status.versionTrial?.guessText?' 추정: '+status.versionTrial.guessText:''));
    return status;
  }
  async function connectSource(select){
    if(!beginFlow('source'))return;
    try{const selected=await select();if(!selected||operation.cancelRequested)return;adopt(selected);$('source-options').open=false;await registrations();if(engine())await automaticIndex();else revealSettings('엔진을 하나로 판별하지 못했습니다. 고급 설정에서 사용할 형식을 선택하세요.','format');}
    catch(error){message(error.message,true);}
    finally{endFlow();}
  }
  async function openSelected({reuseModel=false,reuseParts=false,afterReindex=false}={}){
    if(compositionBlocked||!$('entry').value||!beginFlow('model'))return;pendingModel=$('entry').value;staleIndex=null;
    try{
      if(detailEntryId!==$('entry').value)await details();
      if(engine()==='unreal'&&!$('version').value){revealSettings('모델을 열려면 해석 버전을 한 번 확인해야 합니다. 버전을 선택하면 자동으로 이어갑니다.');return;}
      if(engine()==='unreal'&&!reuseModel){
        const status=await runStage('inspect');if(status?.state!=='ready'||operation.cancelRequested)return;
        const entry=byEntry(pendingModel),matches=models.filter(m=>m.name===entry?.name);
        if(!models.length){message('이 항목에서 지원되는 모델을 찾지 못했습니다.',true);return;}
        if(models.length===1)$('object').value=models[0].id;
        else if(matches.length===1)$('object').value=matches[0].id;
        else{ $('object').prepend(new Option('패키지 안의 모델 선택',''));$('object').value='';$('object-label').hidden=false;message('여러 모델이 들어 있습니다. 열 모델을 선택한 뒤 불러오기를 누르세요.');return; }
      }
      if(engine()==='unreal'&&chosenCandidates().length&&!reuseParts){const status=await runStage('parts');if(status?.state!=='ready'||operation.cancelRequested)return;}
      if(compositionBlocked){message('연결 해석 미완료: 필수 부품의 원본 연결을 확인하지 못해 불러오기를 중단했습니다.',true);return;}
      const requiredLinked=[...$('parts-list').querySelectorAll('[data-required="true"]')].every(row=>row.querySelector('select').value);
      const linked=requiredLinked&&chosenCandidates().every(id=>[...$('parts-list').children].some(row=>row.dataset.source===candidateParts.get(id)?.source&&row.querySelector('input').checked&&row.querySelector('select').value));
      if(!linked){$('parts-panel').open=true;message('독립 리그 부품의 연결 관절·소켓을 선택한 뒤 불러오기를 누르세요.');return;}
      if(!operation.cancelRequested){const status=await runStage('export');if(status?.state==='ready')pendingModel=null;}
    }finally{endFlow();}
    if(staleIndex&&!operation.cancelRequested){
      const reason=staleIndex;staleIndex=null;
      if(afterReindex){message(reason,true);return;}
      message('목록과 현재 추출기 설정이 달라 목록을 자동으로 다시 만든 뒤 이어서 엽니다. ('+reason+')');
      await changeSettings({afterReindex:true});
    }
  }
  launch.onclick = async () => {
    dialog.showModal();
    if(isBusy()){update();return;}
    if (!window.desktop?.importFolder) { message('게임 폴더 가져오기는 데스크톱 앱에서 실행하세요.', true); return; }
    if(!beginFlow('initialize'))return;
    try {
      if ($('version').options.length === 1) {
        const versions = await window.desktop.importVersions();
        const generic = document.createElement('optgroup'); generic.label = '일반 언리얼 버전';
        const profiles = document.createElement('optgroup'); profiles.label = '게임별 파일 형식 예외 · 파서 제공, 앱 검증 목록 아님';
        // Worker order is EGame value order: a game profile follows the engine version it is based on.
        let base=null;
        for (const v of versions) {
          if (/^GAME_UE[45]_\d+$/.test(v)) base = v;
          if (/^GAME_UE[45]_/.test(v)) { generic.append(new Option(v.replace('GAME_', '').replaceAll('_', ' '), v)); continue; }
          const option=new Option(v.replace('GAME_', '').replaceAll('_', ' ')+(base?` · UE${base.replace(/^GAME_UE(\d)_(\d+)$/,'$1.$2')} 기반`:''), v);option.dataset.search=v.replace(/^GAME_/,'').toLowerCase().replace(/[^a-z0-9]/g,'');profiles.append(option);
        }
        $('version').append(generic, profiles);
      }
      await registrations();
    } catch (error) { message(error.message, true); }
    finally{endFlow();}
  };
  window.addEventListener('studio-open-game-import',()=>launch.click());
  $('close').onclick = () => dialog.close();
  dialog.addEventListener('cancel',event=>{if(isBusy())event.preventDefault();});
  $('folder').onclick=()=>connectSource(()=>window.desktop.importFolder());
  async function registrations() {
    const rows=await window.desktop.importRegistered(); const previous=root?.id??$('registered').value;
    $('registered').replaceChildren(new Option('등록 경로 선택',''),...rows.map(r=>new Option(r.root,r.id)));
    if(rows.some(r=>r.id===previous))$('registered').value=previous;
    renderRegisteredList(rows);
  }
  // Custom list over the hidden native select: only the hovered/active row shows its delete control.
  function syncRegisteredText(){const option=$('registered').selectedOptions[0];$('registered-text').textContent=option?.textContent||'등록 경로 선택';}
  function renderRegisteredList(rows){
    const list=$('registered-list');
    list.replaceChildren(...rows.map((row,index)=>{
      const item=document.createElement('li');item.setAttribute('role','option');item.id=`import-registered-option-${index}`;item.dataset.id=row.id;item.dataset.root=row.root;
      item.setAttribute('aria-selected',String(row.id===$('registered').value));
      const label=document.createElement('span');label.className='registered-path';label.textContent=row.root;label.title=row.root;
      const remove=document.createElement('span');remove.className='registered-delete';remove.textContent='삭제';remove.setAttribute('aria-hidden','true');
      item.append(label,remove);return item;
    }));
    if(!rows.length){const empty=document.createElement('li');empty.className='registered-empty';empty.textContent='등록한 게임이 없습니다.';list.append(empty);}
    syncRegisteredText();
  }
  const registeredItems=()=>[...$('registered-list').querySelectorAll('li[role=option]')];
  function setActiveRegistered(item){
    for(const node of registeredItems())node.classList.toggle('active',node===item);
    if(item){item.scrollIntoView({block:'nearest'});$('registered-list').setAttribute('aria-activedescendant',item.id);}else $('registered-list').removeAttribute('aria-activedescendant');
  }
  function openRegisteredList(){
    if($('registered-button').disabled)return;
    $('registered-list').hidden=false;$('registered-button').setAttribute('aria-expanded','true');
    const items=registeredItems();setActiveRegistered(items.find(n=>n.dataset.id===$('registered').value)??items[0]);$('registered-list').focus();
  }
  function closeRegisteredList(focusButton=true){
    if($('registered-list').hidden)return;
    $('registered-list').hidden=true;$('registered-button').setAttribute('aria-expanded','false');setActiveRegistered(null);
    if(focusButton)$('registered-button').focus();
  }
  function chooseRegistered(item){
    closeRegisteredList();
    if(!item||item.dataset.id===$('registered').value)return;
    $('registered').value=item.dataset.id;syncRegisteredText();
    for(const node of registeredItems())node.setAttribute('aria-selected',String(node===item));
    $('registered').dispatchEvent(new Event('change'));
  }
  function confirmForget(item){
    if(isBusy())return;
    closeRegisteredList(false);
    const confirmDialog=$('forget-confirm');
    $('forget-confirm-text').textContent=`"${item.dataset.root}"를 삭제하시겠습니까?`;
    confirmDialog.dataset.id=item.dataset.id;confirmDialog.showModal();$('forget-no').focus();
  }
  $('registered-button').onclick=()=>$('registered-list').hidden?openRegisteredList():closeRegisteredList();
  $('registered-button').onkeydown=e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();openRegisteredList();}};
  $('registered-list').onmousedown=e=>e.preventDefault();
  $('registered-list').onmousemove=e=>{const item=e.target.closest('li[role=option]');if(item&&!item.classList.contains('active'))setActiveRegistered(item);};
  $('registered-list').onclick=e=>{const item=e.target.closest('li[role=option]');if(!item)return;if(e.target.closest('.registered-delete'))confirmForget(item);else chooseRegistered(item);};
  $('registered-list').onkeydown=e=>{
    const items=registeredItems(),active=$('registered-list').querySelector('li.active'),index=items.indexOf(active);
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(items.length)setActiveRegistered(items[(index+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]);}
    else if(e.key==='Home'||e.key==='End'){e.preventDefault();setActiveRegistered(e.key==='Home'?items[0]:items.at(-1));}
    else if(e.key==='Enter'||e.key===' '){e.preventDefault();chooseRegistered(active);}
    else if(e.key==='Delete'&&active){e.preventDefault();confirmForget(active);}
    else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeRegisteredList();}
    else if(e.key==='Tab')closeRegisteredList(false);
  };
  document.addEventListener('pointerdown',e=>{if(!$('registered-list').hidden&&!e.target.closest('.registered-picker'))closeRegisteredList(false);});
  $('registered-list').addEventListener('focusout',e=>{if(!e.relatedTarget?.closest?.('.registered-picker'))closeRegisteredList(false);});
  $('forget-no').onclick=()=>$('forget-confirm').close();
  $('forget-confirm').addEventListener('close',()=>{delete $('forget-confirm').dataset.id;$('registered-button').focus();});
  $('forget-yes').onclick=async()=>{const id=$('forget-confirm').dataset.id;$('forget-confirm').close();if(id)await forgetRegistration(id);};
  async function forgetRegistration(id){if(!id||!beginFlow('forget'))return;try{await window.desktop.importForget(id);if(root?.id===id){root=null;clearIndex();}if($('registered').value===id)$('registered').value='';await registrations();message('경로 등록을 해제했습니다. 게임 원본과 추출 파일은 유지됩니다.');}catch(e){message(e.message,true);}finally{endFlow();}}
  $('scan').onclick=()=>connectSource(()=>window.desktop.importPath($('path').value));
  $('path').onkeydown=e=>{if(e.key==='Enter'&&!isBusy()){e.preventDefault();$('scan').click();}};
  function adopt(selected) {
    $('key-evidence').hidden=true;$('key-evidence-text').textContent='';
    pendingModel=null;root=selected; clearIndex();
    $('path').value=root.root;
    const names={'unity:bundle-signature':'Unity 번들','unity:serialized-header':'Unity 직렬화 파일','unity:unity-player':'Unity 실행기','unreal:pak-footer':'Unreal PAK','unreal:iostore-signature':'Unreal IoStore','unreal:package-signature':'Unreal 에셋'};
    $('evidence').textContent=`감지: ${{unity:'Unity',unreal:'Unreal',mixed:'여러 엔진 형식',unknown:'미확인'}[root.engine]??root.engine} · ${Object.entries(root.evidenceKinds??{}).map(([kind,count])=>`${names[kind]??kind} ${count}개`).join(' / ')||'확인된 시그니처 없음'}. 모델 추출 호환성은 아직 검증되지 않았습니다.`;
    $('engine').value=root.settings?.engineMode==='manual' ? root.settings.engine : ''; $('version').value=root.settings?.version||root.versionInfo?.version||'';
    $('version-settings').open=false;
    $('format-settings').open = !engine() || !!$('engine').value;
    connectionNotes.mapping='';setConnection('key',root.hasKeyFile?'저장된 키 파일 연결됨.':''); $('known').hidden=!root.profile;
    credentialNotes.key='';credentialNotes.mapping='';credentialNotes.keysAllOpen=false;provisionalTrial=null;showCredentials(root);
    $('profile').textContent=root.profile?`감지된 게임: ${root.profile.toUpperCase()}`:'';
    message(root.complete?'분석 완료. 목록을 자동으로 준비합니다.':'일부 폴더를 읽지 못했습니다. 접근 가능한 원본 폴더를 선택하세요.',!root.complete);
  }
  $('registered').onchange=()=>{syncRegisteredText();if($('registered').value)connectSource(()=>window.desktop.importRestore($('registered').value));};
  $('forget').onclick=()=>forgetRegistration($('registered').value);
  const cacheSize=bytes=>bytes>=1024**3?(bytes/1024**3).toFixed(2)+' GiB':(bytes/1024**2).toFixed(1)+' MiB';
  $('cache-info').onclick=async()=>{if(!beginFlow('cache-info'))return;try{$('cache-state').textContent='작업 캐시 용량을 계산하는 중…';const info=await window.desktop.importCacheInfo();$('cache-state').textContent=`정리 대상 ${cacheSize(info.bytes)} · 파일 ${info.files.toLocaleString()}개`;}catch(e){$('cache-state').textContent=e.message;}finally{endFlow();}};
  // Cache cleared from the library tab: drop this view's in-memory list like the local clear button does.
  window.addEventListener('studio-import-cache-cleared',async()=>{pendingModel=null;clearIndex();try{await registrations();}catch{}});
  $('cache-clear').onclick=async()=>{if(!beginFlow('cache-clear'))return;try{$('cache-state').textContent='원본 연결 기록과 설정을 보존하고 캐시를 정리하는 중…';const result=await window.desktop.importCacheClear();pendingModel=null;clearIndex();await registrations();$('cache-state').textContent=`${cacheSize(result.bytes)} 정리 · 파일 ${result.files.toLocaleString()}개 삭제. 등록한 게임과 저장 라이브러리는 유지됩니다.`;message('작업 캐시를 삭제했습니다. 모델을 더 가져오려면 등록 경로를 다시 선택하거나 목록 다시 조사를 누르세요.');}catch(error){clearIndex();const text=error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/,'');$('cache-state').textContent=text;message(text,true);}finally{endFlow();}};
  $('known').onclick = () => { dialog.close(); document.getElementById('library').click(); };
  // Each field accepts either kind; the main process classifies by content and says where it went.
  for(const [name,kind] of [['key','keyFile'],['mapping','mappingFile']])$(name).onclick=async()=>{
    if(!root||!beginFlow('credentials'))return;let connected=null,validate=false;
    try{
      connected=await window.desktop.importCredential(root.id,kind);
      if(connected){
        const field=name==='key'?'키':'매핑',moved=(connected.kind==='mapping')!==(name==='mapping');
        if(connected.kind==='mapping'){credentialNotes.mapping=`연결됨: ${connected.name}${derivedNote({mappingDerived:connected.derived})}`;setConnection('mapping','타입 매핑 연결됨.',true);}
        else if(connected.kind==='keyFile'){credentialNotes.key=`키 파일 연결됨: ${connected.name} (목록 조사에서 실제로 열리는지 확인)`;setConnection('key','키 파일 연결됨.',true);}
        else validate=true;
        // Keep the routing note on the field the user used, so it is not lost under later stage messages.
        if(moved){const text=`넣은 파일은 ${connected.kind==='mapping'?'타입 매핑이라 매핑 칸':'AES 키라 키 칸'}으로 보냈습니다.`;credentialNotes[name]=text;message(`${field} 칸에 ${text}`);}
        await refreshCredentials();
      }
    }
    catch(error){const text=error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/,'');credentialNotes[name]='실패: '+text;await refreshCredentials();message(text,true);}
    finally{endFlow();}
    if(validate)await validateSuppliedKeys();
    else if(connected)await changeSettings();
  };
  // Standalone mapping generation: no registration, scan, extraction or motion state is read or changed here.
  let generatedMapping=null;
  $('mapping-generate').onclick=async()=>{
    const button=$('mapping-generate');if(button.disabled)return;button.disabled=true;$('mapping-reveal').hidden=true;
    $('mapping-generate-state').textContent='실행 파일을 읽어 매핑을 만드는 중… (수 초~수십 초)';
    try{const r=await window.desktop.staticMappingGenerate();
      if(!r){$('mapping-generate-state').textContent='매핑 생성을 취소했습니다.';return;}
      generatedMapping=r.file;$('mapping-reveal').hidden=false;
      const c=r.counts??{};const warn=r.warnings?.length?' · 확인 필요: '+r.warnings.join(', '):'';
      $('mapping-generate-state').textContent=`매핑 생성됨: ${r.file} · 구조체 ${c.structParams??0}·클래스 ${c.classParams??0}·열거형 ${c.enumParams??0}${warn}. 아직 연결되지 않았습니다. "매핑 파일 선택"에서 이 파일을 선택하세요. 정확성은 모델 해석 결과로 확인해야 합니다.`;}
    catch(error){$('mapping-generate-state').textContent='매핑 생성 실패: '+error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/,'');}
    finally{button.disabled=false;}
  };
  $('mapping-reveal').onclick=async()=>{if(!generatedMapping)return;try{await window.desktop.staticMappingReveal(generatedMapping);}catch(error){message(error.message,true);}};
  async function changeSettings({afterReindex=false}={}){
    if(isBusy())return;const resume=!!pendingModel,selected=pendingModel||$('entry').value;if(!beginFlow('settings'))return;clearIndex();
    try{const status=await automaticIndex();if(status?.state!=='ready')return;const kept=selected?await lookupEntry(selected):undefined;if(kept){$('entry').replaceChildren(new Option(kept.name,selected));}}
    finally{endFlow();}if(selected&&$('entry').value){if(resume)await openSelected({afterReindex});else await prepareSelection();}
  }
  $('engine').onchange=changeSettings;$('version').onchange=changeSettings;
  // Profile search: filters the selector only; choosing still goes through the usual read check before it is saved.
  $('version-search').oninput=()=>{
    const q=$('version-search').value.toLowerCase().replace(/[^a-z0-9]/g,'');let shown=0;
    for(const option of $('version').querySelectorAll('option[data-search]')){option.hidden=!!q&&!option.dataset.search.includes(q);if(!option.hidden)shown++;}
    $('version-search-state').textContent=q?(shown?`일치하는 게임 프로필 ${shown}개 · 아래 목록에서 선택하세요.`:'일치하는 게임 프로필이 없습니다. 일반 언리얼 버전으로 읽습니다.'):'';
  };
  function draftChanged(){update();if($('entry').value)message('구성을 선택한 뒤 불러오기를 누르세요. 아직 추출하지 않았습니다.');}
  async function prepareSelection(){
    if(!beginFlow('selection'))return;
    try{pendingModel=null;await details();const selected=byEntry($('entry').value);message(selected?.extractable===false?selected.unavailableReason:($('entry').value?'모델과 부품을 선택한 뒤 불러오기를 누르세요.':'모델을 선택하세요.'));}
    finally{endFlow();}
  }
  for(const name of ['hidden','face-choice','hair-choice'])$(name).onchange=draftChanged;
  $('view').onchange=()=>{if($('view').value==='characters')characterFilter();else {categories();filter();}update();};
  $('character-search').oninput=characterFilter;
  $('character').onchange=async()=>{variants();const c=characters.find(c=>c.id===$('character').value),available=visibleVariants(c);if(available.length===1){$('variant').value=available[0].entryId;await selectVariant();await prepareSelection();}};
  $('configuration-group').onchange=()=>configurationVariants();
  $('variant').onchange=async()=>{await selectVariant();await prepareSelection();};
  $('uncertain').onchange=()=>{characterFilter();update();};
  $('audience').onchange=()=>{$('character-search').value='';$('character').value='';characterFilter();if($('view').value!=='characters')filter();};
  for(const n of ['hair-candidate','face-candidate','head-candidate'])$(n).onchange=()=>{clearParts();draftChanged();};
  $('search').oninput=()=>{clearTimeout(queryTimer);queryTimer=setTimeout(()=>filter(),pagedInventory||remoteEntries?250:0);};$('kind').onchange=()=>filter();
  $('entry').onchange=async()=>{models=[];$('object').replaceChildren();clearParts();await prepareSelection();};
  $('object').onchange=()=>{clearParts();draftChanged();};
  $('load').onclick=()=>openSelected({reuseModel:engine()==='unity'||models.some(m=>m.id===$('object').value),reuseParts:$('parts-list').children.length>0});
  $('prev').onclick = () => { pageIndex--; filter(false); }; $('next').onclick = () => { pageIndex++; filter(false); };
  $('index').onclick=async()=>{if(!beginFlow('index'))return;try{await automaticIndex();}finally{endFlow();}};
  // Keys staged by paste or by a key-text file: validate by actual directory mounts, then re-index.
  async function validateSuppliedKeys(){
    if(!beginFlow('index'))return;
    try{
      const found=await runStage('find-keys',{keySource:'supplied'});
      if(found?.state==='ready'&&found.result?.keyConnected){$('key-text').value='';if(!operation.cancelRequested)await automaticIndex();}
    }finally{endFlow();await refreshCredentials();}
  }
  $('key-paste').onclick=async()=>{
    if(!root||engine()!=='unreal'){message('언리얼 원본에서만 키를 확인할 수 있습니다.',true);return;}
    try{await window.desktop.importKeyText(root.id,$('key-text').value);}
    catch(error){const text=error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/,'');credentialNotes.key='실패: '+text;await refreshCredentials();message(text,true);return;}
    await validateSuppliedKeys();
  };
  $('find-keys').onclick=async()=>{if(!beginFlow('index'))return;try{const found=await runStage('find-keys');if(found?.result?.keyConnected&&!operation.cancelRequested)await automaticIndex();}finally{endFlow();}};
  $('cancel').onclick = async () => { operation.cancelRequested=true;try { if(operation.jobId)await window.desktop.importCancel(operation.jobId); } catch (error) { message(error.message, true); } };
  update();
}
