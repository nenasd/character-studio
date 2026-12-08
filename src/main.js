import {ModelScene} from './model-scene.js';
import {createMotionPlayback,appendModelClips} from './model-motion-playback.js';
import {prepareModelCandidate} from './model-candidate.js';
import {parseAsset,disposeModelRoot} from './model-assets.js';
import {ModelLoadState} from './core/model-load-state.js';
import {installModelLoadingUi} from './model-loading-ui.js';
import {collectPackageClips} from './core/package-clips.js';
import {createGeometryResidencyAudit} from './core/geometry-residency-audit.js';



import {installModelPostprocessing} from './model-postprocessing.js';
import {installModelBlenderExport} from './model-blender-export.js';
import {modelFocusBounds} from './core/model-focus.js';

import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {installCameraKeys} from './camera-keys.js';
import {TransformControls} from 'three/addons/controls/TransformControls.js';
import {deferredMotions,releaseDeferredMotion} from './core/deferred-motions.js';

import {makeFixture} from './fixture.js';

import {unpack,validatePose} from './core/package.js';
import './style.css';
import {installWorkspaceUI} from './workspace-ui.js';
import {installLibrary} from './library.js';
import {installGameImports} from './game-imports.js';
import {installWardrobe} from './wardrobe/panel.js';
import {displayComponents} from './components.js';
import {installLight} from './lighting.js';
import {installGuide} from './guide.js';
import {installSidebar} from './sidebar.js';
import {installModelMotions} from './model-motions.js';
import {installMeshParts} from './mesh-parts.js';
import {installAion2BodyPreview} from './aion2-body-preview.js';

import {installAion2AppearanceColors} from './aion2-appearance-colors.js';

import {prepareFirstFrame} from './core/first-frame-prep.js';
import {attachSourceOutlines,recordOptionalFailure} from './core/source-outline.js';
import {ChainPhysics} from './core/chain-physics.js';
import {boneKey} from './core/keyframe-scale.js';

