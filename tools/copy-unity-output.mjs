import fs from 'node:fs/promises';
import path from 'node:path';

// Preserve the existing FBX sidecars and glTF URI dependencies through the same
// staging boundary. A parser's output path is data, never an arbitrary file read.
export async function copyUnityOutput(output,prepared,model,{models=[]}={}){
 output=await fs.realpath(output);prepared=path.resolve(prepared);
 function confined(root,relative){const file=path.resolve(root,relative),rel=path.relative(root,file);if(!rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))throw Error('Unity output escaped export directory');return file;}
 const modelRelative=path.relative(output,path.resolve(model)),required=new Set();
 for(const modelFile of new Set([model,...models].map(m=>path.resolve(m)))){
 const relative=path.relative(output,modelFile);confined(output,relative);confined(output,path.relative(output,await fs.realpath(modelFile)));required.add(relative);
 if(path.extname(modelFile).toLowerCase()==='.gltf'){
  const doc=JSON.parse(await fs.readFile(modelFile,'utf8'));
  if(doc.asset?.version!=='2.0')throw Error('Unsupported Unity glTF version');
  for(const row of [...doc.buffers??[],...doc.images??[]]){
   if(!row.uri||row.uri.startsWith('data:'))continue;
   if(/^[a-z][a-z0-9+.-]*:|^[\\/]/i.test(row.uri))throw Error('External Unity glTF URI is not a local resource');
   const uri=decodeURIComponent(row.uri);
   if(/^[a-z][a-z0-9+.-]*:|^[\\/]/i.test(uri))throw Error('Decoded Unity glTF URI is not a local resource');
   required.add(path.relative(output,confined(output,path.join(path.dirname(relative),uri))));
  }
 }
 }
 const accepted=new Set(['unity-material-source.json','source-skin-bindings.json','source-renderer-materials.json','source-render-contexts.json','source-postprocessing.json','source-mesh-attributes.json','source-vertex-attributes.bin']);
 async function walk(dir){for(const entry of await fs.readdir(dir,{withFileTypes:true})){
  const file=path.join(dir,entry.name),rel=path.relative(output,file);
  if(entry.isDirectory())await walk(file);
  else if(entry.isFile()&&(/\.(fbx|png|jpg|jpeg|webp)$/i.test(file)||accepted.has(entry.name)||['unity-shaders/','unity-vertices/'].some(prefix=>rel.replaceAll('\\','/').startsWith(prefix))))required.add(rel);
 }}
 await walk(output);
 // Validate dependencies before publishing any staged resources.
 for(const relative of required){const file=confined(output,relative);confined(output,path.relative(output,await fs.realpath(file)));if(!(await fs.stat(file)).isFile())throw Error('Unity dependency is not a file');}
 for(const relative of required){const target=confined(prepared,relative);await fs.mkdir(path.dirname(target),{recursive:true});await fs.copyFile(confined(output,relative),target);}
 return {model:modelRelative.split(path.sep).join('/'),files:required.size};
}
