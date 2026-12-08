import {NumberKeyframeTrack} from 'three';

// Animation-only files do not need dummy surfaces. Original frame/channel
// identity binds their curves to the model that is already in the viewer.
export function readSourceMorphAnimations(gltf){
 const extra=gltf.parser.json.extras?.studioMorphAnimations;if(extra===undefined)return;
 if(extra?.version!==1||!Array.isArray(extra.tracks))throw Error('지원하지 않는 원본 모프 모션 형식입니다.');
 const seen=new Set();
 for(const row of extra.tracks){
  if(!Number.isInteger(row.animation)||!gltf.animations[row.animation]||typeof row.sourceFramePath!=='string'||!row.sourceFramePath||typeof row.channelName!=='string'||!row.channelName||!Number.isFinite(row.sourceWeight)||row.sourceWeight===0||!Array.isArray(row.times)||!row.times.length||!Array.isArray(row.values)||row.times.length!==row.values.length)throw Error('잘못된 원본 모프 모션입니다.');
  const key=JSON.stringify([row.animation,row.sourceFramePath,row.channelName]);if(seen.has(key))throw Error('중복된 원본 모프 모션입니다.');seen.add(key);
  const times=new Float32Array(row.times),values=new Float32Array(row.values);
  if(times.some((v,i)=>typeof row.times[i]!=='number'||!Number.isFinite(v)||v<0||(i>0&&v<=times[i-1]))||values.some((v,i)=>typeof row.values[i]!=='number'||!Number.isFinite(v)))throw Error('원본 모프 키프레임을 읽지 못했습니다.');
  const clip=gltf.animations[row.animation];clip.userData??={};(clip.userData.sourceMorphTracks??=[]).push({...row,times,values});
  clip.duration=Math.max(clip.duration,times[times.length-1]);
 }
}

export function bindSourceMorphTracks(root,rows=[]){
 if(!rows.length)return [];
 const surfaces=new Map();
 root.traverse(node=>{
  if(!node.isMesh||!node.morphTargetDictionary||!node.morphTargetInfluences)return;
  // Viewer outline meshes share their parent's influence array; never a source surface.
  if(node.userData?.studioOutline)return;
  let frame=node;while(frame&&typeof frame.userData?.studioSourceFramePath!=='string')frame=frame.parent;
  const path=frame?.userData.studioSourceFramePath;if(path===undefined)return;
  const group=surfaces.get(path)??[];group.push(node);surfaces.set(path,group);
 });
 const tracks=[],seen=new Set();
 for(const row of rows){
  const nodes=surfaces.get(row.sourceFramePath);if(!nodes?.length)throw Error('현재 모델에 없는 원본 모프 표면: '+row.sourceFramePath);
  for(const node of nodes){
   const metadata=node.userData.studioSourceMorphs;
   const index=node.morphTargetDictionary[row.channelName];
   const source=metadata?.channels?.find(c=>c.name===row.channelName);
   if(metadata?.version!==1||metadata.sourceFramePath!==row.sourceFramePath||source?.normalizationVerified!==true||source.sourceWeight!==row.sourceWeight||!Number.isInteger(index)||index<0||index>=node.morphTargetInfluences.length)throw Error('현재 모델과 다른 원본 모프 채널: '+row.channelName);
   const name=`${node.uuid}.morphTargetInfluences[${index}]`;if(seen.has(name))throw Error('중복된 원본 모프 대상: '+row.channelName);seen.add(name);
   tracks.push(new NumberKeyframeTrack(name,row.times,row.values));
  }
 }
 return tracks;
}
