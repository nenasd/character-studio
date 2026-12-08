function zzzReadiness(bindings = {}) {
  const actors=bindings.actors??[],avatars=bindings.avatarCandidates??[],meshes=bindings.meshes?.entries??[];
  if(!actors.length)return {extractable:false,code:'ACTOR_REFERENCE_MISSING',reason:'캐릭터 이름은 발견했지만 루트 Animator 참조가 아직 연결되지 않았습니다.'};
  if(!avatars.length)return {extractable:false,code:'AVATAR_REFERENCE_MISSING',reason:'루트 Animator는 발견했지만 해당 Avatar/스켈레톤 참조가 아직 연결되지 않았습니다.'};
  if(!meshes.length)return {extractable:false,code:'MESH_REFERENCE_MISSING',reason:'캐릭터와 Avatar는 발견했지만 실제 렌더링 메시 참조가 아직 연결되지 않았습니다.'};
  return {extractable:true,code:'REFERENCE_GRAPH_CANDIDATE',reason:'Actor·Avatar·메시 후보가 색인돼 있습니다. 이름 형식과 관계없이 원본 Renderer 참조를 검사하며 추출합니다.'};
}
module.exports={zzzReadiness};
