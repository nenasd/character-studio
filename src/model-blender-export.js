// Blender export of the open model: re-reads the same source as ActorX (.psk) with Unreal axes, units and bone
// orientation, plus the source bone/slot reference JSON. The viewer model and import cache are unchanged.
export function installModelBlenderExport({current}){
 // Lives in the library dialog under "현재 모델 보관"; falls back to the character panel when that panel is absent.
 const anchor=document.getElementById('library-save-note')??document.getElementById('status'),button=document.createElement('button'),cancel=document.createElement('button'),note=document.createElement('p');
 button.id='blender-export';button.className='full';button.style.marginTop='12px';button.textContent='블렌더용 내보내기 (.psk)';button.disabled=true;
 cancel.id='cancel-blender-export';cancel.className='full';cancel.textContent='블렌더용 내보내기 취소';cancel.hidden=true;
 note.id='blender-export-status';note.className='muted';note.textContent='게임 폴더에서 추출한 언리얼 모델을 열면 블렌더용 원본 좌표 파일로 내보낼 수 있습니다.';
 anchor.after(button,cancel,note);let running=false,job=null,cancelled=false;
 const available=model=>!!window.desktop?.importSaveBlender&&model.manifest?.source?.engine==='unreal'&&!!model.manifest?.source?.importJob;
 function refresh(){button.disabled=running||!available(current());}
 async function run(source,operation){
  let status=await window.desktop.importStart(source.rootId,operation,source.options);job=status.id;
  while(!['ready','failed','cancelled'].includes(status.state)){if(cancelled){await window.desktop.importCancel(job);throw Error('블렌더용 내보내기를 취소했습니다.');}await new Promise(r=>setTimeout(r,400));status=await window.desktop.importStatus(job);}
  if(cancelled||status.state==='cancelled')throw Error('블렌더용 내보내기를 취소했습니다.');
  if(status.state!=='ready')throw Error(status.problem?.message??'블렌더용 내보내기에 실패했습니다.');return status;
 }
 button.onclick=async()=>{const model=current();if(running||!available(model))return;running=true;cancelled=false;refresh();cancel.hidden=false;
  try{
   note.textContent='현재 모델의 추출 출처를 확인하는 중…';
   const source=await window.desktop.importMotionSource(model.manifest.source.importJob);if(cancelled)throw Error('블렌더용 내보내기를 취소했습니다.');
   if(source.needsIndex){note.textContent='원본 목록을 다시 준비하는 중…';await run(source,'index');}
   if(source.needsIndex||source.needsInspect){note.textContent='모델 연결을 조사하는 중…';await run(source,'inspect');}
   note.textContent='원본 메시(.psk)와 머티리얼·텍스처를 블렌더용으로 내보내는 중…';
   const status=await run(source,'blender');job=null;
   const meshes=status.result.blender.meshes,failed=meshes.filter(m=>!m.exported);
   note.textContent='저장할 폴더를 선택하세요.';
   const saved=await window.desktop.importSaveBlender(status.id);
   if(!saved){note.textContent='저장을 취소했습니다. 다시 누르면 처음부터 내보냅니다.';return;}
   note.textContent=`메시 ${saved.meshes}개를 저장했습니다: ${saved.folder}`+(failed.length?` · 실패 ${failed.length}개(source-reference.json에 기록)`:'')+' · 원본 뼈대·슬롯은 source-reference.json에 있습니다.';
  }catch(error){note.textContent=error.message;}
  finally{job=null;running=false;cancel.hidden=true;refresh();}
 };
 cancel.onclick=async()=>{cancelled=true;if(job)await window.desktop.importCancel(job);};
 refresh();return {refresh};
}
