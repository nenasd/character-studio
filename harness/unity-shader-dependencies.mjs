// Research inventory of retained shader bindings. This does not apply defaults
// or select runtime values; it keeps missing source dependencies explicit.
import fs from 'node:fs/promises';
import path from 'node:path';
import {inflateSync} from 'node:zlib';
import {unityBindings} from '../tools/unity-shader-inputs.mjs';

const root=path.resolve(process.argv[2]??'.cache/unity-material-research/summer');
const source=JSON.parse(await fs.readFile(path.join(root,'unity-material-source.json'),'utf8'));
const reports=[];
for(const material of source.materials){
 const ref=material.shader?.compiled;if(ref?.status!=='available')continue;
 const file=path.resolve(root,ref.file);if(!file.startsWith(root+path.sep))throw Error('Shader path escaped source directory');
 const envelope=JSON.parse(await fs.readFile(file,'utf8'));
 const snapshot=JSON.parse(inflateSync(Buffer.from(envelope.payload,'base64'),{maxOutputLength:256*1024*1024}));
 const uniforms=new Map(),textures=new Map();
 for(const program of snapshot.programs){
  const binding=snapshot.bindings[program.binding],bound=unityBindings(binding,material,snapshot.properties,root),params=binding.parameters;
  // This inventory covers all retained variants. It deliberately does not
  // claim these dependencies are active for the selected material keyword set.
  for(const buffer of params.m_ConstantBuffers??[]){
   const slots=(params.m_ConstantBufferBindings??[]).filter(s=>s.m_NameIndex===buffer.m_NameIndex);if(slots.length!==1)continue;
   for(const p of buffer.m_VectorParams??[])for(let component=0;component<p.m_Dim;component++){
    const offset=p.m_Index+component*4,key=`cb${slots[0].m_Index}[${Math.floor(offset/16)}].${'xyzw'[(offset%16)/4]}`;
    const used=new RegExp(`cb${slots[0].m_Index}\\[${Math.floor(offset/16)}\\]\\.[xyzw]*${'xyzw'[(offset%16)/4]}[xyzw]*`).test(program.assembly);
    if(!used||bound.uniforms.has(key))continue;
    const name=binding.names[p.m_NameIndex],id=JSON.stringify([binding.names[buffer.m_NameIndex],name,component]);
    uniforms.set(id,{buffer:binding.names[buffer.m_NameIndex],parameter:name,component,status:'not-resolved-from-material-or-shader-property'});
   }
  }
  for(const p of params.m_TextureParams??[]){
   if(!new RegExp(`\\bt${p.m_Index}\\.`).test(program.assembly)||bound.textures.has(p.m_Index))continue;
   const name=binding.names[p.m_NameIndex],refs=material.textures.filter(t=>t.parameter===name);
   textures.set(JSON.stringify([name,p.m_Dim]),{parameter:name,dimension:p.m_Dim,referencePresent:refs.some(t=>t.referencePresent),exported:refs.some(t=>t.file),status:p.m_Dim!==2?'texture-dimension-not-handled-by-scalar-baker':'no-exported-source-texture-binding'});
  }
 }
 reports.push({material:material.slot,shader:material.shader.name,shaderDigest:ref.sha256,uniforms:[...uniforms.values()],textures:[...textures.values()]});
}
const report={scope:'All retained shader variants, including inactive variants; dependency inventory only, not a runtime requirement verdict',materials:reports};
const target=path.join(root,'shader-dependency-inventory.json');await fs.writeFile(target,JSON.stringify(report,null,2));
console.log(JSON.stringify({output:target,materials:reports.length,uniformComponents:reports.reduce((n,r)=>n+r.uniforms.length,0),textureBindings:reports.reduce((n,r)=>n+r.textures.length,0)}));
