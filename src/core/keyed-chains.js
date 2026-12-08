import {Vector3,Quaternion,Matrix4,PropertyBinding} from 'three';

// Original keyframes take priority over viewer physics. A chain counts as keyed in a clip
// when the clip's OWN tracks for the chain joints move them, measured in the chain root's
// parent frame (body/limb motion excluded) relative to the rest skeleton height.
// Measured on HIT2 (8025 clip-chain pairs) and ODIN (3416): compression noise stays below
// ~0.0008% of height, authored motion starts near 0.01%; 0.001% (~0.017 mm at 1.7 m) sits
// in the empty gap and is far below one pixel at any viewer zoom.
export const KEYFRAME_PRIORITY_RATIO=1e-5;
const MAX_FRAMES=600;
const key=name=>PropertyBinding.sanitizeNodeName(String(name).replace(/^parts__\d+__/,''));

// chain: {items:[{bone,parent,index,rest:{position,quaternion}}], parentScale}
export function chainKeyframeRatio(clip,chain,height){
  const joints=chain.items.filter(it=>it.bone&&it.rest);if(!clip||joints.length<2||!(height>0))return 0;
  const byName=new Map(joints.map(it=>[key(it.bone.name),it])),interpolants=new Map();
  for(const track of clip.tracks??[]){
    const parsed=PropertyBinding.parseTrackName(track.name);if(!['position','quaternion'].includes(parsed.propertyName))continue;
    const name=parsed.objectName==='bones'?parsed.objectIndex:parsed.nodeName;const it=byName.get(key(name));
    if(it)interpolants.set(it.index+':'+parsed.propertyName,track.createInterpolant());
  }
  if(!interpolants.size)return 0;
  const sample=time=>{const world=new Map(),out=new Map();
    for(const it of joints){
      const p=interpolants.get(it.index+':position'),q=interpolants.get(it.index+':quaternion');
      const position=p?new Vector3().fromArray(p.evaluate(time)):it.rest.position,quaternion=q?new Quaternion().fromArray(q.evaluate(time)):it.rest.quaternion;
      const local=new Matrix4().compose(position,quaternion,new Vector3(1,1,1));
      const m=it.parent>=0&&world.has(it.parent)?world.get(it.parent).clone().multiply(local):local;world.set(it.index,m);out.set(it.index,new Vector3().setFromMatrixPosition(m));
    }return out;};
  const duration=Math.max(0,clip.duration||0),frames=Math.min(MAX_FRAMES,Math.max(2,Math.round(duration*60)+1)),first=sample(0);let max=0;
  for(let f=1;f<frames;f++){const now=sample(duration*f/(frames-1));for(const it of joints)if(it.parent>=0)max=Math.max(max,now.get(it.index).distanceTo(first.get(it.index)));}
  return max*(chain.parentScale||1)/height;
}
