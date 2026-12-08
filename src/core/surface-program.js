// A bounded scalar instruction graph, not shader source supplied by an asset.
export function surfaceProgram(expression){
 const nodes=[],seen=new Map(),refs=new Map();
 function visit(e,component=0,depth=0){
  if(!e||depth>64||nodes.length>=256)throw Error('Surface expression budget exceeded');
  const key=component;let cache=seen.get(e);if(cache?.has(key))return cache.get(key);let n;
  if(e.kind==='constant'){const v=Array.isArray(e.value)?e.value[component%e.value.length]:e.value;if(!Number.isFinite(v))throw Error('Nonfinite surface constant');n={op:'constant',value:v};}
  else if(e.kind==='surface-facing')n={op:'facing'};
  else if(e.kind==='swizzle'){const c='rgba'.indexOf(e.channels[component%e.channels.length]);if(c<0)throw Error('Invalid surface channel');return visit(e.a,c,depth+1);}
  else if(e.kind==='texture'){if(component!==3)throw Error('Strand coverage requires a proven alpha-channel input');const ref=e.ref;refs.set(JSON.stringify([ref.source,ref.texCoord??0,ref.uvOffset??[0,0]]),ref);n={op:'alpha'};}
  else if(['add','subtract','multiply','divide','minimum','maximum','clamp','absolute','log2','exp2','compare','select'].includes(e.kind)){
   n={op:e.kind};for(const k of ['a','b','min','max','condition'])if(e[k])n[k]=visit(e[k],component,depth+1);if(e.kind==='compare'){if(!['lt','ge','eq','ne'].includes(e.operator))throw Error('Unknown surface comparison');n.operator=e.operator;}
  }else throw Error('Unsupported runtime surface operation');
  const index=nodes.push(n)-1;if(!cache){cache=new Map();seen.set(e,cache);}cache.set(key,index);return index;
 }
 const output=visit(expression);if(refs.size!==1)throw Error('Runtime strand alpha needs exactly one source texture');return {program:{version:1,nodes,output},ref:[...refs.values()][0]};
}
export function surfaceGlsl(program){
 if(program?.version!==1||!Array.isArray(program.nodes)||program.nodes.length>256||program.nodes.length<1)throw Error('Invalid surface program');
 const lines=[];for(const [i,n] of program.nodes.entries()){
  const arg=k=>{if(!Number.isInteger(n[k])||n[k]<0||n[k]>=i)throw Error('Invalid surface dependency');return `sp${n[k]}`;};let x;
  if(n.op==='constant'){if(!Number.isFinite(n.value)||Math.abs(n.value)>3.402823e38)throw Error('Nonfinite surface program');const s=String(n.value);x=/[.eE]/.test(s)?s:s+'.0';}
  else if(n.op==='facing')x='studioFacing';else if(n.op==='alpha')x='studioAlphaSample';
  else if(['add','subtract','multiply','divide'].includes(n.op))x=`(${arg('a')} ${{add:'+',subtract:'-',multiply:'*',divide:'/'}[n.op]} ${arg('b')})`;
  else if(n.op==='minimum'||n.op==='maximum')x=`${n.op==='minimum'?'min':'max'}(${arg('a')},${arg('b')})`;
  else if(n.op==='clamp')x=`clamp(${arg('a')},${arg('min')},${arg('max')})`;
  else if(['absolute','log2','exp2'].includes(n.op))x=n.op==='log2'?`log2(max(${arg('a')},1e-30))`:`${n.op==='absolute'?'abs':n.op}(${arg('a')})`;
  else if(n.op==='compare'){const op={lt:'<',ge:'>=',eq:'==',ne:'!='}[n.operator];if(!op)throw Error('Invalid surface comparison');x=`(${arg('a')} ${op} ${arg('b')} ? 1.0 : 0.0)`;}
  else if(n.op==='select')x=`(${arg('condition')} != 0.0 ? ${arg('a')} : ${arg('b')})`;
  else throw Error('Unsupported surface program operation');lines.push(`float sp${i} = ${x};`);
 }
 if(!Number.isInteger(program.output)||program.output<0||program.output>=program.nodes.length)throw Error('Invalid surface output');return lines.join('\n')+`\ndiffuseColor.a = clamp(sp${program.output},0.0,1.0);`;
}
