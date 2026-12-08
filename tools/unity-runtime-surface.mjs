import {readUnityShaderEvidence,unityBindings,traceUnityInputs} from './unity-shader-inputs.mjs';
import {vertexContract,canonicalVertex} from './unity-vertex-contract.mjs';
const c=value=>({kind:'constant',value}),runtime=(name,component)=>({kind:'runtime-input',name,...(component!==undefined?{component}:{})});
const mul=(a,b)=>a?.kind==='constant'&&a.value===0||b?.kind==='constant'&&b.value===0?c(0):a?.kind==='constant'&&a.value===1?b:b?.kind==='constant'&&b.value===1?a:{kind:'multiply',a,b};
const add=(a,b)=>a?.kind==='constant'&&a.value===0?b:b?.kind==='constant'&&b.value===0?a:{kind:'add',a,b};
const sum=values=>values.slice(1).reduce(add,values[0]),dot=(a,b)=>sum(a.map((x,i)=>mul(x,b[i]))),norm=(v,clamp)=>{const d=dot(v,v),scale={kind:'reciprocal-square-root',a:clamp?{kind:'maximum',a:d,b:c(0)}:d};return v.map(x=>mul(scale,x));};
const visit=(e,fn)=>{if(!e||typeof e!=='object')return;fn(e);for(const k of ['a','b','condition','min','max','alpha'])visit(e[k],fn);for(const v of e.uv??[])visit(v,fn);};
const has=(e,test)=>{let yes=false;visit(e,n=>{if(test(n))yes=true;});return yes;};
function signature(a){return new Map([...a.split('// Output signature:')[0].matchAll(/^\/\/ TEXCOORD\s+(\d+)\s+[xyzw]+\s+(\d+)\s/gm)].map(m=>[Number(m[1]),'v'+m[2]]));}
function factorList(e,result=[]){if(e?.kind==='multiply'){factorList(e.a,result);factorList(e.b,result);}else result.push(e);return result;}
function diffuseComplement(e,metal,baseSource){if(e?.kind!=='add'||!metal)return false;for(const [positive,negative] of [[e.a,e.b],[e.b,e.a]]){const factors=factorList(negative),sign=factors.findIndex(f=>f?.kind==='constant'&&f.value===-1);if(sign<0)continue;const rest=factors.filter((_,i)=>i!==sign),m=canonicalVertex(metal),p=canonicalVertex(positive);if(rest.length===2&&rest.some(f=>canonicalVertex(f)===m)&&rest.some(f=>canonicalVertex(f)===p)&&has(positive,n=>n.kind==='texture'&&n.ref.source===baseSource))return true;}return false;}
function flatNormalSeeds(assembly,binding,source,properties){
 const rows=new Map(),lines=assembly.split(/\r?\n/);for(const [index,p] of (binding.parameters?.m_TextureParams??[]).map(p=>[p.m_Index,p])){
  const name=binding.names[p.m_NameIndex],refs=(source.textures??[]).filter(t=>t.parameter===name);if(properties[name]?.defaultTexture!=='bump'||refs.length!==1||refs[0].referencePresent!==false)continue;
  for(let i=0;i+7<lines.length;i++){const s=lines[i].trim().match(new RegExp('^sample (r\\d+)\\.xyzw, [^,]+, t'+index+'\\.xyzw, s\\d+$'));if(!s)continue;const reg=s[1],a=lines[i+1].trim().match(new RegExp('^add (r\\d+)\\.y, -'+reg+'\\.y, l\\(1\\.000000\\)$'));if(!a)continue;const xy=a[1];if(lines[i+2].trim()!==`mul ${xy}.x, ${reg}.x, ${reg}.w`)continue;
   if(!new RegExp('^mad '+xy+'\\.xy, '+xy+'\\.xyxx, l\\(2\\.000000, 2\\.000000, 0\\.000000, 0\\.000000\\), l\\(-1\\.000000, -1\\.000000, 0\\.000000, 0\\.000000\\)$').test(lines[i+3].trim()))continue;
   const d=lines[i+4].trim().match(new RegExp('^dp2 (r\\d+\\.[xyzw]), '+xy+'\\.xyxx, '+xy+'\\.xyxx$'));if(!d)continue;const z=d[1];if(lines[i+5].trim()!==`min ${z}, ${z}, l(1.000000)`||lines[i+6].trim()!==`add ${z}, -${z}, l(1.000000)`||lines[i+7].trim()!==`sqrt ${z}, ${z}`)continue;
   rows.set(i+8,[[xy+'.x',c(0)],[xy+'.y',c(0)],[z,c(1)]]);
  }
 }return rows;
}
export function traceRuntimeSurface(program,descriptor,source,properties,contract,recovered,output,baseSource){
 const binding=unityBindings(descriptor,source,properties,output),sig=signature(program.assembly),seed=(varying,name)=>{const reg=sig.get(varying);if(!reg)return null;const vector=[0,1,2].map(component=>({kind:'surface-seed',name,component}));for(let i=0;i<3;i++)binding.uniforms.set(reg+'.'+'xyz'[i],vector[i]);return vector;};
 if(contract.normalVarying===null||contract.viewVarying===null)return {};
 const N=seed(contract.normalVarying,'normal'),V=seed(contract.viewVarying,'view'),T=contract.tangentVarying!==null?seed(contract.tangentVarying,'tangent'):null,B=contract.bitangentVarying!==null?seed(contract.bitangentVarying,'bitangent'):null;if(!N||!V)return {};
 for(const u of contract.uvs){const reg=sig.get(u.varying);if(reg)for(let i=0;i<2;i++)binding.uniforms.set(reg+'.'+u.lanes[i],{kind:'shader-uv',component:u.texCoord*2+i});}
 const aliases=new Map(),rn=[0,1,2].map(i=>runtime('normal',i)),rv=[0,1,2].map(i=>runtime('view',i)),rl=[0,1,2].map(i=>runtime('light',i));
 for(const [key,name] of binding.references)if(name==='_MainLightPosition'&&'xyz'.includes(key.at(-1)))binding.uniforms.set(key,rl['xyz'.indexOf(key.at(-1))]);
 function aliasVector(vector,name){for(const clamp of [false,true])norm(vector,clamp).forEach((e,i)=>aliases.set(canonicalVertex(e),runtime(name,i)));}
 aliasVector(N,'normal');aliasVector(V,'view');
 const xy=recovered.inputs.NormalXY?.expression;if(xy&&T&&B){const [x,y]=xy,z={kind:'sqrt',a:add(c(1),mul(c(-1),{kind:'minimum',a:add(mul(x,x),mul(y,y)),b:c(1)}))};aliasVector(N.map((n,i)=>add(mul(n,z),add(mul(T[i],x),mul(y,B[i])))),'normal');}
 aliases.set(canonicalVertex(dot(rn,rv)),runtime('facing'));aliases.set(canonicalVertex(dot(rn,rl)),runtime('light-facing'));
 for(const [vector,name] of [[rv,'facing'],[rl,'light-facing']])aliases.set(canonicalVertex({kind:'clamp',a:dot(rn,vector),min:c(0),max:c(1)}),{kind:'clamp',a:runtime(name),min:c(0),max:c(1)});
 const diffuse=[],lobes=[],seedRows=flatNormalSeeds(program.assembly,descriptor,source,properties),aliasHits={};
 traceUnityInputs(program.assembly,binding,{vertex:true,runtime:true,seedRows,rewrite:e=>{const alias=aliases.get(canonicalVertex(e));if(alias){const name=alias.name??alias.a?.name??alias.kind;aliasHits[name]=(aliasHits[name]??0)+1;}return alias??e;},observe:event=>{
  if(!event.active)return;const w=event.writes;if(w.length<3||!w.slice(0,3).every(x=>x.out.at(-1)==='xyz'[w.indexOf(x)]))return;
  const facing=e=>has(e,n=>n.kind==='runtime-input'&&n.name==='facing'),shifted=e=>has(e,n=>n.kind==='surface-sample');
  if(event.op==='mul'&&w.slice(0,3).every(x=>diffuseComplement(x.a,recovered.inputs.Metallic?.expression,baseSource)&&facing(x.b)&&!has(x.b,n=>n.kind==='texture'||n.kind==='surface-sample')))diffuse.push({row:event.row,color:w.slice(0,3).map(x=>x.b)});
  if(event.op==='mad'&&w.slice(0,3).every(x=>x.third&&facing(x.third)&&shifted(x.third)&&has(x.b,n=>n.kind==='texture'&&n.ref.source===baseSource))){lobes.push({row:event.row,color:w.slice(0,3).map(x=>x.third)});}
 }});
 return {diffuseViewTint:diffuse.length===1?diffuse[0]:null,directLobe:lobes.length===1?lobes[0]:null,diagnostic:{diffuseCandidates:diffuse.map(x=>x.row),lobeCandidates:lobes.map(x=>x.row),flatNormalFrames:seedRows.size,aliasHits}};
}
export async function recoverUnityRuntimeSurface(source,output,recovered,baseSource){
 const ref=source.shader?.compiled;if(ref?.vertex?.status!=='available'||!recovered.selectedPassId)return {issues:[{code:'runtime-surface-vertex-evidence-unavailable'}]};
 const [vertex,pixel]=await Promise.all([readUnityShaderEvidence(ref.vertex,output),readUnityShaderEvidence(ref,output)]);if(vertex.stage!=='vertex')throw Error('Invalid vertex stage evidence');
 const active=new Set(source.keywords.values),pass=recovered.selectedPassId,locals=new Set(vertex.programs.flatMap(p=>p.variants.filter(v=>v.passId===pass).flatMap(v=>v.localKeywords??[])));
 const selected=vertex.programs.filter(p=>p.variants.some(v=>v.passId===pass&&(v.keywords??[]).every(k=>active.has(k))&&[...(v.localKeywords??[])].sort().join('|')===[...active].filter(k=>locals.has(k)).sort().join('|')));
 if(!selected.length)return {issues:[{code:'runtime-surface-vertex-baseline-missing'}]};
 const contracts=selected.map(p=>vertexContract(p,vertex.bindings[p.binding],source,vertex.properties)),keys=contracts.map(({programHash,...c})=>JSON.stringify(c));if(new Set(keys).size!==1)return {issues:[{code:'runtime-surface-vertex-baselines-disagree'}]};
 const hashes=new Set(recovered.appearanceCandidates.map(c=>c.sha256)),fragments=pixel.programs.filter(p=>hashes.has(p.sha256)&&p.variants.some(v=>v.passId===pass)),rows=fragments.map(p=>traceRuntimeSurface(p,pixel.bindings[p.binding],source,vertex.properties,contracts[0],recovered,output,baseSource));
 const result={issues:[],vertexContract:contracts[0],diagnostics:rows.map((r,i)=>({programHash:fragments[i].sha256,...r.diagnostic}))};
 for(const role of ['diffuseViewTint','directLobe'])if(rows.length&&rows.every(r=>r[role])&&new Set(rows.map(r=>JSON.stringify(r[role].color))).size===1)result[role]={color:rows[0][role].color,proof:{shaderHash:ref.sha256,vertexHashes:selected.map(p=>p.sha256),pixelHashes:fragments.map(p=>p.sha256),passId:pass,scope:'serialized-material-and-vertex-baseline-viewer-lighting-approximation'}};
 return result;
}
