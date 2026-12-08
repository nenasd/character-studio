import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';

export function installLight({ scene, camera, canvas, orbit, onActivate }) {
  const panel=document.createElement('section');panel.className='block';
  panel.innerHTML=`<h2>LIGHT / 추가 조명</h2><label class="switch"><input id="light-enabled" type="checkbox" checked>포인트 조명 사용</label><button id="light-move" class="full" style="margin-top:12px">조명 이동 핸들</button><div class="field"><label>위치</label><div class="numbers">${['x','y','z'].map(a=>`<label>${a.toUpperCase()}<input id="light-${a}" type="number" min="-100" max="100" step=".1"></label>`).join('')}</div></div><div class="field"><label>밝기</label><div class="range-pair"><input id="light-intensity" type="range" min="0" max="200" step="1" value="25"><output id="light-value">25</output></div></div><label class="light-color">색상<input id="light-color" type="color" value="#ffe6c5"></label><button id="light-reset" class="full">조명 초기화</button><p class="muted" style="margin-top:10px">이동 핸들을 켜고 화면의 화살표를 드래그하세요. 위치 숫자로도 옮길 수 있습니다.</p>`;
  document.querySelector('.layout > aside:last-child').prepend(panel);
  const $=id=>document.getElementById(id);
  const light=new THREE.PointLight('#ffe6c5',25,12,2);light.position.set(1.5,2.2,2);scene.add(light);
  const helper=new THREE.PointLightHelper(light,.12);helper.visible=false;scene.add(helper);
  const control=new TransformControls(camera,canvas);control.setMode('translate');control.setSpace('world');control.setSize(.85);scene.add(control.getHelper());
  let editing=false;
  function sync(){for(const a of ['x','y','z'])$('light-'+a).value=light.position[a].toFixed(2);helper.update();}
  function edit(value){editing=!!value&&light.visible;if(editing){onActivate();control.attach(light);}else control.detach();helper.visible=editing;$('light-move').textContent=editing?'조명 이동 종료':'조명 이동 핸들';$('light-move').setAttribute('aria-pressed',String(editing));}
  control.addEventListener('dragging-changed',e=>{orbit.enabled=!e.value;});control.addEventListener('objectChange',sync);
  $('light-move').onclick=()=>edit(!editing);
  $('light-enabled').onchange=e=>{light.visible=e.target.checked;if(!light.visible)edit(false);};
  for(const a of ['x','y','z'])$('light-'+a).oninput=()=>{const value=Number($('light-'+a).value);if(Number.isFinite(value)&&Math.abs(value)<=100){light.position[a]=value;helper.update();}};
  $('light-intensity').oninput=e=>{light.intensity=Number(e.target.value);$('light-value').textContent=String(light.intensity);};
  $('light-color').oninput=e=>{light.color.set(e.target.value);helper.update();};
  $('light-reset').onclick=()=>{light.position.set(1.5,2.2,2);light.intensity=25;light.color.set('#ffe6c5');light.visible=true;$('light-intensity').value=25;$('light-value').textContent='25';$('light-color').value='#ffe6c5';$('light-enabled').checked=true;edit(false);sync();};
  sync();edit(false);
  return { edit, state:()=>({enabled:light.visible,editing,position:light.position.toArray(),intensity:light.intensity,color:'#'+light.color.getHexString(),dragging:control.dragging}), projecting:()=>({origin:light.position.clone().project(camera).toArray(),x:light.position.clone().add(new THREE.Vector3(1,0,0)).project(camera).toArray()}) };
}
