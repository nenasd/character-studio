// Compiled vertex-stage UV remapping for a material's base texture.
//
// Some original shaders do not sample a texture with mesh TEXCOORD0 directly:
// the vertex program writes an affine copy (for example u*0.5 for one half of
// an atlas) and the pixel program samples through that varying. This module
// proves which transform reaches the pixel outputs at the serialized material
// values, without game/shader names:
//  - vertex outputs are traced; only constant affine functions of TEXCOORD0 are
//    accepted, and every vertex program of the pass must agree;
//  - each pixel program of the primary pass is traced with those varyings, the
//    material's serialized constants, and a sign proof for UNORM samples;
//  - only samples that still reach a colour output or a discard count (a lerp
//    weight folded to 0 removes the other branch);
//  - every pixel program must agree on one transform. Otherwise nothing is
//    returned and the ordinary TexEnv binding stays in place.
import {unityBindings,traceUnityInputs,readUnityShaderEvidence} from './unity-shader-inputs.mjs';
import {affineUv} from './unity-surface-boundaries.mjs';
import {isAuxiliaryUnityPass} from './unity-pass-roles.mjs';

const UNORM=/^(?:BC[1-57]|DXT[15]|DXT5Crunched|DXT1Crunched|ETC2?_RGBA?\d*|ETC_RGB4|ASTC_\w+|RGBA32|ARGB32|BGRA32|RGB24|RGBA4444|ARGB4444|RGB565|Alpha8|R8|RG16|R16)$/i;

function signature(assembly,section){
 const parts=assembly.split('// Output signature:');const area=section==='input'?parts[0]:(parts[1]??'').split(/\n(?:vs|ps)_\d/)[0];
 return [...area.matchAll(/^\/\/ (\w+)\s+(\d+)\s+([xyzw]+)\s+(\d+)\s/gm)].map(m=>({name:m[1],index:Number(m[2]),mask:m[3],register:Number(m[4])}));
}
function toPixelUv(e,depth=0){
 if(!e||depth>64)return null;
 if(e.kind==='constant')return e;
 if(e.kind==='vertex-attribute')return e.semantic==='TEXCOORD'&&e.index===0&&e.component<2?{kind:'shader-uv',component:e.component}:null;
 if(e.kind==='add'||e.kind==='multiply'){const a=toPixelUv(e.a,depth+1),b=toPixelUv(e.b,depth+1);return a&&b?{kind:e.kind,a,b}:null;}
 return null;
}
const identity=t=>t.scale[0]===1&&t.scale[1]===1&&t.offset[0]===0&&t.offset[1]===0;
function siteKeys(e,out=new Set(),seen=new Set()){
 if(!e||typeof e!=='object'||seen.has(e))return out;seen.add(e);
 if(e.kind==='texture'&&e.ref?.parameter)out.add(JSON.stringify([e.ref.parameter,e.ref.uvScale??[1,1],e.ref.uvOffset??[0,0]]));
 for(const v of Object.values(e))if(v&&typeof v==='object')siteKeys(v,out,seen);
 return out;
}
function argRegisters(arg){
 const m=arg?.replace(/^-/,'').replace(/^\|(.*)\|$/,'$1').match(/^([rvo]\d+)\.([xyzw]+)$/);
 return m?[...new Set(m[2])].map(c=>m[1]+'.'+c):[];
}

