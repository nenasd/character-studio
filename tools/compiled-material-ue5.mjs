// UE5 shared-shader-library evidence (snapshot layout 'UE5-SM5-shared-library').
// 1. Evaluate the material uniform buffer from the cooked preshader program and the slot's parameter values.
// 2. Find the 'Material' constant buffer from the shader's own uniform-buffer name table.
// 3. Interpret the translucent base-pass pixel shader symbolically and accept only a fully matched
//    "constant colour + scene-depth distance fade opacity" output. Anything else stays unresolved.
// No asset, game or parameter names select behaviour; only cooked data and shader instructions do.
import {layoutViewPrefix} from './unreal-view-layout.mjs';
import {detectPreshaderTable} from './preshader-tables.mjs';
const fail=message=>{throw Error(message);};
export const UE5_SHARED_LAYOUT='UE5-SM5-shared-library',UE4_SHARED_LAYOUT='UE4-SM5-shared-library';
export const SHARED_LAYOUTS=new Set([UE5_SHARED_LAYOUT,UE4_SHARED_LAYOUT]);

// EPreshaderOpcode (UE 5.1+ order). Only operations whose semantics are unambiguous are supported.
const OP={Nop:0,ConstantZero:1,Constant:2,Parameter:3,Add:4,Sub:5,Mul:6,Div:7,Min:10,Max:11,Sqrt:22,Rcp:23,Saturate:26,Abs:27,ComponentSwizzle:37};
const vec=v=>Array.isArray(v)?v:[v,v,v,v];

function parameterValue(info,slot){
 const name=info?.ParameterInfo?.Name,assoc=info?.ParameterInfo?.Association;if(typeof name!=='string')fail('ue5-parameter-name-missing');
 const declared=(slot?.materialState?.parameters??[]).filter(p=>p.name===name&&(p.association??'GlobalParameter')==='GlobalParameter');
 // The nearest declaration (instance before parents) wins, as in the engine's parameter lookup.
 const depth=Math.min(...declared.map(p=>p.depth??0));const nearest=declared.filter(p=>(p.depth??0)===depth);
 if(nearest.length>1&&new Set(nearest.map(p=>JSON.stringify(p.value))).size>1)fail('ue5-parameter-ambiguous:'+name);
 let value=nearest.length?nearest[0].value:info.Value;
 if(assoc!==undefined&&assoc!=='GlobalParameter')fail('ue5-layered-parameter-unsupported');
 if(info.ParameterType==='Scalar'){if(typeof value!=='number'||!Number.isFinite(value))fail('ue5-scalar-parameter-invalid:'+name);return [value,value,value,value];}
 if(info.ParameterType==='Vector'||info.ParameterType==='DoubleVector'){
  if(value&&!Array.isArray(value)&&typeof value==='object')value=[value.R,value.G,value.B,value.A];
  if(!Array.isArray(value)||value.length!==4||!value.every(Number.isFinite))fail('ue5-vector-parameter-invalid:'+name);return value;
 }
 fail('ue5-parameter-type-unsupported:'+info.ParameterType);
}

export function evaluatePreshaders(uniforms,slot){
 if(uniforms?.format==='preshader-split')return evaluateSplitPreshaders(uniforms,slot);
 const data=Buffer.from(uniforms?.preshaderData??'','base64'),fields=uniforms?.fields,numeric=uniforms?.numeric??[];
 if(!Array.isArray(uniforms?.preshaders)||!Array.isArray(fields))fail('ue5-preshader-layout-unsupported');
 // The OP table below is the later order (Modulo at 9). Cooked data written with the UE 5.3 order is refused rather
 // than evaluated with shifted opcodes (Min/Max/Clamp and everything after them would be misread).
 {const detected=detectPreshaderTable(uniforms);if(detected.table&&detected.table!=='modulo')fail('ue5-preshader-opcode-table-mismatch:'+detected.table);}
 // Each field is evaluated on its own: an unsupported program leaves only that field unknown
 // (reads of it become 'material-unknown' in the interpreter) and is listed in buffer.unresolved.
 const buffer=new Map(),values=new Map();buffer.unresolved=[];
 const param=i=>{if(!values.has(i)){if(!numeric[i])fail('ue5-parameter-index-invalid');values.set(i,parameterValue(numeric[i],slot));}return values.get(i);};
 for(const header of uniforms.preshaders)try{
  if(!Number.isInteger(header.FieldIndex)||header.NumFields!==1)fail('ue5-preshader-header-unsupported');
  let p=header.OpcodeOffset;const end=p+header.OpcodeSize;if(end>data.length)fail('ue5-preshader-bounds');const stack=[];
  const pop=()=>stack.length?stack.pop():fail('ue5-preshader-stack');
  while(p<end){const op=data[p++];
   if(op===OP.Nop)continue;
   if(op===OP.ConstantZero){stack.push([0,0,0,0]);continue;}
   // Constant: value type (1..4 = Float1..Float4) followed by that many little-endian floats.
   if(op===OP.Constant){const type=data[p++];if(!(type>=1&&type<=4)||p+4*type>end)fail('ue5-preshader-constant-type:'+type);const v=Array.from({length:type},(_,i)=>data.readFloatLE(p+4*i));p+=4*type;while(v.length<4)v.push(type===1?v[0]:0);stack.push(v);continue;}
   if(op===OP.Parameter){if(p+2>end)fail('ue5-preshader-bounds');stack.push(param(data.readUInt16LE(p)));p+=2;continue;}
   if(op===OP.ComponentSwizzle){if(p+5>end)fail('ue5-preshader-bounds');const n=data[p],idx=[...data.subarray(p+1,p+5)];p+=5;if(n<1||n>4||idx.slice(0,n).some(i=>i>3))fail('ue5-preshader-swizzle');const v=vec(pop());const out=idx.slice(0,n).map(i=>v[i]);while(out.length<4)out.push(0);stack.push(out);continue;}
   if([OP.Add,OP.Sub,OP.Mul,OP.Div,OP.Min,OP.Max].includes(op)){const b=vec(pop()),a=vec(pop());stack.push(a.map((x,i)=>op===OP.Add?x+b[i]:op===OP.Sub?x-b[i]:op===OP.Mul?x*b[i]:op===OP.Div?x/b[i]:op===OP.Min?Math.min(x,b[i]):Math.max(x,b[i])));continue;}
   if([OP.Sqrt,OP.Rcp,OP.Saturate,OP.Abs].includes(op)){const a=vec(pop());stack.push(a.map(x=>op===OP.Sqrt?Math.sqrt(x):op===OP.Rcp?1/x:op===OP.Saturate?Math.min(1,Math.max(0,x)):Math.abs(x)));continue;}
   fail('ue5-preshader-opcode-unsupported:'+op);
  }
  if(stack.length!==1)fail('ue5-preshader-stack-result');
  const field=fields[header.FieldIndex];if(!field)fail('ue5-preshader-field-missing');
  const count={Float1:1,Float2:2,Float3:3,Float4:4}[field.Type];if(!count)fail('ue5-preshader-field-type:'+field.Type);
  const v=vec(stack[0]),out=[];for(let k=0;k<count;k++){const x=v[field.ComponentIndex+k];if(!Number.isFinite(x))fail('ue5-preshader-nonfinite');out.push(x);}
  out.forEach((x,k)=>buffer.set(field.BufferOffset+k,x));
 }catch(error){buffer.unresolved.push({field:header.FieldIndex,code:error.message});}
 return buffer;
}

