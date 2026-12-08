import fs from 'node:fs/promises';import path from 'node:path';import crypto from 'node:crypto';import pngjs from 'pngjs';
import {compileMaterialChannels} from './material-evaluator.mjs';
const {PNG}=pngjs,clamp=n=>Math.max(0,Math.min(1,n)),linear=n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4;
export function expressionTextures(e,result=new Map()){if(!e)return result;if(e.kind==='texture')result.set(e.ref.source,e.ref);for(const key of ['a','b','alpha','min','max','condition'])expressionTextures(e[key],result);return result;}
// Proof gates must inspect every sampling operation, not only each image ID.
export function expressionTextureInputs(e,result=[]){if(!e)return result;if(e.kind==='texture')result.push(e.ref);for(const key of ['a','b','alpha','min','max','condition'])expressionTextureInputs(e[key],result);return result;}
function combine(a,b,f){if(Array.isArray(a)||Array.isArray(b)){const n=Math.max(Array.isArray(a)?a.length:1,Array.isArray(b)?b.length:1);return Array.from({length:n},(_,i)=>f(Array.isArray(a)?a[i%a.length]:a,Array.isArray(b)?b[i%b.length]:b));}return f(a,b);}
export function evaluateExpression(e,sample,cache=new Map()){
 if(cache.has(e))return cache.get(e);
 const get=x=>evaluateExpression(x,sample,cache),calculate=()=>{switch(e.kind){
  case 'constant':return e.value;case 'texture':return sample(e.ref);
  case 'swizzle':{const a=get(e.a),v=[...e.channels].map(c=>Array.isArray(a)?a['rgba'.indexOf(c)]:a);return v.length===1?v[0]:v;}
  case 'multiply':return combine(get(e.a),get(e.b),(a,b)=>a*b);case 'add':return combine(get(e.a),get(e.b),(a,b)=>a+b);case 'subtract':return combine(get(e.a),get(e.b),(a,b)=>a-b);case 'divide':return combine(get(e.a),get(e.b),(a,b)=>{if(Math.abs(b)<1e-12)throw Error('Material division by zero');return a/b;});case 'power':return combine(get(e.a),get(e.b),(a,b)=>a**b);
  case 'minimum':return combine(get(e.a),get(e.b),Math.min);case 'maximum':return combine(get(e.a),get(e.b),Math.max);
  case 'absolute':return combine(get(e.a),0,a=>Math.abs(a));case 'log2':return combine(get(e.a),0,a=>Math.log2(a));case 'exp2':return combine(get(e.a),0,a=>2**a);
  case 'floor':return combine(get(e.a),0,Math.floor);case 'truncate':return combine(get(e.a),0,Math.trunc);case 'sqrt':return combine(get(e.a),0,Math.sqrt);
  case 'compare':{const f={lt:(a,b)=>a<b,ge:(a,b)=>a>=b,eq:(a,b)=>a===b,ne:(a,b)=>a!==b}[e.operator];if(!f)throw Error('Unsupported material comparison');return combine(get(e.a),get(e.b),(a,b)=>f(a,b)?1:0);}
  case 'select':{const condition=get(e.condition);if(typeof condition!=='number')throw Error('Material selection requires a scalar condition');return get(condition!==0||Object.is(condition,-0)?e.a:e.b);}
  case 'clamp':return combine(combine(get(e.a),get(e.min),Math.max),get(e.max),Math.min);
  case 'lerp':return combine(get(e.a),combine(combine(get(e.b),get(e.a),(b,a)=>b-a),get(e.alpha),(d,t)=>d*t),(a,d)=>a+d);
  default:throw Error('Unsupported material expression: '+e.kind);
 }};const result=calculate();cache.set(e,result);return result;
}
async function readImages(expressions){const leaves=[];function collect(e){if(!e)return;if(e.kind==='texture')leaves.push(e.ref);for(const k of ['a','b','alpha','min','max','condition'])collect(e[k]);}expressions.forEach(collect);
 const refs=new Map(leaves.map(r=>[r.source,r])),images=new Map();let width=1,height=1;
 if(new Set(leaves.map(r=>r.texCoord??0)).size>1)throw Error('Cannot bake different source UV sets into one texture');
 if(new Set(leaves.map(r=>[r.wrapS??'TA_Wrap',r.wrapT??'TA_Wrap'].join(':'))).size>1)throw Error('Cannot bake different source address modes into one texture');
 for(const [key,ref] of refs){const bytes=await fs.readFile(ref.file);if(bytes.length<24||bytes.readUInt32BE(0)!==0x89504e47)throw Error('Material image is not PNG');const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);if(!w||!h||w*h>67108864)throw Error('Material image dimensions exceed decode budget');const image=PNG.sync.read(bytes);images.set(key,image);width=Math.max(width,w);height=Math.max(height,h);}
 if(width*height>67108864)throw Error('Material bake dimensions exceed budget');return {images,width,height};
}
export function sampleMaterialImage(image,ref,u,v){
 u=u*(ref.uvScale?.[0]??1)+(ref.uvOffset?.[0]??0);v=v*(ref.uvScale?.[1]??1)+(ref.uvOffset?.[1]??0);
 const address=(n,size,mode)=>{if(mode==='TA_Clamp')return Math.max(0,Math.min(size-1,n));if(mode==='TA_Mirror'){const p=((n%(size*2))+size*2)%(size*2);return p<size?p:size*2-1-p;}return ((n%size)+size)%size;};
 if(ref.filterMode===0){const i=(address(Math.floor(v*image.height),image.height,ref.wrapT)*image.width+address(Math.floor(u*image.width),image.width,ref.wrapS))*4;return Array.from({length:4},(_,c)=>{const n=image.data[i+c]/255;return c<3&&ref.srgb?linear(n):n;});}
 const px=u*image.width-.5,py=v*image.height-.5,x=Math.floor(px),y=Math.floor(py),fx=px-x,fy=py-y,result=[0,0,0,0];
 for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
  const index=(address(y+dy,image.height,ref.wrapT)*image.width+address(x+dx,image.width,ref.wrapS))*4,weight=(dx?fx:1-fx)*(dy?fy:1-fy);
  for(let c=0;c<4;c++){const n=image.data[index+c]/255;result[c]+=weight*(c<3&&ref.srgb?linear(n):n);}
 }return result;
}
export async function bakeMetalRoughness(metal,rough,output){
 const {images,width,height}=await readImages([metal,rough]);const image=new PNG({width,height}),sampleKeys=new WeakMap();
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const samples=new Map(),sample=ref=>{let key=sampleKeys.get(ref);if(key===undefined){key=JSON.stringify([ref.source,!!ref.srgb,ref.texCoord??0,ref.uvScale??[1,1],ref.uvOffset??[0,0],ref.wrapS??'TA_Wrap',ref.wrapT??'TA_Wrap',ref.filterMode]);sampleKeys.set(ref,key);}if(!samples.has(key))samples.set(key,sampleMaterialImage(images.get(ref.source),ref,(x+.5)/width,(y+.5)/height));return samples.get(key);};
  const m=evaluateExpression(metal,sample),r=evaluateExpression(rough,sample);if(typeof m!=='number'||typeof r!=='number'||![m,r].every(Number.isFinite))throw Error('Metallic/roughness output must be a finite scalar');const i=(y*width+x)*4;image.data[i]=255;image.data[i+1]=Math.round(clamp(r)*255);image.data[i+2]=Math.round(clamp(m)*255);image.data[i+3]=255;
 }
 const refs=[...expressionTextures(metal).values(),...expressionTextures(rough).values()];
 const digest=crypto.createHash('sha256').update(JSON.stringify(['linear-light-bilinear-v1',metal,rough])).digest('hex').slice(0,20),file=path.join(output,'derived',digest+'.png');await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,PNG.sync.write(image));return {file,source:'derived:metal-rough:'+digest,srgb:false,width,height,texCoord:refs[0]?.texCoord??0,uvTransformVerified:refs.every(r=>r.uvTransformVerified!==false),wrapS:refs[0]?.wrapS??'TA_Wrap',wrapT:refs[0]?.wrapT??'TA_Wrap',samplingEvidence:'linear-light-bilinear-bake-approximation'};
}
export async function bakeOpacity(expression,base,output){
 const {images,width,height}=await readImages([expression,...(base?[{kind:'texture',ref:base}]:[])]);if(width*height>67108864)throw Error('Material bake dimensions exceed budget');const image=new PNG({width,height});
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const pixel=ref=>{const p=images.get(ref.source),i=(Math.min(p.height-1,Math.floor((y+.5)/height*p.height))*p.width+Math.min(p.width-1,Math.floor((x+.5)/width*p.width)))*4;return [p.data[i],p.data[i+1],p.data[i+2],p.data[i+3]];};
  const alpha=evaluateExpression(expression,ref=>pixel(ref).map((v,c)=>c<3&&ref.srgb?linear(v/255):v/255));if(typeof alpha!=='number'||!Number.isFinite(alpha))throw Error('Opacity output must be a finite scalar');const rgb=base?pixel(base):[255,255,255],i=(y*width+x)*4;image.data[i]=rgb[0];image.data[i+1]=rgb[1];image.data[i+2]=rgb[2];image.data[i+3]=Math.round(clamp(alpha)*255);
 }
 const digest=crypto.createHash('sha256').update(JSON.stringify([expression,base])).digest('hex').slice(0,20),file=path.join(output,'derived','alpha-'+digest+'.png');await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,PNG.sync.write(image));return {file,source:'derived:opacity:'+digest,srgb:base?.srgb??true,width,height,texCoord:base?.texCoord??[...expressionTextures(expression).values()][0]?.texCoord??0,wrapS:base?.wrapS??'TA_Wrap',wrapT:base?.wrapT??'TA_Wrap'};
}

