const {roleOf}=require('./character-discovery.cjs');
function auditFace({entry={},components=[],parts=[],choice='unknown',candidateCount=0}){
 const role=roleOf(entry.name,entry.source),required=(entry.kind==='SkeletalMesh'||entry.type==='Animator'||entry.type==='SkeletalMesh'||entry.hasAnimation)&&!['weapon','hair','face','head','auxiliary'].includes(role);
 const selected=parts.filter(p=>roleOf(p.name??p.source?.split('/').pop()??'',p.source)==='face');
 let status='unresolved',message=candidateCount?`별도 얼굴 후보 ${candidateCount}개가 있습니다. 얼굴 프리셋을 선택하거나 메시 내 포함 여부를 확인하세요.`:'얼굴이 메시 안에 포함됐는지 별도 부품인지 미확인입니다.';
 const sourceFaces=components.filter(c=>roleOf((c.name??'')+'_'+(c.meshName??''),c.path??'')==='face'&&c.resolved&&c.included!==false&&c.active!==false);
 if(!required){status='not-required-for-part';message='개별 부품·일반 모델로 얼굴 조립 검사를 적용하지 않습니다.';}
 else if(sourceFaces.length){status='source-referenced';message='원본 계층에서 해석된 얼굴 후보가 연결돼 있습니다. 게임의 커스터마이징 값은 미검증입니다.';}
 else if(selected.length){status='selected-part';message='선택한 별도 얼굴 부품을 연결했습니다. 원본 커스터마이징 선택값은 미검증입니다.';}
 else if(choice==='embedded'){status='user-confirmed-embedded';message='얼굴이 현재 메시 안에 포함되어 있다고 사용자가 확인했습니다.';}
 else if(choice==='none'){status='user-confirmed-absent';message='원래 얼굴이 없는 외형이라고 사용자가 확인했습니다.';}
 return {required,status,message,candidateCount,originalStyleVerified:false,selected:selected.map(p=>({source:p.source,attachment:p.attachment}))};
}
module.exports={auditFace};
