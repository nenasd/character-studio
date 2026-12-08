// Compile the bounded scalar material IR into a data-only instruction list.
// No eval/Function or asset-provided JavaScript. Constants and texture binding
// keys are prepared once rather than allocating recursive Maps per pixel.
export function compileMaterialChannels(expressions){
 const nodes=new WeakMap(),initial=[],instructions=[],samples=[],sampleIds=new Map();
 function emit(e){
  if(!e||typeof e!=='object')throw Error('Invalid scalar expression');if(nodes.has(e))return nodes.get(e);if(initial.length>20000)throw Error('Material scalar instruction budget exceeded');
  const id=initial.length;initial.push(0);nodes.set(e,id);
  if(e.kind==='constant'){if(typeof e.value!=='number'||!Number.isFinite(e.value))throw Error('Scalar constant must be finite');initial[id]=e.value;return id;}
  if(e.kind==='swizzle'&&e.a?.kind==='texture'&&/^[rgba]$/.test(e.channels)){
   const ref=e.a.ref,key=JSON.stringify([ref.source,!!ref.srgb,ref.texCoord??0,ref.uvScale??[1,1],ref.uvOffset??[0,0],ref.wrapS??'TA_Wrap',ref.wrapT??'TA_Wrap']);
   if(!sampleIds.has(key)){sampleIds.set(key,samples.length);samples.push(ref);}instructions.push({op:'sample',id,index:sampleIds.get(key)*4+'rgba'.indexOf(e.channels)});return id;
  }
  const allowed=new Set(['add','multiply','divide','power','minimum','maximum','absolute','log2','exp2','floor','truncate','sqrt','compare','select','clamp','lerp']);if(!allowed.has(e.kind))throw Error('Unsupported scalar expression: '+e.kind);
  const op={op:e.kind,id};for(const key of ['a','b','alpha','min','max','condition'])if(e[key])op[key]=emit(e[key]);if(e.kind==='compare'){if(!['lt','ge','eq','ne'].includes(e.operator))throw Error('Unsupported scalar comparison');op.operator=e.operator;}instructions.push(op);return id;
 }
 const outputs=expressions.map(emit),values=Float64Array.from(initial);
 function evaluate(sampleValues){
  for(const i of instructions){const a=values[i.a],b=values[i.b];let value;
   switch(i.op){case 'sample':value=sampleValues[i.index];break;case 'add':value=a+b;break;case 'multiply':value=a*b;break;case 'divide':value=a/b;break;case 'power':value=a**b;break;case 'minimum':value=Math.min(a,b);break;case 'maximum':value=Math.max(a,b);break;case 'absolute':value=Math.abs(a);break;case 'log2':value=Math.log2(a);break;case 'exp2':value=2**a;break;case 'floor':value=Math.floor(a);break;case 'truncate':value=Math.trunc(a);break;case 'sqrt':value=Math.sqrt(a);break;case 'compare':value=(i.operator==='lt'?a<b:i.operator==='ge'?a>=b:i.operator==='eq'?a===b:a!==b)?1:0;break;case 'select':value=values[i.condition]!==0||Object.is(values[i.condition],-0)?a:b;break;case 'clamp':value=Math.min(values[i.max],Math.max(values[i.min],a));break;case 'lerp':value=a+(b-a)*values[i.alpha];break;}
   values[i.id]=value;
  }
  return values;
 }
 return {samples,outputs,evaluate,instructionCount:instructions.length};
}
