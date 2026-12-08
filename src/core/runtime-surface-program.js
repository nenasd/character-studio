// Data-only scalar DAG. Assets cannot supply GLSL or executable code.
// Version 1: up to 512 nodes, 4 samplers, UV origin bottom-left (UV.y flipped on read and on sample).
// Version 2: up to 4096 nodes, 8 samplers, extra pure math operations and vertex colour; `uvOrigin` states the
// program's UV convention ('top-left' programs read glTF UVs unchanged, 'bottom-left' behaves as version 1).
// Version 2 base colour programs may also read the shading frame (engine adapter, tools/sm6-engine-adapter.mjs):
// camera-vector, light-vector (viewer key light), facing-sign, world-normal, world-tangent, tangent-sign, object-offset
// (primitive origin relative to the eye, engine length units via `engineScale`). Vectors are in
// the source engine's world axes; `engineAxes` (a permutation of 'xyz') names the viewer world axis of each engine axis.
// Up to 12 samplers: WebGL2 guarantees 16 fragment texture units and the viewer also binds a normal map, the environment
// and up to two shadow maps (a base colour program releases the static colour map).
// Version 2 'time' nodes read the viewer's elapsed seconds (engine game time; the starting phase is the viewer's).
// Version 2 'parameter' nodes {name, value} are named runtime scalars (uniforms) with a cooked default; the viewer may
// change them live. A 'normal' scope program outputs an encoded engine-world normal (N * 0.5 + 0.5).
const LIMITS={1:{nodes:512,samplers:4},2:{nodes:4096,samplers:12}};
const FRAME={'camera-vector':'studioRuntimeCameraVector','light-vector':'studioRuntimeLightVector','world-normal':'studioRuntimeWorldNormal','world-tangent':'studioRuntimeWorldTangent','object-offset':'studioRuntimeObjectOffset','object-center-offset':'(studioRuntimeObjectOffset+studioRuntimeObjectCenter)'};
const UNARY_V2={frac:'fract',floor:'floor',ceil:'ceil',round:'roundEven',truncate:'trunc',sin:'sin',cos:'cos',rsqrt:'inversesqrt',saturate:'clamp(%,0.0,1.0)'};
export function runtimeSurfaceGlsl(program,{prefix='rsp',scope='diffuse',samplerPrefix='studioRuntimeMap',samplerNames}={}){
 const limits=LIMITS[program?.version];
 // A fourth output (version 2 base colour only) is the surface ambient occlusion.
 const occlusion=program?.version===2&&scope==='base'&&program?.outputs?.length===4;
 // Version 2 coverage masks (scope 'mask') have a single output compared with a cutoff by the caller.
 // 'vertex-stage' sub-programs (program.vertex, version 2) are evaluated per vertex and interpolated; a fragment node
 // {op:'vertex-value',index} reads one. They may only use constants, vertex colour and pure math.
 const vertexStage=scope==='vertex-stage';
 const single=program?.version===2&&(scope==='mask'||vertexStage);
 if(!limits||!Array.isArray(program.nodes)||!program.nodes.length||program.nodes.length>limits.nodes||!Array.isArray(program.outputs)||(single?program.outputs.length!==1:program.outputs.length!==3&&!occlusion))throw Error('Invalid runtime surface program');
 const v2=program.version===2;if(v2&&!['top-left','bottom-left'].includes(program.uvOrigin))throw Error('Runtime surface UV origin missing');
 const flip=!v2||program.uvOrigin==='bottom-left';
 const samplerName=i=>{const name=samplerNames?.[i]??samplerPrefix+i;if(typeof name!=='string'||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))throw Error('Invalid runtime sampler uniform');return name;};
 const declarations=[],samples=new Set(),uvs=new Set(),lines=[],parameters=new Map();let vertexColor=false,frame=false,time=false,objectCenter=false;
 const vertexPrograms=program.vertex??[];if(vertexPrograms.length&&(!v2||vertexStage||!Array.isArray(vertexPrograms)||vertexPrograms.length>8))throw Error('Invalid runtime vertex programs');
 const vertexPlans=vertexPrograms.map((p,i)=>{if(!Array.isArray(p?.nodes)||!Number.isInteger(p.output))throw Error('Invalid runtime vertex program');const plan=runtimeSurfaceGlsl({version:2,uvOrigin:program.uvOrigin,nodes:p.nodes,outputs:[p.output]},{prefix:`${prefix}v${i}_`,scope:'vertex-stage'});return {name:`studioRuntimeVtx_${prefix}_${i}`,code:plan.code,result:plan.result,vertexColor:plan.vertexColor};});
 const axes=program.engineAxes;
 for(const [i,node] of program.nodes.entries()){
  const arg=k=>{const n=node[k];if(!Number.isInteger(n)||n<0||n>=i)throw Error('Invalid runtime surface dependency');return prefix+n;};let e;
  if(node.op==='constant'){if(!Number.isFinite(node.value)||Math.abs(node.value)>1e6)throw Error('Invalid runtime surface constant');e=String(node.value);if(!/[.eE]/.test(e))e+='.';}
  else if(vertexStage&&!['add','subtract','multiply','divide','minimum','maximum','absolute','sqrt','log2','exp2','compare','select','vertex-color','clamp',...Object.keys(UNARY_V2)].includes(node.op))throw Error('Unsupported runtime vertex-stage operation');
  else if(node.op==='time'){if(!v2||vertexStage)throw Error('Invalid runtime time');time=true;e='studioRuntimeTime';}
  else if(node.op==='parameter'){if(!v2||vertexStage||typeof node.name!=='string'||!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(node.name)||!Number.isFinite(node.value)||Math.abs(node.value)>1e6)throw Error('Invalid runtime parameter');
   const uniform='studioRuntimeParam_'+node.name;if(parameters.has(node.name)&&parameters.get(node.name).value!==node.value)throw Error('Runtime parameter default disagrees');parameters.set(node.name,{name:node.name,uniform,value:node.value});e=uniform;}
  else if(node.op==='vertex-value'){if(!Number.isInteger(node.index)||node.index<0||node.index>=vertexPlans.length)throw Error('Invalid runtime vertex value');e=vertexPlans[node.index].name;}
  else if(node.op==='facing')e=scope==='direct'?'dot(geometryNormal,geometryViewDir)':'dot(normal,normalize(vViewPosition))';
  else if(node.op==='view-y')e=`inverseTransformDirection(${scope==='direct'?'geometryViewDir':'normalize(vViewPosition)'},viewMatrix).y`;
  else if(node.op==='light-facing'){if(scope!=='direct')throw Error('Runtime light input outside direct scope');e='dot(geometryNormal,directLight.direction)';}
  else if(node.op==='uv'){if(!Number.isInteger(node.channel)||node.channel<0||node.channel>3||![0,1].includes(node.component))throw Error('Invalid runtime surface UV');uvs.add(node.channel);e=`studioRuntimeUv${node.channel}.${'xy'[node.component]}`;if(node.component===1&&flip)e=`(1.0-${e})`;}
  else if(node.op==='vertex-color'){if(!v2||!Number.isInteger(node.component)||node.component<0||node.component>3)throw Error('Invalid runtime vertex colour');vertexColor=true;e=vertexStage?`color.${'xyzw'[node.component]}`:`studioRuntimeColor.${'xyzw'[node.component]}`;}
  else if(FRAME[node.op]||node.op==='tangent-sign'||node.op==='facing-sign'){if(!v2||!['base','mask','normal'].includes(scope))throw Error('Runtime shading frame outside base colour');
   if(typeof axes!=='string'||[...axes].sort().join('')!=='xyz')throw Error('Runtime engine axes missing');frame=true;
   if(node.op==='facing-sign')e='(gl_FrontFacing?1.0:-1.0)';else if(node.op==='tangent-sign')e='studioRuntimeWorldTangent.w';
   else{if(![0,1,2].includes(node.component))throw Error('Invalid runtime frame component');e=FRAME[node.op]+'.'+axes[node.component];
   // object-offset: primitive origin minus eye in the mesh's own glTF space, scaled to engine length units.
   // object-center-offset: the same plus the primitive bounds centre (uniform, mesh space) supplied by the viewer.
   if(node.op==='object-center-offset')objectCenter=true;
   if(node.op==='object-offset'||node.op==='object-center-offset'){if(!Number.isFinite(program.engineScale)||program.engineScale<=0||program.engineScale>1e4)throw Error('Runtime engine scale missing');e=`(${e}*${String(program.engineScale).includes('.')?program.engineScale:program.engineScale+'.'})`;}}}
  else if(node.op==='sample'){if(!Number.isInteger(node.sampler)||node.sampler<0||node.sampler>=limits.samplers||!Number.isInteger(node.component)||node.component<0||node.component>3)throw Error('Invalid runtime surface sample');samples.add(node.sampler);e=`texture2D(${samplerName(node.sampler)},vec2(${arg('u')},${flip?'1.0-':''}${arg('v')})).${'rgba'[node.component]}`;}
  else if(['add','subtract','multiply','divide'].includes(node.op))e=`(${arg('a')} ${{add:'+',subtract:'-',multiply:'*',divide:'/'}[node.op]} ${arg('b')})`;
  else if(['minimum','maximum'].includes(node.op))e=`${node.op==='minimum'?'min':'max'}(${arg('a')},${arg('b')})`;
  else if(['absolute','sqrt','log2','exp2'].includes(node.op))e=`${node.op==='absolute'?'abs':node.op}(${arg('a')})`;
  else if(v2&&UNARY_V2[node.op]){const f=UNARY_V2[node.op];e=f.includes('%')?f.replace('%',arg('a')):`${f}(${arg('a')})`;}
  else if(node.op==='clamp')e=`clamp(${arg('a')},${arg('min')},${arg('max')})`;
  else if(node.op==='compare'){const operator={lt:'<',ge:'>=',eq:'==',ne:'!=',...(v2?{le:'<=',gt:'>'}:{})}[node.operator];if(!operator)throw Error('Invalid runtime surface comparison');e=`(${arg('a')}${operator}${arg('b')}?1.0:0.0)`;}
  else if(node.op==='select')e=`(${arg('condition')}!=0.0?${arg('a')}:${arg('b')})`;
  else throw Error('Unsupported runtime surface operation');
  lines.push(`float ${prefix}${i}=${e};`);
 }
 for(const i of program.outputs)if(!Number.isInteger(i)||i<0||i>=program.nodes.length)throw Error('Invalid runtime RGB output');
 const samplerUniforms=[...samples].map(index=>({index,name:samplerName(index)}));
 for(const name of new Set(samplerUniforms.map(s=>s.name)))declarations.push(`uniform sampler2D ${name};`);
 for(const p of parameters.values())declarations.push(`uniform float ${p.uniform};`);
 if(time)declarations.push('uniform float studioRuntimeTime;');
 if(objectCenter)declarations.push('uniform vec3 studioRuntimeObjectCenter;');
 return {code:lines.join('\n'),result:single?prefix+program.outputs[0]:`vec3(${program.outputs.slice(0,3).map(i=>prefix+i).join(',')})`,occlusion:occlusion?prefix+program.outputs[3]:null,samplers:[...samples],samplerUniforms,uvs:[...uvs],vertexColor:vertexColor||vertexPlans.some(p=>p.vertexColor),vertexStage:vertexPlans,frame,time,objectCenter,parameters:[...parameters.values()],axes:typeof axes==='string'?axes:null,declarations:declarations.join('\n')};
}
