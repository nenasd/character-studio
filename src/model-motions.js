export function installModelMotions({current,loadFiles}) {
 const add=document.getElementById('add-motion'),button=document.createElement('button'),cancel=document.createElement('button'),note=document.createElement('p');
 button.id='load-model-motions';button.className='full';button.textContent='현재 모델의 모션 불러오기';button.disabled=true;
 cancel.id='cancel-model-motions';cancel.className='full';cancel.textContent='모션 조사 취소';cancel.hidden=true;
 note.id='model-motion-status';note.className='muted';note.textContent='모델을 연 뒤 연결된 모션을 추가할 수 있습니다.';
 const advanced=document.createElement('details');advanced.innerHTML='<summary>모션 조사 범위</summary><button id="load-model-motions-full" class="full">전체 호환 모션 조사</button><p class="muted">원본 연결 밖의 호환 모션도 조사합니다. 게임 전체를 읽어 오래 걸릴 수 있습니다.</p>';const full=advanced.querySelector('button');add.before(button,cancel,note,advanced);let running=false,job=null,loadedFor=null,fullLoadedFor=null,cancelRequested=false;
 const fullSupported=source=>!source?.motionSearchModes||source.motionSearchModes.includes('full');
 function refresh(){const model=current(),source=model.manifest?.source;advanced.hidden=!fullSupported(source);full.disabled=running||!fullSupported(source)||!source?.importJob||!['unreal','unity'].includes(source.engine)||!model.hasBones||fullLoadedFor===model.identity;button.disabled=running||!source?.importJob||!['unreal','unity'].includes(source.engine)||!model.hasBones||loadedFor===model.identity;if(!running)note.textContent=loadedFor===model.identity?'이 모델의 모션을 추가했습니다.':source?.importJob&&model.hasBones?(source.motionSearchModes?.length===1?'선택 원본에 연결된 모션을 추가합니다.':source.engine==='unity'?'원본 참조와 호환 경로의 모션을 추가합니다.':'원본 스켈레톤이 같은 모션을 추가합니다.'):'추출 출처가 필요합니다. 게임 폴더에서 모델을 준비하세요.';}
 async function run(source,operation){
  let status=await window.desktop.importStart(source.rootId,operation,source.options);job=status.id;if(cancelRequested&&status.state!=='ready')await window.desktop.importCancel(job);
  while(!['ready','failed','cancelled'].includes(status.state)){
   const progress=status.log?.trim().split(/\r?\n/).map(l=>{try{return JSON.parse(l);}catch{return null;}}).filter(v=>['resolve-motions','waiting-memory','reduce-memory-batch','motion-plan','motion-index-plan','motion-index-summary','motion-search-expand','motion-search-plan'].includes(v?.stage)).at(-1);
   note.textContent=progress?.stage==='waiting-memory'?'메모리 확보 대기 · 작업은 유지되며 취소할 수 있습니다.':progress?.stage==='reduce-memory-batch'?'메모리 사용량을 줄여 더 작은 묶음으로 처리합니다.':progress?.stage==='motion-search-expand'?'원본 연결 후보에 맞는 모션이 없어 다른 원본까지 조사합니다…':progress?.stage==='motion-plan'?'원본 모션 연결 조사 중…':progress?.stage==='motion-index-plan'?'이전 모션 조사 결과를 현재 모델과 대조 중…':progress?.stage==='motion-index-summary'?`조사 대상 ${progress.candidates.toLocaleString()}개 · 관련 없는 원본 ${progress.skipped.toLocaleString()}개 재조사 생략`:progress?.stage==='motion-search-plan'?`모션 조사 대상 ${progress.candidates.toLocaleString()}개`:progress?`모션 원본 조사 ${progress.completed.toLocaleString()} / ${progress.total.toLocaleString()}개`:`${operation==='index'?'리소스 색인 준비':operation==='inspect'?'원본 모델 연결 확인':'모션 탐색·변환'} 중…`;
   await new Promise(resolve=>setTimeout(resolve,400));status=await window.desktop.importStatus(job);
  }
  job=null;if(cancelRequested)throw Error('모션 조사를 취소했습니다.');if(status.state!=='ready')throw Error(status.state==='cancelled'?'모션 조사를 취소했습니다.':status.problem?.message??'모션 처리에 실패했습니다.');return status;
 }
 const start=async(mode)=>{
  const model=current(),sourceJob=model.manifest?.source?.importJob;if(!sourceJob||running)return;
  running=true;cancelRequested=false;refresh();cancel.hidden=false;note.textContent='현재 모델의 추출 출처를 확인하는 중…';
  try{
   const source=await window.desktop.importMotionSource(sourceJob);if(source.motionSearchModes&&!source.motionSearchModes.includes(mode))throw Error('현재 원본은 모델에 연결된 모션 조사만 지원합니다. 현재 모델의 모션 불러오기를 사용하세요.');source.options.motionTransport='deferred-batches-v1';source.options.motionMode=mode;if(cancelRequested)throw Error('모션 조사를 취소했습니다.');
   if(source.needsIndex)await run(source,'index');
   if(source.options.engine==='unreal'&&(source.needsIndex||source.needsInspect))await run(source,'inspect');
   const status=await run(source,'motions');
   if(current().identity!==model.identity)throw Error('다른 모델로 바뀌어 모션을 적용하지 않았습니다.');
   await loadFiles(await window.desktop.importOpen(status.id),'motion');if(mode==='full')fullLoadedFor=model.identity;loadedFor=model.identity;
   const scope=status.result.motionScope?.scope==='selected-original-native-dependency-clips'?'선택 원본 연결 범위':'원본 참조·스켈레톤·바인딩 연결 기준';
   const assessment=status.result.motionAssessment,limited=assessment?.runtimeControls==='unverified'||assessment?.additiveComposition==='unverified';
   const ms=status.result.motionScope??{},extra=[];
   if(ms.partial)extra.push(`일부 실패: 원본 모션 ${ms.unresolved}개는 채널 연결을 복원하지 못해 목록(native-motion-failures.json)으로 남겼습니다.`);
   if(ms.excluded)extra.push(`제외됨: 현재 캐릭터 컨트롤러가 참조하지 않는 클립 ${ms.excluded}개는 변환하지 않고 목록(native-motion-excluded.json)으로 남겼습니다.`);
   note.textContent=`모션 ${status.result.animations}개를 확인했습니다. ${scope}이며 캐릭터 전용 여부는 미검증입니다.${limited?' 게임 실행 중 제어·모션 조합은 미재현입니다.':''}${extra.length?' '+extra.join(' '):''}`;
  }catch(error){note.textContent=error.message;}
  finally{running=false;full.disabled=!fullSupported(current().manifest?.source)||!current().manifest?.source?.importJob||!current().hasBones||fullLoadedFor===current().identity;cancel.hidden=true;button.disabled=!current().manifest?.source?.importJob||!['unreal','unity'].includes(current().manifest?.source?.engine)||!current().hasBones||loadedFor===current().identity;}
 };
 button.onclick=()=>start('indexed');full.onclick=()=>start('full');
 cancel.onclick=async()=>{cancelRequested=true;if(job)await window.desktop.importCancel(job);};
 return {refresh};
}