// Bake several independent channel sets together at each set's original
// maximum dimensions. Shared material-ID expressions and samples are evaluated
// once per pixel; normal maps do not force every mask to their resolution.
export async function bakeMaterialImages(specifications,output){
 const groups=new Map(),results={};
 for(const [name,channels] of Object.entries(specifications)){
  if(channels.length!==4)throw Error('Material image requires four RGBA expressions');
  const data=await readImages(channels),key=data.width+':'+data.height;
  if(!groups.has(key))groups.set(key,{...data,entries:[]});const group=groups.get(key);
  for(const [source,image] of data.images)group.images.set(source,image);
  group.entries.push({name,channels,image:new PNG({width:data.width,height:data.height}),statistics:Array.from({length:4},()=>({min:1,max:0,nonzeroPixels:0,sourceMin:Infinity,sourceMax:-Infinity}))});
 }
 for(const {width,height,images,entries} of groups.values()){
  const program=compileMaterialChannels(entries.flatMap(e=>e.channels)),samples=new Float64Array(program.samples.length*4),direct=program.samples.map(ref=>{const image=images.get(ref.source);return image.width===width&&image.height===height&&(!ref.uvScale||ref.uvScale.every(v=>v===1))&&(!ref.uvOffset||ref.uvOffset.every(v=>v===0));});
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   for(let s=0;s<program.samples.length;s++){const ref=program.samples[s],image=images.get(ref.source);if(direct[s]){const offset=(y*width+x)*4;for(let c=0;c<4;c++){const value=image.data[offset+c]/255;samples[s*4+c]=c<3&&ref.srgb?linear(value):value;}}else samples.set(sampleMaterialImage(image,ref,(x+.5)/width,(y+.5)/height),s*4);}
   const values=program.evaluate(samples);let channel=0;
   for(const entry of entries)for(let c=0;c<4;c++){const value=values[program.outputs[channel++]];if(typeof value!=='number'||!Number.isFinite(value))throw Error('Material image channels require finite scalars');const v=clamp(value),stat=entry.statistics[c];stat.sourceMin=Math.min(stat.sourceMin,value);stat.sourceMax=Math.max(stat.sourceMax,value);stat.min=Math.min(stat.min,v);stat.max=Math.max(stat.max,v);if(v>0)stat.nonzeroPixels++;entry.image.data[(y*width+x)*4+c]=Math.round(v*255);}
  }
  for(const {name,channels,image,statistics} of entries){const digest=crypto.createHash('sha256').update(JSON.stringify(['material-channels-v2-source-sampler',channels])).digest('hex').slice(0,20),file=path.join(output,'derived',digest+'.png');await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,PNG.sync.write(image));const refs=channels.flatMap(e=>[...expressionTextures(e).values()]);results[name]={file,source:'derived:material-channels:'+digest,width,height,srgb:false,texCoord:refs[0]?.texCoord??0,wrapS:refs[0]?.wrapS??'TA_Wrap',wrapT:refs[0]?.wrapT??'TA_Wrap',filterMode:refs[0]?.filterMode,statistics,samplingEvidence:'source-address-and-filter-normalized-image-bake'};}
 }
 return results;
}
