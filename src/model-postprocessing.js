export function installModelPostprocessing({current,apply}){
 const button=document.createElement('button'),cancel=document.createElement('button');button.id='load-source-post';button.className='full';button.textContent='원본 후처리 자료 조사';cancel.id='cancel-source-post';cancel.textContent='후처리 조사 취소';cancel.className='full';cancel.hidden=true;
 const note=document.getElementById('post-source-state');note.before(button,cancel);let running=false,job=null,cancelled=false;
 function refresh(){const model=current();button.disabled=running||!window.desktop?.importStart||model.manifest?.source?.engine!=='unity'||!model.manifest?.source?.importJob;}
 button.onclick=async()=>{const model=current();if(running||!model.manifest?.source?.importJob)return;running=true;cancelled=false;refresh();cancel.hidden=false;
  try{note.textContent='선택 원본의 카메라·프로필 참조를 확인하는 중…';const source=await window.desktop.importMotionSource(model.manifest.source.importJob);if(cancelled)throw Error('후처리 조사를 취소했습니다.');if(source.needsIndex)throw Error('게임 폴더 가져오기에서 원본 목록을 먼저 준비하세요.');
   let status=await window.desktop.importStart(source.rootId,'postprocessing',source.options);job=status.id;
   while(!['ready','failed','cancelled'].includes(status.state)){if(cancelled){await window.desktop.importCancel(job);throw Error('후처리 조사를 취소했습니다.');}await new Promise(r=>setTimeout(r,400));status=await window.desktop.importStatus(job);}
   if(cancelled||status.state==='cancelled')throw Error('후처리 조사를 취소했습니다.');if(status.state!=='ready')throw Error(status.problem?.message??'후처리 자료를 읽지 못했습니다.');if(current().identity!==model.identity)throw Error('모델이 바뀌어 조사 결과를 적용하지 않았습니다.');apply(status.result.postProcessing);
  }catch(error){note.textContent=error.message;}finally{job=null;running=false;cancel.hidden=true;refresh();}
 };
 cancel.onclick=async()=>{cancelled=true;if(job)await window.desktop.importCancel(job);};refresh();return {refresh};
}