// Varyings written by the vertex stage as constant affine TEXCOORD0 copies
// (and, when requested, lanes that are constant at the serialized material values).
function vertexVaryings(vertex,source,passes,constantLanes=false){
 const programs=vertex.programs.filter(p=>p.variants.some(v=>passes.includes(v.passId)));if(!programs.length)return null;
 let agreed=null;
 for(const program of programs){
  const binding=unityBindings(vertex.bindings[program.binding],source,vertex.properties);
  for(const i of signature(program.assembly,'input'))for(const lane of i.mask)binding.uniforms.set(`v${i.register}.${lane}`,{kind:'vertex-attribute',semantic:i.name,index:i.index,component:'xyzw'.indexOf(lane)});
  const registers=traceUnityInputs(program.assembly,binding,{vertex:true}).VertexRegisters,found={};
  for(const o of signature(program.assembly,'output').filter(o=>o.name==='TEXCOORD'))for(const lane of o.mask){
   const value=registers[`o${o.register}.${lane}`],uv=toPixelUv(value),affine=uv&&affineUv(uv);
   if(affine&&[affine.scale,affine.offset].every(Number.isFinite))found[`TEXCOORD${o.index}.${lane}`]=JSON.stringify(uv);
   else if(constantLanes&&value?.kind==='constant'&&Number.isFinite(value.value))found[`TEXCOORD${o.index}.${lane}`]=JSON.stringify(value);
  }
  if(agreed===null)agreed=found;
  else for(const key of Object.keys(agreed))if(agreed[key]!==found[key])delete agreed[key];
 }
 return Object.fromEntries(Object.entries(agreed??{}).map(([k,v])=>[k,JSON.parse(v)]));
}

// Texture transforms that reach outputs or discards in one pixel program.
function liveSamples(program,binding,seeds,unorm,parameter){
 // Branch-aware dependency state. The tracer reports ordinary instructions;
 // control-flow, discard and ret rows are walked here in program order so a
 // discard or ret reads exactly the dependencies current on its row, and both
 // arms of a branch (or a loop body and its entry) are merged as a union.
 const lines=program.assembly.split(/\r?\n/),live=new Set(),frames=[];let deps=new Map(),next=0;
 const clone=m=>new Map([...m].map(([k,s])=>[k,new Set(s)]));
 const merge=(a,b)=>{const out=clone(a);for(const [k,s] of b){if(!out.has(k))out.set(k,new Set());for(const x of s)out.get(k).add(x);}return out;};
 const read=args=>{const s=new Set();for(const a of args)for(const r of argRegisters(a))for(const k of deps.get(r)??[])s.add(k);return s;};
 const outputs=()=>{for(const [k,s] of deps)if(/^o\d+\./.test(k))for(const x of s)live.add(x);};
 const walk=until=>{for(;next<until;next++){const t=lines[next].trim(),op=t.split(/\s+/)[0];
  if(/^if_/.test(op)||op==='loop'||op==='switch')frames.push({before:clone(deps),loop:op==='loop'});
  else if(op==='else'){const f=frames.at(-1);if(!f)throw Error('Invalid branch');f.yes=deps;deps=clone(f.before);}
  else if(op==='endif'){const f=frames.pop();if(!f)throw Error('Invalid branch');deps=merge(f.yes??f.before,deps);}
  else if(op==='endloop'||op==='endswitch'){const f=frames.pop();if(!f)throw Error('Invalid loop');deps=merge(f.before,deps);for(const exit of f.exits??[])deps=merge(deps,exit);}
  else if(/^(?:break|continue)/.test(op)){const f=[...frames].reverse().find(f=>f.loop);if(!f)throw Error('Loop exit outside loop');(f.exits??=[]).push(clone(deps));}
  else if(/^retc/.test(op))outputs();
  else if(/^discard_/.test(op))for(const k of read([t.split(/\s+/)[1]]))live.add(k);
  else if(op==='ret')outputs();
  else if(/^(?:case|default|call|label)/.test(op))throw Error('Unsupported control flow for liveness');
 }};
 traceUnityInputs(program.assembly,binding,{seedRows:new Map([[0,seeds]]),unormParameters:unorm,observe:({row,op,args,writes})=>{
  walk(row);next=row+1;
  const sample=/^sample/.test(op)?args[2]?.match(/^t(\d+)\./):null,ref=sample&&binding.textures.get(Number(sample[1]));
  // Loop-carried values are not iterated; a target sample inside a loop is not proven.
  if(sample&&ref?.parameter===parameter&&frames.some(f=>f.loop))throw Error('Base texture sampled inside a loop');
  const sources=read(args.slice(1));
  for(const w of writes){
   let s;
   if(w.e)s=siteKeys(w.e);
   else{s=new Set(sources);if(sample)s.add(JSON.stringify([ref?.parameter??'t'+sample[1],'unresolved-coordinates']));}
   deps.set(w.out,s);
  }
 }});
 walk(lines.length);
 if(frames.length)throw Error('Unbalanced control flow');
 outputs();
 return live;
}