// Optional data after the DXBC container: key byte, uint32 length, payload; key 117 ('u') = uniform buffer names.
export function uniformBufferNames(code,dxbcOffset){
 const data=Buffer.from(code,'base64');if(data.toString('ascii',dxbcOffset,dxbcOffset+4)!=='DXBC')fail('ue5-dxbc-offset');
 let p=dxbcOffset+data.readUInt32LE(dxbcOffset+24);const end=data.length-4;let names=null;
 if(data.readUInt32LE(end)!==data.length-p)fail('ue5-optional-boundary');
 while(p<end){const key=data[p],length=data.readUInt32LE(p+1);p+=5;if(p+length>end)fail('ue5-optional-length');
  if(key===117){let q=p;const count=data.readUInt32LE(q);q+=4;if(count>32)fail('ue5-buffer-names-count');names=[];for(let i=0;i<count;i++){const n=data.readInt32LE(q);q+=4;if(n===0){names.push('');continue;}if(n<0||q+n>p+length||data[q+n-1]!==0)fail('ue5-buffer-name-invalid');names.push(data.toString('utf8',q,q+n-1));q+=n;}if(q!==p+length)fail('ue5-buffer-names-length');}
  p+=length;
 }
 if(!names)fail('ue5-buffer-names-missing');return names;
}


// ---- UE4.25-4.27 split preshaders -----------------------------------------------------------------
// Vector preshaders fill one float4 each; scalar preshaders are packed four per float4 after them.
// Opcode order (4.2x): Nop, ConstantZero, Constant(float4), ScalarParameter(u16), VectorParameter(u16), Add, Sub,
// Mul, Div, Fmod, Min, Max, Clamp, Sin, Cos, Tan, Asin, Acos, Atan, Atan2, Dot, Cross, Sqrt, Rcp, Length,
// Normalize, Saturate, Abs, Floor, Ceil, Round, Trunc, Sign, Frac, Fractional, ComponentSwizzle, AppendVector.
// Only operations with unambiguous semantics are evaluated; any other opcode leaves that register unknown.
const OP4={Nop:0,ConstantZero:1,Constant:2,ScalarParameter:3,VectorParameter:4,Add:5,Sub:6,Mul:7,Div:8,Min:10,Max:11,Sqrt:22,Rcp:23,Saturate:26,Abs:27,ComponentSwizzle:35,AppendVector:36};
function splitParameterValue(info,slot,vector){
 const name=info?.ParameterInfo?.Name??info?.ParameterName,assoc=info?.ParameterInfo?.Association??info?.ParameterInfoOld?.Association??'GlobalParameter';
 if(typeof name!=='string')fail('ue4-parameter-name-missing');if(assoc!=='GlobalParameter')fail('ue4-layered-parameter-unsupported');
 const declared=(slot?.materialState?.parameters??[]).filter(p=>p.name===name&&(p.association??'GlobalParameter')==='GlobalParameter');
 const depth=Math.min(...declared.map(p=>p.depth??0)),nearest=declared.filter(p=>(p.depth??0)===depth);
 if(nearest.length>1&&new Set(nearest.map(p=>JSON.stringify(p.value))).size>1)fail('ue4-parameter-ambiguous:'+name);
 let value=nearest.length?nearest[0].value:info.DefaultValue;
 if(vector){if(value&&!Array.isArray(value)&&typeof value==='object')value=[value.R,value.G,value.B,value.A];if(!Array.isArray(value)||value.length!==4||!value.every(Number.isFinite))fail('ue4-vector-parameter-invalid:'+name);return value;}
 if(typeof value!=='number'||!Number.isFinite(value))fail('ue4-scalar-parameter-invalid:'+name);return [value,value,value,value];
}
function evaluateSplitPreshaders(uniforms,slot){
 const data=Buffer.from(uniforms?.preshaderData??'','base64'),vp=uniforms.vectorPreshaders,sp=uniforms.scalarPreshaders;
 if(!Array.isArray(vp)||!Array.isArray(sp))fail('ue4-preshader-layout-unsupported');
 const buffer=new Map();buffer.unresolved=[];const cache=new Map();
 const param=(list,i,vector)=>{const key=(vector?'v':'s')+i;if(!cache.has(key)){const info=(vector?uniforms.vectorParameters:uniforms.scalarParameters)?.[i];if(!info)fail('ue4-parameter-index-invalid');cache.set(key,splitParameterValue(info,slot,vector));}return cache.get(key);};
 function run(header){
  let p=header.OpcodeOffset;const end=p+header.OpcodeSize;if(end>data.length)fail('ue4-preshader-bounds');const stack=[];
  const pop=()=>stack.length?vec(stack.pop()):fail('ue4-preshader-stack');
  while(p<end){const op=data[p++];
   if(op===OP4.Nop)continue;
   if(op===OP4.ConstantZero){stack.push([0,0,0,0]);continue;}
   if(op===OP4.Constant){if(p+16>end)fail('ue4-preshader-bounds');stack.push([0,1,2,3].map(i=>data.readFloatLE(p+4*i)));p+=16;continue;}
   if(op===OP4.ScalarParameter||op===OP4.VectorParameter){if(p+2>end)fail('ue4-preshader-bounds');stack.push(param(null,data.readUInt16LE(p),op===OP4.VectorParameter));p+=2;continue;}
   if(op===OP4.ComponentSwizzle){if(p+5>end)fail('ue4-preshader-bounds');const n=data[p],idx=[...data.subarray(p+1,p+5)];p+=5;if(n<1||n>4||idx.slice(0,n).some(i=>i>3))fail('ue4-preshader-swizzle');const v=pop(),out=idx.slice(0,n).map(i=>v[i]);while(out.length<4)out.push(0);stack.push(out);continue;}
   if(op===OP4.AppendVector){if(p+1>end)fail('ue4-preshader-bounds');const n=data[p++];if(n<1||n>3)fail('ue4-preshader-append');const b=pop(),a=pop();stack.push([...a.slice(0,n),...b].slice(0,4));continue;}
   if([OP4.Add,OP4.Sub,OP4.Mul,OP4.Div,OP4.Min,OP4.Max].includes(op)){const b=pop(),a=pop();stack.push(a.map((x,i)=>op===OP4.Add?x+b[i]:op===OP4.Sub?x-b[i]:op===OP4.Mul?x*b[i]:op===OP4.Div?x/b[i]:op===OP4.Min?Math.min(x,b[i]):Math.max(x,b[i])));continue;}
   if([OP4.Sqrt,OP4.Rcp,OP4.Saturate,OP4.Abs].includes(op)){const a=pop();stack.push(a.map(x=>op===OP4.Sqrt?Math.sqrt(x):op===OP4.Rcp?1/x:op===OP4.Saturate?Math.min(1,Math.max(0,x)):Math.abs(x)));continue;}
   fail('ue4-preshader-opcode-unsupported:'+op);
  }
  if(stack.length!==1)fail('ue4-preshader-stack-result');return vec(stack[0]);
 }
 vp.forEach((h,i)=>{try{const v=run(h);if(!v.every(Number.isFinite))fail('ue4-preshader-nonfinite');v.forEach((x,c)=>buffer.set(i*4+c,x));}catch(error){buffer.unresolved.push({vector:i,code:error.message});}});
 sp.forEach((h,i)=>{try{const x=run(h)[0];if(!Number.isFinite(x))fail('ue4-preshader-nonfinite');buffer.set(vp.length*4+i,x);}catch(error){buffer.unresolved.push({scalar:i,code:error.message});}});
 return buffer;
}

