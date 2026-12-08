import test from 'node:test';
import assert from 'node:assert/strict';
import {BufferGeometry,Float32BufferAttribute,Uint16BufferAttribute,MeshStandardMaterial,SkinnedMesh,Mesh,Bone,Skeleton,Group,Texture,ShaderLib} from 'three';
import {validateSourceOutline,prepareSourceOutlines,attachSourceOutlines,sourceOutlineMeshes,setSourceOutlinesEnabled} from '../src/core/source-outline.js';
import {ResourceScope} from '../src/core/resource-scope.js';
import {unityOutlinePlan,installUnityOutline,OUTLINE_ANALYZED_SHADERS} from '../tools/unity-outline.mjs';

const config=(over={})=>({version:1,defaultEnabled:true,model:'source-front-cull-pass-inverted-hull-approximation',width:1,zOffset:.01,colors:[[1,1,1],[1,.2,.2],[1,1,1],[1,1,1],[1,1,1]],
 regionThresholds:[.8,.6,.4,.2],regionTexture:null,vertexAttributes:{color:'_SOURCE_COLOR',tangent:'_SOURCE_TANGENT',normalTangentSpace:'_SOURCE_TEXCOORD_1'},tangentFrame:{bitangent:'-cross(normal,tangent)*w'},...over});

function geometry({channels=true}={}){
 const g=new BufferGeometry();g.setAttribute('position',new Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));g.setAttribute('normal',new Float32BufferAttribute([0,0,1,0,0,1,0,0,1],3));
 g.setAttribute('uv',new Float32BufferAttribute([0,0,1,0,0,1],2));g.setAttribute('skinIndex',new Uint16BufferAttribute([0,0,0,0,0,0,0,0,0,0,0,0],4));g.setAttribute('skinWeight',new Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
 if(channels){g.setAttribute('_source_color',new Float32BufferAttribute(new Array(12).fill(.5),4));g.setAttribute('_source_tangent',new Float32BufferAttribute([1,0,0,-1,1,0,0,-1,1,0,0,-1],4));g.setAttribute('_source_texcoord_1',new Float32BufferAttribute(new Array(6).fill(0),2));}
 g.addGroup(0,3,0);g.addGroup(0,3,1);return g;
}
function skinned(materials,opts){const bone=new Bone();const mesh=new SkinnedMesh(geometry(opts),materials);mesh.add(bone);mesh.bind(new Skeleton([bone]));mesh.name='Body';const root=new Group();root.add(mesh);return {root,mesh};}

test('outline contract validation rejects unsupported inputs',()=>{
 assert.equal(validateSourceOutline(config()).width,1);
 for(const bad of [{version:2},{width:0},{width:Infinity},{colors:[[1,1,1]]},{regionThresholds:[.5]},{vertexAttributes:{color:'COLOR_0'}},{tangentFrame:{bitangent:'cross'}},{regionTexture:{index:'0'}}])
  assert.throws(()=>validateSourceOutline(config(bad)),/source outline/i);
});

test('outline mesh shares geometry/skeleton, uses placeholders for non-outline slots and is owned by the scope',()=>{
 const withOutline=new MeshStandardMaterial({name:'A'});withOutline.userData.studioOutline=config();const plain=new MeshStandardMaterial({name:'B'});
 const {root,mesh}=skinned([withOutline,plain]);const scope=new ResourceScope();
 assert.equal(attachSourceOutlines(root,scope),1);
 const [outline]=sourceOutlineMeshes(root);
 assert.equal(outline.parent,mesh);assert.equal(outline.geometry,mesh.geometry);assert.equal(outline.skeleton,mesh.skeleton);assert.ok(outline.isSkinnedMesh);
 assert.equal(outline.material[0].side,1,'back faces (inverted hull)');assert.equal(outline.material[1].visible,false);assert.ok(outline.material[1].userData.studioOutlinePlaceholder);
 assert.ok(outline.material.every(m=>scope.materials.has(m)),'outline materials are released with the model');
 assert.equal(outline.visible,true,'default on');assert.equal(outline.castShadow,false);assert.equal(outline.userData.studioOutline,true);
 assert.equal(attachSourceOutlines(root,scope),0,'outline meshes are never outlined again');
 assert.equal(setSourceOutlinesEnabled(root,false),1);assert.equal(outline.visible,false);assert.equal(root.userData.studioOutlines.enabled,false);
 setSourceOutlinesEnabled(root,true);assert.equal(outline.visible,true);
});

test('meshes without original auxiliary channels or outline configs are left unchanged',()=>{
 const m=new MeshStandardMaterial();m.userData.studioOutline=config();
 assert.equal(attachSourceOutlines(skinned([m,m],{channels:false}).root,new ResourceScope()),0);
 assert.equal(attachSourceOutlines(skinned([new MeshStandardMaterial(),new MeshStandardMaterial()]).root,new ResourceScope()),0);
});

test('shader patch anchors exist in the installed three.js basic material program',()=>{
 const m=new MeshStandardMaterial();m.userData.studioOutline=config();m.map=new Texture();m.studioOutlineRegionMap=new Texture();
 const {root}=skinned([m,m]);attachSourceOutlines(root,new ResourceScope());const outline=sourceOutlineMeshes(root)[0].material[0];
 const shader={uniforms:{},vertexShader:ShaderLib.basic.vertexShader,fragmentShader:ShaderLib.basic.fragmentShader};outline.onBeforeCompile(shader);
 for(const s of ['studioOutlineDir','skinMatrix * vec4(studioOutlineDir','gl_Position = projectionMatrix * mvPosition;','_source_color.g - 0.502'])assert.ok(shader.vertexShader.includes(s),s);
 assert.ok(!shader.vertexShader.includes('#include <project_vertex>'),'projection replaced');
 assert.ok(shader.fragmentShader.includes('studioOutlineRegion')&&shader.fragmentShader.includes('0.8 - 0.2'),'region tint and value darkening applied');
 assert.ok(shader.uniforms.studioOutlineWidth&&shader.uniforms.studioOutlineUnit&&shader.uniforms.studioOutlineColors.value.length===5);
});

