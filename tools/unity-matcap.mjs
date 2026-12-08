import path from 'node:path';

const normalize=s=>s.toLowerCase().replace(/_/g,''),linear=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),hashes=a=>[...new Set(a)].sort();
const lookup=(values,name)=>{const keys=Object.keys(values??{}).filter(k=>normalize(k)===normalize(name));return keys.length===1?values[keys[0]]:undefined;};
const fields=a=>a.name.split('_').filter(Boolean).map(normalize).sort().join('|');
const packedA=['MatCapTexID','MatCapColorBurst','MatCapAlphaBurst','MatCapUSpeed'].map(normalize).sort().join('|');
const packedB=['MatCapVSpeed','MatCapBlendMode','MatCapRefract','RefractDepth'].map(normalize).sort().join('|');

// Reconstruct local, saved 2D slots for an explicitly opt-in viewer response.
// Shader array references and source region/mask consensus are mandatory. This
// does not supply the original runtime pool, layer remap or global enable.
export function unityMatcapPreviewPlan(source,recovered){
 const f={...source.floats,...source.ints};
 if(lookup(f,'MatCap')!==1||source.keywords?.status!=='verified'||!source.keywords.values.some(k=>normalize(k)==='matcapon'))return null;
 const region=recovered.inputs?.MatcapRegion,mask=recovered.inputs?.MatcapMask,contracts=recovered.matcapContracts??[];
 if(!region||!mask||!contracts.length)return {issue:'source-matcap-region-mask-or-array-contract-unresolved'};
 const programs=hashes(contracts.map(c=>c.sha256));if(programs.length<2||!same(programs,hashes(region.provenance.programHashes))||!same(programs,hashes(mask.provenance.programHashes)))return {issue:'source-matcap-preview-program-disagreement'};
 const shapes=contracts.map(c=>{const tint=c.arrays.filter(a=>normalize(a.name)==='matcapcolortintarray'),a=c.arrays.filter(a=>fields(a)===packedA),b=c.arrays.filter(a=>fields(a)===packedB);if([tint,a,b].some(x=>x.length!==1)||[tint[0],a[0],b[0]].some(x=>x.dimension!==4||x.length!==tint[0].length))return null;return {count:tint[0].length,tint:tint[0].name.replace(/Array$/i,''),texture:c.arrayParameter.replace(/2DArray$/i,'Tex')};});
 if(shapes.some(s=>!s)||new Set(shapes.map(s=>JSON.stringify(s))).size!==1)return {issue:'source-matcap-preview-array-layout-unresolved'};
 const shape=shapes[0];if(!Number.isInteger(shape.count)||shape.count<1||shape.count>8)return {issue:'source-matcap-preview-array-size-unsupported'};
 const layers=[];
 for(let index=0;index<shape.count;index++){
  const suffix=index?String(index+1):'',refs=(source.textures??[]).filter(t=>normalize(t.parameter)===normalize(shape.texture+suffix)&&t.referencePresent!==false&&t.file&&t.source);if(!refs.length)continue;if(refs.length!==1)return {issue:'source-matcap-preview-ambiguous-texture'};
  const tint=lookup(source.colors,shape.tint+suffix),values=Object.fromEntries(['MatCapTexID','MatCapColorBurst','MatCapAlphaBurst','MatCapUSpeed','MatCapVSpeed','MatCapBlendMode','MatCapRefract','RefractDepth'].map(name=>[name,lookup(f,name+suffix)]));
  if(!Array.isArray(tint)||tint.length!==4||!tint.every(v=>Number.isFinite(v)&&v>=0&&v<=1e4)||Object.values(values).some(v=>!Number.isFinite(v)||Math.abs(v)>1e4)||values.MatCapColorBurst<0||values.MatCapAlphaBurst<0||values.RefractDepth<0)return {issue:'source-matcap-preview-parameters-unresolved'};
  layers.push({region:index,reference:refs[0],tint:tint.slice(0,3).map(linear),colorBurst:values.MatCapColorBurst,alphaBurst:values.MatCapAlphaBurst,uvSpeed:[values.MatCapUSpeed,values.MatCapVSpeed],blendMode:values.MatCapBlendMode<.5?'replace':values.MatCapBlendMode<1.5?'add':'overlay',refraction:values.MatCapRefract>.5,refractionDepth:values.RefractDepth,originalRuntimeLayerId:values.MatCapTexID});
 }
 if(!layers.length)return {issue:'source-matcap-preview-no-exported-2d-reference'};
 return {layers,region:region.expression,mask:mask.expression,regionCount:shape.count,programHashes:programs,arrayParameter:contracts[0].arrayParameter};
}

export async function installUnityMatcapPreview(material,row,plan,baked,output,texture){
 const r=baked.statistics[0],mask=baked.statistics[1];if(![r.min,r.max,mask.min,mask.max].every(Number.isFinite)||r.min>r.max||mask.min>mask.max||r.min<0||r.max>(plan.regionCount-1)/255+1e-9||mask.min<0||mask.max>1){row.issues.push({code:'source-matcap-preview-input-range-unverified'});return;}
 const map=await texture({file:path.relative(output,baked.file),source:baked.source},{data:true,transform:false}),layers=[];
 for(const {reference,...layer} of plan.layers){const t=await texture(reference,{data:false,transform:false});layers.push({...layer,texture:t.info,sourceParameter:reference.parameter,source:reference.source,uvScale:reference.scale??[1,1],uvOffset:reference.offset??[0,0]});}
 material.extras.studioSurface??={version:1};material.extras.studioSurface.matcapPreview={version:1,defaultEnabled:false,model:'saved-source-2d-slots-view-normal-reflection-approximation',selectorTexture:map.info,regionCount:plan.regionCount,layers,originalRuntimeArrayRecovered:false,originalGlobalEnableRecovered:false,originalLayerRemapRecovered:false,originalRgbShaderReproduced:false,timeSource:'viewer-motion-time',tintColorSpace:'source-color-property-srgb-assumption'};
 row.matcapPreview={status:'opt-in-source-2d-reflection-approximation',defaultEnabled:false,layers:layers.map(l=>({region:l.region,sourceParameter:l.sourceParameter,source:l.source,originalRuntimeLayerId:l.originalRuntimeLayerId})),regionCount:plan.regionCount,selectorWidth:baked.width,selectorHeight:baked.height,programHashes:plan.programHashes,originalRuntimeArrayRecovered:false};
}
