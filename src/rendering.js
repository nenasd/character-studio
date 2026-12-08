import {PMREMGenerator} from 'three';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {createPostProcessing} from './core/post-processing.js';
import {postDefaults} from './core/post-settings.js';
import {sourcePostSummary} from './core/source-postprocessing.js';

export function installRendering({scene,renderer,camera}) {
 const generator=new PMREMGenerator(renderer),room=new RoomEnvironment();
 let environment;
 try {environment=generator.fromScene(room,.04);} finally {room.dispose();generator.dispose();}
 scene.environment=environment.texture;
 const pipeline=createPostProcessing({scene,renderer,camera});
 const defaults={intensity:.45,exposure:1.25};
 const panel=document.createElement('section');panel.className='block';
 panel.innerHTML=`<h2>환경 · 화면</h2><label for="environment-intensity">스튜디오 반사광</label><div class="range-pair"><input id="environment-intensity" type="range" min="0" max="2" step=".05"><output id="environment-value"></output></div><label for="render-exposure">화면 노출</label><div class="range-pair"><input id="render-exposure" type="range" min=".1" max="3" step=".05"><output id="exposure-value"></output></div><button id="render-reset" class="full">환경 초기화</button><p class="muted">재질 확인용 스튜디오 환경입니다. 게임 원본 조명·라이트맵을 재현한 것은 아닙니다. 반사광을 0으로 하면 환경 반사를 끕니다.</p>`;
 panel.querySelector('#render-reset').insertAdjacentHTML('beforebegin',`<label for="post-tone" style="margin-top:14px">톤 매핑</label><select id="post-tone" class="full"><option value="aces">ACES</option><option value="agx">AgX</option><option value="neutral">Neutral</option><option value="reinhard">Reinhard</option><option value="linear">선형 · 클리핑</option><option value="none">없음 · 노출만 적용</option></select><details style="margin:14px 0"><summary>블룸 · 색 보정</summary><label class="switch"><input id="post-bloom" type="checkbox">블룸 사용</label>${[['bloom-strength','블룸 강도',0,2,.05],['bloom-threshold','블룸 밝기 기준',0,10,.1],['bloom-radius','블룸 퍼짐',0,1,.05],['saturation','채도',0,2,.05],['contrast','대비',0,2,.05]].map(([id,label,min,max,step])=>`<label for="post-${id}" style="margin-top:10px">${label}</label><div class="range-pair"><input id="post-${id}" type="range" min="${min}" max="${max}" step="${step}"><output id="post-${id}-value"></output></div>`).join('')}</details><p id="post-status" class="muted" role="status"></p><p class="muted">후처리는 뷰어 설정입니다. 게임 원본 설정은 아직 연결되지 않았습니다.</p>`);
 document.querySelector('.layout > aside:last-child').prepend(panel);
 const $=id=>panel.querySelector('#'+id);
 const originalNote=panel.querySelector('#post-status').nextElementSibling;originalNote.id='post-source-state';let sourceEvidence=sourcePostSummary(null);
 function setSourceEvidence(document){try{sourceEvidence=sourcePostSummary(document);}catch{sourceEvidence={state:'invalid',message:'원본 후처리 자료를 확인하지 못했습니다. 뷰어 설정을 사용합니다.',applied:false,effects:[]};}originalNote.textContent=sourceEvidence.message;}
 setSourceEvidence(null);
 function set(intensity,exposure){
  if(!Number.isFinite(intensity)||intensity<0||intensity>2||!Number.isFinite(exposure)||exposure<.1||exposure>3)throw Error('Invalid studio environment');
  scene.environmentIntensity=intensity;pipeline.set({exposure});
  $('environment-intensity').value=intensity;$('environment-value').textContent=intensity.toFixed(2);
  $('render-exposure').value=exposure;$('exposure-value').textContent=exposure.toFixed(2);
  sync();
 }
 function sync(){const state=pipeline.state(),s=state.settings;$('post-tone').value=s.toneMapping;$('post-bloom').checked=s.bloom.enabled;
  for(const [id,value] of Object.entries({'bloom-strength':s.bloom.strength,'bloom-threshold':s.bloom.threshold,'bloom-radius':s.bloom.radius,saturation:s.grading.saturation,contrast:s.grading.contrast})){$('post-'+id).value=value;$('post-'+id+'-value').textContent=value.toFixed(2);}
  $('render-exposure').value=s.exposure;$('exposure-value').textContent=s.exposure.toFixed(2);
  $('post-status').textContent=state.mode==='linear-hdr-composite-then-output'?'선형 HDR 합성 → 화면 변환':`직접 출력 · ${state.reason==='postprocessing-target-budget-exceeded'?'현재 화면의 후처리 버퍼가 메모리 한도를 초과했습니다.':'이 환경에서는 HDR 후처리를 사용할 수 없습니다.'}`;
  $('post-bloom').disabled=state.reason==='hdr-color-buffer-unsupported';
  for(const id of ['post-tone','post-bloom-strength','post-bloom-threshold','post-bloom-radius','post-saturation','post-contrast'])$(id).disabled=state.mode!=='linear-hdr-composite-then-output';
 }
 function setPost(patch){pipeline.set(patch);sync();}
 $('post-tone').onchange=e=>setPost({toneMapping:e.target.value});$('post-bloom').onchange=e=>setPost({bloom:{enabled:e.target.checked}});
 for(const [id,key] of [['bloom-strength','strength'],['bloom-threshold','threshold'],['bloom-radius','radius']])$('post-'+id).oninput=e=>setPost({bloom:{[key]:Number(e.target.value)}});
 for(const key of ['saturation','contrast'])$('post-'+key).oninput=e=>setPost({grading:{[key]:Number(e.target.value)}});
 $('environment-intensity').oninput=e=>set(Number(e.target.value),renderer.toneMappingExposure);
 $('render-exposure').oninput=e=>set(scene.environmentIntensity,Number(e.target.value));
 $('render-reset').onclick=()=>{pipeline.set(postDefaults());set(defaults.intensity,defaults.exposure);};
 set(defaults.intensity,defaults.exposure);
 return {set,setPost,setSourceEvidence,sourceEvidence:()=>structuredClone(sourceEvidence),render:()=>pipeline.render(),linearTarget:()=>pipeline.linearTarget(),resize:()=>{pipeline.resize();sync();},postState:pipeline.state,state:()=>({environment:'generated-studio-room',originalSceneReproduced:false,intensity:scene.environmentIntensity,exposure:renderer.toneMappingExposure,maximumAnisotropy:renderer.capabilities.getMaxAnisotropy(),postProcessing:pipeline.state()}),dispose:()=>{pipeline.dispose();if(scene.environment===environment.texture)scene.environment=null;environment.dispose();panel.remove();}};
}