import {installRendering} from './rendering.js';
import {installShadows} from './shadows.js';
import {loadLimits,LoadBudget,assertPackageMemory} from './core/load-budget.js';
import {installMaterialPreviews} from './material-previews.js';
import {sourceOpacityMaterials} from './core/source-opacity.js';
import {sourceMatcapMaterials,updateSourceMatcapTime} from './core/source-matcap.js';
import {sourceStateBlendMaterials,setSourceStateBlend} from './core/source-state-blend.js';
document.querySelector('#app').innerHTML = `
<header class="top"><div class="brand"><div class="mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m12 2 9 5v10l-9 5-9-5V7Z"/><path d="m3 7 9 5 9-5m-9 5v10"/></svg></div><div><h1>Character Studio</h1><div class="top-sub">캐릭터 · 포즈 · 모션</div></div></div><div class="row"><button id="sample">검증용 샘플</button><button id="open" class="primary">＋ 캐릭터 열기</button></div></header>
<main class="layout"><aside><section class="block"><h2>캐릭터</h2><div id="character-name" class="file-title">캐릭터를 불러오세요</div><p id="source" class="source">추출한 캐릭터 패키지나 모델 파일을 열어주세요.</p><div class="empty" id="drop-note">모델 파일을 이 화면에 끌어 놓으세요.<br><span class="small">.charpack / .glb / .gltf / .fbx</span></div><p class="status" id="status" role="status">게임 폴더 가져오기 또는 캐릭터 열기로 모델을 준비하세요.</p></section>
<section class="block"><h2>모션</h2><input id="motion-filter" type="text" placeholder="모션 이름 검색" aria-label="모션 검색"><div id="motions" class="motions"></div><p id="motion-count" class="muted">모션 0개</p><label class="switch" title="원본 컨트롤러에서 같은 상태 경로를 가진 다른 Animator(예: 얼굴)의 클립을 함께 재생합니다."><input id="motion-companions" type="checkbox" checked><span>같은 상태의 얼굴 등 함께 재생</span></label><button id="add-motion" class="full" style="margin-top:14px">모션 파일 추가</button></section>
<section class="block"><h2>보기</h2><button id="fit" class="full" style="margin-bottom:8px">캐릭터에 화면 맞추기</button><button id="fit-all" class="full">전체 부품 화면 맞추기</button><button id="close-model" class="full" style="margin-top:8px">현재 모델 닫기</button><label class="switch"><input id="show-bones" type="checkbox">뼈대 표시</label><label class="switch"><input id="show-grid" type="checkbox" checked>바닥 그리드</label></section></aside>
<div class="viewport" id="viewport"><div class="view-label"><strong id="view-title">새로운 캐릭터 작업 공간</strong><p class="muted" id="view-detail">모델을 불러오면 여기에서 포즈와 모션을 확인할 수 있습니다.</p></div><div class="hint">마우스 드래그: 회전　·　휠: 확대　·　오른쪽 드래그: 이동　·　WASD/QE: 카메라 이동 (Shift 빠르게)　·　뼈 클릭: 관절 선택</div><div id="loading" class="loading hidden">캐릭터를 불러오는 중…</div><div class="timeline"><div class="timeline-top"><div class="row"><button id="play" disabled>▶ 재생</button><button id="frame-back" disabled title="이전 프레임">−1f</button><button id="frame-next" disabled title="다음 프레임">＋1f</button><span id="clip-name" class="muted">모션을 선택하세요</span></div><span id="time-label" class="time">0.00 / 0.00 s</span></div><input id="timeline" type="range" min="0" max="1" step="0.001" value="0" disabled aria-label="재생 위치"></div></div>
<aside><section class="block"><h2>PLAYBACK</h2><label for="speed">재생 배속</label><div class="range-pair"><input id="speed" type="range" min="0.05" max="3" step="0.05" value="1"><output id="speed-value">1.00×</output></div><label class="switch"><input id="loop" type="checkbox" checked>모션 반복</label><label class="switch"><input id="in-place" type="checkbox">제자리 재생 (선택한 루트 뼈)</label><select id="root-bone" aria-label="루트 모션 뼈"><option value="">루트 뼈 선택</option></select></section>
<section class="block"><h2>POSE / 관절 조작</h2><input id="bone-filter" type="text" placeholder="관절 이름 검색" aria-label="관절 검색"><select id="bone-list" aria-label="관절 선택"><option value="">관절 선택</option></select><div class="field"><label>회전 오프셋 · 도</label><div class="numbers">${['x','y','z'].map(a=>`<label>${a.toUpperCase()}<input id="rot-${a}" type="number" value="0" min="-180" max="180" step="1"></label>`).join('')}</div></div><div class="buttons"><button id="reset-bone">선택 관절 초기화</button><button id="reset-pose">전체 초기화</button></div><div class="buttons"><button id="save-pose">포즈 저장</button><button id="load-pose">포즈 열기</button></div><p class="muted" style="margin-top:10px">관절을 선택하고 회전 핸들을 드래그하세요. 재생 중에도 포즈 오프셋이 유지됩니다.</p></section>
<section class="block"><h2>SECONDARY MOTION</h2><label class="switch"><input id="physics" type="checkbox" disabled>보조 흔들림 사용 (원본 설정)</label><div class="field"><label for="strength">물리 흔들림 강도</label><div class="range-pair"><input id="strength" type="range" min="0" max="2" step=".05" value="1" disabled><output id="strength-value">1.00×</output></div></div><p id="physics-clip" class="muted right-note"></p><p id="physics-note" class="muted right-note">모델을 불러오면 원본 흔들림 설정이 있는지 확인합니다.</p><div class="field right-note"><label for="keyframe-strength">키프레임 흔들림 배율</label><div class="range-pair"><input id="keyframe-strength" type="range" min="0" max="2" step=".05" value="1" disabled><output id="keyframe-strength-value">1.00×</output></div><input id="keyframe-search" type="text" placeholder="관절 이름 검색" aria-label="회전 관절 이름 검색" disabled><div id="keyframe-bones" class="bone-checks" role="group" aria-label="키프레임 배율을 적용할 관절"></div></div><p id="keyframe-note" class="muted">모델을 불러오면 현재 모션에서 회전하는 관절을 보여 줍니다.</p></section></aside></main>
<input id="file-input" type="file" multiple accept=".charpack,.glb,.gltf,.bin,.fbx,.png,.jpg,.jpeg,.webp,.json" hidden><input id="pose-input" type="file" accept=".json" hidden>`;
const $ = id => document.getElementById(id);
const meshParts = installMeshParts();
const aion2BodyPreview = installAion2BodyPreview();
const aion2AppearanceColors = installAion2AppearanceColors();
const scene = new THREE.Scene(); scene.background = new THREE.Color('#1a222e');
const camera = new THREE.PerspectiveCamera(40, 1, .01, 1000); camera.position.set(3, 2, 4);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.shadowMap.enabled = true;
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25;
$('viewport').prepend(renderer.domElement);
const orbit = new OrbitControls(camera, renderer.domElement); orbit.target.set(0, 1, 0); orbit.enableDamping = true;
const cameraKeys = installCameraKeys({ THREE, camera, orbit });
scene.add(new THREE.HemisphereLight('#dceaff', '#687064', 2.2));
const key = new THREE.DirectionalLight('#ffe7cd', 3.2); key.position.set(4, 7, 5); scene.add(key);
const fill = new THREE.DirectionalLight('#bad3ff', 1.7); fill.position.set(-4, 3, -3); scene.add(fill);
const grid = new THREE.GridHelper(12, 24, '#526272', '#303c49'); scene.add(grid);
const transform = new TransformControls(camera, renderer.domElement); transform.setMode('rotate'); transform.setSpace('local');
scene.add(transform.getHelper()); transform.addEventListener('dragging-changed', e => { orbit.enabled = !e.value; });
const studioLight=installLight({scene,camera,canvas:renderer.domElement,orbit,onActivate:()=>transform.detach()});
const studioRendering=installRendering({scene,renderer,camera});
const studioShadows=installShadows({scene,renderer,light:key});
let currentSnapshot=null,geometryResidencyAudit=null;
const libraryChanged=()=>window.dispatchEvent(new CustomEvent('studio-library-state'));
let controller, helper, selected, pivot, dragging = false, keyId = '', currentManifest = null, importMode = 'character';
const modelScene=new ModelScene({scene,disposeRoot});
const modelLoads=new ModelLoadState();
installModelLoadingUi(modelLoads,document);
const boneMarkers = new THREE.Group(); scene.add(boneMarkers);
let markerSize = .025, beforeGizmo, assetToken = 0;
const modelMotions=installModelMotions({current:()=>({manifest:currentManifest,identity:controller?.root.uuid,hasBones:!!controller?.bones.length}),loadFiles});
const diagnosticMapBackups=new WeakMap();
const modelPostprocessing=installModelPostprocessing({current:()=>({manifest:currentManifest,identity:controller?.root.uuid}),apply:studioRendering.setSourceEvidence});
let modelBlenderExport={refresh(){}};
const diagnostic = { loads: 0, renderFrames: 0, errors: [], resourcesDisposed: 0 };
const status = (message, error = false) => { $('status').textContent = message; $('status').classList.toggle('error', error); };
function fail(error) { diagnostic.errors.push(String(error?.message ?? error)); status(error?.message ?? String(error), true); }
const materialPreviews=installMaterialPreviews({root:()=>controller?.root,physics:()=>controller?.secondaryPhysics??null,onError:fail});
function escapeText(value) { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function disposeRoot(root) { disposeModelRoot(root); diagnostic.resourcesDisposed++; }
function clearModel() {
  studioRendering.setSourceEvidence(null);
  studioShadows.clear();
  meshParts.clear();
  aion2BodyPreview.bind(null);
  aion2AppearanceColors.bind(null);
  transform.detach(); selected = null; if (pivot) scene.remove(pivot); pivot = null;
  if (helper) { scene.remove(helper); helper.dispose(); helper = null; }
  for (const m of [...boneMarkers.children]) { m.geometry.dispose(); m.material.dispose(); boneMarkers.remove(m); }
  try { modelScene.clear(); } finally { controller = null; }
}
function install(root, clips, manifest, name, identity, appearanceState, deferReady=false) {
  const candidate = prepareModelCandidate({root,clips,manifest,appearanceState,maxAnisotropy:renderer.capabilities.getMaxAnisotropy(),geometryResidencyAudit});
  const {wrapper,controller:candidateController,geometryEvidence,candidateAssessment}=candidate;
  clips=candidate.clips;
  currentSnapshot=null;libraryChanged();clearModel();if(root._studioLoadBudget)root._studioLoadBudget.retained=0;
  controller = modelScene.install(candidateController); currentManifest = manifest;modelMotions.refresh();modelPostprocessing.refresh();modelBlenderExport.refresh(); keyId = identity;
  studioShadows.bind(wrapper,modelFocusBounds(wrapper));
  meshParts.bind(root);
  aion2BodyPreview.bind(controller.bodyPreview);
  aion2AppearanceColors.bind(controller.appearanceColors);
  attachSourceOutlines(root,root._studioResources);
  // Optional chain physics from original settings; off by default, failures are listed only.
  if(root.userData.studioSecondaryPhysicsDoc){try{const physics=new ChainPhysics(wrapper,root.userData.studioSecondaryPhysicsDoc);controller.secondaryPhysics=physics;physics.setClip(controller.clip);for(const s of physics.skipped.slice(0,50))recordOptionalFailure(root,'secondary-physics-chain',s.root??s.capsule??'',s.reason);}catch(error){recordOptionalFailure(root,'secondary-physics-install','',error);}}
  controller.rootMotionNode=controller.transforms.find(n=>n.name===manifest?.rig?.rootMotionNode)??null;
  controller.inPlace=!!controller.rootMotionNode;$('in-place').checked=controller.inPlace;
  helper = new THREE.SkeletonHelper(wrapper); helper.visible = $('show-bones').checked; scene.add(helper);
  const duplicates = controller.bones.filter((b,i,a)=>a.findIndex(x=>x.name===b.name)!==i);
  $('character-name').textContent = manifest?.character?.name ?? name;
  const isFixture = manifest?.source?.engine === 'fixture';
  $('source').textContent = isFixture ? '검증용 샘플 · 실제 게임 에셋 아님' : `${manifest?.source?.game ?? '일반 모델'} · ${manifest?.source?.engine ?? '엔진 정보 없음'}`;
  $('view-title').textContent = manifest?.character?.name ?? name;
  $('view-detail').textContent = `${controller.bones.length}개 관절 · ${clips.length}개 모션${isFixture ? ' · 합성 검증 데이터' : ''}`;
  $('drop-note').classList.add('hidden');
  displayComponents(manifest,{geometry:geometryEvidence,assembly:candidateAssessment});
  materialPreviews.refresh();refreshPhysicsPanel();refreshKeyframePanel();
  refreshBones(); refreshMotions();
  $('root-bone').value=controller.rootMotionNode?.uuid??'';
  for (const b of controller.bones) {
    const marker = new THREE.Mesh(new THREE.SphereGeometry(markerSize, 6, 6), new THREE.MeshBasicMaterial({ color:'#a4d8c1', depthTest:false }));
    marker.userData.bone = b; marker.renderOrder = 10; boneMarkers.add(marker);
  }
  boneMarkers.visible = helper.visible;
  // Springs are explicit, except for the clearly labelled diagnostic fixture.
  for (const name of manifest?.rig?.secondaryBones ?? []) {
    const b = controller.bones.find(b=>b.name===name); if (b) controller.physicsBones.add(b.uuid);
  }
  $('speed').dispatchEvent(new Event('input'));
  controller.loop = $('loop').checked;
  const idle = manifest?.animations?.find(m=>m.category==='idle');
  const idleIndex = idle ? clips.findIndex(c=>c.name===idle.name || c.name===idle.clip) : -1;
  chooseClip(clips.length ? Math.max(0,idleIndex) : -1);
  fit(); diagnostic.loads++;
  const readyMessage=duplicates.length ? '뼈 이름 중복: 모션·포즈 연결을 검증해 주세요.' : `불러오기 완료 · ${controller.bones.length}개 관절 / ${clips.length}개 모션`;
  status(deferReady?'모델을 화면에 준비하는 중…':readyMessage);
  return readyMessage;
}
function fit(all=false) {
  if (!controller) return;
  controller.root.updateMatrixWorld(true);controller.root.traverse(n=>{if(n.isSkinnedMesh){n.skeleton.update();n.computeBoundingBox();}});
  const box = modelFocusBounds(controller.root,{all}), center = box.getCenter(new THREE.Vector3());
  if(box.isEmpty())return;
  const radius=Math.max(.01,box.getSize(new THREE.Vector3()).length()/2),halfFov=Math.min(THREE.MathUtils.degToRad(camera.fov)/2,Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov)/2)*camera.aspect)),distance=radius/Math.sin(halfFov)*1.15;
  orbit.maxDistance=Math.max(50,distance*4);orbit.target.copy(center); camera.position.copy(center).add(new THREE.Vector3(3,1.6,4).normalize().multiplyScalar(distance)); camera.near=.01; camera.far=Math.max(1000,distance+radius*4); camera.updateProjectionMatrix(); orbit.update();
}
function refreshBones() {
  const bones = controller?.bones ?? [], query = $('bone-filter').value.toLowerCase();
  const rootSelection = $('root-bone').value;
  $('bone-list').innerHTML = '<option value="">관절 선택</option>' + bones.filter(b=>b.name.toLowerCase().includes(query)).map(b=>`<option value="${b.uuid}">${escapeText(b.name)}</option>`).join('');
  $('root-bone').innerHTML = '<option value="">루트 노드 선택</option>' + (controller?.transforms??[]).filter(n=>n.name&&!n.isMesh).map(b=>`<option value="${b.uuid}">${escapeText(b.name)}</option>`).join('');
  $('root-bone').value = rootSelection;
  if (selected) $('bone-list').value = selected.uuid;
}
function refreshMotions() {
  if(controller)$('view-detail').textContent=`${controller.bones.length}개 관절 · ${controller.clips.length}개 모션${currentManifest?.source?.engine==='fixture'?' · 합성 검증 데이터':''}`;
  const query = $('motion-filter').value.toLowerCase();
  $('motions').innerHTML = (controller?.clips ?? []).map((c,i)=>({c,i})).filter(({c})=>c.name.toLowerCase().includes(query)).map(({c,i})=>`<button class="motion ${controller.clip===c?'active':''}" data-index="${i}">${escapeText(c.name || '이름 없는 모션')}<br><span class="muted small">${c.userData?.association==='source-reference'?'원본 참조 · ':c.userData?.association==='compatible-binding-paths'?'호환 경로 · ':''}${c.duration.toFixed(2)} s · ${c.userData?.deferred&&!c.userData.loaded?'선택 시 읽기':c.tracks.length+' tracks'}${c.userData?.companions?.length?' · 함께 재생 '+c.userData.companions.length:''}</span></button>`).join('');
  $('motion-count').textContent = `모션 ${controller?.clips.length ?? 0}개`;
  $('motions').querySelectorAll('button').forEach(b=>b.onclick=()=>chooseClip(Number(b.dataset.index)));
}
const motionPlayback=createMotionPlayback({
  current:()=>controller,
  companionsEnabled:()=>$('motion-companions')?.checked!==false,
  onLoading:()=>{$('clip-name').textContent='선택한 모션을 읽는 중…';},
  onError:fail,
  onSelected:target=>{
    refreshPhysicsClip();refreshKeyframePanel();
  $('timeline').disabled = !target.clip; $('timeline').max = String(target.clip?.duration ?? 1);
  ['play','frame-back','frame-next'].forEach(id=>$(id).disabled=!target.clip);
  $('clip-name').textContent = (target.clip?.name ?? '모션 없음')+(target.clip?.userData?.companionsApplied?.length?' + '+target.clip.userData.companionsApplied.join(', '):'')+(target.clip?.userData?.companionsSkipped?.length?' (함께 재생 제외 '+target.clip.userData.companionsSkipped.length+')':''); refreshMotions();
  },
});
function chooseClip(index) { return motionPlayback.choose(index); }
function selectBone(uuid) {
  studioLight.edit(false);
  selected = controller?.bones.find(b=>b.uuid===uuid); transform.detach();
  if (pivot) scene.remove(pivot); pivot = null;
  $('bone-list').value = uuid;
  if (!selected) return;
  window.dispatchEvent(new CustomEvent('studio-bone-selected'));
  const q = controller.offsets.get(selected.uuid) ?? new THREE.Quaternion(), e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  ['x','y','z'].forEach(a=>$('rot-'+a).value=THREE.MathUtils.radToDeg(e[a]).toFixed(1));
  pivot = new THREE.Object3D(); scene.add(pivot); syncPivot(); transform.attach(pivot);
}
function syncPivot() { if (pivot && selected && !dragging) { selected.getWorldPosition(pivot.position); selected.getWorldQuaternion(pivot.quaternion); } }
transform.addEventListener('mouseDown', () => { if (!selected) return; dragging=true; beforeGizmo={ world:selected.getWorldQuaternion(new THREE.Quaternion()), offset:(controller.offsets.get(selected.uuid)??new THREE.Quaternion()).clone() }; });
transform.addEventListener('objectChange', () => {
  if (!dragging || !selected || !beforeGizmo) return;
  const delta = beforeGizmo.world.clone().invert().multiply(pivot.quaternion);
  const offset = beforeGizmo.offset.clone().multiply(delta); controller.offsets.set(selected.uuid, offset);
  const e=new THREE.Euler().setFromQuaternion(offset,'XYZ'); ['x','y','z'].forEach(a=>$('rot-'+a).value=THREE.MathUtils.radToDeg(e[a]).toFixed(1));
});
transform.addEventListener('mouseUp',()=>{ dragging=false; beforeGizmo=null; });
async function sha(bytes) { const digest=await crypto.subtle.digest('SHA-256',bytes); return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join(''); }
async function loadFiles(input, mode='character',savedEntry=null,appearanceState=null) {
  const loadingOperation=modelLoads.begin(mode);
  libraryChanged();
  const token=mode==='motion'?assetToken:++assetToken,targetRoot=controller?.root;
  let expandedFiles,operationBudget,completed=false,readyMessage;
  try {
    const system=await window.desktop?.resourceState?.()??{totalMemory:(navigator.deviceMemory??4)*1024**3};
    const limits=loadLimits(system,renderer.capabilities.maxTextureSize),sources=[...input],declared=sources.reduce((n,f)=>n+(f.data?.byteLength??f.size??0),0);
    const budget=new LoadBudget(limits,{input:declared,retained:controller?.root._studioLoadBudget?.state().estimatedResidentBytes??0});
    operationBudget=budget;
    let files=new Map(),manifest=null,actual=0;for(const f of sources){const data=f.data instanceof Uint8Array?f.data:new Uint8Array(await f.arrayBuffer());actual+=data.byteLength;if(actual>limits.maxInputBytes)throw Error('메모리 보호: 입력 파일이 작업 예산을 초과합니다.');files.set(f.webkitRelativePath||f.name,data);}
    budget.input=actual;budget.check();
    const originalFiles=[...files].map(([name,data])=>({name,data}));
    const pack=[...files.keys()].find(n=>/\.charpack$/i.test(n));
    if(pack) { const result=unpack(files.get(pack),{lazy:true,maxMaterializedBytes:limits.maxInflatedBytes,onMaterialize:bytes=>budget.inflated(bytes)});
      // Refuse before inflation when projected renderer memory would exhaust the system.
      // Lazily read motion folders are excluded: they inflate only when a clip is chosen.
      const lazyDirs=[...new Set((result.manifest.animations??[]).filter(a=>a.lazy&&a.file?.includes('/')).map(a=>a.file.slice(0,a.file.lastIndexOf('/')+1)))];let eager=0;
      for(const [name,row] of result.files.directory.rows)if(!lazyDirs.some(dir=>name.startsWith(dir)))eager+=row.length;
      assertPackageMemory(eager,limits,budget.retained);
      files=result.files;expandedFiles=files; manifest=result.manifest; }
    if(savedEntry&&mode!=='motion'){manifest={...manifest,character:{id:savedEntry.id,...manifest?.character,name:savedEntry.name},source:{engine:savedEntry.engine,...manifest?.source,game:savedEntry.game||manifest?.source?.game,libraryId:savedEntry.id,originalImportJob:manifest?.source?.importJob,importJob:undefined}};}
    if(manifest?.kind==='deferred-motions'&&mode!=='motion')throw Error('모션 전용 목록입니다. 캐릭터를 연 뒤 모션 파일 추가로 연결하세요.');
    const model=manifest?.model ?? [...files.keys()].find(n=>/\.(glb|gltf|fbx)$/i.test(n));
    if(!model) throw new Error('모델 파일(GLB/glTF/FBX) 또는 .charpack을 선택하세요.');
    modelLoads.advance(loadingOperation,'decoding');
    if(mode==='motion'&&manifest?.animations?.length&&manifest.animations.every(m=>m.lazy===true)){
      modelLoads.advance(loadingOperation,'applying');
      if(controller?.root!==targetRoot)throw Error('모델이 바뀌어 모션을 적용하지 않았습니다.');const clips=deferredMotions(manifest.animations,files,name=>parseAsset(name,files,budget,{appearance:false}),disposeRoot),count=appendClips(clips);if(count&&currentSnapshot)currentSnapshot.motionBundles.push(originalFiles);completed=true;return{assemblyStatus:'motion-list-ready-deferred'};
    }
    const parsed=await parseAsset(model,files,budget,{appearance:mode!=='motion'});
    for(const [i,clip] of parsed.clips.entries()){const source=manifest?.animations?.find(m=>m.file===model&&m.clip===i)?.source;if(source)clip.userData={...clip.userData,sourceKey:source+'#'+clip.name,association:manifest.animations.find(m=>m.file===model&&m.clip===i)?.association};}
    if(mode==='motion') {
      modelLoads.advance(loadingOperation,'applying');
      try { if(controller?.root!==targetRoot)throw new Error('모델이 바뀌어 모션을 적용하지 않았습니다.');const clips=await collectPackageClips({parsed,model,motions:manifest?.animations??[],parse:name=>parseAsset(name,files,budget,{appearance:false}),dispose:disposeRoot});
        const count=clips.length||!savedEntry?.allowEmptyMotion?appendClips(clips):0;if(count&&currentSnapshot)currentSnapshot.motionBundles.push(originalFiles);
      } finally { disposeRoot(parsed.root); }
    } else {
      try {
        const clips=await collectPackageClips({parsed,model,motions:manifest?.animations??[],parse:name=>parseAsset(name,files,budget,{appearance:false}),dispose:disposeRoot});
        const identity=await sha(files.get(model));
        if(token!==assetToken)throw Error('새 요청으로 취소된 모델입니다.');
        modelLoads.advance(loadingOperation,'preparing');
        readyMessage=install(parsed.root,clips,manifest,model,identity,appearanceState,true);
        // Compile programs and upload textures before the model is first drawn (no single long frozen frame).
        {const wrapper=controller.root;wrapper.userData.studioFirstFramePrep=await prepareFirstFrame({renderer,scene,camera,model:wrapper,target:studioRendering.linearTarget,current:()=>controller?.root===wrapper});}
        if(files.has('source-postprocessing.json')){try{studioRendering.setSourceEvidence(JSON.parse(new TextDecoder().decode(files.get('source-postprocessing.json'))));}catch{studioRendering.setSourceEvidence({});}}currentSnapshot={id:savedEntry?.id??null,name:savedEntry?.name??manifest?.character?.name??model,game:savedEntry?.game??manifest?.source?.game??'',engine:manifest?.source?.engine??'other',assemblyStatus:manifest?.extraction?.assemblyStatus,model:originalFiles,motionBundles:[]};
      } catch(error) { disposeRoot(parsed.root); throw error; }
    }
    completed=true;return {assemblyStatus:manifest?.extraction?.assemblyStatus??'unverified'};
  } catch(e) { fail(e); throw e; } finally {
    try { expandedFiles?.releaseAll();if(completed)operationBudget?.settle(); }
    catch(error) { completed=false;fail(error);throw error; }
    finally { modelLoads.finish(loadingOperation,{completed});libraryChanged();if(completed&&readyMessage)status(readyMessage); }
  }
}
function appendClips(clips) {
  const count=appendModelClips(controller,clips);
  refreshMotions();status(`모션 ${count}개 추가 완료`);return count;
}
function download(name,bytes,type='application/json') { const url=URL.createObjectURL(new Blob([bytes],{type})); const a=document.createElement('a'); a.href=url; a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000); }
function poseData() { if(!controller) throw new Error('캐릭터를 먼저 불러오세요.'); if(new Set(controller.bones.map(b=>b.name)).size!==controller.bones.length)throw new Error('중복된 뼈 이름이 있어 포즈를 저장할 수 없습니다. 추출 단계에서 이름을 정리해 주세요.'); return {version:1,characterKey:keyId,bones:Object.fromEntries(controller.bones.filter(b=>controller.offsets.has(b.uuid)).map(b=>[b.name,controller.offsets.get(b.uuid).toArray()]))}; }
function applyPose(pose) { validatePose(pose,keyId,controller?.bones.map(b=>b.name)??[]); controller.offsets.clear(); for(const [name,q] of Object.entries(pose.bones)) { const b=controller.bones.find(b=>b.name===name); controller.offsets.set(b.uuid,new THREE.Quaternion(...q).normalize()); } controller.evaluate(0); if(selected) selectBone(selected.uuid); }
async function chooseFiles(mode) {
  importMode=mode;
  if(window.desktop) { try { const files=await window.desktop.chooseFiles(); if(files.length) await loadFiles(files,mode); } catch(e) {fail(e);} }
  else { $('file-input').value=''; $('file-input').click(); }
}
$('open').onclick=()=>chooseFiles('character'); $('add-motion').onclick=()=>chooseFiles('motion');
$('file-input').onchange=e=>loadFiles(e.target.files,importMode).catch(()=>{});
function closeCurrentModel(){++assetToken;clearModel();currentSnapshot=null;currentManifest=null;keyId='';modelMotions.refresh();modelPostprocessing.refresh();modelBlenderExport.refresh();materialPreviews.refresh();refreshPhysicsPanel();refreshKeyframePanel();refreshBones();refreshMotions();$('character-name').textContent='캐릭터를 불러오세요';$('view-title').textContent='새로운 캐릭터 작업 공간';$('view-detail').textContent='';$('source').textContent='모델이 닫혔습니다.';$('drop-note').classList.remove('hidden');libraryChanged();status('모델 자원을 해제했습니다.');}
$('close-model').onclick=closeCurrentModel;
$('sample').onclick=()=>{const {root,clips}=makeFixture();install(root,clips,{character:{id:'diagnostic',name:'진단용 마네킹'},source:{engine:'fixture'},rig:{secondaryBones:['Rig_Hair']}},'진단용 마네킹','fixture-v1');};
$('fit').onclick=()=>fit();$('fit-all').onclick=()=>fit(true); $('bone-filter').oninput=refreshBones; $('motion-filter').oninput=refreshMotions;$('motion-companions').onchange=()=>{const c=controller?.clip;if(!c?.userData?.deferred)return;const i=controller.clips.indexOf(c);releaseDeferredMotion(controller);chooseClip(i);};
$('bone-list').onchange=e=>selectBone(e.target.value);
$('show-bones').onchange=e=>{if(helper)helper.visible=e.target.checked;boneMarkers.visible=e.target.checked;};
$('show-grid').onchange=e=>grid.visible=e.target.checked;
$('play').onclick=()=>{if(controller)controller.playing=!controller.playing;};
$('timeline').oninput=e=>controller?.seek(Number(e.target.value));
for(const [id,delta] of [['frame-back',-1/30],['frame-next',1/30]]) $(id).onclick=()=>{if(controller){controller.playing=false;controller.seek(controller.time+delta);}};
$('speed').oninput=e=>{const v=Number(e.target.value);if(controller)controller.speed=v;$('speed-value').textContent=v.toFixed(2)+'×';};
$('loop').onchange=e=>{if(controller){const playing=controller.playing,time=controller.time,index=controller.clips.indexOf(controller.clip);controller.loop=e.target.checked;controller.selectClip(index);controller.seek(time);controller.playing=playing;}};
$('in-place').onchange=e=>{if(controller){controller.inPlace=e.target.checked;controller.evaluate(0);}};
$('root-bone').onchange=e=>{if(controller){controller.rootMotionNode=controller.transforms.find(n=>n.uuid===e.target.value)??null;controller.evaluate(0);}};
// Secondary motion comes only from the model's original physics settings (source-secondary-physics.json).
// The strength slider scales the simulated rotation (1× = original settings approximation, 0-2×).
// Chains the current clip animates itself keep their keyframes (keyed-chains.js).
function refreshPhysicsClip(){const p=controller?.secondaryPhysics;if(!p?.chains?.length||!controller?.clip){$('physics-clip').textContent='';return;}const keyed=p.keyed.size;$('physics-clip').textContent=`현재 모션: 물리 ${p.chains.length-keyed}개 사슬 · 원본 키프레임 우선 ${keyed}개 사슬`;}
function refreshPhysicsPanel(){refreshPhysicsClip();const p=controller?.secondaryPhysics,has=!!p?.chains?.length;$('physics').disabled=!has;$('strength').disabled=!has||!$('physics').checked;
 if(has){p.setScale(Number($('strength').value));p.setEnabled($('physics').checked);$('physics-note').textContent=`원본 설정(${[...new Set(p.chains.map(c=>c.source?.split('/').pop()).filter(Boolean))].join(', ')||'애니메이션 블루프린트 노드'})의 사슬 ${p.summary.chains}개·관절 ${p.summary.bones}개·충돌 캡슐 ${p.summary.capsules}개를 쓴 근사입니다. 1×가 원본 값입니다. 모션에 직접 키프레임이 있는 사슬은 물리를 끄고 키프레임을 그대로 씁니다. 게임의 수정 계산·실행 중 입력은 재현하지 않습니다.`;}
 else $('physics-note').textContent=controller?'이 모델에는 읽을 수 있는 원본 흔들림 설정이 없습니다(현재 Unreal KawaiiPhysics 설정만 지원).':'모델을 불러오면 원본 흔들림 설정이 있는지 확인합니다.';}
