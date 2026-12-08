const {test}=require('node:test'),assert=require('node:assert/strict');
const {buildCharacterCatalog,partCandidates,roleOf}=require('../desktop/character-discovery.cjs');
const {auditFace}=require('../desktop/face-audit.cjs');
const entry=(name,where)=>({id:where+'/'+name,source:`OtherGame/Content/Character/${where}/${name}.uasset`,name,type:'Package',kind:'SkeletalMesh'});
test('modular player bodies group by class while face, head, hair and weapons remain parts',()=>{
 const body=entry('K_1001_BD','PC/Knight/Body/K_1001/BD/Mesh'),other=entry('K_1002_BD','PC/Knight/Body/K_1002/BD/Mesh');
 const face=entry('K_0000_FC','PC/Knight/Face/K_0000_FC/Mesh'),head=entry('K_1001_HD','PC/Knight/Body/K_1001/HD/Mesh'),hair=entry('K_0000_HR','PC/Knight/Hair/K_0000_HR/Mesh'),weapon=entry('K_0001_WP','PC/Knight/WP/K_0001/Mesh'),wolf=entry('Wolf','Mon/Wolf/Mesh');
 const catalog=buildCharacterCatalog([body,other,face,head,hair,weapon,wolf]);const player=catalog.characters.filter(c=>c.audience==='player');
 assert.equal(player.length,1);assert.equal(player[0].label,'Knight');assert.equal(player[0].variants.length,2);assert.equal(catalog.characters.find(c=>c.audience==='creature').variants[0].name,'Wolf');
 assert.equal(roleOf(head.name,head.source),'head');assert.equal(roleOf(face.name,face.source),'face');assert.equal(roleOf(hair.name,hair.source),'hair');assert.equal(roleOf(weapon.name,weapon.source),'weapon');
 assert.deepEqual(partCandidates(catalog,body.id,['face']).map(c=>c.id),[face.id]);assert.deepEqual(partCandidates(catalog,body.id,['head']).map(c=>c.id),[head.id]);assert.deepEqual(partCandidates(catalog,body.id,['hair']).map(c=>c.id),[hair.id]);
 assert.ok(catalog.members.has(weapon.id));assert.ok(partCandidates(catalog,body.id,['face','hair','head']).every(c=>!c.styleVerified&&!c.geometryCompatibilityVerified));
 const foreign=entry('K_0000_FC','PC/OtherClass/Face/K_0000_FC/Mesh');const extended=buildCharacterCatalog([body,face,foreign]);assert.deepEqual(partCandidates(extended,body.id,['face']).map(c=>c.id),[face.id]);
});
test('a head slot alone does not certify a face, and integrated/nonhuman faces remain explicitly confirmed',()=>{
 const body=entry('K_1001_BD','PC/Knight/Body/K_1001/BD/Mesh');
 assert.equal(auditFace({entry:body,parts:[{source:'Other/PC/Knight/Body/K_1001/HD/Mesh/K_1001_HD'}],candidateCount:7}).status,'unresolved');
 assert.equal(auditFace({entry:body,parts:[{source:'Other/PC/Knight/Face/K_0000_FC/Mesh/K_0000_FC'}],candidateCount:7}).status,'selected-part');
 assert.equal(auditFace({entry:body,choice:'embedded'}).status,'user-confirmed-embedded');assert.equal(auditFace({entry:body,choice:'none'}).status,'user-confirmed-absent');
 const animal=entry('Wolf','Mon/Wolf/Mesh');assert.equal(auditFace({entry:animal,choice:'embedded'}).status,'user-confirmed-embedded');
});
