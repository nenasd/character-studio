import fs from 'node:fs/promises';import path from 'node:path';import crypto from 'node:crypto';import {inflateSync} from 'node:zlib';
import {expressionTextures} from './material-bake.mjs';
import {affineUv,directGgxBoundary,scaledDielectricComplement} from './unity-surface-boundaries.mjs';
import {sourceBlend} from './unity-opacity.mjs';
import {isAuxiliaryUnityPass,unityPassLightMode,auxiliaryOnlyUnityPasses} from './unity-pass-roles.mjs';
import {unityTextureEvidence} from './unity-texture-evidence.mjs';
const constant=value=>({kind:'constant',value}),zero=constant(0),one=constant(1),normalize=s=>s.toLowerCase().replace(/_/g,'');
const files=new Map();let cachedEvidenceBytes=0;const evidenceCacheLimit=96*1024**2;const linear=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
function split(text){const out=[];let depth=0,start=0;for(let i=0;i<text.length;i++){if(text[i]==='(')depth++;if(text[i]===')')depth--;if(text[i]===','&&!depth){out.push(text.slice(start,i).trim());start=i+1;}}out.push(text.slice(start).trim());return out;}
const binary=(kind,a,b)=>{
 if(!a||!b)return null;
 if(kind==='multiply'){if(a.kind==='constant'&&a.value===0||b.kind==='constant'&&b.value===0)return zero;if(a.kind==='constant'&&a.value===1)return b;if(b.kind==='constant'&&b.value===1)return a;}
 if(kind==='add'){if(a.kind==='constant'&&a.value===0)return b;if(b.kind==='constant'&&b.value===0)return a;}
 if(a.kind==='constant'&&b.kind==='constant'){
  const fn={add:(x,y)=>x+y,multiply:(x,y)=>x*y,minimum:Math.min,maximum:Math.max,divide:(x,y)=>x/y}[kind];const v=fn?.(a.value,b.value);return Number.isFinite(v)?constant(v):null;
 }return {kind,a,b};
};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// Opt-in sign proof: a sample of a UNORM texture lies in [0,1]. saturate(x)=0 when x<=0.
function unitSign(e,unorm,depth=0){if(!e||depth>64)return null;if(e.kind==='constant')return e.value<=0?(e.value===0?'zero':'nonpositive'):'nonnegative';
 if(e.kind==='swizzle'&&e.a?.kind==='texture'&&unorm.has(e.a.ref?.parameter))return 'nonnegative';
 const a=unitSign(e.a,unorm,depth+1),b=unitSign(e.b,unorm,depth+1);if(!a||!b)return null;if(a==='zero'||b==='zero')return e.kind==='multiply'?'zero':e.kind==='add'?(a==='zero'?b:a):null;
 if(e.kind==='multiply')return a===b?'nonnegative':'nonpositive';if(e.kind==='add'&&a===b)return a;return null;}
const select=(condition,a,b)=>!condition?(a&&b&&equal(a,b)?a:null):condition.kind==='constant'?(condition.value?a:b):a&&b?(equal(a,b)?a:{kind:'select',condition,a,b}):null;
const neg=e=>binary('multiply',constant(-1),e);
const compare=(operator,a,b)=>a&&b?(a.kind==='constant'&&b.kind==='constant'?{...constant(({eq:(x,y)=>x===y,ne:(x,y)=>x!==y,lt:(x,y)=>x<y,ge:(x,y)=>x>=y}[operator])(a.value,b.value)?1:0),shaderPredicate:true}:{kind:'compare',operator,a,b}):null;
const predicate=e=>e?.kind==='compare'||e?.shaderPredicate===true;
function bitOperand(expression,argument,lane){if(!argument?.startsWith('l('))return expression;const parts=split(argument.slice(2,-1)),token=parts[parts.length===1?0:lane],match=token?.match(/^0x([\da-f]{8})$/i);if(!match)return expression;const data=Buffer.alloc(4);data.writeUInt32LE(parseInt(match[1],16));const value=data.readFloatLE();return Number.isFinite(value)?constant(value):null;}