$('strength').oninput=e=>{const v=Number(e.target.value);controller?.secondaryPhysics?.setScale(v);$('strength-value').textContent=v.toFixed(2)+'×';};
$('physics').onchange=e=>{controller?.secondaryPhysics?.setEnabled(e.target.checked);$('strength').disabled=!controller?.secondaryPhysics?.chains?.length||!e.target.checked;};
// Keyframe sway scale: exaggerates the clip's own rotation keys for bones the user checks
// (keyframe-scale.js). Independent of the physics switch. Checked bones are kept per model;
// the original physics chain bones start checked. 1x leaves the clip unchanged.
const keyframeSelections=new Map(),keyframeStorage=()=>'characterStudio.keyframeScale.v1.'+keyId;
function keyframeSelection(){if(keyframeSelections.has(keyId))return keyframeSelections.get(keyId);let keys=null;
 try{const stored=JSON.parse(localStorage.getItem(keyframeStorage())??'null');if(Array.isArray(stored))keys=stored.filter(k=>typeof k==='string');}catch{}
 keys??=(controller?.secondaryPhysics?.chains??[]).flatMap(c=>c.items.filter(i=>!i.dummy).map(i=>boneKey(i.name)));
 const set=new Set(keys);keyframeSelections.set(keyId,set);return set;}
