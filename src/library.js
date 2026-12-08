export function installLibrary(loadFiles,{current=()=>null,onSaved=()=>{},appearance}={}){
 const button=document.createElement('button');button.id='library';button.textContent='게임 라이브러리';document.querySelector('header .row').prepend(button);
 const dialog=document.createElement('dialog');dialog.id='library-dialog';dialog.setAttribute('aria-labelledby','library-heading');dialog.innerHTML=`<div class="library-header"><div><h2 id="library-heading">저장 라이브러리</h2><p class="muted">모델·텍스처·모션을 함께 보관하고, 원본 게임 없이 다시 열 수 있습니다.</p></div><button id="library-close">닫기</button></div>
 <div class="library-columns"><section><h3>저장한 모델</h3><label>이름·게임 검색<input type="text" id="library-search" placeholder="저장한 이름이나 게임 이름"></label><label>모델 선택<select id="library-saved"></select></label><p id="library-detail" class="muted"></p>
 <div class="buttons"><button id="library-open-saved" class="primary">모델·모션 열기</button><button id="library-add-motions">모션만 추가</button></div>
 <div class="buttons"><button id="library-refresh">새로고침</button><button id="library-folder">저장 폴더 열기</button><button id="library-connect">저장 폴더 변경</button></div>
 <div class="library-cleanup"><p class="muted">두 버튼 모두 등록한 게임 경로·키·매핑을 보존합니다.</p><div class="buttons"><button id="library-clear-scan" class="danger-soft" title="스캔·추출 및 옷장 캐시를 지웁니다. 저장한 모델·모션은 남습니다.">캐시 삭제</button><button id="library-clear-all" class="danger-strong" title="작업·옷장 캐시와 저장한 모델·모션을 모두 지웁니다.">전체 삭제</button></div></div></section>
 <section class="library-save"><h3>현재 모델 보관</h3><label>저장 이름<input type="text" id="library-save-name" placeholder="현재 모델의 저장 이름"></label><label>게임 분류<input type="text" id="library-save-game" placeholder="게임 이름 또는 직접 지정한 분류"></label><button id="library-save-current" class="full" disabled>현재 모델·모션 저장</button><p id="library-save-note" class="muted"></p><button id="library-export-appearance" class="full" hidden title="조절한 체형과 색상, 선택한 부품을 기준 자세의 Blender용 모델로 내보냅니다.">현재 외형 내보내기 (.glb)</button></section></div>
 <p id="library-state" role="status"></p><p id="library-location" class="source"></p><button id="library-scan-source" class="full">게임 폴더에서 다른 모델 가져오기</button>`;document.body.append(dialog);
 const $=n=>document.getElementById('library-'+n);let entries=[],working=false;
 const selected=()=>entries.find(e=>e.id===$('saved').value);
 function state(message,error=false){$('state').textContent=message;$('state').classList.toggle('error',error);}
 function update(){const asset=current(),entry=selected();$('save-current').disabled=working||!asset||asset.busy||asset.assemblyStatus==='failed';$('open-saved').disabled=working||!entry;$('add-motions').disabled=working||!asset||!entry||!entry.motions;for(const n of ['saved','search','refresh','folder','connect','scan-source','close','save-name','save-game'])$(n).disabled=working;$('clear-scan').disabled=working||!window.desktop?.importCacheClear;$('clear-all').disabled=working||!window.desktop?.libraryClearAll;
  $('export-appearance').hidden=!appearance?.available()||!window.desktop?.saveAppearanceGlb;
  $('export-appearance').disabled=working||!asset||asset.busy||asset.assemblyStatus==='failed';
  $('save-note').textContent=asset?.assemblyStatus==='failed'?'전체 외형 조립에 실패한 미완성 모델입니다. 저장할 수 없습니다.':asset?`현재 모델 · 모션 ${asset.clipCount}개${asset.id?' · 저장한 항목을 갱신합니다.':''}`:'모델을 불러온 뒤 모델·텍스처·추가 모션을 함께 저장할 수 있습니다.';
  $('detail').textContent=entry?`${entry.game||'미분류'} · 모션 ${entry.motions}개 · ${(entry.bytes/1024/1024).toFixed(1)} MB`:'저장한 모델이 없습니다.';
 }
 function filter(preferred=$('saved').value){const q=$('search').value.trim().toLowerCase(),rows=entries.filter(e=>(e.name+' '+e.game).toLowerCase().includes(q));$('saved').replaceChildren(...rows.map(e=>new Option(`${e.name} · 모션 ${e.motions}개`,e.id)));if(rows.some(e=>e.id===preferred))$('saved').value=preferred;update();}
 async function refresh(preferred){const data=await window.desktop.libraryCatalog();entries=data.entries;$('location').textContent='저장 위치: '+data.root;filter(preferred);if(data.unreadable)state(`읽지 못한 저장 항목 ${data.unreadable}개가 있습니다.`,true);}
 async function task(fn){if(working)return;working=true;update();try{await fn();}catch(e){state((e.message??String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/,''),true);}finally{working=false;update();}}
 button.onclick=async()=>{dialog.showModal();const asset=current();$('save-name').value=asset?.name??'';$('save-game').value=asset?.game??'';state('');if(!window.desktop?.librarySave){state('저장형 라이브러리는 데스크톱 앱에서 사용하세요.',true);update();return;}await task(()=>refresh(asset?.id));};
 $('close').onclick=()=>dialog.close();dialog.addEventListener('cancel',e=>{if(working)e.preventDefault();});$('saved').onchange=update;$('search').oninput=()=>filter();$('refresh').onclick=()=>task(()=>refresh());$('folder').onclick=()=>task(()=>window.desktop.libraryFolder());$('scan-source').onclick=()=>{dialog.close();window.dispatchEvent(new CustomEvent('studio-open-game-import'));};
 $('connect').onclick=()=>task(async()=>{if(await window.desktop.libraryConnect())await refresh();});
 $('save-current').onclick=()=>task(async()=>{const asset=current();if(!asset||asset.busy)throw Error('모델을 불러온 뒤 저장하세요.');if(asset.assemblyStatus==='failed')throw Error('전체 외형 조립에 실패한 모델은 저장할 수 없습니다.');state('모델과 모션을 저장하는 중…');const entry=await window.desktop.librarySave({...asset,id:entries.some(e=>e.id===asset.id)?asset.id:null,name:$('save-name').value,game:$('save-game').value});onSaved(entry,asset.identity);await refresh(entry.id);state(`저장 완료 · 모션 ${entry.motions}개. 원본 게임 없이 다시 열 수 있습니다.`);});
 async function open(motionOnly){await task(async()=>{const e=selected();if(!e)return;state('저장 파일을 확인하는 중…');const saved=await window.desktop.libraryOpen(e.id);await loadFiles(saved.model,motionOnly?'motion':'character',motionOnly?{allowEmptyMotion:true}:saved.entry);for(const files of saved.motionBundles)await loadFiles(files,'motion');state(motionOnly?'저장된 모션을 추가했습니다.':'저장한 모델과 모션을 열었습니다.');if(!motionOnly)dialog.close();});}
 const size=b=>b>=1024**3?(b/1024**3).toFixed(2)+' GiB':(b/1024**2).toFixed(1)+' MiB';
 $('export-appearance').onclick=()=>task(async()=>{
  if(!appearance?.available())throw Error('외형 내보내기를 지원하는 모델을 먼저 불러오세요.');
  const name=$('save-name').value.trim()||current()?.name||'character';
  state('현재 외형을 GLB로 만드는 중…');
  const glb=await appearance.export(name);
  const file=await window.desktop.saveAppearanceGlb(name,new Uint8Array(glb));
  state(file?'GLB 저장 완료 · '+file:'내보내기를 취소했습니다.');
 });
 $('clear-scan').onclick=()=>task(async()=>{if(!confirm('스캔·추출 및 옷장 캐시를 삭제할까요?\n저장한 모델·모션과 등록한 게임 경로·키·매핑은 보존됩니다.'))return;state('작업 캐시를 삭제하는 중…');const r=await window.desktop.importCacheClear();window.dispatchEvent(new CustomEvent('studio-import-cache-cleared'));state(`스캔·추출 및 옷장 캐시 삭제 완료 · ${size(r.bytes)} 정리. 저장한 모델·모션은 유지됩니다.`);});
 $('clear-all').onclick=()=>task(async()=>{if(!confirm('작업·옷장 캐시와 저장한 모델·모션을 모두 삭제할까요?\n되돌릴 수 없습니다. 등록한 게임 경로·키·매핑은 보존됩니다.'))return;state('전체 삭제 중…');const r=await window.desktop.libraryClearAll();window.dispatchEvent(new CustomEvent('studio-import-cache-cleared'));await refresh();state(`전체 삭제 완료 · 저장 모델 ${r.library.entries}개 삭제, 작업·옷장 캐시 ${size(r.cache.bytes)} 정리. 등록한 게임 경로·키·매핑은 보존됐습니다.`);});
 $('open-saved').onclick=()=>open(false);$('add-motions').onclick=()=>open(true);window.addEventListener('studio-library-state',update);update();
}