export async function compiledBaseUvTransform(source,output,parameter){
 const ref=source.shader?.compiled;
 if(ref?.status!=='available'||ref.vertex?.status!=='available')return {status:'unavailable',reason:'compiled-vertex-or-pixel-evidence-unavailable'};
 let pixel,vertex;try{[pixel,vertex]=await Promise.all([readUnityShaderEvidence(ref,output),readUnityShaderEvidence(ref.vertex,output)]);}catch(error){return {status:'unverified',reason:'shader-evidence-unreadable:'+error.message};}
 if(vertex.stage!=='vertex')return {status:'unavailable',reason:'vertex-stage-evidence-invalid'};
 const passState=id=>ref.passStates?.find(p=>p.id===id);
 // Every surface pass that can draw front faces must agree; front-culled
 // passes (outlines) and auxiliary pipeline passes are not surface colour.
 const cull=state=>{const c=state?.culling;return c?.name&&c.name!=='<noninit>'?({...source.floats,...source.ints})[c.name]:c?.val;};
 const passes=[...new Set(pixel.programs.flatMap(p=>p.variants.map(v=>v.passId)))].filter(id=>{const s=passState(id);return s&&!isAuxiliaryUnityPass(s)&&cull(s)!==1;}).sort();
 if(!passes.length)return {status:'unverified',reason:'no-surface-pass'};
 const varyings=vertexVaryings(vertex,source,passes);
 // Only a non-identity remap can change the binding; plain TEXCOORD0 copies are the default path.
 if(!varyings||!Object.values(varyings).some(uv=>{const a=affineUv(uv);return a&&(a.scale!==1||a.offset!==0);}))return {status:'not-applicable',reason:'no-non-identity-affine-texcoord-varying'};
 const unorm=new Set((source.textures??[]).filter(t=>t.header?.status==='verified'&&UNORM.test(String(t.header.format??''))).map(t=>t.parameter));
 const programs=pixel.programs.filter(p=>p.variants.some(v=>passes.includes(v.passId)));let agreed=null;
 for(const program of programs){
  const binding=unityBindings(pixel.bindings[program.binding],source,pixel.properties,output);
  if(![...binding.textures.values()].some(t=>t.parameter===parameter))return {status:'unverified',reason:'base-texture-slot-unbound',program:program.sha256};
  const seeds=[];for(const i of signature(program.assembly,'input'))for(const lane of i.mask){const uv=varyings[`${i.name}${i.index}.${lane}`];if(uv)seeds.push([`v${i.register}.${lane}`,uv]);}
  let live;try{live=liveSamples(program,binding,seeds,unorm,parameter);}catch(error){return {status:'unverified',reason:'pixel-trace-failed:'+error.message,program:program.sha256};}
  const mine=[...live].map(k=>JSON.parse(k)).filter(([p])=>p===parameter);
  if(mine.length!==1||mine[0][1]==='unresolved-coordinates')return {status:'unverified',reason:mine.length?'base-texture-live-samples-not-unique':'base-texture-not-live',program:program.sha256,live:mine.length};
  const key=JSON.stringify(mine[0]);if(agreed===null)agreed=key;else if(agreed!==key)return {status:'unverified',reason:'pixel-programs-disagree'};
 }
 if(agreed===null)return {status:'unverified',reason:'no-pixel-programs'};
 const [,scale,gltfOffset]=JSON.parse(agreed),transform={scale,offset:[gltfOffset[0],1-scale[1]-gltfOffset[1]]};
 if(identity(transform))return {status:'not-applicable',reason:'identity-transform'};
 return {status:'verified',parameter,transform,passes,programs:programs.length,evidence:'compiled-vertex-affine-texcoord0-and-live-pixel-sample-at-serialized-material-values',scope:'base-texture-uv-only-not-shader-reproduction'};
}