export function unityBindings(binding,source,properties={},output='.'){
 source={...source,textures:(source.textures??[]).map(unityTextureEvidence)};
 const uniforms=new Map(),names=new Map(),references=new Map(),components=new Map(),textures=new Map(),arrayBindings=[],params=binding.parameters??{},values={...source.floats,...source.ints},colors=source.colors??{};
 const buffers=params.m_ConstantBuffers??[],slots=params.m_ConstantBufferBindings??[];
 for(const b of buffers){const assigned=slots.filter(s=>s.m_NameIndex===b.m_NameIndex);if(assigned.length!==1)continue;const buffer=assigned[0].m_Index;
  for(const p of b.m_VectorParams??[]){const name=binding.names[p.m_NameIndex],prop=properties[name];if(p.m_ArraySize>0&&p.m_Index%16===0)arrayBindings.push({buffer,base:p.m_Index/16,length:p.m_ArraySize,dimension:p.m_Dim,name});for(let i=0;i<p.m_Dim;i++){const byte=p.m_Index+4*i;references.set(`cb${buffer}[${Math.floor(byte/16)}].${'xyzw'[(byte%16)/4]}`,name);}let value=values[name]??colors[name]??prop?.default;if(value===undefined)continue;if(Array.isArray(value)&&p.m_Dim===1)value=value[0];
   const isColor=prop?.type==='Color';for(let i=0;i<p.m_Dim;i++){let v=Array.isArray(value)?value[i]:value;if(!Number.isFinite(v))continue;if(isColor&&i<3)v=linear(Math.max(0,v));const byte=p.m_Index+4*i,key=`cb${buffer}[${Math.floor(byte/16)}].${'xyzw'[(byte%16)/4]}`;uniforms.set(key,constant(v));names.set(key,name);if(p.m_Dim>=3)components.set(key,i);}
  }
 }
 const address=value=>({33071:'TA_Clamp',33648:'TA_Mirror',10497:'TA_Wrap'})[value]??'TA_Wrap';
 for(const p of params.m_TextureParams??[]){if(p.m_Dim!==2)continue;const parameter=p.m_Name??binding.names[p.m_NameIndex],refs=source.textures.filter(t=>t.parameter===parameter&&t.file&&t.source);if(refs.length!==1)continue;const r=refs[0],file=path.resolve(output,r.file);if(!file.startsWith(path.resolve(output)+path.sep))continue;textures.set(p.m_Index,{parameter,source:JSON.stringify(r.source),file,srgb:r.colorSpaceVerified===true?r.srgb===true:false,...(r.colorSpaceVerified===true?{colorSpaceVerified:true,samplerVerified:r.samplerVerified===true,normalizedColorTransportVerified:r.normalizedColorTransportVerified===true,filterMode:r.filterMode}:{}),texCoord:0,uvTransformVerified:false,wrapS:address(r.wrapS),wrapT:address(r.wrapT)});}
 // Unity's serialized TexEnv scale/offset supplies its corresponding ST uniform.
 for(const [key,name] of references)if(name.endsWith('_ST')&&!uniforms.has(key)){const refs=source.textures.filter(t=>t.parameter===name.slice(0,-3));if(refs.length===1){const r=refs[0],values=[...(r.scale??[]),...(r.offset??[])],lane='xyzw'.indexOf(key.at(-1));if(values.length===4&&values.every(Number.isFinite)){uniforms.set(key,constant(values[lane]));names.set(key,name);}}}
 return {uniforms,names,references,components,textures,arrayBindings};
}

