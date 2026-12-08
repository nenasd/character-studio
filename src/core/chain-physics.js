import {Vector3,Quaternion,MathUtils} from 'three';
import {chainKeyframeRatio,KEYFRAME_PRIORITY_RATIO} from './keyed-chains.js';

// Viewer approximation of KawaiiPhysics-style bone chains, driven by original
// settings read from the source (source-secondary-physics.json). Off by default.
// Not a reproduction: game-modified solver variants, runtime inputs (movement,
// wind, frame rate, blueprint alpha) and world damping are not recovered.
const UE_TO_GLTF=v=>new Vector3(v?.X??0,v?.Z??0,v?.Y??0);
const UE_QUAT_TO_GLTF=q=>new Quaternion(q.x,q.z,q.y,-q.w);
// UE local axes map to the same glTF local axes under the (X,Z,Y)/(x,z,y,-w) conversion.
const FORWARD_AXES={X_Positive:new Vector3(1,0,0),X_Negative:new Vector3(-1,0,0),Y_Positive:new Vector3(0,0,1),Y_Negative:new Vector3(0,0,-1),Z_Positive:new Vector3(0,1,0),Z_Negative:new Vector3(0,-1,0)};
// FRotator::Quaternion (UE): signs and order of the engine's own conversion, then the glTF axis swap.
export function ueRotatorToGltf(r={}){const h=d=>MathUtils.degToRad(d??0)/2;const [p,y,ro]=[h(r.Pitch),h(r.Yaw),h(r.Roll)];
 const SP=Math.sin(p),CP=Math.cos(p),SY=Math.sin(y),CY=Math.cos(y),SR=Math.sin(ro),CR=Math.cos(ro);
 return UE_QUAT_TO_GLTF({x:CR*SP*SY-SR*CP*CY,y:-CR*SP*CY-SR*CP*SY,z:CR*CP*SY-SR*SP*CY,w:CR*CP*CY+SR*SP*SY});}
const tmp=new Vector3(),tmp2=new Vector3(),qa=new Quaternion(),qb=new Quaternion();

// Per-bone maps scale the chain's base value (KawaiiPhysics curve semantics: base * factor).
// Evidence: map factors exceed the base range (e.g. stiffness factor 4 while stiffness is 0..1).
// A 'None' entry is the factor for bones the map does not list (such as the dummy tip).
function value(general,key,bone){const base=general?.[key];if(!Number.isFinite(base))return null;const map=general?.[key+'Map'];
 if(Array.isArray(map)){const hit=map.find(e=>e?.Key===bone)??map.find(e=>e?.Key==='None');if(hit&&Number.isFinite(hit.Value))return base*hit.Value;}return base;}

export function validateSecondaryPhysics(doc){
 if(doc?.version!==1||doc.model!=='kawaii-physics-chain-approximation'||doc.units!=='unreal-centimeters'||!Array.isArray(doc.physics))throw Error('Unsupported secondary physics contract');
 for(const p of doc.physics){if(typeof p.nodePrefix!=='string'||!Array.isArray(p.chains)||p.chains.length>256)throw Error('Invalid secondary physics entry');}
 return doc;
}

function findNode(root,name){let found=null;root.traverse(n=>{if(!found&&n.name===name)found=n;});return found;}
// Bone descendants in parent-first order; item 0 is the chain root, so a child's parent
// index is its position in [root, ...out].
function descendants(bone,exclude){const out=[];const walk=(b,parentIndex)=>{for(const c of b.children){if(!c.isBone||exclude.has(c.name.replace(/^parts__\d+__/,'')))continue;out.push({bone:c,parent:parentIndex});walk(c,out.length);}};walk(bone,0);return out;}

