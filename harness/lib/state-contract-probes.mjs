import * as THREE from 'three';
import {applySourceSkinBindings} from '../../src/core/source-skin-bindings.js';
import {restoreSourcePrefabPose} from '../../src/core/source-prefab-pose.js';
import {restoreSourceBindPose} from '../../src/core/source-bind-pose.js';
import {modelFocusBounds} from '../../src/core/model-focus.js';

// Diagnostic probes, not product acceptance tests. Imports and calls perform no file I/O.
// Expected identity comes from the fixture's source plan, independently of output names.
const SKIN_ANCHORS=[
  {file:'src/core/source-skin-bindings.js',line:17,reason:'Bone validation compares the final source-path component to the bound joint name.'},
  {file:'src/core/source-skin-bindings.js',line:21,reason:'A successful return marks sourceSkinBindingVerified.'},
  {file:'tools/unity-worker/Program.cs',line:97,reason:'NamespaceFrames renames duplicate source frame names in current native production output.'}
];
const mitigation={
  mechanism:'NamespaceFrames adds original-path hashes to duplicate frame names before native FBX export.',
  scope:'This intentionally duplicated-leaf fixture challenges the loader boundary. It does not show that current native-produced GF2 packages contain the mismatch.',
  source:{file:'tools/unity-worker/Program.cs',line:97}
};
const near=(a,b)=>a.length===b.length&&a.every((v,i)=>Math.abs(v-b[i])<1e-8);
function fixture(wrongBinding){
  const root=new THREE.Group();root.name='Actor';
  const left=new THREE.Group();left.name='Left';const right=new THREE.Group();right.name='Right';root.add(left,right);
  const expectedJoint=new THREE.Bone();expectedJoint.name='joint';left.add(expectedJoint);
  const otherJoint=new THREE.Bone();otherJoint.name='joint';otherJoint.position.x=5;right.add(otherJoint);
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute([1,0,0],3));
  geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute([0,0,0,0],4));geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute([1,0,0,0],4));
  const material=new THREE.MeshBasicMaterial(),mesh=new THREE.SkinnedMesh(geometry,material);mesh.name='body';root.add(mesh);root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([wrongBinding?otherJoint:expectedJoint]));
  const identity=new THREE.Matrix4().toArray();
  const source={schemaVersion:2,coordinateSystem:'right-handed-y-up-x-reflected-from-unity',basis:'independent-synthetic-source-plan',skins:[{
    path:'Actor/body',meshWorld:identity,bones:[{path:'Actor/Left/joint',source:{cab:'fixture-source',pathId:'expected-left-joint'},inverseBind:identity}]
  }]};
  const pose={schemaVersion:1,basis:'original-serialized-transform-local-trs',nodes:[
    {path:'Actor/Left/joint',translation:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1]},
    {path:'Actor/Right/joint',translation:[5,0,0],rotation:[0,0,0,1],scale:[1,1,1]}
  ]};
  const vertex=()=>{root.updateMatrixWorld(true);mesh.skeleton.update();return mesh.applyBoneTransform(0,new THREE.Vector3(1,0,0)).applyMatrix4(mesh.matrixWorld).toArray();};
  return{root,mesh,expectedJoint,otherJoint,source,pose,vertex,dispose(){geometry.dispose();material.dispose();}};
}
function skinProbe({id,wrongBinding,poseMode}){
  const f=fixture(wrongBinding),expected={
    declaredJointPath:'Actor/Left/joint',
    invalidIdentityRejectedOrRepaired:wrongBinding,
    restVertex:[1,0,0],
    afterDeclaredJointTranslation:[1,2,0]
  };
  let accepted=false,bindingResult=null,error=null,poseError=null,restVertex=null,animatedVertex=null;
  try{
    try{bindingResult=applySourceSkinBindings(f.root,f.source);accepted=true;}catch(e){error=String(e.message??e);}
    if(accepted){
      try{if(poseMode==='source-prefab')restoreSourcePrefabPose(f.root,f.pose);else if(poseMode==='source-bind')restoreSourceBindPose(f.root);}catch(e){poseError=String(e.message??e);}
      restVertex=f.vertex();f.expectedJoint.position.y=2;animatedVertex=f.vertex();
    }
    const boundToDeclaredJoint=f.mesh.skeleton.bones[0]===f.expectedJoint;
    const actual={accepted,bindingResult,error,poseError,poseMode,boundToDeclaredJoint,
      boundJointPath:boundToDeclaredJoint?'Actor/Left/joint':'Actor/Right/joint',
      sourceSkinBindingVerified:f.mesh.userData.sourceSkinBindingVerified===true,restVertex,afterDeclaredJointTranslation:animatedVertex,
      restPositionMatches:restVertex!==null&&near(restVertex,expected.restVertex),
      declaredJointMotionMatches:animatedVertex!==null&&near(animatedVertex,expected.afterDeclaredJointTranslation)};
    const repaired=accepted&&boundToDeclaredJoint&&!poseError&&actual.restPositionMatches&&actual.declaredJointMotionMatches;
    const satisfied=wrongBinding?(!accepted||repaired):repaired;
    return{id,evidenceLevel:'reproduced',status:satisfied?'satisfied':'confirmed-gap',expected,actual,
      scope:wrongBinding?'Loader identity validation and a direct declared-joint translation; synthetic duplicate leaf names.':'Valid source-identity control through the same loader and pose path.',
      limitation:'No game scan, FBX parser round trip, source game animation or actual GF2 production failure is exercised. Directly moving the declared joint isolates skin identity from motion-track lookup.',
      mitigation,sourceAnchors:[...SKIN_ANCHORS,...(poseMode==='source-prefab'?[{file:'src/core/source-prefab-pose.js',line:15,reason:'Authored TRS restoration changes transforms, not skeleton joint identity.'}]:poseMode==='source-bind'?[{file:'src/core/source-bind-pose.js',line:12,reason:'Bind restoration can correct rest placement without changing the skeleton joint object.'}]:[])]};
  }finally{f.dispose();}
}
function cameraObservation(){
  const root=new THREE.Group(),geometry=new THREE.BoxGeometry(.2,.2,.2),material=new THREE.MeshBasicMaterial();
  for(let i=0;i<6;i++){const mesh=new THREE.Mesh(geometry,material);mesh.position.x=i*.01;root.add(mesh);}
  // The independent fixture plan labels this a required source part. The camera has no such input.
  const requiredPart=new THREE.Mesh(geometry,material);requiredPart.name='required-fixture-part';requiredPart.position.y=100;root.add(requiredPart);
  try{
    const focus=modelFocusBounds(root),all=modelFocusBounds(root,{all:true});
    const partBounds=new THREE.Box3().setFromObject(requiredPart),requiredPartCovered=focus.containsBox(partBounds);
    return{id:'state-camera-majority-does-not-prove-required-placement',evidenceLevel:'reproduced',status:'limited-evidence',
      expected:{semanticRule:'Camera framing is not evidence that every required part is correctly positioned. The scene must retain all parts.',requiredPartRetained:true},
      actual:{defaultFocus:{min:focus.min.toArray(),max:focus.max.toArray()},allPartBounds:{min:all.min.toArray(),max:all.max.toArray()},requiredPartCoveredByDefaultFocus:requiredPartCovered,requiredPartVisible:requiredPart.visible,requiredPartRetained:requiredPart.parent===root,sceneMeshCount:root.children.length},
      scope:'Observation of a documented camera-only heuristic, not a camera product defect or an assembly acceptance test.',
      limitation:'The fixture labels a distant part as required; no source-game rule establishes whether such a distant part should be parked or attached. A majority-visible screenshot therefore cannot settle that question.',
      sourceAnchors:[{file:'src/core/model-focus.js',line:12,reason:'Median-center/size framing has no source required-part semantics.'},{file:'src/core/model-focus.js',line:16,reason:'A nearby majority may be selected without removing scene objects.'}]};
  }finally{geometry.dispose();material.dispose();}
}

export async function runStateContractProbes(){
  return[
    skinProbe({id:'state-correct-source-identity-control',wrongBinding:false,poseMode:'source-prefab'}),
    skinProbe({id:'state-same-leaf-wrong-path-identity',wrongBinding:true,poseMode:'none'}),
    skinProbe({id:'state-same-leaf-wrong-path-after-source-prefab-pose',wrongBinding:true,poseMode:'source-prefab'}),
    skinProbe({id:'state-same-leaf-wrong-path-after-source-bind-pose',wrongBinding:true,poseMode:'source-bind'}),
    cameraObservation()
  ];
}