// Small scalar interpreter. Unknown instructions poison their destinations;
// branches merge only reconstructible values. Runtime light/camera values
// cannot silently become material constants. No GBuffer channel layout assumed.
export function traceUnityInputs(assembly,binding,options={}){
 const registers=new Map(binding.uniforms),tags=new Map([...new Map([...(binding.references??[]),...binding.names])].map(([k,n])=>[k,new Set([n,...(binding.components?.has(k)?[n+'@'+binding.components.get(k)]:[])])])),frames=[],outputs={},palette={},normalCandidates=[],metalCandidates=[],directMetals=[],expected={},alphaAlternatives=new Map(),matcapRegions=[],matcapMasks=[];let suppressed=0,budget=0,coverage=one,coverageKnown=true,sawDiscard=false;
 const signature=new Map();for(const line of assembly.split(/\r?\n/)){const m=line.match(/^\/\/ TEXCOORD\s+(\d+)\s+xyzw\s+(\d+)\s/);if(!options.vertex&&m&&Number(m[1])===0)signature.set('v'+m[2],true);const face=line.match(/^\/\/ SV_IsFrontFace\s+0\s+x\s+(\d+)\s/);if(face)registers.set('v'+face[1]+'.x',one);}
 function get(arg,lane){if(!arg)return null;if(arg[0]==='-')return neg(get(arg.slice(1),lane));if(arg[0]==='|'&&arg.at(-1)==='|'){const a=get(arg.slice(1,-1),lane);return a?{kind:'absolute',a}:null;}if(arg.startsWith('l(')){const list=split(arg.slice(2,-1)),v=Number(list[list.length===1?0:lane]);return Number.isFinite(v)?constant(v):null;}
  const m=arg.match(/^((?:cb\d+\[\d+\])|[rvo]\d+)\.([xyzw]+)$/);if(!m)return null;const c=m[2][m[2].length===1?0:lane];if(!c)return null;if(signature.has(m[1]))return {kind:'shader-uv',component:'xyzw'.indexOf(c)};return registers.get(m[1]+'.'+c)??null;
 }
 function inputTags(arg,lane){const m=arg?.replace(/^-/, '').match(/^((?:cb\d+\[\d+\])|[rvo]\d+)\.([xyzw]+)$/);return m?tags.get(m[1]+'.'+m[2][m[2].length===1?0:lane])??new Set():new Set();}
 function scalar(arg){return arg?.match(/^([ro]\d+)\.([xyzw])\2*$/)?.slice(1).join('.');}
 const lines=assembly.split(/\r?\n/),weights=new WeakMap();function weight(e){if(!e)return 0;if(weights.has(e))return weights.get(e);let n=1;for(const k of ['a','b','condition','min','max']){n+=weight(e[k]);if(n>2048)break;}weights.set(e,n);return n;}
 const inactiveScope=()=>frames.some(f=>f.condition?.kind==='constant'&&(f.inElse?f.condition.value!==0:f.condition.value===0));
 for(let row=0;row<lines.length;row++){
  for(const [key,value] of options.seedRows?.get(row)??[])registers.set(key,value);
  const line=lines[row].trim();if(!line||line[0]==='/'||line[0]==='\0'||line.startsWith('dcl_')||/^ps_/.test(line))continue;if(++budget>10000)throw Error('Unity shader instruction budget exceeded');const p=line.indexOf(' '),instruction=p<0?line:line.slice(0,p),args=split(line.slice(p+1)),op=instruction.replace(/_sat$/,'');
  if(/^if_/.test(op)){let condition=frames.some(f=>f.loop)?null:get(args[0],0);if(op==='if_z'&&condition)condition=compare('eq',condition,zero);frames.push({condition,before:new Map(registers),beforeTags:new Map(tags),unknown:!condition});if(!condition)suppressed++;continue;}
  if(op==='else'){const f=frames.at(-1);if(!f)throw Error('Invalid shader branch');f.inElse=true;f.yes=new Map(registers);f.yesTags=new Map(tags);registers.clear();for(const e of f.before)registers.set(...e);tags.clear();for(const e of f.beforeTags)tags.set(...e);continue;}
  if(op==='endif'){const f=frames.pop();if(!f)throw Error('Invalid shader branch');if(f.unknown)suppressed--;const yes=f.yes??new Map(registers),no=f.yes?new Map(registers):f.before,yesTags=f.yesTags??new Map(tags),noTags=f.yes?new Map(tags):f.beforeTags;registers.clear();tags.clear();for(const key of new Set([...yes.keys(),...no.keys(),...yesTags.keys(),...noTags.keys()])){const a=yes.get(key),b=no.get(key),value=f.condition?select(f.condition,a,b):a&&b&&equal(a,b)?a:null;if(value&&weight(value)<=2048)registers.set(key,value);tags.set(key,new Set([...(yesTags.get(key)??[]),...(noTags.get(key)??[])]));}continue;}
  if(op==='loop'||op==='switch'){suppressed++;frames.push({unknown:true,loop:true,before:new Map(registers),beforeTags:new Map(tags)});continue;}
  if(op==='endloop'||op==='endswitch'){const f=frames.pop();if(!f?.loop)throw Error('Invalid shader loop');suppressed--;for(const key of new Set([...registers.keys(),...f.before.keys()]))if(!equal(registers.get(key),f.before.get(key)))registers.delete(key);continue;}
  if(!inactiveScope()&&!frames.some(f=>f.loop))for(const arg of args.slice(1)){const access=arg.match(/cb(\d+)\[(r\d+\.[xyzw])\s*\+\s*(\d+)\]/);if(!access)continue;const array=binding.arrayBindings?.find(p=>p.buffer===Number(access[1])&&p.base===Number(access[3])&&p.dimension===4&&/matcap/i.test(p.name)),index=get(access[2],0);if(array&&index&&(expressionTextures(index).size||index.kind==='constant'&&Number.isInteger(index.value)))matcapRegions.push({expression:index,array:array.name,length:array.length});}
  if(/^discard_/.test(op)){
   sawDiscard=true;
   // A discard in a statically inactive branch cannot affect coverage. A
   // dynamic branch is usable only if its condition and predicate both trace
   // to source inputs; unknown light/camera/runtime conditions stay unknown.
   const inactive=frames.some(f=>f.condition?.kind==='constant'&&(f.inElse?f.condition.value!==0:f.condition.value===0));
   if(!inactive){let active=one;for(const f of frames){if(!f.condition||f.loop){active=null;break;}active=binary('multiply',active,select(f.condition,f.inElse?zero:one,f.inElse?one:zero));}
    const predicate=get(args[0],0),discard=op==='discard_nz'?select(predicate,one,zero):op==='discard_z'?select(predicate,zero,one):null;
    const next=active&&discard?binary('multiply',coverage,binary('add',one,neg(binary('multiply',active,discard)))):null;
    if(!next||weight(next)>2048)coverageKnown=false;else coverage=next;
   }continue;
  }
  if(/^(retc|call|label)/.test(op)||op==='ret'&&frames.length)throw Error('Unstructured shader flow');if(/^(ret|discard|break|continue|case|default)/.test(op))continue;
  if(['sincos','udiv','umul','imul','swapc'].includes(op)){for(const arg of args.slice(0,2)){const d=arg?.match(/^([ro]\d+)\.([xyzw]+)$/);if(d)for(const c of d[2]){registers.delete(d[1]+'.'+c);tags.delete(d[1]+'.'+c);}}continue;}
  const dest=args[0]?.match(/^([ro]\d+)\.([xyzw]+)$/);if(!dest)continue;const writes=[];
  for(const lane of dest[2]){const c='xyzw'.indexOf(lane),a=get(args[1],c),b=get(args[2],c),third=get(args[3],c),origins=new Set([...inputTags(args[1],c),...inputTags(args[2],c),...inputTags(args[3],c)]);let e=null;
   if(!frames.some(f=>f.loop)){
    if(op==='mov')e=a;else if(['add','mul','min','max','div'].includes(op))e=binary({add:'add',mul:'multiply',min:'minimum',max:'maximum',div:'divide'}[op],a,b);else if(op==='mad')e=binary('add',binary('multiply',a,b),third);else if(['lt','ge','eq','ne','ieq','ine'].includes(op))e=compare(op.replace(/^i/,''),a,b);else if(op==='movc')e=select(a,b,third);
    else if(['round_ni','ftoi','itof','utof','sqrt'].includes(op)&&a){if(op==='round_ni'||op==='ftoi')e={kind:op==='round_ni'?'floor':'truncate',a};else if(op==='sqrt')e={kind:'sqrt',a};else e=a;}
    else if(['iadd','imax','imin'].includes(op))e=binary({iadd:'add',imax:'maximum',imin:'minimum'}[op],a,b);
    else if(op==='and'){if(a?.kind==='constant'&&a.value===0||b?.kind==='constant'&&b.value===0)e=zero;else if(predicate(a)&&predicate(b)){e=select(a,b,zero);if(e)e={...e,shaderPredicate:true};}else if(predicate(a))e=select(a,bitOperand(b,args[2],c),zero);else if(predicate(b))e=select(b,bitOperand(a,args[1],c),zero);else if(a?.kind==='constant'&&b?.kind==='constant')e=constant(a.value&b.value);}
    else if(op==='or'){if(a?.kind==='constant'&&a.value===1||b?.kind==='constant'&&b.value===1)e=one;else if(a?.kind==='constant'&&b?.kind==='constant')e=constant(a.value|b.value);}
    else if(op==='dp2'){const ax=get(args[1],0),ay=get(args[1],1),bx=get(args[2],0),by=get(args[2],1);e=binary('add',binary('multiply',ax,bx),binary('multiply',ay,by));}
    else if((options.vertex||options.runtime)&&['dp3','dp4'].includes(op)){e=zero;for(let i=0;i<Number(op.at(-1));i++)e=binary('add',e,binary('multiply',get(args[1],i),get(args[2],i)));}
    else if((options.vertex||options.runtime)&&op==='rsq'&&a)e={kind:'reciprocal-square-root',a};
    else if(options.runtime&&['log','exp'].includes(op)&&a)e={kind:op==='log'?'log2':'exp2',a};
    else if(op==='sample'||op==='sample_b'||op.startsWith('sample_b_indexable')||op.startsWith('sample_indexable')){const texture=args[2]?.match(/^t(\d+)\.([xyzw]{4})$/),ref=texture&&binding.textures.get(Number(texture[1])),x=affineUv(get(args[1],0)),y=affineUv(get(args[1],1));if(ref&&x&&y&&[x.scale,x.offset,y.scale,y.offset].every(Number.isFinite)&&((x.component===0&&y.component===1)||(x.component===2&&y.component===3))){const scale=[x.scale,y.scale],offset=[x.offset,1-y.scale-y.offset];e={kind:'swizzle',a:{kind:'texture',ref:{...ref,texCoord:x.component/2,...(scale.some(v=>v!==1)||offset.some(v=>v!==0)?{uvScale:scale,uvOffset:offset}:{})}},channels:'rgba'['xyzw'.indexOf(texture[2][c])]};}}
    if(options.runtime&&op==='sample'&&!e){const tex=args[2]?.match(/^t(\d+)\.([xyzw]{4})$/),ref=tex&&binding.textures.get(Number(tex[1])),u=get(args[1],0),v=get(args[1],1);if(ref&&u&&v)e={kind:'swizzle',channels:'rgba'['xyzw'.indexOf(tex[2][c])],a:{kind:'surface-sample',ref,uv:[u,v]}};}
    if(e&&instruction.endsWith('_sat'))e=options.unormParameters&&['nonpositive','zero'].includes(unitSign(e,options.unormParameters))?zero:{kind:'clamp',a:e,min:zero,max:one};
   }
   const out=dest[1]+'.'+lane;
   if(options.rewrite&&e)e=options.rewrite(e,{row,out,op});
   if(e&&weight(e)>2048)e=null;
   writes.push({out,e,origins,a,b,third});alphaAlternatives.delete(out);
   if(dest[1].startsWith('o')&&lane==='w'&&!frames.length&&!suppressed&&!a&&op==='movc'&&b&&third)alphaAlternatives.set(out,{whenNonzero:b,whenZero:third,selectorUniforms:[...inputTags(args[1],c)].filter(n=>!n.includes('@')).sort()});
   if(e&&!inactiveScope()&&op==='mad'&&third?.kind==='constant'&&third.value===1&&[...origins].some(n=>normalize(n)==='usematcapmask'))matcapMasks.push(e);
   // An expression found only in an inactive or pixel/runtime-dependent branch
   // is not an unconditional surface input. Keep interpreting branch values,
   // but do not publish a boundary until its static scope is established.
   if(!frames.every(f=>f.condition?.kind==='constant'&&(f.inElse?f.condition.value===0:f.condition.value!==0)))continue;
   const directName=(arg)=>{const names=inputTags(arg,c);return names.size===1?[...names][0]:null;};
   // A packed metallic input need not have a scalar named Metallic. Prove
   // the dielectric complement and its use in F0 from the actual operations.
   if(op==='mad'&&b?.value===.04&&third?.value===.04&&args[1]?.startsWith('-'))directMetals.push({expression:get(args[1].slice(1),c),argument:scalar(args[1].slice(1)),complement:e,register:out,row});
   if(op==='mad'&&scaledDielectricComplement(args,third,b)&&expressionTextures(b).size)directMetals.push({expression:b,argument:scalar(args[2]),complement:e,register:out,row});
   if(op==='mad')for(const m of directMetals)if(row>m.row&&row-m.row<=2&&scalar(args[3])===m.register&&[scalar(args[1]),scalar(args[2])].includes(m.argument)){
    expected.Metallic=true;if(m.expression&&third&&equal(third,m.complement)&&expressionTextures(m.expression).size)outputs.Metallic=m.expression;
   }
   if(op==='div'&&directGgxBoundary(lines,row)){
    expected.Roughness=true;const alpha=get(args[1],c);if(alpha?.kind==='multiply'&&equal(alpha.a,alpha.b)&&expressionTextures(alpha.a).size)outputs.Roughness=alpha.a;
   }
   if(op==='mad'&&dest[2].length===2&&b?.value===2&&third?.value===-1)normalCandidates.push({register:dest[1],lane,axis:dest[2].indexOf(lane),row,e});
   // SH irradiance multiplied by a source mask is added to direct light.
   // This is an engine-semantic boundary, not a texture-channel name rule.
   if(op==='mad'){
    const sh=arg=>[...inputTags(arg,c)].some(n=>/^unity_SH[A-C]/.test(n))&&![...inputTags(arg,c)].some(n=>/^_MainLightColor$/.test(n));
    const direct=[...inputTags(args[3],c)].some(n=>/^_MainLightColor$/.test(n));
    if(direct&&(sh(args[1])||sh(args[2]))){expected.AmbientOcclusion=true;const mask=sh(args[1])?b:a;if(mask)outputs.AmbientOcclusion=mask;}
   }
   if(e&&op==='ieq'&&[directName(args[1]),directName(args[2])].some(n=>n&&['skinmatid','skinmaterialid'].includes(normalize(n)))){if(expressionTextures(e).size)outputs.SkinMask=e;}
   if(e&&op==='mul'&&[directName(args[1]),directName(args[2])].some(n=>n&&normalize(n)==='metallic')&&expressionTextures(e).size)metalCandidates.push({expression:e,confirmed:false});
   // Source dielectric energy conservation establishes the metallic input
   // boundary: (1-metal)*0.96 together with F0=lerp(.04,albedo,metal).
   if(op==='mad'&&a&&b?.kind==='constant'&&third?.kind==='constant'&&b.value===.96&&third.value===.96&&args[1]?.startsWith('-')){const raw=get(args[1].slice(1),c),found=metalCandidates.find(m=>equal(m.expression,raw));if(found)found.confirmed=true;}
   if(op==='mad'&&third?.kind==='constant'&&third.value===.04){const found=metalCandidates.find(m=>m.confirmed&&(equal(m.expression,a)||equal(m.expression,b)));if(found){const previous=lines[row-1]?.trim(),parts=previous?.split(/\s+/),operands=split(parts?.slice(1).join(' ')??''),other=equal(found.expression,a)?args[2]:args[1];if(parts?.[0]==='add'&&operands[0]?.split('.')[0]===other?.split('.')[0]&&get(operands[2],c)?.value===-.04)outputs.Metallic=found.expression;}}
   if(e&&op==='mad'&&third?.kind==='constant'&&third.value===1&&args[1]?.startsWith('-')&&[directName(args[1]),directName(args[2])].some(n=>n&&normalize(n)==='glossiness')&&expressionTextures(e).size){const following=lines[row+1]?.trim().split(/\s+/);if(following?.[0]==='mul'){const operands=split(following.slice(1).join(' '));if(scalar(operands[1])===out&&scalar(operands[2])===out)outputs.Roughness=e;}}
   if(op==='mul'&&dest[2].length===2&&[directName(args[1]),directName(args[2])].some(n=>n&&['bumpscale','normalstrength','normalscale'].includes(normalize(n)))){normalCandidates.push({register:dest[1],lane,axis:dest[2].indexOf(lane),row,e});}
   if(e&&op==='movc'){for(const family of ['ShadowColor','ShallowColor','SpecularColor']){const relevant=[...origins].map(n=>n.match(new RegExp('^_'+family+'[2-5]?@([012])$'))).filter(Boolean),components=new Set(relevant.map(m=>m[1]));if(relevant.length>=2&&components.size===1){palette[family]??={};palette[family]['xyz'[Number(relevant[0][1])]]=e;}}}
  }
  options.observe?.({row,op,args,writes,active:frames.every(f=>f.condition?.kind==='constant'&&(f.inElse?f.condition.value===0:f.condition.value!==0))});
  for(const w of writes){if(w.e)registers.set(w.out,w.e);else registers.delete(w.out);tags.set(w.out,w.origins);}
 }
 if(frames.length||suppressed)throw Error('Incomplete shader control flow');
 const targetRows=assembly.match(/^\/\/ SV_Target\s+\d+\s+[xyzw]+\s+\d+\s+TARGET/gm)??[];
 if(targetRows.length===1){const match=targetRows[0].match(/SV_Target\s+0\s+([xyzw]+)\s+(\d+)/);if(match&&match[1].includes('w')){const key='o'+match[2]+'.w';if(registers.has(key))outputs.FragmentAlpha=registers.get(key);else if(alphaAlternatives.has(key))outputs.FragmentAlphaAlternatives=alphaAlternatives.get(key);}if(match&&'xyz'.split('').every(c=>match[1].includes(c)&&registers.has('o'+match[2]+'.'+c)))outputs.FragmentColor='xyz'.split('').map(c=>registers.get('o'+match[2]+'.'+c));}
 for(const family of ['ShadowColor','ShallowColor','SpecularColor'])if('xyz'.split('').every(c=>palette[family]?.[c]))outputs[family]='xyz'.split('').map(c=>palette[family][c]);
 // Normal XY are accepted only when the original following instructions prove
 // the standard positive-Z reconstruction rather than an unrelated scale.
 for(const candidate of normalCandidates.filter(n=>n.axis===0)){const y=normalCandidates.find(n=>n.row===candidate.row&&n.axis===1);if(!y)continue;const sequence=lines.slice(candidate.row+1,candidate.row+5).map(line=>{const [op,...tail]=line.trim().split(/\s+/);return {op,args:split(tail.join(' '))};});if(sequence.length!==4)continue;const [dot,min,add,sqrt]=sequence,pair=arg=>arg?.match(/^([ro]\d+)\.([xyzw]{2})[xyzw]*$/)?.slice(1).join('.'),expectedPair=candidate.register+'.'+candidate.lane+y.lane,reg=scalar(dot.args[0]);if(dot.op==='dp2'&&pair(dot.args[1])===expectedPair&&pair(dot.args[2])===expectedPair&&min.op==='min'&&scalar(min.args[0])===reg&&scalar(min.args[1])===reg&&Number(min.args[2]?.slice(2,-1))===1&&add.op==='add'&&scalar(add.args[0])===reg&&add.args[1]?.startsWith('-')&&scalar(add.args[1].slice(1))===reg&&Number(add.args[2]?.slice(2,-1))===1&&sqrt.op==='sqrt'&&scalar(sqrt.args[0])===reg&&scalar(sqrt.args[1])===reg){expected.NormalXY=true;if(candidate.e&&y.e)outputs.NormalXY=[candidate.e,y.e];}}
 if(sawDiscard&&coverageKnown)outputs.Coverage=coverage;
 // These are guarded material inputs for an opt-in reflection preview. They
 // do not establish that the original global switch or runtime array is ready.
 if(matcapRegions.length&&new Set(matcapRegions.map(r=>JSON.stringify(r.expression))).size===1&&new Set(matcapRegions.map(r=>r.array)).size>=2&&new Set(matcapRegions.map(r=>r.length)).size===1)outputs.MatcapRegion=matcapRegions[0].expression;
 if(matcapMasks.length&&new Set(matcapMasks.map(e=>JSON.stringify(e))).size===1)outputs.MatcapMask=matcapMasks[0];
 if(options.vertex)outputs.VertexRegisters=Object.fromEntries([...registers].filter(([k])=>/^o\d+\.[xyzw]$/.test(k)));
 Object.defineProperty(outputs,'expected',{value:expected,enumerable:false});return outputs;
}

