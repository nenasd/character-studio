// Compare real existing job artifacts. Does not perform a new source scan.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {unzipSync} from 'fflate';
import {validateSourceAssemblySummary} from '../src/core/assembly-assessment.js';

const [oldModelFile,newModelFile,oldMotionFile,newMotionFile]=process.argv.slice(2);
if(!newMotionFile)throw Error('Provide previous/new model results and previous/new motion results');
const read=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const hash=async file=>createHash('sha256').update(await fs.readFile(file)).digest('hex');
const results=await Promise.all([oldModelFile,newModelFile,oldMotionFile,newMotionFile].map(read));
const checks=[];const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
const [oldModel,newModel,oldMotions,newMotions]=results;
const [before,after]=[oldModelFile,newModelFile].map(f=>path.join(path.dirname(path.resolve(f)),'prepared'));
const renderNames=async dir=>(await fs.readdir(dir,{recursive:true})).filter(n=>/\.(gltf|bin|png|glb|fbx)$/i.test(n)).sort();
const beforeNames=await renderNames(before),afterNames=await renderNames(after);
const rawPreparedPathsIdentical=JSON.stringify(beforeNames)===JSON.stringify(afterNames);
const isDerived=name=>name.startsWith('derived'+path.sep);
check(JSON.stringify(beforeNames.filter(n=>!isDerived(n)))===JSON.stringify(afterNames.filter(n=>!isDerived(n))),'Original prepared model, buffer and source texture paths are preserved');
const modelFiles=[];
for(const file of beforeNames.filter(n=>!isDerived(n)&&!n.endsWith('.gltf'))){const same=await hash(path.join(before,file))===await hash(path.join(after,file));check(same,'Unchanged model data: '+file);modelFiles.push({file,same});}
// A pre-existing bake key includes its source expression's absolute job path.
// Never call the resulting glTF bytes equal. Compare only these generated
// aliases by their actual image content, then require every other field equal.
const canonical=async dir=>{
  const gltf=await read(path.join(dir,'character.gltf')),aliases=new Map(),images=[];
  for(const [i,image] of (gltf.images??[]).entries()){
    const digest=await hash(path.join(dir,image.uri));images.push({index:i,sha256:digest});
    const match=image.uri.match(/^derived\/(?:alpha-)?([a-f0-9]{20})\.png$/);
    if(match){aliases.set(match[1],digest);image.uri='derived-sha256:'+digest;}
  }
  for(const material of gltf.materials??[])for(const binding of Object.values(material.extras?.studioTextureBindings??{})){
    const match=binding.source?.match(/^derived:(material-channels|metal-rough|opacity):([a-f0-9]{20})$/);
    if(match){if(!aliases.has(match[2]))throw Error('Derived provenance is not backed by a referenced image');binding.source='derived:'+match[1]+':sha256:'+aliases.get(match[2]);}
  }
  return {gltf,images};
};
const [canonicalBefore,canonicalAfter]=await Promise.all([canonical(before),canonical(after)]);
check(JSON.stringify(canonicalBefore.images)===JSON.stringify(canonicalAfter.images),'Every prepared image at its original texture index has identical SHA256');
check(JSON.stringify(canonicalBefore.gltf)===JSON.stringify(canonicalAfter.gltf),'All prepared geometry, material values and texture bindings match after content-verified derived aliases');
const sourceBefore=path.join(path.dirname(path.resolve(oldModelFile)),'export'),sourceAfter=path.join(path.dirname(path.resolve(newModelFile)),'export');
const raw=await read(path.join(sourceBefore,'character.gltf'));
const rawFiles=[...new Set(['character.gltf',...(raw.buffers??[]).map(b=>b.uri),...(raw.images??[]).map(i=>i.uri)])];
for(const file of rawFiles)check(await hash(path.join(sourceBefore,file))===await hash(path.join(sourceAfter,file)),'Unchanged original conversion output: '+file);
const motionMap=new Map(oldMotions.report.motions.map(m=>[m.source,m]));
check(motionMap.size===oldMotions.report.motions.length,'Baseline motion identities are unique');
check(newMotions.report.motions.length===motionMap.size,'Original motion count is preserved');
const seen=new Set(),motions=[];
for(const motion of newMotions.report.motions){
  const baseline=motionMap.get(motion.source);check(!!baseline&&!seen.has(motion.source),'Unique original motion: '+motion.source);seen.add(motion.source);
  const a=path.join(path.dirname(path.resolve(oldMotionFile)),'export',baseline.file);
  const b=path.join(path.dirname(path.resolve(newMotionFile)),'export',motion.file);
  const sameGltf=await hash(a)===await hash(b);check(sameGltf,'Unchanged motion glTF: '+motion.source);
  const ga=await read(a),gb=await read(b);check(ga.buffers.length===gb.buffers.length,'Motion buffer count preserved');
  let sameBuffers=true;
  for(const [i,buffer] of ga.buffers.entries()){
    const same=await hash(path.join(path.dirname(a),decodeURIComponent(buffer.uri)))===await hash(path.join(path.dirname(b),decodeURIComponent(gb.buffers[i].uri)));
    sameBuffers&&=same;
  }
  check(sameBuffers,'Unchanged motion values: '+motion.source);motions.push({source:motion.source,sameGltf,sameBuffers});
}
const contracts=[];
for(const [i,result] of [newModel,newMotions].entries()){
  const summary=validateSourceAssemblySummary(result.manifest.extraction.sourceAssembly);
  const zip=unzipSync(await fs.readFile(result.packageFile),{filter:e=>e.name===summary.source});
  check(!!zip[summary.source],'Source assessment file exists in '+(i?'motion':'model')+' package');
  const contract=JSON.parse(Buffer.from(zip[summary.source]).toString());
  check(JSON.stringify(contract.assembly)===JSON.stringify(summary.assembly),'Summary and packaged source evidence are identical');
  check(contract.modelRequested===(i===0),'Model and motion-only assembly scopes are distinct');
  check(contract.assembly?.assemblyVerified!==true,'Unknown source proof is not certified by successful packaging');
  contracts.push({operation:contract.operation,modelRequested:contract.modelRequested,relations:contract.relations?.length??0,diagnostic:contract.assembly?.diagnosticState??'not-requested',checks:contract.assembly?.checks??[]});
}
const report={recordedAt:new Date().toISOString(),status:'passed',scope:'Stored-artifact equality after actual production extraction, with packaged evidence contracts; not a certificate of complete original appearance',
  inputs:{oldModelFile,newModelFile,oldMotionFile,newMotionFile},checks,modelFiles,motions,contracts,
  originalModelFiles:rawFiles.length,preparedImages:canonicalBefore.images.length,rawPreparedPathsIdentical,
  rawPreparedGltfBytesIdentical:await hash(path.join(before,'character.gltf'))===await hash(path.join(after,'character.gltf')),
  derivedAliasLimitation:'Existing material bake hashes include source expressions with absolute job paths. Raw prepared names/glTF bytes differ; exact original conversion bytes and all bound image contents/material values were checked separately. No source identities were canonicalized.'};
await fs.writeFile('reports/unified-import/phase15-package-equality.json',JSON.stringify(report,null,2));
console.log(JSON.stringify({status:report.status,checks:checks.length,originalModelFiles:rawFiles.length,preparedImages:report.preparedImages,rawPreparedPathsIdentical,rawPreparedGltfBytesIdentical:report.rawPreparedGltfBytesIdentical,motions:motions.length,contracts:contracts.map(c=>({operation:c.operation,modelRequested:c.modelRequested,diagnostic:c.diagnostic,relations:c.relations}))}));