test('prepare loads the region texture onto the source material',async()=>{
 const m=new MeshStandardMaterial();m.userData.studioOutline=config({regionTexture:{index:0}});const scene=new Group();const mesh=new Mesh(new BufferGeometry(),m);scene.add(mesh);
 const source=new Texture();await prepareSourceOutlines({scene,parser:{json:{textures:[{}]},getDependency:async()=>source}});
 assert.ok(m.studioOutlineRegionMap?.isTexture);assert.notEqual(m.studioOutlineRegionMap,source,'cloned data texture');
 const bad=new MeshStandardMaterial();bad.userData.studioOutline=config({regionTexture:{index:3}});const s2=new Group();s2.add(new Mesh(new BufferGeometry(),bad));
 await prepareSourceOutlines({scene:s2,parser:{json:{textures:[{}]},getDependency:async()=>source}});
 assert.equal(bad.userData.studioOutline,undefined,'invalid outline is skipped, model load continues');
 assert.equal(s2.userData.studioOptionalFailures[0].feature,'outline-prepare');assert.match(s2.userData.studioOptionalFailures[0].reason,/region texture/);
 const invalid=new MeshStandardMaterial({name:'X'});invalid.userData.studioOutline=config({width:-1});const s3=new Group();s3.add(new Mesh(new BufferGeometry(),invalid));
 await prepareSourceOutlines({scene:s3,parser:{json:{textures:[]},getDependency:async()=>source}});assert.equal(invalid.userData.studioOutline,undefined);assert.equal(s3.userData.studioOptionalFailures.length,1);
});

const sha=[...OUTLINE_ANALYZED_SHADERS][0];
const source=(over={})=>({floats:{_Outline:1,_OutlineWidth:1.2,_MaxOutlineZOffset:.01,...over.floats},ints:{},colors:{_OutlineColor:[1,1,1,1],_OutlineColor2:[.5,.5,.5,1],...over.colors},
 shader:{name:'Any/Custom',compiled:{sha256:over.sha??sha,passStates:over.passStates??[{id:'0/0',name:'ShadowCaster',tags:{LIGHTMODE:'SHADOWCASTER'},culling:{val:1,name:'<noninit>'}},{id:'0/1',name:'Main',tags:{},culling:{val:2,name:'<noninit>'}},{id:'0/2',name:'X',tags:{LightMode:'Custom'},culling:{val:0,name:'_CullProp'}}]}}});

test('outline plan requires a non-auxiliary front-culled source pass and valid material values',()=>{
 assert.equal(unityOutlinePlan(source()),null,'front cull only on an auxiliary pass or via a property that is not front');
 const front=s=>source({...s,passStates:[{id:'0/1',name:'P',tags:{LightMode:'Anything'},culling:{val:0,name:'_OutlineCull'}}],floats:{_OutlineCull:1,...s?.floats}});
 const plan=unityOutlinePlan(front());assert.equal(plan.width,1.2);assert.deepEqual(plan.passes,[{id:'0/1',name:'P'}]);assert.equal(plan.formulaVerified,true);
 assert.ok(Math.abs(plan.colors[1][0]-.214)<.001,'sRGB colors are linearized');assert.deepEqual(plan.colors[4],plan.colors[0],'missing slots fall back to the primary color');assert.deepEqual(plan.missingColors,['_OutlineColor3','_OutlineColor4','_OutlineColor5']);
 assert.equal(unityOutlinePlan(front({floats:{_Outline:0}})),null);assert.equal(unityOutlinePlan(front({floats:{_OutlineWidth:0}})),null);
 assert.equal(unityOutlinePlan({...front(),colors:{}}),null);
 assert.equal(unityOutlinePlan(front({sha:'other'})).formulaVerified,false);
});

test('installed outline config passes the viewer contract',async()=>{
 const plan=unityOutlinePlan(source({passStates:[{id:'0/1',name:'P',tags:{},culling:{val:1,name:'<noninit>'}}],sha:'other'}));const material={},row={issues:[]};
 await installUnityOutline(material,row,plan,{ref:{parameter:'_OtherDataTex'}},async()=>({info:{index:7}}));
 assert.equal(validateSourceOutline(material.extras.studioOutline).regionTexture.index,7);assert.equal(material.extras.studioOutline.defaultEnabled,true);
 assert.deepEqual(row.issues.map(i=>i.code),['source-outline-formula-reused-from-analyzed-shader']);
 const r2={issues:[]},m2={};await installUnityOutline(m2,r2,plan,{ref:{}},async()=>{throw Error('missing');});
 assert.equal(m2.extras.studioOutline.regionTexture,null);assert.equal(r2.issues[0].code,'source-outline-region-texture-unavailable');
});

test('an attach error removes that outline, keeps the model and records the failure',()=>{
 const m=new MeshStandardMaterial({name:'A'});m.userData.studioOutline=config();const {root,mesh}=skinned([m,m]);
 const scope={material(){throw Error('scope failure');}};
 assert.equal(attachSourceOutlines(root,scope),0);assert.equal(sourceOutlineMeshes(root).length,0);assert.ok(mesh.parent===root);
 assert.deepEqual(root.userData.studioOptionalFailures.map(f=>f.feature),['outline-attach']);
});
