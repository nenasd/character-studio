import {Mesh,PlaneGeometry,ShadowMaterial,PCFSoftShadowMap,Vector3} from 'three';
import {configureModelShadows} from './core/model-shadows.js';

export function installShadows({scene,renderer,light}){
 renderer.shadowMap.type=PCFSoftShadowMap;
 light.castShadow=true;light.shadow.mapSize.set(2048,2048);light.shadow.normalBias=.015;light.shadow.bias=-.00015;
 const floor=new Mesh(new PlaneGeometry(1,1),new ShadowMaterial({opacity:.25,depthWrite:false}));
 floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;floor.visible=false;scene.add(floor);
 scene.add(light.target);
 const direction=light.position.clone().normalize();let rows=[],hasModel=false;
 const panel=document.createElement('section');panel.className='block';
 panel.innerHTML='<h2>그림자</h2><label class="switch"><input id="model-shadows" type="checkbox" checked>모델 그림자</label><label class="switch"><input id="floor-shadow" type="checkbox" checked>바닥 그림자</label><p class="muted">뷰어 조명으로 생성합니다. 반투명·별도 투명 계산이 필요한 부품의 그림자는 아직 지원하지 않습니다.</p>';
 document.querySelector('.layout > aside:last-child').append(panel);
 const enabled=panel.querySelector('#model-shadows'),floorEnabled=panel.querySelector('#floor-shadow');
 function sync(){light.castShadow=enabled.checked;floor.visible=hasModel&&enabled.checked&&floorEnabled.checked;}
 enabled.onchange=sync;floorEnabled.onchange=sync;
 return {
  bind(root,bounds){
   rows=configureModelShadows(root);hasModel=true;
   const center=bounds.getCenter(new Vector3()),size=bounds.getSize(new Vector3()),radius=Math.max(.25,size.length()/2),span=radius*1.35;
   light.position.copy(center).addScaledVector(direction,radius*3);light.target.position.copy(center);light.target.updateMatrixWorld();
   Object.assign(light.shadow.camera,{left:-span,right:span,top:span,bottom:-span,near:Math.max(.01,radius*.1),far:radius*7});light.shadow.camera.updateProjectionMatrix();
   light.shadow.normalBias=radius*.006;
   floor.position.set(center.x,bounds.min.y-.008,center.z);floor.scale.setScalar(Math.max(4,radius*6));sync();
  },
  clear(){rows=[];hasModel=false;sync();},
  state:()=>({enabled:enabled.checked,floor:floor.visible,resolution:light.shadow.mapSize.toArray(),meshes:rows,originalShadowsReproduced:false})
 };
}