async function evidence(reference,output){const file=path.resolve(output,reference.file);if(!file.startsWith(path.resolve(output)+path.sep))throw Error('Shader evidence escaped output');if(files.has(file)){const cached=files.get(file);files.delete(file);files.set(file,cached);return cached.result;}const wrapper=JSON.parse(await fs.readFile(file,'utf8'));if(wrapper.encoding!=='zlib-base64'||wrapper.decodedBytes>256*1024*1024)throw Error('Invalid Unity shader evidence envelope');const data=inflateSync(Buffer.from(wrapper.payload,'base64'),{maxOutputLength:256*1024*1024});if(data.length!==wrapper.decodedBytes||crypto.createHash('sha256').update(data).digest('hex')!==wrapper.sha256)throw Error('Shader evidence digest mismatch');const result=JSON.parse(data);if(result.sha256!==reference.sha256||![1,2,3,4].includes(result.schemaVersion)||!result.allCandidatesVisited||result.failures.length)throw Error('Incomplete Unity shader evidence');if(data.length<=evidenceCacheLimit){while(cachedEvidenceBytes+data.length>evidenceCacheLimit&&files.size){const key=files.keys().next().value;cachedEvidenceBytes-=files.get(key).bytes;files.delete(key);}files.set(file,{result,bytes:data.length});cachedEvidenceBytes+=data.length;}return result;}

