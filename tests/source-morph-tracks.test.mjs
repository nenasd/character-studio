import test from 'node:test';import assert from 'node:assert/strict';
import {AnimationClip,Group,Mesh,BufferGeometry,MeshBasicMaterial} from 'three';
import {readSourceMorphAnimations,bindSourceMorphTracks} from '../src/core/source-morph-tracks.js';
import {RigController} from '../src/core/rig.js';
import {deferredMotions,releaseDeferredMotion} from '../src/core/deferred-motions.js';
const descriptor=()=>({animation:0,sourceFramePath:'Actor/Face',channelName:'Smile',sourceWeight:37.5,times:[0,1],values:[0,1]});
function asset(rows=[descriptor()]){return{parser:{json:{extras:{studioMorphAnimations:{version:1,tracks:rows}}}},animations:[new AnimationClip('Original',1,[])]};}
function surface(path='Actor/Face',count=1){const root=new Group(),frame=new Group();root.add(frame);frame.userData.studioSourceFramePath=path;const meshes=[];for(let i=0;i<count;i++){const mesh=new Mesh(new BufferGeometry(),new MeshBasicMaterial());mesh.morphTargetDictionary={Smile:0};mesh.morphTargetInfluences=[0];mesh.userData.studioSourceMorphs={version:1,sourceFramePath:path,channels:[{name:'Smile',sourceWeight:37.5,normalizationVerified:true}]};frame.add(mesh);meshes.push(mesh);}return{root,frame,meshes};}

test('exact original frame and channel drive all split primitives without animating another surface',()=>{
 const gltf=asset();readSourceMorphAnimations(gltf);const {root,meshes}=surface('Actor/Face',2),other=surface('Other/Face');root.add(other.root);
 const rig=new RigController(root,gltf.animations);rig.selectClip(0);rig.seek(.5);
 assert.deepEqual(meshes.map(m=>m.morphTargetInfluences[0]),[.5,.5]);assert.equal(other.meshes[0].morphTargetInfluences[0],0);
 rig.selectClip(-1);assert.deepEqual(meshes.map(m=>m.morphTargetInfluences[0]),[0,0]);rig.dispose();
});
test('an ambiguous source or a different normalization is never matched by its display name',()=>{
 const gltf=asset();readSourceMorphAnimations(gltf);const rows=gltf.animations[0].userData.sourceMorphTracks,{root,meshes}=surface();
 assert.throws(()=>bindSourceMorphTracks(surface('Other/Face').root,rows),/없는 원본 모프 표면/);
 meshes[0].userData.studioSourceMorphs.channels[0].sourceWeight=100;assert.throws(()=>bindSourceMorphTracks(root,rows),/다른 원본 모프 채널/);
});
test('malformed, duplicate and nonfinite samples fail before reaching the mixer',()=>{
 for(const change of [{sourceWeight:0},{times:[0,0]},{times:[0,1e-100]},{values:[0,Infinity]},{values:[0,'1']},{times:[0,NaN]},{animation:1}])assert.throws(()=>readSourceMorphAnimations(asset([{...descriptor(),...change}])));
 assert.throws(()=>readSourceMorphAnimations(asset([descriptor(),descriptor()])),/중복/);
});
test('deferred morph ownership survives loading and is released when the selected motion changes',async()=>{
 const gltf=asset();readSourceMorphAnimations(gltf);const [clip]=deferredMotions([{file:'motion.gltf',clip:0,name:'motion',source:'original'}],{has:()=>true},async()=>({clips:gltf.animations,root:{}}),()=>{}),loaded=await clip.userData.load();
 assert.equal(loaded.sourceMorphTracks.length,1);Object.assign(clip,{tracks:loaded.tracks,duration:loaded.duration});Object.assign(clip.userData,{sourceMorphTracks:loaded.sourceMorphTracks,loaded:true});
 const {root,meshes}=surface(),rig=new RigController(root,[clip]);rig.selectClip(0);rig.seek(.75);assert.equal(meshes[0].morphTargetInfluences[0],.75);
 releaseDeferredMotion(rig);assert.equal(clip.userData.sourceMorphTracks,undefined);assert.equal(rig.boundClips.has(clip),false);assert.equal(meshes[0].morphTargetInfluences[0],0);
});
test('viewer outline children sharing the influence array are not treated as source surfaces',()=>{
 const gltf=asset();readSourceMorphAnimations(gltf);const {root,meshes}=surface();
 const outline=new Mesh(meshes[0].geometry,new MeshBasicMaterial());outline.userData.studioOutline=true;outline.morphTargetDictionary=meshes[0].morphTargetDictionary;outline.morphTargetInfluences=meshes[0].morphTargetInfluences;meshes[0].add(outline);
 const tracks=bindSourceMorphTracks(root,gltf.animations[0].userData.sourceMorphTracks);
 assert.equal(tracks.length,1);assert.ok(tracks[0].name.startsWith(meshes[0].uuid));
 const rig=new RigController(root,gltf.animations);rig.selectClip(0);rig.seek(.5);assert.equal(outline.morphTargetInfluences[0],.5,'outline follows the shared weights');rig.dispose();
});
