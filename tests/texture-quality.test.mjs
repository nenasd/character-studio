import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Group,Mesh,BoxGeometry,MeshStandardMaterial,Texture,NearestFilter,SRGBColorSpace} from 'three';
import {applyTextureQuality} from '../src/core/texture-quality.js';

test('shared and custom textures gain hardware sampling without changing original pixels, UVs or semantics',()=>{
 const root=new Group(),image={width:2048,height:1024},t=new Texture(image);t.colorSpace=SRGBColorSpace;t.minFilter=NearestFilter;t.generateMipmaps=false;t.channel=2;t.offset.set(.2,.3);t.repeat.set(2,3);
 const m=new MeshStandardMaterial({map:t,roughness:.37,metalness:.61});m.studioSkinMap=t;const custom=new Texture({width:512,height:256});m.studioStrandMap=custom;
 root.add(new Mesh(new BoxGeometry(),m),new Mesh(new BoxGeometry(),m));
 const result=applyTextureQuality(root,16);
 assert.equal(result.textures,2);assert.equal(t.anisotropy,16);assert.equal(custom.anisotropy,16);assert.equal(t.image,image);assert.equal(t.colorSpace,SRGBColorSpace);assert.equal(t.minFilter,NearestFilter);assert.equal(t.generateMipmaps,false);assert.equal(t.channel,2);assert.deepEqual(t.offset.toArray(),[.2,.3]);assert.deepEqual(t.repeat.toArray(),[2,3]);assert.equal(m.roughness,.37);assert.equal(m.metalness,.61);
 const version=t.version;applyTextureQuality(root,16);assert.equal(t.version,version);
});
test('missing anisotropy capability falls back safely and shader texture uniforms participate',()=>{
 const root=new Group(),m=new MeshStandardMaterial(),texture=new Texture();m.uniforms={mask:{value:texture},gain:{value:2}};root.add(new Mesh(new BoxGeometry(),m));
 const result=applyTextureQuality(root,NaN);assert.equal(result.maximumAnisotropy,1);assert.equal(result.textures,1);assert.equal(texture.anisotropy,1);
});
