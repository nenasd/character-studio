import {runtimeSurfaceGlsl} from '../src/core/runtime-surface-program.js';
export function compileRuntimeSurface(expressions,{scope='diffuse'}={}){
 const nodes=[],seen=new Map(),textures=[],textureKeys=new Map();let visited=0;
 function visit(e,component=0,depth=0){
  if(!e||depth>96||nodes.length>=512||++visited>16000)throw Error('Runtime surface expression budget exceeded');const key=JSON.stringify([e,component]);if(seen.has(key))return seen.get(key);let node;
  if(e.kind==='constant')node={op:'constant',value:e.value};
  else if(e.kind==='runtime-input'){if(e.name==='facing'||e.name==='light-facing')node={op:e.name};else if(e.name==='view'&&e.component===1)node={op:'view-y'};else throw Error('Runtime vector component lacks a portable coordinate contract');}
  else if(e.kind==='shader-uv')node={op:'uv',channel:Math.floor(e.component/2),component:e.component%2};
  else if(e.kind==='swizzle'){const c='rgba'.indexOf(e.channels[component%e.channels.length]);if(c<0)throw Error('Unknown sample channel');return visit(e.a,c,depth+1);}
  else if(e.kind==='texture'||e.kind==='surface-sample'){
   const r=e.ref;if(r.colorSpaceVerified!==true||r.samplerVerified!==true||r.normalizedColorTransportVerified!==true)throw Error('Runtime sample source metadata unverified');
   const key=JSON.stringify([r.source,r.file,r.srgb,r.wrapS,r.wrapT,r.filterMode]);let sampler=textureKeys.get(key);if(sampler===undefined){sampler=textures.length;if(sampler>=4)throw Error('Runtime sampler budget exceeded');textures.push(r);textureKeys.set(key,sampler);}
   const uv=e.kind==='surface-sample'?e.uv:[{kind:'shader-uv',component:(r.texCoord??0)*2},{kind:'shader-uv',component:(r.texCoord??0)*2+1}];
   // Fixed sampled coordinates in the static tracer are already transformed to glTF space.
   const source=e.kind==='surface-sample'?uv:uv.map((v,i)=>{const scale=r.uvScale?.[i]??1,offset=r.uvOffset?.[i]??0;if(i===0)return {kind:'add',a:{kind:'multiply',a:v,b:{kind:'constant',value:scale}},b:{kind:'constant',value:offset}};return {kind:'add',a:{kind:'multiply',a:v,b:{kind:'constant',value:scale}},b:{kind:'constant',value:1-scale-offset}};});
   node={op:'sample',sampler,component,u:visit(source[0],0,depth+1),v:visit(source[1],0,depth+1)};
  }else if(['add','subtract','multiply','divide','minimum','maximum','absolute','sqrt','log2','exp2','clamp','compare','select'].includes(e.kind)){node={op:e.kind};for(const k of ['a','b','condition','min','max'])if(e[k])node[k]=visit(e[k],component,depth+1);if(e.kind==='compare')node.operator=e.operator;}
  else throw Error('Unsupported runtime surface expression');
  const id=nodes.push(node)-1;seen.set(key,id);return id;
 }
 const outputs=expressions.map(e=>visit(e)),program={version:1,nodes,outputs};runtimeSurfaceGlsl(program,{scope});return {program,textures};
}