// ---------------------------------------------------------------------------
// Two-state base texture blend driven by one material scalar.
//
// Some original shaders sample the base texture twice (two atlas halves) and
// mix them with saturate((P - mask.ch) * k), P a serialized material float. At
// the serialized value the second state is folded away (see above). This proof
// keeps P symbolic, finds the instruction that first combines two base samples,
// and accepts the contract only if the recovered expression equals
// lerp(clean, alternate, clamp((P - mask.ch) * k, 0, 1)) on many random inputs,
// with one channel and gain, identically in every surface program. A discard
// of the mixed alpha below a constant becomes the alpha cutoff. Nothing is
// named after a game, shader or parameter.
const sampleKey=ref=>JSON.stringify([ref.parameter,ref.uvScale??[1,1],ref.uvOffset??[0,0]]);
function evaluate(e,env,depth=0){
 if(!e||depth>256)throw Error('Unsupported blend expression');
 const v=x=>evaluate(x,env,depth+1);
 switch(e.kind){
  case 'constant':return e.value;
  case 'material-parameter':return env.parameter;
  case 'swizzle':{if(e.a?.kind!=='texture'||e.channels?.length!==1)throw Error('Unsupported blend sample');return env.texel(sampleKey(e.a.ref))['rgba'.indexOf(e.channels)];}
  case 'add':return v(e.a)+v(e.b);
  case 'multiply':return v(e.a)*v(e.b);
  case 'clamp':return Math.min(v(e.max),Math.max(v(e.min),v(e.a)));
  case 'minimum':return Math.min(v(e.a),v(e.b));
  case 'maximum':return Math.max(v(e.a),v(e.b));
  default:throw Error('Unsupported blend expression: '+e.kind);
 }
}
function constants(e,out=new Set(),seen=new Set()){if(!e||typeof e!=='object'||seen.has(e))return out;seen.add(e);if(e.kind==='constant'&&Number.isFinite(e.value)&&e.value!==0)out.add(Math.abs(e.value));for(const x of Object.values(e))if(x&&typeof x==='object')constants(x,out,seen);return out;}
function random(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}

function blendTrace(program,binding,seeds,unorm,base){
 const lines=program.assembly.split(/\r?\n/),frames=[],exprs=new Map();let next=0,blend=null,cutoff=null,discards=0;
 const walk=until=>{for(;next<until;next++){const t=lines[next].trim(),op=t.split(/\s+/)[0];
  if(/^if_/.test(op)||op==='loop'||op==='switch')frames.push({written:new Set()});
  else if(op==='endif'||op==='endloop'||op==='endswitch'){const f=frames.pop();if(!f)throw Error('Invalid control flow');for(const r of f.written)exprs.set(r,null);}
  else if(/^discard_/.test(op)){discards++;const r=argRegisters(t.split(/\s+/)[1])[0],p=frames.length?null:exprs.get(r);
   // discard_nz(alpha - c < 0): the mixed alpha below c is not drawn.
   const a=p?.kind==='compare'&&p.operator==='lt'&&p.b?.kind==='constant'&&p.b.value===0&&op==='discard_nz'?p.a:null;
   const c=a?.kind==='add'&&a.b?.kind==='constant'?{w:a.a,c:-a.b.value}:a?.kind==='add'&&a.a?.kind==='constant'?{w:a.b,c:-a.a.value}:null;
   if(c&&blend&&JSON.stringify(c.w)===JSON.stringify(blend.w)&&c.c>0&&c.c<=1)cutoff=cutoff===null||cutoff===c.c?c.c:NaN;else cutoff=NaN;}
 }};
 traceUnityInputs(program.assembly,binding,{seedRows:new Map([[0,seeds]]),unormParameters:unorm,observe:({row,writes})=>{
  walk(row);next=row+1;
  for(const w of writes){exprs.set(w.out,w.e??null);for(const f of frames)f.written.add(w.out);}
  if(!blend&&writes.length===4&&writes.every(w=>w.e)){
   const keys=new Set(writes.flatMap(w=>[...siteKeys(w.e)].filter(k=>JSON.parse(k)[0]===base)));
   // The mix point combines both base samples with the symbolic material value.
   if(keys.size>=2&&writes.some(w=>JSON.stringify(w.e).includes('"material-parameter"'))){if(frames.length)throw Error('Base blend inside control flow');blend=Object.fromEntries(writes.map(w=>[w.out.split('.')[1],w.e]));}
  }
 }});
 walk(lines.length);
 return {blend,cutoff:discards&&Number.isFinite(cutoff)?cutoff:null};
}

