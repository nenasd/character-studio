import test from 'node:test';import assert from 'node:assert/strict';import {sampleMaterialImage,evaluateExpression,expressionTextures} from '../tools/material-bake.mjs';
import {bakeMetalRoughness} from '../tools/material-bake.mjs';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import pngjs from 'pngjs';
const image={width:2,height:1,data:Uint8Array.from([0,0,0,0,255,255,255,255])};
test('baking resamples mixed resolutions bilinearly in linear light and does not gamma-convert alpha',()=>{
 const a=sampleMaterialImage(image,{srgb:true},.5,.5);assert.deepEqual(a,[.5,.5,.5,.5]);assert.deepEqual(sampleMaterialImage(image,{srgb:false},.25,.5),[0,0,0,0]);
});
test('clamp, mirror and wrap address modes apply at the source texel boundary',()=>{
 assert.equal(sampleMaterialImage(image,{wrapS:'TA_Clamp'},0,.5)[0],0);assert.equal(sampleMaterialImage(image,{wrapS:'TA_Mirror'},0,.5)[0],0);assert.equal(sampleMaterialImage(image,{wrapS:'TA_Wrap'},0,.5)[0],.5);
});
test('conditional-only texture references are retained for baking and shared expression nodes are evaluated once',()=>{
 const leaf={kind:'texture',ref:{source:'Condition',file:'unused'}},expression={kind:'select',condition:{kind:'swizzle',a:leaf,channels:'r'},a:{kind:'add',a:{kind:'swizzle',a:leaf,channels:'r'},b:{kind:'swizzle',a:leaf,channels:'g'}},b:{kind:'constant',value:0}};let calls=0;
 assert.equal(expressionTextures(expression).size,1);assert.equal(evaluateExpression(expression,()=>{calls++;return [.2,.3,0,1];}),.5);assert.equal(calls,1);
});
test('one source sampled with different UV offsets retains independent metallic and roughness values',async()=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'offset-mask-'));try{const png=new pngjs.PNG({width:2,height:1});png.data.set(image.data);const file=path.join(folder,'input.png');await fs.writeFile(file,pngjs.PNG.sync.write(png));const channel=offset=>({kind:'swizzle',channels:'r',a:{kind:'texture',ref:{source:'same-source',file,srgb:false,uvOffset:offset}}});const result=await bakeMetalRoughness(channel([.5,0]),channel([0,0]),folder),out=pngjs.PNG.sync.read(await fs.readFile(result.file));assert.deepEqual([out.data[1],out.data[2],out.data[5],out.data[6]],[0,255,255,0]);}finally{await fs.rm(folder,{recursive:true,force:true});}
});
