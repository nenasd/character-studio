import {Quaternion,Vector3,PropertyBinding,MathUtils} from 'three';

// Viewer-only exaggeration of a clip's own rotation keyframes for bones the user selects.
// Reference is the clip's mean local rotation per bone, so 1x is the original clip exactly,
// 0x holds the bone at its average pose (removes the keyed sway), 2x doubles the sway.
// A bone's static offset from the bind pose is never scaled. No physics or new motion is added:
// a bone without rotation keys in the clip is left untouched.
export const ROTATING_MIN_DEGREES=1;
export const boneKey=name=>PropertyBinding.sanitizeNodeName(String(name).replace(/^parts__\d+__/,''));

// Per bone: mean local rotation over the keys and the largest key-to-key swing (degrees).
// Keys are sampled frames for the supported exporters, so the extremes lie on keys.
export function clipRotationStats(clip){
 const out=new Map();
 for(const track of clip?.tracks??[]){
  const parsed=PropertyBinding.parseTrackName(track.name);if(parsed.propertyName!=='quaternion')continue;
  const name=parsed.objectName==='bones'?parsed.objectIndex:parsed.nodeName;const key=boneKey(name);if(!key||out.has(key))continue;
  const v=track.values,count=Math.floor(v.length/4);if(!count)continue;
  const first=new Quaternion().fromArray(v,0).normalize(),q=new Quaternion();let x=0,y=0,z=0,w=0;
  for(let i=0;i<count;i++){q.fromArray(v,i*4).normalize();const s=q.dot(first)<0?-1:1;x+=q.x*s;y+=q.y*s;z+=q.z*s;w+=q.w*s;}
  const mean=new Quaternion(x,y,z,w);if(mean.lengthSq()<1e-12)continue;mean.normalize();
  let range=0;for(let i=0;i<count;i++){q.fromArray(v,i*4).normalize();range=Math.max(range,2*Math.acos(Math.min(1,Math.abs(q.dot(first)))));}
  out.set(key,{name:String(name),mean,degrees:MathUtils.radToDeg(range)});
 }
 return out;
}

const delta=new Quaternion(),axis=new Vector3();
export class KeyframeScale{
 // nodesFor(key) returns the scene nodes that carry that bone's animated pose.
 constructor(nodesFor){this.nodesFor=nodesFor;this.scale=1;this.selected=new Set();this.stats=new Map();this.cache=new WeakMap();}
 setClip(clip){if(!clip){this.stats=new Map();return this.stats;}let stats=this.cache.get(clip);if(!stats){stats=clipRotationStats(clip);this.cache.set(clip,stats);}this.stats=stats;return stats;}
 setScale(value){this.scale=Number.isFinite(value)?Math.min(2,Math.max(0,value)):1;}
 setSelected(keys){this.selected=new Set([...keys??[]].map(boneKey));}
 // Bones whose rotation keys swing at least `min` degrees in the current clip, largest first.
 rotating(min=ROTATING_MIN_DEGREES){return [...this.stats].filter(([,s])=>s.degrees>=min).map(([key,s])=>({key,name:s.name,degrees:s.degrees})).sort((a,b)=>b.degrees-a.degrees||a.key.localeCompare(b.key));}
 // Call after the mixer wrote the clip pose. Returns the number of nodes changed.
 apply(){
  if(this.scale===1||!this.selected.size)return 0;let changed=0;
  for(const key of this.selected){const s=this.stats.get(key);if(!s||!(s.degrees>0))continue;
   for(const node of this.nodesFor(key)??[]){
    delta.copy(s.mean).invert().multiply(node.quaternion);if(delta.w<0)delta.set(-delta.x,-delta.y,-delta.z,-delta.w);
    const angle=2*Math.acos(Math.min(1,delta.w)),half=Math.sin(angle/2);if(half<1e-9)continue;
    axis.set(delta.x/half,delta.y/half,delta.z/half).normalize();delta.setFromAxisAngle(axis,Math.min(angle*this.scale,Math.PI));
    node.quaternion.copy(s.mean).multiply(delta);changed++;
   }
  }
  return changed;
 }
}
