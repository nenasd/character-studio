// Retain only the original rig and morph binding metadata, never vertex,
// texture, or animation payloads, when regenerable model caches are cleared.
const transformFields=['name','children','translation','rotation','scale','matrix'];
const motionReferenceFields={
 scene:true,scenes:true,
 nodes:[{...Object.fromEntries(transformFields.map(field=>[field,true])),mesh:true,extras:{studioSourceFramePath:true}}],
 skins:[{joints:true,skeleton:true}],
 meshes:[{extras:{studioSourceMorphs:true}}]
};

function compactMotionReference(ref){
 if(!Array.isArray(ref?.nodes))throw Error('모션 기준 골격을 보존하지 못했습니다.');
 const skeleton={asset:{version:'2.0'},scene:ref.scene??0,scenes:ref.scenes,
  nodes:ref.nodes.map(n=>({...Object.fromEntries(transformFields.filter(k=>n[k]!==undefined).map(k=>[k,n[k]])),
   ...(typeof n.extras?.studioSourceFramePath==='string'?{extras:{studioSourceFramePath:n.extras.studioSourceFramePath}}:{})})),
  skins:(ref.skins??[]).map(s=>({joints:s.joints,...(s.skeleton===undefined?{}:{skeleton:s.skeleton})}))};
 const surfaces=[];
 for(const node of ref.nodes){
  if(node.mesh===undefined)continue;
  const metadata=ref.meshes?.[node.mesh]?.extras?.studioSourceMorphs;if(metadata===undefined)continue;
  if(metadata.version!==1||metadata.sourceFramePath!==node.extras?.studioSourceFramePath)throw Error('원본 모프 연결 기록이 다릅니다.');
  surfaces.push(metadata);
 }
 if(surfaces.length)skeleton.extras={studioSourceMorphBindings:{version:1,surfaces}};
 return skeleton;
}
module.exports={compactMotionReference,motionReferenceFields};
