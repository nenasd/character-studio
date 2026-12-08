import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { zipSync, strToU8 } from 'fflate';
import { makeFixture } from '../src/fixture.js';

// GLTFExporter uses the browser FileReader API; the exporter itself is reused intact.
globalThis.FileReader = class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(b=>{this.result=b;this.onloadend?.();}); }
  readAsDataURL(blob) { blob.arrayBuffer().then(b=>{this.result=`data:${blob.type};base64,${Buffer.from(b).toString('base64')}`;this.onloadend?.();}); }
};
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
await fs.mkdir(path.join(root,'fixtures'),{recursive:true});
for(const prefix of ['Rig','DifferentSkeleton']) {
  const {root:model,clips}=makeFixture(prefix);
  const glb=await new GLTFExporter().parseAsync(model,{binary:true,animations:clips});
  const manifest={version:1,character:{id:prefix,name:`진단용 ${prefix}`},source:{engine:'fixture',game:'Synthetic diagnostics',provenance:'Original procedural mannequin; not extracted from HIT2 or ZZZ'},model:'model.glb',animations:clips.map((clip,i)=>({id:['walk','attack','emote'][i],category:['walk','attack','emote'][i],file:'model.glb',clip:i,name:clip.name})),rig:{secondaryBones:[`${prefix}_Hair`]}};
  await fs.writeFile(path.join(root,'fixtures',`${prefix}.charpack`),zipSync({'manifest.json':strToU8(JSON.stringify(manifest,null,2)),'model.glb':new Uint8Array(glb)}));
}
console.log('Generated 2 explicitly synthetic rig/animation packages.');