export async function recoverUnityInputs(source,output,options={}){
 const ref=source.shader?.compiled;if(ref?.status!=='available')return {inputs:{},issues:[{code:'compiled-unity-shader-unavailable',reason:ref?.reason}]};
 const snapshot=await evidence(ref,output),inputs={},issues=[],active=new Set(source.keywords?.values??[]),passKeywords=new Map(),globalKeywords=new Map();
 const passKey=v=>v.passId??v.pass;
 function passState(v){const matches=ref.passStates?.filter(p=>v.passId!==undefined?p.id===v.passId:p.name===v.pass)??[];return matches.length===1?matches[0]:null;}
 for(const program of snapshot.programs)for(const v of program.variants){const key=passKey(v);if(!passKeywords.has(key))passKeywords.set(key,new Set());for(const k of v.localKeywords??[])passKeywords.get(key).add(k);if(!globalKeywords.has(key))globalKeywords.set(key,new Set());for(const k of v.keywords??[])globalKeywords.get(key).add(k);}
 if(source.keywords?.status!=='verified')return {inputs,issues:[{code:'source-material-keywords-unverified'}]};
 // Material inputs belong to a concrete surface pass. Auxiliary passes can
 // intentionally omit AO or lighting; they are not competing material values.
 // Recover surface inputs from the first serialized front surface pass. MRT
 // deferred passes still carry material inputs; only a single-target pass can
 // later establish a complete static fragment output. Auxiliary pipeline roles
 // can write constant RGB and must never become a white surface bake.
 const value=f=>f?.name&&f.name!=='<noninit>'?({...source.floats,...source.ints})[f.name]:f?.val;
 const primaryPass=ref.passStates?.find(state=>!isAuxiliaryUnityPass(state)&&value(state.culling)!==1&&sourceBlend(state,source)?.mode!=='no-color-write'&&snapshot.programs.some(p=>(p.assembly.match(/^\/\/ SV_Target\s+\d+\s+[xyzw]+\s+\d+\s+TARGET/gm)??[]).length>=1&&p.variants.some(v=>v.passId===state.id)));
 const ownedGlobalKeywords=new Set();for(const property of Object.values(snapshot.properties??{}))for(const attr of property.attributes??[]){const match=attr.match(/^\[?Toggle(?:Off)?\(([^)]+)\)\]?$/);if(match)ownedGlobalKeywords.add(match[1]);}
 const candidates=[];
 const excludedAuxiliaryPasses=new Set();
 for(const program of snapshot.programs){const variants=program.variants.filter(v=>{if(isAuxiliaryUnityPass(passState(v))){excludedAuxiliaryPasses.add(v.pass);return false;}if(primaryPass&&v.passId!==primaryPass.id){excludedAuxiliaryPasses.add(v.pass);return false;}const state=passState(v)?.culling,cull=state?.name&&state.name!=='<noninit>'?source.floats?.[state.name]:state?.val;if(cull===1){excludedAuxiliaryPasses.add(v.pass);return false;}const declared=globalKeywords.get(passKey(v))??new Set(),globals=new Set(v.keywords??[]);if([...active].some(k=>declared.has(k)&&!globals.has(k)))return false;if([...ownedGlobalKeywords].some(k=>declared.has(k)&&globals.has(k)!==active.has(k)))return false;const mask=passState(v)?.blend?.[0]?.colMask;if(mask?.name==='<noninit>'&&mask.val===0)return false;return Array.isArray(v.localKeywords)&&v.localKeywords.slice().sort().join('|')===[...active].filter(k=>passKeywords.get(passKey(v)).has(k)).sort().join('|');});if(!variants.length)continue;const binding=unityBindings(snapshot.bindings[program.binding],source,snapshot.properties,output),usedNames=new Set();for(const [key,name] of binding.names){const m=key.match(/^cb(\d+)\[(\d+)\]\.([xyzw])$/);if(m&&new RegExp(`cb${m[1]}\\[${m[2]}\\]\\.[xyzw]*${m[3]}[xyzw]*`).test(program.assembly))usedNames.add(normalize(name));}
  const descriptor=snapshot.bindings[program.binding],arrayTexture=descriptor.parameters?.m_TextureParams?.find(p=>p.m_Dim===5&&normalize(descriptor.names[p.m_NameIndex])==='matcap2darray'&&new RegExp(`^\\s*sample[^\\n]*texture2darray[^\\n]*\\bt${p.m_Index}\\.`,'m').test(program.assembly));
  const expected={Metallic:usedNames.has('metallic'),Roughness:usedNames.has('glossiness'),SkinMask:usedNames.has('skinmatid')||usedNames.has('skinmaterialid'),NormalXY:['bumpscale','normalstrength','normalscale'].some(n=>usedNames.has(n)),ShadowColor:[...usedNames].some(n=>/^shadowcolor[2-5]?$/.test(n)),ShallowColor:[...usedNames].some(n=>/^shallowcolor[2-5]?$/.test(n)),SpecularColor:[...usedNames].some(n=>/^specularcolor[2-5]?$/.test(n)),MatcapRegion:!!arrayTexture,MatcapMask:!!arrayTexture};let out={},traceFailed=false;try{out=traceUnityInputs(program.assembly,binding);}catch(error){traceFailed=true;issues.push({code:'unity-program-trace-failed',sha256:program.sha256,reason:error.message});}candidates.push({sha256:program.sha256,passes:[...new Set(variants.map(v=>v.pass))],keywordVariants:variants.map(v=>({global:v.keywords??[],local:v.localKeywords??[]})),outputs:out,traceFailed,expected:{...expected,...out.expected},assembly:program.assembly,states:variants.map(v=>passState(v)),...(arrayTexture?{matcap:{arrayParameter:descriptor.names[arrayTexture.m_NameIndex],arrays:binding.arrayBindings.filter(a=>/matcap/i.test(a.name))}}:{})});}
 for(const role of ['Metallic','Roughness','SkinMask','NormalXY','ShadowColor','ShallowColor','SpecularColor','MatcapRegion','MatcapMask','AmbientOcclusion']){
  const relevant=candidates.filter(c=>c.traceFailed||c.expected[role]||c.outputs[role]),resolved=relevant.filter(c=>c.outputs[role]);if(!resolved.length){if(relevant.length)issues.push({code:'unity-input-unresolved',role,required:relevant.length});continue;}const groups=new Map();for(const candidate of resolved){const key=JSON.stringify(candidate.outputs[role]);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(candidate);}
  // Different pass families can have different purposes. Never choose a
  // majority formula or silently ignore a conflicting recovered expression.
  if(groups.size!==1||resolved.length!==relevant.length||new Set(resolved.map(c=>c.sha256)).size<2){options.onDisagreement?.(role,relevant);issues.push({code:'unity-input-permutation-disagreement',role,formulas:groups.size,resolved:resolved.length,required:relevant.length});continue;}
  inputs[role]={expression:resolved[0].outputs[role],evidence:'compiled-unity-material-input-boundary',provenance:{shaderSource:snapshot.shaderSource,shaderSha256:snapshot.sha256,programHashes:resolved.map(c=>c.sha256),passes:[...new Set(resolved.flatMap(c=>c.passes))],excludedAuxiliaryPasses:[...excludedAuxiliaryPasses],excludedPassEvidence:'serialized-lightmode-role-color-pass-order-and-front-culling-viewer-selection',selectedPassId:primaryPass?.id??null,passSelectionFidelity:'static-viewer-pass-not-runtime-render-pipeline-reproduction',matchedPrograms:candidates.length,requiredPrograms:relevant.length,resolvedPrograms:resolved.length,sourceKeywords:source.keywords.values,scope:role.startsWith('Matcap')?'guarded-source-input-for-opt-in-reflection-preview':role==='ShadowColor'||role==='ShallowColor'?'source-region-palette-viewer-lighting-approximation':'material-input-before-lighting',faceBranch:'front-facing-viewer-approximation',vertexUvTransformVerified:false,textureDataColorSpace:'linear-data-assumption-not-import-flag-verification',fullShaderReproduced:false}};
 }
 const colorPasses=new Set(['ForwardBase','ForwardAdd','UniversalForward','UniversalForwardOnly','UniversalGBuffer','SRPDefaultUnlit']);
 const baseline=primaryPass?candidates.filter(c=>c.keywordVariants.some(v=>v.global.every(k=>active.has(k)))):candidates;
 let staticOutput=null;
 if(primaryPass&&baseline.length&&baseline.every(c=>!/^\s*discard_/m.test(c.assembly)&&c.outputs.FragmentColor&&c.outputs.FragmentAlpha)){
  const groups=new Set(baseline.map(c=>JSON.stringify([c.outputs.FragmentColor,c.outputs.FragmentAlpha])));
  if(groups.size===1)staticOutput={color:baseline[0].outputs.FragmentColor,alpha:baseline[0].outputs.FragmentAlpha,states:baseline.flatMap(c=>c.states),selectedPassId:primaryPass.id,programHashes:[...new Set(baseline.map(c=>c.sha256))],evidence:'all-serialized-material-baseline-programs-static-single-target-output',sourceRuntimeGlobalsReproduced:false};
 }
 const baselineOutput=primaryPass&&baseline.length?{states:baseline.flatMap(c=>c.states),selectedPassId:primaryPass.id,alpha:baseline.every(c=>c.outputs.FragmentAlpha)&&new Set(baseline.map(c=>JSON.stringify(c.outputs.FragmentAlpha))).size===1?baseline[0].outputs.FragmentAlpha:null}:null;
 return {inputs,issues,staticOutput,baselineOutput,auxiliaryOnlyPasses:auxiliaryOnlyUnityPasses(ref.passStates),candidates:candidates.length,appearanceScope:primaryPass?'serialized-material-baseline':'legacy-variant-consensus',selectedPassId:primaryPass?.id??null,matcapContracts:candidates.filter(c=>c.matcap).map(c=>({sha256:c.sha256,...c.matcap})),appearanceCandidates:baseline.filter(c=>primaryPass||c.outputs.Metallic||c.outputs.Roughness||c.outputs.NormalXY||c.outputs.AmbientOcclusion||c.outputs.ShadowColor||c.outputs.ShallowColor||c.states.some(s=>[...colorPasses].some(mode=>mode.toLowerCase()===unityPassLightMode(s)))).map(c=>({sha256:c.sha256,states:c.states,targetCount:(c.assembly.match(/^\/\/ SV_Target\s+\d+/gm)??[]).length,hasDiscard:/^\s*discard_/m.test(c.assembly),coverage:c.outputs.Coverage??null,alpha:c.outputs.FragmentAlpha??null,alphaAlternatives:c.outputs.FragmentAlphaAlternatives??null}))};
}

export {evidence as readUnityShaderEvidence};