function fitBlend(blend,cleanKey,base){
 if(!blend||!['x','y','z','w'].every(l=>blend[l]))return null;
 const keys=new Set(Object.values(blend).flatMap(e=>[...siteKeys(e)]));
 const bases=[...keys].filter(k=>JSON.parse(k)[0]===base),others=[...keys].filter(k=>JSON.parse(k)[0]!==base);
 if(bases.length!==2||!bases.includes(cleanKey)||others.length!==1)return null;
 const alternateKey=bases.find(k=>k!==cleanKey),maskKey=others[0];
 const gains=[...constants(blend.w)].filter(k=>k>0&&k<1e4),next=random(0x51ed);
 const trials=Array.from({length:256},()=>{const t=new Map();for(const k of keys)t.set(k,[next(),next(),next(),next()]);return {parameter:next()*2-.5,t};});
 const fits=[];
 for(const gain of gains)for(const [ci,channel] of [...'rgba'].entries()){
  let ok=true;
  for(const {parameter,t} of trials){
   const weight=Math.min(1,Math.max(0,(parameter-t.get(maskKey)[ci])*gain)),A=t.get(cleanKey),B=t.get(alternateKey);
   for(const [li,lane] of ['x','y','z','w'].entries()){const expected=A[li]+(B[li]-A[li])*weight,actual=evaluate(blend[lane],{parameter,texel:k=>t.get(k)});if(!(Math.abs(actual-expected)<=1e-6)){ok=false;break;}}
   if(!ok)break;
  }
  if(ok)fits.push({gain,channel});
 }
 return fits.length===1?{alternateKey,maskKey,...fits[0]}:null;
}

