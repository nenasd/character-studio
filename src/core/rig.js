import * as THREE from 'three';
import {bindSourceMorphTracks} from './source-morph-tracks.js';
import {KeyframeScale,boneKey} from './keyframe-scale.js';

export function listControlBones(root) {
  const bones = [], seen = new Set();
  root.traverse(node=>{
    if(!node.isBone)return;
    // FBXLoader represents a joint shared by skins as same-ID child aliases.
    // Keep the actual hierarchy for skinning, expose its outer joint once.
    const key=Number.isFinite(node.ID)?`fbx:${node.ID}`:node.uuid;
    if(seen.has(key))return;
    seen.add(key);bones.push(node);
  });
  return bones;
}

export class RigController {
  constructor(root, clips = []) {
    this.root = root; this.clips = clips; this.allBones = []; this.transforms=[];
    root.traverse(n => { this.transforms.push(n); if (n.isBone) this.allBones.push(n); });
    this.poseFollowers=new Map();const followers=new Set();
    for(const node of this.allBones){
      const source=node.userData.characterStudioPoseSource;if(!source)continue;
      const master=this.allBones.find(b=>!b.userData.characterStudioPoseSource&&(b.name===source||b.name===THREE.PropertyBinding.sanitizeNodeName(source)));
      if(!master)throw new Error('부품의 모션 기준 관절을 찾을 수 없습니다: '+source);
      const group=this.poseFollowers.get(master.uuid)??[];group.push(node);this.poseFollowers.set(master.uuid,group);followers.add(node);
    }
    this.bones = listControlBones(root).filter(b=>!followers.has(b));this.boundClips=new WeakMap();
    // Viewer keyframe exaggeration for user-selected bones (1x = clip unchanged).
    this.keyframeScale=new KeyframeScale(key=>{if(!this.keyframeNodes){this.keyframeNodes=new Map();for(const b of this.bones){const k=boneKey(b.name);this.keyframeNodes.set(k,[...(this.keyframeNodes.get(k)??[]),...this.poseGroup(b)]);}}return this.keyframeNodes.get(key)??[];});
    this.rest = new Map(this.transforms.map(b => [b.uuid, { p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() }]));
    this.offsets = new Map(); this.springs = new Map(); this.mixer = new THREE.AnimationMixer(root);
    this.action = null; this.clip = null; this.playing = false; this.speed = 1; this.loop = true;
    this.physics = { enabled: false, strength: 0.4, stiffness: 35, damping: 8 };
    this.physicsBones = new Set(); this.time = 0;
    this.rootMotionNode=null;this.inPlace=false;
  }
  restoreBase(pose=this.rest) {
    for (const b of this.transforms) { const r = pose.get(b.uuid); b.position.copy(r.p); b.quaternion.copy(r.q); b.scale.copy(r.s); }
  }
  bindClip(clip){
    if(!clip||(!this.poseFollowers.size&&!clip.userData?.sourceMorphTracks?.length))return clip;
    if(this.boundClips.has(clip))return this.boundClips.get(clip);
    const tracks=[...clip.tracks,...bindSourceMorphTracks(this.root,clip.userData?.sourceMorphTracks)],written=new Set(tracks.map(t=>t.name));
    for(const track of clip.tracks){
      const parsed=THREE.PropertyBinding.parseTrackName(track.name);
      if(!['position','quaternion','scale'].includes(parsed.propertyName))continue;
      let master=THREE.PropertyBinding.findNode(this.root,parsed.nodeName);
      if(parsed.objectName==='bones')master=master?.skeleton?.getBoneByName(parsed.objectIndex);
      else if(parsed.objectName)continue;
      for(const node of this.poseFollowers.get(master?.uuid)??[]){
        const name=node.uuid+'.'+parsed.propertyName;if(written.has(name))continue;
        // Targets differ, samples do not. Share immutable keyframe arrays so
        // visiting many clips does not multiply their data by the part count.
        const duplicate=new track.constructor(name,track.times,track.values,track.getInterpolation());
        duplicate.createInterpolant=track.createInterpolant;tracks.push(duplicate);written.add(name);
      }
    }
    const bound=new THREE.AnimationClip(clip.name,clip.duration,tracks,clip.blendMode);this.boundClips.set(clip,bound);return bound;
  }
  poseGroup(bone){return [bone,...(this.poseFollowers.get(bone.uuid)??[])];}
  selectClip(index) {
    this.mixer.stopAllAction(); this.evaluatedPose=null;this.restoreBase(); this.clip = this.clips[index] ?? null; this.time = 0; this.secondaryPhysics?.setClip?.(this.clip);this.keyframeScale.setClip(this.clip);
    this.action = this.clip ? this.mixer.clipAction(this.bindClip(this.clip)) : null;
    if (this.action) { this.action.reset(); this.action.setLoop(this.loop ? THREE.LoopRepeat : THREE.LoopOnce, this.loop ? Infinity : 1); this.action.clampWhenFinished = true; this.action.play(); }
    this.springs.clear(); this.evaluate(0);
  }
  seek(time) { this.time = THREE.MathUtils.clamp(time, 0, this.clip?.duration ?? 0); this.springs.clear(); this.evaluate(0); }
  setOffset(bone, xyzDegrees) {
    if (!bone) return;
    const e = new THREE.Euler(...xyzDegrees.map(THREE.MathUtils.degToRad), 'XYZ');
    this.offsets.set(bone.uuid, new THREE.Quaternion().setFromEuler(e)); this.evaluate(0);
  }
  resetPose() { this.offsets.clear(); this.springs.clear(); this.evaluate(0); }
  evaluate(dt) {
    // Three's mixer skips writes for unchanged tracks. Restore its last sampled
    // base, not the bind pose, before removing manual offsets and spring motion.
    this.restoreBase(this.evaluatedPose??this.rest);
    if (this.action) {
      this.mixer.setTime(0); this.mixer.setTime(this.time);
      this.evaluatedPose??=new Map(this.transforms.map(b=>[b.uuid,{p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.clone()}]));
      for(const b of this.transforms){const sample=this.evaluatedPose.get(b.uuid);sample.p.copy(b.position);sample.q.copy(b.quaternion);sample.s.copy(b.scale);}
      // After the clip pose is stored as the restore base, so scaling never accumulates.
      this.keyframeScale.apply();
    }
    for (const b of this.bones) { const q = this.offsets.get(b.uuid); if (q) for(const node of this.poseGroup(b))node.quaternion.multiply(q); }
    this.bodyPreview?.apply();
    this.root.updateMatrixWorld(true);
    if(this.inPlace&&this.rootMotionNode){
      for(const node of this.poseGroup(this.rootMotionNode)){
      const rest=this.rest.get(node.uuid),world=node.getWorldPosition(new THREE.Vector3()),baseline=rest.p.clone();
      if(node.parent)node.parent.localToWorld(baseline);
      world.x=baseline.x;world.z=baseline.z;
      node.position.copy(node.parent?node.parent.worldToLocal(world):world);
      }
      this.root.updateMatrixWorld(true);
    }
    if (this.physics.enabled) {
      // Local secondary spring motion; it does not reproduce UE Chaos/PhysX or Unity cloth.
      const step = Math.min(dt, 1 / 30);
      for (const b of this.bones) {
        if (!this.physicsBones.has(b.uuid)) continue;
        if (dt <= 0) {
          const frozen = this.springs.get(b.uuid);
          if (frozen) for(const node of this.poseGroup(b))node.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), frozen.x * this.physics.strength));
          continue;
        }
        const target = b.getWorldQuaternion(new THREE.Quaternion());
        let s = this.springs.get(b.uuid);
        if (!s) { s = { x: 0, v: 0, last: target.clone() }; this.springs.set(b.uuid, s); }
        const delta = s.last.clone().invert().multiply(target);
        const drive = new THREE.Euler().setFromQuaternion(delta, 'XYZ').z;
        s.v += drive * this.physics.strength * 30;
        s.v += (-this.physics.stiffness * s.x - this.physics.damping * s.v) * step;
        s.x += s.v * step; s.x = THREE.MathUtils.clamp(s.x, -0.6, 0.6); s.last.copy(target);
        for(const node of this.poseGroup(b))node.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), s.x * this.physics.strength));
      }
    }
    // Optional chain physics from original settings (off unless enabled by the viewer).
    if(this.secondaryPhysics?.enabled){try{this.secondaryPhysics.step(dt,this.time);}catch(error){this.secondaryPhysics.enabled=false;this.secondaryPhysics.failure=String(error?.message??error);}}
    this.root.updateMatrixWorld(true);
  }
  update(dt) {
    if (this.playing && this.clip) {
      this.time += Math.max(0, dt) * this.speed;
      if (this.time >= this.clip.duration) {
        if (this.loop) this.time %= this.clip.duration || 1;
        else { this.time = this.clip.duration; this.playing = false; }
      }
    }
    this.evaluate(this.playing ? dt : 0);
  }
  dispose() { this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.root); }
}
