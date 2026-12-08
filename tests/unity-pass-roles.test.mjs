import {test} from 'node:test';import assert from 'node:assert/strict';
import {unityPassLightMode,isAuxiliaryUnityPass,auxiliaryOnlyUnityPasses} from '../tools/unity-pass-roles.mjs';
import {Group,Mesh,BoxGeometry,MeshStandardMaterial} from 'three';
import {applySourceTextureMetadata} from '../src/core/source-textures.js';

test('source pass role uses tag keys and values case-insensitively, never a display name',()=>{
 assert.equal(unityPassLightMode({tags:{LIGHTMODE:'SHADOWCASTER'}}),'shadowcaster');
 assert.equal(isAuxiliaryUnityPass({name:'ShadowCaster',tags:{LightMode:'ForwardBase'}}),false);
 assert.equal(isAuxiliaryUnityPass({name:'Body',tags:{lightmode:'DepthOnly'}}),true);
 assert.equal(auxiliaryOnlyUnityPasses([{id:'0/0',tags:{LIGHTMODE:'ShadowCaster'}},{id:'0/1',tags:{LightMode:'CustomSurface'}}]),null);
 assert.equal(auxiliaryOnlyUnityPasses([]),null);
});
test('verified auxiliary-only roles preserve geometry and mesh visibility without drawing a placeholder surface',()=>{
 const root=new Group(),geometry=new BoxGeometry(),material=new MeshStandardMaterial(),mesh=new Mesh(geometry,material);mesh.castShadow=true;root.add(mesh);
 material.userData.studioPreviewPass={version:1,mode:'auxiliary-pipeline-only',status:'verified',basis:'serialized-lightmode-all-passes-auxiliary',passes:[{id:'0/0',lightMode:'shadowcaster'}]};
 applySourceTextureMetadata(root);assert.equal(material.colorWrite,false);assert.equal(material.depthWrite,false);
 assert.equal(mesh.visible,true);assert.equal(mesh.castShadow,true);assert.equal(mesh.geometry,geometry);
 const other=new MeshStandardMaterial();other.userData.studioPreviewPass={...material.userData.studioPreviewPass,passes:[{lightMode:'unknown-custom-surface'}]};root.add(new Mesh(geometry,other));applySourceTextureMetadata(root);assert.equal(other.colorWrite,true);
});
