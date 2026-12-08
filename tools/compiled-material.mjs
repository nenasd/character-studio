import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {layoutViewPrefix} from './unreal-view-layout.mjs';
import {SHARED_LAYOUTS,sharedLibraryInputs,liftTranslucentOutput,translucentConsensus} from './compiled-material-ue5.mjs';
const constant=value=>({kind:'constant',value}), fail=message=>{throw Error(message);};
class Reader {
 constructor(buffer,names=[],offset=0){this.b=buffer;this.names=names;this.p=offset;this.nodes=0;}
 take(n){if(n<0||this.p+n>this.b.length)fail('compiled-data-truncated');const p=this.p;this.p+=n;return p;}
 i(){return this.b.readInt32LE(this.take(4));} u(){return this.b.readUInt32LE(this.take(4));} byte(){return this.b.readUInt8(this.take(1));} short(){return this.b.readInt16LE(this.take(2));}
 f(){const v=this.b.readFloatLE(this.take(4));if(!Number.isFinite(v))fail('nonfinite-uniform');return v;}
 count(max=4096){const n=this.i();if(n<0||n>max)fail('compiled-count-budget');return n;}
 name(){const i=this.i(),n=this.i();if(i<0||i>=this.names.length||n!==0)fail('compiled-name-unresolved');return this.names[i];}
 string(){const n=this.count(4096);if(!n)return '';const p=this.take(n);if(this.b[p+n-1]!==0)fail('compiled-string-invalid');return this.b.toString('utf8',p,p+n-1);}
 parameter(){const name=this.name(),association=this.byte(),index=this.i();if(association!==2||index!==-1)fail('compiled-layered-parameter-unsupported');return {name,association,index};}
 expression(depth=0){
  if(depth>64||++this.nodes>16384)fail('compiled-expression-budget');const offset=this.p,op=this.name().replace(/^FMaterialUniformExpression/,'');let e={op,offset};
  if(op==='ScalarParameter'||op==='VectorParameter')e={...e,...this.parameter(),default:op==='ScalarParameter'?this.f():Array.from({length:4},()=>this.f())};
  else if(op==='Constant')e={...e,value:Array.from({length:4},()=>this.f()),valueType:this.byte()};
  else if(op==='TextureParameter'||op==='Texture'){if(op==='TextureParameter')Object.assign(e,this.parameter());Object.assign(e,{textureIndex:this.i(),textureLayerIndex:this.short(),pageTableLayerIndex:this.short(),samplerSource:this.i(),virtual:this.i()});if(e.textureIndex<0||![0,1].includes(e.virtual))fail('compiled-texture-invalid');}
  else if(op==='FoldedMath'||op==='AppendVector'){e.a=this.expression(depth+1);e.b=this.expression(depth+1);if(op==='FoldedMath'){e.operator=this.byte();e.valueType=this.u();if(e.operator>3)fail('compiled-math-unsupported');}else e.componentsA=this.u();}
  else if(op==='ComponentSwizzle'){e.input=this.expression(depth+1);e.indices=Array.from({length:4},()=>this.b.readInt8(this.take(1)));e.elements=this.byte();if(e.elements<1||e.elements>4||e.indices.slice(0,e.elements).some(i=>i<0||i>3))fail('compiled-swizzle-invalid');}
  else if(op==='Clamp'){e.input=this.expression(depth+1);e.min=this.expression(depth+1);e.max=this.expression(depth+1);}
  else fail('compiled-expression-unsupported:'+op);return e;
 }
 array(){return Array.from({length:this.count()},()=>this.expression());}
}
export function readCompiledHeader(snapshot){
 if(snapshot.layout!=='UE4.24'||snapshot.schemaVersion!==1)fail('compiled-layout-unsupported');
 const r=new Reader(Buffer.from(snapshot.header,'base64'),snapshot.packageNames,snapshot.rootStart);
 // UE4.24 tagged properties. Match every tag against the upstream reader's
 // original property list before accepting the following resource header.
 for(const expected of snapshot.properties){
  const name=r.name(),type=r.name(),size=r.i();r.i();if(name!==expected.name||type!==expected.type||size!==expected.size||size<0)fail('compiled-property-boundary-mismatch');
  if(type==='StructProperty'){r.name();r.take(16);}else if(type==='BoolProperty')r.byte();
  else if(['ByteProperty','EnumProperty','ArrayProperty','SetProperty'].includes(type))r.name();
  else if(type==='MapProperty'){r.name();r.name();}
  const guid=r.byte();if(guid>1)fail('compiled-property-guid-invalid');if(guid)r.take(16);r.take(size);
 }
 if(r.name()!=='None'||r.i()!==0)fail('compiled-object-tail-unsupported');
 if(r.i()!==1)fail('compiled-multiple-resources-unsupported');
 const names=Array.from({length:r.count()},()=>{const n=r.string();r.take(4);return n;});
 if(r.i()!==1)fail('compiled-resource-locations-unsupported');const resourceOffset=r.u(),feature=r.byte(),quality=r.byte();r.u();
 if(resourceOffset!==0||feature!==3||quality>3)fail('compiled-resource-profile-unsupported');
 if(r.i()!==1||r.i()!==1)fail('compiled-resource-not-cooked-valid');
 const mapQuality=r.i(),mapFeature=r.i();r.take(20);const platform=r.i();r.string();
 if(mapFeature!==3||platform!==0||mapQuality<0||mapQuality>3)fail('compiled-platform-unsupported');
 r.names=names;const uniforms={vectors:r.array(),scalars:r.array(),textures:r.array()};
 for(let i=0;i<4;i++)if(r.array().length)fail('compiled-other-texture-types-unsupported');
 if(r.count()!==0||r.array().length!==0||r.count()!==0)fail('compiled-resource-prefix-unsupported');
 if(r.p>snapshot.rootEnd)fail('compiled-root-boundary-invalid');return uniforms;
}
function splitArgs(text){const result=[];let depth=0,start=0;for(let i=0;i<text.length;i++){if(text[i]==='(')depth++;if(text[i]===')')depth--;if(text[i]===','&&depth===0){result.push(text.slice(start,i).trim());start=i+1;}}result.push(text.slice(start).trim().replace(/;$/,''));return result;}
const swizzle=(e,c)=>e?.kind==='constant'?constant(Array.isArray(e.value)?e.value[c]:e.value):e?{kind:'swizzle',a:e,channels:'rgba'[c]}:null;
function uniformValue(e,slot){
 const val=x=>uniformValue(x,slot);
 if(e.op.endsWith('Parameter')){const matches=(slot.materialState?.parameters??[]).filter(p=>p.name===e.name&&p.association==='GlobalParameter');if(matches.length>1)fail('compiled-parameter-ambiguous');const v=matches.length?matches[0].value:e.default;if(e.op==='ScalarParameter'?typeof v!=='number'||!Number.isFinite(v):!Array.isArray(v)||v.length!==4||!v.every(Number.isFinite))fail('compiled-parameter-unavailable');return constant(v);}
 if(e.op==='Constant')return constant(e.value);
 if(e.op==='FoldedMath')return {kind:['add','subtract','multiply','divide'][e.operator],a:val(e.a),b:val(e.b)};
 if(e.op==='Clamp')return {kind:'clamp',a:val(e.input),min:val(e.min),max:val(e.max)};
 // Resolve uniform swizzles/append only for compile-time parameter constants.
 function numeric(x){const a=val(x);if(a.kind!=='constant')fail('compiled-uniform-vector-operation-unresolved');return Array.isArray(a.value)?a.value:[a.value,a.value,a.value,a.value];}
 if(e.op==='ComponentSwizzle'){const v=numeric(e.input),parts=e.indices.slice(0,e.elements).map(i=>v[i]);return constant(parts.length===1?parts[0]:parts);}
 if(e.op==='AppendVector')return constant([...numeric(e.a).slice(0,e.componentsA),...numeric(e.b)].slice(0,4));
 fail('compiled-uniform-unresolved');
}
export function shaderBindings(data,uniforms,slot){
 const r=new Reader(data),bits=r.u(),tables=[];for(let i=0;i<5;i++)tables.push(Array.from({length:r.count()},()=>r.u()));
 const dxbc=r.p;if(data.toString('ascii',dxbc,dxbc+4)!=='DXBC')fail('compiled-resource-table-boundary');
 const size=data.readUInt32LE(dxbc+24),chunks=data.readUInt32LE(dxbc+28);if(chunks>64||size<32+4*chunks||dxbc+size>data.length)fail('compiled-dxbc-size');
 const code=data.subarray(dxbc,dxbc+size),sha256=crypto.createHash('sha256').update(code).digest('hex');
 const optional=data.readUInt32LE(data.length-4);if(data.length-optional!==dxbc+size)fail('compiled-optional-boundary');
 let names=[];r.p=dxbc+size;while(r.p<data.length-4){const key=r.byte(),length=r.u(),end=r.p+length;if(end>data.length-4)fail('compiled-optional-length');if(key===117){const count=r.count(32);names=Array.from({length:count},()=>r.string());if(r.p!==end)fail('compiled-buffer-names-invalid');}r.p=end;}
 const material=names.indexOf('Material');if(material<0||names.lastIndexOf('Material')!==material)fail('compiled-pass-unsupported');
 const textures=new Map(),words=tables[4];
 for(let buffer=0;buffer<32;buffer++)if(bits&(1<<buffer)){
  let pos=words[buffer];if(pos===0)continue;if(pos===undefined||pos<=buffer||pos>=words.length)fail('compiled-resource-token-offset');
  while(pos<words.length&&words[pos]!==0xffffffff&&(words[pos]>>>24)===buffer){const token=words[pos++],resource=(token>>>8)&65535,bind=token&255;if(buffer!==material)continue;if(resource%2!==0)fail('compiled-texture-member-invalid');const expr=uniforms.textures[resource/2];if(!expr||expr.op!=='TextureParameter'||expr.virtual||expr.samplerSource!==0)continue;const refs=(slot.textures??[]).filter(t=>t.parameter===expr.name&&(!t.parameterAssociation||t.parameterAssociation==='GlobalParameter'));if(new Set(refs.map(t=>t.source)).size!==1)continue;const ref=refs.find(t=>t.file);if(ref)textures.set(bind,ref);}
  if(pos===words.length)fail('compiled-resource-stream-unterminated');
 }
 const registers=new Map();uniforms.vectors.forEach((e,i)=>{try{const v=uniformValue(e,slot);for(let c=0;c<4;c++)registers.set(`cb${material}[${i}].${'xyzw'[c]}`,swizzle(v,c));}catch{}});
 uniforms.scalars.forEach((e,i)=>{try{registers.set(`cb${material}[${uniforms.vectors.length+Math.floor(i/4)}].${'xyzw'[i%4]}`,swizzle(uniformValue(e,slot),0));}catch{}});
 const viewIndex=names.indexOf('View');
 return {registers,textures,sha256,pass:names.includes('OpaqueBasePass')?'opaque':names.includes('TranslucentBasePass')?'translucent':'coverage-only',view:viewIndex>=0&&names.lastIndexOf('View')===viewIndex?{index:viewIndex,members:layoutViewPrefix(),abi:'UE4.24-reference'}:null};
}
// Scalar SSA interpretation of a supported DXBC instruction subset. Every
// unknown write poisons that lane; branch/loop writes never leak as static data.
export function liftScalarOutputs(assembly,bindings){
 const registers=new Map(bindings.registers),uv=new Map(),normals=new Set(),targets=new Map(),weights=new WeakMap(),dependencies=new Map(),boundaries=new Map(),alphaCores=new Map(),coverage=new Set(),distanceExcluded=new Set(),frames=[],recent=[];let branching=0,budget=0;const lines=assembly.split(/\r?\n/);let remainingDiscards=lines.filter(l=>l.trim().startsWith('discard')).length;
 function replace(map,values){map.clear();for(const [k,v] of values)map.set(k,v);}
 function weight(e){if(!e)return 0;if(weights.has(e))return weights.get(e);let n=1;for(const k of ['a','b','min','max','alpha','condition']){n+=weight(e[k]);if(n>4096)break;}weights.set(e,n);return n;}
 for(const line of lines){const m=line.match(/^\/\/ TEXCOORD\s+(\d+)\s+([xyzw]+)\s+(\d+)\s/);if(m&&Number(m[1])===0&&m[2].startsWith('xy'))uv.set(`v${m[3]}`,'uv0');}
 for(const line of lines){const m=line.match(/^\/\/ TEXCOORD\s+11\s+xyz\w*\s+(\d+)\s/);if(m)normals.add(`v${m[1]}`);}
 function features(e,set=new Set(),seen=new Set()){if(!e||seen.has(e))return set;seen.add(e);if(e.kind==='surface-facing')set.add('facing');if(e.kind==='swizzle'&&e.channels==='a'&&e.a?.kind==='texture')set.add('alpha');for(const k of ['a','b','condition','min','max'])features(e[k],set,seen);return set;}
 const scalarRegister=s=>s?.match(/^([rv]\d+)\.([xyzw])\2*$/)?.slice(1).join('.');
 const sameScalar=(a,b)=>!!scalarRegister(a)&&scalarRegister(a)===scalarRegister(b);
 const literal=s=>s?.match(/^l\(([-+\d.eE]+)\)$/)?Number(s.slice(2,-1)):NaN;
 function cameraFade(){
  if(!viewAnchor||recent.length<7)return false;const [add,dot,sqrt,mul,min,mad,end]=recent.slice(-7);
  const vector=add.args[0]?.match(/^([rv]\d+)\.xyz$/)?.[1];if(!vector||add.op!=='add'||!add.args[2]?.startsWith('-')||![0,1,2].every(c=>memberOperand(add.args[2].slice(1),c,'WorldCameraOrigin',c)))return false;
  return dot.op==='dp3'&&dot.args[1]===dot.args[2]&&dot.args[1]?.startsWith(vector+'.xyz')&&sqrt.op==='sqrt'&&sameScalar(sqrt.args[1],dot.args[0])&&mul.op==='mul'&&sameScalar(mul.args[1],sqrt.args[0])&&literal(mul.args[2])>0&&min.op==='min'&&sameScalar(min.args[1],mul.args[0])&&literal(min.args[2])===1&&mad.op==='mad'&&sameScalar(mad.args[1],min.args[0])&&literal(mad.args[3])>0&&literal(mad.args[2])===-literal(mad.args[3])&&end.op==='mul'&&sameScalar(end.args[0],end.args[1])&&sameScalar(end.args[2],mad.args[0]);
 }
 function affine(e){if(e?.kind==='compiled-uv')return {component:e.component,scale:1,offset:0};if(e?.kind==='add'&&e.b?.kind==='constant'&&typeof e.b.value==='number'){const a=affine(e.a);if(a)return {...a,offset:a.offset+e.b.value};}return null;}
 for(const line of lines){const m=line.match(/^\/\/ SV_Target\s+(\d+)\s+xyzw\s+(\d+)\s+TARGET\s/);if(m){if(targets.has(Number(m[1])))fail('compiled-output-signature-ambiguous');targets.set(Number(m[1]),Number(m[2]));}}
 function memberOperand(arg,lane,name,component){
  const member=bindings.view?.members.get(name),m=arg?.match(/^cb(\d+)\[(\d+)\]\.([xyzw]+)$/);if(!member||!m)return false;
  return Number(m[1])===bindings.view.index&&Number(m[2])===member.register&&m[3][m[3].length===1?0:lane]==='xyzw'[member.component+component];
 }
 // Reference ABI is accepted only with a separate, matching normal override
 // operation in the same named View buffer. No game/asset/register-number rule.
 const viewAnchor=lines.some(raw=>{const [op,...rest]=raw.trim().split(/\s+/),a=splitArgs(rest.join(' '));return op==='mad'&&/^[ro]\d+\.xyz$/.test(a[0]??'')&&[0,1,2].every(c=>memberOperand(a[2],c,'NormalOverrideParameter',3)&&memberOperand(a[3],c,'NormalOverrideParameter',c));});
 function deps(arg,c){const m=arg?.replace(/^-/, '').match(/^([ro]\d+)\.([xyzw]+)$/);return m?dependencies.get(m[1]+'.'+m[2][m[2].length===1?0:c])??new Set():new Set();}
 function get(arg,c){
  if(arg.startsWith('-')){const b=get(arg.slice(1),c);return b?{kind:'multiply',a:constant(-1),b}:null;}
  if(arg.startsWith('|')&&arg.endsWith('|')){const a=get(arg.slice(1,-1),c);return a?{kind:'absolute',a}:null;}
  if(arg.startsWith('l(')){const a=splitArgs(arg.slice(2,-1)),text=a[a.length===1?0:c];if(!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(text??''))return null;const v=Number(text);return Number.isFinite(v)?constant(v):null;}
  const m=arg.match(/^((?:cb\d+\[\d+\])|[rvo]\d+)\.([xyzw]+)$/);if(!m)return null;const lane=m[2][m[2].length===1?0:c];if(!lane)return null;
  if(uv.has(m[1])&&'xy'.includes(lane))return {kind:'compiled-uv',component:lane};return registers.get(m[1]+'.'+lane)??null;
 }
 for(const raw of lines){const line=raw.trim();if(!line||line.startsWith('//')||line.startsWith('dcl_')||line==='ps_5_0')continue;if(++budget>10000)fail('compiled-instruction-budget');
  const [instruction,...rest]=line.split(/\s+/),args=splitArgs(rest.join(' '));
  recent.push({op:instruction,args});if(recent.length>7)recent.shift();
  if(/^(call|label|retc)/.test(instruction)||(instruction==='ret'&&frames.length))fail('compiled-unstructured-control-flow');
  if(/^if_/.test(instruction)){let condition=!branching?get(args[0],0):null;if(condition&&instruction==='if_z')condition={kind:'compare',operator:'eq',a:condition,b:constant(0)};const known=!!condition;frames.push({known,condition,pre:new Map(registers),preDeps:new Map(dependencies)});if(!known)branching++;continue;}
  if(instruction==='else'){const f=frames.at(-1);if(!f)fail('compiled-control-flow-invalid');if(f.known){f.yes=new Map(registers);f.yesDeps=new Map(dependencies);replace(registers,f.pre);replace(dependencies,f.preDeps);}continue;}
  if(instruction==='endif'){const f=frames.pop();if(!f)fail('compiled-control-flow-invalid');if(!f.known){branching--;continue;}const yes=f.yes??new Map(registers),no=f.yes?new Map(registers):f.pre,yesDeps=f.yesDeps??new Map(dependencies),noDeps=f.yes?new Map(dependencies):f.preDeps;registers.clear();dependencies.clear();for(const key of new Set([...yes.keys(),...no.keys(),...yesDeps.keys(),...noDeps.keys()])){const a=yes.get(key),b=no.get(key);if(a&&b){const e=a===b?a:{kind:'select',condition:f.condition,a,b};if(weight(e)<=4096)registers.set(key,e);}dependencies.set(key,new Set([...(yesDeps.get(key)??[]),...(noDeps.get(key)??[])]));}continue;}
  if(instruction==='loop'||instruction==='switch'){frames.push({known:false,loop:instruction});branching++;continue;}
  if(instruction==='endloop'||instruction==='endswitch'){const f=frames.pop();if(!f?.loop)fail('compiled-control-flow-invalid');branching--;continue;}
  if(instruction.startsWith('discard')){remainingDiscards--;for(const id of deps(args[0],0))if(alphaCores.has(id))coverage.add(id);if(bindings.pass==='coverage'&&remainingDiscards===0&&frames.length===0&&coverage.size===1)break;continue;}
  if(/^(case|default|break|continue|ret)/.test(instruction))continue;
  if(/^(sincos|udiv|umul|imul|swapc)$/.test(instruction)){for(const arg of args.slice(0,2)){const m=arg.match(/^([ro]\d+)\.([xyzw]+)$/);if(m)for(const lane of m[2]){registers.delete(m[1]+'.'+lane);dependencies.delete(m[1]+'.'+lane);}}continue;}
  const dest=args[0]?.match(/^([ro]\d+)\.([xyzw]+)$/);if(!dest)continue;
  const writes=[];
  for(const lane of dest[2]){const c='xyzw'.indexOf(lane),out=dest[1]+'.'+lane,op=instruction.replace(/_sat$/,''),supported=['mov','add','mul','min','max','mad','log','exp','movc','lt','ge','eq','ne'].includes(op);let result=null;
   const lineage=supported?new Set([...deps(args[1],c),...deps(args[2],c),...deps(args[3],c),...(branching?dependencies.get(out)??[]:[])]):new Set();
   if(!branching){const a=get(args[1]??'',c),b=get(args[2]??'',c),third=get(args[3]??'',c);
    if(op==='mov')result=a;
    else if(['add','mul','min','max','mad'].includes(op)&&a&&b&&(op!=='mad'||third)){const kind={add:'add',mul:'multiply',min:'minimum',max:'maximum'}[op];result=op==='mad'?{kind:'add',a:{kind:'multiply',a,b},b:third}:{kind,a,b};}
    else if((op==='log'||op==='exp')&&a)result={kind:op==='log'?'log2':'exp2',a};
    else if(['lt','ge','eq','ne'].includes(op)&&a&&b)result={kind:'compare',operator:op,a,b};
    else if(op==='movc'&&a&&b&&third)result={kind:'select',condition:a,a:b,b:third};
    else if(op==='dp3'&&[args[1],args[2]].some(s=>normals.has(s?.match(/^v\d+/)?.[0])))result={kind:'surface-facing'};
    else if(op.startsWith('sample_b_indexable')||op.startsWith('sample_indexable')){
     const texture=args[2]?.match(/^t(\d+)\.([xyzw]{4})$/),ref=texture&&bindings.textures.get(Number(texture[1])),x=affine(get(args[1]??'',0)),y=affine(get(args[1]??'',1));
     if(ref&&x?.component==='x'&&y?.component==='y')result={kind:'swizzle',a:{kind:'texture',ref:{...ref,texCoord:0,...(x.offset||y.offset?{uvOffset:[x.offset,y.offset]}:{}),uvTransformVerified:false,uvEvidence:'compiled-pixel-TEXCOORD0-affine-vertex-transform-unverified'},channels:'rgba'},channels:'rgba'['xyzw'.indexOf(texture[2][c])]};
    }
    if(op==='mul'&&a&&cameraFade()&&features(a).has('facing')&&features(a).has('alpha')){result=a;for(const id of lineage)if(alphaCores.has(id))distanceExcluded.add(id);}
    if(result&&instruction.endsWith('_sat'))result={kind:'clamp',a:result,min:constant(0),max:constant(1)};
    if(op==='exp'&&result&&features(result).has('facing')&&features(result).has('alpha')&&weight(result)<=4096){const id=`strand-alpha-${budget}-${lane}`;alphaCores.set(id,result);lineage.add(id);}
    if(op==='mad'&&dest[2].length===1&&viewAnchor&&a&&memberOperand(args[2],c,'RoughnessOverrideParameter',1)&&memberOperand(args[3],c,'RoughnessOverrideParameter',0)){
     const id=`material-roughness-${budget}-${lane}`,expression={kind:'clamp',a,min:constant(0),max:constant(1)};if(weight(expression)<=4096){boundaries.set(id,{expression,stage:'material-input-before-engine-overrides',abi:bindings.view.abi,member:'RoughnessOverrideParameter',excludedStages:['view-development-roughness-override'],deferredStages:['subsequent-shading-model-corrections'],sourceLayoutVerification:'reference-ABI-and-compiled-normal-override-anchor'});lineage.add(id);}
    }
   }
   writes.push({out,result:result&&weight(result)<=4096?result:null,lineage});
  }
  // DXBC vector reads use the complete pre-instruction register state. Applying
  // lane writes one by one corrupts overlapping moves and scalar broadcasts.
  for(const {out,result,lineage} of writes){if(result)registers.set(out,result);else registers.delete(out);dependencies.set(out,lineage);}
 }
 if(branching||frames.length)fail('compiled-control-flow-invalid');
 const alphaIds=new Set([...coverage,...(dependencies.get(`o${targets.get(0)??0}.w`)??[])]),validAlpha=[...alphaIds].filter(id=>alphaCores.has(id)&&(coverage.has(id)||distanceExcluded.has(id)));
 const hair=validAlpha.length===1?alphaCores.get(validAlpha[0]):null,hairDetail=hair?{stage:'compiled-strand-alpha-core',normalMapping:'reference-TEXCOORD11-dot-mapped-to-viewer-facing-approximation',excludedStages:distanceExcluded.has(validAlpha[0])?['verified-camera-distance-fade']:[],fullShaderReproduced:false}:null;
 if(bindings.pass==='coverage')return {Metallic:null,Roughness:null,SubsurfaceWeight:null,HairOpacity:hair,details:hair?{HairOpacity:{...hairDetail,stage:'compiled-strand-coverage-core',excludedStages:[...hairDetail.excludedStages,'original-coverage-threshold-approximated-by-stable-viewer-cutoff']}}:{}};
 if(bindings.pass==='translucent'){
  const rough=[...boundaries.values()],single=rough.length===1?rough[0]:null;return {Metallic:null,Roughness:single?.expression??null,SubsurfaceWeight:null,HairOpacity:hair,details:{...(single?{Roughness:{...Object.fromEntries(Object.entries(single).filter(([k])=>k!=='expression')),stage:'forward-material-input-reference-ABI',reachability:'unique-anchored-input-in-forward-base-pass'}}:{}),...(hair?{HairOpacity:hairDetail}:{})}};
 }
 if(![0,1,2,3,4].every(i=>targets.has(i)&&lines.some(l=>new RegExp(`^dcl_output o${targets.get(i)}\\.`).test(l))))fail('compiled-gbuffer-layout-unsupported');
 if(bindings.pass==='coverage-only')return {Metallic:null,Roughness:null,SubsurfaceWeight:null,HairOpacity:hair,details:hair?{HairOpacity:hairDetail}:{}};
 const output=`o${targets.get(2)}`;
 const outputs={Metallic:registers.get(output+'.x')??null,Roughness:registers.get(output+'.z')??null,SubsurfaceWeight:registers.get(`o${targets.get(4)}.w`)??null,HairOpacity:hair,details:hair?{HairOpacity:hairDetail}:{}};
 if(!outputs.Roughness){const ids=[...(dependencies.get(output+'.z')??[])];if(ids.length===1&&boundaries.has(ids[0])){const {expression,...detail}=boundaries.get(ids[0]);outputs.Roughness=expression;outputs.details.Roughness=detail;}}
 return outputs;
}
export function compiledConsensus(candidates,role,expectedCount){
 const resolved=candidates.filter(c=>c.outputs[role]);
 function canonical(e){if(!e||typeof e!=='object')return JSON.stringify(e);if(Array.isArray(e))return '['+e.map(canonical).join(',')+']';const entries=Object.entries(e).sort(([a],[b])=>a.localeCompare(b));if(['add','multiply','minimum','maximum'].includes(e.kind)&&e.a&&e.b){const operands=[canonical(e.a),canonical(e.b)].sort();return JSON.stringify(e.kind)+'('+operands.join(',')+')';}return '{'+entries.map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';}
 return candidates.length===expectedCount&&resolved.length===expectedCount&&new Set(resolved.map(c=>c.sha256)).size>=2&&new Set(resolved.map(c=>canonical([c.outputs[role],c.outputs.details?.[role]??null]))).size===1?resolved:null;
}
export async function withCompiledMaterial(slot){
 const reference=slot.compiledMaterial;if(!reference)return slot;if(reference.status!=='available')return {...slot,materialState:{...slot.materialState,compiledIssues:[{code:reference.code??'compiled-snapshot-unavailable'}]}};
 const graph=slot.materialState??{},compiledInputs={},issues=[];
 try{
  const stat=await fs.stat(reference.file);if(stat.size>16*1024*1024)fail('compiled-snapshot-budget');
  const snapshot=JSON.parse(await fs.readFile(reference.file,'utf8'));if(snapshot.source!==reference.source)fail('compiled-source-mismatch');
  // Shader Model 6 snapshots are evaluated by the viewer runtime path (tools/compiled-material-sm6.mjs), not here.
  if(snapshot.layout==='UE5-SM6-shared-library')return {...slot,materialState:{...graph,compiledInputs,compiledIssues:[{code:'compiled-sm6-viewer-runtime-path'}]}};if(!SHARED_LAYOUTS.has(snapshot.layout)&&snapshot.candidateFailures>0)fail('compiled-candidate-decoding-incomplete');
  if(SHARED_LAYOUTS.has(snapshot.layout)){
   // Integrity of each saved shader is checked before interpretation, as for UE4.24 snapshots.
   for(const shader of snapshot.shaders??[]){const data=Buffer.from(shader.code,'base64');if(crypto.createHash('sha256').update(data).digest('hex')!==shader.bindingSha256||crypto.createHash('sha256').update(data.subarray(shader.dxbcOffset,shader.dxbcOffset+data.readUInt32LE(shader.dxbcOffset+24))).digest('hex')!==shader.sha256)fail('compiled-code-or-binding-hash-mismatch');}
   const result=sharedLibraryInputs(snapshot,slot);Object.assign(compiledInputs,result.inputs??{});issues.push(...result.issues);
   return {...slot,materialState:{...graph,compiledInputs,compiledIssues:issues}};
  }
  const uniforms=readCompiledHeader(snapshot),candidates=[];
  for(const shader of snapshot.shaders){try{const data=Buffer.from(shader.code,'base64'),b=shaderBindings(data,uniforms,slot);if(b.sha256!==shader.sha256||shader.bindingSha256&&crypto.createHash('sha256').update(data).digest('hex')!==shader.bindingSha256)fail('compiled-code-or-binding-hash-mismatch');if(shader.coverageOnly)b.pass='coverage';candidates.push({sha256:b.sha256,coverageOnly:!!shader.coverageOnly,pass:b.pass,outputs:liftScalarOutputs(shader.assembly,b),translucent:b.pass==='translucent'?translucentOutput(shader.assembly,b):null});}catch(error){issues.push({code:error.message,sha256:shader.sha256});}}
  for(const role of ['Metallic','Roughness','SubsurfaceWeight','HairOpacity']){
   const base=candidates.filter(c=>!c.coverageOnly),expected=snapshot.shaders.filter(s=>!s.coverageOnly).length,cover=candidates.filter(c=>c.coverageOnly),expectedCover=snapshot.shaders.filter(s=>s.coverageOnly).length;
   const chosen=compiledConsensus(base,role,expected)??(role==='HairOpacity'?compiledConsensus(cover,role,expectedCover):null),resolved=chosen??base.filter(c=>c.outputs[role]);const distinct=new Set(resolved.map(c=>JSON.stringify(c.outputs[role])));
   if(chosen){const detail=resolved[0].outputs.details?.[role];compiledInputs[role]={status:'resolved',expression:resolved[0].outputs[role],evidence:detail?'compiled-material-input':'compiled-shader-output',provenance:{layout:'UE4.24',source:snapshot.source,shaderHashes:resolved.map(c=>c.sha256),output:role==='HairOpacity'?'Material.Coverage':role==='SubsurfaceWeight'?'GBufferD.a':detail?'Material.Roughness':role==='Metallic'?'GBufferB.r':'GBufferB.b',...detail,uv:'direct-TEXCOORD0-vertex-transform-unverified',fullShaderReproduced:false}};if(detail?.deferredStages?.length)issues.push({role,code:'material-input-used-shading-model-corrections-deferred',deferredStages:detail.deferredStages,excludedStages:detail.excludedStages});}
   else issues.push({role,code:'compiled-output-unresolved-or-permutation-disagreement',candidates:candidates.length,resolved:resolved.length,distinct:distinct.size});
  }
 // Translucent base-pass output (SV_Target0): the same general interpreter as the UE5 path.
  const translucent=candidates.filter(c=>!c.coverageOnly&&c.pass==='translucent');
  const result=translucentConsensus(translucent.map(c=>({sha256:c.sha256,lifted:c.translucent?.lifted??null,issue:c.translucent?.issue??null})),{layout:'UE4.24',source:snapshot.source});
  Object.assign(compiledInputs,result.inputs??{});issues.push(...result.issues);
 }catch(error){issues.push({code:error.message});}
 return {...slot,materialState:{...graph,compiledInputs,compiledIssues:issues}};
}
// Material constant buffer values (numeric registers only) and texture bindings for the symbolic interpreter.
function translucentOutput(assembly,bindings){
 const values=new Map();let material=null;
 for(const [key,e] of bindings.registers){const m=key.match(/^cb(\d+)\[(\d+)\]\.([xyzw])$/);if(!m)continue;if(material===null)material=Number(m[1]);if(Number(m[1])!==material)continue;if(e?.kind==='constant'&&typeof e.value==='number'&&Number.isFinite(e.value))values.set(Number(m[2])*4+'xyzw'.indexOf(m[3]),e.value);}
 if(material===null)return {lifted:null,issue:'material-buffer-unresolved'};
 try{return {lifted:liftTranslucentOutput(assembly,{materialBuffer:material,materialValues:values,textures:bindings.textures}),issue:null};}catch(error){return {lifted:null,issue:error.message};}
}
