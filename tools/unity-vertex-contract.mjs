import {unityBindings,traceUnityInputs} from './unity-shader-inputs.mjs';
import {createHash} from 'node:crypto';
const c=value=>({kind:'constant',value}),mul=(a,b)=>({kind:'multiply',a,b}),add=(a,b)=>({kind:'add',a,b});
export function canonicalVertex(expression){
 const cache=new WeakMap();let budget=0;const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
 function visit(e,depth=0){if(++budget>16000||depth>128)throw Error('Vertex expression comparison budget exceeded');if(!e||typeof e!=='object')return hash(e??null);if(cache.has(e))return cache.get(e);let value;
  if(['add','multiply'].includes(e.kind)){const terms=[];function collect(v,level=0){if(++budget>16000||level>128)throw Error('Vertex expression comparison budget exceeded');if(v?.kind===e.kind){collect(v.a,level+1);collect(v.b,level+1);}else terms.push(visit(v,depth+1));}collect(e);value=[e.kind,...terms.sort()];}
  else if(e.kind==='maximum')value=['maximum',...[visit(e.a,depth+1),visit(e.b,depth+1)].sort()];
  else value=Object.fromEntries(Object.keys(e).sort().map(k=>[k,e[k]&&typeof e[k]==='object'?visit(e[k],depth+1):e[k]]));
  const result=hash(value);cache.set(e,result);return result;
 }return visit(expression);
}
const equal=(a,b)=>canonicalVertex(a)===canonicalVertex(b);
const sum=values=>values.slice(1).reduce((a,b)=>add(a,b),values[0]);
const normalized=(values,clamp)=>{const length=sum(values.map(v=>mul(v,v))),scale={kind:'reciprocal-square-root',a:clamp?{kind:'maximum',a:length,b:c(0)}:length};return values.map(v=>mul(scale,v));};
function signature(assembly,section){const area=section==='input'?assembly.split('// Output signature:')[0]:assembly.split('// Output signature:')[1]?.split(/\bvs_\d/)[0]??'';return [...area.matchAll(/^\/\/ (\w+)\s+(\d+)\s+([xyzw]+)\s+(\d+)\s/gm)].map(m=>({name:m[1],index:Number(m[2]),mask:m[3],register:Number(m[4])}));}
export function vertexContract(program,descriptor,source,properties={}){
 const binding=unityBindings(descriptor,source,properties),inputs=signature(program.assembly,'input'),outputs=signature(program.assembly,'output'),attributes=new Map();
 for(const i of inputs)for(const lane of i.mask){const e={kind:'vertex-attribute',semantic:i.name,index:i.index,component:'xyzw'.indexOf(lane)};binding.uniforms.set(`v${i.register}.${lane}`,e);attributes.set(`${i.name}/${i.index}/${lane}`,e);}
 const matrices=new Map(),buffers=descriptor.parameters?.m_ConstantBuffers??[],slots=descriptor.parameters?.m_ConstantBufferBindings??[];
 for(const b of buffers){const assigned=slots.filter(s=>s.m_NameIndex===b.m_NameIndex);if(assigned.length!==1)continue;const slot=assigned[0].m_Index;
  for(const m of b.m_MatrixParams??[]){const name=descriptor.names[m.m_NameIndex];if(m.m_Type!==0||m.m_RowCount!==4||m.m_ArraySize!==0||m.m_Index%16)continue;const values=[];
   for(let column=0;column<4;column++){values[column]=[];for(let row=0;row<4;row++){const e={kind:'vertex-matrix',name,column,row};values[column][row]=e;binding.uniforms.set(`cb${slot}[${m.m_Index/16+column}].${'xyzw'[row]}`,e);}}
   if(matrices.has(name))return {status:'unverified',reason:'ambiguous-vertex-matrix'};matrices.set(name,values);
  }
 }
 const camera=[];let parity;for(const [key,name] of binding.references){if(name==='_WorldSpaceCameraPos'){const component='xyzw'.indexOf(key.at(-1));if(component<3){const e={kind:'vertex-camera-position',component};binding.uniforms.set(key,e);camera[component]=e;}}if(name==='unity_WorldTransformParams'&&key.endsWith('.w')){parity={kind:'vertex-transform-parity'};binding.uniforms.set(key,parity);}}
 const registers=traceUnityInputs(program.assembly,binding,{vertex:true}).VertexRegisters,uvs=[];
 for(const o of outputs.filter(o=>o.name==='TEXCOORD'))for(const lanes of ['xy','zw']){
  const values=[...lanes].map(l=>registers[`o${o.register}.${l}`]);if(values.every((v,i)=>v?.kind==='vertex-attribute'&&v.semantic==='TEXCOORD'&&v.component===i)&&values[0].index===values[1].index)uvs.push({varying:o.index,lanes,texCoord:values[0].index});
 }
 const n='xyz'.split('').map(l=>attributes.get(`NORMAL/0/${l}`)),position='xyz'.split('').map(l=>attributes.get(`POSITION/0/${l}`)),object=matrices.get('unity_ObjectToWorld'),inverse=matrices.get('unity_WorldToObject');let normalVarying=null,viewVarying=null,tangentVarying=null,bitangentVarying=null;
 const normalVectors=[];
 if(n.every(Boolean)&&inverse){const transformed=[0,1,2].map(axis=>sum(n.map((v,i)=>mul(v,inverse[axis][i]))));for(const o of outputs.filter(o=>o.name==='TEXCOORD'&&o.mask.includes('xyz'))){const actual='xyz'.split('').map(l=>registers[`o${o.register}.${l}`]);if([false,true].some(clamp=>normalized(transformed,clamp).every((v,i)=>equal(v,actual[i])))){normalVarying=o.index;normalVectors.push(actual);}}}
 const tangent='xyz'.split('').map(l=>attributes.get(`TANGENT/0/${l}`)),tangentW=attributes.get('TANGENT/0/w');
 if(tangent.every(Boolean)&&object){const transformed=[0,1,2].map(axis=>sum(tangent.map((v,i)=>mul(v,object[i][axis]))));for(const o of outputs.filter(o=>o.name==='TEXCOORD'&&o.mask.includes('xyz'))){const actual='xyz'.split('').map(l=>registers[`o${o.register}.${l}`]);if(![false,true].some(clamp=>normalized(transformed,clamp).every((v,i)=>equal(v,actual[i]))))continue;tangentVarying=o.index;
   if(tangentW&&parity)for(const normal of normalVectors){const cross=[0,1,2].map(i=>{const j=(i+1)%3,k=(i+2)%3;const positive=mul(normal[j],actual[k]),negative=mul(c(-1),mul(actual[j],normal[k]));return mul(mul(tangentW,parity),add(positive,negative));});for(const b of outputs.filter(o=>o.name==='TEXCOORD'&&o.mask.includes('xyz')))if(cross.every((v,i)=>equal(v,registers[`o${b.register}.${'xyz'[i]}`])))bitangentVarying=b.index;}
  }}
 if(position.every(Boolean)&&object&&camera.length===3){const world=[0,1,2].map(axis=>add(sum(position.map((v,i)=>mul(v,object[i][axis]))),object[3][axis]));const view=world.map((w,i)=>add(mul(c(-1),w),camera[i]));for(const o of outputs.filter(o=>o.name==='TEXCOORD'&&o.mask.includes('xyz'))){if(view.every((v,i)=>equal(v,registers[`o${o.register}.${'xyz'[i]}`])))viewVarying=o.index;}}
 return {status:'verified-subset',uvs,normalVarying,viewVarying,tangentVarying,bitangentVarying,programHash:program.sha256,scope:'serialized-static-vertex-baseline-no-runtime-deformation'};
}
