// Companion clips from original Animator controller structure.
// Unity evaluates every enabled Animator of one prefab in the same frame. When another Animator
// of the same model has a state with the same full state path hash, its single clip is offered as a
// companion (e.g. body + face controllers sharing Layer_Base.damageB_small). Clip names are never
// compared. Ambiguous states (blend trees, several states/clips) yield no companion.
export const MOTION_COMPANION_BASIS='unity-animator-same-state-path';

export function assignMotionCompanions(motions,stateRows){
 const rows=dedupeStates(stateRows);const bySource=new Map(motions.map(m=>[m.source,m]));
 const statesOf=new Map();for(const row of rows)if(row.clips.length===1){const list=statesOf.get(row.clips[0])??[];list.push(row);statesOf.set(row.clips[0],list);}
 const byHash=new Map();for(const row of rows){const list=byHash.get(row.stateHash)??[];list.push(row);byHash.set(row.stateHash,list);}
 let assigned=0;
 for(const motion of motions){
  const own=statesOf.get(motion.source)??[];const perAnimator=new Map();
  for(const state of own)for(const other of byHash.get(state.stateHash)??[]){
   if(other.animator===state.animator||other.clips.length!==1||other.clips[0]===motion.source)continue;
   const set=perAnimator.get(other.animator)??new Map();set.set(other.clips[0],{source:other.clips[0],animatorPath:other.animatorPath,state:other.state??null,stateHash:other.stateHash});perAnimator.set(other.animator,set);
  }
  const companions=[];
  for(const set of perAnimator.values()){if(set.size!==1)continue;const c=[...set.values()][0];const target=bySource.get(c.source);if(!target)continue;companions.push({...c,name:target.name});}
  if(own.some(s=>new Set(own.filter(o=>o.animator===s.animator).map(o=>o.stateHash)).size>1))continue;// clip reused by several states of one Animator: pairing ambiguous
  if(companions.length){motion.companions=companions;motion.companionBasis=MOTION_COMPANION_BASIS;assigned++;}
 }
 return{assigned,states:rows.length};
}

// Layers above the base layer are composited by Unity at runtime (override/additive, masks, weights).
// The viewer plays one clip (plus companions) and does not reproduce that composition, so report it.
// Unity AnimatorLayerBlendingMode: 0 Override, 1 Additive.
export function summarizeAnimatorLayers(stateRows){
 const layers=new Map();
 for(const row of dedupeStates(stateRows)){if(!(row.layer>0)||!row.clips.length)continue;const key=row.animator+'|'+row.layer;if(!layers.has(key))layers.set(key,{animator:row.animator,animatorPath:row.animatorPath,layer:row.layer,layerName:row.layerName??null,blending:row.layerBlending===1?'additive':row.layerBlending===0?'override':'unknown',states:0});layers.get(key).states++;}
 const list=[...layers.values()];
 return{layers:list.length,additive:list.filter(l=>l.blending==='additive').length,override:list.filter(l=>l.blending==='override').length,unknown:list.filter(l=>l.blending==='unknown').length,animators:new Set(list.map(l=>l.animator)).size,list};
}

function dedupeStates(stateRows){
 const seen=new Set(),rows=[];
 for(const row of stateRows??[]){
  if(!row||typeof row.animator!=='string'||!Number.isInteger(row.stateHash)||!Array.isArray(row.clips))continue;
  const key=row.animator+'|'+row.layer+'|'+row.stateHash;if(seen.has(key))continue;seen.add(key);rows.push(row);
 }
 return rows;
}