// ---- symbolic interpretation -------------------------------------------------------------
// Constants carry m=true when any operand came from the Material constant buffer.
const C=(v,m=false)=>({k:'c',v,m}),isC=e=>e?.k==='c';
const FOLD={add:x=>x[0]+x[1],mul:x=>x[0]*x[1],neg:x=>-x[0],sat:x=>Math.min(1,Math.max(0,x[0])),max:x=>Math.max(x[0],x[1]),min:x=>Math.min(x[0],x[1]),sqrt:x=>Math.sqrt(x[0]),rsq:x=>1/Math.sqrt(x[0]),rcp:x=>1/x[0],abs:x=>Math.abs(x[0]),log2:x=>Math.log2(x[0]),exp2:x=>2**x[0]};
function node(k,...a){
 if(FOLD[k]&&a.every(isC)){const v=FOLD[k](a.map(e=>e.v));if(Number.isFinite(v))return C(v,a.some(e=>e.m));}
 return {k,a};
}
// Structural identity by hash-consing: each distinct node gets a small id, so shared subtrees stay cheap.
const keyOf=(()=>{const memo=new WeakMap(),ids=new Map();return function key(e){if(!e||typeof e!=='object')return String(e);if(e.k==='c')return 'c'+e.v+(e.m?'m':'');if(memo.has(e))return memo.get(e);
 const s=e.k+(e.id!==undefined?':'+e.id:'')+'('+(e.a??[]).map(key).join(',')+')';let id=ids.get(s);if(id===undefined){id='#'+ids.size;ids.set(s,id);if(ids.size>2000000)fail('ue5-expression-budget');}memo.set(e,id);return id;};})();
function walk(e,fn,seen=new Set()){if(!e||typeof e!=='object'||seen.has(e))return;seen.add(e);fn(e);for(const c of e.a??[])walk(c,fn,seen);}
const kinds=e=>{const s=new Set();walk(e,n=>{if(n.k!==undefined)s.add(n.k);});return s;};

function parseOperand(text){
 let s=text.trim(),neg=false,abs=false;if(s.startsWith('-')){neg=true;s=s.slice(1);}if(s.startsWith('|')&&s.endsWith('|')){abs=true;s=s.slice(1,-1);}
 if(s.startsWith('l(')){const parts=s.slice(2,-1).split(',').map(t=>Number(t.trim()));if(!parts.every(Number.isFinite))return null;return {lit:parts,neg,abs};}
 const m=s.match(/^((?:cb\d+\[[^\]]+\])|[rvo]\d+|icb\[[^\]]+\])\.([xyzw]+)$/);if(!m)return null;return {reg:m[1],swz:m[2],neg,abs};
}
function splitArgs(text){const out=[];let depth=0,start=0;for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='('||ch==='[')depth++;else if(ch===')'||ch===']')depth--;else if(ch===','&&depth===0){out.push(text.slice(start,i).trim());start=i+1;}}const last=text.slice(start).trim();if(last)out.push(last);return out;}

// Engine-only branch conditions (View/Scene/pass buffers and literals) are evaluated with those uniforms
// at 0, i.e. optional engine features off. Every such decision is reported; material-dependent or
// interpolant-dependent conditions are never decided this way.
const ENGINE_ONLY=new Set(['c','engine','op:lt','op:ge','op:eq','op:ne','op:and','op:or','op:uge','op:ult','op:ieq','op:ine','op:ilt','op:ige','neg','abs']);
function evalEngineZero(e){
 if(isC(e))return e.m?null:e.v;if(e.k==='engine')return 0;const a=(e.a??[]).map(evalEngineZero);if(a.some(v=>v===null))return null;
 const T=0xffffffff;switch(e.k){case 'neg':return -a[0];case 'abs':return Math.abs(a[0]);case 'op:lt':case 'op:ult':case 'op:ilt':return a[0]<a[1]?T:0;case 'op:ge':case 'op:uge':case 'op:ige':return a[0]>=a[1]?T:0;case 'op:eq':case 'op:ieq':return a[0]===a[1]?T:0;case 'op:ne':case 'op:ine':return a[0]!==a[1]?T:0;case 'op:and':return (a[0]>>>0)&(a[1]>>>0);case 'op:or':return (a[0]>>>0)|(a[1]>>>0);}
 return null;
}

