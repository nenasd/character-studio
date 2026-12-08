const {test}=require('node:test');
const assert=require('node:assert/strict');
const {zzzReadiness}=require('../desktop/zzz-readiness.cjs');
test('both plain and split meshes may enter source-reference preflight',()=>{
 const source={actors:[{}],avatarCandidates:[{}],separateMeshPrefix:'SeparateMesh_Actor_',meshes:{entries:[{name:'Actor_Body'},{name:'Actor_Hair'}]}};
 assert.equal(zzzReadiness(source).extractable,true);
 assert.equal(zzzReadiness(source).code,'REFERENCE_GRAPH_CANDIDATE');
 assert.equal(zzzReadiness({...source,meshes:{entries:[]}}).code,'MESH_REFERENCE_MISSING');
 assert.equal(zzzReadiness({...source,meshes:{entries:[{name:'SeparateMesh_Actor_Body'}]}}).extractable,true);
});
test('actual NangongYu is enabled as a candidate without claiming completed extraction',()=>{
 const source=require('../catalog/zzz-discovery.json').characters.find(c=>c.id==='NangongYu').variants.find(v=>v.id==='default').sourceBindings;
 const result=zzzReadiness(source);assert.equal(result.extractable,true);assert.ok(result.reason.includes('검사'));
});

test('missing actual source identities cannot be bypassed by a recipe label',()=>{
 assert.equal(zzzReadiness({verifiedRecipe:'old-recipe.json'}).extractable,false);
});
