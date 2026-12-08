// Independent known-fixture verification, not a production material rule.
// Reads an already completed import job; never scans or modifies a game folder.
import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import pngjs from 'pngjs';import {unpack} from '../src/core/package.js';
const job=process.env.ROUGHNESS_JOB;if(!job)throw Error('Set ROUGHNESS_JOB to a completed native Odin material import job');
const packageFile=process.env.TEXTURE_PACKAGE??path.join(job,'character.charpack'),pack=unpack(await fs.readFile(packageFile));
const read=name=>JSON.parse(new TextDecoder().decode(pack.files.get(name))),audit=read('material-settings-audit.json'),doc=read(pack.manifest.model),native=JSON.parse(await fs.readFile(path.join(job,'export/result.json'))),images=new Map();
const expectedHashes=new Set(['82bc10a1534c8637ea26b021987c950442084082860ffc8e0af0808edb0f17a9','f8341436f6c0970accec49d42218d1176ba571bb6dce997a9c26b67b6afd9c75','d12f430e696d9a6b3118b56141b9b5ad205a2439a58d6c6f00747cd4cd87eb7d']);
const linear=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4,unit=x=>Math.max(0,Math.min(1,x));
async function texture(slot,parameter){const ref=slot.textures.find(t=>t.parameter===parameter&&t.parameterAssociation==='GlobalParameter');assert.ok(ref?.file,'Missing fixture texture '+parameter);if(!images.has(ref.file))images.set(ref.file,pngjs.PNG.sync.read(await fs.readFile(ref.file)));return {ref,image:images.get(ref.file)};}
// Independent four-tap reconstruction at normalized output pixel centers.
function sample({ref,image},u,v,c){
 const px=u*image.width-.5,py=v*image.height-.5,left=Math.floor(px),top=Math.floor(py);let total=0;
 function address(i,n,mode){if(mode==='TA_Clamp')return Math.max(0,Math.min(n-1,i));if(mode==='TA_Mirror'){const p=((i%(n*2))+n*2)%(n*2);return p<n?p:n*2-p-1;}return ((i%n)+n)%n;}
 for(const yy of [top,top+1])for(const xx of [left,left+1]){const weight=(1-Math.abs(px-xx))*(1-Math.abs(py-yy));let value=image.data[(address(yy,image.height,ref.wrapT)*image.width+address(xx,image.width,ref.wrapS))*4+c]/255;if(c<3&&ref.srgb)value=linear(value);total+=weight*value;}return total;
}
function scalar(slot,name){const matches=slot.materialState.parameters.filter(p=>p.name===name&&p.association==='GlobalParameter');assert.equal(matches.length,1,'Missing/ambiguous fixture scalar '+name);assert.equal(typeof matches[0].value,'number');return matches[0].value;}
const rows=[];let pixelChecks=0;
for(const row of audit.materials.filter(m=>m.inputs?.Roughness?.evidence==='compiled-material-input'&&m.inputs.Roughness.provenance.shaderHashes?.every(h=>expectedHashes.has(h)))){
 assert.deepEqual(new Set(row.inputs.Roughness.provenance.shaderHashes),expectedHashes,'Fixture shaders changed; re-inspect before reusing the reference formula');assert.equal(row.inputs.Roughness.provenance.output,'Material.Roughness');
 assert.ok(row.inputs.Roughness.provenance.deferredStages.includes('subsequent-shading-model-corrections'));
 const slot=[...native.materialSlots,...native.parts.flatMap(p=>p.materialSlots)].find(s=>s.slot===row.slot);assert.ok(slot);
 const mask=await texture(slot,'mask_roug_metal'),base=await texture(slot,'base_color'),decal=await texture(slot,'Face_decal');
 const material=doc.materials.find(m=>m.name===row.slot),tex=doc.textures[material.pbrMetallicRoughness.metallicRoughnessTexture.index],output=pngjs.PNG.sync.read(Buffer.from(pack.files.get(doc.images[tex.source].uri)));
 assert.equal(material.pbrMetallicRoughness.roughnessFactor,1);assert.equal(material.pbrMetallicRoughness.metallicFactor,1);assert.ok(row.applied.metallicRoughness.roughness);
 assert.equal(output.width,Math.max(mask.image.width,base.image.width,decal.image.width));assert.equal(output.height,Math.max(mask.image.height,base.image.height,decal.image.height));
 const power=scalar(slot,'Roughness_power'),metal=scalar(slot,'Roughness_metal'),skin=scalar(slot,'skin_Roughness_power'),skinOn=scalar(slot,'skin_channl_ON'),metalIntensity=scalar(slot,'metal_int');let maxRoughError=0,maxMetalError=0;
 for(let j=0;j<257;j++){
  const i=(j*7919)%(output.width*output.height),u=(i%output.width+.5)/output.width,v=(Math.floor(i/output.width)+.5)/output.height;
  const g=sample(mask,u,v,1),b=sample(mask,u,v,2),alpha=Math.min(Math.max(sample(base,u,v,3),0),skinOn),start=g*power-b*metal;
  let rough=Math.max(.15,Math.min(1,start+alpha*(g*skin-start)));
  const d=sample(decal,u,v,0),low=d*12.92,high=Math.pow(Math.max(d,0),.416667)*1.055-.055,converted=Math.abs(d-.003131)>1e-5?(d>=.003131?high:low):low;
  rough=unit(rough+.3*converted*rough);
  const expectedRough=Math.round(rough*255),expectedMetal=Math.round(unit(b+b*(b*metalIntensity-b))*255),rError=Math.abs(output.data[4*i+1]-expectedRough),mError=Math.abs(output.data[4*i+2]-expectedMetal);
  maxRoughError=Math.max(maxRoughError,rError);maxMetalError=Math.max(maxMetalError,mError);assert.ok(rError<=1,`${row.slot}: roughness differs at ${i}: ${rError}`);assert.ok(mError<=1,`${row.slot}: metallic differs at ${i}: ${mError}`);pixelChecks+=2;
 }
 let minimum=255,maximum=0;for(let i=1;i<output.data.length;i+=4){minimum=Math.min(minimum,output.data[i]);maximum=Math.max(maximum,output.data[i]);}assert.ok(maximum>minimum,'Fixture roughness must vary across the surface');
 rows.push({slot:row.slot,width:output.width,height:output.height,roughnessRange:[minimum,maximum],maxRoughByteError:maxRoughError,maxMetalByteError:maxMetalError,shaderHashes:row.inputs.Roughness.provenance.shaderHashes,provenance:row.inputs.Roughness.provenance});
}
assert.equal(rows.length,3,'Expected three active fixture materials');
const result={status:'passed',scope:'Known Odin shader fixture; independent scalar formula and source-pixel sampling. Not general game support or full skin-shader validation.',packageFile,pipelineJob:job,pixelChecks,materials:rows};
await fs.mkdir('reports/harness',{recursive:true});await fs.writeFile('reports/harness/odin-material-roughness.json',JSON.stringify(result,null,2));console.log(JSON.stringify({status:result.status,materials:rows.length,pixelChecks,roughnessByteErrors:rows.map(r=>r.maxRoughByteError),metallicByteErrors:rows.map(r=>r.maxMetalByteError)}));