function refreshKeyframePanel(){const k=controller?.keyframeScale,list=$('keyframe-bones');list.replaceChildren();$('keyframe-strength').disabled=!k;$('keyframe-search').disabled=!k;
 if(!k){$('keyframe-note').textContent='모델을 불러오면 현재 모션에서 회전하는 관절을 보여 줍니다.';return;}
 const selected=keyframeSelection();k.setSelected(selected);k.setScale(Number($('keyframe-strength').value));
 const rows=k.rotating(),query=$('keyframe-search').value.trim().toLowerCase(),shown=rows.filter(r=>!query||r.name.toLowerCase().includes(query));
 for(const r of shown){const label=document.createElement('label');label.className='bone-check';const box=document.createElement('input');box.type='checkbox';box.checked=selected.has(r.key);
  box.onchange=()=>{if(box.checked)selected.add(r.key);else selected.delete(r.key);try{localStorage.setItem(keyframeStorage(),JSON.stringify([...selected]));}catch{}k.setSelected(selected);controller.evaluate(0);noteKeyframes(rows,selected);};
  const name=document.createElement('span');name.textContent=r.name;const deg=document.createElement('span');deg.className='deg';deg.textContent=r.degrees.toFixed(1)+'°';label.append(box,name,deg);list.append(label);}
 noteKeyframes(rows,selected);}
