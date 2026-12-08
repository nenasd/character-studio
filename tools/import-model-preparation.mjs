import {copyUnityOutput} from './copy-unity-output.mjs';

import {selectSecondaryPhysics} from './secondary-physics-selection.mjs';

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

import {prepareCue} from './prepare-cue-gltf.mjs';
import {prepareAion2BodyPreview,checkAion2BodyFormulaGuard,aion2BodyNormalPrograms} from './aion2-body-preview.mjs';
import {mergePart,registerPrimaryInstance} from './merge-gltf-parts.mjs';
import {orderAssemblyInstances} from './assembly-instances.mjs';
import {loadGltfBuffers} from './gltf-skin-usage.mjs';

import {prepareUnityMaterials} from './unity-materials.mjs';

const CUE_MOTION_BATCH_BYTES=32*1024*1024;

async function files(root) {
  const result = [];
  for (const e of await fs.readdir(root, { withFileTypes: true })) {
    const p = path.join(root, e.name);
    if (e.isDirectory()) result.push(...await files(p)); else if (e.isFile()) result.push(p);
  }
  return result;
}

// Convert reader output while preserving material/part/physics evidence and source textures.
export async function prepareImportModel({req,result,backend,workspace,job,output,run}) {
    const prepared = path.join(job, 'prepared'); await fs.mkdir(prepared);
    let model, motions = [], validation = {};
    if (req.backend === 'cue4parse') {
      const conversion = await prepareCue(result, prepared,{motionOnly:req.operation==='motions',deferredBatchBytes:req.operation==='motions'&&req.motionTransport==='deferred-batches-v1'?CUE_MOTION_BATCH_BYTES:0,referenceModel:req.motionReference,normalPrograms:aion2BodyNormalPrograms(req),aion2EyeColor:req.version==='GAME_Aion2'}); model = conversion.model; motions = conversion.motions; validation = conversion;
      // Embedded images remain in the GLB's BIN buffer; external textures retain their export paths.
      const doc = JSON.parse(await fs.readFile(path.join(prepared, model), 'utf8'));
      const bodyPreview=prepareAion2BodyPreview(doc,req,result);
      if(bodyPreview){
        // Body sliders only for the observed default assembly and the executable the formulas were verified against.
        if(bodyPreview.profile){bodyPreview.formulaGuard=await checkAion2BodyFormulaGuard(req.root);
        (doc.scenes[doc.scene??0].extras??={}).studioBodyPreview={profile:bodyPreview.profile,formulaGuard:bodyPreview.formulaGuard};}
        validation.sourceSectionVisibility=bodyPreview;
      }
      validation.parts = [];
      const componentParts=result.primaryInstance?orderAssemblyInstances(result.parts??[],result.primaryInstance):(result.parts??[]);
      if(result.primaryInstance)registerPrimaryInstance(doc,result.primaryInstance);
      for (const [i, part] of componentParts.entries()) {
        const prefix = `parts/${i}`, dir = path.join(prepared, prefix); await fs.mkdir(dir, { recursive: true });
        const conversion = await prepareCue({ ...part, motions: [] }, dir, { normalPrograms: aion2BodyNormalPrograms(req), aion2EyeColor: req.version === 'GAME_Aion2' });
        const incoming = JSON.parse(await fs.readFile(path.join(dir, conversion.model), 'utf8'));
        try{validation.parts.push({ source: part.source,instanceId:part.instanceId,materialBindings:conversion.materialBindings, ...mergePart(doc, incoming, prefix, part.attachment ?? { kind: 'shared' },{sourceBuffers:await loadGltfBuffers(incoming,dir)}) });}
        catch(error){throw new Error(`${part.source}: ${error.message}`);}
      }
      // Optional runtime secondary-physics evidence -> viewer sidecar. Never fails the model.
      try{const sp=result.secondaryPhysics;
        if(sp?.version===1&&Array.isArray(sp.physics)&&sp.physics.length){
          const prefixFor=new Map([[result.source,'']]);for(const [i,part] of componentParts.entries())if(!prefixFor.has(part.source))prefixFor.set(part.source,`parts__${i}__`);
          // Several blueprints (gameplay, menus, cinematics) may target one skeleton; see
          // secondary-physics-selection.mjs for the engine-standard evidence order.
          const {physics,skipped:ambiguous}=selectSecondaryPhysics(sp,prefixFor,{animClasses:{...(sp.assignedAnimClasses??{}),...(req.sourceAnimClasses??{})}});
          sp.skipped=[...(sp.skipped??[]),...ambiguous];
          await fs.writeFile(path.join(prepared,'source-secondary-physics.json'),JSON.stringify({version:1,model:'kawaii-physics-chain-approximation',units:'unreal-centimeters',status:sp.status,physics,skipped:(sp.skipped??[]).slice(0,200),usage:sp.usage??null}));
          validation.secondaryPhysics={status:sp.status,entries:physics.length,chains:physics.reduce((n,e)=>n+(e.chains?.length??0),0),skipped:sp.skipped?.length??0,ambiguous:ambiguous.length,bases:[...new Set(physics.map(e=>e.selection.basis))],usage:sp.usage?.actors?.state??'not-reported'};
        }else validation.secondaryPhysics={status:sp?.status??'not-reported',skipped:sp?.skipped?.length??0};
      }catch(error){validation.secondaryPhysics={status:'error',reason:String(error?.message??error).slice(0,200)};}
      validation.meshes = doc.meshes.length;validation.unresolvedTransparentSurfaces=doc.materials?.filter(m=>m.extras?.studioPreviewPass?.status==='unresolved').length??0;
      for (const image of doc.images ?? []) {
        if (!image.uri || image.uri.startsWith('data:')) continue;
        if ((await fs.stat(path.join(prepared, image.uri)).catch(() => null))?.isFile()) continue;
        const source = path.resolve(path.dirname(result.model), image.uri);
        if (!source.startsWith(output + path.sep)) throw new Error('Texture path escaped export directory');
        const target = `textures/${crypto.createHash('sha256').update(source).digest('hex').slice(0, 16)}${path.extname(source)}`;
        await fs.mkdir(path.join(prepared, 'textures'), { recursive: true }); await fs.copyFile(source, path.join(prepared, target)); image.uri = target;
      }
      await fs.writeFile(path.join(prepared, model), JSON.stringify(doc));
      // Preserve every upstream-decoded texture, including shader channels not bound by this viewer.
      for (const source of (await files(output)).filter(p => /\.png$/i.test(p))) {
        const target = path.join(prepared, 'source-textures', path.relative(output, source)); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.copyFile(source, target);
      }
    } else {
      const snapshot=path.join(output,'unity-material-source.json');
      if(await fs.access(snapshot).then(()=>true,()=>false)){
        const original=JSON.parse(await fs.readFile(snapshot,'utf8'));
        if(original.materials.some(m=>m.shader?.compiledInput?.status==='available'))await run('py',['-3',path.join(workspace,'tools/enrich-unity-shaders.py'),output],job);
      }
      const staged=await copyUnityOutput(output,prepared,result.model,{models:result.motionFiles??[]});model=staged.model;
      motions = result.motions.map(m=>({...m,...(m.file&&path.isAbsolute(m.file)?{file:path.relative(output,m.file).split(path.sep).join('/')}: {})}));
      validation.unityMaterials=await prepareUnityMaterials(prepared,{model});
    }
    return {prepared,model,motions,validation};
}
