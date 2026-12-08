import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {unityMatcapPreviewPlan,installUnityMatcapPreview} from '../tools/unity-matcap.mjs';

// Original synthetic contracts: deliberately relocated buffers and reordered
// packed fields. Runtime pool IDs have no relationship to these local slots.
const c=value=>({kind:'constant',value});
function fixture(){
 const source={floats:{_MatCap:1},ints:{},colors:{},keywords:{status:'verified',values:['_MATCAP_ON']},textures:[]};
 for(const [region,tint] of [[0,[.2,.4,.6,1]],[2,[.8,.5,.1,.7]]]){
  const suffix=region?String(region+1):'';
  source.textures.push({parameter:`_MatCapTex${suffix}`,source:{fixture:'original-synthetic',pathId:String(47+region)},file:`arbitrary-ref-${region}.png`,referencePresent:true,scale:[2,3],offset:[.1,.2]});
  source.colors[`_MatCapColorTint${suffix}`]=tint;
  for(const [name,value] of Object.entries({MatCapTexID:100,MatCapColorBurst:1.7,MatCapAlphaBurst:.3,MatCapUSpeed:.25,MatCapVSpeed:-.5,MatCapBlendMode:region?2:1,MatCapRefract:region?1:0,RefractDepth:.6}))source.floats[`_${name}${suffix}`]=value;
 }
 const arrays=(buffer,base,reverse)=>[
  {buffer,base,length:3,dimension:4,name:'_MatCapColorTintArray'},
  {buffer,base:base+13,length:3,dimension:4,name:reverse?'_MatCapUSpeed_MatCapAlphaBurst_MatCapColorBurst_MatCapTexID':'_MatCapTexID_MatCapColorBurst_MatCapAlphaBurst_MatCapUSpeed'},
  {buffer,base:base+29,length:3,dimension:4,name:reverse?'_RefractDepth_MatCapRefract_MatCapBlendMode_MatCapVSpeed':'_MatCapVSpeed_MatCapBlendMode_MatCapRefract_RefractDepth'}
 ];
 const programs=['synthetic-one','synthetic-two'];
 const recovered={inputs:{MatcapRegion:{expression:c(2),provenance:{programHashes:[...programs]}},MatcapMask:{expression:c(.7),provenance:{programHashes:[...programs]}}},matcapContracts:programs.map((sha256,i)=>({sha256,arrayParameter:'_MatCap2DArray',arrays:arrays(i?11:5,i?91:7,!!i)}))};
 return {source,recovered};
}
const planFrom=f=>unityMatcapPreviewPlan(f.source,f.recovered);
const linear=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;

test('saved MatCap source opt-in requires both an active source flag and verified keyword',()=>{
 const valid=fixture();assert.ok(planFrom(valid).layers);
 for(const mutate of [f=>f.source.floats._MatCap=0,f=>delete f.source.floats._MatCap,f=>f.source.keywords.status='unverified',f=>f.source.keywords.values=[],f=>f.source.keywords.values=['_UNRELATED_ON']]){const f=fixture();mutate(f);assert.equal(planFrom(f),null);assert.equal(f.source.textures.length,2,'Retained texture presence cannot enable the preview');}
});

test('metadata contracts support relocated arrays and reordered packed components without remapping runtime pool IDs',()=>{
 const f=fixture(),original=structuredClone(f),plan=planFrom(f);
 assert.equal(plan.regionCount,3);assert.deepEqual(plan.layers.map(l=>l.region),[0,2]);assert.deepEqual(plan.programHashes,['synthetic-one','synthetic-two']);
 assert.deepEqual(plan.layers.map(l=>l.originalRuntimeLayerId),[100,100]);assert.ok(plan.layers.every(l=>l.region!==100));
 assert.deepEqual(plan.layers[0].reference,f.source.textures[0]);assert.deepEqual(plan.layers[1].reference,f.source.textures[1]);
 assert.deepEqual(plan.layers[0].tint,[.2,.4,.6].map(linear));assert.equal(plan.layers[0].colorBurst,1.7);assert.equal(plan.layers[0].alphaBurst,.3);assert.deepEqual(plan.layers[0].uvSpeed,[.25,-.5]);
 assert.equal(plan.layers[0].blendMode,'add');assert.equal(plan.layers[1].blendMode,'overlay');assert.equal(plan.layers[0].refraction,false);assert.equal(plan.layers[1].refraction,true);assert.equal(plan.layers[1].refractionDepth,.6);
 assert.deepEqual(plan.region,f.recovered.inputs.MatcapRegion.expression);assert.deepEqual(plan.mask,f.recovered.inputs.MatcapMask.expression);assert.deepEqual(f,original);
});

test('missing inputs and nonidentical program coverage cannot create a MatCap plan',()=>{
 for(const mutate of [f=>delete f.recovered.inputs.MatcapRegion,f=>delete f.recovered.inputs.MatcapMask,f=>f.recovered.matcapContracts=[]]){const f=fixture();mutate(f);assert.equal(planFrom(f).issue,'source-matcap-region-mask-or-array-contract-unresolved');}
 for(const mutate of [f=>f.recovered.matcapContracts.pop(),f=>f.recovered.matcapContracts[1].sha256='synthetic-one',f=>f.recovered.inputs.MatcapMask.provenance.programHashes=['synthetic-one','unrelated'],f=>f.recovered.inputs.MatcapRegion.provenance.programHashes=['synthetic-one']]){const f=fixture();mutate(f);assert.equal(planFrom(f).issue,'source-matcap-preview-program-disagreement');}
});