export async function compiledBlendState(source,output,base,cleanTransform){
 const ref=source.shader?.compiled;
 if(ref?.status!=='available'||ref.vertex?.status!=='available')return {status:'unavailable',reason:'compiled-vertex-or-pixel-evidence-unavailable'};
 let pixel,vertex;try{[pixel,vertex]=await Promise.all([readUnityShaderEvidence(ref,output),readUnityShaderEvidence(ref.vertex,output)]);}catch(error){return {status:'unverified',reason:'shader-evidence-unreadable:'+error.message};}
 const passState=id=>ref.passStates?.find(p=>p.id===id),values={...source.floats,...source.ints};
 const cull=state=>{const c=state?.culling;return c?.name&&c.name!=='<noninit>'?values[c.name]:c?.val;};
 const passes=[...new Set(pixel.programs.flatMap(p=>p.variants.map(v=>v.passId)))].filter(id=>{const s=passState(id);return s&&!isAuxiliaryUnityPass(s)&&cull(s)!==1;}).sort();
 if(!passes.length)return {status:'unverified',reason:'no-surface-pass'};
 const varyings=vertexVaryings(vertex,source,passes,true);if(!varyings)return {status:'unverified',reason:'no-vertex-programs'};
 const unorm=new Set((source.textures??[]).filter(t=>t.header?.status==='verified'&&UNORM.test(String(t.header.format??''))).map(t=>t.parameter));
 // The clean sample in glTF convention, as produced by the tracer.
 const cleanKey=JSON.stringify([base,cleanTransform.scale,[cleanTransform.offset[0],1-cleanTransform.scale[1]-cleanTransform.offset[1]]]);
 const programs=pixel.programs.filter(p=>p.variants.some(v=>passes.includes(v.passId)));let agreed=null;const cutoffs=new Map();
 for(const program of programs){
  const binding=unityBindings(pixel.bindings[program.binding],source,pixel.properties,output);
  const seeds=[];for(const i of signature(program.assembly,'input'))for(const lane of i.mask){const v=varyings[`${i.name}${i.index}.${lane}`];if(v)seeds.push([`v${i.register}.${lane}`,v]);}
  // Serialized scalar material values used by this program, each tried as the driver.
  const scalars=[...new Set([...binding.names.values()])].filter(n=>Number.isFinite(values[n])&&[...binding.names].filter(([,m])=>m===n).length===1);
  const found=[];
  for(const name of scalars){
   const symbolic={...binding,uniforms:new Map(binding.uniforms)};for(const [k,n] of binding.names)if(n===name)symbolic.uniforms.set(k,{kind:'material-parameter',name});
   let traced;try{traced=blendTrace(program,symbolic,seeds,unorm,base);}catch(error){return {status:'unverified',reason:'pixel-trace-failed:'+error.message,program:program.sha256};}
   if(!traced.blend)continue;const fit=fitBlend(traced.blend,cleanKey,base);if(fit)found.push({parameter:name,...fit,alphaCutoff:traced.cutoff});
  }
  if(found.length!==1)return {status:found.length?'unverified':'not-applicable',reason:found.length?'blend-driver-not-unique':'no-two-state-blend',program:program.sha256};
  // The blend contract must be identical everywhere; the discard threshold may differ per pass (e.g. an opaque core pass and an edge pass).
  const {alphaCutoff,...shape}=found[0],key=JSON.stringify(shape);if(agreed===null)agreed=key;else if(agreed!==key)return {status:'unverified',reason:'pixel-programs-disagree'};
  for(const passId of new Set(program.variants.map(v=>v.passId).filter(id=>passes.includes(id)))){if(cutoffs.has(passId)&&cutoffs.get(passId)!==alphaCutoff)return {status:'unverified',reason:'pass-alpha-cutoff-disagree',pass:passId};cutoffs.set(passId,alphaCutoff);}
 }
 if(agreed===null)return {status:'unverified',reason:'no-pixel-programs'};
 const r=JSON.parse(agreed),[,altScale,altOffset]=JSON.parse(r.alternateKey),[maskParameter,maskScale,maskOffset]=JSON.parse(r.maskKey);
 // Viewer coverage: a fragment is kept by some surface pass when its mixed alpha reaches that pass's threshold.
 const values2=[...cutoffs.values()],viewerCutoff=values2.length&&values2.every(v=>v!==null)?Math.min(...values2):null;
 return {status:'verified',parameter:r.parameter,sourceValue:values[r.parameter],gain:r.gain,alphaCutoff:viewerCutoff,passAlphaCutoffs:Object.fromEntries(cutoffs),alphaCoverageApproximation:viewerCutoff===null?null:'lowest-surface-pass-discard-threshold-drawn-opaque',
  alternate:{parameter:base,uvScale:altScale,uvOffset:altOffset},mask:{parameter:maskParameter,channel:r.channel,uvScale:maskScale,uvOffset:maskOffset},
  fullyAlternateAt:1+1/r.gain,passes,programs:programs.length,uvConvention:'gltf',
  evidence:'symbolic-material-scalar-trace-numerically-equal-to-masked-lerp-in-every-surface-program',scope:'base-color-and-alpha-state-only-not-lighting'};
}
