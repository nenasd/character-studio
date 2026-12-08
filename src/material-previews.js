import {sourceOpacityMaterials,setSourceOpacityPreview} from './core/source-opacity.js';
import {sourceMatcapMaterials,setSourceMatcapPreview} from './core/source-matcap.js';
import {sourceOutlineMeshes,setSourceOutlinesEnabled} from './core/source-outline.js';
import {sourceToonMaterials,setSourceShading} from './core/source-surface.js';
import {sourceStateBlendMaterials,setSourceStateBlend} from './core/source-state-blend.js';

export function installMaterialPreviews({root,physics=()=>null,onError}){
 const section=document.createElement('section');section.className='block hidden';section.id='source-material-previews';
 const title=document.createElement('h2');title.textContent='MATERIAL / 원본 입력 근사';section.append(title);
 const alpha=document.createElement('div');alpha.id='source-opacity';const note=document.createElement('p');note.className='muted';note.textContent='원본의 실행 중 알파 설정이 확인되지 않은 재질입니다. 후보를 선택해 비교할 수 있으며, 게임과 같은 설정으로 확정한 결과는 아닙니다.';alpha.append(note);
 const controls=document.createElement('div');alpha.append(controls);
 const reflection=document.createElement('div');reflection.id='source-matcap';const reflectionNote=document.createElement('p');reflectionNote.className='muted';reflectionNote.textContent='저장된 2D 반사 텍스처를 원본 부위·마스크에 연결하는 근사입니다. 게임의 실행 중 반사 배열과 후처리를 복원한 결과는 아닙니다. 기본값은 꺼짐입니다.';reflection.append(reflectionNote);const reflectControls=document.createElement('div');reflection.append(reflectControls);
 const outline=document.createElement('div');outline.id='source-outline';const outlineNote=document.createElement('p');outlineNote.className='muted';outlineNote.textContent='원본 외곽선 패스의 두께·깊이·부위 색과 원본 정점 채널로 그린 근사입니다. 게임 전역 스타일 값과 조명은 복원하지 않았습니다.';
 const outlineLabel=document.createElement('label');outlineLabel.className='switch';const outlineToggle=document.createElement('input');outlineToggle.type='checkbox';outlineToggle.id='source-outline-toggle';const outlineText=document.createElement('span');outlineText.textContent='외곽선 근사 표시';outlineLabel.append(outlineToggle,outlineText);outline.append(outlineNote,outlineLabel);
 outlineToggle.onchange=()=>{setSourceOutlinesEnabled(root(),outlineToggle.checked);};
 const shading=document.createElement('div');shading.id='source-shading';const shadingNote=document.createElement('p');shadingNote.className='muted';shadingNote.textContent='툰 근사 재질의 비교용 스위치입니다. 저장되지 않으며 원본 셰이더 재현이 아닙니다.';shading.append(shadingNote);
 const shadingSwitches={};for(const [feature,text] of [['toon','툰 명암 근사'],['specular','직접 반사 하이라이트']]){const label=document.createElement('label');label.className='switch';const box=document.createElement('input');box.type='checkbox';box.checked=true;box.id='source-shading-'+feature;const span=document.createElement('span');span.textContent=text;label.append(box,span);shading.append(label);shadingSwitches[feature]=box;box.onchange=()=>{setSourceShading(root(),feature,box.checked);};}
 const failures=document.createElement('details');failures.id='source-optional-failures';failures.className='hidden';const failuresTitle=document.createElement('summary');const failuresList=document.createElement('ul');failures.append(failuresTitle,failuresList);
 const state=document.createElement('div');state.id='source-state-blend';const stateNote=document.createElement('p');stateNote.className='muted';stateNote.textContent='원본 셰이더가 같은 텍스처의 다른 영역(오염·찢김 등)을 마스크 순서대로 섞는 재질 상태입니다. 원본 값이 기본이며, 형상·파츠는 바꾸지 않고 조명·후처리는 재현하지 않습니다.';const stateControls=document.createElement('div');state.append(stateNote,stateControls);
 section.append(alpha,reflection,outline,shading,state,failures);document.querySelector('main.layout > aside:last-of-type').prepend(section);
 let generation=0;
 return {refresh(){const current=++generation;controls.replaceChildren();reflectControls.replaceChildren();const materials=sourceOpacityMaterials(root()),reflections=sourceMatcapMaterials(root());alpha.classList.toggle('hidden',!materials.length);reflection.classList.toggle('hidden',!reflections.length);const outlines=sourceOutlineMeshes(root());outline.classList.toggle('hidden',!outlines.length);outlineToggle.checked=outlines.some(o=>o.visible);const toon=sourceToonMaterials(root());shading.classList.toggle('hidden',!toon.length);for(const [feature,box] of Object.entries(shadingSwitches))box.checked=toon.length?toon.every(m=>m.userData.studioShadingState?.[feature]!==false):true;
  const skipped=[];root()?.traverse(n=>{if(Array.isArray(n.userData?.studioOptionalFailures))skipped.push(...n.userData.studioOptionalFailures);});failures.classList.toggle('hidden',!skipped.length);failuresTitle.textContent=`부가 기능 건너뜀 ${skipped.length}건 (모델 표시는 유지)`;failuresList.replaceChildren(...skipped.slice(0,50).map(f=>{const li=document.createElement('li');li.className='muted';li.textContent=`${f.feature} · ${f.target||'이름 없음'} · ${f.reason}`;return li;}));const states=sourceStateBlendMaterials(root());state.classList.toggle('hidden',!states.length);stateControls.replaceChildren();
  section.classList.toggle('hidden',!materials.length&&!reflections.length&&!outlines.length&&!toon.length&&!states.length&&!skipped.length);
  for(const m of states){const c=m.studioStateBlendContext.config,field=document.createElement('div');field.className='field';const label=document.createElement('label');const output=document.createElement('output');
   const percent=v=>Math.round(100*(v-c.range[0])/(c.range[1]-c.range[0]));const describe=v=>{output.textContent=`${percent(v)}%${v===c.sourceValue?' (원본 값)':''}`;};
   label.textContent=`${m.name||'이름 없는 재질'} · ${c.parameter} `;label.append(output);
   const slider=document.createElement('input');slider.type='range';slider.min=String(c.range[0]);slider.max=String(c.range[1]);slider.step=String((c.range[1]-c.range[0])/200);slider.value=String(m.studioStateBlendValue);slider.dataset.stateMaterial=m.name;slider.setAttribute('aria-label',`${m.name} ${c.parameter} 상태`);describe(m.studioStateBlendValue);
   const reset=document.createElement('button');reset.type='button';reset.className='secondary';reset.textContent='원본 값으로';
   const apply=async value=>{try{const applied=await setSourceStateBlend(m,value);if(current===generation){slider.value=String(applied);describe(applied);}}catch(error){if(current===generation){slider.value=String(m.studioStateBlendValue);describe(m.studioStateBlendValue);onError(error);}}};
   slider.oninput=()=>{const v=Number(slider.value);describe(v);apply(v);};reset.onclick=()=>apply(c.sourceValue);
   field.append(label,slider,reset);stateControls.append(field);
  }
  for(const m of materials){const field=document.createElement('div');field.className='field';const label=document.createElement('label');label.textContent=m.name||'이름 없는 재질';const select=document.createElement('select');select.setAttribute('aria-label',`${m.name} 알파 후보`);select.dataset.opacityMaterial=m.name;
   for(const [value,text] of [['preserve','기존 표시 유지 (기본)'],['condition-nonzero','원본 조건이 참인 알파 후보'],['condition-zero','원본 조건이 거짓인 알파 후보']]){const option=document.createElement('option');option.value=value;option.textContent=text;select.append(option);}select.value=m.studioOpacitySelection;
   select.onchange=async()=>{select.disabled=true;try{await setSourceOpacityPreview(m,select.value);}catch(error){if(current===generation){select.value=m.studioOpacitySelection;onError(error);}}finally{if(current===generation)select.disabled=false;}};
   field.append(label,select);controls.append(field);
  }
  for(const m of reflections){const label=document.createElement('label');label.className='switch';const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.checked=!!m.studioMatcapEnabled;checkbox.dataset.matcapMaterial=m.name;const text=document.createElement('span');text.className='source-material-name';text.textContent=`${m.name||'이름 없는 재질'} · 반사 텍스처 근사`;label.append(checkbox,text);reflectControls.append(label);
   checkbox.onchange=async()=>{checkbox.disabled=true;try{await setSourceMatcapPreview(m,checkbox.checked);}catch(error){if(current===generation){checkbox.checked=!!m.studioMatcapEnabled;onError(error);}}finally{if(current===generation)checkbox.disabled=false;}};
  }
 }};
}
