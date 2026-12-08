import * as THREE from 'three';
import {releaseDeferredMotion} from './core/deferred-motions.js';
import {companionClips,mergeCompanionTracks} from './core/motion-companions.js';
import {bindSourceMorphTracks} from './core/source-morph-tracks.js';

function hasTarget(root, track) {
  return !!THREE.PropertyBinding.findNode(root, THREE.PropertyBinding.parseTrackName(track.name).nodeName);
}

// Serializes deferred decoding and refuses results belonging to a replaced model/selection.
export function createMotionPlayback({current,companionsEnabled=()=>true,onLoading,onError,onSelected}) {
  let selection=0,loading=Promise.resolve();
  async function choose(index) {
    const target=current();
    if (!target) return;
    const clip=target.clips[index],revision=++selection;
    const isCurrent=()=>current()===target&&revision===selection;
    if(target.clip!==clip)releaseDeferredMotion(target);
    if(clip?.userData?.deferred&&!clip.userData.loaded) {
      target.playing=false;
      onLoading?.();
      try {
        const pending=loading.catch(()=>{}).then(()=>isCurrent()?clip.userData.load():null);
        loading=pending.then(()=>{},()=>{});
        const data=await pending;
        if(!data||!isCurrent())return;
        for(const track of data.tracks) {
          if(!hasTarget(target.root,track))throw Error('현재 모델에 없는 모션 대상: '+THREE.PropertyBinding.parseTrackName(track.name).nodeName);
        }
        let merged={tracks:data.tracks,duration:data.duration,sourceMorphTracks:data.sourceMorphTracks,applied:[],skipped:[]};
        if(companionsEnabled()) {
          const extras=[];
          for(const {row,clip:other} of companionClips(clip,target.clips)) {
            try {
              const extra=await other.userData.load();
              if(!isCurrent())return;
              if(extra.tracks.some(track=>!hasTarget(target.root,track)))merged.skipped.push({name:row.name,reason:'missing-target'});
              else extras.push({name:row.name,data:extra});
            } catch(error) {
              merged.skipped.push({name:row.name,reason:error.message});
            }
          }
          const combined=mergeCompanionTracks(data,extras);
          merged={...combined,skipped:[...merged.skipped,...combined.skipped]};
        }
        if(!isCurrent())return;
        bindSourceMorphTracks(target.root,merged.sourceMorphTracks);
        clip.tracks=merged.tracks;
        clip.duration=merged.duration;
        Object.assign(clip.userData,{sourceMorphTracks:merged.sourceMorphTracks,companionsApplied:merged.applied,companionsSkipped:merged.skipped,loaded:true});
      } catch(error) {
        if(isCurrent())onError?.(error);
        return;
      }
    }
    if(!isCurrent())return;
    target.selectClip(index);
    target.playing=!!target.clip;
    onSelected?.(target);
  }
  return {choose};
}

export function appendModelClips(controller,clips) {
  if(!controller)throw Error('캐릭터를 먼저 불러오세요.');
  if(!clips.length)throw Error('파일에 애니메이션이 없습니다.');
  const missing=new Set();
  for(const clip of clips)for(const track of clip.tracks) {
    if(!hasTarget(controller.root,track))missing.add(THREE.PropertyBinding.parseTrackName(track.name).nodeName);
  }
  if(missing.size)throw Error(`현재 모델에 없는 모션 대상: ${[...missing].slice(0,5).join(', ')}. 다른 뼈대의 모션은 리타기팅이 필요합니다.`);
  const known=new Set(controller.clips.map(clip=>clip.userData?.sourceKey).filter(Boolean));
  const fresh=clips.filter(clip=>{
    const key=clip.userData?.sourceKey;
    if(key&&known.has(key))return false;
    if(key)known.add(key);
    return true;
  });
  controller.clips.push(...fresh);
  return fresh.length;
}