test('ambiguous layouts, invalid dimensions and unsupported region counts are rejected',()=>{
 for(const mutate of [f=>f.recovered.matcapContracts[0].arrays.pop(),f=>f.recovered.matcapContracts[0].arrays.push({...f.recovered.matcapContracts[0].arrays[0]}),f=>f.recovered.matcapContracts[1].arrays[1].dimension=3,f=>f.recovered.matcapContracts[1].arrays[1].length=2,f=>f.recovered.matcapContracts[1].arrays[2].name='_UnrelatedPackedFields']){const f=fixture();mutate(f);assert.equal(planFrom(f).issue,'source-matcap-preview-array-layout-unresolved');}
 for(const count of [0,9,1.5]){const f=fixture();for(const contract of f.recovered.matcapContracts)for(const array of contract.arrays)array.length=count;assert.equal(planFrom(f).issue,'source-matcap-preview-array-size-unsupported');}
});

test('missing named parameters, ambiguous references and unavailable 2D sources cannot be guessed',()=>{
 for(const mutate of [f=>delete f.source.floats._MatCapAlphaBurst,f=>delete f.source.colors._MatCapColorTint,f=>f.source.floats._MatCapColorBurst=-1,f=>f.source.floats._MatCapTexID=NaN,f=>f.source.floats.MatCapAlphaBurst=.8]){const f=fixture();mutate(f);assert.equal(planFrom(f).issue,'source-matcap-preview-parameters-unresolved');}
 const ambiguous=fixture();ambiguous.source.textures.push({...ambiguous.source.textures[0],source:{fixture:'another-original'}});assert.equal(planFrom(ambiguous).issue,'source-matcap-preview-ambiguous-texture');
 for(const mutate of [f=>f.source.textures=[],f=>f.source.textures.forEach(t=>t.referencePresent=false),f=>f.source.textures.forEach(t=>delete t.file)]){const f=fixture();mutate(f);assert.equal(planFrom(f).issue,'source-matcap-preview-no-exported-2d-reference');}
});

function installFixture(){const f=fixture();return {...f,plan:planFrom(f),material:{alphaMode:'MASK',alphaCutoff:.4,pbrMetallicRoughness:{baseColorFactor:[.1,.2,.3,.8],baseColorTexture:{index:6}},extras:{studioSurface:{version:1,toon:{model:'synthetic-palette'}}}},row:{issues:[]},baked:{file:path.resolve('synthetic-output/selector.png'),source:{fixture:'baked-selector'},width:8,height:4,statistics:[{min:0,max:2/255},{min:.1,max:.9}]}};}

test('install retains exact saved source references and gains while leaving base alpha and color intact',async()=>{
 const f=installFixture(),before=structuredClone(f.material),calls=[];
 await installUnityMatcapPreview(f.material,f.row,f.plan,f.baked,path.resolve('synthetic-output'),async(ref,options)=>{calls.push({ref,options});return {info:{index:30+calls.length}};});
 const preview=f.material.extras.studioSurface.matcapPreview;
 assert.equal(preview.defaultEnabled,false);assert.equal(preview.originalRuntimeArrayRecovered,false);assert.equal(preview.originalGlobalEnableRecovered,false);assert.equal(preview.originalLayerRemapRecovered,false);assert.equal(preview.originalRgbShaderReproduced,false);
 assert.deepEqual(preview.selectorTexture,{index:31});assert.equal(preview.regionCount,3);assert.deepEqual(preview.layers.map(l=>l.region),[0,2]);assert.deepEqual(preview.layers.map(l=>l.originalRuntimeLayerId),[100,100]);
 for(let i=0;i<2;i++){const layer=preview.layers[i],source=f.source.textures[i],planned=f.plan.layers[i];assert.deepEqual(layer.source,source.source);assert.equal(layer.sourceParameter,source.parameter);assert.deepEqual(layer.uvScale,source.scale);assert.deepEqual(layer.uvOffset,source.offset);for(const key of ['tint','colorBurst','alphaBurst','uvSpeed','blendMode','refraction','refractionDepth'])assert.deepEqual(layer[key],planned[key]);assert.deepEqual(calls[i+1].ref,source);assert.deepEqual(calls[i+1].options,{data:false,transform:false});}
 assert.deepEqual(calls[0].options,{data:true,transform:false});
 assert.deepEqual(f.material.pbrMetallicRoughness,before.pbrMetallicRoughness);assert.equal(f.material.alphaMode,before.alphaMode);assert.equal(f.material.alphaCutoff,before.alphaCutoff);assert.deepEqual(f.material.extras.studioSurface.toon,before.extras.studioSurface.toon);
 assert.equal(f.row.matcapPreview.defaultEnabled,false);assert.equal(f.row.matcapPreview.originalRuntimeArrayRecovered,false);assert.deepEqual(f.row.matcapPreview.programHashes,f.plan.programHashes);assert.deepEqual(f.row.issues,[]);
});

test('invalid selector or mask range statistics never install a preview or load textures',async()=>{
 for(const [channel,field,value] of [[0,'min',-.001],[0,'max',3/255],[1,'min',-.1],[1,'max',1.1],[0,'min',NaN],[1,'max',NaN],[0,'max',Infinity],[1,'max',.05]]){
  const f=installFixture();f.baked.statistics[channel][field]=value;const before=structuredClone(f.material);
  await installUnityMatcapPreview(f.material,f.row,f.plan,f.baked,path.resolve('synthetic-output'),()=>{assert.fail('Invalid input ranges must be rejected before loading textures');});
  assert.deepEqual(f.material,before);assert.equal(f.row.matcapPreview,undefined);assert.equal(f.row.issues[0].code,'source-matcap-preview-input-range-unverified');
 }
});