function noteKeyframes(rows,selected){$('keyframe-note').textContent=!controller?.clip?'모션을 선택하면 그 모션에서 회전하는 관절이 표시됩니다.':rows.length?`현재 모션에서 회전하는 관절 ${rows.length}개 중 ${rows.filter(r=>selected.has(r.key)).length}개 선택. 체크한 관절의 원본 회전 키를 모션 평균 자세 기준으로 배율 조정합니다(1× = 원본). 물리 스위치와 무관하며 체크는 모델별로 유지됩니다.`:'현재 모션에는 1° 이상 회전하는 관절 키가 없습니다.';}
$('keyframe-strength').oninput=e=>{const v=Number(e.target.value);controller?.keyframeScale?.setScale(v);$('keyframe-strength-value').textContent=v.toFixed(2)+'×';controller?.evaluate(0);};
$('keyframe-search').oninput=()=>refreshKeyframePanel();
for(const a of ['x','y','z']) $('rot-'+a).oninput=()=>{const xyz=['x','y','z'].map(axis=>Number($('rot-'+axis).value));if(xyz.every(Number.isFinite))controller?.setOffset(selected,xyz);};
$('reset-bone').onclick=()=>{if(selected){controller.offsets.delete(selected.uuid);controller.evaluate(0);selectBone(selected.uuid);}};
$('reset-pose').onclick=()=>{controller?.resetPose();if(selected)selectBone(selected.uuid);};
$('save-pose').onclick=()=>{try{download('character-pose.json',JSON.stringify(poseData(),null,2));status('포즈 오프셋 저장 완료');}catch(e){fail(e);}};
$('load-pose').onclick=()=>{if(!controller){status('캐릭터를 먼저 불러오세요.',true);return;}$('pose-input').value='';$('pose-input').click();};
$('pose-input').onchange=async e=>{try{if(e.target.files[0]){applyPose(JSON.parse(await e.target.files[0].text()));status('포즈 불러오기 완료');}}catch(e){fail(e);}};
window.addEventListener('dragover',e=>e.preventDefault());window.addEventListener('drop',e=>{e.preventDefault();loadFiles(e.dataTransfer.files).catch(()=>{});});
const ray=new THREE.Raycaster(),mouse=new THREE.Vector2();let pointerStart;
renderer.domElement.addEventListener('pointerdown',e=>{pointerStart=[e.clientX,e.clientY];});
renderer.domElement.addEventListener('pointerup',e=>{if(!boneMarkers.visible||transform.axis||!pointerStart||Math.hypot(e.clientX-pointerStart[0],e.clientY-pointerStart[1])>4)return;const rect=renderer.domElement.getBoundingClientRect();mouse.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);ray.setFromCamera(mouse,camera);const hit=ray.intersectObjects(boneMarkers.children)[0];if(hit)selectBone(hit.object.userData.bone.uuid);});
function resizeViewport(){const r=$('viewport').getBoundingClientRect();if(!r.width||!r.height)return;renderer.setSize(r.width,r.height);studioRendering.resize();camera.aspect=r.width/r.height;camera.updateProjectionMatrix();}
const viewportObserver=new ResizeObserver(resizeViewport);viewportObserver.observe($('viewport'));
let previous=performance.now(),animationHandle,renderingStopped=false;
function frame(now) {
  if(renderingStopped)return;
  const dt=Math.min((now-previous)/1000,.05);previous=now;
  if(controller){controller.update(dt);syncPivot();for(const marker of boneMarkers.children)marker.userData.bone.getWorldPosition(marker.position);$('timeline').value=controller.time;$('time-label').textContent=`${controller.time.toFixed(2)} / ${(controller.clip?.duration??0).toFixed(2)} s`;$('play').textContent=controller.playing?'Ⅱ 일시정지':'▶ 재생';}
  updateSourceMatcapTime(controller?.root,controller?.time??0);
  meshParts.apply();cameraKeys.update(dt);orbit.update();studioRendering.render();diagnostic.renderFrames++;animationHandle=requestAnimationFrame(frame);
}
animationHandle=requestAnimationFrame(frame);
window.addEventListener('pagehide',()=>{renderingStopped=true;cancelAnimationFrame(animationHandle);viewportObserver.disconnect();studioRendering.dispose();},{once:true});
if(window.desktop) $('status').textContent = '게임 폴더에서 외형을 찾거나 저장한 모델을 여세요.';
if(window.desktop?.initialFiles) window.desktop.initialFiles().then(files=>files.length?loadFiles(files):undefined).catch(fail);
installLibrary(loadFiles,{
  current:()=>currentSnapshot?{...currentSnapshot,identity:controller?.root.uuid,clipCount:controller?.clips.length??0,busy:modelLoads.busy}:null,
  onSaved:(entry,identity)=>{if(currentSnapshot&&controller?.root.uuid===identity){currentSnapshot.id=entry.id;currentSnapshot.name=entry.name;currentSnapshot.game=entry.game;}},
  appearance:{
    available:()=>!!(controller?.bodyPreview || controller?.appearanceColors),
    export:async name=>{
      const rig=controller;
      const {exportAppearanceGlb}=await import('./core/appearance-export.js');
      if(controller!==rig)throw Error('모델이 바뀌었습니다. 외형을 다시 선택하세요.');
      // The outer group only centers and scales the model for the viewer.
      return exportAppearanceGlb(rig,name,rig.root.children[0]);
    },
  },
});
modelBlenderExport=installModelBlenderExport({current:()=>({manifest:currentManifest})});
installGameImports(loadFiles);
let wardrobeModel;
installWardrobe(async (files, {rootId, base, bodyPreset}) => {
  const sameBase = wardrobeModel && wardrobeModel.model === controller?.root.uuid && wardrobeModel.rootId === rootId && wardrobeModel.base === base;
  const keepBody = sameBase && (!bodyPreset || wardrobeModel.bodyPreset === bodyPreset);
  const preview = keepBody ? controller.bodyPreview : null;
  const bodyState = preview?.guard.status === 'verified' ? { enabled: preview.enabled, values: preview.values } : null;
  const colorState = sameBase ? controller.appearanceColors?.values : null;
  await loadFiles(files, 'character', null, { body: bodyState, colors: colorState });
  wardrobeModel = { rootId, base, bodyPreset, model: controller.root.uuid };
});
installGuide();
installSidebar();
installWorkspaceUI({onLayoutChange:resizeViewport});
// Only enabled for an explicitly requested harness session, never normal production use.
function geometryStats() { let meshes=0,skinnedMeshes=0,vertices=0;controller?.root.traverse(n=>{if(n.isMesh&&!n.userData.studioOutline){meshes++;vertices+=n.geometry?.attributes.position?.count??0;if(n.isSkinnedMesh)skinnedMeshes++;}});return{meshes,skinnedMeshes,vertices}; }
function meshDiagnostics(){const rows=[];if(!controller)return rows;controller.root.updateMatrixWorld(true);const inverse=controller.root.matrixWorld.clone().invert();controller.root.traverse(n=>{if(!n.isMesh||n.userData.studioOutline)return;if(n.isSkinnedMesh){n.skeleton.update();n.computeBoundingBox();}else n.geometry.computeBoundingBox();const box=(n.isSkinnedMesh?n.boundingBox:n.geometry.boundingBox).clone().applyMatrix4(n.matrixWorld).applyMatrix4(inverse);n.geometry.computeBoundingBox();const pos=n.geometry.attributes.position,idx=n.geometry.index;let degenerate=0,totalArea=0;const count=idx?.count??pos.count;for(let i=0;i+2<count;i+=3){const a=new THREE.Vector3().fromBufferAttribute(pos,idx?idx.getX(i):i),b=new THREE.Vector3().fromBufferAttribute(pos,idx?idx.getX(i+1):i+1),c=new THREE.Vector3().fromBufferAttribute(pos,idx?idx.getX(i+2):i+2);const area=b.sub(a).cross(c.sub(a)).length()/2;if(area<1e-12)degenerate++;totalArea+=area;}rows.push({name:n.name,triangles:count/3,degenerate,totalArea,baseMin:n.geometry.boundingBox.min.toArray(),baseMax:n.geometry.boundingBox.max.toArray(),bindMatrix:n.bindMatrix?.elements,min:box.min.toArray(),max:box.max.toArray(),frustumCulled:n.frustumCulled,visible:n.visible,effectiveVisible:(()=>{for(let p=n;p;p=p.parent)if(!p.visible)return false;return true;})(),morphs:n.morphTargetInfluences,vertices:n.geometry.attributes.position.count,indices:n.geometry.index?.count,groups:n.geometry.groups,materials:[].concat(n.material??[]).map(m=>({name:m.name,visible:m.visible,colorWrite:m.colorWrite,depthWrite:m.depthWrite,side:m.side,opacity:m.opacity,transparent:m.transparent}))});});return rows;}
if(new URLSearchParams(location.search).get('harness')==='1') {
 geometryResidencyAudit=createGeometryResidencyAudit(scene,()=>renderer.info.memory);
 window.__studio={
  closeModel:closeCurrentModel,
  resourceDiagnostics:()=>({...renderer.info.memory}),
  geometryResidencyDiagnostics:label=>geometryResidencyAudit.capture(label),
  stopAutomaticRendering:()=>{renderingStopped=true;cancelAnimationFrame(animationHandle);return renderer.info.render.frame;},
  loadBudget:()=>controller?.root._studioLoadBudget?.state()??null,
  firstFramePrep:()=>controller?.root.userData.studioFirstFramePrep??null,
  rendering:()=>studioRendering.state(),postProcessing:()=>studioRendering.postState(),sourcePostProcessing:()=>studioRendering.sourceEvidence(),setPostProcessing:patch=>studioRendering.setPost(patch),
  shadows:()=>studioShadows.state(),
  setRendering:(intensity,exposure)=>studioRendering.set(intensity,exposure),
  textureQuality:()=>{const rows=[],seen=new Set();controller?.root.traverse(n=>{for(const m of [].concat(n.material??[]))for(const [role,t] of Object.entries(m)){if(!t?.isTexture||seen.has(t))continue;seen.add(t);rows.push({material:m.name,role,width:t.image?.width,height:t.image?.height,colorSpace:t.colorSpace,channel:t.channel,anisotropy:t.anisotropy});}});return rows;},
  load:async(name,bytes)=>loadFiles([{name,data:new Uint8Array(bytes)}]),
  motionResidency:()=>({deferred:controller?.clips.filter(c=>c.userData?.deferred).length??0,loaded:controller?.clips.filter(c=>c.userData?.deferred&&c.userData.loaded).length??0,tracks:controller?.clips.filter(c=>c.userData?.deferred).reduce((n,c)=>n+c.tracks.length,0)??0}),
  loadMotion:async(name,bytes)=>loadFiles([{name,data:new Uint8Array(bytes)}],'motion'),
  // Runtime surface programs per material; `patch` (e.g. {studioOcclusionEnabled:0}) sets compiled uniforms for comparison.
  runtimeSurfaceDiagnostics:patch=>{const rows=[];controller?.root.traverse(n=>{if(!n.isMesh)return;for(const m of [].concat(n.material??[])){const c=m.userData?.studioRuntimeCompiled;if(!c)continue;const u=m.studioSurfaceUniforms;if(patch&&u)for(const [k,v] of Object.entries(patch))if(u[k]&&typeof v==='number')u[k].value=v;rows.push({mesh:n.name,material:m.name,roles:c.roles,occlusion:!!c.occlusion,samplers:c.samplers.length,staticMapReleased:!!m.userData.studioStaticMapReleased,uniforms:Object.fromEntries(['studioBaseColorEnabled','studioOcclusionEnabled'].map(k=>[k,u?.[k]?.value??null]))});}});return rows;},
  morphDiagnostics:()=>{const rows=[];controller?.root.traverse(n=>{if(n.isMesh&&!n.userData.studioOutline&&n.morphTargetInfluences)rows.push({name:n.name,sourceFramePath:n.userData.studioSourceMorphs?.sourceFramePath,channels:n.morphTargetDictionary,values:[...n.morphTargetInfluences]});});return rows;},
  candidateGeometryDiagnostics:()=>controller?.root.userData.studioCandidateGeometry??null,
  candidateAssemblyDiagnostics:()=>controller?.root.userData.studioCandidateAssessment??null,
  sourceBindingEvidenceDiagnostics:()=>({skins:controller?.root.userData.studioSourceSkinBindingEvidence??null,vertices:controller?.root.userData.studioVertexCorrespondence??null}),
  transformDiagnostics:()=>controller?.transforms.map(n=>({name:n.name,type:n.type,parent:n.parent?.name,p:n.position.toArray(),q:n.quaternion.toArray(),s:n.scale.toArray()})),
  snapshot:()=>({loaded:!!controller,geometry:geometryStats(),bones:controller?.bones.map(b=>({name:b.name,q:b.quaternion.toArray(),p:b.position.toArray()}))??[],clips:controller?.clips.map(c=>({name:c.name,duration:c.duration}))??[],time:controller?.time,speed:controller?.speed,playing:controller?.playing,engine:currentManifest?.source?.engine,game:currentManifest?.source?.game,diagnostic:structuredClone(diagnostic),physics:controller?{...controller.physics,count:controller.physicsBones.size}:null,render:renderer.info.render}),
  advance:dt=>{controller?.update(dt);return controller?.time;},
  pause:()=>{if(controller)controller.playing=false;},
  play:()=>{if(controller)controller.playing=true;},
  seek:t=>controller?.seek(t),selectClip:chooseClip,selectBone:name=>selectBone(controller?.bones.find(b=>b.name===name)?.uuid),
  setSpeed:v=>{controller.speed=v;},setOffset:(name,xyz)=>controller.setOffset(controller.bones.find(b=>b.name===name),xyz),
  pose:poseData,applyPose,resetPose:()=>controller?.resetPose(),
  physics:(names,values)=>{controller.physicsBones=new Set(controller.bones.filter(b=>names.includes(b.name)).map(b=>b.uuid));Object.assign(controller.physics,values);controller.springs.clear();},
  inPlace:enabled=>{controller.inPlace=enabled;controller.evaluate(0);},rootMotion:()=>controller.rootMotionNode?.getWorldPosition(new THREE.Vector3()).toArray(),
  modelVisible:enabled=>{if(controller)controller.root.visible=enabled;},
  renderContexts:()=>meshParts.contexts(),setRenderContext:(group,state)=>meshParts.selectContext(group,state),
  diagnosticMeshVisibility:(pattern)=>{controller?.root.traverse(n=>{if(n.isMesh)n.visible=!pattern||new RegExp(pattern).test(n.name);});},
  diagnosticMaterialSide:side=>{controller?.root.traverse(n=>[].concat(n.material??[]).forEach(m=>{m.side=side;m.needsUpdate=true;}));},
  cameraDiagnostics:()=>{const box=modelFocusBounds(controller.root,{all:true}),corners=[];for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z])corners.push(new THREE.Vector3(x,y,z).project(camera).toArray());return{position:camera.position.toArray(),target:orbit.target.toArray(),corners,far:camera.far};},
  sourcePoseDiagnostics:()=>{const rows=[];controller?.root.traverse(n=>{if(n.userData.sourcePrefabPose)rows.push(n.userData.sourcePrefabPose);});return rows;},
  screenshot:()=>renderer.domElement.toDataURL('image/png')
  ,lighting:()=>studioLight.state(),lightScreen:()=>studioLight.projecting(),meshDiagnostics,parts:()=>meshParts.snapshot(),
  modularPose:()=>({totalJoints:controller?.allBones.length,controls:controller?.bones.length,groups:[...(controller?.poseFollowers??[])].map(([uuid,nodes])=>{const source=controller.allBones.find(n=>n.uuid===uuid);return {source:source.name,q:source.quaternion.toArray(),p:source.position.toArray(),parts:nodes.map(n=>({name:n.name,q:n.quaternion.toArray(),p:n.position.toArray()}))};})}),
  shaderDiagnostics:()=>renderer.info.programs.map(p=>({runnable:p.diagnostics?.runnable!==false,log:p.diagnostics?.programLog??''})),
  opacityDiagnostics:()=>sourceOpacityMaterials(controller?.root).map(m=>({name:m.name,selected:m.studioOpacitySelection,available:m.studioOpacityContext.config.candidates.map(c=>c.id),selectorUniforms:m.studioOpacityContext.config.selectorUniforms,transparent:m.transparent,opacity:m.opacity,alphaTest:m.alphaTest,loadedCandidates:[0,1].filter(i=>m['studioOpacityCandidateMap'+i]).length})),
  matcapDiagnostics:()=>sourceMatcapMaterials(controller?.root).map(m=>({name:m.name,enabled:!!m.studioMatcapEnabled,loaded:!!m.studioMatcapSelector,compiled:!!m.studioMatcapUniforms,regions:m.studioMatcapContext.config.layers.map(l=>l.region),time:m.studioMatcapUniforms?.studioMatcapTime?.value,source:m.studioMatcapContext.config})),
  renderOnce:()=>{studioRendering.render();return renderer.info.render.frame;},
  // Harness-only: linear HDR readback (no tone mapping) per visible mesh, to locate NaN/Inf/extreme shading.
  hdrDiagnostics:(limit=8)=>{if(!controller)return null;const size=renderer.getDrawingBufferSize(new THREE.Vector2()),w=Math.max(1,Math.floor(size.x/2)),h=Math.max(1,Math.floor(size.y/2));const target=new THREE.WebGLRenderTarget(w,h,{type:THREE.FloatType});const data=new Float32Array(w*h*4),tone=renderer.toneMapping,meshes=[];controller.root.traverse(n=>{if(n.isMesh&&n.visible)meshes.push(n);});
   const measure=()=>{renderer.setRenderTarget(target);renderer.toneMapping=THREE.NoToneMapping;renderer.render(scene,camera);renderer.readRenderTargetPixels(target,0,0,w,h,data);renderer.setRenderTarget(null);renderer.toneMapping=tone;let nan=0,inf=0,over10=0,max=0;for(let i=0;i<data.length;i+=4)for(let c=0;c<3;c++){const v=data[i+c];if(Number.isNaN(v)){nan++;break;}if(!Number.isFinite(v)){inf++;break;}if(v>max)max=v;if(v>10){over10++;break;}}return {nan,inf,over10,max};};
   try{const all=measure(),rows=[];for(const mesh of meshes){const saved=meshes.map(m=>m.visible);meshes.forEach(m=>{m.visible=m===mesh;});const r=measure();meshes.forEach((m,i)=>{m.visible=saved[i];});if(r.nan||r.inf||r.over10)rows.push({mesh:mesh.name,materials:[].concat(mesh.material).map(m=>m.name),...r});}
    return {size:[w,h],all,offenders:rows.sort((a,b)=>(b.nan+b.inf+b.over10)-(a.nan+a.inf+a.over10)).slice(0,limit)};}finally{target.dispose();}},
  surfaceInfluence:(kind,enabled)=>{const seen=new Set();controller.root.traverse(n=>[].concat(n.material??[]).forEach(m=>{if(seen.has(m))return;seen.add(m);const u=m.studioSurfaceUniforms;if(kind==='view-tint'&&u?.studioViewTintEnabled)u.studioViewTintEnabled.value=enabled?1:0;if(kind==='direct-lobe'&&u?.studioDirectLobeEnabled)u.studioDirectLobeEnabled.value=enabled?1:0;if(kind==='directional-hair'&&m.userData.studioDirectionalHair){m.anisotropy=enabled?m.userData.studioDirectionalHair.strength:0;m.needsUpdate=true;}if(kind==='skin-region'&&u?.studioSkinRegionEnabled)u.studioSkinRegionEnabled.value=enabled?1:0;if(kind==='region-palette'&&u?.studioRegionPaletteEnabled)u.studioRegionPaletteEnabled.value=enabled?1:0;if(kind==='toon'&&u?.studioToonEnabled)u.studioToonEnabled.value=enabled?1:0;if(kind==='skin'&&u?.studioScatterStrength)u.studioScatterStrength.value=enabled?u.studioScatterStrength.original:0;if(kind==='hair'&&u?.studioStrandEnabled)u.studioStrandEnabled.value=enabled?1:0;}));studioRendering.render();},
  materialMapInfluence:(role,enabled)=>{if(!['normalMap','roughnessMap','metalnessMap','aoMap'].includes(role))throw Error('Unsupported diagnostic role');const seen=new Set();controller?.root.traverse(n=>[].concat(n.material??[]).forEach(m=>{if(seen.has(m))return;seen.add(m);let saved=diagnosticMapBackups.get(m);if(!saved){saved={};diagnosticMapBackups.set(m,saved);}if(enabled){if(saved[role])m[role]=saved[role];}else if(m[role]?.isTexture){saved[role]=m[role];m[role]=null;}m.needsUpdate=true;}));studioRendering.render();},
  secondaryPhysicsDiagnostics:()=>{const p=controller?.secondaryPhysics;return p?{enabled:p.enabled,...p.summary,failure:p.failure??null,chains:p.chains.map(c=>({root:c.root,bones:c.items.length}))}:null;},
  // Diagnostic only: per-bone pose/simulated positions and limit frames; drop=[kinds] removes limit kinds for comparison.
  secondaryPhysicsDebug:(drop=[])=>{const p=controller?.secondaryPhysics;if(!p)return null;for(const c of p.chains)for(const k of drop)if(Array.isArray(c[k]))c[k].length=0;
   const v=x=>x.toArray().map(n=>+n.toFixed(4));return p.chains.map(c=>({root:c.root,items:c.items.map(i=>({name:i.name,dummy:!!i.dummy,parent:i.parent,radius:i.radius,pose:v(i.pose),location:v(i.location)})),
    planes:c.planes.map(l=>{const f=p.frame(l);return {driver:l.driver.name,center:v(f.center),normal:v(new THREE.Vector3(0,1,0).applyQuaternion(f.q))};}),
    capsules:c.capsules.map(l=>{const f=p.frame(l);return {driver:l.driver.name,center:v(f.center),axis:v(new THREE.Vector3(0,1,0).applyQuaternion(f.q)),radius:l.radius,length:l.length};})}));},
  setSecondaryPhysics:on=>{const p=controller?.secondaryPhysics;if(p)p.setEnabled(on);return !!p;},
  setSecondaryPhysicsScale:a=>{const p=controller?.secondaryPhysics;if(p)p.setScale(a);return !!p;},
  keyframeScaleState:()=>{const k=controller?.keyframeScale;return k?{scale:k.scale,selected:[...k.selected],rotating:k.rotating().map(r=>({key:r.key,degrees:Math.round(r.degrees*10)/10}))}:null;},
  setKeyframeScale:(value,bones)=>{const k=controller?.keyframeScale;if(!k)return false;if(Number.isFinite(value)){$('keyframe-strength').value=String(value);$('keyframe-strength').dispatchEvent(new Event('input'));}if(Array.isArray(bones)){const set=keyframeSelection();set.clear();for(const b of bones)set.add(boneKey(b));refreshKeyframePanel();controller.evaluate(0);}return true;},
  secondaryPhysicsKeyed:()=>{const p=controller?.secondaryPhysics;return p?[...p.keyed].map(c=>c.root):null;},
  physicsPanel:()=>({disabled:document.getElementById('physics').disabled,checked:document.getElementById('physics').checked,strength:document.getElementById('strength').value,note:document.getElementById('physics-note').textContent.slice(0,80)}),
  optionalFailures:()=>{const rows=[];controller?.root.traverse(n=>{if(Array.isArray(n.userData?.studioOptionalFailures))rows.push(...n.userData.studioOptionalFailures);});return rows;},
  outlineDiagnostics:()=>{const rows=[];controller?.root.traverse(n=>{if(n.userData?.studioOutline)rows.push({name:n.name,visible:n.visible,skinned:!!n.isSkinnedMesh,materials:[].concat(n.material).map(m=>({name:m.name,placeholder:!!m.userData.studioOutlinePlaceholder,compiled:!!m.program||null}))});});return rows;},
  stateBlends:()=>sourceStateBlendMaterials(controller?.root).map(m=>({name:m.name,value:m.studioStateBlendValue,installed:!!m.studioStateBlendContext.installed,alphaTest:m.alphaTest,config:m.studioStateBlendContext.config})),
  setStateBlend:async(name,value)=>{const rows=sourceStateBlendMaterials(controller?.root).filter(m=>m.name===name);if(!rows.length)throw Error('Unknown source material state');return Promise.all(rows.map(m=>setSourceStateBlend(m,value)));},
  materialDiagnostics:()=>{const mats=new Set();controller?.root.traverse(n=>[].concat(n.material??[]).forEach(m=>mats.add(m)));return [...mats].map(m=>({name:m.name,type:m.type,previewPass:m.userData.studioPreviewPass,previewPassApplied:m.userData.studioPreviewPassApplied,colorWrite:m.colorWrite,blend:m.userData.studioBlend,staticOutput:m.userData.studioStaticOutput,blending:m.blending,blendSrc:m.blendSrc,blendDst:m.blendDst,blendSrcAlpha:m.blendSrcAlpha,blendDstAlpha:m.blendDstAlpha,color:m.color?.toArray(),emissive:m.emissive?.toArray(),emissiveIntensity:m.emissiveIntensity,roughness:m.roughness,metalness:m.metalness,opacity:m.opacity,transparent:m.transparent,alphaTest:m.alphaTest,depthWrite:m.depthWrite,side:m.side,surface:m.userData.studioSurface,surfaceCompiled:m.userData.studioSurfaceCompiled,runtimeCompiled:m.userData.studioRuntimeCompiled,runtimeUniforms:{direct:m.studioSurfaceUniforms?.studioDirectLobeEnabled?.value,view:m.studioSurfaceUniforms?.studioViewTintEnabled?.value},anisotropy:m.anisotropy,directionalHair:m.userData.studioDirectionalHair,skinMap:m.studioSkinMap?{width:m.studioSkinMap.image.width,height:m.studioSkinMap.image.height}:null,strandMap:m.studioStrandMap?{width:m.studioStrandMap.image.width,height:m.studioStrandMap.image.height}:null,sourceState:m.userData.studioMaterialState,normalScale:m.normalScale?.toArray(),textures:Object.fromEntries(['map','normalMap','aoMap','emissiveMap','roughnessMap','metalnessMap','specularColorMap'].filter(k=>m[k]).map(k=>[k,{width:m[k].image?.width,height:m[k].image?.height,colorSpace:m[k].colorSpace,channel:m[k].channel}])),sourceBindings:m.userData.studioTextureBindings??{}}));}
};
}