export class ChainPhysics{
 constructor(root,doc){
  validateSecondaryPhysics(doc);this.root=root;this.enabled=false;this.scale=1;this.keyed=new Set();this.keyedCache=new WeakMap();this.chains=[];this.skipped=[];this.accumulator=0;this.lastTime=null;
  for(const entry of doc.physics){
   for(const chain of entry.chains){
    try{
     const rootName=chain?.ModifyTarget?.RootBone?.BoneName;const bone=rootName&&findNode(root,entry.nodePrefix+rootName);
     if(!bone){this.skipped.push({root:rootName,reason:'root-bone-missing'});continue;}
     const exclude=new Set((chain.ModifyTarget.ExcludeBones??[]).map(b=>b?.BoneName).filter(Boolean));
     const nodes=[{bone,parent:-1},...descendants(bone,exclude).map(n=>({...n}))];
     const g=chain.General??{};
     const items=nodes.map((n,i)=>{const name=n.bone.name.replace(/^parts__\d+__/,'');return {...n,index:i,name,rest:{position:n.bone.position.clone(),quaternion:n.bone.quaternion.clone()},damping:value(g,'Damping',name)??.1,stiffness:value(g,'Stiffness',name)??.05,radius:value(g,'Radius',name)??0,limitAngle:value(g,'LimitAngle',name)??0,location:new Vector3(),prev:new Vector3(),pose:new Vector3(),poseQ:new Quaternion(),length:0};});
     // Dummy tip (KawaiiPhysics DummyBoneLength): a virtual child past each leaf along the
     // original BoneForwardAxis, so the leaf bone itself also receives a rotation.
     const dummyLength=Number.isFinite(chain.Advanced?.DummyBoneLength)&&chain.Advanced.DummyBoneLength>0?chain.Advanced.DummyBoneLength:0;
     const axisName=String(chain.Advanced?.BoneForwardAxis??'X_Positive').replace(/^.*::/,'');const axis=FORWARD_AXES[axisName];
     if(dummyLength>0&&axis){for(const leaf of items.filter(it=>!items.some(x=>x.parent===it.index)))items.push({...leaf,damping:value(g,'Damping','None')??leaf.damping,stiffness:value(g,'Stiffness','None')??leaf.stiffness,radius:value(g,'Radius','None')??leaf.radius,limitAngle:value(g,'LimitAngle','None')??leaf.limitAngle,bone:null,parent:leaf.index,index:items.length,name:leaf.name+'#dummy',dummy:{axis:axis.clone(),length:dummyLength*.01},location:new Vector3(),prev:new Vector3(),pose:new Vector3(),poseQ:new Quaternion(),length:0});}
     else if(dummyLength>0)this.skipped.push({root:rootName,reason:'dummy-axis-unknown'});
     for(const it of items)it.children=items.filter(x=>x.parent===it.index).length;
     const framerate=Number.isFinite(chain.Advanced?.TargetFramerate)&&chain.Advanced.TargetFramerate>0?chain.Advanced.TargetFramerate:60;
     const capsules=[],planes=[],spheres=[];this.chains.push({root:rootName,items,framerate,source:entry.dataAsset,capsules,planes,spheres,parentScale:bone.parent?bone.parent.getWorldScale(new Vector3()).x:1});
     // Limits are built from the driving bone's frame: location = bone * offset, rotation = bone * offset rotation.
     const limit=(l,kind)=>{const name=l.bFromMesh?l.MeshBoneName:l.DrivingBone?.BoneName;const driver=name&&name!=='None'?(findNode(root,name)??findNode(root,entry.nodePrefix+name)):null;
      if(!driver){this.skipped.push({[kind]:name,reason:'driving-bone-missing'});return null;}
      return {driver,offset:UE_TO_GLTF(l.OffsetLocation).multiplyScalar(.01),rotation:ueRotatorToGltf(l.OffsetRotation),radius:(l.Radius??0)*.01,length:(l.Length??0)*.01};};
     for(const cap of chain.Advanced?.CapsuleLimits??[]){const c=limit(cap,'capsule');if(c&&c.radius>0&&c.length>0)capsules.push(c);}
     for(const pl of chain.Advanced?.PlanarLimits??[]){const c=limit(pl,'plane');if(c)planes.push(c);}
     for(const sp of chain.Advanced?.SphericalLimits??[]){const c=limit(sp,'sphere');if(c&&c.radius>0)spheres.push({...c,inner:/Inner/.test(String(sp.LimitType??''))});}
    }catch(error){this.skipped.push({root:chain?.ModifyTarget?.RootBone?.BoneName,reason:String(error.message).slice(0,120)});}
   }
  }
  root.updateMatrixWorld(true);let low=Infinity,high=-Infinity;root.traverse(n=>{if(n.isBone){const y=n.getWorldPosition(tmp).y;low=Math.min(low,y);high=Math.max(high,y);}});this.height=high>low?high-low:0;
  // Capsule limits belong to their own chain (KawaiiPhysics semantics).
  this.summary={chains:this.chains.length,bones:this.chains.reduce((n,c)=>n+c.items.filter(i=>!i.dummy).length,0),dummies:this.chains.reduce((n,c)=>n+c.items.filter(i=>i.dummy).length,0),capsules:this.chains.reduce((n,c)=>n+c.capsules.length,0),planes:this.chains.reduce((n,c)=>n+c.planes.length,0),spheres:this.chains.reduce((n,c)=>n+c.spheres.length,0),skipped:this.skipped.length};
 }
 unit(){return this.root.matrixWorld.getMaxScaleOnAxis()||1;}
 reset(){for(const c of this.chains)for(const it of c.items){it.location.copy(it.pose);it.prev.copy(it.pose);}this.accumulator=0;}
 capturePose(){const s=this.unit();for(const c of this.chains)for(const it of c.items){
   if(it.dummy){const leaf=c.items[it.parent];it.pose.copy(it.dummy.axis).applyQuaternion(leaf.poseQ).multiplyScalar(it.dummy.length*s).add(leaf.pose);it.poseQ.copy(leaf.poseQ);}
   else{it.bone.getWorldPosition(it.pose);it.bone.getWorldQuaternion(it.poseQ);}
   if(it.parent>=0)it.length=it.pose.distanceTo(c.items[it.parent].pose);}}
 frame(l){const s=this.unit();return {center:new Vector3().copy(l.offset).applyMatrix4(l.driver.matrixWorld),q:l.driver.getWorldQuaternion(new Quaternion()).multiply(l.rotation),s};}
 // KawaiiPhysics order: sphere, capsule, planar. UE local Z (capsule axis, plane normal) is glTF local Y.
 collide(it,radius,chain){const point=it.location;
  for(const sp of chain.spheres){const {center,s}=this.frame(sp),d=point.clone().sub(center),dist=d.length();
   if(sp.inner){const lim=Math.max(sp.radius*s-radius,0);if(dist>=lim)point.copy(dist>1e-9?center.addScaledVector(d.divideScalar(dist),lim):center);}
   else{const lim=sp.radius*s+radius;if(dist<=lim&&dist>1e-9)point.addScaledVector(d.divideScalar(dist),lim-dist);}}
  for(const cap of chain.capsules){
   const {center,q,s}=this.frame(cap),axis=new Vector3(0,1,0).applyQuaternion(q);
   const half=cap.length*.5*s,r=cap.radius*s+radius;const d=point.clone().sub(center);let t=MathUtils.clamp(d.dot(axis),-half,half);
   const closest=center.clone().addScaledVector(axis,t),off=point.clone().sub(closest),len=off.length();if(len<r&&len>1e-6)point.copy(closest.addScaledVector(off.divideScalar(len),r));
  }
  for(const pl of chain.planes){
   const {center,q}=this.frame(pl),n=new Vector3(0,1,0).applyQuaternion(q).normalize();
   const dist=point.clone().sub(center).dot(n),prevDist=it.prev.clone().sub(center).dot(n),crossed=(dist<0)!==(prevDist<0)||dist===0;
   if(dist*dist<radius*radius||crossed)point.addScaledVector(n,-dist).addScaledVector(n,radius);
  }
 }
 // Order follows KawaiiPhysics SimulateOnce: forces and stiffness for every bone, then
 // collisions, then angle limit and bone length restoration parent-first.
 simulate(dt){
  const unit=this.unit();
  for(const c of this.chains){if(this.keyed.has(c))continue;
   const exponent=c.framerate*dt,items=c.items;items[0].location.copy(items[0].pose);items[0].prev.copy(items[0].pose);
   for(let i=1;i<items.length;i++){const it=items[i],p=items[it.parent];
    const velocity=tmp.copy(it.location).sub(it.prev);it.prev.copy(it.location);it.location.addScaledVector(velocity,1-MathUtils.clamp(it.damping,0,1));
    const poseTarget=tmp2.copy(p.location).add(it.pose).sub(p.pose);it.location.lerp(poseTarget,1-Math.pow(1-MathUtils.clamp(it.stiffness,0,1),exponent));
   }
   if(c.capsules.length||c.planes.length||c.spheres.length)for(let i=1;i<items.length;i++)this.collide(items[i],items[i].radius*.01*unit,c);
   for(let i=1;i<items.length;i++){const it=items[i],p=items[it.parent];
    const dir=it.location.clone().sub(p.location);if(dir.lengthSq()<1e-12)dir.copy(it.pose).sub(p.pose);dir.normalize();
    if(it.limitAngle>0){const poseDir=it.pose.clone().sub(p.pose).normalize(),angle=dir.angleTo(poseDir),limit=MathUtils.degToRad(it.limitAngle);if(angle>limit){const axis=poseDir.clone().cross(dir).normalize();if(axis.lengthSq()>0)dir.copy(poseDir).applyAxisAngle(axis,limit);}}
    it.location.copy(p.location).addScaledVector(dir,it.length);
   }
  }
 }
 apply(){
  for(const c of this.chains){if(this.keyed.has(c))continue;const items=c.items;
   // Rotation goes to a real parent with exactly one child (KawaiiPhysics ApplySimulateResult).
   for(const it of items){if(it.dummy||it.children!==1)continue;const child=items.find(x=>x.parent===it.index);
    const poseVec=child.pose.clone().sub(it.pose),simVec=child.location.clone().sub(it.location);if(poseVec.lengthSq()<1e-12||simVec.lengthSq()<1e-12)continue;
    // KawaiiPhysics: rotation = FindBetween(poseVector, simulatedVector) * poseRotation.
    const delta=qa.setFromUnitVectors(poseVec.normalize(),simVec.normalize());
    // Viewer strength: scale the simulated rotation angle (1 = original settings, 0 = pose, 2 = double).
    if(this.scale!==1){const angle=2*Math.acos(MathUtils.clamp(delta.w,-1,1)),half=Math.sin(angle/2);if(half>1e-9)delta.setFromAxisAngle(tmp.set(delta.x/half,delta.y/half,delta.z/half).normalize(),Math.min(angle*this.scale,Math.PI));}
    const world=qb.copy(it.poseQ).premultiply(delta);
    const parentWorld=it.bone.parent?it.bone.parent.getWorldQuaternion(new Quaternion()):new Quaternion();it.bone.quaternion.copy(parentWorld.invert().multiply(world));it.bone.updateMatrixWorld(true);
   }
  }
 }
 // Called by the rig after the animation pose is evaluated (matrices up to date).
 step(dt,time){
  if(!this.enabled||!this.chains.length)return;
  this.root.updateMatrixWorld(true);this.capturePose();
  if(this.lastTime===null||Math.abs(time-this.lastTime)>.25||!this.initialized){this.reset();this.initialized=true;}
  this.lastTime=time;
  if(dt>0){this.accumulator=Math.min(this.accumulator+dt,.25);const fixed=1/60;while(this.accumulator>=fixed){this.simulate(fixed);this.accumulator-=fixed;}}
  this.apply();
 }
 setEnabled(on){this.enabled=!!on;this.initialized=false;}
 setScale(value){this.scale=Number.isFinite(value)?Math.min(2,Math.max(0,value)):1;}
 // Original keyframes win: chains the clip itself animates are left to the clip.
 setClip(clip){if(!clip){this.keyed=new Set();return this.keyed;}let keyed=this.keyedCache.get(clip);
  if(!keyed){keyed=new Set(this.chains.filter(c=>chainKeyframeRatio(clip,c,this.height)>=KEYFRAME_PRIORITY_RATIO));this.keyedCache.set(clip,keyed);}
  this.keyed=keyed;this.initialized=false;return keyed;}
}