export function interpretPixelShader(assembly,{materialBuffer,materialValues}){
 const lines=assembly.split(/\r?\n/).map(l=>l.trim());const regs=new Map();let positionInput=null,budget=0;const gates=[],gateKeys=new Set(),discards=[];
 for(const l of lines){const m=l.match(/^dcl_input_ps_siv\s+\S+(?:\s+\S+)?\s+(v\d+)\.\w+,\s*position$/);if(m)positionInput=m[1];}
 const frames=[];
 function read(operand,component){
  const o=parseOperand(operand);if(!o)return {k:'unknown',id:operand};
  let e;
  if(o.lit){const v=o.lit[o.lit.length===1?0:component];e=Number.isFinite(v)?C(v):{k:'unknown',id:operand};}
  else{const lane=o.swz.length===1?o.swz:o.swz[component];if(!lane)return {k:'unknown',id:operand};
   const cb=o.reg.match(/^cb(\d+)\[(\d+)\]$/);
   if(cb&&Number(cb[1])===materialBuffer){const offset=Number(cb[2])*4+'xyzw'.indexOf(lane);e=materialValues.has(offset)?C(materialValues.get(offset),true):{k:'material-unknown',id:offset};}
   else if(o.reg.startsWith('cb')&&Number(o.reg.match(/^cb(\d+)/)[1])===materialBuffer)e={k:'material-unknown',id:o.reg+'.'+lane};
   else if(/^(cb|icb)/.test(o.reg))e={k:'engine',id:o.reg+'.'+lane};
   else if(o.reg.startsWith('v'))e={k:o.reg===positionInput?'position':'input',id:o.reg+'.'+lane};
   else e=regs.get(o.reg+'.'+lane)??{k:'undefined',id:o.reg+'.'+lane};}
  if(o.abs)e=node('abs',e);if(o.neg)e=node('neg',e);return e;
 }
 const destLanes=d=>{const m=d.match(/^([ro]\d+)\.([xyzw]+)$/);return m?[...m[2]].map(l=>({reg:m[1],lane:l,c:'xyzw'.indexOf(l)})):null;};
 for(const raw of lines){
  if(!raw||raw.startsWith('//')||raw.startsWith('dcl_')||/^[pv]s_\d_\d$/.test(raw))continue;if(++budget>4000)fail('ue5-instruction-budget');
  // The opcode token keeps its parenthesised suffixes, which may contain spaces
  // (e.g. "ld_structured_indexable(structured_buffer, stride=16)(mixed,...)").
  const tok=raw.match(/^([A-Za-z_0-9]+(?:\([^)]*\))*)\s*(.*)$/);const op=tok?tok[1]:raw;const rest=tok?tok[2]:'';const args=rest?splitArgs(rest.replace(/\[precise(?:\([xyzw]+\))?\]\s*/g,'')):[];
  if(op==='ret'){if(frames.length)fail('ue5-control-flow-early-return');break;}
  if(/^if_(z|nz)$/.test(op)){
   const cond=read(args[0],0),engineOnly=[...kinds(cond)].every(k=>ENGINE_ONLY.has(k)),v=engineOnly?evalEngineZero(cond):null;
   const taken=v===null?null:(op==='if_nz'?v!==0:v===0);
   if(taken!==null)gates.push({instruction:raw.replace(/\s+/g,' '),assumed:'engine-uniforms-zero',taken:taken?'then':'else'});
   frames.push({pre:new Map(regs),then:null,taken});continue;
  }
  if(op==='else'){const f=frames.at(-1);if(!f||f.region)fail('ue5-control-flow');f.then=new Map(regs);regs.clear();for(const [k,v] of f.pre)regs.set(k,v);continue;}
  if(op==='endif'){const f=frames.pop();if(!f||f.region)fail('ue5-control-flow');const a=f.then??new Map(regs),b=f.then?new Map(regs):f.pre;regs.clear();
   if(f.taken!==null){for(const [k,v] of (f.taken?a:b))regs.set(k,v);continue;}
   for(const k of new Set([...a.keys(),...b.keys()])){const x=a.get(k),y=b.get(k);regs.set(k,x&&y&&keyOf(x)===keyOf(y)?x:{k:'branch',a:[x,y].filter(Boolean)});}continue;}
  // Loops/switches: everything written inside becomes unknown after the region; values that do not
  // depend on the region stay exact. Calls, labels and discards remain unsupported.
  if(op==='loop'||op==='switch'){frames.push({region:op,pre:new Map(regs)});continue;}
  if(op==='endloop'||op==='endswitch'){const f=frames.pop();if(!f?.region)fail('ue5-control-flow');for(const k of new Set([...regs.keys(),...f.pre.keys()]))if(regs.get(k)!==f.pre.get(k))regs.set(k,{k:'loop',id:k});continue;}
  if(/^(break|breakc|continue|continuec|case|default)/.test(op)){if(!frames.some(f=>f.region))fail('ue5-control-flow');continue;}
  if(/^(call|label|retc)/.test(op))fail('ue5-control-flow-unsupported:'+op.split('_')[0]);
  // Discards are recorded with the branch state they execute under; callers decide whether they are supported.
  if(/^discard_(z|nz)$/.test(op)){
   const live=frames.some(f=>f.region||f.taken===null)?'undecided':frames.every(f=>f.taken===(f.then===null))?'live':'dead';
   discards.push({cond:read(args[0],0),nz:op==='discard_nz',live,instruction:raw.replace(/\s+/g,' ')});continue;
  }
  const sat=op.endsWith('_sat'),base=op.replace(/_sat$/,'');const dest=args[0]?destLanes(args[0]):null;if(!dest)continue;
  const results=[];
  for(const d of dest){let r;const A=i=>read(args[i],d.c);
   switch(base){
    case 'mov':r=A(1);break;case 'add':r=node('add',A(1),A(2));break;case 'mul':r=node('mul',A(1),A(2));break;
    case 'mad':r=node('add',node('mul',A(1),A(2)),A(3));break;case 'div':r=node('mul',A(1),node('rcp',A(2)));break;
    case 'min':r=node('min',A(1),A(2));break;case 'log':r=node('log2',A(1));break;case 'exp':r=node('exp2',A(1));break;case 'max':r=node('max',A(1),A(2));break;case 'sqrt':r=node('sqrt',A(1));break;case 'rsq':r=node('rsq',A(1));break;
    case 'movc':{const c=A(1),x=A(2),y=A(3),v=[...kinds(c)].every(k=>ENGINE_ONLY.has(k))?evalEngineZero(c):null;
     if(v!==null){const key=raw.replace(/s+/g,' ');if(!gateKeys.has(key)){gateKeys.add(key);gates.push({instruction:key,assumed:'engine-uniforms-zero',taken:v!==0?'first':'second',inline:true});}r=v!==0?x:y;}
     else r={k:'select',a:[c,x,y]};break;}
    case 'dp2':case 'dp3':case 'dp4':{const n=Number(base[2]);let s=null;for(let i=0;i<n;i++){const t=node('mul',read(args[1],i),read(args[2],i));s=s?node('add',s,t):t;}r=s;break;}
    default:
     // Structured/raw buffer loads read engine scene data (e.g. GPU-scene primitive records), never the Material
     // constant buffer; they follow the engine-uniform rule like View/Primitive constants.
     if(/^ld_(structured|raw)/.test(base)){const res=args.find(x=>/^t\d+\./.test(x));r={k:'engine',id:base.replace(/\(.*$/,'')+':'+(res??'?')+':'+args.slice(1).filter(x=>x!==res).join(',')};}
     else if(/^sample/.test(base)){const tex=args[2]?.match(/^t(\d+)\.([xyzw]+)$/);const ch=tex?(tex[2].length===1?tex[2]:tex[2][d.c]):'?';r={k:'sample',id:'t'+(tex?.[1]??'?')+'.'+ch,a:[read(args[1],0),read(args[1],1)]};if(/^sample_b/.test(base))r.bias=read(args[4],0);}
     else r={k:'op:'+base.replace(/\(.*$/,''),a:args.slice(1).filter(x=>/^[-|]*(l\(|cb|icb|[rv]\d)/.test(x)).map((_,i)=>A(i+1))};
   }
   if(sat)r=node('sat',r);results.push([d.reg+'.'+d.lane,r]);
  }
  for(const [k,v] of results)regs.set(k,v);
 }
 if(frames.length)fail('ue5-control-flow');
 return {regs,positionInput,gates,discards};
}

// ---- general translucent output ------------------------------------------------------------
// SV_Target0 of a translucent base-pass shader is converted into the shared material-expression format
// (material-evaluator / bakeOpacity). Allowed leaves: constants (Material buffer or literal), material
// textures sampled directly with TEXCOORD0, and the distance from the pixel to the opaque scene surface
// behind it ('sceneDepthDistance', in source units). Engine-only branches follow interpretPixelShader.
// Anything else (interpolants, unbound textures, transformed UVs, material-dependent branches) is unresolved.

// Scene distance: sqrt of a 3-term sum of squares whose difference vector involves a scalar texture
// sample addressed only by SV_Position and engine constants (a scene-depth read), and nothing material.
function sceneDistance(e){
 if(e?.k!=='sqrt')return false;const sum=e.a[0];const terms=[];(function flat(x){if(x.k==='add')x.a.forEach(flat);else terms.push(x);})(sum);
 if(terms.length!==3||!terms.every(t=>t.k==='mul'&&keyOf(t.a[0])===keyOf(t.a[1])))return false;
 const k=kinds(sum);if(['material-unknown','branch','unknown','undefined','input'].some(x=>k.has(x)))return false;
 let samples=0,ok=true;walk(sum,n=>{if(n.k==='c'&&n.m)ok=false;if(n.k==='sample'){samples++;const ck=kinds({a:n.a});if(!ck.has('position')||[...ck].some(x=>!['position','engine','c','add','mul','neg','rcp'].includes(x)))ok=false;}});
 return samples>0&&ok;
}
// Scene linear depth: ConvertFromDeviceZ-shaped sum (a reciprocal term plus affine terms) over one scalar
// texture sample addressed only by SV_Position and engine constants; no material terms.
function sceneLinearDepth(e){
 if(e?.k!=='add')return false;const allowed=new Set(['add','mul','neg','rcp','c','engine','sample']);let ok=true,rcp=0;const samples=new Set();
 (function visit(n){if(!ok||!n)return;if(n.k==='sample'){samples.add(keyOf(n));const ck=kinds({a:n.a});if(!ck.has('position')||[...ck].some(x=>!['position','engine','c','add','mul','neg','rcp'].includes(x)))ok=false;return;}
  if(!allowed.has(n.k)||(n.k==='c'&&n.m)){ok=false;return;}if(n.k==='rcp')rcp++;for(const c of n.a??[])visit(c);})(e);
 return ok&&rcp>0&&samples.size===1;
}
// Interpolant registers that carry mesh attributes. UE packs material texture coordinates two per float4
// (TEXCOORDn.xy = UV 2n, .zw = UV 2n+1) and the vertex colour in COLOR0; customised UVs in the vertex
// shader are not checked (recorded as unverified). Other interpolants (tangent frame, fog, positions) are not attributes.
function signature(assembly){
 const inputs=new Map();
 for(const m of assembly.matchAll(/^\/\/ (TEXCOORD|COLOR)\s+(\d+)\s+([xyzw]+)\s+(\d+)\s/gm)){const [_,semantic,index,mask,reg]=m;const i=Number(index);
  if(semantic==='COLOR'&&i===0)for(const c of mask)inputs.set('v'+reg+'.'+c,{kind:'vertexColor',channel:'rgba'['xyzw'.indexOf(c)]});
  if(semantic==='TEXCOORD'&&i<=3)for(const c of mask)inputs.set('v'+reg+'.'+c,{kind:'vertexUV',set:i*2+('zw'.includes(c)?1:0),component:'xy'['xyzw'.indexOf(c)%2]});}
 return {target:(assembly.match(/^\/\/ SV_Target\s+0\s+xyzw\s+(\d+)\s/m)||[])[1],inputs};
}
function converter(inputs,textures){
 const used={textures:0,depth:0,vertex:0,uvExpressions:0,biasedSamples:0};const constant=value=>({kind:'constant',value});
 function attribute(e){const a=inputs.get(String(e.id));if(!a)throw Error('output-interpolant-unsupported:'+e.id);used.vertex++;return {...a};}
 function convert(e){
  switch(e.k){
   case 'c':return constant(e.v);
   case 'add':if(sceneLinearDepth(e)){used.depth++;return {kind:'sceneLinearDepth',units:'source'};}return {kind:'add',a:convert(e.a[0]),b:convert(e.a[1])};
   case 'mul':return {kind:'multiply',a:convert(e.a[0]),b:convert(e.a[1])};
   case 'min':return {kind:'minimum',a:convert(e.a[0]),b:convert(e.a[1])};
   case 'max':return {kind:'maximum',a:convert(e.a[0]),b:convert(e.a[1])};
   case 'sat':return {kind:'clamp',a:convert(e.a[0]),min:constant(0),max:constant(1)};
   case 'neg':return {kind:'multiply',a:constant(-1),b:convert(e.a[0])};
   case 'abs':return {kind:'absolute',a:convert(e.a[0])};
   case 'rcp':return {kind:'divide',a:constant(1),b:convert(e.a[0])};
   case 'input':return attribute(e);
   case 'position':if(/\.w$/.test(String(e.id))){used.depth++;return {kind:'pixelLinearDepth',units:'source'};}throw Error('output-screen-position-unsupported');
   case 'select':{const c=e.a[0],op={'op:lt':'lt','op:ge':'ge','op:eq':'eq','op:ne':'ne'}[c?.k];if(!op)throw Error('output-select-condition-unsupported');return {kind:'select',condition:{kind:'compare',operator:op,a:convert(c.a[0]),b:convert(c.a[1])},a:convert(e.a[1]),b:convert(e.a[2])};}
   case 'rsq':return {kind:'divide',a:constant(1),b:{kind:'sqrt',a:convert(e.a[0])}};
   case 'log2':return {kind:'log2',a:convert(e.a[0])};case 'exp2':return {kind:'exp2',a:convert(e.a[0])};
   case 'sqrt':if(sceneDistance(e)){used.depth++;return {kind:'sceneDepthDistance',units:'source'};}return {kind:'sqrt',a:convert(e.a[0])};
   case 'sample':{
    const m=String(e.id).match(/^t(\d+)\.([xyzw])$/);const ref=m&&textures?.get(Number(m[1]));if(!ref)throw Error('output-sample-unbound');
    const channel='rgba'['xyzw'.indexOf(m[2])],coords=[e.a[0],e.a[1]];used.textures++;if(e.bias)used.biasedSamples++;
    // Direct UV0 keeps the bakeable form; any other coordinate expression is carried for viewer evaluation.
    const directSet=coords.every((c,i)=>c?.k==='input'&&inputs.get(String(c.id))?.kind==='vertexUV'&&inputs.get(String(c.id)).component==='xy'[i])&&inputs.get(String(coords[0].id)).set===inputs.get(String(coords[1].id)).set?inputs.get(String(coords[0].id)).set:null;
    if(directSet===0)return {kind:'swizzle',a:{kind:'texture',ref:{...ref,texCoord:0,uvTransformVerified:false,uvEvidence:'compiled-pixel-TEXCOORD0-direct-vertex-transform-unverified'},channels:'rgba'},channels:channel};
    used.uvExpressions++;const vertexBefore=used.vertex;const uv={x:convert(coords[0]),y:convert(coords[1])};if(used.vertex===vertexBefore)throw Error('output-sample-not-mesh-addressed');
    return {kind:'swizzle',a:{kind:'texture',ref:{...ref,uvTransformVerified:false,uvEvidence:'compiled-pixel-uv-expression-vertex-transform-unverified'},uv,channels:'rgba'},channels:channel};
   }
   default:throw Error('output-term-unsupported:'+e.k);
  }
 }
 return {convert,used};
}
// Colour channel: exactly one Material-derived constant and no other material-dependent terms (engine fog
// and exposure terms around it are excluded). Returns null when the colour is not a material constant.
function materialColour(e){
 const k=kinds(e);if(['material-unknown','sample','unknown','undefined','branch'].some(x=>k.has(x)))return null;
 const values=new Set();walk(e,n=>{if(isC(n)&&n.m)values.add(n.v);});return values.size===1?[...values][0]:null;
}
export function liftTranslucentOutput(assembly,{materialBuffer,materialValues,textures}){
 const {regs,gates,discards}=interpretPixelShader(assembly,{materialBuffer,materialValues});if(discards.length)fail('ue5-control-flow-unsupported:discard');
 const {target,inputs}=signature(assembly);if(target===undefined)fail('compiled-output-signature');
 const alpha=regs.get(`o${target}.w`);if(!alpha)return null;
 const {convert,used}=converter(inputs,textures);let opacity;try{opacity=convert(alpha);}catch{return null;}
 if(!used.textures&&!used.depth&&!used.vertex)return null; // constant opacity carries no evidence beyond render state
 const colour=['x','y','z'].map(l=>{const e=regs.get(`o${target}.${l}`);return e?materialColour(e):null;});
 return {opacity,color:colour.every(v=>v!==null)?colour:null,uses:{textures:used.textures,sceneDepth:used.depth,vertex:used.vertex,uvExpressions:used.uvExpressions},engineGates:gates};
}

// ---- masked output (discard conditions) ------------------------------------------------------------
// A masked material clips with `discard` when (mask - cutoff) < 0. Each live discard condition is written as
// D = A - B for `discard_nz lt(A,B)` / `discard_z ge(A,B)` and split into additive terms:
//   material terms  read the Material buffer, a Material-bound texture or a mesh attribute interpolant;
//   engine terms    read only SV_Position/engine constants/engine textures (dither, LOD fade);
//   literal terms   plain constants (the clip value).
// Discards without material terms are engine-only (excluded). A material discard whose remaining terms are only
// literals gives (mask, cutoff); one with extra SV_Position-dependent engine terms is an engine dither around the
// same mask (its literal threshold is not the cutoff and is only reported). Anything else is unresolved.
function sumTerms(e,out=[]){if(e?.k==='add'){sumTerms(e.a[0],out);sumTerms(e.a[1],out);}else out.push(e);return out;}
function termClass(e,{materialSlots,inputs}){
 let material=false,position=false;
 walk(e,n=>{if(n.k==='c'&&n.m)material=true;if(n.k==='material-unknown')material=true;if(n.k==='position')position=true;
  if(n.k==='sample'){const t=String(n.id).match(/^t(\d+)\./);if(t&&materialSlots?.has(Number(t[1])))material=true;}
  if(n.k==='input'&&inputs.has(String(n.id)))material=true;});
 return material?'material':isC(e)?'literal':position?'engine-position':'engine';
}
export function liftMaskOutput(assembly,{materialBuffer,materialValues,textures,materialSlots}){
 const {discards,gates}=interpretPixelShader(assembly,{materialBuffer,materialValues});
 const {inputs}=signature(assembly);const found=[];let engineOnly=0;
 for(const d of discards){
  if(d.live==='dead')continue;
  const c=d.cond;let D;
  if(d.nz&&c?.k==='op:lt'||!d.nz&&c?.k==='op:ge')D=node('add',c.a[0],node('neg',c.a[1]));
  const classes=D?sumTerms(D).map(t=>({t,cls:termClass(t,{materialSlots,inputs})})):null;
  const hasMaterial=classes?classes.some(x=>x.cls==='material'):termClass(c??{k:'unknown'},{materialSlots,inputs})==='material';
  if(!hasMaterial){engineOnly++;continue;}
  if(d.live!=='live')fail('mask-discard-in-undecided-branch');if(!classes)fail('mask-discard-condition-unsupported');
  const material=classes.filter(x=>x.cls==='material').map(x=>x.t),literal=classes.filter(x=>x.cls==='literal').reduce((s,x)=>s+x.t.v,0),engine=classes.filter(x=>x.cls.startsWith('engine'));
  if(engine.some(x=>x.cls!=='engine-position'))fail('mask-discard-engine-term-unsupported');
  const mask=material.reduce((a,b)=>a?node('add',a,b):b,null);
  found.push({mask,threshold:-literal,dithered:engine.length>0,instruction:d.instruction});
 }
 if(!found.length)return null;
 const {convert,used}=converter(inputs,textures);const expressions=found.map(f=>convert(f.mask));
 if(new Set(expressions.map(e=>JSON.stringify(e))).size!==1)fail('mask-discards-disagree');
 const plain=found.filter(f=>!f.dithered).map(f=>f.threshold),dithered=found.filter(f=>f.dithered).map(f=>f.threshold);
 if(new Set(plain).size>1)fail('mask-cutoffs-disagree');
 const bias=[];for(const f of found)walk(f.mask,n=>{if(n.k==='sample'&&n.bias)bias.push(isC(n.bias)?n.bias.v:null);});
 return {mask:expressions[0],cutoff:plain.length?plain[0]:null,ditheredThresholds:[...new Set(dithered)],engineOnlyDiscards:engineOnly,sampleBias:[...new Set(bias)],uses:{textures:used.textures,sceneDepth:used.depth,vertex:used.vertex,uvExpressions:used.uvExpressions},engineGates:gates};
}
// Every shader with a material discard must give the same mask; the clip value comes from the non-dithered
// discards (at least one, all equal) and must match the cooked render-state cutoff when that is known.
export function maskConsensus(results,provenance,{renderCutoff}={}){
 const withMask=results.filter(r=>r.lifted),failed=results.filter(r=>r.issue);
 if(!withMask.length&&!failed.length)return {issues:[]};
 const masks=new Set(withMask.map(r=>JSON.stringify(r.lifted.mask))),cutoffs=new Set(withMask.map(r=>r.lifted.cutoff).filter(v=>v!==null));
 const issue=code=>({issues:[{role:'OpacityMask',code,candidates:results.length,withMask:withMask.length,failed:failed.length,distinct:masks.size,cutoffs:[...cutoffs],detail:failed.map(r=>r.issue).slice(0,3)}]});
 if(failed.length||masks.size!==1)return issue('compiled-mask-unresolved-or-permutation-disagreement');
 if(!cutoffs.size)return issue('compiled-mask-cutoff-only-dithered');
 // Passes may clip the same mask at their own thresholds (e.g. a velocity pass). The material clip value is the
 // cooked render-state cutoff when it appears among them; without it all thresholds must agree.
 let cutoff;
 if(Number.isFinite(renderCutoff)){cutoff=[...cutoffs].find(v=>Math.abs(v-renderCutoff)<1e-4);if(cutoff===undefined)return issue('compiled-mask-cutoff-render-state-mismatch');}
 else if(cutoffs.size===1)cutoff=[...cutoffs][0];else return issue('compiled-mask-cutoff-disagreement');
 const auxiliaryThresholds=[...cutoffs].filter(v=>v!==cutoff);
 const first=withMask[0].lifted,uses=first.uses;
 const meta={evidence:'compiled-shader-output',provenance:{...provenance,shaderHashes:withMask.map(r=>r.sha256),output:'discard(mask - cutoff < 0)',cutoff,
  excludedStages:[...(withMask.some(r=>r.lifted.ditheredThresholds.length)?['engine-dithered-opacity-mask']:[]),...(withMask.some(r=>r.lifted.engineOnlyDiscards)?['engine-only-discards']:[])],
  ditheredThresholds:[...new Set(withMask.flatMap(r=>r.lifted.ditheredThresholds))],auxiliaryThresholds,cutoffEvidence:Number.isFinite(renderCutoff)?'render-state-cutoff-found-in-compiled-clip':'unanimous-compiled-clip',sampleBias:[...new Set(withMask.flatMap(r=>r.lifted.sampleBias))],samplingBiasReproduced:false,
  engineGates:first.engineGates,uv:'direct-TEXCOORD0-vertex-transform-unverified',fullShaderReproduced:false}};
 // Texture-only masks on direct UV0 use the existing opacity bake (glTF MASK); others are viewer-evaluated.
 if(!uses.sceneDepth&&!uses.vertex&&!uses.uvExpressions)return {inputs:{OpacityMask:{status:'resolved',expression:first.mask,cutoff,uses,...meta}},issues:[]};
 return {inputs:{MaskOutput:{status:'resolved',opacity:first.mask,cutoff,uses,...meta}},issues:[]};
}

// ---- deferred GBuffer outputs (UE4.25-4.27 shared libraries) -------------------------------------------
// GBufferB (SV_Target2): x = Metallic, z = Roughness, w = shading model id | selective-output mask << 4 (/255).
// The roughness write passes through the View's development override (Roughness * R.y + R.x). That stage is
// excluded only when the shader itself confirms the reference View ABI: the normal override (N * Nrm.w + Nrm.xyz)
// and the scene-colour PreExposure multiply use the reference registers of the same named View buffer.
const VIEW_REFERENCE=layoutViewPrefix();
function viewMember(e,view,name,lane){const m=VIEW_REFERENCE.get(name);if(!m||e?.k!=='engine')return false;const reg=m.register,comp=m.component+lane;return e.id===`cb${view}[${reg+Math.floor(comp/4)}].${'xyzw'[comp%4]}`;}
function viewAnchored(assembly,view){
 const n=VIEW_REFERENCE.get('NormalOverrideParameter'),p=VIEW_REFERENCE.get('PreExposure');if(!n||!p)return false;
 const normal=new RegExp(`^mad r\\d+\\.xyz, r\\d+\\.xyzx?, cb${view}\\[${n.register}\\]\\.wwww, cb${view}\\[${n.register}\\]\\.xyzx?$`,'m');
 const exposure=new RegExp(`^mul o\\d+\\.xyz, r\\d+\\.xyzx?, cb${view}\\[${p.register}\\]\\.${'xyzw'[p.component].repeat(4)}$`,'m');
 return normal.test(assembly)&&exposure.test(assembly);
}
export function liftGBufferOutputs(assembly,{materialBuffer,materialValues,textures,view}){
 const targets=new Map();for(const m of assembly.matchAll(/^\/\/ SV_Target\s+(\d+)\s+xyzw\s+(\d+)\s+TARGET\s/gm))targets.set(Number(m[1]),Number(m[2]));
 if(![0,1,2,3,4].every(i=>targets.has(i)))return null;
 if(view<0||!viewAnchored(assembly,view))fail('gbuffer-view-abi-unverified');
 const {regs,gates}=interpretPixelShader(assembly,{materialBuffer,materialValues});const {inputs}=signature(assembly);const b='o'+targets.get(2);
 const out={gates,shadingModel:null,Metallic:null,Roughness:null,issues:[]};
 const w=regs.get(b+'.w');if(isC(w)&&!w.m){const v=Math.round(w.v*255);out.shadingModel={id:v&15,selectiveOutputMask:v>>4,encoded:w.v};}
 const lift=(role,e)=>{try{const {convert,used}=converter(inputs,textures);const x=convert(e);if(used.depth||used.vertex||used.uvExpressions)fail('gbuffer-input-not-bakeable');out[role]=x;}catch(error){out.issues.push({role,code:error.message});}};
 if(regs.get(b+'.x'))lift('Metallic',regs.get(b+'.x'));
 const r=regs.get(b+'.z');
 if(r?.k==='add'&&r.a[0]?.k==='mul'&&viewMember(r.a[1],view,'RoughnessOverrideParameter',0)){const [x,y]=r.a[0].a,scale=viewMember(y,view,'RoughnessOverrideParameter',1)?x:viewMember(x,view,'RoughnessOverrideParameter',1)?y:null;if(scale)lift('Roughness',scale);else out.issues.push({role:'Roughness',code:'gbuffer-roughness-override-shape'});}
 else if(r)out.issues.push({role:'Roughness',code:'gbuffer-roughness-override-shape'});
 return out;
}
export function gbufferConsensus(results,provenance,renderShadingModel){
 const gb=results.filter(r=>r.lifted),inputs={},issues=[];if(!gb.length&&!results.some(r=>r.issue))return {inputs,issues};
 if(results.some(r=>r.issue))return {inputs,issues:[{role:'GBuffer',code:'compiled-gbuffer-unresolved',candidates:results.length,detail:[...new Set(results.map(r=>r.issue).filter(Boolean))].slice(0,3)}]};
 const models=new Set(gb.map(r=>JSON.stringify(r.lifted.shadingModel)));
 if(models.size===1&&gb[0].lifted.shadingModel){const sm=gb[0].lifted.shadingModel;inputs.ShadingModel={status:'resolved',...sm,evidence:'compiled-gbuffer-encoding',provenance:{...provenance,shaderHashes:gb.map(r=>r.sha256)}};
  // UE4 EMaterialShadingModel order: Unlit, DefaultLit, Subsurface, PreintegratedSkin, ClearCoat, SubsurfaceProfile, TwoSidedFoliage, Hair, Cloth, Eye.
  const names=['MSM_Unlit','MSM_DefaultLit','MSM_Subsurface','MSM_PreintegratedSkin','MSM_ClearCoat','MSM_SubsurfaceProfile','MSM_TwoSidedFoliage','MSM_Hair','MSM_Cloth','MSM_Eye'];inputs.ShadingModel.name=names[sm.id]??null;
  if(renderShadingModel&&inputs.ShadingModel.name&&renderShadingModel!==inputs.ShadingModel.name)issues.push({role:'shadingModel',code:'compiled-shading-model-differs-from-render-state',renderState:renderShadingModel,compiled:inputs.ShadingModel.name});}
 for(const role of ['Metallic','Roughness']){
  // Hair and Eye BxDFs do not read GBufferB.r as metalness; their value is not a viewer metallic input.
  if(role==='Metallic'&&[7,9].includes(inputs.ShadingModel?.id)){issues.push({role,code:'compiled-metallic-not-used-by-shading-model',shadingModel:inputs.ShadingModel.name});continue;}
  const values=new Set(gb.map(r=>JSON.stringify(r.lifted[role])));
  if(values.size===1&&gb[0].lifted[role])inputs[role]={status:'resolved',expression:gb[0].lifted[role],evidence:'compiled-shader-output',provenance:{...provenance,shaderHashes:gb.map(r=>r.sha256),output:role==='Metallic'?'GBufferB.r':'GBufferB.b',...(role==='Roughness'?{excludedStages:['view-development-roughness-override'],abi:'UE4.24-reference-View-layout',sourceLayoutVerification:'compiled-normal-override-and-preexposure-anchors'}:{}),uv:'direct-TEXCOORD0-vertex-transform-unverified',fullShaderReproduced:false}};
  else issues.push({role,code:'compiled-output-unresolved-or-permutation-disagreement',candidates:gb.length,distinct:values.size,detail:[...new Set(gb.flatMap(r=>r.lifted.issues.filter(i=>i.role===role).map(i=>i.code)))].slice(0,3)});
 }
 return {inputs,issues};
}

// UE5 D3D11 shader resource table (same leading layout as UE4.24: buffer bits + five token tables; the
// texture table maps (buffer, resource, bind) tokens). Material buffer resources are mapped through the
// cooked uniform-buffer layout: the k-th texture member is the k-th texture parameter (types in order).
// Member types whose names decode reliably are classified directly; a value outside the reader's enum
// (seen for UE5.5 texture members) counts as a texture only through the parameter-count check below.
const NON_TEXTURE_MEMBER=new Set(['UBMT_SAMPLER','UBMT_UAV','UBMT_NESTED_STRUCT','UBMT_INCLUDED_STRUCT','UBMT_REFERENCED_STRUCT','UBMT_RDG_UNIFORM_BUFFER','UBMT_RDG_BUFFER_SRV','UBMT_RDG_BUFFER_UAV','UBMT_RDG_TEXTURE_UAV','UBMT_RDG_BUFFER_ACCESS','UBMT_RDG_BUFFER_ACCESS_ARRAY','UBMT_RDG_TEXTURE_ACCESS','UBMT_RDG_TEXTURE_ACCESS_ARRAY','UBMT_RENDER_TARGET_BINDING_SLOTS','UBMT_BOOL','UBMT_INT32','UBMT_UINT32','UBMT_FLOAT32','UBMT_INVALID']);
const TEXTURE_MEMBER={has:type=>!NON_TEXTURE_MEMBER.has(type)};
export function ue5TextureBindings(shader,uniforms,slot,names){
 const data=Buffer.from(shader.code,'base64');let p=0;const u=()=>{if(p+4>shader.dxbcOffset)fail('ue5-resource-table-bounds');const v=data.readUInt32LE(p);p+=4;return v;};
 u();const tables=[];for(let t=0;t<5;t++){const n=u();if(n>4096)fail('ue5-resource-table-count');tables.push(Array.from({length:n},u));}
 const material=names.indexOf('Material'),words=tables[4],bindings=new Map();if(material<0)return bindings;
 const layout=uniforms.layout;if(!Array.isArray(layout))fail('ue5-uniform-layout-missing');
 const textureMembers=layout.map((r,i)=>TEXTURE_MEMBER.has(r.MemberType)?i:-1).filter(i=>i>=0);
 const parameters=(uniforms.textures??[]).flat();
 const parameterName=p=>p?.ParameterInfo?.Name??p?.ParameterName,parameterAssociation=p=>p?.ParameterInfo?.Association??p?.ParameterInfoOld?.Association??'GlobalParameter';if(textureMembers.length!==parameters.length)fail('ue5-texture-member-count-mismatch');
 let pos=words[material];bindings.materialSlots=new Set();if(!pos)return bindings;if(pos<=material||pos>=words.length)fail('ue5-resource-token-offset');
 while(pos<words.length&&words[pos]!==0xffffffff&&(words[pos]>>>24)===material){
  const token=words[pos++],resource=(token>>>8)&65535,bind=token&255,k=textureMembers.indexOf(resource);bindings.materialSlots.add(bind);
  if(k<0)fail('ue5-texture-token-not-texture-member');const parameter=parameters[k],name=parameterName(parameter);
  if(!name||parameterAssociation(parameter)!=='GlobalParameter'||(parameter.VirtualTextureLayerIndex??255)!==255)continue;
  const refs=(slot?.textures??[]).filter(t=>t.parameter===name&&t.file&&(t.parameterAssociation??'GlobalParameter')==='GlobalParameter');
  const files=new Set(refs.map(r=>r.file));if(files.size===1)bindings.set(bind,{...refs[0]});
 }
 return bindings;
}

export function sharedLibraryInputs(snapshot,slot){
 if(!SHARED_LAYOUTS.has(snapshot.layout)||snapshot.schemaVersion!==2)fail('shared-layout-unsupported');
 // Opacity evidence: masked render state reads every pixel shader's discard conditions (base, depth and shadow
 // passes alike); otherwise translucent base-pass outputs. GBuffer metallic/roughness are read for UE4.25-4.27
 // shared libraries, whose View buffer is checked against the reference ABI inside each shader.
 const blend=String(slot?.materialState?.renderState?.blendMode?.value??'').replace(/^EBlendMode::/,'');
 const opacity=blend==='BLEND_Masked'?sharedMaskInputs(snapshot,slot):sharedTranslucentInputs(snapshot,slot);
 if(snapshot.layout!==UE4_SHARED_LAYOUT)return opacity;
 let gbuffer;try{gbuffer=sharedGBufferInputs(snapshot,slot);}catch(error){gbuffer={issues:[{role:'GBuffer',code:error.message}]};}
 return {inputs:{...(opacity.inputs??{}),...(gbuffer.inputs??{})},issues:[...(opacity.issues??[]),...(gbuffer.issues??[])]};
}
function sharedTranslucentInputs(snapshot,slot){
 const translucent=(snapshot.shaders??[]).map(shader=>({shader,names:uniformBufferNames(shader.code,shader.dxbcOffset)})).filter(c=>c.names.includes('TranslucentBasePass'));
 if(!translucent.length)return {issues:[]};
 if(snapshot.candidateFailures>0)fail('ue5-candidate-decoding-incomplete');
 const values=evaluatePreshaders(snapshot.uniforms,slot),results=[];
 for(const {shader,names} of translucent){
  const material=names.indexOf('Material');if(material<0||names.lastIndexOf('Material')!==material)fail('ue5-material-buffer-ambiguous');
  let lifted=null,issue=null;
  try{const textures=snapshot.uniforms.layout?ue5TextureBindings(shader,snapshot.uniforms,slot,names):new Map();lifted=liftTranslucentOutput(shader.assembly,{materialBuffer:material,materialValues:values,textures});}catch(error){issue=error.message;}
  results.push({sha256:shader.sha256,lifted,issue});
 }
 return translucentConsensus(results,{layout:snapshot.layout,source:snapshot.source,resourceHash:snapshot.resourceHash});
}
function sharedGBufferInputs(snapshot,slot){
 const candidates=(snapshot.shaders??[]).filter(s=>/^\/\/ SV_Target\s+4\s+xyzw\s+\d+\s+TARGET/m.test(s.assembly));
 if(!candidates.length)return {issues:[]};
 if(snapshot.candidateFailures>0)fail('ue5-candidate-decoding-incomplete');
 const values=evaluatePreshaders(snapshot.uniforms,slot),results=[];
 for(const shader of candidates){
  let lifted=null,issue=null;
  try{const names=uniformBufferNames(shader.code,shader.dxbcOffset),material=names.indexOf('Material'),view=names.indexOf('View');
   if(material<0||names.lastIndexOf('Material')!==material||names.lastIndexOf('View')!==view)fail('ue5-material-buffer-ambiguous');
   const textures=snapshot.uniforms.layout?ue5TextureBindings(shader,snapshot.uniforms,slot,names):new Map();
   lifted=liftGBufferOutputs(shader.assembly,{materialBuffer:material,materialValues:values,textures,view});}catch(error){issue=error.message;}
  results.push({sha256:shader.sha256,lifted,issue});
 }
 const render=String(slot?.materialState?.renderState?.shadingModel?.value??'').replace(/^EMaterialShadingModel::/,'')||null;
 return gbufferConsensus(results,{layout:snapshot.layout,source:snapshot.source,resourceHash:snapshot.resourceHash},render);
}
function sharedMaskInputs(snapshot,slot){
 if(snapshot.candidateFailures>0)fail('ue5-candidate-decoding-incomplete');
 const values=evaluatePreshaders(snapshot.uniforms,slot),results=[];
 for(const shader of snapshot.shaders??[]){
  if(!/^\s*discard_/m.test(shader.assembly))continue;
  let lifted=null,issue=null;
  try{const names=uniformBufferNames(shader.code,shader.dxbcOffset),material=names.indexOf('Material');if(material<0||names.lastIndexOf('Material')!==material)fail('ue5-material-buffer-ambiguous');
   const textures=snapshot.uniforms.layout?ue5TextureBindings(shader,snapshot.uniforms,slot,names):new Map();
   lifted=liftMaskOutput(shader.assembly,{materialBuffer:material,materialValues:values,textures,materialSlots:textures.materialSlots});}catch(error){issue=error.message;}
  if(lifted||issue)results.push({sha256:shader.sha256,lifted,issue});
 }
 const renderCutoff=slot?.materialState?.renderState?.alphaCutoff?.value;
 return maskConsensus(results,{layout:snapshot.layout,source:snapshot.source,resourceHash:snapshot.resourceHash},{renderCutoff});
}
// Every translucent candidate must give the same opacity (and colour, when known).
export function translucentConsensus(results,provenance){
 const resolved=results.filter(r=>r.lifted),distinct=new Set(resolved.map(r=>JSON.stringify([r.lifted.opacity,r.lifted.color])));
 if(!results.length)return {issues:[]};
 if(resolved.length!==results.length||distinct.size!==1)return {issues:[{role:'TranslucentOutput',code:'compiled-translucent-output-unresolved-or-permutation-disagreement',candidates:results.length,resolved:resolved.length,distinct:distinct.size,detail:results.map(r=>r.issue).filter(Boolean).slice(0,3)}]};
 const {opacity,color,uses,engineGates}=resolved[0].lifted;
 const meta={evidence:'compiled-shader-output',provenance:{...provenance,shaderHashes:resolved.map(r=>r.sha256),output:'TranslucentBasePass.SV_Target0',distanceUnits:'source-units',engineGates,uv:'direct-TEXCOORD0-vertex-transform-unverified',fullShaderReproduced:false}};
 const inputs={TranslucentOutput:{status:'resolved',opacity,color,uses,...meta}};
 // Texture-only opacity on direct UV0 feeds the existing opacity bake; depth, vertex attributes and UV
 // expressions are evaluated by the viewer.
 if(!uses.sceneDepth&&!uses.vertex&&!uses.uvExpressions)inputs.Opacity={status:'resolved',expression:opacity,...meta};
 return {inputs,issues:[]};
}
