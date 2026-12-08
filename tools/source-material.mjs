const normalize=s=>(s??'').toLowerCase().replace(/[^a-z0-9]/g,'');
const scalarNames={roughness:['roughness'],metallic:['metallic','metalness'],opacity:['opacity','alpha','alphaint','alphaintensity'],normalStrength:['normalstrength','normalscale','normalintensity','nmlint'],emissiveStrength:['emissivestrength','emissiveintensity','emissionstrength','emissionintensity','glowlevel']};
const vectorNames={baseColor:['basecolor','basecolortint','tintcolor','diffusecolor'],emissiveColor:['emissivecolor','emissioncolor','glowcol','glowcolor']};
const constant=value=>({kind:'constant',value});
function value(v){if(Array.isArray(v))return v;if(typeof v==='number')return v;if(v&&'R'in v)return [v.R,v.G,v.B,v.A??1];if(v&&'X'in v)return [v.X,v.Y,v.Z];return undefined;}
const finite=v=>typeof v==='number'?Number.isFinite(v):Array.isArray(v)&&v.every(Number.isFinite);
export function resolveSourceMaterial(slot){
 const graph=slot.materialState??{},parameters=graph.parameters??[],nodes=graph.nodes??{},inputs={},issues=[];
 const fail=(code,detail)=>{throw Object.assign(Error(code),{code,detail});};
 function parameter(name){const p=parameters.filter(p=>p.name===name&&p.association==='GlobalParameter');if(p.length!==1||!finite(p[0].value))fail('parameter-unavailable',name);return constant(p[0].value);}
 function texture(p,node){let refs;if(p.ParameterName)refs=(slot.textures??[]).filter(t=>t.parameter===p.ParameterName&&(!t.parameterAssociation||t.parameterAssociation==='GlobalParameter'));else{const source=p.Texture?.ObjectPath?.split('.')[0];refs=(slot.textures??[]).filter(t=>source&&t.source?.split('.')[0]===source);}
  const sources=[...new Set(refs.map(r=>r.source))];if(sources.length!==1||!sources[0])fail('texture-reference-unavailable',p.ParameterName??p.Texture);const ref=refs.find(r=>r.file);if(!ref)fail('texture-file-unavailable',sources[0]);
  let uv={texCoord:0,uvEvidence:'unconnected-default-uv0',uvTransformVerified:true};
  if(p.Coordinates?.ExpressionName&&p.Coordinates.ExpressionName!=='None'){
   const name=p.Texture?.ObjectName?.match(/'([^']+)'/)?.[1],metadata=(graph.textureCoordinates??[]).filter(t=>t.source===node.source&&t.textureName===name&&t.samplingScale===1);
   if(!metadata.length||new Set(metadata.map(t=>t.texCoord)).size!==1)fail('texture-uv-graph-unresolved',p.Coordinates.ExpressionName);
   uv={texCoord:metadata[0].texCoord,uvEvidence:'source-streaming-channel',uvTransformVerified:false};
  }
  return {kind:'texture',ref:{...ref,...uv},channels:'rgba'};
 }
 function input(link,stack=[]){
  if(!link)fail('input-not-retained');if(link.UseConstant===true){const v=value(link.Constant);if(!finite(v))fail('invalid-constant');return constant(v);}
  const name=link.ExpressionName&&link.ExpressionName!=='None'?link.ExpressionName:link.Expression?.ObjectName?.match(/:([^:']+)'?$/)?.[1];
  if(!name)fail('input-connection-not-retained');if(stack.includes(name)||stack.length>64)fail('cyclic-or-deep-expression',name);
  const node=nodes[name];if(!node)fail('expression-not-retained',name);const op=node.op.replace(/^U?MaterialExpression/,''),p=node.properties??{},next=[...stack,name];let expression;
  const arg=(name,constantName)=>p[name]?input(p[name],next):constantName in p?constant(p[constantName]):fail('operand-not-retained',name);
  if(op.startsWith('TextureSample'))expression=texture(p,node);
  else if(op==='ScalarParameter'||op==='VectorParameter')expression=parameter(p.ParameterName);
  else if(op==='Constant')expression=constant(p.R??0);
  else if(op==='Constant3Vector'||op==='Constant4Vector')expression=constant(value(p.Constant)??[0,0,0,0]);
  else if(['Multiply','Add','Subtract','Divide','Power'].includes(op))expression={kind:op.toLowerCase(),a:arg(op==='Power'?'Base':'A','ConstA'),b:arg(op==='Power'?'Exponent':'B',op==='Power'?'ConstExponent':'ConstB')};
  else if(op==='OneMinus')expression={kind:'subtract',a:constant(1),b:arg('Input','ConstInput')};
  else if(op==='Clamp')expression={kind:'clamp',a:arg('Input','ConstInput'),min:p.Min?input(p.Min,next):constant(p.MinDefault??0),max:p.Max?input(p.Max,next):constant(p.MaxDefault??1)};
  else if(op==='LinearInterpolate'){const alpha=arg('Alpha','ConstAlpha');if(alpha.kind==='constant'&&alpha.value===0)expression=arg('A','ConstA');else if(alpha.kind==='constant'&&alpha.value===1)expression=arg('B','ConstB');else expression={kind:'lerp',a:arg('A','ConstA'),b:arg('B','ConstB'),alpha};}
  else if(op==='ComponentMask'){const channels=['R','G','B','A'].filter(c=>p[c]===true).map(c=>c.toLowerCase()).join('');if(!channels)fail('empty-component-mask');expression={kind:'swizzle',a:arg('Input','ConstInput'),channels};}
  else fail('unsupported-expression',op);
  if(link.Mask){const channels=['R','G','B','A'].filter(c=>link['Mask'+c]).map(c=>c.toLowerCase()).join('');if(!channels)fail('empty-input-mask');expression={kind:'swizzle',a:expression,channels};}
  return expression;
 }
 for(const name of new Set(['BaseColor','Metallic','Roughness','Normal','EmissiveColor','Opacity','OpacityMask',...Object.keys(graph.inputs??{})]))try{if(graph.renderState?.useMaterialAttributes?.value===true&&name!=='MaterialAttributes')fail('material-attributes-path-not-resolved');inputs[name]={status:'resolved',expression:input(graph.inputs?.[name]),evidence:'source-input-graph'};}catch(e){inputs[name]={status:'unresolved',code:e.code??'expression-decode-failed',detail:e.detail};}
 // Retained editor graphs take precedence. Compiled candidates are supplied by
 // the checked format reader, never selected by material or parameter names.
 if(graph.renderState?.useMaterialAttributes?.value!==true)for(const name of ['Metallic','Roughness','SubsurfaceWeight','Opacity'])if(inputs[name]?.status!=='resolved'&&graph.compiledInputs?.[name]?.status==='resolved')inputs[name]=graph.compiledInputs[name];
 // The compiled clip condition is the final mask whatever authoring path (graph or material attributes) produced it.
 if(inputs.OpacityMask?.status!=='resolved'&&graph.compiledInputs?.OpacityMask?.status==='resolved'&&graph.compiledInputs.OpacityMask.evidence==='compiled-shader-output')inputs.OpacityMask=graph.compiledInputs.OpacityMask;
 issues.push(...(graph.compiledIssues??[]));
 const settings={};
 for(const [role,names] of Object.entries({...scalarNames,...vectorNames})){
  const candidates=parameters.filter(p=>p.association==='GlobalParameter'&&names.includes(normalize(p.name)));
  if(candidates.length===1&&finite(candidates[0].value)){const p=candidates[0];const isVector=role in vectorNames;if(isVector!==Array.isArray(p.value)){issues.push({role,code:'parameter-type-mismatch'});continue;}settings[role]={value:p.value,parameter:p.name,source:p.source,depth:p.depth,evidence:'parameter-alias-approximation'};}
  else if(candidates.length>1)issues.push({role,code:'ambiguous-parameter-role',parameters:candidates.map(p=>p.name)});
 }
 return {schemaVersion:1,renderState:graph.renderState??{},inputs,settings,issues,parameters,graphWarnings:graph.warnings??[],sourceShaderReproduced:false};
}
